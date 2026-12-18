# Plan: real pipelines, each with its own stages (APPROVED and BUILT, 18 Dec 2026)

Written for the owner (see section 0 for what was built). It follows the project rules: phase by phase, you approve each
phase, every old test stays green, `docs/PROGRESS.md` is updated at the end of each phase.

Update 18 Dec 2026: you asked to make this "also dynamic" and chose **fields per pipeline**. It is added below
(section 4A, phase P3). Other kinds of "dynamic" (stage rules edited in Settings, name and logo in Settings, automations per
pipeline) were offered and not chosen; they can be added later.

## 0. What was actually built (read this first)

All five phases (P1 to P5) were built after you said "yes complete everything" with every default accepted. Two things differ
from the text below, on purpose:

1. **The old `pipeline` field of a stage was not renamed in the database.** It still holds Sales / Paperwork / none and the
   screens now call it **Team**. The real pipeline is the new `Pipeline` model: `pipeline_id` / `pipeline_name` on stages and leads,
   `default_pipeline_id` on campaigns, `pipeline_id` on courses. This avoids a risky rename of a field every rule reads.
2. **Old "required" and "unique" ticks on existing custom fields were cleared** by migration 0049: the server never enforced them,
   and switching enforcement on would otherwise have started refusing leads because of a tick set long ago. Set them again, per pipeline.

Also fixed on the way: dropdown choices of custom fields were never saved (there was no column); and a stage in the middle
being deleted no longer blocks the "next stage" rule.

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
- **Custom fields** (Settings > Custom Fields) are one global list: every field appears on every lead form. Checked in the code:
  1. **Dropdown choices are never saved.** The screen sends them, the database has no column for them, so a dropdown
     field shows an empty list (confirmed by saving one through the API).
  2. **"Required" and "Unique" are stored but never enforced** by the server (nothing reads them), and values are not
     checked against the field type (a "number" or "date" field accepts any text).
  3. Values are stored per lead as text (`LeadCustomFieldValue`), which is fine and stays.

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

## 4A. Fields per pipeline (added at your request)

A Nursing pipeline can ask for a NEET score and a Diploma pipeline can ask for something else, with each lead form showing
only the fields of that lead's pipeline.

- **One library of fields, attached to pipelines.** A field (label, type, dropdown choices, help text) is defined once. A
  pipeline then lists the fields it uses, in order, optionally in named sections ("Academic details"). The same field can be
  used by several pipelines. A field marked **All pipelines** shows everywhere.
- **Required is a setting of the attachment, not of the field**: "NEET score" can be required in Nursing and optional in
  Diploma. It can also be **required from a stage** ("must be filled before the lead enters Application Submitted"), the
  same way proof is required today, with a plain message naming the missing field.
- **The server enforces it** (today it does not): required, unique, dropdown choices, and the type (number, currency, date,
  e-mail, phone, checkbox). A lead can only receive values for its own pipeline's fields and the all-pipelines fields.
- **Existing fields keep working**: on the day it is switched on, every existing field is set to All pipelines, so every form
  looks exactly as it does now. Dropdown choices are saved from then on (the missing column is added).
- **Old leads are never blocked** by a newly required field when you edit something unrelated; they show a "missing" marker
  and the field is enforced when it is filled in, on creation, and at its "required from" stage.
- **Removing a field from a pipeline hides it, it does not delete the values.** Adding it back shows them again. A field that
  has values cannot be deleted, only archived.
- **Changing a lead's pipeline** (Admin) keeps every value; the screen lists which required fields of the new pipeline are empty.
- **Everywhere a lead is created or read follows the same list**: staff lead form, lead page, bulk upload (the columns offered
  are the chosen pipeline's fields; a column for another pipeline's field is flagged in the preview), Google Sheets import
  (fields it creates are attached to the chosen pipeline), CSV export, and the demo data.
