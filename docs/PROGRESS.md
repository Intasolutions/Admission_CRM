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
- [ ] 1b Data migration 0033: new roles (Paperwork, Finance, B2B Partner, Student), new permission codes, seed Lost reasons
- [ ] 1c Visibility in ONE place (`rbac.lead_scope_q`/`can_work_on_lead`): pipeline access + Lost/closed rule for child records (removes the 2 expectedFailure markers in tests_regression.py)
- [ ] 1d Evidence gate: BRD file types only, linked to the audit row (stage change and follow-up date)
- [ ] 1e Lost: fixed reason list + proof required; Lost Vault API + Restore (Admin only)
- [ ] 1f Handoff (Sales to Paperwork) and closed-stage lock
- [ ] 1g Document categories + certificate access; external roles rejected by staff APIs
- [ ] 1h Frontend: role pipeline access, stage pipeline setting, Lost reason dropdown, Lost Vault page, document category
- [ ] 1i Tests for TC1.1-TC1.23, docs/permissions.md updated, roadmap + this file marked DONE, commit

## Notes for whoever continues
- Existing stages keep `pipeline='none'` and their kinds, so existing databases behave exactly as before. Fresh databases get BRD stages from `seed_data.py`. Admin adopts pipelines by editing stages.
- Existing roles get `pipeline_access='all'` (no change).
