# Plan: real pipelines, each with its own stages (PROPOSED, waiting for the owner's approval)

Written for the owner. Nothing in this plan is built yet. It follows the project rules: phase by phase, you approve each
phase, every old test stays green, `docs/PROGRESS.md` is updated at the end of each phase.

## 1. What you asked

1. Today we have stages, but we cannot build **pipelines**. When we create a pipeline we should add stages to it.
2. Every lead should belong to a pipeline (or campaign) and stay linked to it the whole time.
3. Or: if we add stages inside a **campaign**, will that work?

## 2. How it works today (checked in the code)

- There is **one shared list of stages** for the whole CRM (`LeadStage`). Every lead has one `stage`.
- The word "pipeline" in the code and in Settings > Lead Stages only means **which team works a stage**: Sales, Paperwork, or
  "not tied to a team". It is not a separate journey. It decides who can see a lead. It is not a second list of stages.
- A lead has an optional `campaign`. A campaign has a name, budget, dates and people. It has **no stages**.
- Because there is one list, every lead in the CRM walks the same 14 stages. You cannot have, for example, a short
  "Diploma" journey and the long "Study abroad" journey side by side.

## 3. Your question: stages inside a campaign, or real pipelines?

It would technically work. I recommend against it.

| | Stages inside each campaign | A real **Pipeline** that owns stages (recommended) |
|---|---|---|
| What a campaign is | A marketing source (budget, dates, who runs it) now also carries the business process | A campaign stays a marketing source. It only says "its leads go into pipeline X by default" |
| Ten campaigns, one admission process | Ten copies of the same stages to keep in step | One pipeline, ten campaigns point at it |
| Lead changes campaign (allowed today with the right permission) | Its stage no longer exists in the new campaign: the lead is stuck or reset | Nothing happens to the stage; the pipeline is fixed on the lead |
| Reports ("how many reached Offer Letter") | Cannot compare across campaigns | Comparable per pipeline and across pipelines |
| Rules that hang on stages (proof, handoff to Paperwork, commission on "won", student tracker, Lost vault) | Must be set again in every campaign | Set once on the pipeline's stages and they keep working |

So the design is: **a lead has both a campaign and a pipeline.** The campaign says where it came from and stays linked
(already true today). The pipeline says how we work it, and it is fixed.

## 4. The design in plain words

- **Pipeline** (new): a name, a description, active or archived, and an ordered list of its own stages. Example pipelines:
  "Study abroad", "Domestic admissions", "Short diploma".
- **Stage** belongs to exactly one pipeline. It keeps everything it has today: type (open, won, lost, next intake,
  domestic, handoff, closed), team (Sales / Paperwork / none), words shown to partners and students, tracker step.
  Because the business rules follow the stage's **type and team, never its name**, a new pipeline gets all of them for free.
- **Lead** gets a required `pipeline`, set when the lead is created and **not editable in the normal lead form**.
  The lead's stage must always be a stage of its own pipeline.
- **Campaign** gets an optional "default pipeline".
- **Which pipeline does a new lead get?** First match wins: chosen on the form (or bulk upload) > the campaign's default
  pipeline > the course's pipeline (website inquiries, later option) > the CRM's default pipeline.
- **Moving to the next stage** is "the next stage in the same pipeline". A lead can never be moved to a stage of another pipeline
  by the lead form, the board, the bulk action or an automation rule.
- **Changing a lead's pipeline** (rare): Admin only, a separate action. Admin picks the new pipeline and the stage the lead
  lands in (suggested by stage type), it is written to the lead's history, and it is refused once the seat is converted or
  the lead is closed (money and student records already depend on it).
- **Deleting**: a pipeline that has leads cannot be deleted. It can be **archived**: it disappears from pickers, its leads stay visible.
- **Health check** on the pipeline settings screen, in plain words, for example: "no Lost stage", "no converted stage, so no
  commission will be calculated", "Paperwork stages but no Handoff stage". A new pipeline can start as a **copy** of an existing one.
- **Existing data**: one pipeline named "Admissions" is created, every existing stage and every existing lead goes into it.
  Nothing changes for anyone on the day it is switched on.

## 5. What stays exactly the same

Proof before a stage move, the Sales to Paperwork handoff, "only Admin sends a lead back to Sales", fee receipt before a
converted seat, commission split, Lost reasons and the Lost Vault, closed-lead lock, partner and student portals, who can
see which lead. All of these read the stage's type and team, so they work inside every pipeline.

## 6. What changes on screen

| Screen | Change |
|---|---|
| Settings > **Pipelines** (new) | Create, rename, archive, copy a pipeline; its stages are edited here (today's Lead Stages page, one pipeline at a time) |
| Add / edit lead | A Pipeline picker on create (pre-filled from the campaign); the stage list shows only that pipeline's stages |
| Leads list | Pipeline filter and column |
| Pipeline board | A tab or dropdown per pipeline; the board shows that pipeline's stages |
| Campaigns | "Default pipeline" field |
| Bulk upload | Pipeline (or "use each campaign's default") |
| Reports and Dashboard | Pipeline filter; funnel per pipeline (`team` becomes a second filter); totals across pipelines still add up |
| Website inquiry, partner referral | Go to the default pipeline's first open Sales stage (later: the course's pipeline) |
| Wording | The Sales / Paperwork split is called **Team** on screens, so "pipeline" means only the real thing |

