# Free test deployment: Render (API) + Neon (database) + Cloudinary (files) + Vercel (website)

**For testing.** Render's free plan loses its disk on every restart and its free database expires after 30 days, so this setup keeps
the data elsewhere: the **database is on Neon**, the **uploaded files are on Cloudinary**. Render only runs the code.

| Piece | Free-plan facts (checked 17 Dec 2026) | What it means here |
|---|---|---|
| Render web service (API) | Sleeps after 15 minutes without visits, waking takes about a minute; 512 MB memory, 0.1 CPU; 750 hours a month; Render's own page says "do not use for production" | The first visit after a pause is slow, and the app's 20-second timeout can fire once: reload |
| Neon (database) | 1 GB per project, 100 compute-hours a month, compute suspends after 5 idle minutes, 5 GB network transfer a month. Its plans page lists **no expiry date** (unlike Render's 30-day database) | The first query after a pause takes a moment longer. Data stays |
| Cloudinary (files) | Raw files (PDF, Word, audio) up to **10 MB** on the free plan | `DOCUMENT_MAX_UPLOAD_MB` is set to 10 in `render.yaml`; bigger uploads are refused with a message |
| Vercel Hobby (website) | Terms: "personal or non-commercial use" only | Fine for a test; the live CRM needs Pro or another host |

I did not check Neon's or Cloudinary's terms for commercial use, and free plans change: look again before relying on any of this.

## How the pieces fit
- **Neon:** the CRM reads one address, `DATABASE_URL` (what Neon shows under *Connect*). The code is in `backend/core/deploy_config.py`.
- **Cloudinary:** with `CLOUDINARY_URL` set, every upload (lead documents, call recordings, brochures) is stored there as a **private** file
  (`backend/leads/storage.py`). Nothing changes for the person using the CRM: the screens still hand out the CRM's own short-lived
  signed links (`/api/documents/<id>/download/`), and Django fetches the file from Cloudinary with a link only your account can sign.
  The browser never sees a Cloudinary address, so the "documents are never public" rule still holds.
- **Safety rail:** `DATABASE_URL` and `CLOUDINARY_URL` are **ignored when `DJANGO_DEBUG=True` and during tests**. `npm run dev`, the
  browser tests and `manage.py test` can never touch Neon or Cloudinary, even if the variables are set in your shell.
- **Build step:** Render's free plan has no shell, so tables and the demo data are created at the end of the **build**
  (`migrate`, then `deploy_boot.py`), not at start. That keeps wake-ups short, and a wrong key fails the deploy with a plain
  message instead of leaving a half-working site. It is safe to repeat; the demo data is only added when missing.

## What was added

| File | What it does |
|---|---|
| `render.yaml` | Tells Render how to build and start the API, with generated secrets and passwords |
| `backend/requirements-deploy.txt` | The small set of packages the code really uses, plus web server, PostgreSQL driver and WhiteNoise |
| `backend/deploy_boot.py` | End of the build: stops it if debug is on or no hosted database is set, checks the Cloudinary keys, adds the admin login, lead stages and demo data **only if missing** |
| `backend/core/deploy_config.py`, `backend/core/settings.py` | Read `DATABASE_URL` (Neon) and `CLOUDINARY_URL`; trust the Render address automatically; `DJANGO_SERVE_STATIC=True` styles the Django admin |
| `backend/leads/storage.py` | The private Cloudinary file storage |
| `backend/leads/tests_hosting.py` | 33 tests: the database address, the storage, the real upload, download and delete endpoints with Cloudinary as the disk, the Render build guard, the extra Admin login, and the password check |
| `frontend/vercel.json` | Makes page addresses such as `/leads` open the app instead of a 404 |
| `seed_data.py`, `seed_demo_data.py` | Read `SEED_ADMIN_PASSWORD` / `DEMO_PASSWORD` when set, so the public site does not use `admin123` / `Demo@12345`. Unset (local runs) they behave as before |

Environment variables (all set in Render; the first three are the ones you type in). A complete commented template with every
variable the code reads is in `backend/.env.example` (the API) and `frontend/.env.example` (the website); the CRM does not read a
`.env` file, so the values go into Render's Environment tab and Vercel's Environment Variables page.

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon connection string, `postgresql://user:password@host/dbname?sslmode=require` |
| `CLOUDINARY_URL` | `cloudinary://<api key>:<api secret>@<cloud name>` |
| `DJANGO_CORS_ALLOWED_ORIGINS` | The Vercel address, no trailing slash |
| `DB_CONN_MAX_AGE` | Seconds to keep a database connection (60 in `render.yaml`; default 0) |
| `CLOUDINARY_FOLDER` | Folder inside Cloudinary (default `admission-crm`), so several test sites can share one account |
| `DOCUMENT_MAX_UPLOAD_MB` | 10 in `render.yaml` (Cloudinary free limit) |
| `SEED_ADMIN_PASSWORD`, `DEMO_PASSWORD`, `DJANGO_SECRET_KEY` | Generated by Render |
| `SEED_ADMIN_USERNAME` | Optional, not in `render.yaml`: see "Add an Admin login or demo data to a database that already has users" |

## Steps (about 20 minutes)

The code must be on GitHub first (Render and Vercel both read from it). Use the branch `main` in both.

### 1. Neon: the database
1. neon.com: create a project. Pick the region **closest to your Render service** (Render's default is Oregon; Neon's matching region is AWS US West 2), so each query is fast.
2. Click **Connect** and copy the connection string. Prefer the **direct** one (host **without** `-pooler`). The pooled one also works: the CRM switches off the one feature PgBouncer cannot do.
   It looks like `postgresql://neondb_owner:...@ep-xxxx.us-west-2.aws.neon.tech/neondb?sslmode=require`.

### 2. Cloudinary: the files
1. cloudinary.com: create a free account. In **Settings > API Keys** copy the **API environment variable**; it starts with `cloudinary://`.
2. Nothing else to set up: the CRM creates the files on first upload, as private raw files under `admission-crm/` in the Media Library.

### 3. Render: the API
1. render.com, **New > Blueprint**, pick the repository and the branch. Render reads `render.yaml`.
2. It asks for three values: `DATABASE_URL` (step 1), `CLOUDINARY_URL` (step 2) and `DJANGO_CORS_ALLOWED_ORIGINS`. You do not know the Vercel address yet: type `https://example.com` for now (step 5 fixes it).
3. Apply. Watch the build **Logs**: you should see `Cloudinary keys work` and later `Demo data ready: ... leads`. The demo data sends about 270 small files to Cloudinary, so the first build takes a few minutes. A wrong key stops the build with a message saying which one.
4. Copy the service address, e.g. `https://admission-crm-api.onrender.com`. Opening `.../api/public/cities/` should show a list.
5. **Passwords:** service > **Environment** > `SEED_ADMIN_PASSWORD` (user `admin`) and `DEMO_PASSWORD` (everyone else; usernames in `docs/demo-data.md`).

### 4. Vercel: the website
1. vercel.com, **Add New > Project**, import the same repository.
2. **Root Directory: `frontend`**. The framework is detected as Vite; leave build settings alone.
3. Environment variables (with the trailing slash):
   - `VITE_API_URL` = `https://admission-crm-api.onrender.com/api/`
   - `VITE_PUBLIC_API_URL` = the same value (only the Google Sheets import screen uses it)
4. Deploy and copy the address, e.g. `https://admission-crm.vercel.app`.

### 5. Render again: allow the website to call the API
Service > **Environment** > set `DJANGO_CORS_ALLOWED_ORIGINS` to the Vercel address (no trailing slash). Render redeploys by itself (the build repeats in a minute or two; it adds nothing twice). Several addresses can be listed, separated by commas.

### 6. Try it
Open the Vercel address, sign in as `admin` with `SEED_ADMIN_PASSWORD`, open a lead, upload a file, open it again. If sign-in says the server is unreachable, the API is asleep: wait a minute and retry. To wake it before a demo, open the `/api/public/cities/` address first.

### Add an Admin login or demo data to a database that already has users
The first-time seed only creates `admin` when the database has no users at all. If the database already has an `admin` whose password nobody knows, or you want demo data added now, change **Environment** on Render and deploy (the build does the work; nothing needs a shell):

| Add | Effect |
|---|---|
| `SEED_ADMIN_USERNAME` = `demoadmin` and `SEED_ADMIN_PASSWORD` = a password you choose | Adds an Admin login with that name, **only if no user has it**. An existing user is never changed, so repeating the deploy does nothing. It is saved before the demo step, so a failed demo step does not take it away |
| `SIMPLE_LOGINS_PASSWORD` = a password | Renames the demo logins to position names (`manager`, `sales`, `paperwork`, `finance`, `marketer`, `partner`, `student` ...) and gives them and `admin` this password. Acts once; remove the variable afterwards. A short shared password on a public site can be guessed, so keep real data out while it is in use |
| `SEED_DEMO_DATA` = `true` and `DEMO_PASSWORD` = a password you choose | Adds the demo people and about 96 leads (three pipelines: Admissions, Short Diploma and Weekend Batch), **only if the demo people are not there yet**, in one transaction (a failure adds nothing and stops the build with the reason). The demo people's usernames are in `docs/demo-data.md`. A database that already has the older demo data but not the Short Diploma pipeline gets just that pipeline added at the next deploy, and one that has Short Diploma but not the Weekend Batch pipeline gets the Weekend Batch part (its campaigns, leads, a shared pipeline, one old lead that does not match its campaign) added the same way; if a part fails, the older data is left as it was and the build carries on (the log says so). The same goes for the Stage library part (every stage linked to the library, three library stages no pipeline uses, one changed library stage; keyed on the library stage "Campus Visit"). That part also needs migrations 0051 to 0053, which the deploy runs first |

Afterwards the password variables can be removed; nothing reads them again once the users exist. To change a password later, use the app. Demo data is added on top of whatever the database holds, so on a database with real records use it only if that is what you want.

## If something goes wrong

| What you see | Likely cause |
|---|---|
| Build stops: "Cloudinary did not accept CLOUDINARY_URL" | The value is wrong or has spaces: copy it again whole |
| Build stops with "password authentication failed" or "could not translate host name" | `DATABASE_URL` is wrong: copy it again from Neon > Connect |
| A file uploads but opening it says "not found", and the Render log has `Cloudinary answered 401` | Cloudinary is refusing to hand out that file type. Some accounts block PDF/ZIP delivery by default: look under Cloudinary **Settings > Security** for a PDF/ZIP delivery option. I could not confirm this from Cloudinary's documentation, so check your account |
| Upload says the file is larger than 10 MB | Cloudinary's free limit; use a smaller file |
| Build sits on "Building wheel for numpy / pandas", or fails at `python-bidi` ("Rust", "read-only file system") | The service was made by hand (**New > Web Service**) instead of from the Blueprint, so it used Python 3.14 and the full `requirements.txt`. The repo has a `.python-version` (3.12) that fixes the Python version once pushed; also set **Build Command** to `pip install -r requirements-deploy.txt && python manage.py collectstatic --noinput && python manage.py migrate --noinput && python deploy_boot.py` and **Start Command** to `gunicorn core.wsgi:application --bind 0.0.0.0:$PORT --workers 1 --threads 4 --timeout 120`, add `PYTHON_VERSION` = `3.12.8`, then **Manual Deploy > Clear build cache & deploy**. (`.python-version` is read from the repo root only; `PYTHON_VERSION` needs a full number such as `3.12.8`.) |
| Build stops: "Choose a stronger password in Render > Environment" | `DEMO_PASSWORD` (or the extra admin's `SEED_ADMIN_PASSWORD`) is rejected by Django's password rules: at least 8 characters, not a common password, not only digits. Set a longer, less guessable one and deploy again. (Before this check existed, the build failed at the end with `create_student_login ... This password is too common` and the demo data was rolled back.) |
| Build stops: "Fix these settings in Render > Environment" | `deploy_boot.py` found `DJANGO_DEBUG` on, or no `DATABASE_URL`, so the site would have run on a SQLite file that Render erases at every restart. Fix the value it names and deploy again |

## Good to know
- **Starting over:** in Neon's SQL editor run `DROP SCHEMA public CASCADE; CREATE SCHEMA public;`, then redeploy on Render: the build recreates the tables and the demo data. Files already in Cloudinary stay (unused); delete the `admission-crm` folder in its Media Library if you want them gone.
- **Your own domain later:** add it in Vercel, then change `DJANGO_CORS_ALLOWED_ORIGINS` to it.
- **Moving to the real thing:** a paid Render service, a paid Neon plan (or the existing PostgreSQL server) and a storage with a business agreement behind it. See "Deploying this version" in the README.

## What has and has not been tested
- **Tested:** the whole backend suite (384 tests, 18 of them new in `tests_hosting.py`) passes. The build sequence (`collectstatic`, `migrate`, `deploy_boot`) ran with production settings (debug off) on a throw-away database: demo data loads, a second run adds nothing, generated passwords work and the well-known ones are refused, plain http is redirected to https, only the Vercel address may call the API from a browser. The **real Cloudinary package** was run against a local recording server standing in for Cloudinary: uploads are sent as private raw files, signed, with the file bytes; the same build sent all ~230 demo files through the storage and nothing to the local disk; wrong keys stop the build with a message.
- **Not tested** (needs your accounts): any of it on **Render, Vercel, Neon or Cloudinary themselves**. In particular, the demo data has never been seeded into a real PostgreSQL here (the seeder runs in one transaction and never triggers a database error on purpose, which is what PostgreSQL is strict about), and the exact answers of the live Cloudinary service (for example its PDF delivery setting) are unconfirmed.

## College photos

Photos are stored on Cloudinary as **public** images (documents and brochures stay private). The server needs `Pillow`, which `requirements-deploy.txt` now installs.
