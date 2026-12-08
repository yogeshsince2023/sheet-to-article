#!/usr/bin/env node
'use strict';
// Sheet-to-Article.
//   node runner.js           main loop (Task Scheduler starts this through start-runner.bat)
//   node runner.js --login   Google sign-in, saves token.json
//   node runner.js --check   checks the sheet header, dropdown, Drive folder, Claude and the skill
//   node runner.js --once    process Queued rows, then exit (testing)
//
// The runner only moves data: sheet row -> form.json -> article-pipeline skill (claude -p)
// -> Google Doc + zip in Drive -> output columns. All writing is done by the skill.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const AdmZip = require('adm-zip');
const { PATHS, loadConfig, log, stamp, hhmm, sleep } = require('./config');
const { login, isAuthError } = require('./google-auth');
const { Sheet, STATUS, statusOf, FORM_FIELDS, REQUIRED, TOUR_REQUIRED, COLS, OUTPUT_KEYS, norm } = require('./sheet');
const { Drive } = require('./drive');
const { notify } = require('./alert');
const claude = require('./claude');

const SKILL_DIR = path.join(os.homedir(), '.claude', 'skills', 'article-pipeline');
const CELL_MAX = 50000;
const readJ = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
const writeJ = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 2));

// ---------------------------------------------------------------- lock
function takeLock() {
  fs.mkdirSync(path.dirname(PATHS.lock), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      const fd = fs.openSync(PATHS.lock, 'wx');
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      const release = () => { try { if (fs.readFileSync(PATHS.lock, 'utf8') === String(process.pid)) fs.unlinkSync(PATHS.lock); } catch (e) { /* gone */ } };
      process.on('exit', release);
      for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sig, () => { release(); process.exit(130); });
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const pid = Number(fs.readFileSync(PATHS.lock, 'utf8'));
      let alive = false;
      try { if (pid) { process.kill(pid, 0); alive = true; } } catch (err) { alive = err.code === 'EPERM'; }
      if (alive) return false;
      log('Removing stale lock from process ' + pid + '.');
      fs.unlinkSync(PATHS.lock);
    }
  }
  return false;
}

// ---------------------------------------------------------------- per-row helpers
function rowLog(id, msg) {
  log('[' + id + '] ' + msg);
  try {
    fs.mkdirSync(path.join(PATHS.runs, id), { recursive: true });
    fs.appendFileSync(path.join(PATHS.runs, id, 'runner-row.log'), stamp() + ' ' + msg + '\n');
  } catch (e) { /* ignore */ }
}

function attemptsStore() { try { return readJ(PATHS.attempts); } catch (e) { return {}; } }
function setAttempts(id, n) {
  const a = attemptsStore();
  if (n) a[id] = n; else delete a[id];
  fs.mkdirSync(PATHS.runs, { recursive: true });
  writeJ(PATHS.attempts, a);
}

// Moves runs\<id> aside to runs\<id>.<tag>N (keeps old attempts for debugging).
function archiveRunDir(id, tag) {
  const dir = path.join(PATHS.runs, id);
  if (!fs.existsSync(dir)) return null;
  let n = 1;
  while (fs.existsSync(dir + '.' + tag + n)) n++;
  const keepLog = path.join(dir, 'runner-row.log');
  const logText = fs.existsSync(keepLog) ? fs.readFileSync(keepLog) : null;
  fs.renameSync(dir, dir + '.' + tag + n);
  if (logText) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(keepLog, logText); }
  return dir + '.' + tag + n;
}

// Sheet row -> form.json (labels from templates/form.example.json). Returns { form, missing }.
function buildForm(row, map) {
  const form = {};
  for (const f of FORM_FIELDS) form[f] = ('form:' + f) in map ? row.get('form:' + f) : '';
  // One URL per line in the cell; the skill wants them joined by newlines.
  form['YouTube video URLs'] = form['YouTube video URLs'].split(/[\s,]+/).map((x) => x.trim()).filter(Boolean).join('\n');
  // The skill's validate_request.js has no Cancellation policy field: pass it as an editorial instruction.
  const cancel = row.get('cancellation');
  if (cancel) {
    form['Editorial instructions'] = [form['Editorial instructions'], 'Cancellation policy (use exactly as given, do not change or add to it): ' + cancel].filter(Boolean).join('\n\n');
  }
  form['Audio transcription permission'] = 'Captions only';
  form['Reviewer email'] = '';
  const missing = REQUIRED.filter((f) => !form[f]);
  if (/^tour$/i.test(form['Page type'])) missing.push(...TOUR_REQUIRED.filter((f) => !form[f]));
  return { form, missing };
}

