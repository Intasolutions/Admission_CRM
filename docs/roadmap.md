# Developer Requirement Sheet & Implementation Plan
## Admission Consultancy CRM — BRD alignment

Status: **DRAFT v2 for review.** Nothing in here is built yet. Each phase starts only after you approve it.
Source: *Admission Consultancy Software & Dynamic Website — BRD* (8 pages).
Hosting and deployment are **out of scope**.

**Decision already made:** Founder and Admin are one role, **Admin**. Every Founder duty in the BRD (colleges, courses, fees, brochures, website publishing) belongs to Admin.

---

## 1. The idea in one page

Today the CRM is a general lead tracker: one list of stages, a proof gate, configurable roles.
The BRD turns it into an **admission consultancy operating system** with four ideas:

1. **Two teams, two pipelines, hard walls.** Sales owns a lead until *Handoff to Paperwork*. Then Sales loses all access and Paperwork owns it until *Class Started*. Lost leads leave everyone's view and sit in an Admin-only vault.
2. **Nothing moves without proof.** Every stage change or follow-up date needs a call recording or document attached *to that exact change*, and the audit trail keeps the file.
3. **Money follows conversion automatically.** When a seat converts, the course amount is split by Admin-set percentages into payable balances (Sales, Paperwork, Marketer or B2B partner, Admin). Finance pays them and clicks Settle. Balances reset to 0, and an immutable ledger keeps the history.
4. **More doors into the same CRM.** A public catalog website, a B2B partner portal and a student portal all read and write the same leads, each seeing only what its role allows.

Everything is built **on top of** what already exists (roles/permissions, proof gate, phone dedupe, import, audit). We extend, we do not rewrite.

---

## 2. Current state (verified against the code)

| Area | State |
|---|---|
| RBAC | Built: `Role`, `UserProfile`, permission catalog, per-user overrides, lead scope all/team/own/none, contact masking, `RoleAuditLog` (`backend/leads/rbac.py`, `views_rbac.py`). |
| Stages | One shared list, `LeadStage.kind` in open / won / lost / next_intake / domestic. Seeded in `backend/seed_data.py` and migration `0030`. |
| Proof gate | Built in `views.py`: `has_stage_evidence()` accepts *any* document or real call uploaded since the last stage change. Sequential stage order enforced for reps. |
| Lost | `Lead.lost_reason` free text. Hidden without `leads.view_closed`. No vault screen. |
| Documents | `LeadDocument` with signed download links, wide allowed-type list (`utils_documents.py`). No categories. |
| Phone dedupe | Built (`utils_phone.py`, unique constraint `unique_lead_phone`). |
| Import | Built: CSV import page, Google Sheets/Meta intake (`SheetImportView`). No `.xlsx`, no column mapping. |
| Not built | Catalog, public site, incentives, finance, B2B portal, student portal, WhatsApp, AI. |
| Tests | `backend/leads/tests.py` (about 70 tests) and `tests_rbac.py` (45 tests), plus a frontend production build, run by `npm test`. |
| Migrations | `0001`–`0031` applied. New work continues from `0032`. |

---

## 3. Engineering rules that keep the project from breaking

These apply to **every** phase. A phase is not finished until all of them hold.

### 3.1 Safe-change rules
1. **Additive migrations only (expand, then contract).** New columns are nullable or have defaults. No column or table is dropped or renamed inside the phase that introduces its replacement. Cleanup happens in a later, separate migration after the new path is proven.
2. **Backfill in the same migration, reversible.** Every data migration has a working reverse function, and a test that runs forward then backward on seeded data.
3. **One source of truth for visibility.** All lead queries go through `lead_scope_q` / `can_work_on_lead` in `rbac.py`. Pipeline and Lost rules are added *there*, so lists, search, pipeline board, reports, documents, calls, exports and direct URLs all follow automatically. No view builds its own filter.
4. **Rules follow `kind` and permissions, never names.** Stages and roles can be renamed freely.
5. **Money is `Decimal`, ledgers are append-only**: no update or delete API, and model-level `save()`/`delete()` guards on existing ledger rows.
6. **External roles are walled off.** B2B Partner and Student users cannot reach any staff endpoint; the default permission class rejects them unless an endpoint explicitly allows them.
7. **Existing behaviour stays unless the BRD changes it.** Where the BRD changes an existing behaviour (listed per phase under "Behaviour changes"), the old test is updated deliberately and mentioned in the phase's sign-off, never silently edited.
8. **Plain-language UI**, no technical codes, same style as Roles & Permissions.

### 3.2 The safety net (built first, before any feature)
**Phase 0** creates a regression baseline so we can prove nothing broke:

- Run the full existing suite and record the result (green baseline).
- Add `tests_regression.py` with "golden" API-level tests for the behaviours we must not lose (listed in §4, Phase 0).
- Add a migration test helper that loads the seeded database, runs the new migrations, and checks row counts and key relationships.
- Make `npm test` the gate: backend tests, frontend lint, frontend build.

### 3.3 Definition of Done (every phase)
- [ ] All requirements in the phase implemented.
- [ ] All new test cases listed for the phase pass.
- [ ] **All previously passing tests still pass** (no deletions to get green).
- [ ] `npm test` passes (backend tests, lint, build).
- [ ] Migrations run forward and backward on a copy of seeded data.
- [ ] Permission matrix checked: every new endpoint has a test for each role (allowed and denied).
- [ ] `docs/permissions.md` and this roadmap updated.
- [ ] You review and approve before the next phase.

### 3.4 Git workflow
One branch and one pull request per phase (`feat/phase-1-pipelines`, …), small commits per numbered task, never committed straight to `main`.

---

## 4. Phases

Legend: **REQ** = requirement, **T** = developer task, **TC** = test case.

### Phase 0 — Safety net and decisions (about 2–3 days)

