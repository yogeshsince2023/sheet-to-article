#!/usr/bin/env node
'use strict';
// Offline acceptance tests: the real runner, sheet and drive code against an in-memory
// Google Sheet + Drive and the fake Claude (tests/fake-claude.js). No Google or Claude account used.
// Covers guide tests 1-6 and 8-10 plus extras. Test 7 (reboot) is simulated by a stale Running row.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bbrunner-test-'));
const PLAN = path.join(HOME, 'plan.json');
Object.assign(process.env, {
  RUNNER_HOME: HOME,
  CLAUDE_CMD: 'node "' + path.join(__dirname, 'fake-claude.js') + '"',
  FAKE_PLAN: PLAN,
  SHEET_ID: 'test-sheet', DRIVE_FOLDER_ID: 'test-folder',
  GOOGLE_BACKOFF_MINUTES: '0,0,0,0',
  LIMIT_FALLBACK_WAIT_MINUTES: '0.01', LIMIT_MARGIN_MINUTES: '0', NETWORK_WAIT_MINUTES: '0.005',
  POLL_MINUTES: '0.01', MAX_ATTEMPTS_PER_ROW: '2', ROW_TIMEOUT_MINUTES: '0.1',
});
const { loadConfig } = require('../config');
const { Sheet, STATUS, mapHeaders } = require('../sheet');
const { Drive } = require('../drive');
const { Runner } = require('../runner');
const { parseResetTime, classify } = require('../claude');

const HEAD = ['Request ID', 'Status', 'Your name', 'Page type', 'Topic', 'Primary keyword', 'YouTube video URLs', 'Secondary keywords',
  'Target location', 'Distance reference point (Landing pages)', 'Existing page URL', 'Supporting source URLs', 'Websites to exclude from Google research',
  'Target length (words)', 'Internal links to include', 'Target audience', 'Tone', 'Editorial instructions', 'Tour price', 'Tour duration', 'Departure dates / days',
  'Pickup / meeting points', 'Day-by-day itinerary', 'Inclusions', 'Exclusions', 'Booking URL', 'Cancellation policy',
  'Final title (H1)', 'Meta title', 'Meta description', 'Final content (Markdown)', 'Word count', 'Pipeline status', 'Open items for reviewer', 'Package file', 'Completed on', 'Output document', 'Runner notes'];
const C = (h) => HEAD.indexOf(h);
const TOUR = { 'Tour price': '₹9,999', 'Tour duration': '3D/2N', 'Departure dates / days': 'Fridays', 'Pickup / meeting points': 'Jaipur', 'Day-by-day itinerary': 'Day 1 ...', Inclusions: 'Stay', Exclusions: 'Flights', 'Booking URL': 'https://example.com/x' };

function row(fields) {
  const r = HEAD.map(() => '');
  for (const [k, v] of Object.entries(fields)) r[C(k)] = v;
  r[C('Word count')] = '=WORDCOUNT';
  return r;
}
const blog = (id, topic, extra = {}) => row({ 'Request ID': id, Status: 'Queued', 'Your name': 'Team', 'Page type': 'Blog', Topic: topic, 'Primary keyword': topic + ' kw', 'YouTube video URLs': 'https://youtu.be/aaaaaaaaaaa\nhttps://youtu.be/bbbbbbbbbbb', ...extra });