## 7. Phases (indicative days for one developer; you approve each phase before the next)

| Phase | What | Visible to users | Days |
|---|---|---|---|
| **P1 Foundation** | `Pipeline` model; stage and lead links; migration creates "Admissions" and moves everything into it; a safety shim so old code and old tests that create a stage or a lead without a pipeline keep working; rename the Sales/Paperwork field to `team` (old API name still answers for one phase) | Nothing | 2 to 3 |
| **P2 Rules** | Next stage per pipeline; reject cross-pipeline moves (lead form, bulk, board, automation); first stage chosen by pipeline in every entry door (staff form, bulk import, website inquiry, partner referral); campaign default; Admin "change pipeline" action with history; pipelines API (list, create, copy, archive, health check); funnel/report filters | API only | 3 to 4 |
| **P3 Screens** | Settings > Pipelines, lead form picker, list filter, board tabs, campaign field, bulk upload, report filters, "Team" wording | Yes | 3 to 4 |
| **P4 Access and polish** (optional) | Restrict a role or user to chosen pipelines; a course can name its pipeline for website inquiries; a second demo pipeline in the demo data and its docs; operating guide | Yes | 2 |

Each phase ends the same way as earlier ones: full backend suite green, lint and build, the browser specs
(`npm run e2e`) green, a new spec `09-pipelines.spec.js` from P3, `docs/PROGRESS.md` and `docs/roadmap.md` updated, committed.
The test and demo databases are rebuilt by their own scripts, so they pick up the new tables without manual steps.

## 8. Tests that must pass (written first)

1. Migration: every old stage and lead lands in "Admissions"; counts, stage names and numbers are identical; all old tests pass unchanged.
2. A new pipeline with 4 stages: a new lead gets its first stage and only its 4 stages are offered.
3. A lead cannot be moved to a stage of another pipeline by PATCH, bulk update, board drag or a workflow rule.
4. Next stage is correct per pipeline, including after a stage in the middle is deleted. (Reading today's code: the rule is "order + 1", a new stage gets `order = count + 1`, and deleting a stage renumbers nothing, so after a deletion a rep may be unable to advance past the gap. Not reproduced yet; the new rule "next stage in the same pipeline by order" removes the problem.)
5. Admin changes a lead's pipeline: stage mapped, history row written; refused for converted or closed leads; refused for everyone else.
6. Campaign default pipeline is used by the staff form, bulk import and a marketer adding a lead; changing the lead's campaign leaves its pipeline alone.
7. Website inquiry and partner referral land in the default pipeline.
8. Funnel, dashboard and sources: per-pipeline numbers add up to the all-pipelines total.
9. A pipeline with leads cannot be deleted; an archived one disappears from pickers while its leads stay visible.
10. Team rules inside a new pipeline: a Sales-only user loses a lead at its Handoff stage; Paperwork never sees the Sales queue.
11. Only Admin (permission `settings.stages`) manages pipelines; the permission sweep test covers every new route.
12. Partner and student portals show the right words and tracker step for a lead in a new pipeline.
13. Scale: `perf_check.py --leads 50000` with three pipelines keeps the same query counts.

## 9. Risks and how we handle them

| Risk | Handling |
|---|---|
| Stages are mentioned on about 230 lines of backend code (lead rules, reports, board, portals) plus the screens and tests | P1 changes no behaviour and ships alone; the shim keeps old callers working; the 399 existing tests are the safety net |
| The word "pipeline" already means "team" in the code | Rename the field to `team` in P1; screens say "Team" from P3 |
| Stage names repeat across pipelines ("New Lead" in three pipelines) | Reports and the board group by stage id, never by name; tests 8 covers it |
| A pipeline set up badly (no won stage means no commission) | The health check, and the Admin sees it before leads enter |
| Live test database on Neon | The deploy runs `migrate` at build; the migration is reversible and tested on a copy first |

## 10. Decisions needed from you (defaults in brackets; "go" accepts them all)

1. Can Admin move a lead to another pipeline later? [Yes, Admin only, with history, never after conversion]
2. Does every pipeline have to use the Sales / Paperwork teams? [No: a pipeline may use them, or have stages not tied to a team]
3. Lost, Next Intake and Domestic stages: a copy in each pipeline, or one shared set? [A copy in each pipeline, created by "copy pipeline"; Lost reasons stay shared]
4. Should some people see only some pipelines? [Not at first: everyone sees all pipelines; P4 adds the restriction if you want it]
5. Should the website decide the pipeline from the course? [Not at first: default pipeline; P4 option]
6. Is P4 in scope, or stop after P3? [Decide after P3]
