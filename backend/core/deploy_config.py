"""Reads a hosted database address (the single `DATABASE_URL` that Neon, Render and others show).

Kept apart from settings.py so it can be tested. Errors never repeat the address, because it contains the password.
"""
from urllib.parse import parse_qsl, unquote, urlsplit

from django.core.exceptions import ImproperlyConfigured


def database_from_url(url, conn_max_age=0):
    """Turn  postgresql://user:password@host:5432/dbname?sslmode=require  into a Django DATABASES entry."""
    try:
        parts = urlsplit((url or '').strip())
        port = parts.port
    except ValueError:
        raise ImproperlyConfigured('DATABASE_URL is not a valid address (check it was copied whole).') from None
    if parts.scheme not in ('postgres', 'postgresql'):
        raise ImproperlyConfigured('DATABASE_URL must start with postgresql:// (copy the connection string from Neon).')
    name = unquote(parts.path.lstrip('/'))
    if not parts.hostname or not name:
        raise ImproperlyConfigured('DATABASE_URL must contain a host name and a database name.')
    return {
        'ENGINE': 'django.db.backends.postgresql',
        'NAME': name,
        'USER': unquote(parts.username or ''),
        'PASSWORD': unquote(parts.password or ''),
        'HOST': parts.hostname,
        'PORT': str(port or 5432),
        # Everything after "?" is passed to the PostgreSQL driver as it is (sslmode, channel_binding, ...)
        'OPTIONS': dict(parse_qsl(parts.query)),
        # Keep a connection for this many seconds instead of reconnecting on every request; a connection
        # that went stale while the database slept (Neon suspends it after 5 idle minutes) is checked first
        'CONN_MAX_AGE': conn_max_age,
        'CONN_HEALTH_CHECKS': True,
        # Neon's "pooled" address (host contains -pooler) is PgBouncer in transaction mode, which cannot
        # keep the server-side cursors Django uses for .iterator()
        'DISABLE_SERVER_SIDE_CURSORS': '-pooler' in parts.hostname,
    }
