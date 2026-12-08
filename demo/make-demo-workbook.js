'use strict';
// Builds the Excel demo workbook with the same layout as the Google Sheet
// "Claude Content Requests" (guide page 4): row 1 headers, row 2 hints, data from row 3.
//   node demo\make-demo-workbook.js [output.xlsx]
const path = require('path');
const ExcelJS = require('exceljs');

const OUT = path.resolve(process.argv[2] || path.join(__dirname, 'Content-Requests-DEMO.xlsx'));
const STATUSES = ['Draft', 'Queued', 'Running', 'Waiting for limit', 'Done', 'Done – check notes', 'Error'];
const PAGE_TYPES = ['Blog', 'Landing', 'Tour', 'Destination', 'Attraction'];

// [header, hint, width]  — columns A..AJ as in the guide, then the two new columns.
const COLS = [
  ['Request ID', 'Blank = runner fills ART-<row>', 11],
  ['Status', 'Draft while filling; Queued to start', 16],
  ['Your name', 'Required', 14],
  ['Page type', 'Required: Blog, Landing, Tour, Destination, Attraction', 12],
  ['Topic', 'Required', 34],
  ['Primary keyword', 'Required', 22],
  ['YouTube video URLs', 'One per line. Blank = runner finds 1-3 videos', 40],
  ['Secondary keywords', 'Comma separated', 26],
  ['Target location', '', 16],
  ['Distance reference point (Landing pages)', 'Landing pages only', 18],
  ['Existing page URL', '', 18],
  ['Supporting source URLs', 'Up to 5 HTTPS URLs', 18],
  ['Websites to exclude from Google research', '', 18],
  ['Target length (words)', 'Blank = default for the page type', 12],
  ['Internal links to include', '', 18],
  ['Target audience', '', 22],
  ['Tone', 'Default: Helpful and practical', 18],
  ['Editorial instructions', '', 26],
  ['Tour price', 'Tour pages: required', 12],
  ['Tour duration', 'Tour pages: required', 12],
  ['Departure dates / days', 'Tour pages: required', 14],
  ['Pickup / meeting points', 'Tour pages: required', 14],
  ['Day-by-day itinerary', 'Tour pages: required', 24],
  ['Inclusions', 'Tour pages: required', 18],
  ['Exclusions', 'Tour pages: required', 18],
  ['Booking URL', 'Tour pages: required', 18],
  ['Cancellation policy', 'Optional', 18],
  ['Final title (H1)', 'Runner writes', 30],
  ['Meta title', 'Runner writes', 30],
  ['Meta description', 'Runner writes', 36],
  ['Final content (Markdown)', 'Runner writes', 50],
  ['Word count', 'Formula: do not type here', 10],
  ['Pipeline status', 'Runner writes', 20],
  ['Open items for reviewer', 'Runner writes', 36],
  ['Package file', 'Runner writes: link to the zip', 30],
  ['Completed on', 'Runner writes', 16],
  ['Output document', 'Runner writes: link to the document', 30],
  ['Runner notes', 'Errors, attempts, limit waits', 40],
];
const IDX = Object.fromEntries(COLS.map((c, i) => [c[0], i + 1]));
const LAST_ROW = 300;

const ROWS = [
  { // a real request: the skill's own example (template form.example.json)
    'Request ID': 'ART-001', Status: 'Queued', 'Your name': 'CodeCafe Lab', 'Page type': 'Blog',
    Topic: 'Rajasthan in winter: a practical Jaisalmer route', 'Primary keyword': 'Rajasthan in winter',
    'YouTube video URLs': 'https://www.youtube.com/watch?v=I2FaMaaVXY4', 'Secondary keywords': 'Jaisalmer in winter, Jaisalmer Fort',
    'Target location': 'Rajasthan', 'Target audience': 'First-time winter travellers in India', Tone: 'Helpful and practical',
  },
  { 'Request ID': 'ART-002', Status: 'Draft', 'Your name': 'Content team', 'Page type': 'Landing', Topic: 'Weekend trips from Jaipur (still being filled)' },
  { 'Request ID': 'ART-003', Status: 'Queued', 'Your name': 'Content team', 'Page type': 'Blog', Topic: 'Best time to visit Udaipur' }, // no keyword -> Error
  {
    'Request ID': 'ART-004', Status: 'Queued', 'Your name': 'Content team', 'Page type': 'Tour', Topic: 'Jaipur heritage weekend tour', 'Primary keyword': 'Jaipur weekend tour',
    'Tour price': 'Rs 9,999 per person', 'Tour duration': '2 nights / 3 days', 'Departure dates / days': 'Every Friday', 'Pickup / meeting points': 'Jaipur Junction',
    'Day-by-day itinerary': 'Day 1: Amer Fort...', Exclusions: 'Flights', 'Booking URL': 'https://example.com/', // no Inclusions -> Error
  },
];