**STATUS: DONE.**

**Goal:** Prove the current behaviour, so later phases cannot silently break it.

| ID | Task |
|---|---|
| T0.1 | Run `npm test`; record the green baseline (count of tests) in this file. |
| T0.2 | Create `backend/leads/tests_regression.py` covering the golden behaviours below. |
| T0.3 | Add `backend/leads/tests_migrations.py` helper: migrate to current, create sample data (leads in each stage kind, documents, calls, reminders, users in each role), migrate forward, assert counts and relations. Used by every later phase. |
| T0.4 | Add test factories (`make_user(role)`, `make_lead(stage, owner)`, `make_evidence(lead)`) in `backend/leads/testing.py` so new tests stay short and consistent. |
| T0.5 | Confirm decisions in §6 (defaults are provided; you override any). |

**Golden regression tests (must stay green forever)**

| TC | Scenario | Expected |
|---|---|---|
| TC0.1 | Rep changes stage with no upload | Rejected with the "must upload" message |
| TC0.2 | Rep uploads a file then changes to the next stage | Saved; one audit row with user |
| TC0.3 | Rep skips a stage | Rejected unless `leads.skip_stage_rules` |
| TC0.4 | Empty call record (no recording, no sid) | Does not count as evidence |
| TC0.5 | Follow-up date without evidence | Rejected |
| TC0.6 | Lead moved to Lost | Needs reason; pending reminders cleared; hidden from reps |
| TC0.7 | Rep opens a Lost lead by direct ID | 404 |
| TC0.8 | Duplicate phone via API, import and sheet intake | One lead only; other reps do not see the owner |
| TC0.9 | Superuser / Administrator | Sees all leads, all permissions |
| TC0.10 | Deactivated user | Cannot sign in; old token rejected |
| TC0.11 | Contact masking without `leads.view_contact` | Phone/email masked in list, detail, export |
| TC0.12 | Document download | Signed link works; unsigned or expired link fails |
| TC0.13 | Role guard rails (last role manager, last admin) | Refused with explanation |
| TC0.14 | Bulk stage change by rep | Follows the same rules as single change |
| TC0.15 | Lead scope team/own/none on list, pipeline, reports, calls, documents | Each respects scope |

**Result (done):** baseline was **114 tests, all passing**. Phase 0 added `testing.py` (helpers), `tests_migrations.py` (rollback/rollforward check) and `tests_regression.py`. Suite is now **128 tests: all pass, 2 marked as known gaps**.

**Known gap found in Phase 0 (fixed in Phase 1):** child endpoints (documents, call records, activities, reminders) scope by assignment only. A rep assigned to a lead that later went Lost cannot open the lead, but can still list its documents and log calls on it. Two tests in `tests_regression.py` are marked `expectedFailure` until Phase 1 (R1.6 / TC1.13); remove the marker then.

**Exit criteria:** baseline green, golden tests green, migration helper works on a seeded database.

---

### Phase 1 — Foundation: pipelines, roles, Lost vault, evidence (about 2–3 weeks)

**STATUS: DONE (branch `feat/phase-1-pipelines`, pending owner review). See `docs/PROGRESS.md` for the result and the small UI leftovers.**

**Goal:** The workflow matches BRD §3, §4.3 and §5.

#### Requirements
| REQ | Requirement |
|---|---|
| R1.1 | Each stage belongs to a pipeline: `sales`, `paperwork`, or `none`. |
| R1.2 | Stage kinds extended with `handoff` and `closed` (class started). Existing kinds remain. |
| R1.3 | A lead in a Sales stage is visible only to Sales-pipeline users; in a Paperwork stage only to Paperwork-pipeline users; Admin sees all. After handoff, Sales has zero access (list, search, detail, documents, calls, reports, exports). |
| R1.4 | Roles get a **pipeline access** setting: sales / paperwork / both / none (Admin: both). |
| R1.5 | New seeded roles: Paperwork Team, Finance Team, B2B Partner (external), Student (external). Marketer gains "add leads". Existing roles keep their names and rights. |
| R1.6 | Marking Lost needs a reason from a fixed Admin-editable list **and** evidence. Lost leads leave every non-Admin view immediately. |
| R1.7 | Admin-only **Lost Vault** page: list, filter, view evidence, **Restore** to a chosen stage with a required reason (audited). |
| R1.8 | Evidence is attached **to the specific change**: a stage change or follow-up date change must include at least one file in the same request, and the audit row stores a link to that file. |
| R1.9 | The proof gate accepts BRD types only: recordings `.mp3 .wav .m4a .ogg`; proof `.jpg .png .pdf`. General document upload keeps its wider list. |
| R1.10 | Documents get a category: proof, call recording, 10th certificate, 12th certificate, offer letter, fee receipt, other. Certificates are downloadable only by Paperwork, Admin, and (later) the owning partner or student. |
| R1.11 | Handoff moves the lead to the first Paperwork stage and records the handoff (who, when). Only Admin can send a lead back from Paperwork to Sales. |
| R1.12 | Reaching a `closed` stage locks the lead for non-Admin edits. |

#### Data model (migration `0032`+)
- `LeadStage.pipeline` (choice, default `none`), kind choices add `handoff`, `closed`.
- `Role.pipeline_access` (choice, default `both` for existing roles so nothing changes on upgrade).
- `Role.is_external` (bool, default false).
- `LostReason` (name, is_active, order); `Lead.lost_reason_ref` (FK, nullable) alongside the existing text field.
- `LeadDocument.category` (choice, default `other`); `LeadDocument.change_log` (FK to `LeadAuditLog`, nullable).
- `LeadAuditLog.evidence` (many documents) or a `LeadAuditEvidence` link table.
- `LeadHandoff` (lead, from_user, to_pipeline, timestamp).

