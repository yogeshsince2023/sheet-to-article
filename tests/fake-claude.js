#!/usr/bin/env node
'use strict';
// Stand-in for `claude -p` (acceptance test 6 and the offline tests).
// Set CLAUDE_CMD=node "C:\SheetToArticle\tests\fake-claude.js" and FAKE_PLAN=<file>.
// FAKE_PLAN is a JSON array of actions used one per call (the last one repeats):
//   "ok"            write ./out/result.json + zip (ready_to_publish)
//   "ok-notes"      same, completed_with_notes
//   "limit"         print a limit message with no reset time, exit 1
//   "limit-reset"   print a limit message that resets in 0 minutes, exit 1
//   "network"       print the real "Unable to connect to API" error JSON, exit 1
//   "fail"          print an error, exit 1
//   "hang"          sleep for an hour (timeout test)
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

const planFile = process.env.FAKE_PLAN;
const plan = planFile ? JSON.parse(fs.readFileSync(planFile, 'utf8')) : ['limit'];
const counterFile = planFile ? planFile + '.count' : null;
const n = counterFile && fs.existsSync(counterFile) ? Number(fs.readFileSync(counterFile, 'utf8')) : 0;
if (counterFile) fs.writeFileSync(counterFile, String(n + 1));
const action = plan[Math.min(n, plan.length - 1)];

let stdin = '';
process.stdin.on('data', (d) => { stdin += d; });
process.stdin.on('end', () => {
  if (planFile) fs.appendFileSync(planFile + '.calls', JSON.stringify({ n, action, cwd: process.cwd(), prompt: stdin.slice(0, 40), args: process.argv.slice(2) }) + '\n');
  const res = (text, isError) => process.stdout.write(JSON.stringify({ type: 'result', subtype: isError ? 'error' : 'success', is_error: isError, result: text }) + '\n');

  if (action === 'limit') { res('Claude usage limit reached. Please try again later.', true); process.exitCode = 1; return; }
  if (action === 'limit-reset') { res("You've hit your limit · resets in 0m", true); process.exitCode = 1; return; }
  if (action === 'network') {
    // Same shape as the real 2026-11-20 failure behind a TLS-inspecting connection.
    process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, api_error: 'tls_untrusted_ca', result: 'API Error: Unable to connect to API: Self-signed certificate detected (SELF_SIGNED_CERT_IN_CHAIN).' }) + '\n');
    process.exitCode = 1; return;
  }
  if (action === 'fail') { process.stderr.write('Error: something broke\n'); res('FATAL: transcript not available', true); process.exitCode = 1; return; }
  if (action === 'hang') { setTimeout(() => {}, 3600 * 1000); return; }

  if (/^reply OK/.test(stdin)) { res('OK', false); return; }
  const form = JSON.parse(fs.readFileSync('form.json', 'utf8'));
  const status = action === 'ok-notes' ? 'completed_with_notes' : 'ready_to_publish';
  const title = 'Article: ' + form.Topic;
  const md = '# ' + title + '\n\n' + (form.Topic === 'LONG' ? 'x'.repeat(60000) : 'Body for ' + form['Primary keyword'] + '.\n');
  const docx = new AdmZip();
  docx.addFile('[Content_Types].xml', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'));
  docx.addFile('_rels/.rels', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'));
  docx.addFile('word/document.xml', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>' + title.replace(/[<&]/g, '') + '</w:t></w:r></w:p></w:body></w:document>'));
  const cms = { requestId: 'ART-R', status, article: { title, metaTitle: 'Meta ' + form.Topic }, seo: { metaTitle: 'Meta ' + form.Topic, metaDescription: 'Description of ' + form.Topic }, publicationTasks: status === 'ready_to_publish' ? [] : ['Supply hero image', 'Check price'] };
  const zip = new AdmZip();
  zip.addFile('content.md', Buffer.from(md));
  zip.addFile('content.docx', docx.toBuffer());
  zip.addFile('cms-draft.json', Buffer.from(JSON.stringify(cms)));
  fs.mkdirSync('out', { recursive: true });
  zip.writeZip(path.join('out', 'ART-R-' + status + '.zip'));
  fs.writeFileSync(path.join('out', 'result.json'), JSON.stringify({ requestId: 'ART-R', status, publishReady: status === 'ready_to_publish', cms }));
  res('Package written to ./out', false);
});
