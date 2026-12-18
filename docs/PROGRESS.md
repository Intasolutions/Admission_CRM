# Project progress tracker (READ THIS FIRST in a new chat)

Keep this file current: update it whenever a task or phase is completed, and commit it with the work.

## What we are building
Aligning the Admission CRM with the BRD ("Admission Consultancy Software & Dynamic Website").
- Full developer plan: `docs/roadmap.md` (phases, requirements R*, tasks T*, test cases TC*, decisions D1-D14)
- Plain-language plan for the owner: `docs/plan-in-plain-words.md`
- Roles/permissions guide: `docs/permissions.md`

## Decisions already made by the owner
- **Founder and Admin are one role: Admin.** All Founder duties belong to Admin.
- **Admin decides** who earns the Sales/Paperwork commission share when several people touched a lead (D14).
- Hosting/deployment of the live CRM is out of scope. **Exception (17 Dec 2026, owner: "this is just for testing"):** a free test deployment was prepared (merged to `main` 17 Dec 2026): API on Render, **database on Neon** (`DATABASE_URL`), **uploaded files on Cloudinary** as private files (`CLOUDINARY_URL`, `backend/leads/storage.py`), website on Vercel. Files: `render.yaml`, `backend/requirements-deploy.txt`, `backend/deploy_boot.py`, `backend/core/deploy_config.py`, `backend/leads/tests_hosting.py` (33 tests), `frontend/vercel.json`, root `.python-version` (3.12, so Render does not default to Python 3.14, which has no wheels for the packages and made a hand-made service hang/fail); on Render `deploy_boot.py` also stops the build when `DJANGO_DEBUG` is on or no `DATABASE_URL` is set; `SEED_ADMIN_USERNAME` (+ `SEED_ADMIN_PASSWORD`) adds an extra Admin login to a database that already has users (`deploy_boot.ensure_admin`, never changes an existing user); the app now shows the name **Demo** and a placeholder DEMO logo instead of the institution's (names in `frontend/src/constants/brand.js`, images in `frontend/public/`; the old crest is only in git history); `.gitignore` rewritten (all `.env*` ignored except `*.example`; checked: no real env file was ever committed); steps, limits and what was/was not tested in `docs/deploy-free-testing.md`. Both cloud settings are ignored when `DJANGO_DEBUG=True` and in tests, so local work never touches them. 399 backend tests pass. Checked locally with production settings and the real Cloudinary package against a local recording server; **never run on Render, Vercel, Neon or Cloudinary themselves** (needs the owner's accounts), and never seeded into a real PostgreSQL. Still a test setup (free-plan limits and terms).
- Work in phases; the owner reviews and approves each phase. Never break existing tests.
- Other defaults (D1-D13) are in `docs/roadmap.md` section 6. Owner started Phase 1 without changing them.

## How to run tests
`cd backend && DJANGO_DEBUG=True .venv/Scripts/python.exe manage.py test leads`
Scale check at 50,000 leads (slow, uses a throw-away database): `cd backend && DJANGO_DB_PATH=<new file>.sqlite3 DJANGO_DEBUG=True .venv/Scripts/python.exe perf_check.py --leads 50000`
(`npm test` from the repo root also builds the frontend.) Every phase must keep ALL old tests green.

## Browser (end-to-end) tests: NEW, run them after every phase
`cd frontend && npm run e2e` (real Chrome + real Django on a throw-away database; first run needs `npm install`).
Specs live in `frontend/e2e/NN-*.spec.js`, one per phase; helpers in `e2e/helpers.js`; seeded logins in `backend/e2e_seed.py`
(password `E2e-pass-123`: e2e_admin, e2e_manager, e2e_sales1/2, e2e_pw, e2e_fin, e2e_mkt, later e2e_partner, e2e_student).
Owner asked (Dec 2026): after each phase run the full backend + browser flows, and keep doing it for all finished phases.
The full browser run takes about 10 to 17 minutes (it runs one test at a time). If the computer sleeps during a run, Playwright reports a test that took hours and skips the rest of its file: just run that spec again (`npx playwright test 07-student`).
`npm run e2e` can run while your own dev server (`npm run dev`) is running: the test server uses `--bypass-lock` (Vite normally refuses a second dev server for one project), its own ports (5183, 8010), its own database and, via `VITE_CACHE_DIR`, its own dependency cache under `frontend/e2e/.tmp/vite-cache`, so it never rebuilds the one your dev server uses (applied 17 Dec 2026; before that it stopped with "Found another Vite dev process").
The first visit to a screen in a cold test run can be slow (Vite compiles it on demand): one Reports check had stalled twice on "Loading…" for 10 s while the shared cache was being rebuilt; it now waits up to 30 s for that heading.
Bugs the browser tests found and fixed: no Sales-queue Claim button (added), duplicate form id, fresh databases left the Sales
role able to see Paperwork leads (seed now limits it), Sales rep who handed off was counted as a Paperwork contributor,
My Earnings never counted shares waiting for Admin.

## Test file names (renamed 17 Dec 2026; full report in `docs/naming-report.md`)
Backend test files are named by feature, and match the browser spec of the same feature. Name new ones the same way (Phase 8: e.g. `tests_whatsapp_ai.py` + `09-whatsapp-ai.spec.js`), never by phase number.