#### Tasks
| ID | Task | Files |
|---|---|---|
| T1.1 | Migration: add fields above, all additive and defaulted. | `models.py`, new migration |
| T1.2 | Data migration: map existing stages to pipelines (see §6 stage mapping). Reversible. | new migration |
| T1.3 | Seed new default stages and roles for **new** databases only; existing databases keep their stages unless Admin runs the mapping. | `seed_data.py`, `rbac.py` |
| T1.4 | Extend `lead_scope_q` and `can_work_on_lead` with pipeline and Lost rules. One place. | `rbac.py` |
| T1.5 | Add `pipeline_access` to role serializers, catalog, Roles & Permissions UI (plain language: "Which team's leads can this role work on?"). | `serializers.py`, `views_rbac.py`, `features/rbac/*` |
| T1.6 | Replace `has_stage_evidence()` with `require_evidence(request)`: reads files from the change request, validates type and size, stores them as `LeadDocument`, links to the audit row. Keep a compatibility path controlled by a setting so existing UI keeps working until the UI change lands. | `views.py`, `utils_documents.py` |
| T1.7 | Stage-change and follow-up forms upload the file in the same action. | `LeadModal.jsx`, `LeadDetails.jsx`, `Pipeline.jsx` |
| T1.8 | Lost flow: reason dropdown + required file. Lost Reasons settings page (Admin). | `Pipeline.jsx`, `LeadDetails.jsx`, new `settings/lost-reasons` |
| T1.9 | Lost Vault API (`/api/lost-vault/`, Admin only) and page; Restore endpoint with audit. Replaces `LostTaskReport` as the entry point (report stays for Manager roles with `reports.lost`). | new view, `App.jsx` |
| T1.10 | Handoff action and Paperwork intake; `closed` lock. | `views.py`, `Pipeline.jsx` |
| T1.11 | Document categories on upload UI and category-based download check. | `utils_documents.py`, `LeadDocumentViewSet` |
| T1.12 | Staff API guard rejecting external roles. | `permissions.py` |
| T1.13 | Update `docs/permissions.md`. | docs |

#### Behaviour changes (old tests updated deliberately)
- The proof gate now requires a file *in the change*, not "any upload since the last change". TC0.1–TC0.5 stay valid because no-file is still rejected; the "upload first, change later" path is kept as a compatibility path until the UI is migrated, then removed in the cleanup step of this phase.
- Lost needs a file and a listed reason (today: free text only).

#### Test cases
| TC | Scenario | Expected |
|---|---|---|
| TC1.1 | Migration forward/backward on seeded data | Same number of leads, none without a stage; reverse restores old state |
| TC1.2 | Existing role after upgrade | `pipeline_access = both`, can do everything as before (golden tests green) |
| TC1.3 | Sales user, lead in Paperwork stage | Not in list/search/pipeline/reports; direct ID gives 404 |
| TC1.4 | Paperwork user, lead in Sales stage | Same, 404 |
| TC1.5 | Lead handed off | Sales user instantly loses access; Paperwork gains it; handoff row written |
| TC1.6 | Sales user on handed-off lead: documents, calls, activities, reminders endpoints | All 404/403 |
| TC1.7 | Marketer sees own lead's stage, never a Lost lead | Pass |
| TC1.8 | Stage change with no file | 400, nothing saved |
| TC1.9 | Stage change with `.exe`, `.html`, `.txt` proof | 400 |
| TC1.10 | Stage change with `.mp3` / `.jpg` / `.pdf` | Saved; audit row links the file |
| TC1.11 | Follow-up date set with no file | 400; with file saved and logged |
| TC1.12 | Mark Lost without reason / without file | 400 each |
| TC1.13 | Mark Lost with both | Hidden from Sales, Paperwork, Marketer instantly; in vault for Admin |
| TC1.14 | Non-Admin calls vault endpoints, restore endpoint | 403 |
| TC1.15 | Admin restores to a stage with a reason | Back in the right pipeline; audit row; visible to correct team |
| TC1.16 | Certificate downloaded by Sales | 403 |
| TC1.17 | Certificate downloaded by Paperwork / Admin | 200 |
| TC1.18 | Lead in `closed` stage edited by Paperwork | 403; Admin can |
| TC1.19 | External role (Partner/Student) calls any staff endpoint | 403 |
| TC1.20 | Role editor: pipeline access saved, shown in plain language, audited | Pass |
| TC1.21 | Search by phone or name across scope boundaries | No leak across pipelines |
| TC1.22 | Bulk stage change across pipelines | Rules and scope enforced per lead |
| TC1.23 | All TC0.* golden tests | Still green |

**Exit criteria:** DoD (§3.3) plus a walkthrough demo: new lead → Sales → handoff → Paperwork → Lost → vault → restore.

---

### Phase 2 — Lead sources and ingestion (about 1.5–2 weeks)

**STATUS: DONE (branch `feat/phase-2-sources`, pending owner review).**

**Goal:** Every lead has a reliable source and owner, and Admin can load leads in bulk.

#### Requirements
| REQ | Requirement |
|---|---|
| R2.1 | `Lead.source`: Website, Marketer, Admin Single, Admin Bulk, B2B Partner, WhatsApp. Existing free-text `lead_source` is kept and mapped best-effort. |
| R2.2 | Marketer entry stores marketer ID, campaign and source. Needs the new "add leads" right. |
| R2.3 | Admin single lead: assign to a specific Sales user or the shared Sales queue. |
| R2.4 | Admin bulk import accepts `.csv` and `.xlsx`, shows a column-mapping step with a downloadable template, validates name, phone, preferred course, flags duplicates **before** import, and assigns in batches (round-robin or chosen users). Shows a result summary. |
| R2.5 | Admin uploads with no marketer or partner tag mark the lead-source share as **unallocated** (company pool, applied in Phase 3). |
| R2.6 | Duplicate phone from any source never creates a second active lead and never changes the first owner's attribution. |
| R2.7 | Shared **Sales queue**: unassigned Sales-pipeline leads visible to Sales until claimed or assigned. |