- **Not included now**: showing custom fields to partners, students or on the website inquiry form (they stay internal;
  the inquiry form can ask pipeline questions later, see P5), and per-role visibility of a field.

## 5. What stays exactly the same

Proof before a stage move, the Sales to Paperwork handoff, "only Admin sends a lead back to Sales", fee receipt before a
converted seat, commission split, Lost reasons and the Lost Vault, closed-lead lock, partner and student portals, who can
see which lead. All of these read the stage's type and team, so they work inside every pipeline.

## 6. What changes on screen

| Screen | Change |
|---|---|
| Settings > **Pipelines** (new) | Create, rename, archive, copy a pipeline; its stages are edited here (today's Lead Stages page, one pipeline at a time) |
| Add / edit lead | A Pipeline picker on create (pre-filled from the campaign); the stage list shows only that pipeline's stages; the "Custom Information" block shows only that pipeline's fields, in its order and sections, with real dropdown choices and "required" marks |
| Settings > Pipelines > **Fields** tab (new) | Pick fields from the library or create one, order them, mark required, set "required from stage", see how the lead form will look |
| Settings > Custom Fields | Becomes the field library (type, choices, help text, All pipelines, archive); shows which pipelines use each field |
| Leads list | Pipeline filter and column |
| Pipeline board | A tab or dropdown per pipeline; the board shows that pipeline's stages |
| Campaigns | "Default pipeline" field |
| Bulk upload | Pipeline (or "use each campaign's default"); field columns offered for that pipeline; missing required fields flagged in the preview |
| Reports and Dashboard | Pipeline filter; funnel per pipeline (`team` becomes a second filter); totals across pipelines still add up |
| Website inquiry, partner referral | Go to the default pipeline's first open Sales stage (later: the course's pipeline) |
| Wording | The Sales / Paperwork split is called **Team** on screens, so "pipeline" means only the real thing |

## 7. Phases (indicative days for one developer; you approve each phase before the next)

| Phase | What | Visible to users | Days |
|---|---|---|---|
| **P1 Foundation** | `Pipeline` model; stage and lead links; migration creates "Admissions" and moves everything into it; a safety shim so old code and old tests that create a stage or a lead without a pipeline keep working; rename the Sales/Paperwork field to `team` (old API name still answers for one phase) | Nothing | 2 to 3 |
| **P2 Rules** | Next stage per pipeline; reject cross-pipeline moves (lead form, bulk, board, automation); first stage chosen by pipeline in every entry door (staff form, bulk import, website inquiry, partner referral); campaign default; Admin "change pipeline" action with history; pipelines API (list, create, copy, archive, health check); funnel/report filters | API only | 3 to 4 |
| **P3 Fields per pipeline** | Save dropdown choices (new column); `PipelineField` link (order, section, required, required-from-stage); existing fields become All pipelines; server enforces required, unique, choices and type; a lead only accepts its pipeline's fields; staff create/edit, bulk import, Google Sheets import and CSV export follow the pipeline's list; archive instead of delete when values exist; health check for fields | API only | 3 to 4 |
| **P4 Screens** | Settings > Pipelines (stages and Fields tab), Custom Fields as the library, lead form and lead page by pipeline, list filter, board tabs, campaign field, bulk upload, report filters, "Team" wording | Yes | 5 to 6 |
| **P5 Access and polish** (optional) | Restrict a role or user to chosen pipelines; a course can name its pipeline, and the website inquiry form can ask that pipeline's questions; a second demo pipeline with its own fields in the demo data and its docs; operating guide | Yes | 2 to 3 |

Total about 15 to 20 working days with P5, 13 to 17 without. Each phase ends the same way as earlier ones: full backend suite
green, lint and build, the browser specs (`npm run e2e`) green, a new spec `09-pipelines.spec.js` from P4, `docs/PROGRESS.md`
and `docs/roadmap.md` updated, committed. The test and demo databases are rebuilt by their own scripts, so they pick up the
new tables without manual steps.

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
13. Scale: `perf_check.py --leads 50000` with three pipelines and custom fields keeps the same query counts (no extra query per lead for fields).

