# Plan: a stage library you can search, add from, and share across pipelines (BUILT 18 Dec 2026 in three steps L1 to L3, waiting for the owner to test)

Written for the owner. Same working rules as before: phase by phase, you approve each phase, every old test stays green,
`docs/PROGRESS.md` is updated at the end of each phase. **Built on 18 Dec 2026 (L1 backend, L2 screens, L3 demo data and docs);
what changed from this plan while building is in section 8 at the end.**

You asked: **the stages should be searchable and addable, you should be able to get a preset, and stages can be shared across
pipelines.** Your three answers (18 Dec 2026) are built into this plan:

1. **Sharing = linked copies.** Every pipeline keeps its own copy of a stage, and each copy remembers the library stage it came from.
2. **Preset = single stages.** A searchable library of single stages. (No ready-made sets for now.)
3. **Updates = only when Admin presses "Update pipelines"**, after a preview. Nothing changes by itself.

This plan sits on top of Phase 10 (a campaign is connected to a pipeline and the pipeline has the stages).

## 1. Where stages are today

- Every stage belongs to **one** pipeline. "Counselling Done" in Admissions and "Counselling Done" in Short Diploma are two
  separate records that happen to have the same name.
- To add a stage you open **Settings > Pipelines > a pipeline > Stages > Add Stage** and fill in the whole form again
  (name, colour, type, team, forecast %, words for partners and students).
- The only way to reuse stages is **Copy a pipeline**, or the campaign form's "make a new pipeline from the old stages".
  Both take stages from **one** pipeline only. There is no search and no list of "all the stages we have".
- Nothing tells you where a stage is used, and fixing a colour or a word means opening every pipeline.

## 2. The idea: one **Stage library**, and pipelines use linked copies of its stages

```
 Stage library              Pipelines (each keeps its own order, forecast %, rules)
 -------------              -------------------------------------------------------
 [Counselling Done]  --->   Admissions      (4th stage, 60 %)
   used in 3                Short Diploma   (3rd stage, 40 %)
                            Weekend Batch   (2nd stage, 50 %)
```

Why linked copies and not one single record: a lead sits in a stage, and its order, forecast %, "required from this stage"
fields, team access and reports all depend on that stage **inside one pipeline**. Keeping one copy per pipeline leaves all of
that exactly as it is (and all 561 backend and 144 browser tests green). The link adds the missing part: the library, the
search, "used in N pipelines" and "update them together".

### 2.1 The Stage library screen (Settings > Stage library, Admin)

- A **search box** (type "coun" and see Counselling Done, Counselling Booked, ...). It searches the name and the words partners
  and students see. Filters: type (open, converted, lost...), team (Sales, Paperwork), "not used anywhere".
- Each row: colour dot, name, type, team, **"used in 3 pipelines"** (click to see which, and how many leads sit in it), and a
  small note "2 copies look different" when a pipeline's copy has another colour or wording.
- **Add stage** (the same form as today, with a plain tick: "Also add it to a pipeline now" and a pipeline choice).
- **Edit** a library stage, and **Update pipelines** (see 2.4).
- **Archive** (hide it from search; the copies already in pipelines keep working). A library stage that is not used anywhere
  can also be deleted.

### 2.2 Adding a stage to a pipeline (the Stages tab of a pipeline)

The **Add Stage** button becomes a search-as-you-type box: "Search the library, or type a new stage".

- Results show name, type, team, and "used in 3 pipelines". Stages already in this pipeline are greyed out ("already here").
- Click a result: it is added to this pipeline, **before the Lost / Next Intake / Domestic stages**, with the library's colour,
  type, team, forecast % (the library value is only a suggestion; you can change it here) and wording. You can rename it before
  adding ("First call" instead of "Contacted"); the link stays.
- If nothing matches, the last line is **Create "xyz" as a new stage**. It opens the same form as today and, by default, also
  puts the new stage in the library (a tick you can remove for a one-off stage).
- Reordering, editing and deleting a pipeline's stage work as today. A stage that has leads still cannot be deleted.
- On a stage that came from the library the edit form shows "From the library: Counselling Done (used in 3 pipelines)" and a
  small **Stop following the library** link (the copy then stands on its own).

### 2.3 Making a new pipeline from the library

- **Campaign form** > "Make a new pipeline from the old stages" keeps the tick list of one source pipeline (tick, reorder,
  rename) and gets an **Add a stage from the library** search under it. So one new pipeline can take stages from the library
  that are not in the source pipeline.
- **Settings > Pipelines > New pipeline** gets the same: a new pipeline starts with the three exit stages (Lost, Next Intake,
  Domestic, which the rules always need) and you search and add the rest. Today a new pipeline starts with **no stages at all**
  and the health check warns until you type every stage by hand.
- Until a new pipeline has an open stage its health check keeps warning, as it does today for an empty pipeline. The campaign
  form still refuses to make a pipeline without an open stage.

### 2.4 Updating pipelines together (your answer: only when Admin presses Update)