#### Data model
`Lead.source` (choice, nullable), `Lead.source_user` (FK nullable), `Lead.preferred_course_text` (until Phase 4), `ImportBatch` (who, file name, counts, created), `Lead.import_batch` (FK nullable).

#### Tasks
| ID | Task |
|---|---|
| T2.1 | Migration + backfill of `source` from `lead_source` text and `created_by` role. |
| T2.2 | Add `openpyxl` to requirements; parser for `.xlsx` and `.csv` into one row format. |
| T2.3 | Import API: `preview` (parse + map + duplicate check, nothing saved) and `commit` (chunked, transactional per chunk). |
| T2.4 | Round-robin assignment helper; Sales queue claim endpoint. |
| T2.5 | Import UI: upload → map columns → preview with duplicate and error counts → choose assignment → confirm. |
| T2.6 | Marketer and Admin single-lead forms with source tagging. |
| T2.7 | Source filter and column in lead list and exports. |

#### Test cases
| TC | Scenario | Expected |
|---|---|---|
| TC2.1 | Migration backfill | Every existing lead gets a source or stays null without error |
| TC2.2 | Same phone via Website, Marketer, Admin, partner, sheet intake | One lead; first source kept |
| TC2.3 | `.csv` and `.xlsx` with identical data | Identical preview and result |
| TC2.4 | File missing required columns / empty file / wrong extension / 100 MB file | Clean 400, nothing imported |
| TC2.5 | Preview does not write | Lead count unchanged after preview |
| TC2.6 | Duplicates inside the file and against database | Flagged in preview; skipped on commit; counted |
| TC2.7 | Round-robin over 3 users, 10 rows | 4/3/3 split, deterministic |
| TC2.8 | 5,000-row import | Completes; chunked; memory and query count bounded |
| TC2.9 | Formula injection in cells (`=cmd`) | Stored safely, escaped on export |
| TC2.10 | Marketer adds lead | Tagged with their ID and campaign; sees it; cannot see other marketers' leads |
| TC2.11 | Admin upload without tag | Source `Admin Bulk`, attribution `unallocated` |
| TC2.12 | Non-Admin tries bulk import | 403 |
| TC2.13 | Sales sees queue leads only in Sales stages | Pass |
| TC2.14 | Existing import and sheet-intake tests | Still green |

---

### Phase 3 — Incentive engine and Finance ledger (about 2–3 weeks)

**STATUS: DONE (branch `feat/phase-3-incentives`, pending owner review).**

**Goal:** Automatic commission split on conversion; Finance settlement with zero-reset.

#### Requirements
| REQ | Requirement |
|---|---|
| R3.1 | Admin sets a **commissionable amount** per course. |
| R3.2 | Admin sets **split rules**: Marketer %, Sales %, Paperwork %, Admin/Company %, B2B Tier 1 %, B2B Tier 2 %. Each rule totals exactly 100. Global default plus optional per-course override. Versioned. |
| R3.3 | On entering a `won` stage ("Fee Paid & Seat Converted") with a fee receipt on file, the engine creates **incentive entries**, one per beneficiary, using the rule version in force. |
| R3.3a | **Admin decides who earns the Sales and Paperwork shares.** When a lead was worked by more than one person in a pipeline, the engine does not guess. It lists everyone who touched the lead (from the audit trail: stage changes, evidence uploads, calls) with their activity, and suggests the current owner. The Admin picks one person, or several people with a percentage each (the percentages total 100) for that team's share. Until Admin confirms, those entries are `awaiting allocation`. If only one person ever worked the lead, the share is allocated to them automatically (Admin can still change it before settlement). |
| R3.3b | Allocation can be changed by Admin until the entry is settled. Each change needs a reason and is audited (who, when, old and new split). Settled entries can never be reallocated. |
| R3.3c | Finance cannot settle entries that are `awaiting allocation`. The Admin dashboard shows a "needs allocation" count. |
| R3.4 | Unallocated shares (no marketer/partner) go to the company pool. Rounding remainder goes to Admin share. Currency INR, 2 decimals. |
| R3.5 | Accrual is **idempotent**: re-saving or double-clicking never credits twice. |
| R3.6 | Admin can reverse a conversion; this writes reversing entries, never deletes. |
| R3.7 | Each user has a **payable dashboard** (balance, entries, history). Admin has a **master dashboard**. |
| R3.8 | Finance Team page: pending balances per person. **Settle / Mark Paid** with payment reference and date. In one transaction: entries become settled, balance = 0, an immutable ledger row is written (amount, seat references, timestamp, finance officer), and the lead is flagged settled. |
| R3.9 | Downloadable payout statement (PDF) per settlement. |
| R3.10 | Ledger and settled entries cannot be edited or deleted by anyone, including Admin and superuser, through the API or model. |

#### Data model
`Course` (minimal now: name, commissionable_amount; extended in Phase 4), `SplitRule` (+ `SplitRuleVersion`), `IncentiveEntry` (lead, beneficiary user nullable, role, amount, rule_version, status awaiting_allocation/payable/settled/reversed, created), `IncentiveAllocation` (lead, team sales/paperwork, user, percent, decided_by, reason, decided_at; history kept, latest row set wins), `Settlement` (user, total, reference, paid_on, finance_user, created), `LedgerEntry` (append-only), `Lead.course` (FK nullable), `Lead.incentive_settled_at` (nullable).

