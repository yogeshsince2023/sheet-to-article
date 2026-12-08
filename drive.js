'use strict';
// Uploads to the client's Drive folder: the docx converted to a Google Doc, and the package zip.
const fs = require('fs');
const { google } = require('googleapis');
const { getAuth } = require('./google-auth');
const { withRetry } = require('./sheet');

class Drive {
  constructor(cfg) {
    this.cfg = cfg;
    this.api = google.drive({ version: 'v3', auth: getAuth() });
  }

  call(what, fn) { return withRetry(what, fn, this.cfg.googleBackoffMinutes); }

  async checkFolder() {
    const r = await this.call('read folder', () => this.api.files.get({
      fileId: this.cfg.driveFolderId,
      fields: 'id,name,mimeType,capabilities(canAddChildren)',
      supportsAllDrives: true,
    }));
    if (r.data.mimeType !== 'application/vnd.google-apps.folder') throw new Error('DRIVE_FOLDER_ID is not a folder: ' + r.data.name);
    if (r.data.capabilities && r.data.capabilities.canAddChildren === false) throw new Error('This Google account cannot add files to folder ' + r.data.name);
    return r.data;
  }

  // filePath is read fresh on every retry (a stream cannot be reused).
  async upload(filePath, name, mimeType, convertTo) {
    const r = await this.call('upload ' + name, async () => {
      const body = fs.createReadStream(filePath);
      try {
        return await this.api.files.create({
          requestBody: { name, parents: [this.cfg.driveFolderId], ...(convertTo ? { mimeType: convertTo } : {}) },
          media: { mimeType, body },
          fields: 'id,webViewLink',
          supportsAllDrives: true,
        });
      } finally { body.destroy(); } // a failed try must not keep the file open (locks it on Windows)
    });
    return { id: r.data.id, link: r.data.webViewLink };
  }

  uploadDocxAsDoc(filePath, name) {
    return this.upload(filePath, name, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.google-apps.document');
  }

  uploadZip(filePath, name) {
    return this.upload(filePath, name, 'application/zip');
  }
}

module.exports = { Drive };
