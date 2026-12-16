// Starts a Django server on a brand-new throw-away database for the browser tests.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backend = path.resolve(here, '..', '..', 'backend');
const py = path.join(backend, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const tmp = path.join(here, '.tmp');
mkdirSync(tmp, { recursive: true });
const db = path.join(tmp, 'e2e.sqlite3');
if (existsSync(db)) rmSync(db);

const env = {
  ...process.env, DJANGO_DEBUG: 'True', DJANGO_DB_PATH: db, DJANGO_MEDIA_ROOT: path.join(tmp, 'media'), PYTHONIOENCODING: 'utf-8',
  DJANGO_LOGIN_RATE: '10000/min', DJANGO_INQUIRY_RATE: '1000/min', DJANGO_CORS_ALLOWED_ORIGINS: 'http://localhost:5183,http://127.0.0.1:5183',
};
delete env.DB_PASSWORD;
for (const args of [['manage.py', 'migrate', '--noinput', '-v', '0'], ['e2e_seed.py']]) {
  const r = spawnSync(py, args, { cwd: backend, env, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status || 1);
}
const server = spawn(py, ['manage.py', 'runserver', '127.0.0.1:8010', '--noreload'], { cwd: backend, env, stdio: 'inherit' });
server.on('exit', (code) => process.exit(code || 0));
process.on('SIGTERM', () => server.kill());
process.on('SIGINT', () => server.kill());