function findPackage(runDir) {
  const out = path.join(runDir, 'out');
  const resultFile = path.join(out, 'result.json');
  if (!fs.existsSync(resultFile)) return null;
  let result;
  try { result = readJ(resultFile); } catch (e) { return null; }
  const zips = fs.readdirSync(out).filter((f) => /\.zip$/i.test(f)).map((f) => path.join(out, f));
  if (!zips.length) return null;
  zips.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  const pref = zips.find((z) => result.requestId && path.basename(z).startsWith(result.requestId)) || zips[0];
  return { result, zip: pref };
}

// Windows virus scanners can lock a just-written file for a moment: retry a few times.
function writeRetry(file, data) {
  for (let i = 0; ; i++) {
    try { return fs.writeFileSync(file, data); } catch (e) {
      if (i >= 8 || !/^(EPERM|EBUSY)$/.test(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
}

// Reads what the sheet needs from the package (result.json first, then files in the zip).
function readPackage(pkg, runDir) {
  const zip = new AdmZip(pkg.zip);
  const text = (name) => { const e = zip.getEntry(name); return e ? zip.readAsText(e, 'utf8') : ''; };
  let cms = pkg.result.cms || {};
  if (!cms.article) { try { cms = JSON.parse(text('cms-draft.json')); } catch (e) { /* keep */ } }
  const article = cms.article || {};
  const seo = cms.seo || {};
  const md = text('content.md');
  const h1 = (md.match(/^#\s+(.+)$/m) || [])[1] || '';
  const docxEntry = zip.getEntry('content.docx');
  let docxPath = null;
  if (docxEntry) { docxPath = path.join(runDir, 'content.docx'); writeRetry(docxPath, docxEntry.getData()); }
  const tasks = cms.publicationTasks || [];
  return {
    status: pkg.result.status || cms.status || '',
    title: String(article.title || h1 || '').trim(),
    metaTitle: String(seo.metaTitle || article.metaTitle || '').trim(),
    metaDescription: String(seo.metaDescription || article.metaDescription || '').trim(),
    markdown: md,
    openItems: (Array.isArray(tasks) ? tasks : [tasks]).map(String).filter(Boolean).join('\n'),
    docxPath,
  };
}

// Drive file name "<RequestID> – <Final title>" (Drive accepts any characters; only line breaks are removed).
const fileName = (id, title) => (id + ' – ' + (title || 'Untitled')).replace(/[\r\n\t]+/g, ' ').slice(0, 180).trim();

// Google Sheet + Drive for the client; local Excel workbook + output folder for demo/testing.
function makeBackends(cfg) {
  if (cfg.backend === 'excel') {
    const { ExcelSheet } = require('./excel-sheet');
    const { LocalDrive } = require('./local-drive');
    return { sheet: new ExcelSheet(cfg), drive: new LocalDrive(cfg) };
  }
  return { sheet: new Sheet(cfg), drive: new Drive(cfg) };
}

async function sleepUntil(t) { while (Date.now() < t) await sleep(Math.min(60000, t - Date.now())); }

// ---------------------------------------------------------------- the runner
class Runner {
  constructor(cfg, opts = {}) {
    this.cfg = cfg;
    this.once = Boolean(opts.once);
    this.connect();
  }

  connect() { Object.assign(this, makeBackends(this.cfg)); }

  st(key) { return (this.statusNames && this.statusNames[key]) || STATUS[key]; }

  // Use the exact spelling the Status dropdown uses (e.g. "-" vs "–").
  async loadStatusNames(map) {
    try {
      const opts = await this.sheet.statusOptions(map);
      if (!opts) return;
      this.statusNames = {};
      for (const [k, v] of Object.entries(STATUS)) {
        const hit = opts.find((o) => norm(o) === norm(v));
        if (hit) this.statusNames[k] = hit;
        else log('WARNING: the Status dropdown has no "' + v + '" value. Add it to the dropdown.');
      }
    } catch (e) { log('Could not read the Status dropdown (' + e.message + '); using default names.'); }
  }

  async write(id, fields) {
    const f = { ...fields };
    if (f.status) f.status = this.st(f.status);
    await this.sheet.writeRow(id, f);
    if (['error', 'done', 'doneNotes'].includes(fields.status)) await notify(this.cfg, id, f.status, f.notes);
  }

  // Rows left Running / Waiting for limit after a crash or reboot go back to Queued.
  // Only one runner can hold the lock, so any such row at this point is stale.
  async recover(data) {
    for (const r of data.rows) {
      const s = statusOf(r.get('status'));
      if (s === 'running' || s === 'waiting') {
        log('Recover row ' + r.rowNumber + ' (' + (r.get('requestId') || 'no ID') + '): ' + r.get('status') + ' -> Queued');
        await this.sheet.writeAt(data.map, r.rowNumber, { status: this.st('queued') });
        r.cells[data.map.status] = this.st('queued');
      }
    }
  }

  async loop() {
    let first = true;
    for (;;) {
      try {
        const data = await this.sheet.read();
        if (first) { await this.loadStatusNames(data.map); first = false; }
        await this.recover(data);
        const row = data.rows.find((r) => statusOf(r.get('status')) === 'queued');
        if (!row) {
          if (this.once) { log('No Queued rows. Exiting (--once).'); return; }
          await sleep(this.cfg.pollMinutes * 60000);
          continue;
        }
        await this.processRow(row, data);
      } catch (e) {
        if (e.signInNeeded || isAuthError(e)) {
          log('Google sign-in needed: run setup.bat (' + e.message + '). Checking again in 30 minutes.');
          if (this.once) throw e;
          await sleep(30 * 60000);
          try { this.connect(); } catch (err) { /* still no token */ }
          continue;
        }
        log('ERROR in loop: ' + (e.stack || e.message));
        if (this.once) throw e;
        await sleep(this.cfg.pollMinutes * 60000);
      }
    }
  }

  async processRow(row, data) {
    // Request ID: blank -> ART-<row number> (made unique), written to the row so later writes can find it.
    let id = row.get('requestId');
    if (!id) {
      const taken = new Set(data.rows.map((r) => r.get('requestId')).filter(Boolean));
      id = 'ART-' + String(row.rowNumber).padStart(3, '0');
      for (let n = 2; taken.has(id); n++) id = 'ART-' + String(row.rowNumber).padStart(3, '0') + '-' + n;
      await this.sheet.writeAt(data.map, row.rowNumber, { requestId: id });
    }
    if (/[\\/:*?"<>|]/.test(id)) {
      await this.sheet.writeAt(data.map, row.rowNumber, { status: this.st('error'), notes: 'Request ID has characters a folder name cannot use: ' + id });
      return;
    }

    const { form, missing } = buildForm(row, data.map);
    if (missing.length) {
      rowLog(id, 'Error: missing ' + missing.join(', '));
      await this.write(id, { status: 'error', notes: missing.map((f) => 'missing ' + f).join('; ') });
      return;
    }

    const runDir = path.join(PATHS.runs, id);
    // A row that was finished before and is Queued again gets a fresh run.
    if (fs.existsSync(path.join(runDir, 'uploaded.json'))) archiveRunDir(id, 'prev');

    let pkg = findPackage(runDir);
    const waits = { count: 0, minutes: 0 };
    if (pkg) {
      rowLog(id, 'Package already on disk from an earlier run; uploading it (Claude is not run again).');
      await this.write(id, { status: 'running', notes: 'Resumed ' + stamp() + ': uploading the finished package' });
    } else {
      pkg = await this.generate(id, form, waits);
      if (!pkg) return;
    }
    await this.deliver(id, pkg, waits);
  }

  // Runs Claude until a package exists. Limit waits do not count as attempts.
  async generate(id, form, waits) {
    const runDir = path.join(PATHS.runs, id);
    for (;;) {
      const attempt = (attemptsStore()[id] || 0) + 1;
      await this.write(id, { status: 'running', notes: 'Started ' + stamp() + ' · attempt ' + attempt + '/' + this.cfg.maxAttemptsPerRow + (waits.count ? ' · limit waits ' + waits.count : '') });
      // Clean run folder; earlier tries stay as <id>.attemptN.
      if (fs.existsSync(path.join(runDir, 'form.json'))) archiveRunDir(id, 'attempt');
      fs.mkdirSync(runDir, { recursive: true });
      writeJ(path.join(runDir, 'form.json'), form);
      rowLog(id, 'Claude run, attempt ' + attempt + ' (timeout ' + this.cfg.rowTimeoutMinutes + ' min)');
      const t0 = Date.now();
      const res = await claude.runSkill(this.cfg, runDir);
      rowLog(id, 'Claude finished in ' + Math.round((Date.now() - t0) / 60000) + ' min, exit ' + res.exitCode + (res.timedOut ? ' (timed out)' : '') + (res.limit ? ' (usage limit)' : ''));

      const pkg = findPackage(runDir);
      if (pkg) return pkg;

      if (res.limit) {
        await this.waitForLimit(id, res, waits);
        continue;
      }
      if (res.network && await this.waitForNetwork(id, res, waits)) continue;
      setAttempts(id, attempt);
      const why = res.timedOut ? 'timed out after ' + this.cfg.rowTimeoutMinutes + ' min'
        : res.network ? 'Claude could not connect for ' + this.cfg.networkMaxWaitHours + ' h (network or Claude service)'
        : 'no package (exit ' + res.exitCode + ')';
      // Fallback: let Claude Code diagnose and fix the failure, then finish the run itself.
      if (this.cfg.healEnabled && !res.network && (waits.heals || 0) < this.cfg.healMaxPerRow) {
        waits.heals = (waits.heals || 0) + 1;
        rowLog(id, 'Self-heal ' + waits.heals + '/' + this.cfg.healMaxPerRow + ': Claude Code is fixing the failure (' + why + ')');
        await this.write(id, { status: 'running', notes: 'Self-heal ' + waits.heals + ' started ' + stamp() + ' · ' + why });
        const h = await claude.healSkill(this.cfg, runDir, attempt, why);
        const healed = findPackage(runDir);
        rowLog(id, 'Self-heal ' + (healed ? 'worked' : 'did not produce a package') + ' (exit ' + h.exitCode + ')');
        if (healed) return healed;
      }
      if (attempt >= this.cfg.maxAttemptsPerRow) {
        rowLog(id, 'Error after ' + attempt + ' attempts: ' + why);
        await this.write(id, { status: 'error', notes: 'Failed after ' + attempt + ' attempts: ' + why + '. Last output:\n' + res.tail });
        setAttempts(id, 0);
        return null;
      }
      rowLog(id, 'Attempt ' + attempt + ' failed: ' + why + '. Retrying.');
    }
  }

  async waitForLimit(id, res, waits) {
    for (;;) {
      const until = res.resetAt ? new Date(Math.max(res.resetAt.getTime(), Date.now()) + this.cfg.limitMarginMinutes * 60000) :new Date(Date.now() + this.cfg.limitFallbackWaitMinutes * 60000);
      waits.count++;
      waits.minutes += Math.max(0, Math.round((until - Date.now()) / 60000));
      rowLog(id, 'Usage limit. Waiting until ' + stamp(until) + (res.resetAt ? ' (reset time from message + 2 min)' : ' (no reset time in message)'));
      try { await this.write(id, { status: 'waiting', notes: 'Usage limit reached ' + hhmm(new Date()) + ' · resumes at ' + hhmm(until) + (until - Date.now() > 20 * 3600000 ? ' on ' + stamp(until).slice(0, 10) : '') }); } catch (e) {
        if (e.signInNeeded) throw e;
        log('Could not mark row as waiting: ' + e.message);
      }
      await sleepUntil(until.getTime());
      if (res.resetAt) return; // reset time known: rerun the row; a still-active limit is caught again
      const p = await claude.probe(this.cfg);
      if (!p.limit && !p.failed) return;
      if (!p.limit) { rowLog(id, 'Test call failed without a limit message; rerunning the row.'); return; }
      res = p;
    }
  }

  // Network or Claude-service error: wait (5, 10, 20, 30, 30... min), check with a tiny call,
  // then rerun the row. Not counted as an attempt until the waits pass NETWORK_MAX_WAIT_HOURS.
  // Returns true to rerun the row, false to count this failure as an attempt.
  async waitForNetwork(id, res, waits) {
    if (!waits.netSince) waits.netSince = Date.now();
    for (;;) {
      if (Date.now() - waits.netSince >= this.cfg.networkMaxWaitHours * 3600000) {
        rowLog(id, 'Network problem for over ' + this.cfg.networkMaxWaitHours + ' h; counting it as a failed attempt.');
        waits.netSince = Date.now(); // the next attempt gets a fresh wait window
        return false;
      }
      const mins = Math.min(30, this.cfg.networkWaitMinutes * 2 ** Math.min(waits.netCount || 0, 3));
      const until = new Date(Date.now() + mins * 60000);
      waits.netCount = (waits.netCount || 0) + 1;
      waits.netMinutes = (waits.netMinutes || 0) + Math.round(mins);
      rowLog(id, 'Claude could not connect (' + res.tail.split(/\r?\n/).pop().slice(0, 160) + '). Waiting until ' + stamp(until) + ', then retrying.');
      try { await this.write(id, { status: 'waiting', notes: 'Network or Claude service problem ' + hhmm(new Date()) + ' · retrying at ' + hhmm(until) }); } catch (e) {
        if (e.signInNeeded) throw e;
        log('Could not mark row as waiting: ' + e.message);
      }
      await sleepUntil(until.getTime());
      const p = await claude.probe(this.cfg);
      if (!p.network) return true; // connected again (a limit here is caught by the rerun)
      res = p;
    }
  }

  // Upload to Drive (once), then write the outputs into the row in one call.
  async deliver(id, pkg, waits) {
    const runDir = path.join(PATHS.runs, id);
    const info = readPackage(pkg, runDir);
    const name = fileName(id, info.title);
    const driveFile = path.join(runDir, 'drive.json');
    let up = fs.existsSync(driveFile) ? readJ(driveFile) : {};
    if (!up.doc && info.docxPath) { up.doc = await this.drive.uploadDocxAsDoc(info.docxPath, name); writeJ(driveFile, up); }
    if (!up.zip) { up.zip = await this.drive.uploadZip(pkg.zip, name + '.zip'); writeJ(driveFile, up); }
    rowLog(id, 'Uploaded: doc ' + (up.doc ? up.doc.link : '(no docx in package)') + ', zip ' + up.zip.link);

    const notes = ['Done ' + stamp(), 'attempts ' + ((attemptsStore()[id] || 0) + 1)];
    if (waits.count) notes.push('limit waits ' + waits.count + ' (~' + waits.minutes + ' min)');
    if (waits.netCount) notes.push('network waits ' + waits.netCount + ' (~' + waits.netMinutes + ' min)');
    if (!info.docxPath) notes.push('package had no content.docx');
    let content = info.markdown;
    if (content.length > CELL_MAX) {
      const note = '\n\n[Cut at ' + (CELL_MAX - 200) + ' characters: the full text is in the Output document.]';
      content = content.slice(0, CELL_MAX - 200) + note;
      notes.push('content cut to fit the cell (' + info.markdown.length + ' chars), full text in the Doc');
    }
    const ready = info.status === 'ready_to_publish';
    await this.write(id, {
      status: ready ? 'done' : 'doneNotes',
      finalTitle: info.title,
      metaTitle: info.metaTitle,
      metaDescription: info.metaDescription,
      content,
      pipelineStatus: info.status,
      openItems: info.openItems,
      packageFile: up.zip.link,
      completedOn: stamp(),
      outputDoc: up.doc ? up.doc.link : '',
      notes: notes.join(' · '),
    });
    writeJ(path.join(runDir, 'uploaded.json'), { at: new Date().toISOString(), ...up });
    setAttempts(id, 0);
    rowLog(id, (ready ? 'Done' : 'Done – check notes') + ' (' + info.status + ')');
  }
}

function configProblem(cfg) {
  if (cfg.backend === 'excel') return cfg.excelFile ? (fs.existsSync(cfg.excelFile) ? '' : 'EXCEL_FILE not found: ' + cfg.excelFile) : 'EXCEL_FILE is empty in .env';
  if (!cfg.sheetId) return 'SHEET_ID is empty in .env';
  if (!cfg.driveFolderId) return 'DRIVE_FOLDER_ID is empty in .env';
  return '';
}

// ---------------------------------------------------------------- --check
async function check(cfg) {
  let ok = true;
  const bad = (m) => { ok = false; console.log('FAIL  ' + m); };
  const good = (m) => console.log('OK    ' + m);
  const warn = (m) => console.log('WARN  ' + m);

  const missing = configProblem(cfg);
  if (missing) bad(missing);
  good('Backend: ' + cfg.backend + (cfg.backend === 'excel' ? ' (' + cfg.excelFile + ' -> ' + cfg.outputDir + ')' : ''));

  const v = spawnSync(claude.claudeBin(cfg) + ' --version', { shell: true, encoding: 'utf8' });
  v.status === 0 ? good('Claude Code ' + v.stdout.trim()) : bad('Claude Code not found: install it and run "claude" once to sign in');
  if (v.status === 0) {
    // A real headless call with the configured model: catches "not signed in", "version too old for this model", limits.
    const p = await claude.probe(cfg);
    if (!p.failed) good('Claude headless test call with ' + cfg.claudeModel + ' answered');
    else if (p.limit) warn('Claude usage limit is active right now; the runner will wait for it');
    else bad('Claude headless test call failed: ' + (p.text || p.tail).slice(0, 300) + (/claude update/i.test(p.text) ? '  -> run: claude update' : ''));
  }

  const skillMd = path.join(SKILL_DIR, 'SKILL.md');
  if (!fs.existsSync(skillMd)) bad('Skill missing: ' + skillMd);
  else if (!/HEADLESS RUN/.test(fs.readFileSync(skillMd, 'utf8'))) bad('Skill has no HEADLESS RUN rule: copy the skill from this folder again (setup.bat)');
  else good('Skill found with HEADLESS rule');

  if (missing) { console.log('\nCHECK FAILED: fix the FAIL lines above'); return false; }
  const { sheet, drive } = makeBackends(cfg);
  const data = await sheet.read();
  good(sheet.describe() + ', tab "' + cfg.sheetTab + '": ' + data.headers.filter(Boolean).length + ' headers, ' + data.rows.length + ' data rows');
  for (const [key, names] of Object.entries(COLS)) {
    const needed = ['requestId', 'status', ...OUTPUT_KEYS].includes(key) || REQUIRED.includes(key.replace('form:', ''));
    if (key in data.map) console.log('      ' + names[0].padEnd(42) + ' -> column ' + require('./sheet').colLetter(data.map[key]) + ' "' + data.headers[data.map[key]] + '"');
    else (needed ? bad : warn)('column not found: "' + names[0] + '"');
  }
  const unmatched = data.headers.map((h, i) => (h && !Object.values(data.map).includes(i) ? h : null)).filter(Boolean);
  if (unmatched.length) warn('headers the runner ignores: ' + unmatched.join(' | '));

  const opts = await sheet.statusOptions(data.map);
  if (!opts) warn('Status column has no dropdown at row ' + cfg.firstDataRow);
  else {
    const miss = Object.values(STATUS).filter((s) => !opts.some((o) => norm(o) === norm(s)));
    miss.length ? bad('Status dropdown lacks: ' + miss.join(', ') + ' (has: ' + opts.join(', ') + ')') : good('Status dropdown has all 7 values');
  }

  // Test write: put a note in the Runner notes cell of the hint row, read it back, restore it.
  if ('notes' in data.map) good('Wrote and cleared a test note in ' + (await sheet.testWrite(data.map)));

  const folder = await drive.checkFolder();
  good('Output folder "' + folder.name + '" is writable');
  console.log(ok ? '\nCHECK PASSED' : '\nCHECK FAILED: fix the FAIL lines above');
  return ok;
}

// ---------------------------------------------------------------- main
async function main() {
  const args = process.argv.slice(2);
  const cfg = loadConfig();
  if (args.includes('--login')) { await login(); return; }
  if (args.includes('--check')) { process.exitCode = (await check(cfg)) ? 0 : 1; return; }

  if (!takeLock()) { log('Another copy of the runner is already running (runner.lock). Exiting.'); process.exitCode = 0; return; }
  log('Runner started (pid ' + process.pid + ', model ' + cfg.claudeModel + ').');
  if (configProblem(cfg)) { log(configProblem(cfg) + '. Run setup.bat.'); process.exitCode = 1; return; }

  const doc = spawnSync(process.execPath, [path.join(SKILL_DIR, 'scripts', 'run.js'), 'doctor'], { encoding: 'utf8', timeout: 60000 });
  log('Skill doctor: ' + ((doc.stdout || '') + (doc.stderr || '') + (doc.error ? doc.error.message : '')).trim().replace(/\r?\n/g, ' | '));

  let runner;
  for (;;) {
    try { runner = new Runner(cfg, { once: args.includes('--once') }); break; } catch (e) {
      if (!e.signInNeeded) throw e;
      log('Google sign-in needed: run setup.bat (' + e.message + '). Checking again in 30 minutes.');
      if (args.includes('--once')) { process.exitCode = 1; return; }
      await sleep(30 * 60000);
    }
  }
  await runner.loop();
}

if (require.main === module) {
  main().catch((e) => { log('FATAL: ' + (e.stack || e.message)); process.exitCode = 1; });
}

module.exports = { buildForm, findPackage, readPackage, fileName, Runner };
