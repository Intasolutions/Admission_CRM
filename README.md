# Admission CRM

Student-enquiry CRM: Django REST API in `backend/`, React (Vite) app in `frontend/`.

## Run locally (one command)

Needs **Python 3.10+** and **Node 18+**.

```bash
npm run dev
```

The first run sets everything up: a Python virtual environment in `backend/.venv`, backend
packages, the local SQLite database (`backend/db.sqlite3`) and frontend packages. Every run then
starts both servers together; **Ctrl+C** stops both.

| What | URL |
|---|---|
| App | http://localhost:5173 |
| API | http://localhost:8000/api/ |
| Django admin | http://localhost:8000/admin/ |

A new local database gets the login **admin / admin123** and a default set of lead stages.

There is exactly one local database, `backend/db.sqlite3`. To fill it with demo data (people for every role, ~70 leads at every stage,
campaigns, courses, payouts, follow-ups) or to start over, run `npm run db:reset`. The logins and what to look at on each screen are in
[docs/demo-data.md](docs/demo-data.md).

Other commands:

```bash
npm run setup   # only set up / update packages and the database
npm run db:reset              # wipe the local database and rebuild it with demo data
npm run db:reset -- --empty   # wipe it, keep only the admin login and stages
npm test        # backend test suite + frontend production build
```

## Environment variables (production)

Templates: `backend/.env.example` (API) and `frontend/.env.example` (website). The backend does not read a `.env` file: set the values on the host. Local runs need none of these: `npm run dev` sets
`DJANGO_DEBUG=True`. Running `manage.py` by hand locally needs `DJANGO_DEBUG=True` too, because
without it Django refuses to start unless `DJANGO_SECRET_KEY` is set.

**Required in production**

| Variable | Purpose |
|---|---|
| `DJANGO_SECRET_KEY` | Signs sessions, login tokens and document download links. Long random value. |
| `DB_PASSWORD` | Switches the database from SQLite to PostgreSQL. |
| `DB_NAME`, `DB_USER`, `DB_HOST`, `DB_PORT` | PostgreSQL connection (defaults `crmgeor_db`, `geor_admin`, `127.0.0.1`, `5432`). |

**Optional** (default in brackets)

| Variable | Purpose |
|---|---|
| `DJANGO_DEBUG` | `True` only for local development [`False`]. |
| `DJANGO_ALLOWED_HOSTS` | Comma-separated host names [the two CRM domains, server IPs, localhost]. |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | Comma-separated `https://` origins [the two CRM domains]. |
| `DJANGO_CORS_ALLOWED_ORIGINS` | Cross-origin frontends; not needed when the app is served from the same domain [none; Vite dev origins when debugging]. |
| `DJANGO_SECURE_SSL_REDIRECT` | Redirect HTTP to HTTPS [`True`]. |
| `DJANGO_HSTS_SECONDS` | HSTS max-age [30 days]. |
| `DJANGO_HSTS_INCLUDE_SUBDOMAINS` | HSTS for subdomains [`False`]. |
| `DJANGO_NUM_PROXIES` | Reverse proxies in front of Django, so rate limits see the real client IP [`1`]. |
| `DOCUMENT_MAX_UPLOAD_MB` | Largest document upload [`20`]. |
| `DOCUMENT_URL_MAX_AGE` | Seconds a signed document download link stays valid [`3600`]. |
| `DJANGO_DATA_UPLOAD_MAX_MB` | Largest JSON request body, e.g. bulk import [`50`]. |
| `JWT_ACCESS_MINUTES` | Access token lifetime [`60`]. |
| `JWT_REFRESH_DAYS` | Refresh token lifetime [`7`]. |
| `JWT_ROTATE_REFRESH_TOKENS` | Issue a new refresh token on every refresh; the frontend supports it [`False`]. |
| `DATABASE_URL` | A hosted PostgreSQL address (e.g. Neon) instead of the `DB_*` variables; wins over them. Ignored when `DJANGO_DEBUG=True` and in tests [unset]. |
| `DB_CONN_MAX_AGE` | Seconds to keep a database connection (`DATABASE_URL` only) [`0`]. |
| `CLOUDINARY_URL` | Store uploaded files as private files on Cloudinary instead of the media folder (`cloudinary://key:secret@cloud`). Ignored when `DJANGO_DEBUG=True` and in tests [unset]. |
| `CLOUDINARY_FOLDER` | Folder inside Cloudinary [`admission-crm`]. |
| `DJANGO_SERVE_STATIC` | Let Django serve its own admin CSS/JS (needs `whitenoise`; for hosts with no web server in front) [`False`]. |
| `DJANGO_LOGIN_RATE` | Login attempts per client [`10/min`]. |
| `DJANGO_SHEET_IMPORT_RATE` | Google Sheets webhook calls per client [`120/min`]. |

**Frontend build** (set when running `npm run build` in `frontend/`)

| Variable | Purpose |
|---|---|
| `VITE_API_URL` | API base URL [`/api/` on the same domain; `http://localhost:8000/api/` locally]. |
| `VITE_PUBLIC_API_URL` | Public API URL that Google Apps Script calls for the Sheets import [the current site]. |

## Deploying this version

1. **Back up the database first.** Migration `0027` drops the old quotation tables.
2. Set `DJANGO_SECRET_KEY` (the server will not start without it) and review the variables above.
3. Install `backend/requirements.txt`, then run `python manage.py migrate`. This applies `0028`
   (database indexes; new uploads get random file names) and the `token_blacklist` tables.
4. nginx must **not** serve `/media/` publicly. Documents are downloaded through
   `/api/documents/<id>/download/` with short-lived signed links. Remove any `location /media/` block.
5. Rebuild the frontend (`npm run build`) and deploy `frontend/dist/`.

## Free test deployment (Render + Neon + Cloudinary + Vercel)

For testing: the API on Render, the database on Neon, uploaded files on Cloudinary, the website on Vercel. Steps, limits and
what was and was not tested: [docs/deploy-free-testing.md](docs/deploy-free-testing.md). It uses `render.yaml`,
`backend/requirements-deploy.txt` and `frontend/vercel.json`.

## Notes

- Local runs always use SQLite with debug on.
- `backend/requirements-local.txt` is the minimal set for local runs. Production uses
  `backend/requirements.txt`.
- Stage rules depend on stage **names**: names containing "lost", "intake" or "domestic" are exit
  stages (reason required, follow-ups blocked for regular reps).
