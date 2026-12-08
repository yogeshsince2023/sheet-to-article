'use strict';
// Builds dist\SheetToArticle-handover.zip for the client PC.
// Includes the runner code, setup files and the article-pipeline skill (with the HEADLESS rule).
// Leaves out .env, token.json, credentials.json, runs\, logs\, node_modules\ (setup.bat runs npm install).
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');

const ROOT = __dirname;
const SKILL = path.join(ROOT, 'skill');
const FILES = ['runner.js', 'sheet.js', 'drive.js', 'claude.js', 'config.js', 'alert.js', 'install-service.js', 'setup.sh', 'google-auth.js', 'setup.bat', 'setup-env.js',
  'start-runner.bat', 'run-hidden.vbs', 'install-task.js', 'make-handover.js', 'package.json', 'package-lock.json',
  '.env.example', '.gitignore', 'HOW-TO-USE.md', 'README.md', 'excel-sheet.js', 'local-drive.js',
  'tests/fake-claude.js', 'tests/test-offline.js', 'tests/test-excel.js', 'demo/make-demo-workbook.js', 'demo/demo.env', 'demo/run-demo.bat', 'setup-demo.bat', 'TESTER-GUIDE.md'];
const SKILL_SKIP = /(^|[\\/])(node_modules|article-runs|\.git)([\\/]|$)|\.orig$|\.before-headless$|(^|[\\/])\.env$/;
const NEVER = /(^|[\\/])(\.env|token\.json|credentials\.json)$/;

const skillMd = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
if (!/HEADLESS RUN rule/.test(skillMd)) throw new Error('The installed skill has no HEADLESS RUN rule. Add it before packaging.');

const zip = new AdmZip();
const base = 'SheetToArticle/';
for (const f of FILES) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) throw new Error('Missing ' + f);
  zip.addLocalFile(p, base + path.dirname(f).replace(/^\.$/, ''));
}
let skillCount = 0;
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    const rel = path.relative(SKILL, full);
    if (SKILL_SKIP.test(rel) || NEVER.test(rel)) continue;
    if (e.isDirectory()) walk(full);
    else { zip.addLocalFile(full, base + 'skill/' + path.dirname(rel).replace(/\\/g, '/').replace(/^\.$/, '')); skillCount++; }
  }
})(SKILL);

const bad = zip.getEntries().filter((e) => NEVER.test(e.entryName) || /^SheetToArticle\/(runs|logs|node_modules)\//.test(e.entryName));
if (bad.length) throw new Error('Refusing to package secrets/test data: ' + bad.map((e) => e.entryName).join(', '));

fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
const out = path.join(ROOT, 'dist', 'SheetToArticle-handover.zip');
zip.writeZip(out);
console.log('Wrote ' + out + ' (' + FILES.length + ' runner files, ' + skillCount + ' skill files).');
