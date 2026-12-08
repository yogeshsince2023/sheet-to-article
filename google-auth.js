'use strict';
// OAuth "Desktop app" sign-in. One browser sign-in creates token.json; after that the refresh
// token is used silently. OAuth (not a service account) so files land in the client's own Drive.
const fs = require('fs');
const http = require('http');
const { exec } = require('child_process');
const { google } = require('googleapis');
const { PATHS } = require('./config');

const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  // Full Drive scope: the output folder is made by a person, so drive.file cannot see it.
  'https://www.googleapis.com/auth/drive',
];

class SignInNeeded extends Error {
  constructor(msg) { super(msg || 'Google sign-in needed: run setup.bat'); this.signInNeeded = true; }
}

function readCredentials() {
  if (!fs.existsSync(PATHS.credentials)) throw new SignInNeeded('credentials.json is missing. Download the OAuth "Desktop app" client from Google Cloud and save it as ' + PATHS.credentials);
  const raw = JSON.parse(fs.readFileSync(PATHS.credentials, 'utf8'));
  const c = raw.installed || raw.web;
  if (!c || !c.client_id) throw new Error('credentials.json is not an OAuth client file (expected an "installed" Desktop app client).');
  return c;
}

function getAuth() {
  const c = readCredentials();
  if (!fs.existsSync(PATHS.token)) throw new SignInNeeded();
  const client = new google.auth.OAuth2(c.client_id, c.client_secret);
  client.setCredentials(JSON.parse(fs.readFileSync(PATHS.token, 'utf8')));
  // Keep a refreshed token on disk (Google may rotate it).
  client.on('tokens', (t) => {
    try {
      const old = JSON.parse(fs.readFileSync(PATHS.token, 'utf8'));
      fs.writeFileSync(PATHS.token, JSON.stringify({ ...old, ...t }, null, 2));
    } catch (e) { /* ignore */ }
  });
  return client;
}

// Loopback sign-in: open the browser, catch the redirect on 127.0.0.1, save token.json.
async function login() {
  const c = readCredentials();
  const server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const redirect = 'http://127.0.0.1:' + server.address().port;
  const client = new google.auth.OAuth2(c.client_id, c.client_secret, redirect);
  const url = client.generateAuthUrl({ access_type: 'offline', prompt: 'consent', scope: SCOPES });
  console.log('\nOpening the Google sign-in page. If it does not open, paste this into the browser:\n\n' + url + '\n');
  exec(process.platform === 'win32' ? 'start "" "' + url + '"' : (process.platform === 'darwin' ? 'open' : 'xdg-open') + ' "' + url + '"');
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Sign-in timed out after 10 minutes.')), 10 * 60 * 1000);
    server.on('request', (req, res) => {
      const q = new URL(req.url, redirect).searchParams;
      if (!q.get('code') && !q.get('error')) { res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(q.get('code') ? '<h2>Signed in. You can close this tab and go back to the setup window.</h2>' : '<h2>Sign-in failed: ' + q.get('error') + '</h2>');
      clearTimeout(timer);
      q.get('code') ? resolve(q.get('code')) : reject(new Error('Google sign-in failed: ' + q.get('error')));
    });
  }).finally(() => server.close());
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) throw new Error('Google returned no refresh token. Remove the app at myaccount.google.com/permissions and sign in again.');
  fs.writeFileSync(PATHS.token, JSON.stringify(tokens, null, 2));
  console.log('Saved ' + PATHS.token);
}

// Is this Google error a dead/revoked sign-in (not a network blip)?
function isAuthError(e) {
  const s = String((e && (e.message || '')) + ' ' + JSON.stringify((e && e.response && e.response.data) || ''));
  return Boolean(e && e.signInNeeded) || /invalid_grant|invalid_client|unauthorized_client|Token has been expired or revoked|No refresh token/i.test(s) || (e && e.code === 401);
}

module.exports = { getAuth, login, isAuthError, SignInNeeded, SCOPES };
