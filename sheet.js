'use strict';
// Read and write the "Content Requests" tab. Columns are matched by HEADER NAME, never by letter,
// so the team can move columns. Every write re-reads the tab and finds the row by Request ID.
const { google } = require('googleapis');
const { getAuth, isAuthError } = require('./google-auth');
const { log, sleep } = require('./config');

const STATUS = {
  draft: 'Draft',
  queued: 'Queued',
  running: 'Running',
  waiting: 'Waiting for limit',
  done: 'Done',
  doneNotes: 'Done – check notes',
  error: 'Error',
};

// Input headers: these are the exact labels in the skill's templates/form.example.json.
const FORM_FIELDS = [
  'Your name', 'Page type', 'Topic', 'Primary keyword', 'YouTube video URLs',
  'Secondary keywords', 'Target location', 'Distance reference point (Landing pages)', 'Existing page URL',
  'Supporting source URLs', 'Websites to exclude from Google research', 'Target length (words)', 'Internal links to include',
  'Target audience', 'Tone', 'Editorial instructions',
  'Tour price', 'Tour duration', 'Departure dates / days', 'Pickup / meeting points', 'Day-by-day itinerary',
  'Inclusions', 'Exclusions', 'Booking URL',
];
const REQUIRED = ['Your name', 'Page type', 'Topic', 'Primary keyword'];
const TOUR_REQUIRED = ['Tour price', 'Tour duration', 'Departure dates / days', 'Pickup / meeting points', 'Day-by-day itinerary', 'Inclusions', 'Exclusions', 'Booking URL'];

// Logical column -> header names that count as a match (first one is the preferred name).
const COLS = {
  requestId: ['Request ID'],
  status: ['Status'],
  cancellation: ['Cancellation policy'],
  finalTitle: ['Final title (H1)', 'Final title'],
  metaTitle: ['Meta title'],
  metaDescription: ['Meta description'],
  content: ['Final content (Markdown)', 'Final content'],
  wordCount: ['Word count'], // formula column: read-only for the runner
  pipelineStatus: ['Pipeline status'],
  openItems: ['Open items for reviewer', 'Open items'],
  packageFile: ['Package file'],
  completedOn: ['Completed on'],
  outputDoc: ['Output document'],
  notes: ['Runner notes'],
};
for (const f of FORM_FIELDS) COLS['form:' + f] = [f];
const OUTPUT_KEYS = ['finalTitle', 'metaTitle', 'metaDescription', 'content', 'pipelineStatus', 'openItems', 'packageFile', 'completedOn', 'outputDoc', 'notes'];

const norm = (s) => String(s || '').toLowerCase().replace(/[–—]/g, '-').replace(/\*/g, '').replace(/[^a-z0-9]+/g, '');
const normNoParen = (s) => norm(String(s || '').replace(/\([^)]*\)/g, ''));

function colLetter(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// header row -> { key: columnIndex }. Exact (normalised) match first, then ignoring "(...)" notes.
function mapHeaders(headers) {
  const map = {};
  const used = new Set();
  for (const pass of [norm, normNoParen]) {
    for (const [key, names] of Object.entries(COLS)) {
      if (key in map) continue;
      const want = names.map(pass);
      const i = headers.findIndex((h, idx) => !used.has(idx) && h && want.includes(pass(h)));
      if (i >= 0) { map[key] = i; used.add(i); }
    }
  }
  return map;
}

// ---- Google call wrapper: retry network / 429 / 5xx with 1, 2, 4, 8 minute backoff ----
function isRetryable(e) {
  const code = Number(e && (e.code || (e.response && e.response.status)));
  if (code === 429 || (code >= 500 && code < 600)) return true;
  if (!code || Number.isNaN(code)) return /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|socket hang up|network|fetch failed/i.test(String(e && (e.code + ' ' + e.message)));
  return false;
}

async function withRetry(what, fn, backoffMinutes) {
  const waits = backoffMinutes || [1, 2, 4, 8];
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (isAuthError(e)) { e.signInNeeded = true; throw e; }
      if (!isRetryable(e) || attempt >= waits.length) throw e;
      log('Google ' + what + ' failed (' + (e.code || '') + ' ' + e.message + '). Retry in ' + waits[attempt] + ' min.');
      await sleep(waits[attempt] * 60000);
    }
  }
}