#### Tasks
| ID | Task |
|---|---|
| T3.1 | Models and migrations; `LedgerEntry.save/delete` guards; DB-level protection where the DB supports it. |
| T3.2 | `incentives.py` service: `accrue(lead)`, `reverse(lead)`, pure functions for the split math, unit-tested in isolation. |
| T3.2a | `contributors(lead, team)` helper: returns users who touched the lead in that pipeline, with counts of stage changes, uploads and calls, from `LeadAuditLog`, `LeadDocument`, `CallRecord`. Single contributor means auto-allocate. |
| T3.2b | Allocation endpoints (Admin only): list leads needing allocation, read contributors, save allocation (validates percentages total 100, users belong to that team), audited. Permission `incentives.allocate`. |
| T3.2c | Allocation screen in the Admin Incentives page: lead, contributors with activity summary, split editor, reason box. |
| T3.3 | Hook accrual to stage change into a `won` stage, inside the same transaction as the stage save. |
| T3.4 | Permissions: `incentives.configure`, `incentives.view_own`, `incentives.view_all`, `finance.settle`, `finance.view_ledger`. Added to the catalog; Finance role gets the last three. |
| T3.5 | Endpoints: split rules CRUD (Admin), my balance, master dashboard, pending balances, settle, ledger list, statement PDF. |
| T3.6 | UI: Admin "Incentives" settings, "My earnings", Finance page, settlement dialog, master dashboard cards. |
| T3.7 | Statement PDF (server-side, simple template). |

#### Test cases
| TC | Scenario | Expected |
|---|---|---|
| TC3.1 | Split rule totals 99 or 101 | Rejected |
| TC3.2 | Convert a ₹100,000 seat with 20/30/20/30 | Entries 20k/30k/20k/30k; total equals course amount |
| TC3.3 | Amount that does not divide evenly (₹100 / 3 parties) | Sum equals exactly; remainder to Admin |
| TC3.4 | No marketer, no partner | That share is company pool |
| TC3.5 | Tier 1 vs Tier 2 partner | Different rates applied |
| TC3.6 | Convert twice / retry request | One set of entries |
| TC3.7 | Rule edited after conversion | Old entries keep old version; new conversions use new |
| TC3.8 | Convert without fee receipt | Rejected |
| TC3.9 | Settle one person | Their payable = 0; others unchanged; ledger row written; transaction atomic (force failure mid-way: nothing changes) |
| TC3.10 | Settle the same entries twice | Rejected |
| TC3.11 | Edit/delete ledger row via API, ORM `save`, `delete`, `queryset.delete`, admin site | All blocked |
| TC3.12 | Non-Finance settles | 403 |
| TC3.13 | User views another user's balance | 403 / 404 |
| TC3.14 | Reverse conversion before and after settlement | Reversing entries written; history intact |
| TC3.15 | Statement PDF | Contains amount, seats, date, officer; only for Finance/Admin/recipient |
| TC3.16 | 100-seat property test | Sum of all entries equals sum of course amounts to the paisa |
| TC3.18 | Lead worked by two Sales users, converted | Sales entries are `awaiting allocation`; nothing payable yet; Admin dashboard count +1 |
| TC3.19 | Lead worked by one Sales user | Auto-allocated to them, entry payable |
| TC3.20 | Admin allocates Sales share 60/40 between two users | Two entries with 60% and 40% of the Sales share; totals equal the share exactly |
| TC3.21 | Allocation percentages total 99 or 101, or a user outside that team, or an external user | Rejected |
| TC3.22 | Finance tries to settle an entry awaiting allocation | Rejected |
| TC3.23 | Non-Admin (including Finance and Manager) calls allocation endpoints | 403 |
| TC3.24 | Admin reallocates before settlement | Entries replaced; audit row with reason, old and new split |
| TC3.25 | Admin reallocates after settlement | Rejected; settled entries unchanged |
| TC3.26 | Contributors list | Includes everyone with stage changes, uploads or calls in that pipeline; excludes users who only viewed |
| TC3.17 | Existing leads with `deal_value` and `won` stage | Unaffected; no accrual on migration |

**Behaviour change:** `deal_value` stays as is for general use; incentive math uses course amount only.

---

### Phase 4 — Catalog CMS and public website (about 3 weeks)

**STATUS: DONE (pending owner review).**

**Goal:** Admin publishes colleges, courses, fees and brochures; a public site shows them and captures inquiries.

#### Requirements
| REQ | Requirement |
|---|---|
| R4.1 | Admin creates, edits and **archives** Colleges (profile, location, accreditation, status) and Courses (eligibility, duration, intakes, fee structure, commissionable amount, status). |
| R4.2 | Admin uploads PDF Brochures linked to a college or course. |
| R4.3 | Only **Active** items appear on the public site, immediately, with no deployment step. |
| R4.4 | Public pages: home, college list/detail, course detail with fees, brochure download, search and filters, course comparison. |
| R4.5 | Inquiry forms on college and course pages create a lead (source Website, linked to the course) routed to the Sales queue. Dedupe, rate limit and spam protection (honeypot + throttle). |
| R4.6 | Header links to Student and B2B Partner login. |
| R4.7 | Public endpoints expose no internal data (amounts, split rules, staff). |
| R4.8 | The public site is part of the existing frontend as separate routes under a public layout (no new stack). Mobile responsive; basic SEO tags. |

#### Data model
`College`, `Course` (extends Phase 3 model), `CourseIntake`, `Brochure`, `Lead.course` now used by inquiries; `preferred_course_text` migrated to `course` where names match.

