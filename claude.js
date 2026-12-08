'use strict';
// Runs the article-pipeline skill headless with `claude -p`, enforces the row timeout,
// and recognises the Claude plan usage-limit message (plus its reset time, when given).
const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { PATHS, log } = require('./config');

const ALLOWED_TOOLS = ['Skill', 'Bash(node:*)', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch'];

const HEADLESS_PROMPT = [
  'HEADLESS RUN. Use the article-pipeline skill on the request in ./form.json.',
  'Do not ask questions. Do not ask to switch model. Use defaults for blank fields.',
  'Use ./R as the run folder. Write the package to ./out and stop.',
  'If you cannot finish, end your reply with a line that starts with FATAL: and the reason.',
].join(' ');

// Phrases seen in Claude plan limit messages. The first real message is logged to
// logs/limit-messages.log so the match can be tightened to the installed version's wording.
const LIMIT_RE = /usage limit|limit reached|hit your (?:usage |session |weekly )?limit|limit (?:will )?resets?|out of (?:extra )?usage|(?:5-hour|weekly|session|opus) limit/i;

// Claude could not reach its API: Wi-Fi drop, captive portal, TLS-inspecting proxy, Anthropic
// overloaded/5xx. Seen for real: "API Error: Unable to connect to API: Self-signed certificate
// detected (SELF_SIGNED_CERT_IN_CHAIN)" with "api_error":"tls_untrusted_ca" in the JSON.
const NET_RE = /API Error|Unable to connect to API|overloaded|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ENETUNREACH|socket hang up|fetch failed|SELF_SIGNED_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_HAS_EXPIRED/i;

function quoteArg(a) {
  if (process.platform !== 'win32') return "'" + String(a).replace(/'/g, "'\\''") + "'";
  return '"' + String(a).replace(/"/g, '\\"') + '"';
}

// The native installer puts claude.exe here; use it directly so a task started without the
// user's PATH (or before a re-logon after install) still finds it.
const NATIVE_CLAUDE = path.join(process.env.USERPROFILE || process.env.HOME || '', '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');

function claudeBin(cfg) {
  if (cfg.claudeCmd) return cfg.claudeCmd;
  return fs.existsSync(NATIVE_CLAUDE) ? quoteArg(NATIVE_CLAUDE) : 'claude';
}

function buildCommand(cfg, prompt, model, addDirs = []) {
  const base = claudeBin(cfg);
  const args = ['-p', '--output-format', 'json'];
  if (model) args.push('--model', model);
  if (prompt === HEADLESS_PROMPT || prompt.startsWith(HEAL_MARK)) args.push('--allowedTools', ALLOWED_TOOLS.join(','));
  for (const d of addDirs) args.push('--add-dir', d);
  return base + ' ' + args.map(quoteArg).join(' ');
}

function killTree(child) {
  try {
    if (process.platform === 'win32') execSync('taskkill /pid ' + child.pid + ' /T /F', { stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGKILL');
  } catch (e) { try { child.kill('SIGKILL'); } catch (e2) { /* gone */ } }
}

// Spawns Claude Code in cwd, prompt on stdin. Resolves { exitCode, timedOut, stdout, stderr }.
function spawnClaude(cfg, { cwd, prompt, model, timeoutMs, addDirs }) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    if (cfg.supadataApiKey) env.SUPADATA_API_KEY = cfg.supadataApiKey;
    if (cfg.serperApiKey) env.SERPER_API_KEY = cfg.serperApiKey;
    const child = spawn(buildCommand(cfg, prompt, model, addDirs), { cwd, env, shell: true, windowsHide: true, detached: process.platform !== 'win32' });
    let stdout = '', stderr = '', timedOut = false;
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    child.on('error', (e) => { stderr += '\nspawn error: ' + e.message; });
    child.on('close', (code) => { clearTimeout(timer); resolve({ exitCode: code, timedOut, stdout, stderr }); });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

function parseJsonResult(stdout) {
  const t = stdout.trim();
  for (const cand of [t, t.slice(t.lastIndexOf('\n{') + 1)]) {
    try { const j = JSON.parse(cand); if (j && typeof j === 'object') return j; } catch (e) { /* try next */ }
  }
  return null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// Reset time from a limit message, or null. Times without a zone are read as PC local time.
function parseResetTime(text, now = new Date()) {
  const s = String(text || '');
  let m = s.match(/\|\s*(\d{10})\b/) || s.match(/reset[^0-9]{0,20}(\d{10})\b/i);
  if (m) return new Date(Number(m[1]) * 1000);
  m = s.match(/resets?\s+in\s+(?:(\d+)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?/i);
  if (m && (m[1] || m[2])) return new Date(now.getTime() + ((Number(m[1]) || 0) * 60 + (Number(m[2]) || 0)) * 60000);
  m = s.match(/resets?\s+(?:at\s+|on\s+)?(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i)
    || s.match(/resets?\s+(?:at\s+|on\s+)?(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(?:at\s+)?)?(\d{1,2}):(\d{2})()/i);
  if (!m) return null;
  let hour = Number(m[3]) % 24;
  const minute = Number(m[4] || 0);
  const ap = (m[5] || '').toLowerCase();
  if (ap === 'pm' && hour < 12) hour += 12;
  if (ap === 'am' && hour === 12) hour = 0;
  const d = new Date(now);
  d.setSeconds(0, 0);
  d.setHours(hour, minute);
  if (m[1] && MONTHS.includes(m[1].toLowerCase())) {
    d.setMonth(MONTHS.indexOf(m[1].toLowerCase()), Number(m[2]));
    if (d <= now) d.setFullYear(d.getFullYear() + 1);
  } else if (d <= now) d.setDate(d.getDate() + 1);
  return d;
}

let limitLogged = false;
function recordLimitText(text) {
  if (limitLogged) return;
  limitLogged = true;
  try {
    fs.mkdirSync(PATHS.logs, { recursive: true });
    fs.appendFileSync(PATHS.limitLog, new Date().toISOString() + '\n' + text + '\n----\n');
  } catch (e) { /* ignore */ }
  log('Usage-limit message (full text in logs\\limit-messages.log): ' + text.slice(0, 300).replace(/\s+/g, ' '));
}

// Looks at one Claude call. Returns { limit, resetAt, network, failed, text, tail }.
function classify(run) {
  const j = parseJsonResult(run.stdout);
  const resultText = j ? String(j.result || '') : '';
  const all = [resultText, j ? '' : run.stdout, run.stderr].join('\n');
  const isError = run.exitCode !== 0 || run.timedOut || (j && j.is_error === true);
  // Only a failed call can be a limit stop; a normal reply that mentions "limit" is not.
  const limit = !run.timedOut && isError && LIMIT_RE.test(all);
  if (limit) recordLimitText(all.trim());
  // A skill stop (FATAL: bad video, missing tour data) is a real failure, not a network blip.
  const network = !limit && !run.timedOut && isError && !/^FATAL:/m.test(resultText)
    && (Boolean(j && j.api_error) || NET_RE.test(all));
  const tail = all.trim().split(/\r?\n/).slice(-20).join('\n');
  return { limit, resetAt: limit ? parseResetTime(all) : null, network, failed: isError, json: j, text: resultText, tail };
}

async function runSkill(cfg, runDir) {
  const run = await spawnClaude(cfg, { cwd: runDir, prompt: HEADLESS_PROMPT, model: cfg.claudeModel, timeoutMs: cfg.rowTimeoutMinutes * 60000 });
  fs.writeFileSync(path.join(runDir, 'claude-stdout.txt'), run.stdout);
  fs.writeFileSync(path.join(runDir, 'claude-stderr.txt'), run.stderr);
  return { ...run, ...classify(run) };
}

// Self-heal fallback: when a run fails for a real reason (not a usage limit or network drop),
// a second Claude Code session reads the logs, fixes the cause and finishes the run.
const HEAL_MARK = 'SELF-HEAL RUN.';
const SKILL_DIR = path.join(require('os').homedir(), '.claude', 'skills', 'article-pipeline');

function healPrompt(attempt, why) {
  return [
    HEAL_MARK, 'The headless article run in this folder failed (attempt ' + attempt + '): ' + why + '.',
    'Do not ask questions. 1) Read claude-stdout.txt, claude-stderr.txt, runner-row.log and R/log.txt, R/state.json.',
    '2) Find the root cause. 3) Fix it: you may edit files in this folder and in ' + SKILL_DIR + ' (the skill scripts/config).',
    'Never change the meaning of form.json, never delete other runs, never touch credentials, token.json or .env.',
    '4) Finish the job: run the article-pipeline skill again on ./form.json, using ./R, and write the package to ./out.',
    '5) Write HEAL_REPORT.md here: cause, what you changed, result. If it cannot be fixed, end your reply with a line starting FATAL: and the reason.',
  ].join(' ');
}

async function healSkill(cfg, runDir, attempt, why) {
  const run = await spawnClaude(cfg, { cwd: runDir, prompt: healPrompt(attempt, why), model: cfg.claudeModel, timeoutMs: cfg.rowTimeoutMinutes * 60000, addDirs: [SKILL_DIR] });
  fs.writeFileSync(path.join(runDir, 'heal-stdout.txt'), run.stdout);
  fs.writeFileSync(path.join(runDir, 'heal-stderr.txt'), run.stderr);
  return { ...run, ...classify(run) };
}

// Tiny call to see whether the limit has lifted.
async function probe(cfg) {
  fs.mkdirSync(PATHS.runs, { recursive: true });
  const run = await spawnClaude(cfg, { cwd: PATHS.runs, prompt: 'reply OK', model: cfg.claudeModel, timeoutMs: 5 * 60000 });
  return { ...run, ...classify(run) };
}

module.exports = { runSkill, healSkill, healPrompt, probe, parseResetTime, classify, claudeBin, HEADLESS_PROMPT, ALLOWED_TOOLS, LIMIT_RE, NET_RE };
