'use strict';
// Settings from .env (next to this file), shared paths, and the runner log.
const fs = require('fs');
const path = require('path');

// RUNNER_HOME lets the offline tests use a temp folder; normally this is the runner folder.
const ROOT = process.env.RUNNER_HOME || __dirname;
const PATHS = {
  root: ROOT,
  env: path.join(ROOT, '.env'),
  credentials: path.join(ROOT, 'credentials.json'),
  token: path.join(ROOT, 'token.json'),
  lock: path.join(ROOT, 'runner.lock'),
  runs: path.join(ROOT, 'runs'),
  logs: path.join(ROOT, 'logs'),
  runnerLog: path.join(ROOT, 'logs', 'runner.log'),
  limitLog: path.join(ROOT, 'logs', 'limit-messages.log'),
  attempts: path.join(ROOT, 'runs', 'attempts.json'),
};

function parseEnv(text) {
  const out = {};
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    let v = line.slice(i + 1).trim();
    if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1);
    out[line.slice(0, i).trim()] = v;
  }
  return out;
}

function loadConfig() {
  const env = fs.existsSync(PATHS.env) ? parseEnv(fs.readFileSync(PATHS.env, 'utf8')) : {};
  const get = (k, d) => (env[k] !== undefined && env[k] !== '' ? env[k] : process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : d);
  const num = (k, d) => {
    const n = Number(get(k, d));
    return Number.isFinite(n) && n > 0 ? n : d;
  };
  const abs = (p) => (p ? path.resolve(ROOT, p) : '');
  return {
    // google (client setup) or excel (local workbook: demo and offline testing)
    backend: String(get('BACKEND', 'google')).toLowerCase() === 'excel' ? 'excel' : 'google',
    excelFile: abs(get('EXCEL_FILE', '')),
    outputDir: abs(get('OUTPUT_DIR', 'output')),
    excelRetrySeconds: num('EXCEL_RETRY_SECONDS', 60),
    sheetId: get('SHEET_ID', ''),
    sheetTab: get('SHEET_TAB', 'Content Requests'),
    firstDataRow: num('FIRST_DATA_ROW', 3),
    driveFolderId: get('DRIVE_FOLDER_ID', ''),
    claudeModel: get('CLAUDE_MODEL', 'claude-opus-5-5'),
    pollMinutes: num('POLL_MINUTES', 5),
    rowTimeoutMinutes: num('ROW_TIMEOUT_MINUTES', 120),
    limitFallbackWaitMinutes: num('LIMIT_FALLBACK_WAIT_MINUTES', 30),
    limitMarginMinutes: Number(get('LIMIT_MARGIN_MINUTES', 2)) >= 0 ? Number(get('LIMIT_MARGIN_MINUTES', 2)) : 2,
    maxAttemptsPerRow: num('MAX_ATTEMPTS_PER_ROW', 3),
    // Network / Claude service errors: first wait, doubled each time up to 30 min; these waits
    // are not attempts until they add up to NETWORK_MAX_WAIT_HOURS for one row.
    networkWaitMinutes: num('NETWORK_WAIT_MINUTES', 5),
    networkMaxWaitHours: num('NETWORK_MAX_WAIT_HOURS', 6),
    // Self-heal: after a failed run, Claude Code diagnoses the logs, fixes the cause and reruns.
    healEnabled: !/^(0|false|no|off)$/i.test(String(get('HEAL_ENABLED', 'true'))),
    healMaxPerRow: Number(get('HEAL_MAX_PER_ROW', 2)) >= 0 ? Number(get('HEAL_MAX_PER_ROW', 2)) : 2,
    alertWebhookUrl: get('ALERT_WEBHOOK_URL', ''),
    supadataApiKey: get('SUPADATA_API_KEY', ''),
    serperApiKey: get('SERPER_API_KEY', ''),
    claudeCmd: get('CLAUDE_CMD', ''),
    // Retry delays for Google API errors (minutes). Tests shrink these.
    googleBackoffMinutes: (get('GOOGLE_BACKOFF_MINUTES', '1,2,4,8') + '').split(',').map(Number).filter((x) => x >= 0),
  };
}

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
const hhmm = (d) => stamp(d).slice(11);

function log(msg) {
  const line = stamp() + ':' + String(new Date().getSeconds()).padStart(2, '0') + ' ' + msg;
  console.log(line);
  try {
    fs.mkdirSync(PATHS.logs, { recursive: true });
    fs.appendFileSync(PATHS.runnerLog, line + '\n');
  } catch (e) { /* logging must never stop the runner */ }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { PATHS, loadConfig, parseEnv, log, stamp, hhmm, sleep };
