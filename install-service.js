'use strict';
// Mac and Linux: installs the runner as a background service that starts at log-in and
// restarts itself if it stops. macOS = launchd agent, Linux = systemd user service.
// Windows uses install-task.js instead.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const NAME = 'sheet-to-article';
const dir = __dirname;
const node = process.execPath;
const logDir = path.join(dir, 'logs');
fs.mkdirSync(logDir, { recursive: true });
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });

if (process.platform === 'darwin') {
  const plist = path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.' + NAME + '.plist');
  fs.mkdirSync(path.dirname(plist), { recursive: true });
  // caffeinate -i keeps the Mac from idle-sleeping while the runner works.
  fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.${NAME}</string>
  <key>ProgramArguments</key><array><string>/usr/bin/caffeinate</string><string>-i</string><string>${node}</string><string>${path.join(dir, 'runner.js')}</string></array>
  <key>WorkingDirectory</key><string>${dir}</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${path.dirname(node)}:${os.homedir()}/.local/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>300</integer>
  <key>StandardOutPath</key><string>${path.join(logDir, 'console.log')}</string>
  <key>StandardErrorPath</key><string>${path.join(logDir, 'console.log')}</string>
</dict></plist>
`);
  try { run('launchctl', ['unload', plist]); } catch (e) { /* not loaded yet */ }
  run('launchctl', ['load', '-w', plist]);
  console.log('Service installed: ' + plist + '\nStop: launchctl unload ' + plist);
} else if (process.platform === 'linux') {
  const unitDir = path.join(os.homedir(), '.config', 'systemd', 'user');
  fs.mkdirSync(unitDir, { recursive: true });
  fs.writeFileSync(path.join(unitDir, NAME + '.service'), `[Unit]
Description=Sheet-to-Article: Google Sheet rows to articles with Claude
After=network-online.target

[Service]
WorkingDirectory=${dir}
Environment=PATH=${path.dirname(node)}:${os.homedir()}/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=${node} ${path.join(dir, 'runner.js')}
Restart=always
RestartSec=300
StandardOutput=append:${path.join(logDir, 'console.log')}
StandardError=append:${path.join(logDir, 'console.log')}

[Install]
WantedBy=default.target
`);
  run('systemctl', ['--user', 'daemon-reload']);
  run('systemctl', ['--user', 'enable', '--now', NAME + '.service']);
  try { run('loginctl', ['enable-linger', os.userInfo().username]); } catch (e) { console.log('Could not enable linger: the service stops when you log out. Run: sudo loginctl enable-linger ' + os.userInfo().username); }
  console.log('Service installed. Status: systemctl --user status ' + NAME + '\nStop: systemctl --user disable --now ' + NAME);
} else {
  console.log('On Windows run: node install-task.js');
  process.exit(1);
}