class Sheet {
  constructor(cfg) {
    this.cfg = cfg;
    this.api = google.sheets({ version: 'v4', auth: getAuth() });
    this.tabRef = "'" + cfg.sheetTab.replace(/'/g, "''") + "'";
  }

  call(what, fn) { return withRetry(what, fn, this.cfg.googleBackoffMinutes); }

  // Reads the whole tab. Returns { headers, map, rows: [{ rowNumber, cells, get(key) }] }.
  async read() {
    const res = await this.call('read sheet', () => this.api.spreadsheets.values.get({
      spreadsheetId: this.cfg.sheetId,
      range: this.tabRef,
      valueRenderOption: 'FORMATTED_VALUE',
    }));
    const values = res.data.values || [];
    const headers = (values[0] || []).map((h) => String(h || '').trim());
    const map = mapHeaders(headers);
    if (!('status' in map)) throw new Error('No "Status" column found in row 1 of tab ' + this.cfg.sheetTab);
    if (!('requestId' in map)) throw new Error('No "Request ID" column found in row 1 of tab ' + this.cfg.sheetTab);
    const rows = [];
    for (let r = this.cfg.firstDataRow - 1; r < values.length; r++) {
      const cells = values[r] || [];
      rows.push({
        rowNumber: r + 1,
        cells,
        get: (key) => (key in map ? String(cells[map[key]] == null ? '' : cells[map[key]]).trim() : ''),
      });
    }
    return { headers, map, rows };
  }

  cell(map, key, rowNumber) {
    if (!(key in map)) return null;
    return this.tabRef + '!' + colLetter(map[key]) + rowNumber;
  }

  // Finds the row by Request ID in a fresh read (rows may have been inserted or sorted).
  async findRow(requestId) {
    const data = await this.read();
    const matches = data.rows.filter((r) => r.get('requestId') === requestId);
    if (matches.length > 1) throw new Error('Request ID ' + requestId + ' appears in ' + matches.length + ' rows; make it unique.');
    return { data, row: matches[0] || null };
  }

  // Writes { key: value } for one row in ONE batchUpdate, after locating the row by Request ID.
  // Never writes the Word count formula column.
  async writeRow(requestId, fields) {
    const { data, row } = await this.findRow(requestId);
    if (!row) throw new Error('Row with Request ID ' + requestId + ' not found (deleted?). Output kept in runs\\' + requestId);
    return this.writeAt(data.map, row.rowNumber, fields);
  }

  async writeAt(map, rowNumber, fields) {
    const updates = [];
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'wordCount' || value === undefined) continue;
      const range = this.cell(map, key, rowNumber);
      if (!range) { log('Column for "' + (COLS[key] || [key])[0] + '" not found; skipped.'); continue; }
      updates.push({ range, values: [[value]] });
    }
    if (!updates.length) return;
    await this.call('write row', () => this.api.spreadsheets.values.batchUpdate({
      spreadsheetId: this.cfg.sheetId,
      requestBody: { valueInputOption: 'RAW', data: updates },
    }));
  }

  // --check: write a note into the Runner notes cell of the hint row, then put the old value back.
  async testWrite(map) {
    const range = this.cell(map, 'notes', Math.max(2, this.cfg.firstDataRow - 1));
    const before = (await this.api.spreadsheets.values.get({ spreadsheetId: this.cfg.sheetId, range })).data.values;
    const old = before && before[0] ? before[0][0] : '';
    const put = (v) => this.api.spreadsheets.values.update({ spreadsheetId: this.cfg.sheetId, range, valueInputOption: 'RAW', requestBody: { values: [[v]] } });
    await put('runner check ' + new Date().toISOString());
    await put(old);
    return range;
  }

  describe() { return 'Google Sheet ' + this.cfg.sheetId; }

  // Values allowed by the Status dropdown (data validation), if any.
  async statusOptions(map) {
    const range = this.cell(map, 'status', this.cfg.firstDataRow);
    const res = await this.call('read dropdown', () => this.api.spreadsheets.get({
      spreadsheetId: this.cfg.sheetId,
      ranges: [range],
      fields: 'sheets(data(rowData(values(dataValidation))))',
    }));
    const v = (((((res.data.sheets || [])[0] || {}).data || [])[0] || {}).rowData || [])[0];
    const dv = v && v.values && v.values[0] && v.values[0].dataValidation;
    if (!dv || !dv.condition || dv.condition.type !== 'ONE_OF_LIST') return null;
    return (dv.condition.values || []).map((x) => x.userEnteredValue);
  }
}

// Status cell -> canonical status (tolerates case, spaces, hyphen vs en dash).
function statusOf(text) {
  const n = norm(text);
  for (const [k, v] of Object.entries(STATUS)) if (norm(v) === n) return k;
  return n ? 'other' : 'blank';
}

module.exports = { Sheet, STATUS, statusOf, FORM_FIELDS, REQUIRED, TOUR_REQUIRED, COLS, OUTPUT_KEYS, mapHeaders, colLetter, withRetry, norm };
