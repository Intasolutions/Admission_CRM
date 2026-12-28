"""Set-up step for the free TEST deployment on Render (see docs/deploy-free-testing.md).

Render's free plan has no shell and no pre-deploy command, so render.yaml runs this at the end of the BUILD,
right after `migrate`:

    ... && python manage.py migrate --noinput && python deploy_boot.py

(Doing it at build time, not at start, keeps the service's wake-up after a pause short and means a wrong
setting fails the deploy with a message instead of leaving a half-working site.)

It is safe to repeat on every deploy:
  * on Render (RENDER is set) it stops the build when DJANGO_DEBUG is on or no hosted database is configured;
  * it refuses a DEMO_PASSWORD / extra-Admin password that Django's password rules would reject, before any slow work;
  * with CLOUDINARY_URL set it first checks the Cloudinary keys and stops with a plain message if they are wrong;
  * the admin login and the lead stages are added only when missing (`seed_data.seed`);
  * with SEED_ADMIN_USERNAME and SEED_ADMIN_PASSWORD set, one more Admin login with that name is added if no user
    has it yet (`ensure_admin`; an existing user is never changed), which gives a database that already has
    users a login you know;
  * with SEED_DEMO_DATA=true the demo data (docs/demo-data.md) is added only when it is not there yet
    (`seed_demo_data.run`), all in ONE database transaction, so a failure leaves nothing half-made in the
    database and the next deploy simply tries again. (Files already sent to Cloudinary by a failed try stay
    there unused; delete the `admission-crm` folder in Cloudinary if you care.)
  * a database that already holds the older demo data but not the second demo pipeline ("Short Diploma") gets just
    that part added (same function, same transaction); if adding it fails, the older data is left as it was and the
    build carries on, with the reason in the log. The same goes for the Phase 10 part (the third pipeline "Weekend
    Batch", its campaigns and leads, a shared pipeline, one old lead that does not match its campaign and a campaign
    whose pipeline was changed): it is added right after Short Diploma, only when "Weekend Batch" is missing.
    And the Phase 11 part (every stage linked to the Stage library, three library stages no pipeline uses and one
    changed library stage): added last, only when the library stage "Campus Visit" is missing.

Passwords come from SEED_ADMIN_PASSWORD (admin) and DEMO_PASSWORD (everyone else); render.yaml makes
Render generate them, because a public test site must not use the well-known local passwords.
"""
import os
import sys

import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'core.settings')
django.setup()

from django.conf import settings  # noqa: E402
from django.contrib.auth.models import User  # noqa: E402
from django.db import transaction  # noqa: E402

import seed_demo_data  # noqa: E402
from leads.models import Role, UserProfile  # noqa: E402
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


def check_passwords(environ=os.environ):
    """Refuse a password the app itself would refuse, BEFORE any slow work.

    The demo data creates student logins through the real API, which applies Django's password rules (not too common,
    not all digits, at least 8 characters). A weak DEMO_PASSWORD used to fail the build only at the end, after
    hundreds of files had been sent to Cloudinary. The same rules are applied to the extra Admin's password, because
    that login is on a public site.
    """
    from django.contrib.auth.password_validation import validate_password
    from django.core.exceptions import ValidationError

    checks = []
    if environ.get('SEED_DEMO_DATA', '').strip().lower() in ('1', 'true', 'yes', 'on') and environ.get('DEMO_PASSWORD'):
        checks.append(('DEMO_PASSWORD', environ['DEMO_PASSWORD']))
    if (environ.get('SEED_ADMIN_USERNAME') or '').strip() and environ.get('SEED_ADMIN_PASSWORD'):
        checks.append(('SEED_ADMIN_PASSWORD', environ['SEED_ADMIN_PASSWORD']))
    if environ.get('SIMPLE_LOGINS_PASSWORD'):
        checks.append(('SIMPLE_LOGINS_PASSWORD', environ['SIMPLE_LOGINS_PASSWORD']))
    problems = []
    for name, value in checks:
        try:
            validate_password(value)
        except ValidationError as error:
            problems.append(f"{name}: {' '.join(error.messages)}")
    if problems:
        raise SystemExit('Choose a stronger password in Render > Environment, then deploy again '
                         '(at least 8 characters, not a common word or number pattern):\n  - ' + '\n  - '.join(problems))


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