// ---- in-memory Sheets + Drive APIs --------------------------------------------------------
function fakeSheets(grid, hooks = {}) {
  const history = [];
  const cellRef = (range) => {
    const m = range.match(/!([A-Z]+)(\d+)$/);
    let col = 0;
    for (const ch of m[1]) col = col * 26 + ch.charCodeAt(0) - 64;
    return { r: Number(m[2]) - 1, c: col - 1 };
  };
  const api = {
    history,
    spreadsheets: {
      values: {
        async get({ range }) {
          if (!/![A-Z]+\d+$/.test(range)) return { data: { values: grid.map((r) => r.slice()) } };
          const { r, c } = cellRef(range);
          return { data: { values: [[(grid[r] || [])[c] || '']] } };
        },
        async batchUpdate({ requestBody }) {
          if (hooks.failWrites && hooks.failWrites-- > 0) { const e = new Error('backend error'); e.code = 503; throw e; }
          for (const u of requestBody.data) {
            const { r, c } = cellRef(u.range);
            while (grid.length <= r) grid.push([]);
            grid[r][c] = u.values[0][0];
            history.push({ row: r + 1, col: HEAD[c], value: u.values[0][0] });
          }
          if (hooks.afterWrite) hooks.afterWrite(grid);
          return { data: {} };
        },
      },
      async get() { return { data: { sheets: [{ data: [{ rowData: [{ values: [{ dataValidation: { condition: { type: 'ONE_OF_LIST', values: Object.values(STATUS).map((v) => ({ userEnteredValue: v })) } } }] }] }] }] } }; },
    },
  };
  return api;
}
function fakeDrive(hooks = {}) {
  let n = 0;
  const files = [];
  return {
    files,
    files_api: null,
    filesApi: {
      async create({ requestBody, media }) {
        if (hooks.failUploads && hooks.failUploads-- > 0) { const e = new Error('ECONNRESET'); e.code = 'ECONNRESET'; throw e; }
        await new Promise((r) => { media.body.on('data', () => {}); media.body.on('close', r); });
        n++;
        files.push(requestBody);
        return { data: { id: 'f' + n, webViewLink: 'https://drive.google.com/file/d/f' + n + (requestBody.mimeType ? '/doc' : '/zip') } };
      },
      async get() { return { data: { name: 'test', mimeType: 'application/vnd.google-apps.folder' } }; },
    },
  };
}

function makeRunner(grid, hooks = {}) {
  const cfg = loadConfig();
  const sheet = Object.create(Sheet.prototype);
  Object.assign(sheet, { cfg, tabRef: "'Content Requests'", api: fakeSheets(grid, hooks) });
  const fd = fakeDrive(hooks);
  const drive = Object.create(Drive.prototype);
  Object.assign(drive, { cfg, api: { files: fd.filesApi } });
  const runner = Object.create(Runner.prototype);
  Object.assign(runner, { cfg, once: true, sheet, drive });
  return { runner, sheet, drive: fd, history: sheet.api.history };
}

function setPlan(actions) {
  fs.writeFileSync(PLAN, JSON.stringify(actions));
  for (const ext of ['.count', '.calls']) if (fs.existsSync(PLAN + ext)) fs.unlinkSync(PLAN + ext);
}
const calls = () => (fs.existsSync(PLAN + '.calls') ? fs.readFileSync(PLAN + '.calls', 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []);
function freshHome() {
  // On Windows a just-killed child can hold its working folder for a moment: retry, then carry on.
  for (let i = 0; i < 20; i++) {
    try { fs.rmSync(path.join(HOME, 'runs'), { recursive: true, force: true }); return; } catch (e) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); }
  }
  console.log('WARN  could not clear runs/ (a process still holds it)');
}
const grid0 = (...rows) => [HEAD.slice(), HEAD.map(() => 'hint'), ...rows];
const get = (grid, rowNo, h) => (grid[rowNo - 1] || [])[C(h)] || '';