#### Tasks
| ID | Task |
|---|---|
| T4.1 | Models, migrations, admin CRUD API with `catalog.manage` permission (Admin only by default). |
| T4.2 | Soft archive; block hard delete when leads reference an item. |
| T4.3 | Public read-only API (`/api/public/...`) with strict serializers, caching headers, no auth. |
| T4.4 | Public inquiry endpoint: validation, `normalize_phone`, dedupe, throttle (`ScopedRateThrottle`), honeypot, creates lead in the Sales queue. |
| T4.5 | Brochure upload with PDF-only validation, size limit, correct content-type on download. |
| T4.6 | Catalog management screens (Colleges, Courses, Brochures) in the staff app. |
| T4.7 | Public site routes and pages, public layout, sitemap/meta tags. |
| T4.8 | Link bulk-import "preferred course" to real courses. |

#### Test cases
| TC | Scenario | Expected |
|---|---|---|
| TC4.1 | Non-Admin edits catalog | 403 |
| TC4.2 | Course set Active / Archived | Appears / disappears on the public API at once |
| TC4.3 | Public API response | No `commissionable_amount`, no split rules, no user data (schema test) |
| TC4.4 | Inquiry creates lead | Source Website, course linked, in Sales queue |
| TC4.5 | Inquiry with existing phone | No second lead; generic success message (no leak) |
| TC4.6 | Inquiry flood (e.g. 30 requests/min from one IP) | Throttled 429 |
| TC4.7 | Honeypot filled | Silently dropped |
| TC4.8 | Invalid phone / empty name / huge payload | 400 |
| TC4.9 | Upload `.exe` or HTML renamed `.pdf` as brochure | Rejected (content check) |
| TC4.10 | Delete college that has leads | Blocked; archive allowed |
| TC4.11 | Public pages render on mobile width | Build and smoke test; no horizontal scroll |
| TC4.12 | Staff routes unaffected by public layout | Golden tests green |

---

### Phase 5 — B2B Partner portal (about 2 weeks)

**STATUS: DONE (pending owner review).**

**Goal:** External partners submit referrals and see live stages until Finance settles.

#### Requirements
| REQ | Requirement |
|---|---|
| R5.1 | Admin creates partner accounts (role B2B Partner, external). |
| R5.2 | Partner submits **Tier 1** (name + phone) or **Tier 2** (plus 10th and 12th certificates, both required). Tier is set by the system from the uploads. A missing certificate saves the lead as Tier 1. |
| R5.3 | Tier 2 certificates are stored as categorised documents and appear in the Paperwork queue. |
| R5.4 | Live tracker shows only simplified stage labels (e.g. In Sales Counseling, Under Paperwork, Seat Converted) for the partner's own leads. |
| R5.5 | When Finance settles the lead's incentive, the lead disappears from the portal on the next request. |
| R5.6 | Partner sees own payable balance and history only. |
| R5.7 | Duplicate phone: partner is told it already exists, without revealing the owner. |

#### Data model
`Lead.b2b_partner`, `Lead.b2b_tier`, public-stage label mapping on `LeadStage` (`partner_label`, `student_label`).

#### Tasks
| ID | Task |
|---|---|
| T5.1 | Partner account creation (Admin UI). |
| T5.2 | Partner API under `/api/partner/` with its own permission class and serializers (no reuse of staff serializers). |
| T5.3 | Submit endpoint with tier detection and file validation. |
| T5.4 | Settled-lead exclusion in the partner queryset (single place). |
| T5.5 | Partner portal layout and pages (submit, list with tracker, earnings). |
| T5.6 | Stage label mapping settings (Admin). |

#### Test cases
| TC | Scenario | Expected |
|---|---|---|
| TC5.1 | Phone-only submission | Tier 1 |
| TC5.2 | Phone + both certificates | Tier 2, documents in Paperwork |
| TC5.3 | Only one certificate | Tier 1 (default decision), clear message |
| TC5.4 | Partner A reads partner B's lead by ID | 404 |
| TC5.5 | Partner response body | No staff names, no internal notes, no other fields beyond schema |
| TC5.6 | Partner calls staff endpoints | 403 |
| TC5.7 | Finance settles | Lead gone from portal immediately; still in staff ledger |
| TC5.8 | Duplicate phone | Message without owner details |
| TC5.9 | Deactivated partner | Cannot sign in; leads stay in CRM |
| TC5.10 | Tier 2 incentive on conversion | Uses Tier 2 rate (Phase 3 integration) |
| TC5.11 | Mobile layout smoke | Pass |

---

### Phase 6 — Student portal and lifecycle closure (about 1.5 weeks)

**STATUS: DONE (pending owner review).** TC6.2 note: a student has no lead ids to ask for (`/api/student/me/` is the only lead view), and every staff lead URL answers 403 for them whatever the id, so nothing can be enumerated.

**Goal:** Students see their own progress; the pipeline closes when classes start.

#### Requirements
| REQ | Requirement |
|---|---|
| R6.1 | Student account linked to one lead, created by staff when appropriate; login by phone + password set at creation (OTP is a later option). |
| R6.2 | Read-only visual tracker: Counseling → Course & College → Documents → Application → Offer Letter → Fee / Seat Confirmed → Classes Started. |
| R6.3 | Pending actions (documents needed, fee due) as read-only text set by staff. |
| R6.4 | Brochure downloads for their college and course. |
| R6.5 | Class start confirmed by Paperwork or Admin moves the lead to the `closed` stage, locks staff edits, and shows the journey as **Completed**. |

#### Tasks
| ID | Task |
|---|---|
| T6.1 | `StudentAccount` link (user ↔ lead), creation endpoint, credentials flow. |
| T6.2 | `/api/student/` endpoint with strict serializer. |
| T6.3 | `Lead.pending_action_note`, set by staff. |
| T6.4 | Student portal pages. |
| T6.5 | "Confirm class start" action with required evidence. |