1. Admin edits a library stage (for example the colour, or the words partners see) and saves. **Nothing changes in any pipeline.**
2. The library row now says "3 copies look different". Admin presses **Update pipelines**.
3. A **preview** lists every pipeline copy that differs: pipeline, the stage name there, what would change (old value to new
   value), and how many leads sit in it. Each row has a tick. Rows where the pipeline owner has clearly chosen their own wording
   are un-ticked.
4. Admin confirms; the ticked copies are updated in one step (all or nothing).

What an update can change, and what it can never change:

| Can be updated | Never changed by an update (set per pipeline) |
|---|---|
| Colour; words partners see; words students see; student tracker step | Type (open, converted, lost...): it drives the rules |
| Name (un-ticked by default, because renaming per pipeline is normal) | Team (Sales / Paperwork): it drives who sees the lead |
| | Order, forecast %, "required from this stage" fields |

Changing the type or team of a **library** stage only affects stages added to pipelines from then on (the screen says so). No
lead changes stage in an update, so no lead history is written. Updating needs the same permission as managing stages
(`settings.stages`, Admin by default).

### 2.5 What happens to the stages you already have (one automatic step when this goes live)

The stages that exist today are put into the library, so the library is not empty on day one:

- A stage with the same name, type and team in several pipelines (for example the three exit stages, which every pipeline has)
  becomes **one** library stage, and every pipeline copy is linked to it.
- Every other stage becomes its own library stage, linked to the one pipeline copy.
- Nothing about any lead, stage, order, forecast or field rule changes. The step can be undone (the links are dropped, the
  library is emptied) and runs again safely.
- **Copy a pipeline** and the campaign's **make a new pipeline** keep working; the new copies are linked to the same library
  stages as their source.

### 2.6 What does not change

- A lead, a stage in a pipeline, order, forecast, the field rules, team access, who can see which pipeline, the board and all
  reports. A stage still belongs to exactly one pipeline.
- Who can do what: managing the library and updating pipelines is `settings.stages` (Admin). Everybody who can read stages
  still reads them as before. The campaign form's "make a new pipeline" still needs `settings.stages`.

## 3. What I will not do (and why)

| Not doing | Why |
|---|---|
| One stage record really used by several pipelines | You chose linked copies. A truly shared record would make a rename or a type change hit every board, every report and every lead at once, and it needs order, forecast and field rules to be rewritten per pipeline |
| Ready-made **sets** of stages ("Standard admissions") | You chose single stages only. A pipeline's **Copy** already gives a whole set; sets can be a later add-on without changing this design |
| Updating pipelines automatically when the library changes | You chose "only when Admin presses Update" |
| Pushing the **type** or **team** of a stage to pipelines | They decide the business rules (who works the lead, when proof is needed, what counts as converted). Changing them stays a per-pipeline decision |
| Deleting a library stage that pipelines use | It is archived instead; the copies keep working |

## 4. Phases (approve each one)

| Phase | What | Size |
|---|---|---|
| L1 Library (backend) | New library model, a link on every pipeline stage, one automatic step that fills the library from today's stages (additive, reversible), the library API (list with search and filters, add, edit, archive, delete when unused, "used in"), add-from-library to a pipeline, "Stop following", the update preview and the update itself, new pipelines and copies linked to the library, `docs/permissions.md` | Medium |
| L2 Screens (frontend) | Stage library screen, the search-and-add box on a pipeline's Stages tab, the library search inside the campaign form and the New pipeline dialog, the update preview dialog, plain wording everywhere | Medium |
| L3 Finish | Demo data (a library with a few unused stages, one pipeline whose copy differs on purpose), operating guide, `docs/permissions.md`, roadmap and progress, browser tests | Small |

One branch per phase, stacked, one additive reversible migration.

## 5. Decisions

| # | Decision | Answer |
|---|---|---|
| D1 | What "shared" means | **Decided by you:** linked copies (each pipeline keeps its own stage, linked to a library stage) |
| D2 | What "preset" means | **Decided by you:** single stages in a searchable library; no ready-made sets for now |
| D3 | When a library change reaches pipelines | **Decided by you:** only when Admin presses Update pipelines, after a preview |
| D4 | Word on screen | **Stage library** (a stage is still a "stage"; a pipeline is still a "pipeline") (my default) |
| D5 | What an update may change | Colour, words for partners and students, student tracker step, and the name only when ticked; never type, team, order or forecast % (my default) |
| D6 | Who manages the library | Same permission as stages today, `settings.stages` (Admin) (my default) |
| D7 | A library stage that pipelines use | Archive, never delete; an unused one can be deleted (my default) |
| D8 | Two library stages with the same name | Refused ("already in the library", the search shows it), so people do not make duplicates (my default) |
| D9 | The forecast % of a library stage | A suggestion only; each pipeline sets its own (my default) |
| D10 | Same library stage twice in one pipeline | Refused; a pipeline's stage names stay unique (my default) |

## 6. Test scenarios (each becomes an automated test)