| Phase | Backend (`backend/leads/`) | Browser (`frontend/e2e/`) |
|---|---|---|
| 0 | `tests.py`, `tests_regression.py`, `tests_rbac.py`, `tests_migrations.py` | `01-access`, `02-leads-pipeline` |
| 1 | `tests_pipelines_vault.py` | `01-access`, `02-leads-pipeline` |
| 2 | `tests_sources_import.py` | `03-sources-import` |
| 3 | `tests_incentives.py` | `04-incentives` |
| 4 | `tests_catalog_website.py` | `05-catalog-website` |
| 5 | `tests_partner_portal.py` | `06-partner-portal` |
| 6 | `tests_student_portal.py` | `07-student-portal` |
| 7 | `tests_dashboards_reports.py` | `08-dashboards-reports` |

Repetition audit (17 Dec 2026, `docs/repetition-audit.md`): removed 300 dead lines (`IntegrationModal.jsx`) and the copied helpers (`asList` x10 -> `api/lists.js`, `EXIT_KINDS`/`CLOSED_KINDS` x6 -> `constants/stageKinds.js`, `FOCUSABLE` x2 -> `components/ui/focusable.js`).
Then, on the owner's "do the recommended for all of them": (A) **Import Leads retired**, Bulk Upload now takes a campaign, custom-field columns and an Admin-only "update leads already in the CRM" option (`strategy=overwrite`, matched by phone or e-mail; `/leads/import` redirects); (B) the Dashboard no longer repeats the role overview (Total Leads, Win Rate, Due Follow-ups and the funnel cards removed; Pipeline Value moved into Pipeline Forecast); (C) funnel and sources live on Reports, the Dashboard keeps a small Source Distribution with a link; (D) **Insights merged into Reports** (`/reports`, tabs: Team & campaigns, Funnel, Lead sources, Lost reasons, Payouts, Proof completeness; `?tab=`; `/reports/insights` redirects). The sidebar label is now the official screen name everywhere (`docs/naming-report.md` section 2).
Not carried over from the old import screen: the *Lead Source* and *Activity Note 1 to 3* columns. The `leads/bulk_import/` API is kept for its tests.
Also found while renaming: migration tests only passed in one file order (a test wiped the seeded roles); `MigrationTestCase` now restores them (`serialized_rollback`).

## One local database and demo data (17 Dec 2026)
There is exactly **one** local database: `backend/db.sqlite3` (what `npm run dev` uses). The old throw-away `backend/demo.sqlite3` and the outdated 10-stage `db.sqlite3` were deleted at the owner's request (copies were kept only in a temporary scratch folder).
`npm run db:reset` wipes it and rebuilds it with demo data (~30 s); `npm run db:reset -- --empty` keeps only the admin login and stages. Code: `backend/seed_demo_data.py` (drives the real API as the right person, so every rule runs), `backend/reset_local_db.py`. Logins, named leads and a screen-by-screen guide: **`docs/demo-data.md`** (password `Demo@12345`; admin keeps `admin` / `admin123`). Test: `tests_demo_data.py` (seeds a test database, opens the main screens for every role, proves a second run changes nothing). If a business rule changes and the seeder breaks, that test fails first.
The browser tests still use their own throw-away database (`frontend/e2e/.tmp`), rebuilt on every run; it is not a second copy of your data.