#### Test cases
| TC | Scenario | Expected |
|---|---|---|
| TC6.1 | Student reads own lead | Only tracker fields, no phone numbers of others, no staff names |
| TC6.2 | Student requests another lead's ID | 404 |
| TC6.3 | Student calls staff or partner endpoints | 403 |
| TC6.4 | Class start confirmed | Stage `closed`, journey Completed, non-Admin edits rejected |
| TC6.5 | Class start without evidence | 400 |
| TC6.6 | Lead becomes Lost | Student portal shows a neutral "contact your counselor" state |
| TC6.7 | Student brochure download | Only for own course |

---

### Phase 7 — Dashboards, reports, hardening (about 1.5–2 weeks)

**Goal:** Role dashboards and the final compliance sweep across everything.

**STATUS: DONE (pending owner review).** Notes: T7.1 dashboards are chosen by what a person can do (Admin/Manager company overview, Sales, Paperwork, Marketer, Finance, Partner summary). T7.2 adds report tabs (Funnel, Lead sources, Lost reasons, Payouts, Proof completeness); they first lived on a screen called "Insights", which was merged into **Reports** on 17 Dec 2026. T7.3 is `PermissionSweepTests` and `RoleMatrixTests` in `tests_dashboards_reports.py`. T7.4: dashboards and reports run a fixed number of queries (tested), the "My earnings" and "needs allocation" N+1 was fixed, and `backend/perf_check.py` measures a 50,000-lead database; see `docs/PROGRESS.md` for the figures. T7.5: all new screens pass a 360 px phone-width check in the browser suite. T7.6 is `docs/security-review.md`. T7.7 is `docs/permissions.md` and `docs/operating-guide.md`. TC7.4 runs twice, as API tests (`FullJourneyTests`) and through the real screens in a browser (`08-dashboards-reports.spec.js`).

| ID | Task |
|---|---|
| T7.1 | Dashboards: Admin executive overview, Sales, Paperwork, Marketer (personal incentive), Finance, Partner. |
| T7.2 | Reports: funnel per pipeline, source performance, Lost reasons, payout history, evidence completeness. |
| T7.3 | **Permission sweep:** a generated test that, for every API route and every role, asserts allowed/denied against a declared matrix. Fails if a new route has no declared rule. |
| T7.4 | Performance: indexes for scope queries; query-count tests on the lead list, pipeline board and dashboards at 50k leads. |
| T7.5 | Mobile pass on all new screens. |
| T7.6 | Security review of public and external endpoints (throttles, file handling, enumeration). |
| T7.7 | Final documentation: permissions, roles, operating guide per team. |

| TC | Scenario | Expected |
|---|---|---|
| TC7.1 | Route × role matrix | All outcomes match the declared matrix |
| TC7.2 | Lead list at 50k rows | Constant query count; under agreed response time |
| TC7.3 | Compliance rule tests (no proof, Lost isolation) through **every** entry point: list, search, detail, export, bulk, reports, documents, calls | No bypass |
| TC7.4 | Full end-to-end scenario test (below) | Passes |
| TC7.5 | Full golden suite | Green |

**End-to-end scenario test:** website inquiry → Sales queue → claimed → three stages with proof → handoff → Paperwork stages with certificates → seat converted → incentives split → Finance settles → partner lead hidden → class start → student journey completed. A second scenario runs the same with a Lost branch and Admin restore.

---

### Phase 8 — WhatsApp and AI (needs external accounts and your cost approval)

Done in the BRD's own three steps. Each step is a separate mini-plan written when you decide to start it.

| Step | Contents | Needs |
|---|---|---|
| 8A | WhatsApp Business Cloud API: instant brochure and fee summary on inquiry, stage-change notifications, B2B partner bot; OCR of 10th/12th certificates for Tier 2 validation | Meta business verification, approved templates, OCR provider |
| 8B | Telephony auto-recordings, transcription, script scoring, invalid proof detection, Lost-lead leakage flag | Telephony and AI provider |
| 8C | WhatsApp Flows for student applications, AI counselor, SLA escalation and auto-rotation, AI lead scoring, AI catalog prefill, smart import cleaning | Flows approval, AI keys, budget |

Design rules: every automated message is logged; AI output is advisory and never changes stage or money by itself; vendors get the minimum personal data; every integration has an on/off switch and a fake provider for tests, so tests never call the internet.

---

### Phase 9 — Multiple pipelines and fields per pipeline (DONE, branches `feat/pipelines-p1-foundation` to `-p5-access`)

Real pipelines, each with its own stages; every lead stays in its pipeline (the campaign, a course or the form chooses it);
each pipeline has its own lead questions (library of fields, required, required from a stage, website questions); Admin can
move a lead between pipelines; roles and people can be limited to pipelines. Plan, decisions and 24 test scenarios:
`docs/plan-multiple-pipelines.md`; what was built and checked: the Phase 9 checklist in `docs/PROGRESS.md`.
One deliberate difference from the plan: the OLD stage field `pipeline` (Sales / Paperwork) was NOT renamed in the database,
because a rename would touch every rule; screens call it **Team**, and the real pipeline is `pipeline_id` / `pipeline_name`.

### Phase 10 — Campaign, pipeline, stages (BUILT 18 Dec 2026, waiting for the owner to test; branches `feat/campaign-stages-c1` to `-c3`)

The owner's rule: **a campaign is connected to a pipeline and the pipeline has the stages.** Every campaign has one pipeline
(several may share one); a lead with a campaign always stays in its campaign's pipeline; a pipeline can be made from some of
the old stages; changing a campaign's pipeline moves its leads along (preview first, Admin only). Plan, decisions and test
scenarios: `docs/plan-campaign-stages.md`; progress: the Phase 10 checklist in `docs/PROGRESS.md`.

### Phase 11 — Stage library (BUILT 18 Dec 2026, waiting for the owner to test; branches `feat/stage-library-l1` to `-l3`)