Fields per pipeline (P3):

14. A dropdown field keeps its choices; a value outside the choices is rejected; before this fix the choices were lost.
15. A field attached only to Nursing is accepted on a Nursing lead and rejected (400, field named) on a Diploma lead; an All-pipelines field is accepted on both.
16. A field required in Nursing and optional in Diploma: creating a Nursing lead without it fails with the field's name; a Diploma lead is saved.
17. "Required from stage X": the lead can move up to X's previous stage without it and is refused entering X until it is filled; Admin with the skip-rules permission is not blocked.
18. Type rules: bad number, currency, date, e-mail, phone and checkbox values are rejected; a "unique" field refuses a second lead with the same value.
19. Editing an old lead that lacks a newly required field is not blocked for unrelated changes, and the lead is marked as missing it.
20. Removing a field from a pipeline hides it and keeps the values; adding it back shows them; a field with values cannot be deleted, only archived.
21. Bulk upload: the columns offered are the chosen pipeline's fields; a column for another pipeline's field is flagged; missing required fields are flagged in the preview; nothing is saved on error. Google Sheets import attaches new fields to the chosen pipeline.
22. Admin changes a lead's pipeline: all values kept; the response lists the new pipeline's empty required fields.
23. CSV export carries the pipeline's fields; the permission sweep covers the new routes (only `settings.custom_fields` or `settings.stages` manage them).
24. Existing databases: every old field is All pipelines, every lead form is unchanged after migration.

## 9. Risks and how we handle them

| Risk | Handling |
|---|---|
| Stages are mentioned on about 230 lines of backend code (lead rules, reports, board, portals) plus the screens and tests | P1 changes no behaviour and ships alone; the shim keeps old callers working; the 399 existing tests are the safety net |
| The word "pipeline" already means "team" in the code | Rename the field to `team` in P1; screens say "Team" from P4 |
| Stage names repeat across pipelines ("New Lead" in three pipelines) | Reports and the board group by stage id, never by name; tests 8 covers it |
| A pipeline set up badly (no won stage means no commission) | The health check, and the Admin sees it before leads enter |
| Turning on enforcement could block today's data entry (nobody has been blocked by "required" so far because it never worked) | Existing fields start optional-as-before in All pipelines; old leads are never blocked for unrelated edits; "required" only starts when Admin sets it on a pipeline |
| Value type rules reject imports that used to pass (a text in a number field) | The bulk upload preview lists these rows before anything is saved |
| Live test database on Neon | The deploy runs `migrate` at build; the migration is reversible and tested on a copy first |

## 10. Decisions needed from you (defaults in brackets; "go" accepts them all)

1. Can Admin move a lead to another pipeline later? [Yes, Admin only, with history, never after conversion]
2. Does every pipeline have to use the Sales / Paperwork teams? [No: a pipeline may use them, or have stages not tied to a team]
3. Lost, Next Intake and Domestic stages: a copy in each pipeline, or one shared set? [A copy in each pipeline, created by "copy pipeline"; Lost reasons stay shared]
4. Should some people see only some pipelines? [Not at first: everyone sees all pipelines; P5 adds the restriction if you want it]
5. Should the website decide the pipeline from the course? [Not at first: default pipeline; P5 option]
6. Is P5 in scope, or stop after P4? [Decide after P4]
7. Fields: one shared library reused by many pipelines, or separate fields per pipeline? [Shared library; "required" is set per pipeline]
8. Existing custom fields: visible in every pipeline until you assign them? [Yes, All pipelines]
9. Should a field be able to be "required from a stage"? [Yes, in P3]
10. Should the server now enforce required, unique, choices and type for fields? [Yes. Admin chooses what is required, so nothing new is forced]