## Phase status
| Phase | Status | Branch | Notes |
|---|---|---|---|
| 0 Safety net | DONE (committed db25ee1) | feat/phase-0-safety-net | 114 baseline tests; now 128 (2 expected failures = known gap, fixed in Phase 1) |
| 1 Pipelines, roles, Lost vault, evidence | DONE (needs owner review) | feat/phase-1-pipelines | 154 backend tests pass; lint + build pass. Small UI leftovers listed below |
| 2 Lead sources and ingestion | DONE (needs owner review) | feat/phase-2-sources | 175 backend tests pass; lint + build pass |
| 3 Incentives and Finance | DONE (needs owner review) | feat/phase-3-incentives | 211 backend tests pass; lint + build pass |
| 4 Catalog and public website | DONE (needs owner review) | test/e2e-suite | 244 backend tests, 17 browser tests (05-catalog-website), lint + build pass |
| 5 B2B partner portal | DONE (needs owner review) | test/e2e-suite | 264 backend tests, 15 browser tests (06-partner-portal), lint + build pass |
| 6 Student portal | DONE (needs owner review) | test/e2e-suite | 296 backend tests (tests_student_portal.py, 32), 20 browser tests (07-student-portal), lint + build pass |
| 7 Dashboards, reports and hardening | DONE (needs owner review) | test/e2e-suite | 354 backend tests (tests_dashboards_reports.py, 57), 118 browser tests in 8 specs (08-dashboards-reports has 20), lint + build pass, `npm audit` 0 vulnerabilities |
| 8 WhatsApp and AI | **8A foundation: owner chose "build the safe foundation now" (18 Dec 2026), see the Phase 8 foundation checklist below.** The rest (8B telephony and AI, 8C Flows and AI features) is not started and needs outside accounts | feat/whatsapp-foundation | Plan: `docs/plan-whatsapp-foundation.md` |
| 9 Multiple pipelines (each with its own stages; a lead stays in its pipeline; campaigns point to a default pipeline) | **APPROVED 18 Dec 2026 (owner: "yes complete everything"); BUILT (P1 to P5), waiting for the owner to test** (see the Phase 9 checklist below) | | Plan (now including **fields per pipeline**: each pipeline has its own lead fields; also fixes dropdown choices never being saved and required/unique never being enforced), phases P1 to P5, 24 test scenarios and the 10 decisions to approve: `docs/plan-multiple-pipelines.md` |
| 10 Campaign, pipeline, stages (a campaign is connected to a pipeline, the pipeline has the stages; leads stay linked; pipelines made from some of the old stages; changing a campaign's pipeline moves its leads) | **APPROVED 18 Dec 2026 (owner: "yes build C1, C2 and C3 now"); BUILT (C1 to C3), waiting for the owner to test** (see the Phase 10 checklist below) | | Plan, the owner's four answers and what was decided while building: `docs/plan-campaign-stages.md`. 561 backend tests, 144 browser tests in 11 specs (10 new in `11-campaign-pipelines`), lint + build pass |
| 11 Stage library (a searchable library of stages; a pipeline's stages are linked copies of library stages; add from the library; update pipelines together after a preview) | **APPROVED 18 Dec 2026 (owner: "yes build the stage library L1, L2 and L3"); BUILT (L1 to L3), waiting for the owner to test** (see the Phase 11 checklist below) | | Plan and what was decided while building (section 8): `docs/plan-stage-library.md`. 605 backend tests, 150 browser tests in 12 specs (6 new in `12-stage-library`), lint + build pass |

## Phase 9 checklist (multiple pipelines + fields per pipeline; plan in `docs/plan-multiple-pipelines.md`)
One branch per phase, stacked: `feat/pipelines-p1-foundation` > `-p2-rules` > `-p3-fields` > `-p4-screens` > `-p5-access`.
Naming (on purpose, to avoid a risky rename): the OLD `LeadStage.pipeline` field is still the TEAM lane (sales / paperwork / none; screens say "Team"). The NEW real pipeline is the `Pipeline` model: `LeadStage.pipeline_ref`, `Lead.pipeline`, `Campaign.default_pipeline`; in the API it is always `pipeline_id` / `pipeline_name`.
- [x] P1 Foundation: `Pipeline` model, migrations 0044 to 0046 (one default pipeline "Admissions" takes every stage and lead), safety shim (old-style code creating a stage or lead keeps working; a lead's stage must be in its pipeline), tests in `tests_pipelines.py`. All 399 old tests unchanged and green.
- [x] P2 Rules (backend): the stage-move rule now means "the next stage of THIS pipeline" (gaps in the numbers no longer block a move); a lead's stage and pipeline always agree (plain edit, bulk update, Lost Vault restore, workflow, class-started all keep it); pipelines API (`/api/pipelines/`: list for everyone signed in, create / rename / archive / delete / default for `settings.stages`, `copy`, `health`); stages API filters by `?pipeline_id=`; campaigns carry a `default_pipeline_id`; new-lead rule: form choice > campaign default > CRM default, and the stage defaults to that pipeline's first stage; bulk import, JSON import, Google Sheets import, website inquiry and partner referral all start leads in the right pipeline; Admin-only "Change pipeline" (`POST /api/leads/{id}/change_pipeline/`, new permission `leads.change_pipeline`, migration 0047, refused once converted / commission calculated / student login, reason saved in the history); `?pipeline_id=` filter on the lead list, CSV export (new Pipeline column), board numbers, dashboard overview, funnel (one pipeline at a time), sources and lost-reasons reports. 45 new tests; whole suite 451 green.
- [x] P3 Fields per pipeline (backend): one library of fields (`/api/custom-fields/`: dropdown choices now really saved, help text, All pipelines / specific pipelines, archive; a field with values cannot be deleted); fields attached to pipelines (`/api/pipeline-fields/`, create-and-attach in one call, reorder) with required per pipeline or **required from a stage**, sections, and a flag for the website form; the form list of a pipeline (`GET /api/pipelines/{id}/fields/`); the server now enforces types (number, currency, date, e-mail, phone, checkbox), dropdown choices, unique and required; old leads are not blocked for unrelated edits and carry a `missing_required` list; copying a pipeline copies its fields; bulk upload offers the chosen pipeline's columns, flags other pipelines' columns and missing required columns, and checks "unique" inside the file; Google Sheets import attaches the fields it creates to the lead's pipeline; CSV export adds the pipeline's fields; moving a lead keeps every value. Migrations 0048 (columns + `PipelineField`) and 0049 (clears the old required / unique ticks, which were never enforced). 31 new tests (`tests_pipeline_fields.py`); whole suite 483 green.
- [x] P4 Screens (frontend): **Settings > Pipelines** (list with stage / lead counts and warnings; New, Rename, Copy, Make default, Archive / Restore, Delete; one page per pipeline with a plain-words health panel and **Stages** and **Fields** tabs; the stage rows say "Team" for the old Sales / Paperwork lane); **Custom Fields** is now the shared field library (choices, help text, All pipelines or only some, archive, "used by N leads"); the lead form shows the pipeline picker, that pipeline's stages and fields and the server's per-field errors; lead page shows the pipeline, the right next stage, a "Missing required details" notice and an Admin-only **Change pipeline** (reason required); All Leads, the board (a tab per pipeline), Campaigns (default pipeline), Bulk Upload (pipeline picker, ignored / missing columns), Reports, Dashboard and Lost Vault restore are pipeline-aware. New browser spec `frontend/e2e/09-pipelines.spec.js` (6 tests).
- [x] P5 Access and the website (backend + screens): a role or a person can be limited to some pipelines (`pipeline_ids`; empty = all; a person's own list wins over the role's; Admin always all; only people with `roles.manage` change it, never their own); a restricted person sees only those pipelines' leads, stages, board and reports and cannot create a lead in another pipeline (a campaign default they cannot use falls back to their first allowed pipeline); a course picks the pipeline its website enquiries start in; the website form asks that pipeline's "Ask on the website" questions (checked with the same type / choice / unique / required rules, answers saved on the new lead); the Admin "Change pipeline" move no longer shows up as a stage change without proof in the proof report; migration 0050; demo data gets a second pipeline "Short Diploma" (7 stages, 4 fields, 2 courses, a campaign, 13 leads, restricted login `tara.sales`) and the live demo database gets it added at the next deploy. 27 new backend tests (`tests_pipeline_access.py`, `tests_demo_data.py`, `tests_pipelines.py`), browser spec `frontend/e2e/10-pipeline-access.spec.js` (3 tests). Whole backend suite 510 green; root `npm test` passes.

## Phase 10 checklist (campaign > pipeline > stages; plan in `docs/plan-campaign-stages.md`)
One branch per phase, stacked: `feat/campaign-stages-c1` > `-c2` > `-c3`. The owner's answers: several campaigns may share a pipeline; a lead with a campaign is locked to its campaign's pipeline; changing a campaign's pipeline moves its leads along; leads with no campaign use the standard pipeline. Screens keep the word "Pipeline". The API keeps the name `default_pipeline_id` for the campaign's pipeline (no database rename).
- [x] C1 Rules (backend): migration 0051 (a campaign always has a pipeline); a lead with a campaign is created in, and kept in, its campaign's pipeline (another pipeline or stage is refused; a new campaign must use the lead's pipeline); Admin **Move to another campaign** (`POST /api/leads/{id}/move_campaign/`; Change pipeline is now for leads without a campaign); a pipeline can be copied from chosen stages (`stages` on the copy call: order, names, exit stages always added, fields copied, a field required from a left-out stage becomes optional); a landing stage with the same name and type is kept when a lead moves; a pipeline used by a campaign cannot be archived or deleted and lists its campaigns; Admin **change a campaign's pipeline** with a preview (`dry_run`) and then all its leads move in one all-or-nothing step in chunks, converted leads stay, a history line per lead; campaigns report their stage count, how many campaigns share their pipeline and how many leads are in another pipeline; the pipeline health check lists older mismatched leads; bulk upload refuses a pipeline that is not the campaign's. 37 new tests; suite 547 green. Later in C3: a campaign with leads cannot be deleted (mark it Completed); `leads/pipeline_stats/` takes `?campaign=`.
- [x] C2 Screens (frontend): campaign form (existing pipeline, or a new one made by ticking / reordering / renaming old stages; a pipeline made but not used is removed again if the campaign fails to save), campaign card (stages, who shares the pipeline, leads in another pipeline, **Make its own copy**), change-pipeline preview dialog (reason, converted leads stay), lead form without the pipeline box when a campaign is chosen, lead page **Move to another campaign**, **Move to its campaign's pipeline** and the mismatch notice, bulk upload follows the campaign, Dashboard / Reports / Team overview filter by campaign. New browser spec `e2e/11-campaign-pipelines.spec.js` (10 tests). Dashboard fix found by the old specs: Finance has no campaign access, so campaigns are only fetched for people who may read them.
- [x] C3 Finish: reports and dashboard by campaign (`?campaign=` on overview, sources, lost reasons, the funnel and the forecast numbers); the proof report no longer counts an Admin pipeline move as a stage change without proof; demo data (pipeline **Weekend Batch** made from old stages, campaigns Weekend Batch Open Day, Skill Up: Evening Classes (shares Short Diploma) and Autumn Trial Intake (moved with Change pipeline), one older mismatched lead "Harini Subramanian", a live top-up; totals 96 leads, 9 campaigns, 3 pipelines); operating guide, permissions, demo-data and deploy docs. Final checks: backend 561 OK, `makemigrations --check` clean, root `npm test` passes, browser 144 of 144 (one long test in spec 08 timed out once in the full run and passed alone, so it now has `test.slow()`).
- [ ] Owner testing of Phase 10 (screens not yet clicked through by a person: the mismatch notice and its one-click fix, Make its own copy on a campaign with leads, the failed-save clean-up, a person limited to some pipelines on the campaign form).

## Phase 11 checklist (stage library; plan in `docs/plan-stage-library.md`, built)
One branch per step, stacked: `feat/stage-library-l1` > `-l2` > `-l3`. The owner's answers: linked copies (each pipeline keeps its own stage, linked to a library stage); single stages only (no ready-made sets); a change to a library stage reaches pipelines only when Admin presses Update pipelines, after a preview. Never pushed by an update: type, team, order, forecast %.
- [x] L1 Library (backend): `LibraryStage` + `LeadStage.library_stage` (migration 0052, additive) and migration 0053 that fills the library from today's stages (same name, type and team = one entry; reversible); `/api/stage-library/` (search `?q=`, `kind`, `team`, `unused`, `include_archived`, `pipeline_id` marks what a pipeline has; add, edit, archive, delete only when unused); `pipelines/{id}/add_stage/` (a library stage, or a new stage that is also kept in the library by default); `stage-library/{id}/update_pipelines/` (preview with `dry_run`, then update the ticked copies: colour, words, student step, name when ticked; never type, team, order or forecast %; all or nothing); `stages/{id}/unlink_library/`; `POST pipelines/` with `start_with_exit_stages`; copy / make-from-ticked-stages keep the links and accept `{"library_id"}`; default seed links its stages. 40 new tests; suite 601 green; `docs/permissions.md`.
- [x] L2 Screens (frontend): **Settings > Stage library** (search, filters for type and team, "not used in any pipeline", archived; add, edit, archive, delete when unused; "used in N pipelines" with where and how many leads; "N copies look different" and **Update pipelines** with a preview you tick); a pipeline's **Add Stage** panel searches the library (add, "already here") or makes a brand-new stage that is also kept in the library by default; a stage says where it came from and can **Stop following the library**; **New pipeline** starts with Lost, Next Intake and Domestic (a tick); the campaign form's "make a new pipeline" can add stages from the library. New browser spec `e2e/12-stage-library.spec.js` (6 tests). Spec 09 now looks at the open stages it added, because a new pipeline starts with its three exit stages.
- [x] L3 Finish (each piece was ticked here as soon as it was written):
  - [x] Demo data (`backend/seed_demo_data.py`, `phase11_demo()`): every demo stage is linked to the library; three library stages no pipeline uses (Campus Visit, Parent Meeting, Scholarship Review); the library stage "Counseling Done" is changed after it was copied (new colour and partner words), so its copies in Admissions and Weekend Batch look different and the Update pipelines preview has something to show; `add_phase11_to_existing_data()` adds the same to an older database (keyed on "Campus Visit", in a savepoint, a second run adds nothing)
  - [x] Demo-data tests (`tests_demo_data.py`, now 24 tests, all pass): every demo stage is linked; the three unused library stages and the search / "already in this pipeline" mark; the changed library stage shows 2 copies that look different and a preview of 2 stages; the top-up on a database with no library (a failed part leaves everything as it was, the real run adds only the library part, a second run adds nothing); `stage-library/` added to the Admin screen checks. `add_to_existing_data` also links any stage an earlier top-up part made
  - [x] Docs written: `docs/demo-data.md` (new section "The Stage library" with things to try), `docs/deploy-free-testing.md` and the `deploy_boot.py` note (the library part is added to an older demo database), `docs/operating-guide.md` (Admin setup point 10: the Stage library, Add Stage, Update pipelines, Stop following), `docs/plan-stage-library.md` (status BUILT and section 8 "What was decided while building": where an added stage lands, the list is capped at 500 and not paged, what counts as the same library stage, new pipelines start with the exit stages and spec 09 was adjusted, what an update can change)
  - [x] Final checks (18 Dec 2026): full backend suite 605 OK (601 + 4 new demo-data tests), `makemigrations --check` clean, root `npm test` passes ("[crm] All checks passed."), lint and build pass. Browser run: specs 01 to 07 and 09 to 12 all passed in the full run (130 tests); in that run (29 minutes, the computer was slow) the test "claiming a queue lead moves the numbers" in spec 08 hit its 60 second limit and the rest of spec 08 did not run, so spec 08 was run again on its own: 24 of 24 passed. That is 150 browser tests in 12 specs, all green
  - [x] Phase 11 marked BUILT here and in `docs/roadmap.md`, committed
- [ ] Owner testing of Phase 11 (screens not yet clicked through by a person: how the Stage library page, the Add Stage search and the Update pipelines preview look and feel; the browser tests only prove they work).

## Phase 8 foundation (WhatsApp messages without any outside account; plan `docs/plan-whatsapp-foundation.md`; branch `feat/whatsapp-foundation`)
Owner chose "build the safe foundation now" on 18 Dec 2026. Everything is OFF until Admin switches it on and connects a real Meta account (which needs the owner's account, cost approval and Meta-approved templates). The rest of Phase 8 (8B telephony and AI, 8C Flows and AI features) is still not started.
- [ ] W1 Backend: `MessagingSettings` and `MessageLog` models, `Lead.whatsapp_opt_in`, the sender (Practice mode and Meta), the welcome message after a website inquiry and the stage-update message, the API (`/api/messaging/settings/`, `/log/`, `/test/`), tests, `docs/permissions.md`
- [ ] W2 Screens: Settings > WhatsApp messages (switches, wording, test, log), the opt-in box on the website form and on the lead, the Integrations card, browser spec
- [ ] W3 Finish: operating guide, roadmap and progress, all checks, merged

## Small leftovers (the "do when convenient" items from Phases 1 to 3; branch `feat/leftovers-doc-category-source`, started 18 Dec 2026)
The proof files in the lead history timeline were already done (the Audit tab shows "Proof:" links). Still open until ticked:
- [x] Document type picker on the lead page upload (`frontend/src/constants/documentTypes.js`, `pages/LeadDetails.jsx`; browser tests in `02-leads-pipeline.spec.js`: Admin saves a fee receipt, a 10th certificate and a recording with the right types; a Sales rep is not offered the certificate types) (Proof, Offer letter, Fee receipt, 10th / 12th certificate for people who may see certificates, Other; the recording button sends "Call recording"; the document list shows each file's type). Until now the screen sent no type, so a fee receipt (needed before confirming a seat) could only be uploaded through the API
- [x] Source filter and Source column in the All Leads list (`apply_filters` in `views.py`, `constants/leadSources.js`, `pages/Leads.jsx`; the CSV export follows the filter; backend test `tests_sources_import.py` (28 tests), browser test in `03-sources-import.spec.js`) (`?source=` on the leads list; a "Source" filter in the filter bar; a Source column; kept in the page address like the other filters)
- [ ] Tests for both (backend + browser), checks run, merged to `main`

## Phase 1 checklist (update as you go)
- [x] 1a Models + migration 0032 (stage pipeline/kinds, role pipeline_access/is_external, LostReason, LeadHandoff, document category, audit evidence links)
- [x] 1b Data migration 0033: new roles (Paperwork, Finance, B2B Partner, Student), new permission codes, seed Lost reasons
- [x] 1c Visibility in ONE place (`rbac.lead_scope_q`/`can_work_on_lead`): pipeline access + Lost/closed rule for child records (removes the 2 expectedFailure markers in tests_regression.py)
- [x] 1d Evidence gate: BRD file types only, linked to the audit row (stage change and follow-up date)
- [x] 1e Lost: fixed reason list + proof required; Lost Vault API + Restore (Admin only)
- [x] 1f Handoff (Sales to Paperwork) and closed-stage lock
- [x] 1g Document categories + certificate access; external roles rejected by staff APIs (backend done)
- [x] 1h Frontend: role pipeline access, stage pipeline setting, Lost reason dropdown, Lost Vault page, document category
- [x] 1i Tests for TC1.1-TC1.23, docs/permissions.md updated, roadmap + this file marked DONE, commit

### Phase 1 result
Backend + tests (`tests_pipelines_vault.py`, 25 tests) + main screens DONE. Behaviour changes made on purpose:
- Marking Lost now needs a reason from the list (`lost_reason_ref`); 3 old tests were updated to send one.
- Proof gate accepts only mp3/wav/m4a/ogg/jpg/png/pdf and certificates never count (was: any upload).
- Child records (documents, calls, activities, follow-ups) now obey the Lost/pipeline rules (was a leak).
- 4 new roles seeded; the role-list test now expects them.
Small UI leftovers (not blocking, do when convenient): document-category picker on the upload form; show the approving files in the lead history timeline (API already returns `evidence`); import-time stage mapping for existing databases is manual (Admin edits each stage's Team and Type in Settings → Lead Stages).
Where the code is: visibility = `rbac.lead_scope_q` / `lead_is_visible`; evidence = `views.stage_evidence` / `attach_evidence`; Lost vault + reasons = `views_vault.py`; handoff + closed lock in `LeadViewSet.perform_update` / `assert_lead_open`; external guard in `permissions.HasPerm` (`allow_external`).

## Notes for whoever continues
- Existing stages keep `pipeline='none'` and their kinds, so existing databases behave exactly as before. Fresh databases get BRD stages from `seed_data.py`. Admin adopts pipelines by editing stages.
- Existing roles get `pipeline_access='all'` (no change).

## Phase 2 checklist (update as you go)
- [x] 2a Lead.source / source_user / ImportBatch / preferred_course_text + backfill migration; auto-tag source on create (marketer, admin single, bulk, sheet intake)
- [x] 2b New "created" lead scope (leads they added + their campaigns) for Marketer; Marketer can add leads
- [x] 2c Bulk import API: .csv and .xlsx, preview (nothing saved) then commit, column mapping, duplicate flags, round-robin assignment
- [x] 2d Shared Sales queue (unassigned leads in Sales stages visible to Sales) + claim action
- [x] 2e Frontend: import wizard (map, preview, assign), source column/filter, admin single-lead assignee
- [x] 2f Tests TC2.x, docs, mark DONE

Phase 2 backend DONE (tests in `tests_sources_import.py`, 21 tests). New: `Lead.source/source_user/import_batch/preferred_course_text`, `ImportBatch`, role scope `created` (Marketer), shared Sales queue + `POST /api/leads/{id}/claim/`, `POST /api/leads/import_file/` (mode preview|commit, mapping, assign), `GET /api/leads/import_template/`, `utils_import.py`.
Behaviour changes on purpose: Marketer role can add leads and now sees only leads it added or from its campaigns (was: all leads, read-only); 5 old tests updated.
Frontend DONE: `pages/BulkUpload.jsx` (route /leads/upload, sidebar "Bulk Upload": file, column mapping, preview, assignment). Small leftovers: a Source column/filter in the leads list; an assignee picker is already on the Admin add-lead form (leads.assign).

## Phase 3 checklist (update as you go)
Design chosen (so a new chat can continue): course amount x split rule -> `IncentiveAccrual` + `IncentiveEntry` rows. Sales/Paperwork shares wait as `awaiting_allocation` until Admin allocates (auto if one contributor). Lead-source share goes to the marketer (`Lead.source_user`) or B2B partner (`Lead.b2b_partner`, tier % from the rule); otherwise it joins the Admin/company entry (status `company`, never payable). Rounding remainder goes to Admin. Finance settles `payable` entries per person in one transaction, writing append-only `LedgerEntry` rows. Accrual runs when a lead enters a `won` stage; for Paperwork-pipeline stages a fee receipt document (category `fee_receipt`) must exist. Statement is a printable HTML page (PDF library not in local requirements).
- [x] 3a Models + migration (Course, SplitRule, IncentiveAccrual, IncentiveEntry, IncentiveAllocation, Settlement, LedgerEntry; Lead.course, b2b_partner, b2b_tier, incentive_settled_at) + permissions + roles
- [x] 3b Service `incentives.py` (split math, accrue, contributors, allocate, settle, reverse) + hook on won stage
- [x] 3c API (courses, split rules, my earnings, master dashboard, pending, allocate, settle, ledger, statement)
- [x] 3d Tests TC3.x
- [x] 3e Frontend: `pages/Incentives.jsx` (/settings/incentives: totals, courses, split rules, allocation cards), `pages/MyEarnings.jsx` (/my-earnings), `pages/Finance.jsx` (/finance: balances, Settle dialog, history, statement), `api/incentives.js`, Course picker in `LeadModal.jsx`
- [x] 3f Docs, mark DONE

Phase 3 backend DONE: engine `incentives.py`, API `views_incentives.py` (`/api/courses/`, `/api/split-rules/`, `/api/incentives/{my,master,pending,needs-allocation,allocate,settle,ledger,reverse,calculate}/` and `/api/incentives/{id}/statement/`), tests `tests_incentives.py` (36). Notes: money in JSON is always a 2-place string; Admin users are never counted as contributors; deleting a lead/user with paid records returns a clear 400. Behaviour change: converting a Paperwork-pipeline lead needs a `fee_receipt` document; `perform_update` is now atomic.
Phase 3 is DONE. Not yet covered by browser testing (only lint, build and API tests ran): please click through Incentives, My Earnings and Finance once. Next: Phase 4 (catalog and public website). Small leftovers: document-category picker on upload, evidence files in the history timeline, Source column/filter in the leads list.


## Phase 4 checklist (catalog + public website) - DONE
- [x] Models `College`, `CourseIntake`, `Brochure`, `Course` extended (migrations 0038, 0039; existing courses start as drafts and get slugs)
- [x] Staff API `/api/colleges/`, `/api/course-intakes/`, `/api/brochures/`, `/api/courses/{id}/archive/` (permission `catalog.manage`, Admin only)
- [x] Public API `/api/public/{colleges,courses,compare,cities,brochures/<id>/download,sitemap.xml,inquiries}/` in `views_public.py` (no login, hand-written serializers, never stale)
- [x] Inquiry form: honeypot, throttle (`DJANGO_INQUIRY_RATE`, default 20/min), dedupe by normalised phone with identical reply, 20 KB body limit; lead source Website, in the shared Sales queue
- [x] Bulk upload links a typed course name to a real course when exactly one matches
- [x] Staff screen `/settings/catalog` (`pages/Catalog.jsx`); public site under `/site` (`pages/public/*`): home, colleges, college page, courses with filters, course page, compare, inquiry form, Student/Partner login links, page titles and descriptions
- [x] Browser tests `frontend/e2e/05-catalog-website.spec.js`
Notes: public pages live under `/site` (the CRM keeps `/`). `Course.is_active` = usable in the CRM; `Course.status` = published on the website.
Not done on purpose: hostel fees and scholarships in the catalog (owner has not answered); the Login page ignores `?portal=` until Phases 5/6.


## Phase 5 checklist (B2B partner portal) - DONE
- [x] Migration 0040: `LeadStage.partner_label` / `student_label` (plain words outside users see; blank = automatic from `portal.py`)
- [x] API `/api/partner/{leads,leads/<id>,leads/<id>/certificates,earnings}/` in `views_partner.py`; `partner_leads(user)` is the ONE place deciding what a partner sees (own leads, not yet paid out)
- [x] Tier set by the server: both certificates = Tier 2, anything less = Tier 1; certificates stored as `cert_10th`/`cert_12th` documents (Paperwork/Admin only); adding the missing one later upgrades the lead
- [x] Duplicate phone gives one generic message (never says who owns it); bad files rejected by content
- [x] `HasPerm.allow_external` can now be a set of action names; `UserViewSet.allow_external = {'me'}` so outside users can load their own profile (every other staff endpoint still 403)
- [x] Frontend: portal shell for outside users (`ProtectedLayout` sends `b2b_partner` to `/partner`, never the staff app), pages `pages/portal/Partner*.jsx`, Admin stage form has "Words partners/students see", Login shows which portal when opened from the website
- [x] Browser tests `frontend/e2e/06-partner-portal.spec.js`
Notes: seeded browser-test users now include e2e_partner, e2e_partner2, e2e_student. A partner's commission uses the Tier 1/Tier 2 percentages of the split rule (Phase 3).


## Phase 6 checklist (student portal + lifecycle closure) - DONE
- [x] Migrations 0041 (`StudentAccount`, `LeadStage.student_step`, `Lead.pending_action_note`) and 0042 (permissions `students.manage`, `students.confirm_class_start`; BRD stages get their tracker step)
- [x] Staff API on leads: `POST /api/leads/{id}/create_student_login/` (username = normalised phone; password given or generated and shown once) and `POST /api/leads/{id}/confirm_class_start/` (multipart `evidence` required; lead must be in a `won` stage; moves to the first `closed` stage, stores the proof, links it to the Stage Changed audit row)
- [x] Student API `views_student.py`: `/api/student/me/` and `/api/student/brochures/<id>/download/` (own course/college only, else 404). `portal.student_tracker(stage)` builds the 7 steps; lost/next intake/domestic = neutral on-hold message
- [x] A stage's tracker step is automatic (from team and kind) or set by Admin in Settings, Pipeline Stages ("Student tracker step", 1 to 7)
- [x] Deleting a lead switches the student login off (signal on `StudentAccount`)
- [x] Frontend: `pages/portal/StudentHome.jsx` (`/student`), `api/student.js` (brochures are fetched with the student's token), `components/StudentPanel.jsx` on the lead page (create login, "Pending action for the student" note, "Confirm classes started" with proof), stage form field
- [x] Bug found by the browser test and fixed: the lead's `audit_logs` endpoint never returned the proof files (serializer had no request). The Audit tab now shows "Proof: file" links (signed URLs, only for people who may open documents). This also closes the Phase 1 leftover "evidence in the history timeline"
- [x] Browser tests `frontend/e2e/07-student-portal.spec.js`
Notes: the seeded `e2e_student` user has no lead, so it correctly gets 403 from `/api/student/me/`. OTP login is a later option (R6.1). Students are not asked for a password change on first login (not in the BRD).


## Phase 7 checklist (dashboards, reports, hardening) - DONE
- [x] Dashboards: `GET /api/dashboard/overview/` (`views_reports.py`) picks the view by what the person can do; `components/RoleOverview.jsx` is shown on the Dashboard (Admin/Manager company overview, Sales, Paperwork, Marketer, Finance, plus a Summary on the Partner page). Every number is computed inside `rbac.lead_scope_q`
- [x] Report tabs (built as the **Insights** screen, merged into **Reports** on 17 Dec 2026, now `/reports`): Funnel (per pipeline), Lead sources, Lost reasons, Payouts, Proof completeness (`/api/reports/{funnel,sources,lost-reasons,payouts,evidence}/`). Permissions in `docs/permissions.md`
- [x] Permission sweep (T7.3, TC7.1): `PermissionSweepTests` walks the real URL table (anonymous = 401, zero-permission role = 403, outside users reach only their own portal) and `RoleMatrixTests` holds a hand-written route x role table. A new route with no rule fails the build
- [x] Compliance through every door (TC7.3): `LostAndProofThroughEveryDoorTests` checks Lost isolation and the proof rule through list, search, detail, export, bulk update, reports, documents, calls, activities and reminders
- [x] Full scenario (TC7.4), twice: API (`FullJourneyTests`) and through the real screens (`e2e/08-dashboards-reports.spec.js`): website inquiry, Sales queue, claim, proof at each stage, handoff, seat, split, settle, partner lead hidden, student login, class start, Completed. Second scenario: Lost branch, hidden from Sales, found in the Vault, restored by Admin
- [x] Scale (T7.4, TC7.2): `backend/perf_check.py --leads 50000` (needs a NEW `DJANGO_DB_PATH`). Query counts are fixed (2 to 11 per endpoint) and `QueryCountTests` proves they do not grow with the number of leads. Results below
- [x] Phone screens (T7.5): spec 08 opens every new screen at 360 px wide and fails on sideways scrolling
- [x] Security review (T7.6): `docs/security-review.md`. Operating guide per team (T7.7): `docs/operating-guide.md`

**Scale results, 50,000 leads on SQLite** (seconds; queries in brackets): lead list page 1 Admin 0.41 (5), Sales 0.08 (5); searched 0.06; filtered by stage 0.05; pipeline stats 0.14 (6); dashboard overview Admin 0.27 (11), Sales 0.06 (5); funnel 0.02; sources 0.09 (2); evidence 0.07 (6); Lost reasons 0.02 (3); CSV export of all 50,000 leads 3.8 s (2 queries, 4.8 MB).

**Real bugs this phase found and fixed (none were visible before the new tests):**
1. **Partner commissions were silently zeroed** when an Admin saved a new split rule: the form started blank and the API treated a missing percentage as 0. The form now starts from the live rule, the API keeps what is left out, and the rules table shows the partner rates (browser spec 06 caught it)
2. **The default lead list took 12 s for Admin at 50,000 leads.** Sorting by "next pending reminder" made the database scan every pending reminder for every lead. New migration `0043_reminder_lead_status_index` (11.7 s down to 0.4 s); `ReminderIndexTests` keeps it
3. **My Earnings and the Admin "needs allocation" list ran about 6 queries per waiting share** (`incentives.contributors_for` now answers in a fixed number)
4. **The lead history never returned proof files** (no request context in the serializer); now shown in the Audit tab
5. **User ids could be enumerated** (404 vs 403 on `/api/users/<id>/`); permission is now checked first
6. **Partner pages overflowed a phone screen** (`/partner`, `/partner/submit`): CSS grids with an implicit column grew to the width of file inputs
7. `npm audit`: 5 production + 15 build-tool vulnerabilities, all fixed within the allowed version ranges (axios 1.22.0, react-router-dom 7.18.8, vite 8.4.4)

**Open questions for the owner:** (a) SLA hours for the shared Sales queue (not set, nothing escalates automatically); (b) a partner whose account is deactivated before payment is currently still paid; (c) hostel fees and scholarships in the course catalog (unanswered since Phase 4).
**Recommendations, not changed without you:** the leads "download everything" mode (`no_pagination`) is unbounded and is still used by Pipeline, Reports and Lost screens (fine today, move them to server-side totals at tens of thousands of leads); lock accounts after repeated login failures (the throttle is per address); turn on refresh-token rotation in production; run `pip-audit` before release (not installed here).
**Phase 8 (WhatsApp and AI) is not started**: it needs outside accounts (Meta, an OCR/AI provider) and your cost approval. Small leftovers from Phase 1/2: document-category picker on upload, Source column/filter in the leads list.
