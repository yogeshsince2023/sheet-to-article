'use strict';
// Local "Drive" for BACKEND=excel: copies the docx and the zip into OUTPUT_DIR and returns file links.
const fs = require('fs');
const path = require('path');

const safe = (name) => name.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();

class LocalDrive {
  constructor(cfg) {
    this.dir = cfg.outputDir;
    if (!this.dir) throw new Error('OUTPUT_DIR is empty in .env');
  }

  async checkFolder() {
    fs.mkdirSync(this.dir, { recursive: true });
    const probe = path.join(this.dir, '.write-test');
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return { name: this.dir };
  }

  copy(src, name) {
    fs.mkdirSync(this.dir, { recursive: true });
    const dest = path.join(this.dir, safe(name));
    fs.copyFileSync(src, dest);
    // Plain Windows path: Excel mis-decodes non-ASCII characters (the "–") in file:/// URLs.
    return { id: dest, link: dest };
  }

  async uploadDocxAsDoc(filePath, name) { return this.copy(filePath, name + '.docx'); }
  async uploadZip(filePath, name) { return this.copy(filePath, name); }
}

module.exports = { LocalDrive };
