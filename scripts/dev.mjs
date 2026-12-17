#!/usr/bin/env node
/**
 * One command to run the Admission CRM locally.
 *
 *   npm run dev      set up anything missing, then start backend (Django :8000) + frontend (Vite :5173)
 *   npm run setup    only set up (Python venv, packages, database, frontend packages)
 *   npm test         run the backend test suite and a frontend production build
 *   npm run db:reset wipe the local database and rebuild it with demo data (add `-- --empty` for no demo data)
 *
 * Needs Python 3.10+ and Node 18+. Uses a local SQLite database (backend/db.sqlite3).
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backendDir = path.join(root, 'backend');
const frontendDir = path.join(root, 'frontend');
const isWin = process.platform === 'win32';
const venvDir = path.join(backendDir, '.venv');
const venvPython = isWin ? path.join(venvDir, 'Scripts', 'python.exe') : path.join(venvDir, 'bin', 'python');
const requirementsFile = path.join(backendDir, 'requirements-local.txt');
const depsMarker = path.join(venvDir, '.crm-deps-hash');
const BACKEND_PORT = 8000;

const args = new Set(process.argv.slice(2));
const color = (code, text) => (process.stdout.isTTY ? `\x1b[${code}m${text}\x1b[0m` : text);
const log = (msg) => console.log(color('36', '[crm]'), msg);
const fail = (msg) => {
  console.error(color('31', '[crm] ' + msg));
  process.exit(1);
};

// Environment for Django: always local SQLite + debug, never a production database
const backendEnv = { ...process.env, DJANGO_DEBUG: 'True', PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' };
delete backendEnv.DB_PASSWORD;

function run(cmd, cmdArgs, opts = {}) {
  const res = spawnSync(cmd, cmdArgs, { stdio: 'inherit', shell: opts.shell ?? false, ...opts });
  if (res.error) fail(`Could not run ${cmd}: ${res.error.message}`);
  if (res.status !== 0) fail(`Command failed (${res.status}): ${cmd} ${cmdArgs.join(' ')}`);
}

function npm(cmdArgs, opts = {}) {
  // npm is a .cmd script on Windows, which must be started through a shell
  run(isWin ? 'npm.cmd' : 'npm', cmdArgs, { shell: isWin, ...opts });
}

function findPython() {
  const candidates = isWin ? [['py', ['-3']], ['python', []], ['python3', []]] : [['python3', []], ['python', []]];
  for (const [cmd, pre] of candidates) {
    const res = spawnSync(cmd, [...pre, '-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], { encoding: 'utf8' });
    if (res.status === 0) {
      const [major, minor] = res.stdout.trim().split('.').map(Number);
      if (major === 3 && minor >= 10) return [cmd, pre];
    }
  }
  fail('Python 3.10 or newer was not found. Install it from https://www.python.org/downloads/ and try again.');
}

function setupBackend() {
  if (!existsSync(venvPython)) {
    const [py, pre] = findPython();
    log('Creating Python virtual environment in backend/.venv ...');
    run(py, [...pre, '-m', 'venv', venvDir]);
  }

  const wanted = createHash('sha256').update(readFileSync(requirementsFile)).digest('hex');
  const installed = existsSync(depsMarker) ? readFileSync(depsMarker, 'utf8').trim() : '';
  if (wanted !== installed) {
    log('Installing backend packages ...');
    run(venvPython, ['-m', 'pip', 'install', '--disable-pip-version-check', '-q', '-r', requirementsFile]);
    writeFileSync(depsMarker, wanted);
  }

  log('Applying database migrations ...');
  run(venvPython, ['manage.py', 'migrate', '--noinput', '-v', '0'], { cwd: backendDir, env: backendEnv });
  // Adds the admin login / default stages only if the database has none yet
  run(venvPython, ['seed_data.py'], { cwd: backendDir, env: backendEnv });
}

function setupFrontend() {
  if (!existsSync(path.join(frontendDir, 'node_modules'))) {
    log('Installing frontend packages (first run only) ...');
    npm(['install', '--no-audit', '--no-fund'], { cwd: frontendDir });
  }
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });
}

function killTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  if (isWin) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
  }
}

function startProcess(name, labelColor, cmd, cmdArgs, opts) {
  const child = spawn(cmd, cmdArgs, { ...opts, stdio: ['ignore', 'pipe', 'pipe'], detached: !isWin });
  const prefix = color(labelColor, `[${name}]`);
  const pipe = (stream, out) => {
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      for (const line of lines) out.write(`${prefix} ${line}\n`);
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  return child;
}

async function startServers() {
  if (!(await portIsFree(BACKEND_PORT))) {
    fail(`Port ${BACKEND_PORT} is already in use. Stop the other program (or an older "npm run dev") and try again.`);
  }

  const children = [];
  let stopping = false;
  const stopAll = (code = 0) => {
    if (stopping) return;
    stopping = true;
    log('Stopping servers ...');
    children.forEach(killTree);
    setTimeout(() => process.exit(code), 300);
  };

  const backend = startProcess('api', '35', venvPython, ['manage.py', 'runserver', `127.0.0.1:${BACKEND_PORT}`], {
    cwd: backendDir, env: backendEnv,
  });
  const frontend = startProcess('web', '32', isWin ? 'npm.cmd' : 'npm', ['run', 'dev', '--', '--port', '5173'], {
    cwd: frontendDir, shell: isWin, env: process.env,
  });
  children.push(backend, frontend);

  for (const [name, child] of [['Backend', backend], ['Frontend', frontend]]) {
    child.on('exit', (code) => {
      if (!stopping) {
        console.error(color('31', `[crm] ${name} stopped (exit code ${code}). Stopping the other server too.`));
        stopAll(code || 1);
      }
    });
  }
  process.on('SIGINT', () => stopAll(0));
  process.on('SIGTERM', () => stopAll(0));

  console.log('');
  log(color('1', 'Admission CRM is starting:'));
  log(`  App      http://localhost:5173   (login: admin / admin123 on a fresh database)`);
  log(`  API      http://localhost:${BACKEND_PORT}/api/`);
  log(`  Admin    http://localhost:${BACKEND_PORT}/admin/`);
  log('  Press Ctrl+C to stop both.');
  console.log('');
}

async function main() {
  if (args.has('--test')) {
    setupBackend();
    log('Running backend tests ...');
    run(venvPython, ['manage.py', 'test', 'leads'], { cwd: backendDir, env: backendEnv });
    setupFrontend();
    log('Building frontend ...');
    npm(['run', 'build'], { cwd: frontendDir });
    log('All checks passed.');
    return;
  }

  if (args.has('--reset-db')) {
    setupBackend();
    log('Rebuilding the local database ...');
    run(venvPython, ['reset_local_db.py', ...(args.has('--empty') ? ['--empty'] : [])], { cwd: backendDir, env: backendEnv });
    return;
  }

  setupBackend();
  setupFrontend();
  if (args.has('--setup-only')) {
    log('Setup complete. Start everything with: npm run dev');
    return;
  }
  await startServers();
}

main();
