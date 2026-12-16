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
- Hosting/deployment is out of scope.
- Work in phases; the owner reviews and approves each phase. Never break existing tests.
- Other defaults (D1-D13) are in `docs/roadmap.md` section 6. Owner started Phase 1 without changing them.

## How to run tests
`cd backend && DJANGO_DEBUG=True .venv/Scripts/python.exe manage.py test leads`
(`npm test` from the repo root also builds the frontend.) Every phase must keep ALL old tests green.

## Browser (end-to-end) tests: NEW, run them after every phase
`cd frontend && npm run e2e` (real Chrome + real Django on a throw-away database; first run needs `npm install`).
Specs live in `frontend/e2e/NN-*.spec.js`, one per phase; helpers in `e2e/helpers.js`; seeded logins in `backend/e2e_seed.py`
(password `E2e-pass-123`: e2e_admin, e2e_manager, e2e_sales1/2, e2e_pw, e2e_fin, e2e_mkt, later e2e_partner, e2e_student).
Owner asked (Dec 2026): after each phase run the full backend + browser flows, and keep doing it for all finished phases.
Bugs the browser tests found and fixed: no Sales-queue Claim button (added), duplicate form id, fresh databases left the Sales
role able to see Paperwork leads (seed now limits it), Sales rep who handed off was counted as a Paperwork contributor,
My Earnings never counted shares waiting for Admin.

## Phase status
| Phase | Status | Branch | Notes |
|---|---|---|---|
| 0 Safety net | DONE (committed db25ee1) | feat/phase-0-safety-net | 114 baseline tests; now 128 (2 expected failures = known gap, fixed in Phase 1) |
| 1 Pipelines, roles, Lost vault, evidence | DONE (needs owner review) | feat/phase-1-pipelines | 154 backend tests pass; lint + build pass. Small UI leftovers listed below |
| 2 Lead sources and ingestion | DONE (needs owner review) | feat/phase-2-sources | 175 backend tests pass; lint + build pass |
| 3 Incentives and Finance | DONE (needs owner review) | feat/phase-3-incentives | 211 backend tests pass; lint + build pass |
| 4 Catalog and public website | DONE (needs owner review) | test/e2e-suite | 244 backend tests, 17 browser tests (05-catalog-website), lint + build pass |
| 5 B2B partner portal | DONE (needs owner review) | test/e2e-suite | 264 backend tests, 15 browser tests (06-partner-portal), lint + build pass |
| 6 Student portal | not started | | |
| 7 Dashboards and hardening | not started | | |
| 8 WhatsApp and AI | not started (needs outside accounts) | | |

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
Backend + tests (`tests_phase1.py`, 25 tests) + main screens DONE. Behaviour changes made on purpose:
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

Phase 2 backend DONE (tests in `tests_phase2.py`, 21 tests). New: `Lead.source/source_user/import_batch/preferred_course_text`, `ImportBatch`, role scope `created` (Marketer), shared Sales queue + `POST /api/leads/{id}/claim/`, `POST /api/leads/import_file/` (mode preview|commit, mapping, assign), `GET /api/leads/import_template/`, `utils_import.py`.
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

Phase 3 backend DONE: engine `incentives.py`, API `views_incentives.py` (`/api/courses/`, `/api/split-rules/`, `/api/incentives/{my,master,pending,needs-allocation,allocate,settle,ledger,reverse,calculate}/` and `/api/incentives/{id}/statement/`), tests `tests_phase3.py` (36). Notes: money in JSON is always a 2-place string; Admin users are never counted as contributors; deleting a lead/user with paid records returns a clear 400. Behaviour change: converting a Paperwork-pipeline lead needs a `fee_receipt` document; `perform_update` is now atomic.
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
