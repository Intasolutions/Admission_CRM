# Plan: stages that belong to a campaign (PROPOSED, not started)

Written for the owner. Same working rules as before: phase by phase, you approve each phase, every old test stays green,
`docs/PROGRESS.md` is updated at the end of each phase. Nothing in this plan is built yet.

## 1. Where the stages are set today

Sidebar **Pipelines** (or Settings > Pipelines) > click a pipeline > the **Stages** tab. All the old stages (the 14 you had)
sit in the pipeline called **Admissions**. "Short Diploma" is the demo one.

On the **Campaigns** screen there is only a small box called **Default pipeline**. It decides where a NEW lead of that
campaign starts. It does not lock anything.

## 2. What you said is wrong, and you are right

You first asked: "if we add stages in a campaign, will it work?" I built pipelines as a separate thing next to campaigns and
only joined them with that small default box. So today:

1. **The stages are not where you look for them.** A campaign owner has to leave the campaign, go to Settings and find a
   "pipeline" (a new word for you).
2. **The link is soft.** A lead of campaign A can still sit in a pipeline that is not campaign A's, because the lead form
   lets you pick any pipeline and an Admin can move it. You wanted a lead to stay linked to its campaign's stages the whole time.
3. **A new set of stages is a copy of everything.** You cannot say "for this campaign, take these 8 of the old stages".

What is already right and stays: every stage set has its own stages, rules, fields, reports and access; copies of the old
stages keep all their rules (proof, Lost reasons, Sales / Paperwork team).

## 3. The idea: the campaign owns a group of stages

**One group of stages per campaign. Several campaigns may share one group. A lead with a campaign always uses its
campaign's group.** Under the hood a group is the pipeline that already exists, so the new work is small and reuses what is built.

### 3.1 On the Campaign screen (new section "Stages for this campaign")
Pick one:
- **Use an existing group** (a drop-down; it says "used by 3 campaigns").
- **Make a new group from the old stages**: a tick list of the old stages (all ticked at first), drag to put them in order,
  rename if you like. Lost, Next Intake and Domestic are always included (the rules need them). It is named after the campaign
  and saved in one step.
- Later: an **Edit stages** button on the campaign opens the same Stages and Fields tabs as today. If the group is shared, a
  banner says "Shared with 2 other campaigns. Changes affect all of them", with **Make its own copy**.

### 3.2 Leads stay linked
- Choosing the **campaign** on the lead form decides the stages and the form fields. The pipeline box disappears when a
  campaign is chosen. With no campaign (walk-in, website, partner) the lead uses the standard group, or the course's group.
- Changing a lead's campaign later is allowed when the other campaign uses the same group. Otherwise only an Admin can use
  **Move to another campaign** (reason required, history kept, never after the lead is converted: the same safety rules as
  today's Change pipeline). That button replaces today's Change pipeline for leads that have a campaign.
- Bulk upload, Google Sheets and the website follow the campaign the same way.
- **Old leads** that sit in a different group than their campaign are never blocked. The group's health panel lists them
  ("4 leads are in another group than their campaign") and an Admin can fix them with Move to another campaign.

### 3.3 Reports
Choosing a campaign in Reports and Dashboard shows its group's funnel. The group filter stays for leads without a campaign.

### 3.4 Words on screen
"Pipeline" becomes **Stage group** (sidebar: **Stage groups**). Decision D1 below.

## 4. What I will not do (and why)

**One shared list of stages that each campaign just ticks** (instead of copies). It sounds simple, but then a campaign could
not reorder stages, or give a stage its own rules, probability or required fields, and every report by stage and every
"required from a stage" field I built would have to be redone. The tick list in 3.1 gives the same feeling (you start from
the old stages and choose) without that risk. The cost: renaming a stage in one group does not rename it in the others.

## 5. Phases (approve each one)

| Phase | What | Size |
|---|---|---|
| C1 Rules (backend) | A campaign always has a group (campaigns with none get the standard group; migration 0051, one additive step). A lead with a campaign must be in its campaign's group (a clear message otherwise). Changing campaign checks the group; Admin **Move to another campaign** (the move endpoint also takes the campaign). "Make a group from chosen stages" in one call. A group in use by a campaign cannot be archived or deleted. Campaign shows its group, its stage count and how many campaigns share it. Health notes for old mismatches. | small to medium |
| C2 Screens (frontend) | Campaign form section and Edit stages; lead form (campaign decides stages, pipeline box hidden); lead page Move to another campaign; the wording change (D1). | medium |
| C3 Finish | Reports and Dashboard by campaign, bulk upload / Sheets / website follow the campaign, demo data (each demo campaign with its own group), docs, browser tests. | small |

## 6. Decisions (my defaults, tell me if one is wrong)

| # | Decision | Default |
|---|---|---|
| D1 | Word on screen | **Stage group** instead of Pipeline |
| D2 | Same stages in two campaigns | They may **share** one group; "Make its own copy" is one click |
| D3 | A lead with a campaign | Stays in its campaign's group; only Admin moves it to another campaign (with a reason) |
| D4 | Who makes or edits a group's stages | **Admin** (as today); anyone who can edit a campaign may choose an existing group |
| D5 | Lead with no campaign | Standard group, or the course's group on the website (as today) |
| D6 | Old leads that do not match their campaign | Left alone, listed in the health panel, never blocked |
| D7 | Which old stages a new group must keep | Lost, Next Intake and Domestic always; at least one open stage; a warning if it has no converted stage |

## 7. Test scenarios (each becomes an automated test)

1. Campaign with no group gets the standard group in the migration; the migration can be undone.
2. A new lead for a campaign starts in that campaign's group, first stage, with that group's fields.
3. A lead sent with a different group than its campaign is refused with a clear message.
4. Changing a lead to a campaign with the same group works; to a different group is refused for everyone but Admin.
5. Admin Move to another campaign: needs a reason, lands on the first stage, keeps values, writes history, refused after conversion.
6. Make a group from 6 chosen old stages: order kept, rules kept, exit stages always added, a stage of another group is rejected.
7. Two campaigns share a group; editing it shows "used by 2"; Make its own copy leaves the first unchanged.
8. A group used by a campaign cannot be archived or deleted.
9. Old mismatched leads can still be edited; the health panel lists them.
10. A restricted person only sees groups they are allowed; the campaign form offers only those.
11. Bulk upload with a campaign uses the campaign's group; with a mismatching explicit group is refused.
12. Reports by campaign show that group's funnel and numbers.
13. Every old test still passes; every new route has a permission test; browser test: Admin makes a campaign with its own
    stages, a rep adds a lead and sees only those stages, Admin moves it to another campaign.

## 8. Risks
- Editing a shared group changes it for every campaign that uses it (banner and one-click copy cover it).
- Leads can no longer be put in any group by hand when they have a campaign (this is the point, but your team will notice).
- One additive migration on the live database; the existing data keeps working because every campaign gets the standard group.
