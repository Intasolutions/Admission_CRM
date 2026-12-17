"""Set-up step for the free TEST deployment on Render (see docs/deploy-free-testing.md).

Render's free plan has no shell and no pre-deploy command, so render.yaml runs this at the end of the BUILD,
right after `migrate`:

    ... && python manage.py migrate --noinput && python deploy_boot.py

(Doing it at build time, not at start, keeps the service's wake-up after a pause short and means a wrong
setting fails the deploy with a message instead of leaving a half-working site.)

It is safe to repeat on every deploy:
  * on Render (RENDER is set) it stops the build when DJANGO_DEBUG is on or no hosted database is configured;
  * with CLOUDINARY_URL set it first checks the Cloudinary keys and stops with a plain message if they are wrong;
  * the admin login and the lead stages are added only when missing (`seed_data.seed`);
  * with SEED_DEMO_DATA=true the demo data (docs/demo-data.md) is added only when it is not there yet
    (`seed_demo_data.run`), all in ONE database transaction, so a failure leaves nothing half-made in the
    database and the next deploy simply tries again. (Files already sent to Cloudinary by a failed try stay
    there unused; delete the `admission-crm` folder in Cloudinary if you care.)

Passwords come from SEED_ADMIN_PASSWORD (admin) and DEMO_PASSWORD (everyone else); render.yaml makes
Render generate them, because a public test site must not use the well-known local passwords.
"""
import os
import sys

import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'core.settings')
django.setup()

from django.conf import settings  # noqa: E402
from django.db import transaction  # noqa: E402

import seed_demo_data  # noqa: E402
from seed_data import seed  # noqa: E402


def check_hosted_settings(settings_obj=settings, environ=os.environ):
    """On Render, stop the build when the site would quietly run on throw-away storage.

    Without DATABASE_URL (or with DJANGO_DEBUG=True, which makes the app ignore it) Django falls back to a
    SQLite file on Render's wiped disk: the build "succeeds" and every login disappears at the next restart.
    Outside Render (RENDER is not set) this does nothing, so local runs are not affected.
    """
    if not environ.get('RENDER'):
        return
    problems = []
    if settings_obj.DEBUG:
        problems.append('DJANGO_DEBUG is on. Set DJANGO_DEBUG=False; while it is on, DATABASE_URL and CLOUDINARY_URL are ignored.')
    if settings_obj.DATABASES['default']['ENGINE'].endswith('sqlite3'):
        problems.append('No hosted database is in use. Set DATABASE_URL to the Neon connection string '
                        '(postgresql://...?sslmode=require); a SQLite file on Render is erased at every restart.')
    if problems:
        raise SystemExit('Fix these settings in Render > Environment, then deploy again:\n  - ' + '\n  - '.join(problems))
    if not settings_obj.STORAGES['default']['BACKEND'].endswith('CloudinaryPrivateStorage'):
        print('WARNING: CLOUDINARY_URL is not set, so uploaded files are kept on Render\'s disk and are lost at every '
              'restart. Fine for a quick look; set CLOUDINARY_URL to keep them.')


def check_cloudinary():
    """Stop early, in plain words, when the Cloudinary keys do not work."""
    if not settings.STORAGES['default']['BACKEND'].endswith('CloudinaryPrivateStorage'):
        return
    import cloudinary.api
    try:
        cloudinary.api.ping()
    except Exception as error:  # noqa: BLE001
        raise SystemExit(
            f'Cloudinary did not accept CLOUDINARY_URL ({error.__class__.__name__}: {error}). '
            'Copy it again from Cloudinary > Settings > API Keys (cloudinary://<key>:<secret>@<cloud name>).')
    print('Cloudinary keys work; uploaded files will be stored there.')


def main():
    check_hosted_settings()
    check_cloudinary()
    if os.environ.get('SEED_DEMO_DATA', '').strip().lower() not in ('1', 'true', 'yes', 'on'):
        seed()
        return
    # The demo seeder drives the real API inside this process over plain http, so the
    # "redirect http to https" rule (meant for the public site) must not answer it.
    settings.SECURE_SSL_REDIRECT = False
    with transaction.atomic():
        seed_demo_data.run()


if __name__ == '__main__':
    try:
        main()
    except Exception as error:  # noqa: BLE001 - the log line is the point; Render shows it
        print(f'deploy_boot failed, nothing was saved to the database by the demo step: {error!r}', file=sys.stderr)
        raise
