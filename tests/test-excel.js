#!/usr/bin/env node
'use strict';
// End-to-end test of the Excel backend: spawns the real `node runner.js --once` process on a copy
// of the demo workbook, with the fake Claude (one row hits the usage limit first).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { ExcelSheet } = require('../excel-sheet');

const ROOT = path.join(__dirname, '..');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bbrunner-excel-'));
const BOOK = path.join(HOME, 'demo.xlsx');
const PLAN = path.join(HOME, 'plan.json');

spawnSync(process.execPath, [path.join(ROOT, 'demo', 'make-demo-workbook.js'), BOOK], { stdio: 'ignore' });
fs.writeFileSync(PLAN, JSON.stringify(['limit', 'ok', 'ok']));
fs.writeFileSync(path.join(HOME, '.env'), [
  'BACKEND=excel', 'EXCEL_FILE=demo.xlsx', 'OUTPUT_DIR=output', 'POLL_MINUTES=0.01', 'LIMIT_FALLBACK_WAIT_MINUTES=0.01',
  'MAX_ATTEMPTS_PER_ROW=2', 'EXCEL_RETRY_SECONDS=1', 'CLAUDE_CMD=node "' + path.join(__dirname, 'fake-claude.js') + '"',
].join('\n'));

const r = spawnSync(process.execPath, [path.join(ROOT, 'runner.js'), '--once'], { env: { ...process.env, RUNNER_HOME: HOME, FAKE_PLAN: PLAN }, encoding: 'utf8', timeout: 120000 });

let pass = 0, fail = 0;
const check = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (cond ? '' : '  ' + (extra || ''))); };

(async () => {
  const sheet = new ExcelSheet({ excelFile: BOOK, sheetTab: 'Content Requests', firstDataRow: 3, excelRetrySeconds: 1 });
  const data = await sheet.read();
  const row = (id) => data.rows.find((x) => x.get('requestId') === id);
  const a = row('ART-001');
  check('runner exited cleanly', r.status === 0, r.stdout.slice(-500));
  check('ART-001 Done after a usage-limit wait', a.get('status') === 'Done', a.get('status'));
  check('ART-001 title/meta/content written', a.get('finalTitle').startsWith('Article: Rajasthan') && a.get('metaDescription') && a.get('content').startsWith('# '));
  check('ART-001 notes mention the limit wait', /limit waits 1/.test(a.get('notes')), a.get('notes'));
  const link = await raw(BOOK, a.rowNumber, data.map.outputDoc);
  check('ART-001 output document is a file link to a .docx', !!(link && path.isAbsolute(link.hyperlink) && /\.docx$/i.test(link.hyperlink) && fs.existsSync(link.hyperlink)), JSON.stringify(link));
  check('docx and zip copied to the output folder', fs.readdirSync(path.join(HOME, 'output')).filter((f) => /^ART-001 – .*\.(docx|zip)$/.test(f)).length === 2, fs.readdirSync(path.join(HOME, 'output')).join(', '));
  const f = await raw(BOOK, a.rowNumber, data.map.wordCount);
  check('Word count formula kept', !!(f && /LEN\(TRIM/.test(f.formula || f.sharedFormula || '')), JSON.stringify(f));
  check('ART-002 Draft untouched', row('ART-002').get('status') === 'Draft');
  check('ART-003 Error: missing Primary keyword', row('ART-003').get('status') === 'Error' && /missing Primary keyword/.test(row('ART-003').get('notes')));
  check('ART-004 Error: Tour missing Inclusions', row('ART-004').get('status') === 'Error' && /missing Inclusions/.test(row('ART-004').get('notes')));
  check('status dropdown still on the rows', !!(await sheet.statusOptions(data.map)));
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  process.exitCode = fail ? 1 : 0;
})();

// Raw cell values (hyperlink target / formula) straight from the file.
function raw(book, rowNumber, col) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  return wb.xlsx.readFile(book).then(() => wb.getWorksheet('Content Requests').getRow(rowNumber).getCell(col + 1).value);
}
