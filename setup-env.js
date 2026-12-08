'use strict';
// Asks for the sheet, folder and optional keys and writes .env (used by setup.bat).
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((r) => rl.question(q, (a) => r(a.trim())));
const idFrom = (s, kind) => {
  const m = kind === 'sheet' ? s.match(/\/spreadsheets\/d\/([\w-]+)/) : s.match(/\/folders\/([\w-]+)/) || s.match(/[?&]id=([\w-]+)/);
  return m ? m[1] : s;
};

(async () => {
  console.log('\n[5/8] Settings (paste the full link or just the ID)');
  let sheet = '';
  while (!sheet) sheet = idFrom(await ask('  Google Sheet link or ID: '), 'sheet');
  let folder = '';
  while (!folder) folder = idFrom(await ask('  Drive output folder link or ID ("Generated content"): '), 'folder');
  console.log('  Optional keys: press Enter to skip.');
  const supa = await ask('  Supadata API key: ');
  const serper = await ask('  Serper API key: ');
  rl.close();
  const tpl = fs.readFileSync(path.join(__dirname, '.env.example'), 'utf8');
  const set = { SHEET_ID: sheet, DRIVE_FOLDER_ID: folder, SUPADATA_API_KEY: supa, SERPER_API_KEY: serper };
  const out = tpl.split(/\r?\n/).map((l) => {
    const k = l.split('=')[0];
    return k in set && !l.startsWith('#') ? k + '=' + set[k] : l;
  }).join('\r\n');
  fs.writeFileSync(path.join(__dirname, '.env'), out);
  console.log('  Saved .env');
})().catch((e) => { console.error(e.message); process.exit(1); });