1. The automatic step fills the library from today's stages; the three exit stages that every pipeline has become one library
   stage each, linked to every pipeline; no lead, stage, order or field rule changes; it can be undone and run again.
2. Searching "coun" finds Counselling stages by name and by partner/student wording, case-insensitively; starts-with matches come
   first; filters by type and team; "not used anywhere"; archived stages are hidden unless asked for.
3. Each library row says which pipelines use it, the stage's name there and the number of leads in it, with a small, fixed number
   of queries however many stages there are.
4. Adding a library stage to a pipeline puts it before the exit stages with the library's values; the forecast % can be changed
   on the way; renaming on the way keeps the link.
5. The same library stage cannot be added twice to a pipeline; a name that already exists in the pipeline is refused with a clear
   message; an archived library stage cannot be added.
6. "Create new" makes the stage in the pipeline and, by default, in the library; with the tick removed it stays a one-off; a
   name that is already in the library is refused and points to the existing one.
7. Editing a library stage changes nothing in any pipeline; the library row shows how many copies differ.
8. The update preview lists every differing copy with old and new value and the number of leads in it; it changes nothing.
9. Confirming the update changes only the ticked copies and only colour, wording, student step and (if ticked) the name; type,
   team, order and forecast % are never touched; all or nothing if one copy fails.
10. Changing a library stage's type or team does not touch any existing copy; a stage added afterwards gets the new values.
11. "Stop following the library" unlinks one copy only; the library's "used in" count goes down; the stage is unchanged.
12. Archiving a used library stage keeps every copy working and hides it from search; deleting one that pipelines use is refused;
    deleting an unused one works.
13. A new pipeline made from the library starts with the three exit stages (linked), its health check warns until it has an open
    stage, and the campaign form still refuses to make a pipeline without one.
14. A pipeline made with the campaign form from ticked stages plus library stages keeps the order and names, links every stage,
    and still copies the fields (a field required from a left-out stage becomes optional, as today).
15. Copy a pipeline links the copies to the same library stages as the source.
16. Everything above needs `settings.stages`; a Sales rep, a Manager without it, Finance, a partner and a student get 403 on every
    new route; reading stages (the board, forms) works as before for everyone who could read them.
17. A person limited to some pipelines cannot see or update copies in pipelines they cannot use (the preview names only the
    pipelines they may use, and an update never touches the others).
18. Old tests stay green; `makemigrations --check` is clean; the browser tests of Phases 1 to 10 pass.

## 7. Risks

| Risk | What I do about it |
|---|---|
| The library fills with near-duplicates ("Counselling", "Counselling Done", "Counselled") | The search shows them before anyone creates a new one; same-name stages are refused; "not used anywhere" and Archive keep it tidy |
| "Used in 3" and an update surprise someone | Nothing is ever pushed without a preview and a confirm; type and team are never pushed |
| A renamed copy still counts as the library stage | The row shows the name used in each pipeline; **Stop following the library** unlinks it |
| The automatic step guesses wrong when it groups today's stages | It only merges stages with the same name, type and team; everything else stays separate; it can be undone |
| Slow search or "used in" counts with many stages | Counts come from one query; the list is capped at 500 rows (see section 8); tested with a large library |

## 8. What was decided while building (18 Dec 2026)

The plan above is what the owner approved. These details were settled during the build; none of them changes an answer the owner gave.

- **Where an added stage lands.** An open stage goes after the pipeline's last open stage; a converted or other non-exit stage goes after the last non-exit stage (so before Lost / Next Intake / Domestic); a Lost / Next Intake / Domestic stage goes at the very end. Later stages move down by one.
- **The library list is a capped list, not paged.** `GET /api/stage-library/` returns at most 500 rows, with the search narrowing it. (Section 7 first said "paged".)
- **What counts as the same library stage.** The name (any capitals), the type and the team together. "Counseling Done" for Sales and "Counseling Done" for Paperwork are two library stages. A pipeline holds a library stage once, and its stage names stay unique inside the pipeline.
- **A new pipeline starts with the three exit stages.** A tick in the New pipeline dialog, on by default (`start_with_exit_stages` in the API). Because of that the browser spec for pipelines (`09-pipelines.spec.js`) was adjusted on purpose: two checks now look at the open stages only.
- **What an update can change.** Colour, the words partners see, the words students see, the student step, and the name only when ticked (it is never ticked for you). Never the type, team, order or forecast %. All ticked stages change in one step or none do.
- **What editing a library stage's type or team does.** Only stages added afterwards; the copies already in pipelines keep theirs.
- **Archived and used stages.** An archived library stage cannot be added to a pipeline but the pipelines that have it keep it. A library stage that any pipeline uses cannot be deleted (archive it).
- **People limited to some pipelines** see and update only the copies in pipelines they may use.
- **Demo data.** Every demo stage is linked; three library stages are unused (Campus Visit, Parent Meeting, Scholarship Review); "Counseling Done" was changed after it was copied, so its two copies look different. The live demo gets the same added at the next deploy (`docs/demo-data.md`).
