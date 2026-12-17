# Security review (Phase 7, T7.6)

Scope: everything a person can reach without being staff (public website API, partner portal, student portal), the file
handling, and what a low-privilege staff member can learn about other people. Method: reading the code paths, a generated
test that calls **every API route** as an anonymous caller, a role with zero permissions, a partner and a student, and
tests for each finding below (`backend/leads/tests_dashboards_reports.py`). This is a code and behaviour review, **not** a penetration
test by an outside party. Hosting, TLS and server hardening are out of scope (see "Left for deployment").

## What was checked and how it stands

| Area | Result |
|---|---|
| Every route refuses anonymous callers (except the declared public ones) | Enforced by `PermissionSweepTests`; a new route without protection fails the build |
| Default deny: a signed-in staff account with no permissions | Gets 403 on every route except a short declared list of pick-lists. Enforced by the same sweep |
| Outside users (partner, student) | Reach only their own portal API. Every staff route answers 403. The two portals are closed to each other. Enforced by the sweep |
| Role x route table | 28 important routes x 7 roles are declared in `RoleMatrixTests` and checked against the real API |
| Public website | Drafts, archived items, commission amounts, split rules and staff data never appear (`PublicExposureTests`). Public routes are read-only except the inquiry form |
| Inquiry form | Throttled, honeypot field, 20 KB body limit, identical answer for new and known phone numbers (no way to learn who is already a lead) |
| Partner duplicate check | One generic message; never says who owns the lead |
| File uploads | Types decided by content, not by file name (PDF/JPG/PNG/audio); size limit; downloads go through signed, expiring links; `nosniff` and a sandboxing policy on non-inline files |
| Document and brochure downloads | Signed token for staff documents; students and the public can only fetch brochures they are entitled to; others get 404 |
| Student and partner logins | Standard password rules; one throttle on the login endpoint; deleting a lead or deactivating a user switches the login off |
| Money | Decimal arithmetic, append-only ledger, paid records cannot be edited or deleted |
| Secrets and settings | Production refuses to start without a secret key; debug off by default; HSTS, secure cookies and `nosniff` on outside development; CORS limited to listed origins |
| Dashboards and reports | Computed on the server inside the same visibility rule as every lead query (`rbac.lead_scope_q`). The sweep and `LostAndProofThroughEveryDoorTests` check Lost isolation through list, search, detail, export, reports, documents, calls, activities and reminders |

## Findings and what was done

| # | Finding | Severity | Status |
|---|---|---|---|
| 1 | **Split-rule form started at 0% for the partner rates.** An Admin who changed only the Sales percentage and saved silently set partner commissions to 0. The API also treated a missing percentage as 0 | High (money) | **Fixed.** The form starts from the live rule; the API keeps the current value of anything left out; the rules table now shows the partner rates. Tests in `tests_incentives.py` and browser spec 04 |
| 2 | **User ids could be enumerated.** A staff member without the right to view users got 404 for an id that does not exist and 403 for one that does | Low | **Fixed.** Permission is checked before the lookup |
| 3 | **My Earnings and the Admin allocation list ran about 6 database queries per waiting share.** A person with a few hundred waiting shares could make one page load run thousands of queries (self-inflicted slowness, easy to abuse) | Medium (availability) | **Fixed.** One batch function now answers for any number of shares in a fixed number of queries. Test: `test_my_earnings_does_not_run_a_query_per_waiting_share` |
| 4 | **The lead history endpoint never returned the proof files**, so the proof attached to a stage change could not be seen | Medium (audit) | **Fixed.** Proof now shows in the Audit tab for people who may open documents |
| 5 | **The proof-completeness report would have named colleagues to anyone with `reports.view`** (all Sales reps) | Low | **Avoided before release:** it needs `audit.view` (Admin and Manager) |
| 6 | **Known vulnerabilities in production front-end packages** (`npm audit`): axios, react-router, form-data, follow-redirects | High (per the advisories; the app uses them in the browser only) | **Fixed** (see "Dependencies" below) |
| 7 | Phone layouts: partner pages were wider than a phone screen when a Tier 1 referral existed | Low (usability) | **Fixed** |
| 8 | **The default lead list took about 12 s for Admin at 50,000 leads** (the database scanned every pending reminder for every lead to sort by "next follow-up"). A few people opening it at once could make the system unusable | Medium (availability) | **Fixed.** New index (migration 0043), now 0.4 s. A test checks the index exists and is used. Found by `backend/perf_check.py` |

## Dependencies
Before this review `npm audit --omit=dev` reported 5 vulnerabilities in what ships to browsers (4 high, 1 moderate): `axios`, `react-router` / `react-router-dom` (path-matching ReDoS, open-redirect and CSRF-origin advisories), `form-data` and `follow-redirects`. Including build tools there were 15 more (Vite's dev server, ESLint and PostCSS helpers). Both groups were fixed with `npm audit fix`, which stays inside the version ranges in `package.json` (only `package-lock.json` changed): axios 1.22.0, react-router-dom 7.18.8, vite 8.4.4. `npm audit` now reports **0 vulnerabilities**. Lint, the production build and the full browser suite were re-run on the new versions.

The Python packages were not scanned (no scanner is installed in this environment): run `pip-audit -r backend/requirements.txt` before release. Run `npm audit` again before each release, because advisories appear continuously.

## Left for deployment or a later decision
- **Login throttling is per network address, not per account.** An attacker with many addresses could still guess a weak password for one account. Student passwords are generated (12+ characters) unless staff type one; staff-typed passwords go through the password validators. Recommendation: lock an account for a few minutes after repeated failures.
- **Refresh tokens are valid for 7 days and are not rotated by default** (`JWT_ROTATE_REFRESH_TOKENS`). Turn rotation on in production if sessions should be shorter.
- **The "download everything" mode of the lead list (`no_pagination`) is unbounded.** It is used by Pipeline, Reports and the Lost screens. It works at today's volume; at tens of thousands of leads those screens should move to the server-side numbers the dashboards now use. See the scale figures in `docs/PROGRESS.md`.
- **No automated malware scan on uploads.** Files are validated by content and served as downloads with sandboxing headers, but not scanned.
- **Audit entries for dashboards and report views are not logged** (only data changes are). Add it if you need "who looked at what".
- Server settings (TLS certificates, firewall, database backups, log retention) belong to deployment.