def ensure_admin(environ=os.environ):
    """Add one more Admin login when SEED_ADMIN_USERNAME and SEED_ADMIN_PASSWORD are both set.

    The first-time seed only creates `admin` into an EMPTY database, so a database that already has users
    (and an `admin` whose password nobody remembers) has no way to get a known login. This adds one:
    set both variables in Render > Environment and deploy. It never changes an existing user, so it is safe on
    every deploy (a repeat does nothing); to change a password later, use the app. Remove the password
    variable afterwards if you like: nothing needs it once the user exists.
    """
    username = (environ.get('SEED_ADMIN_USERNAME') or '').strip()
    password = environ.get('SEED_ADMIN_PASSWORD') or ''
    if not username or not password:
        return None
    if User.objects.filter(username__iexact=username).exists():
        print(f"Admin login '{username}' already exists; its password was not changed.")
        return False
    user = User.objects.create_superuser(username, f'{username}@example.com', password)
    UserProfile.objects.update_or_create(user=user, defaults={'role': Role.objects.get(key='admin')})
    print(f"Admin login created: {username}")
    return True


# Demo logins -> position names (used only when SIMPLE_LOGINS_PASSWORD is set)
SIMPLE_NAMES = {
    'meera.manager': 'manager', 'rahul.sales': 'sales', 'priya.sales': 'sales2', 'arjun.sales': 'sales3', 'tara.sales': 'sales4',
    'sneha.paperwork': 'paperwork', 'vikram.paperwork': 'paperwork2', 'farhan.finance': 'finance', 'kavya.marketer': 'marketer',
    'nikhil.marketer': 'marketer2', 'abhilash.partner': 'partner', 'sunita.partner': 'partner2',
}


def simple_logins(environ=os.environ):
    """With SIMPLE_LOGINS_PASSWORD set, rename the demo logins to position names and give them (and `admin`) that password.

    It acts only while demo logins still have their old names, so a later deploy changes nothing and a password
    changed in the app stays. Runs after the demo step, which needs the old names.
    """
    password = environ.get('SIMPLE_LOGINS_PASSWORD') or ''
    if not password:
        return []
    pairs = [(User.objects.filter(username=old).first(), new) for old, new in SIMPLE_NAMES.items()]
    pairs = [(user, new) for user, new in pairs if user and not User.objects.filter(username__iexact=new).exists()]
    if not pairs:
        print('Simple logins: nothing left to rename.')
        return []
    if not User.objects.filter(username='student').exists():
        student = User.objects.filter(profile__role__key='student', is_active=True).order_by('username').last()
        if student:
            pairs.append((student, 'student'))
    admin = User.objects.filter(username='admin').first()
    if admin:
        pairs.append((admin, 'admin'))
    with transaction.atomic():
        for user, new in pairs:
            user.username = new
            user.set_password(password)
            user.save()
    names = [new for _, new in pairs]
    print(f"Simple logins: {', '.join(names)}")
    return names


def main():
    check_hosted_settings()
    check_passwords()
    check_cloudinary()
    if os.environ.get('SEED_DEMO_DATA', '').strip().lower() not in ('1', 'true', 'yes', 'on'):
        seed()
        ensure_admin()      # after seed(): on an empty database `admin` must be created first
        simple_logins()
        return
    # The demo seeder drives the real API inside this process over plain http, so the
    # "redirect http to https" rule (meant for the public site) must not answer it.
    settings.SECURE_SSL_REDIRECT = False
    # The Admin login is made first and saved on its own, so a problem in the (long) demo step never leaves the
    # database without a login you know. seed() is repeated by the demo step; that is harmless.
    seed()
    ensure_admin()
    with transaction.atomic():
        seed_demo_data.run()
    simple_logins()


if __name__ == '__main__':
    try:
        main()
    except Exception as error:  # noqa: BLE001 - the log line is the point; Render shows it
        print(f'deploy_boot failed, nothing was saved to the database by the demo step: {error!r}', file=sys.stderr)
        raise
