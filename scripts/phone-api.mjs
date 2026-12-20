#!/usr/bin/env node
/**
 * Serve the CRM API on your Wi-Fi address so the Sales mobile app on a phone can reach it.
 *
 *   npm run phone-api
 *
 * Why a second server: `npm run dev` listens on 127.0.0.1 only (this computer), which a phone cannot open.
 * This one listens on every network address, on port 8001, using the same local database (backend/db.sqlite3).
 * First it brings the database up to date and tops up the demo data (safe to repeat: it adds nothing twice).
 * Phone and computer must be on the same Wi-Fi. Local testing only: never use this on a public network.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backendDir = path.join(root, 'backend');
const isWin = process.platform === 'win32';
const python = path.join(backendDir, '.venv', isWin ? 'Scripts/python.exe' : 'bin/python');
const PORT = 8001;

if (!existsSync(python)) {
  console.error('[phone-api] Run "npm run setup" first: the Python environment does not exist yet.');
  process.exit(1);
}

function lanAddress() {
  const found = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const nic of list ?? []) if (nic.family === 'IPv4' && !nic.internal) found.push(nic.address);
  }
  return found.find((a) => a.startsWith('192.168.')) || found.find((a) => a.startsWith('10.')) || found[0];
}

const ip = lanAddress();
if (!ip) {
  console.error('[phone-api] No Wi-Fi / network address found. Connect this computer to the Wi-Fi and try again.');
  process.exit(1);
}

const env = {
  ...process.env,
  DJANGO_DEBUG: 'True',
  PYTHONUNBUFFERED: '1',
  PYTHONIOENCODING: 'utf-8',
  DJANGO_ALLOWED_HOSTS: `${ip},localhost,127.0.0.1`,
};
delete env.DB_PASSWORD;

for (const args of [['manage.py', 'migrate', '--noinput'], ['seed_demo_data.py']]) {
  const res = spawnSync(python, args, { cwd: backendDir, env, stdio: 'inherit' });
  if (res.status !== 0) {
    console.error(`[phone-api] "${args.join(' ')}" failed.`);
    process.exit(res.status ?? 1);
  }
}

console.log('');
console.log(`[phone-api] The phone app's "Server address" is:  http://${ip}:${PORT}`);
console.log('[phone-api] Logins: rahul.sales (a sales rep), meera.manager (manager), admin. Password for the demo people: Demo@12345');
console.log('[phone-api] If the phone cannot connect, allow Python through the Windows firewall (private networks) when asked.');
console.log('[phone-api] Press Ctrl+C to stop.');
console.log('');

const server = spawn(python, ['manage.py', 'runserver', `0.0.0.0:${PORT}`, '--noreload'], { cwd: backendDir, env, stdio: 'inherit' });
const stop = () => server.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', (code) => process.exit(code ?? 0));