The owner's rule: **stages are searchable and addable, and can be shared across pipelines.** One Stage library; a pipeline's
stages are linked copies of library stages (each pipeline keeps its own order, forecast % and rules); single stages only, no
ready-made sets; a change to a library stage reaches the pipelines only when Admin presses Update pipelines after a preview
(never the type, team, order or forecast %). Plan, decisions and test scenarios: `docs/plan-stage-library.md` (section 8: what was decided while building).
Built in three steps: L1 backend (migrations 0052 and 0053, `/api/stage-library/`, add from the library, update with a preview), L2 screens (Settings > Stage library, the Add Stage search, Update pipelines), L3 demo data and docs. 605 backend tests, 150 browser tests in 12 specs.

### Phase 12 — Sales mobile app (BUILT 20 Dec 2026, waiting for the owner to test on an Android phone; branch `feat/sales-app-s1`)

A phone app for the Sales team (Expo / React Native, folder `mobile/`) on the SAME API, so no rule is copied: My Day (overdue and due follow-ups, new leads, queue, targets), Leads, Queue with Claim, the lead page (call, WhatsApp, SMS, log the call, follow-up, move stage, Lost, proof from camera / file / voice note), Me (earnings), and a Team tab for managers. New on the server: `GET /api/my-day/`, `GET /api/team-activity/`, `/api/sales-targets/` (permission `targets.manage`). Plan, decisions and what is not in version 1 (offline saving, call recording, server push): `docs/plan-sales-app.md`; how to try it: `mobile/README.md`.

**Phase 12 follow-on (A-series, from the Annex ERP study, `docs/annex-erp-crm-findings.md`; checklist in `docs/PROGRESS.md`)**: A1 quick wins in the Sales app BUILT 20 Dec 2026 (follow-up pill and one-tap lists on Leads, All follow-ups screen, Start calling queue, summary tiles, "Update your last call", WhatsApp logging; backend `next_followup_at`, `?quick=`, `?sort=next_call`, `/api/my-followups/`, activity types `whatsapp` and `note`). A2 structured call log BUILT 24 Dec 2026 (call direction, answered or not, talk time and outcome on a call activity, typed in by hand; answered and talk time on the lead page, My Day and Team; Recent calls screen and `/api/recent-calls/`; the web lead history shows the details). A3 manager tools (call lists, team and counsellor reports, admissions target), A4 course guide, A5 application link, A7 admissions and fees, and A6 call log and recordings BUILT 28 Dec 2026. A6's native Android part is not yet compiled or run.

## 5. Summary schedule (one developer, indicative)

| Phase | Work | Duration |
|---|---|---|
| 0 | Safety net | 2–3 days |
| 1 | Pipelines, roles, Lost vault, evidence | 2–3 weeks |
| 2 | Sources and ingestion | 1.5–2 weeks |
| 3 | Incentives and Finance | 2–3 weeks |
| 4 | Catalog and public site | 3 weeks |
| 5 | B2B portal | 2 weeks |
| 6 | Student portal | 1.5 weeks |
| 7 | Dashboards and hardening | 1.5–2 weeks |
| 8 | WhatsApp and AI | Separate plan |
| 9 | Multiple pipelines and fields per pipeline | DONE (built in five stacked steps P1 to P5) |
| 10 | Campaign, pipeline, stages (campaigns own a pipeline, leads stay linked) | DONE (C1 rules, C2 screens, C3 finish; needs owner review) |
| 11 | Stage library (searchable stages, linked copies in pipelines, update together) | DONE (L1 backend, L2 screens, L3 finish; needs owner review) |
| 12 | Sales mobile app (Android, same API; My Day, leads, proof, targets, team view) | BUILT (backend + app; needs owner testing on a phone) |

Phases 3 and 4 can run in parallel with two developers. Phase 1 must finish first because every later phase depends on its visibility rules.

---

## 6. Decisions and defaults (you can override any)

I used these defaults so the plan is complete. Change any of them and I will update the affected phases.

| # | Decision | Default used |
|---|---|---|
| D1 | Stage mapping for **existing** databases | New Lead→New Lead; Contacted→Contact Initiated; Qualified→Counseling Done; Follow-up→Course & College Selected; Proposal Sent→Handoff to Paperwork; Negotiation→Document Collection; Closed Won→Fee Paid & Seat Converted; Closed Lost→Lost. Admin reviews the mapping screen before it is applied. |
| D2 | Next intake and Domestic stages | **Kept** (not breaking today's behaviour); not part of the BRD pipelines. |
| D3 | Who can mark Lost | Sales and Paperwork, with reason and proof. Only Admin restores. |
| D4 | Paperwork back to Sales | Admin only. |
| D5 | Role names | Keep Sales Rep and Agent; add Paperwork Team, Finance Team, B2B Partner, Student. |
| D6 | Currency and rounding | INR, two decimals, remainder to Admin share. |
| D7 | Split rules | Global default, optional per-course override. |
| D8 | Partner accounts | Created by Admin only. |
| D9 | Missing certificate on a partner submission | Saved as Tier 1. |
| D10 | Student login | Phone + password set at creation. OTP later. |
| D11 | Handoff acceptance | Automatic (no accept step). |
| D12 | Refund after conversion | Admin reversal writes reversing entries; settled money is shown as a negative balance to recover. |
| D14 | Who earns the Sales / Paperwork share when several people touched a lead | **Admin decides** per lead (one person or a percentage split). Single contributor is auto-allocated. Finance cannot settle until allocated. |
| D13 | Public website | Part of the existing frontend app (public routes); no separate project. |

## 7. Gaps in the BRD that need your input

- SLA limits (how many hours before escalation) are not defined.
- What happens to a lead if its partner account is deactivated before settlement (default: lead stays, payout still goes through Finance).
- Hostel fees and scholarships are mentioned for the AI counselor but not in the catalog fields; add them in Phase 4 if wanted.
