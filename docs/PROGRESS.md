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

## Phase status
| Phase | Status | Branch | Notes |
|---|---|---|---|
| 0 Safety net | DONE (committed db25ee1) | feat/phase-0-safety-net | 114 baseline tests; now 128 (2 expected failures = known gap, fixed in Phase 1) |
| 1 Pipelines, roles, Lost vault, evidence | IN PROGRESS | feat/phase-1-pipelines | see checklist below |
| 2 Lead sources and ingestion | not started | | |
| 3 Incentives and Finance | not started | | |
| 4 Catalog and public website | not started | | |
| 5 B2B partner portal | not started | | |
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
- [ ] 1h Frontend: role pipeline access, stage pipeline setting, Lost reason dropdown, Lost Vault page, document category
- [ ] 1i Tests for TC1.1-TC1.23, docs/permissions.md updated, roadmap + this file marked DONE, commit

### Phase 1 status detail (as of last save)
Backend 1a-1g DONE and committed; all 128 existing tests pass. Still TODO in Phase 1:
- 1i-tests: write new tests for TC1.3-TC1.22 in `backend/leads/tests_phase1.py` (pipeline visibility, handoff, evidence types and audit link, Lost reason + vault + restore, certificates, closed lock, external role blocked, new roles)
- 1h: frontend (role editor "pipeline access" dropdown, stage settings pipeline field, Lost reason dropdown in Lost dialog, Lost Vault page + route, Lost reasons settings page, document category on upload, evidence list in lead history)
- seed_data.py: BRD stages for fresh databases
- docs/permissions.md update; mark Phase 1 DONE in roadmap

Where the code is: visibility = `rbac.lead_scope_q` / `lead_is_visible`; evidence = `views.stage_evidence` / `attach_evidence`; Lost vault + reasons = `views_vault.py` (`/api/lost-vault/`, `/api/lost-reasons/`); handoff + closed lock in `LeadViewSet.perform_update` / `assert_lead_open`; external guard in `permissions.HasPerm` (`allow_external` flag on a view lets portal APIs through).

## Notes for whoever continues
- Existing stages keep `pipeline='none'` and their kinds, so existing databases behave exactly as before. Fresh databases get BRD stages from `seed_data.py`. Admin adopts pipelines by editing stages.
- Existing roles get `pipeline_access='all'` (no change).
