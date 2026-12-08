'use strict';
// Excel backend (BACKEND=excel): the same interface as sheet.js, on a local .xlsx workbook.
// Used for the demo and offline testing; the client setup uses Google Sheets.
// Every read and write opens the file fresh, so edits saved in Excel are picked up, and every
// write finds the row by Request ID first. If Excel has the file open, writes wait and retry.
const fs = require('fs');
const ExcelJS = require('exceljs');
const { log, sleep, stamp } = require('./config');
const { mapHeaders, colLetter, COLS } = require('./sheet');

const LINK_KEYS = new Set(['packageFile', 'outputDoc']);

function cellText(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return stamp(v);
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) return v.richText.map((r) => r.text).join('');
    if ('formula' in v || 'sharedFormula' in v) return v.result === undefined || v.result === null ? '' : cellText(v.result);
    if ('hyperlink' in v) return cellText(v.text) || v.hyperlink;
    if ('text' in v) return cellText(v.text);
    if ('error' in v) return String(v.error);
    return '';
  }
  return String(v);
}

const locked = (e) => ['EBUSY', 'EPERM', 'EACCES'].includes(e && e.code);

class ExcelSheet {
  constructor(cfg) {
    this.cfg = cfg;
    this.file = cfg.excelFile;
    this.tabRef = "'" + cfg.sheetTab + "'";
    if (!this.file) throw new Error('EXCEL_FILE is empty in .env');
    if (!fs.existsSync(this.file)) throw new Error('Excel workbook not found: ' + this.file);
  }

  // Retries while Excel (or OneDrive) holds the file.
  async withFile(what, fn) {
    const wait = this.cfg.excelRetrySeconds * 1000;
    for (let i = 0; ; i++) {
      try { return await fn(); } catch (e) {
        if (!locked(e) || i >= 120) throw e;
        if (i === 0 || i % 10 === 0) log('Excel workbook is open or locked (' + e.code + ') during ' + what + '. Save and close it in Excel; retrying every ' + this.cfg.excelRetrySeconds + ' s.');
        await sleep(wait);
      }
    }
  }

  async load() {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(this.file);
    const ws = wb.getWorksheet(this.cfg.sheetTab);
    if (!ws) throw new Error('No tab "' + this.cfg.sheetTab + '" in ' + this.file);
    return { wb, ws };
  }

  parse(ws) {
    const width = Math.max(ws.columnCount, ws.getRow(1).cellCount);
    const headers = [];
    for (let c = 1; c <= width; c++) headers.push(cellText(ws.getRow(1).getCell(c).value).trim());
    const map = mapHeaders(headers);
    if (!('status' in map)) throw new Error('No "Status" column found in row 1 of tab ' + this.cfg.sheetTab);
    if (!('requestId' in map)) throw new Error('No "Request ID" column found in row 1 of tab ' + this.cfg.sheetTab);
    const rows = [];
    for (let r = this.cfg.firstDataRow; r <= ws.rowCount; r++) {
      const xr = ws.getRow(r);
      const cells = headers.map((_, i) => cellText(xr.getCell(i + 1).value));
      rows.push({ rowNumber: r, cells, get: (key) => (key in map ? String(cells[map[key]] || '').trim() : '') });
    }
    return { headers, map, rows };
  }

  read() { return this.withFile('read', async () => this.parse((await this.load()).ws)); }

  async findRow(requestId) {
    const data = await this.read();
    const matches = data.rows.filter((r) => r.get('requestId') === requestId);
    if (matches.length > 1) throw new Error('Request ID ' + requestId + ' appears in ' + matches.length + ' rows; make it unique.');
    return { data, row: matches[0] || null };
  }

  cell(map, key, rowNumber) { return key in map ? this.tabRef + '!' + colLetter(map[key]) + rowNumber : null; }

  setCells(ws, map, rowNumber, fields) {
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'wordCount' || value === undefined) continue;
      if (!(key in map)) { log('Column for "' + (COLS[key] || [key])[0] + '" not found; skipped.'); continue; }
      const cell = ws.getRow(rowNumber).getCell(map[key] + 1);
      if (LINK_KEYS.has(key) && value) {
        const label = /^https?:/i.test(value) ? value : value.split(/[\\/]/).pop();
        cell.value = { text: label, hyperlink: value };
        cell.font = { color: { argb: 'FF1155CC' }, underline: true };
      } else cell.value = value;
    }
  }

  // Load, locate the row by Request ID, set the cells, save: one step, like one batchUpdate.
  writeRow(requestId, fields) {
    return this.withFile('write ' + requestId, async () => {
      const { wb, ws } = await this.load();
      const data = this.parse(ws);
      const matches = data.rows.filter((r) => r.get('requestId') === requestId);
      if (matches.length !== 1) throw new Error(matches.length ? 'Request ID ' + requestId + ' appears in ' + matches.length + ' rows' : 'Row with Request ID ' + requestId + ' not found (deleted?). Output kept in runs\\' + requestId);
      this.setCells(ws, data.map, matches[0].rowNumber, fields);
      await wb.xlsx.writeFile(this.file);
    });
  }

  writeAt(map, rowNumber, fields) {
    return this.withFile('write row ' + rowNumber, async () => {
      const { wb, ws } = await this.load();
      this.setCells(ws, this.parse(ws).map, rowNumber, fields);
      await wb.xlsx.writeFile(this.file);
    });
  }

  async statusOptions(map) {
    const { ws } = await this.withFile('read dropdown', () => this.load());
    const dv = ws.getRow(this.cfg.firstDataRow).getCell(map.status + 1).dataValidation;
    if (!dv || dv.type !== 'list' || !dv.formulae || !dv.formulae.length) return null;
    const f = String(dv.formulae[0]);
    if (!/^"/.test(f)) return null; // list from a range: not read here
    return f.replace(/^"|"$/g, '').split(',').map((s) => s.trim());
  }

  async testWrite(map) {
    const row = Math.max(2, this.cfg.firstDataRow - 1);
    const { ws } = await this.load();
    const old = ws.getRow(row).getCell(map.notes + 1).value;
    await this.writeAt(map, row, { notes: 'runner check ' + stamp() });
    await this.writeAt(map, row, { notes: old === null ? '' : cellText(old) });
    return this.cell(map, 'notes', row);
  }

  describe() { return 'Excel workbook ' + this.file; }
}

module.exports = { ExcelSheet, cellText };
