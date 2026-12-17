"""Rebuild THE local database from scratch: wipe it, create the tables, add the admin login, the lead
stages and (unless --empty) the demo data.

    npm run db:reset              (from the project root; sets everything up first)
    npm run db:reset -- --empty   (admin login and stages only, no demo data)

or by hand:  cd backend && DJANGO_DEBUG=True .venv/Scripts/python.exe reset_local_db.py [--empty]

There is exactly ONE local database: backend/db.sqlite3 (what `npm run dev` uses). Uploaded files that
belonged to the old data (backend/media) are removed with it, because nothing would point to them any more.
Refuses to run against a production (Postgres) database. Anyone signed in should sign out and in again.
"""
import os
import shutil
import sys
from pathlib import Path

import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'core.settings')
django.setup()

from django.conf import settings  # noqa: E402
from django.core.management import call_command  # noqa: E402
from django.db import connections  # noqa: E402

import seed_demo_data  # noqa: E402
from seed_data import seed  # noqa: E402

BACKEND = Path(__file__).resolve().parent


def main(argv):
    database = settings.DATABASES['default']
    if database['ENGINE'] != 'django.db.backends.sqlite3':
        sys.exit('Refusing to reset: this is not the local SQLite database (DB_PASSWORD is set?).')
    path = Path(database['NAME'])
    connections.close_all()
    for suffix in ('', '-journal', '-wal', '-shm'):
        target = Path(str(path) + suffix)
        if target.exists():
            try:
                target.unlink()
            except PermissionError:
                sys.exit(f'Cannot delete {target.name}: another program is using it. '
                         'Stop the running servers (Ctrl+C in "npm run dev") and try again.')
    media = Path(settings.MEDIA_ROOT)
    if media.exists() and BACKEND in media.resolve().parents:
        shutil.rmtree(media)
    media.mkdir(parents=True, exist_ok=True)

    call_command('migrate', interactive=False, verbosity=0)
    seed()
    if '--empty' in argv:
        print('Database rebuilt (admin login and stages only). Login: admin / admin123')
    else:
        seed_demo_data.run()
        print('Database rebuilt with demo data. Admin login: admin / admin123; everyone else: see docs/demo-data.md')


if __name__ == '__main__':
    main(sys.argv[1:])
