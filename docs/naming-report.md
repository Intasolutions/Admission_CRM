# Module naming report (17 Dec 2026)

Scope: every backend module, script, test file, frontend page and screen name, checked against what each one
really does and against the names the owner's guides and the browser tests use.
Rule used: **a name must say what the thing is, and one thing has one name everywhere.**

## 1. What was changed (done; 354 backend tests pass, lint and build pass)

| Before | After | Why |
|---|---|---|
| `backend/leads/tests_phase1.py` | `tests_pipelines_vault.py` | Named by when it was written, not by what it tests (pipelines, handoff, proof, Lost Vault, roles) |
| `tests_phase2.py` | `tests_sources_import.py` | lead sources, file import, Sales queue |
| `tests_phase3.py` | `tests_incentives.py` | split, allocation, Finance settlement |
| `tests_phase4.py` | `tests_catalog_website.py` | catalog, public API, inquiry form |
| `tests_phase5.py` | `tests_partner_portal.py` | B2B partner portal |
| `tests_phase6.py` | `tests_student_portal.py` | student portal, class start |
| `tests_phase7.py` | `tests_dashboards_reports.py` | dashboards, reports, permission sweep, query counts |
| `backend/test_reminders_data.py` | `backend/seed_reminder_scenarios.py` | **Not a test**: it adds four sample leads to a local database. Its name made test discovery treat it as one. Function `test_data()` is now `seed_reminder_scenarios()`; docstring added |
| classes `Phase1MigrationTests`, `Phase4MigrationTests`, `Phase6MigrationTests` | `PipelineMigrationTests`, `CatalogMigrationTests`, `StudentPortalMigrationTests` | A class named "Phase 4" inside a catalog file |
| `MigrationTestCase` in `backend/leads/testing.py` (no rename: a fix the renaming exposed) | now `serialized_rollback = True` | The sorted file order changed, and one migration test (`PipelineMigrationTests`) only passed when it ran *before* the other migration tests: each of those wipes the database when it ends, which removed the roles the migrations seeded. It was order-luck, not a rename problem. Now every migration test starts from the seeded data. Checked in both orders (`--reverse`) |
| browser tab title on `/finance`, `/my-earnings`, `/lost-vault`, `/settings/incentives`, `/settings/lost-reasons` | "Finance", "My Earnings", "Lost Vault", "Incentives", "Lost Reasons" (in `ROUTE_TITLES`, `App.jsx`) | **Real bug**: these five valid screens had no title entry, so the tab said "Page not found" |

The new test names deliberately match the browser specs (`03-sources-import` is tested by `tests_sources_import.py`, and so on), so one
feature slug now finds both its API tests and its screen tests. The phase number is still written in the first line of each file's docstring
and in the table in `docs/PROGRESS.md`. Imports between test modules and every mention in the docs were updated (`git mv`, history kept).

Left alone on purpose: database tables and migrations, API URLs, permission codes, route paths, and every label users see.

## 2. Screen names that disagreed (APPLIED 17 Dec 2026)

The same screen was called different things in different places. Rule applied: **the sidebar label is the official name**, and the page heading, tab title,
Settings card and guides all use it. The table shows the state BEFORE the change (the "Proposal" column is what is now on screen).

