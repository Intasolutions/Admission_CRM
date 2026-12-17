"""
Django settings for the Admission CRM.

Everything environment-specific comes from environment variables. The settings fail closed:
without DJANGO_DEBUG=True the server refuses to start unless DJANGO_SECRET_KEY is set.

Local development (scripts/dev.mjs sets DJANGO_DEBUG=True): no other variables needed.
Production: DJANGO_SECRET_KEY (required), DB_PASSWORD (+ DB_NAME/DB_USER/DB_HOST/DB_PORT),
optionally DJANGO_ALLOWED_HOSTS, DJANGO_CSRF_TRUSTED_ORIGINS, DJANGO_CORS_ALLOWED_ORIGINS,
DJANGO_SECURE_SSL_REDIRECT, DJANGO_HSTS_SECONDS, DJANGO_NUM_PROXIES.
Hosted test setup (docs/deploy-free-testing.md): DATABASE_URL (Neon) replaces the DB_* variables and
CLOUDINARY_URL moves uploaded files to Cloudinary; both are ignored in debug and test runs.
"""

import os
import sys
import tempfile
from datetime import timedelta
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured

from core.deploy_config import database_from_url

BASE_DIR = Path(__file__).resolve().parent.parent


def env_bool(name, default=False):
    value = os.environ.get(name)
    if value is None or value == '':
        return default
    return value.strip().lower() in ('1', 'true', 'yes', 'on')


def env_list(name, default):
    value = os.environ.get(name)
    if value is None or not value.strip():
        return list(default)
    return [item.strip() for item in value.split(',') if item.strip()]


def env_int(name, default):
    value = os.environ.get(name)
    try:
        return int(value) if value not in (None, '') else default
    except ValueError:
        raise ImproperlyConfigured(f'{name} must be an integer, got {value!r}')


# `manage.py test` runs on a throwaway database with a throwaway key
TESTING = len(sys.argv) > 1 and sys.argv[1] == 'test'

# SECURITY: debug is OFF unless explicitly switched on (scripts/dev.mjs sets DJANGO_DEBUG=True)
DEBUG = env_bool('DJANGO_DEBUG', False)

SECRET_KEY = os.environ.get('DJANGO_SECRET_KEY', '')
if not SECRET_KEY:
    if DEBUG or TESTING:
        SECRET_KEY = 'django-insecure-local-development-key-never-use-in-production'
    else:
        raise ImproperlyConfigured(
            'DJANGO_SECRET_KEY is not set. Set it to a long random value in production, '
            'or set DJANGO_DEBUG=True for local development.'
        )

ALLOWED_HOSTS = env_list('DJANGO_ALLOWED_HOSTS', [
    'crm.studyatgeorgia.com', 'crm.in-tasolutions.com', '72.62.197.68', '64.227.137.196',
    'localhost', '127.0.0.1',
])

CSRF_TRUSTED_ORIGINS = env_list('DJANGO_CSRF_TRUSTED_ORIGINS', [
    'https://crm.in-tasolutions.com',
    'https://crm.studyatgeorgia.com',
])

# Render tells every service its own address, so the free test deployment needs no host setting
RENDER_HOST = os.environ.get('RENDER_EXTERNAL_HOSTNAME', '')
if RENDER_HOST:
    ALLOWED_HOSTS.append(RENDER_HOST)
    CSRF_TRUSTED_ORIGINS.append(f'https://{RENDER_HOST}')


# Application definition

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'rest_framework',
    'rest_framework_simplejwt',
    'rest_framework_simplejwt.token_blacklist',
    'corsheaders',
    'leads',
]

MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'corsheaders.middleware.CorsMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

# Only for hosts with no web server in front (the free Render test deployment, see
# docs/deploy-free-testing.md): lets Django serve its own admin CSS/JS. Needs `whitenoise`
# (requirements-deploy.txt). Off everywhere else.
if env_bool('DJANGO_SERVE_STATIC', False):
    MIDDLEWARE.insert(1, 'whitenoise.middleware.WhiteNoiseMiddleware')

ROOT_URLCONF = 'core.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'core.wsgi.application'


# Database: local SQLite, PostgreSQL in production (when DB_PASSWORD is set)

DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.sqlite3',
        # DJANGO_DB_PATH lets the end-to-end browser tests use a throw-away database
        'NAME': os.environ.get('DJANGO_DB_PATH') or BASE_DIR / 'db.sqlite3',
    }
}

# A hosted database (Neon): DATABASE_URL is the single address the host shows. It is ignored in debug and
# test runs, so `npm run dev`, the browser tests and `manage.py test` can never touch a hosted database
# even when the variable is set in your shell.
DATABASE_URL = os.environ.get('DATABASE_URL', '').strip()
if DATABASE_URL and not DEBUG and not TESTING:
    DATABASES['default'] = database_from_url(DATABASE_URL, conn_max_age=env_int('DB_CONN_MAX_AGE', 0))
elif os.environ.get('DB_PASSWORD'):
    DATABASES['default'] = {
        'ENGINE': 'django.db.backends.postgresql',
        'NAME': os.environ.get('DB_NAME', 'crmgeor_db'),
        'USER': os.environ.get('DB_USER', 'geor_admin'),
        'PASSWORD': os.environ.get('DB_PASSWORD'),
        'HOST': os.environ.get('DB_HOST', '127.0.0.1'),
        'PORT': os.environ.get('DB_PORT', '5432'),
    }


AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator'},
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator'},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]


LANGUAGE_CODE = 'en-us'
TIME_ZONE = 'Asia/Kolkata'
USE_I18N = True
USE_TZ = True


STATIC_URL = 'static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'
STATICFILES_DIRS = []

MEDIA_URL = '/media/'
MEDIA_ROOT = Path(os.environ['DJANGO_MEDIA_ROOT']) if os.environ.get('DJANGO_MEDIA_ROOT') else BASE_DIR / 'media'
if TESTING:
    # Never let the test suite write uploads into the real media folder
    MEDIA_ROOT = Path(tempfile.mkdtemp(prefix='crm-test-media-'))

# Uploaded files: the local media folder, or private files on Cloudinary when CLOUDINARY_URL is set
# (hosts without a disk of their own, see docs/deploy-free-testing.md). Like DATABASE_URL it is ignored
# in debug and test runs, so local work and the tests never upload anything to the cloud.
STORAGES = {
    'default': {'BACKEND': 'django.core.files.storage.FileSystemStorage'},
    'staticfiles': {'BACKEND': 'django.contrib.staticfiles.storage.StaticFilesStorage'},
}
CLOUDINARY_FOLDER = os.environ.get('CLOUDINARY_FOLDER', 'admission-crm')  # lets several test sites share one account
if os.environ.get('CLOUDINARY_URL', '').strip() and not DEBUG and not TESTING:
    STORAGES['default'] = {'BACKEND': 'leads.storage.CloudinaryPrivateStorage'}

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'


# REST framework

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': (
        'rest_framework_simplejwt.authentication.JWTAuthentication',
    ),
    'DEFAULT_PERMISSION_CLASSES': (
        'rest_framework.permissions.IsAuthenticated',
    ),
    # Used by ScopedRateThrottle on the login and Google Sheets webhook endpoints
    'DEFAULT_THROTTLE_RATES': {
        'login': os.environ.get('DJANGO_LOGIN_RATE', '10/min'),
        'sheet_import': os.environ.get('DJANGO_SHEET_IMPORT_RATE', '120/min'),
        'public_inquiry': os.environ.get('DJANGO_INQUIRY_RATE', '20/min'),
        'partner_submit': os.environ.get('DJANGO_PARTNER_RATE', '60/min'),
    },
    # Number of reverse proxies (nginx) in front of Django, so throttling sees the client IP
    'NUM_PROXIES': env_int('DJANGO_NUM_PROXIES', 0 if DEBUG else 1),
}

SIMPLE_JWT = {
    'ACCESS_TOKEN_LIFETIME': timedelta(minutes=env_int('JWT_ACCESS_MINUTES', 60)),
    'REFRESH_TOKEN_LIFETIME': timedelta(days=env_int('JWT_REFRESH_DAYS', 7)),
    # Rotation requires the frontend to store the new refresh token returned by token/refresh/.
    'ROTATE_REFRESH_TOKENS': env_bool('JWT_ROTATE_REFRESH_TOKENS', False),
    'BLACKLIST_AFTER_ROTATION': True,
    'AUTH_HEADER_TYPES': ('Bearer',),
}

# CORS: the production frontend is served from the same origin (/api/), so no cross-origin
# access is needed there. Local dev runs Vite on :5173 against Django on :8000.
CORS_ALLOW_ALL_ORIGINS = False
CORS_ALLOWED_ORIGINS = env_list(
    'DJANGO_CORS_ALLOWED_ORIGINS',
    ['http://localhost:5173', 'http://127.0.0.1:5173'] if DEBUG else [],
)


# Uploads
DOCUMENT_MAX_UPLOAD_MB = env_int('DOCUMENT_MAX_UPLOAD_MB', 20)
DOCUMENT_URL_MAX_AGE = env_int('DOCUMENT_URL_MAX_AGE', 3600)  # seconds a signed download link stays valid
FILE_UPLOAD_MAX_MEMORY_SIZE = 5 * 1024 * 1024  # bigger uploads are streamed to a temp file
DATA_UPLOAD_MAX_MEMORY_SIZE = env_int('DJANGO_DATA_UPLOAD_MAX_MB', 50) * 1024 * 1024  # JSON bodies (bulk import)


# Production hardening (HTTPS is terminated by the reverse proxy)
if not DEBUG and not TESTING:
    SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
    SECURE_SSL_REDIRECT = env_bool('DJANGO_SECURE_SSL_REDIRECT', True)
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = env_int('DJANGO_HSTS_SECONDS', 60 * 60 * 24 * 30)
    SECURE_HSTS_INCLUDE_SUBDOMAINS = env_bool('DJANGO_HSTS_INCLUDE_SUBDOMAINS', False)
    SECURE_HSTS_PRELOAD = False
    SECURE_CONTENT_TYPE_NOSNIFF = True
    SECURE_REFERRER_POLICY = 'same-origin'

LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'handlers': {'console': {'class': 'logging.StreamHandler'}},
    'loggers': {'leads': {'handlers': ['console'], 'level': 'INFO' if not TESTING else 'CRITICAL'}},
}

# Fast password hashing while running the test suite only (never used for real logins)
if TESTING:
    PASSWORD_HASHERS = ['django.contrib.auth.hashers.MD5PasswordHasher']
