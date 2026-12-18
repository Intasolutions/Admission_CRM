# Plan: a campaign is connected to a pipeline, and the pipeline has the stages (BUILT, 18 Dec 2026)

Written for the owner. Same working rules as before: phase by phase, you approve each phase, every old test stays green,
`docs/PROGRESS.md` is updated at the end of each phase. All of this plan is built (C1 rules, C2 screens, C3 finish);
what was decided on the way is listed at the end of this file.

Your four answers (18 Dec 2026) are built into this plan: several campaigns may share a pipeline; a lead is locked to its
campaign's pipeline; changing a campaign's pipeline later moves its leads; leads with no campaign use the standard pipeline.

## 1. Where the stages are set today

Sidebar **Pipelines** (or Settings > Pipelines) > click a pipeline > the **Stages** tab. All the old stages (the 14 you had)
sit in the pipeline called **Admissions**. "Short Diploma" is the demo one.

On the **Campaigns** screen there is only a small box called **Default pipeline**. It decides where a NEW lead of that
campaign starts. It does not lock anything.

## 2. What you said is wrong, and you are right

You first asked: "if we add stages in a campaign, will it work?" I built pipelines as a separate thing next to campaigns and
only joined them with that small default box. So today:

1. **The stages are not where you look for them.** A campaign owner has to leave the campaign and go to Settings.
2. **The link is soft.** A lead of campaign A can still sit in a pipeline that is not campaign A's, because the lead form
   lets you pick any pipeline and an Admin can move it. You wanted a lead to stay linked to its campaign's stages the whole time.
3. **A new pipeline is a copy of everything.** You cannot say "for this campaign, take these 8 of the old stages".

What is already right and stays: every pipeline has its own stages, rules, fields, reports and access; copies of the old
stages keep all their rules (proof, Lost reasons, Sales / Paperwork team).

## 3. The idea: Campaign > Pipeline > Stages

**Every campaign is connected to exactly one pipeline, and the pipeline holds the stages. Several campaigns may share a
pipeline. A lead with a campaign always uses its campaign's pipeline.** The pipeline is the one that already exists, so the
new work is small and reuses what is built. On screen the word stays **Pipeline**.

### 3.1 On the Campaign screen (new section "Pipeline and stages")
Pick one:
- **Use an existing pipeline** (a drop-down; it says "used by 3 campaigns").
- **Make a new pipeline from the old stages**: a tick list of the old stages (all ticked at first), drag to put them in
  order, rename if you like. Lost, Next Intake and Domestic are always included (the rules need them). It is named after the
  campaign and saved in one step.
- Later: an **Edit stages** button on the campaign opens the same Stages and Fields tabs as today. If the pipeline is shared,
  a banner says "Shared with 2 other campaigns. Changes affect all of them", with **Make its own copy**.

### 3.2 Leads stay linked
- Choosing the **campaign** on the lead form decides the stages and the form fields. The pipeline box disappears when a
  campaign is chosen. With no campaign (walk-in, website, partner) the lead uses the standard pipeline, or the course's
  pipeline on the website, as today.