| File | Sidebar (official) | Page heading today | Other places that differ | Proposal |
|---|---|---|---|---|
| `Leads.jsx` | All Leads | Leads Pipeline | tab: "Leads" | "All Leads" (the heading says *Pipeline*, which is another screen) |
| `Pipeline.jsx` | Pipeline | CRM Pipeline | | "Pipeline" |
| `MarketerDashboard.jsx` | Marketing Analytics | Marketer Insights | operating guide: "Marketing Analytics"; permissions guide: "marketing dashboard" | "Marketing Analytics". File name is fine (it is also the home page of marketing-only users) |
| `LostTaskReport.jsx` | Lost & Next Intake | Archive & Operational Reports | route `/archive`; also lists completed tasks | "Lost & Next Intake". It sits beside **Lost Vault** and **Lost Reasons**: three "Lost" entries, worth a look |
| `Reports.jsx` | Reports | Analytics & Reports | next to **Insights** (a second report screen) | "Reports" |
| `Campaigns.jsx` | Campaigns | Marketing Campaigns | | "Campaigns" |
| `InternalTasks.jsx` | Tasks | Team Tasks | tab: "Team Tasks" | "Tasks" |
| `UserManagement.jsx` | Users | Users | tab: "User Management" | "Users" |
| `LeadStageSettings.jsx` | Pipeline Stages | Pipeline Stages | Settings card: "Lead Stages"; permissions guide and PROGRESS: "Lead stages"; operating guide: "Pipeline Stages" | "Pipeline Stages" (4 places already use it) |
| `WorkflowSettings.jsx` | Workflows | Sales Automation | Settings card: "Automation" | "Workflows": one screen, three names today |
| `Integrations.jsx` | Integrations | Apps & Integrations | | "Integrations" |
| `LostReasonSettings.jsx` | (Settings only) | Lost reasons | card: "Lost Reasons" | capital R |

## 3. Structure problems found

1. **Two import screens**: DONE (17 Dec 2026). *Import Leads* was retired; **Bulk Upload** (`/leads/upload`) now also takes a campaign, custom-field columns and an Admin-only
   "update the leads already in the CRM" option. `/leads/import` redirects to it; the `leads/bulk_import/` API stays (tests use it). The old screen's *Lead Source* and
   *Activity Note 1 to 3* columns were not carried over.
2. *(not changed)* **`CourseViewSet` lives in `views_incentives.py`** (with its `archive` action) while Colleges, Intakes and Brochures are in `views_catalog.py`. A course is catalog data; moving
   it is a small, safe code move, but it is a move and not a rename, so it waits for your go-ahead.
3. *(not changed)* **`views.py` is 1,717 lines** and holds 19 classes for unrelated areas (leads, stages, reminders, users, campaigns, documents, calls, internal tasks, workflows, integrations, audit log, sheet import, login throttle). The name no longer says what is inside; split by area (like `views_rbac.py`, `views_vault.py`) when convenient.
4. *(not changed)* **`models_integrations.py`** holds one small model (`IntegrationSetting`), imported in the middle of `models.py` (line 440) and also by `admin.py`, `serializers.py`, `views.py`. Works; the name suggests a family of modules. Either move the model into `models.py` or keep it and put the import at the top.
5. *(not changed)* **Settings screens have mixed file names**: four end in `Settings` (`LeadStageSettings`, `LostReasonSettings`, `CustomFieldSettings`, `WorkflowSettings`), five do not (`Catalog`, `Incentives`, `Integrations`, `UserManagement`, `RolesPermissions`). Style only.
6. *(not changed)* **Script names**: `seed_data.py`, `e2e_seed.py` (word order differs), `seed_reminder_scenarios.py`. If you want one pattern, `seed_e2e.py` would match (needs `frontend/e2e/start-backend.mjs`, `perf_check.py` and the docs updated).
7. Migration names (`0003_remove_userprofile_permission_notes_and_more`, ...) are auto-generated. They must not be renamed once applied; ignore.

## 4. Checked and fine

- No leftover "Founder" naming in code, screens or permissions (only in the docs that state Founder = Admin).
- `views_*`, `utils_*`, `tests_*` prefixes are consistent; each backend module's name matches its contents (apart from item 2 above).
- Frontend folders (`pages/portal`, `pages/public`, `features/rbac`, `components/ui`, `api`) match their contents; `Site*` prefix on public pages is clear.

## 5. How this was checked

Full backend suite after the renames: 354 tests, all pass (same count as before). The four migration test classes also pass in reverse order. Frontend lint and production build pass.
Not done: the browser specs were not re-run (no spec file, route, label or seed script changed), and the new tab titles were checked by reading the code and the build, not in a browser.