(async () => {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CodeCafe Lab';
  const ws = wb.addWorksheet('Content Requests', { views: [{ state: 'frozen', xSplit: 2, ySplit: 2 }] });

  COLS.forEach(([h, hint, w], i) => {
    const c = i + 1;
    ws.getColumn(c).width = w;
    const head = ws.getRow(1).getCell(c);
    head.value = h;
    const isOutput = c >= IDX['Final title (H1)'];
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isOutput ? 'FF2E7D32' : 'FF1F2937' } };
    head.alignment = { wrapText: true, vertical: 'middle' };
    const hc = ws.getRow(2).getCell(c);
    hc.value = hint;
    hc.font = { italic: true, color: { argb: 'FF6B7280' }, size: 9 };
    hc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } };
    hc.alignment = { wrapText: true, vertical: 'top' };
  });
  ws.getRow(1).height = 32;
  ws.getRow(2).height = 36;

  ROWS.forEach((r, i) => {
    const row = ws.getRow(3 + i);
    for (const [k, v] of Object.entries(r)) row.getCell(IDX[k]).value = v;
  });

  const L = (name) => ws.getColumn(IDX[name]).letter;
  for (let r = 3; r <= LAST_ROW; r++) {
    ws.getCell(L('Status') + r).dataValidation = { type: 'list', allowBlank: true, showErrorMessage: true, formulae: ['"' + STATUSES.join(',') + '"'] };
    ws.getCell(L('Page type') + r).dataValidation = { type: 'list', allowBlank: true, formulae: ['"' + PAGE_TYPES.join(',') + '"'] };
    const content = L('Final content (Markdown)') + r;
    ws.getCell(L('Word count') + r).value = { formula: 'IF(LEN(TRIM(' + content + '))=0,"",LEN(TRIM(' + content + '))-LEN(SUBSTITUTE(TRIM(' + content + ')," ",""))+1)' };
    for (const col of ['YouTube video URLs', 'Final content (Markdown)', 'Open items for reviewer', 'Runner notes', 'Day-by-day itinerary']) ws.getCell(L(col) + r).alignment = { wrapText: true, vertical: 'top' };
  }

  const help = wb.addWorksheet('How to fill');
  help.getColumn(1).width = 110;
  [
    'How to ask for an article',
    '1. Fill a row on the Content Requests tab. Your name, Page type, Topic and Primary keyword are required.',
    '2. Tour pages: fill every tour detail (price, duration, dates, pickup, itinerary, inclusions, exclusions, booking URL). Nothing is invented.',
    '3. YouTube video URLs: one per line. Blank is fine: the runner finds 1 to 3 videos.',
    '4. Set Status to Queued. Use Draft while the row is half-filled.',
    '5. The runner does one row at a time, top to bottom. Status moves to Running, then Done (or Done – check notes, or Error).',
    'Waiting for limit = the Claude plan limit was reached; the runner resumes on its own at the time in Runner notes.',
    'Do not type in Word count (formula). To redo a row, set it back to Queued.',
  ].forEach((t, i) => { const c = help.getCell('A' + (i + 1)); c.value = t; if (!i) c.font = { bold: true, size: 14 }; });

  const ex = wb.addWorksheet('Examples');
  ex.getRow(1).values = ['Request ID', 'Page type', 'Topic', 'Primary keyword', 'Note'];
  ex.getRow(1).font = { bold: true };
  ex.getRow(2).values = ['ART-001', 'Landing', 'Jaipur', 'places to visit in Jaipur', 'A finished Jaipur landing page (see the Google Sheet for the full example)'];
  ex.columns.forEach((c) => { c.width = 28; });

  await wb.xlsx.writeFile(OUT);
  console.log('Wrote ' + OUT);
})().catch((e) => { console.error(e); process.exit(1); });