- Changing a lead's campaign later is allowed when the other campaign uses the same pipeline. Otherwise only an Admin can use
  **Move to another campaign** (reason required, history kept, never after the lead is converted: the same safety rules as
  today's Change pipeline). That button replaces today's Change pipeline for leads that have a campaign.
- Bulk upload, Google Sheets and the website follow the campaign the same way.
- **Old leads** that sit in a different pipeline than their campaign are never blocked. The pipeline's health panel lists them
  ("4 leads are in another pipeline than their campaign") and an Admin can fix them with Move to another campaign.

### 3.3 Changing a campaign's pipeline after it has leads (your answer: move its leads along)
Admin only, a reason is required. This is the one action that changes many leads at once, so it works in two steps:
1. **Preview** (nothing changes yet): "212 leads will move. 80 New Lead to New Lead, 40 Contacted to Contacted, 12 Lost to Lost,
   ... 9 converted leads will stay where they are. 3 stages have no match and go to Enquiry."
2. **Confirm**: everything moves in one step, all or nothing. Every lead gets a history line ("Pipeline Changed", with the reason).

How each lead lands:
- On the stage with the **same name** in the new pipeline; if there is none, on the new pipeline's first open stage.
- A Lost / Next Intake / Domestic lead lands on the new pipeline's stage of the same kind (its reason is kept).
- **Converted leads never move** (converted, commission calculated, or a student login): they are finished history and stay in
  the old pipeline. The preview says how many.
- Saved details are kept. Details the new pipeline does not use are hidden, not deleted (a count is shown).
- There is no automatic undo. Changing the campaign back is the same action, and because the stages are matched by name it
  puts most leads back where they were.

### 3.4 Reports
Choosing a campaign in Reports and Dashboard shows its pipeline's funnel. The pipeline filter stays for leads without a campaign.

## 4. What I will not do (and why)

**One shared list of stages that each campaign just ticks** (instead of copies). It sounds simple, but then a campaign could
not reorder stages, or give a stage its own rules, probability or required fields, and every report by stage and every
"required from a stage" field I built would have to be redone. The tick list in 3.1 gives the same feeling (you start from
the old stages and choose) without that risk. The cost: renaming a stage in one pipeline does not rename it in the others.

## 5. Phases (approve each one)

| Phase | What | Size |
|---|---|---|
| C1 Rules (backend) | A campaign always has a pipeline (campaigns with none get the standard one; migration 0051, one additive step). A lead with a campaign must be in its campaign's pipeline (a clear message otherwise). Changing campaign checks the pipeline; Admin **Move to another campaign**. "Make a pipeline from chosen stages" in one call. **Change a campaign's pipeline with a preview, then move its leads (3.3)**, in chunks so a campaign with thousands of leads finishes in seconds. A pipeline used by a campaign cannot be archived or deleted. Campaign shows its pipeline, stage count and how many campaigns share it. Health notes for old mismatches. | medium |
| C2 Screens (frontend) | Campaign form section, Edit stages, the preview and confirm dialog for a pipeline change; lead form (campaign decides stages, pipeline box hidden); lead page Move to another campaign. | medium |
| C3 Finish | Reports and Dashboard by campaign, bulk upload / Sheets / website follow the campaign, demo data (each demo campaign with its own pipeline), docs, browser tests. | small |

## 6. Decisions

| # | Decision | Answer |
|---|---|---|
| D1 | Word on screen | **Pipeline** (you used it again; the earlier idea of "Stage group" is dropped) |
| D2 | Same stages in two campaigns | **Decided by you:** they may share one pipeline; "Make its own copy" is one click |
| D3 | A lead with a campaign | **Decided by you:** locked to its campaign's pipeline; only Admin moves it to another campaign (with a reason) |
| D4 | Who makes or edits a pipeline's stages | **Admin** (as today); anyone who can edit a campaign may choose an existing pipeline (my default) |
| D5 | Lead with no campaign | **Decided by you:** the standard pipeline, or the course's pipeline on the website |
| D6 | Old leads that do not match their campaign | Left alone, listed in the health panel, never blocked (my default) |
| D7 | Which old stages a new pipeline must keep | Lost, Next Intake and Domestic always; at least one open stage; a warning if it has no converted stage (my default) |
| D8 | Changing a campaign's pipeline later | **Decided by you:** allowed, and its leads move along (Admin, reason, preview first) |
| D9 | Converted leads when a campaign's pipeline changes | They stay in the old pipeline as history; the preview counts them (my default, tell me if you want otherwise) |

## 7. Test scenarios (each becomes an automated test)

1. Campaign with no pipeline gets the standard one in the migration; the migration can be undone.
2. A new lead for a campaign starts in that campaign's pipeline, first stage, with that pipeline's fields.
3. A lead sent with a different pipeline than its campaign is refused with a clear message.
4. Changing a lead to a campaign with the same pipeline works; to a different pipeline is refused for everyone but Admin.
5. Admin Move to another campaign: needs a reason, lands on the right stage, keeps values, writes history, refused after conversion.
6. Make a pipeline from 6 chosen old stages: order kept, rules kept, exit stages always added, a stage of another pipeline is rejected.
7. Two campaigns share a pipeline; editing it shows "used by 2"; Make its own copy leaves the first unchanged.
8. A pipeline used by a campaign cannot be archived or deleted.
9. Old mismatched leads can still be edited; the health panel lists them.
10. A restricted person only sees the pipelines they are allowed; the campaign form offers only those.
11. Bulk upload with a campaign uses the campaign's pipeline; with a mismatching explicit pipeline is refused.
12. Reports by campaign show that pipeline's funnel and numbers.
13. Change a campaign's pipeline: the preview counts equal what really happens; same-name stages map to each other, the rest
    to the first open stage; Lost leads land on the Lost stage with their reason; converted leads stay; a reason is required;
    only Admin can do it; if anything fails nothing moves; every moved lead has a history line; custom values are kept.
14. A campaign with 2,000 leads changes pipeline quickly with a flat number of database queries.
15. Every old test still passes; every new route has a permission test; browser test: Admin makes a campaign with its own
    stages, a rep adds a lead and sees only those stages, Admin changes the campaign's pipeline and the lead moves along.

## 8. Risks
- Changing a campaign's pipeline moves many leads at once. Covered by: Admin only, a reason, the preview before anything
  moves, all-or-nothing, a history line per lead. No automatic undo.
- Editing a shared pipeline changes it for every campaign that uses it (banner and one-click copy cover it).
- Leads can no longer be put in any pipeline by hand when they have a campaign (this is the point, but your team will notice).
- One additive migration on the live database; the existing data keeps working because every campaign gets the standard pipeline.

## What was decided while building (18 Dec 2026)

- The screen word stays **Pipeline**. The programming name of "the campaign's pipeline" is still `default_pipeline_id` (a rename would touch every rule and every saved record).
- A lead that was **converted** (won, closed, with money earned or a student account) stays in its old pipeline when its campaign moves: it never loses its history.
- Only Admin makes or edits a pipeline's stages. A Marketer who makes a campaign chooses an existing pipeline.
- A campaign **with leads cannot be deleted** (its leads would lose the campaign and the pipeline they follow): mark it **Completed** instead.
- Reports and the dashboard can be narrowed to one campaign; the Funnel of a campaign is the funnel of its pipeline with only its leads.