// ---- tiny test framework -------------------------------------------------------------------
let pass = 0, fail = 0;
async function test(name, fn) {
  freshHome();
  try { await fn(); pass++; console.log('PASS  ' + name); } catch (e) { fail++; console.log('FAIL  ' + name + '\n      ' + (e.stack || e.message).split('\n').slice(0, 3).join('\n      ')); }
}
function eq(a, b, what) { if (a !== b) throw new Error((what || 'value') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
function ok(c, what) { if (!c) throw new Error(what); }

(async () => {
  await test('header mapping by name (columns can move)', async () => {
    const m = mapHeaders(['Status', 'Topic *', 'Request ID', 'Distance reference point', 'Runner notes']);
    eq(m.status, 0); eq(m.requestId, 2); eq(m['form:Topic'], 1); eq(m['form:Distance reference point (Landing pages)'], 3); eq(m.notes, 4);
  });

  await test('reset time parsing', async () => {
    const now = new Date(2026, 10, 20, 10, 0);
    eq(parseResetTime('Claude AI usage limit reached|1763700000', now).getTime(), 1763700000 * 1000, 'epoch');
    eq(parseResetTime("You've hit your limit · resets 3pm (Asia/Calcutta)", now).getHours(), 15, '3pm');
    const past = parseResetTime('limit reached, resets at 9:30am', now);
    eq(past.getDate(), 21, 'past time -> tomorrow'); eq(past.getMinutes(), 30);
    eq(parseResetTime('resets Nov 22, 5am', now).getDate(), 22, 'with date');
    eq(Math.round((parseResetTime('resets in 2h 15m', now) - now) / 60000), 135, 'relative');
    eq(parseResetTime('usage limit reached', now), null, 'no time');
  });

  await test('limit detection does not fire on a normal success', async () => {
    const c = classify({ exitCode: 0, timedOut: false, stdout: JSON.stringify({ is_error: false, result: 'Package written. Note: the 5 km limit reached near the fort.' }), stderr: '' });
    ok(!c.limit, 'should not be a limit');
  });

  await test('1. one Blog row: Done, Doc link, title/meta/content filled, Word count untouched', async () => {
    setPlan(['ok']);
    const g = grid0(blog('ART-001', 'Jaipur'));
    const { runner, drive } = makeRunner(g);
    await runner.loop();
    eq(get(g, 3, 'Status'), 'Done'); eq(get(g, 3, 'Final title (H1)'), 'Article: Jaipur'); eq(get(g, 3, 'Meta title'), 'Meta Jaipur');
    eq(get(g, 3, 'Meta description'), 'Description of Jaipur'); ok(get(g, 3, 'Final content (Markdown)').startsWith('# Article: Jaipur'), 'content');
    ok(/\/doc$/.test(get(g, 3, 'Output document')), 'doc link'); ok(/\/zip$/.test(get(g, 3, 'Package file')), 'zip link');
    eq(get(g, 3, 'Pipeline status'), 'ready_to_publish'); eq(get(g, 3, 'Word count'), '=WORDCOUNT', 'formula kept');
    ok(/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(get(g, 3, 'Completed on')), 'date format');
    eq(drive.files[0].mimeType, 'application/vnd.google-apps.document', 'docx converted'); eq(drive.files[0].name, 'ART-001 – Article: Jaipur');
    const form = JSON.parse(fs.readFileSync(path.join(HOME, 'runs', 'ART-001', 'form.json'), 'utf8'));
    eq(form['Audio transcription permission'], 'Captions only'); eq(form['Reviewer email'], '');
    eq(calls()[0].prompt.slice(0, 13), 'HEADLESS RUN.'); ok(calls()[0].args.includes('--model'), 'model flag');
  });

  await test('2. three Queued rows run top to bottom', async () => {
    setPlan(['ok']);
    const g = grid0(blog('ART-001', 'A'), row({ 'Request ID': 'ART-X', Status: 'Draft', Topic: 'skip' }), blog('ART-002', 'B'), blog('ART-003', 'C'));
    const { runner } = makeRunner(g);
    await runner.loop();
    eq(calls().map((c) => path.basename(c.cwd)).join(','), 'ART-001,ART-002,ART-003', 'order');
    eq(get(g, 4, 'Status'), 'Draft', 'Draft untouched');
  });

  await test('3. missing Primary keyword -> Error with reason, next row still runs', async () => {
    setPlan(['ok']);
    const g = grid0(blog('ART-001', 'A', { 'Primary keyword': '' }), blog('ART-002', 'B'));
    const { runner } = makeRunner(g);
    await runner.loop();
    eq(get(g, 3, 'Status'), 'Error'); eq(get(g, 3, 'Runner notes'), 'missing Primary keyword'); eq(get(g, 4, 'Status'), 'Done');
    eq(calls().length, 1, 'Claude called only for the good row');
  });

  await test('4. Tour row missing Inclusions -> Error, no Claude call', async () => {
    setPlan(['ok']);
    const g = grid0(blog('ART-001', 'T', { 'Page type': 'Tour', ...TOUR, Inclusions: '' }));
    const { runner } = makeRunner(g);
    await runner.loop();
    eq(get(g, 3, 'Status'), 'Error'); ok(/missing Inclusions/.test(get(g, 3, 'Runner notes')), 'reason'); eq(calls().length, 0);
  });

  await test('4b. complete Tour row with cancellation policy -> passed via Editorial instructions', async () => {
    setPlan(['ok']);
    const g = grid0(blog('ART-001', 'T', { 'Page type': 'Tour', ...TOUR, 'Cancellation policy': 'Full refund 7 days before' }));
    const { runner } = makeRunner(g);
    await runner.loop();
    eq(get(g, 3, 'Status'), 'Done');
    const form = JSON.parse(fs.readFileSync(path.join(HOME, 'runs', 'ART-001', 'form.json'), 'utf8'));
    ok(/Cancellation policy.*Full refund 7 days before/.test(form['Editorial instructions']), 'cancellation in instructions');
  });

  await test('5. blank YouTube URLs -> allowed, Done', async () => {
    setPlan(['ok']);
    const g = grid0(blog('ART-001', 'A', { 'YouTube video URLs': '' }));
    const { runner } = makeRunner(g);
    await runner.loop();
    eq(get(g, 3, 'Status'), 'Done');
  });

  await test('6. usage limit (no reset time): Waiting for limit, test call, rerun in clean folder, Done', async () => {
    setPlan(['limit', 'ok', 'ok']);
    const g = grid0(blog('ART-001', 'A'));
    const { runner, history } = makeRunner(g);
    await runner.loop();
    eq(get(g, 3, 'Status'), 'Done');
    ok(history.some((h) => h.col === 'Status' && h.value === 'Waiting for limit'), 'was Waiting for limit');
    ok(history.some((h) => h.col === 'Runner notes' && /resumes at \d\d:\d\d/.test(h.value)), 'resumes at HH:mm note');
    eq(calls().map((c) => c.prompt.slice(0, 8)).join('|'), 'HEADLESS|reply OK|HEADLESS', 'skill, probe, skill');
    ok(fs.existsSync(path.join(HOME, 'runs', 'ART-001.attempt1')), 'old folder kept as .attempt1');
    ok(/limit waits 1/.test(get(g, 3, 'Runner notes')), 'notes mention wait');
    ok(fs.existsSync(path.join(HOME, 'logs', 'limit-messages.log')), 'limit text logged');
  });

  await test('6b. usage limit with reset time: waits, reruns without a test call, not counted as attempt', async () => {
    setPlan(['limit-reset', 'limit-reset', 'ok']);
    const g = grid0(blog('ART-001', 'A'));
    const { runner } = makeRunner(g);
    await runner.loop();
    eq(get(g, 3, 'Status'), 'Done'); eq(calls().length, 3); ok(/attempts 1/.test(get(g, 3, 'Runner notes')), 'attempts not counted');
  });

  await test('network error detection: real TLS failure yes, skill FATAL and normal success no', async () => {
    const real = JSON.stringify({ is_error: true, api_error: 'tls_untrusted_ca', result: 'API Error: Unable to connect to API: Self-signed certificate detected (SELF_SIGNED_CERT_IN_CHAIN).' });
    const c = classify({ exitCode: 1, timedOut: false, stdout: real, stderr: '' });
    ok(c.network && !c.limit, 'TLS failure is network');
    ok(classify({ exitCode: 1, timedOut: false, stdout: '', stderr: 'Error: getaddrinfo ENOTFOUND api.anthropic.com' }).network, 'DNS failure is network');
    ok(!classify({ exitCode: 1, timedOut: false, stdout: JSON.stringify({ is_error: true, result: 'FATAL: transcript fetch failed for V1' }), stderr: '' }).network, 'skill FATAL is not network');
    ok(!classify({ exitCode: 0, timedOut: false, stdout: JSON.stringify({ is_error: false, result: 'Package written to ./out' }), stderr: '' }).network, 'success is not network');
  });

  await test('network error: waits, test call, reruns, Done; not counted as an attempt', async () => {
    setPlan(['network', 'network', 'ok', 'ok']);
    const g = grid0(blog('ART-001', 'A'));
    const { runner, history } = makeRunner(g);
    await runner.loop();
    eq(get(g, 3, 'Status'), 'Done');
    eq(calls().map((c) => c.prompt.slice(0, 8)).join('|'), 'HEADLESS|reply OK|reply OK|HEADLESS', 'skill, probe, probe, skill');
    ok(history.some((h) => h.col === 'Runner notes' && /Network or Claude service problem .* retrying at \d\d:\d\d/.test(h.value)), 'waiting note');
    ok(/attempts 1/.test(get(g, 3, 'Runner notes')) && /network waits 2/.test(get(g, 3, 'Runner notes')), 'notes: ' + get(g, 3, 'Runner notes'));
  });

  await test('network error that never clears: counted as attempts after the cap, then Error', async () => {
    setPlan(['network']);
    const g = grid0(blog('ART-001', 'A'), blog('ART-002', 'B'));
    const { runner } = makeRunner(g);
    runner.cfg.networkMaxWaitHours = 0.000005; // ~18 ms
    await runner.loop();
    eq(get(g, 3, 'Status'), 'Error'); ok(/could not connect/.test(get(g, 3, 'Runner notes')), 'reason: ' + get(g, 3, 'Runner notes'));
    eq(get(g, 4, 'Status'), 'Error', 'next row still processed');
  });

  await test('7. reboot mid-run: stale Running row -> Queued -> Done', async () => {
    setPlan(['ok']);
    const g = grid0(blog('ART-001', 'A', { Status: 'Running' }), blog('ART-002', 'B', { Status: 'Waiting for limit' }));
    const { runner, history } = makeRunner(g);
    await runner.loop();
    ok(history.some((h) => h.row === 3 && h.value === 'Queued'), 'set back to Queued');
    eq(get(g, 3, 'Status'), 'Done'); eq(get(g, 4, 'Status'), 'Done');
  });

  await test('7b. reboot after Claude finished: package on disk is uploaded, Claude not rerun', async () => {
    setPlan(['ok']);
    const g = grid0(blog('ART-001', 'A'));
    await makeRunner(g).runner.loop();
    fs.unlinkSync(path.join(HOME, 'runs', 'ART-001', 'uploaded.json')); fs.unlinkSync(path.join(HOME, 'runs', 'ART-001', 'drive.json'));
    g[2][C('Status')] = 'Running';
    setPlan(['fail']);
    await makeRunner(g).runner.loop();
    eq(get(g, 3, 'Status'), 'Done'); eq(calls().length, 0, 'no Claude call');
  });

  await test('8. network down during upload: retries, Claude not rerun', async () => {
    setPlan(['ok']);
    const g = grid0(blog('ART-001', 'A'));
    const { runner } = makeRunner(g, { failUploads: 2, failWrites: 1 });
    await runner.loop();
    eq(get(g, 3, 'Status'), 'Done'); eq(calls().length, 1);
  });

  await test('9. row inserted above a running row: output lands in the right row', async () => {
    setPlan(['ok']);
    const g = grid0(blog('ART-001', 'A'));
    let inserted = false;
    const { runner } = makeRunner(g, { afterWrite: (grid) => { if (!inserted && grid[2][C('Status')] === 'Running') { inserted = true; grid.splice(2, 0, row({ 'Request ID': 'NEW', Status: 'Draft' })); } } });
    await runner.loop();
    ok(inserted, 'row inserted'); eq(get(g, 3, 'Final title (H1)'), '', 'new row untouched'); eq(get(g, 4, 'Status'), 'Done'); eq(get(g, 4, 'Final title (H1)'), 'Article: A');
  });

  await test('10. second copy exits because of the lock', async () => {
    fs.writeFileSync(path.join(HOME, 'runner.lock'), String(process.pid));
    const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'runner.js')], { env: process.env, encoding: 'utf8', timeout: 20000 });
    fs.unlinkSync(path.join(HOME, 'runner.lock'));
    ok(/Another copy/.test(r.stdout), 'should exit on lock: ' + r.stdout);
  });

  await test('Claude fails every time -> Error after MAX_ATTEMPTS with last output', async () => {
    setPlan(['fail']);
    const g = grid0(blog('ART-001', 'A'));
    const { runner } = makeRunner(g);
    await runner.loop();
    eq(get(g, 3, 'Status'), 'Error'); ok(/Failed after 2 attempts/.test(get(g, 3, 'Runner notes')), 'notes'); ok(/FATAL: transcript/.test(get(g, 3, 'Runner notes')), 'tail');
  });

  await test('Claude fails once -> self-heal run fixes it and delivers the package', async () => {
    setPlan(['fail', 'ok']);
    const g = grid0(blog('ART-001', 'A'));
    await makeRunner(g).runner.loop();
    eq(get(g, 3, 'Status'), 'Done'); const c = calls(); eq(c.length, 2, 'two calls'); ok(/^SELF-HEAL RUN/.test(c[1].prompt), 'second call is the heal prompt'); ok(c[1].args.includes('--add-dir'), 'skill dir added');
  });

  await test('alert webhook is called when a row is Done', async () => {
    const http = require('http'); const got = [];
    const srv = http.createServer((rq, rs) => { let b = ''; rq.on('data', (d) => { b += d; }); rq.on('end', () => { got.push(JSON.parse(b)); rs.end('ok'); }); });
    await new Promise((r) => srv.listen(0, r));
    setPlan(['ok']);
    const g = grid0(blog('ART-001', 'A'));
    const { runner } = makeRunner(g); runner.cfg.alertWebhookUrl = 'http://127.0.0.1:' + srv.address().port;
    await runner.loop(); srv.close();
    ok(got.some((m) => /ART-001 -> Done/.test(m.text)), 'webhook got Done: ' + JSON.stringify(got));
  });

  await test('Claude hangs -> killed at ROW_TIMEOUT_MINUTES, counted as a failed attempt', async () => {
    setPlan(['hang', 'ok']);
    const g = grid0(blog('ART-001', 'A'));
    const t = Date.now();
    const { runner } = makeRunner(g);
    await runner.loop();
    eq(get(g, 3, 'Status'), 'Done'); ok(Date.now() - t < 30000, 'timeout honoured'); ok(/attempts 2/.test(get(g, 3, 'Runner notes')), 'attempt counted');
  });

  await test('completed_with_notes -> "Done – check notes", open items one per line', async () => {
    setPlan(['ok-notes']);
    const g = grid0(blog('ART-001', 'A'));
    await makeRunner(g).runner.loop();
    eq(get(g, 3, 'Status'), 'Done – check notes'); eq(get(g, 3, 'Open items for reviewer'), 'Supply hero image\nCheck price');
  });

  await test('blank Request ID -> ART-<row>; long content cut to 50,000 with a note; requeue reruns fresh', async () => {
    setPlan(['ok']);
    const g = grid0(blog('', 'LONG'));
    await makeRunner(g).runner.loop();
    eq(get(g, 3, 'Request ID'), 'ART-003'); ok(get(g, 3, 'Final content (Markdown)').length <= 50000, 'cut'); ok(/content cut/.test(get(g, 3, 'Runner notes')), 'note');
    g[2][C('Status')] = 'Queued';
    await makeRunner(g).runner.loop();
    eq(calls().length, 2, 'requeued row runs Claude again'); ok(fs.existsSync(path.join(HOME, 'runs', 'ART-003.prev1')), 'previous run kept');
  });

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  process.exitCode = fail ? 1 : 0;
})();
