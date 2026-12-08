'use strict';
// Optional alert when a row finishes or fails. Set ALERT_WEBHOOK_URL in .env.
// The JSON has "text" (Slack, Mattermost, Teams) and "content" (Discord).
const { log } = require('./config');

async function notify(cfg, id, status, notes) {
  if (!cfg.alertWebhookUrl) return;
  const msg = `Sheet-to-Article: ${id} -> ${status}` + (notes ? '\n' + String(notes).slice(0, 300) : '');
  try {
    const r = await fetch(cfg.alertWebhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: msg, content: msg }), signal: AbortSignal.timeout(10000) });
    if (!r.ok) log('Alert webhook answered ' + r.status);
  } catch (e) { log('Alert webhook failed: ' + e.message); } // an alert must never stop the runner
}
module.exports = { notify };
