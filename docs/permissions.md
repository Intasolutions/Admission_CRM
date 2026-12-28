# Roles & permissions

This guide is for administrators. It explains who can do what in the CRM, and how to change it.
Open **Settings → Roles & permissions** in the app (you need *See roles and access* to open
it, and *Manage roles and access* to change anything).

## How access is worked out

Every user has exactly one **role**. A role is a named bundle of **permissions** plus a
**lead access** setting. On top of the role, an administrator can give one person **exceptions**
("Always allow" or "Never allow" a single option):

```
what a person can do = (their role + "always allow" exceptions) − "never allow" exceptions
```

- **Superusers** (Django `is_superuser`) always have every permission and see all leads,
  whatever their role says.
- The **Administrator** role *can't be changed*: it can always do everything and see all leads,
  and it cannot be edited, renamed or deleted.
- **Deactivated** users cannot sign in (and their existing sessions stop working).
- Some options only work together with another (for example *Change the fee amount* needs
  *Edit lead details*). When you turn an option on, anything it needs is turned on for you.
  When you turn off an option that others need, the screen asks first and then turns those
  off too.

### Lead access

| Lead access | The role's users can see and work on |
|---|---|
| **All leads** (`all`) | every lead |
| **Their team's leads** (`team`) | leads assigned to them, leads in a campaign they belong to, and leads they created that nobody has been assigned to yet |
| **Only their own leads** (`own`) | leads assigned to them, and leads they created that are still unassigned |
| **No leads** (`none`) | no lead data at all |

Lead access applies everywhere lead data appears: lead lists, the pipeline, follow-ups,
documents, call records, activities, dashboards and reports.

**Which pipelines a person can work in** (Phase 9). Besides lead access, each role can be limited to some pipelines
(**Settings → Roles & Permissions**, field *Pipelines*), and one person can have a personal list that replaces the role's
list (**Settings → Users**; needs *Roles and permissions* management). An empty list means every pipeline. Admin is never
limited. Someone limited to a pipeline sees only its leads everywhere (lists, board, follow-ups, documents, reports, the
shared Sales queue), is offered only its stages and pipelines in forms, and cannot start a lead in another pipeline.

Leads in **Lost / Next-intake / Domestic** stages are hidden from users without
*Work on lost and next-intake leads* (`leads.view_closed`), even if their lead access covers them.

### Contact masking

Users without *See phone numbers and emails* (`leads.view_contact`) see masked contact details:
phone `••••••1234` (last four digits) and e-mail `a•••@domain.com`. They cannot search by
phone or e-mail, CSV exports they make are masked too, and they can never overwrite a
lead's phone or e-mail.

## Built-in roles

These are created on upgrade and reproduce what each role could do before roles became
configurable. All except *Developer* are **built-in roles**: they can be edited (except
Administrator) but not deleted.

| Role | Lead access | Summary |
|---|---|---|
| **Administrator** (`admin`) | all | everything (can't be changed) |
| **Manager** (`manager`) | all | everything except: campaigns (`campaigns.*`), users (`users.*`), roles (`roles.*`) and settings (`settings.*`) |
| **Sales Rep** (`sales`) | team | dashboard; view / create / edit leads, move stages, edit deal value, see contact details, bulk actions; pipeline; activities (incl. delete); follow-ups (incl. delete); view & upload documents; view & log calls; reports; own tasks (create, edit, delete, assign to others) |
| **Agent** (`agent`) | team | same as Sales Rep |
| **Marketer** (`marketer`) | all | read-only: dashboard, leads (contact masked), pipeline, campaigns, reports, marketing analytics; own tasks |
| **Developer** (`developer`) | all | read-only: dashboard, leads (contact masked), pipeline, activities, reports, audit & workflow logs; own tasks. Not a built-in role — edit or delete it freely |

Changes made by the upgrade:

- The old "LST agent" tick box became a personal "always allow" exception for
  `leads.view_closed` and `reports.lost`.
- Marketers used to see only leads that had age / place / qualification filled in; they
  now see all leads (except closed ones), with phone and e-mail masked.
- Developers used to have no lead access; they now have the read-only role above.
- Moving a lead to another campaign needs *Assign leads to people* (`leads.assign`) as
  well as *Edit lead details*, because the campaign decides which team works the lead.
  Managers keep this ability; reps still cannot do it.
- Deleting entries of a lead's audit trail is now for superusers only.
- The old per-user "module permissions" matrix (which was never enforced) was removed.

## Guard rails

The system refuses (with an explanation) any change that would:

- edit, rename or delete the **Administrator** role;
- delete a **built-in** role; delete a custom role that still has users without choosing
  another role to move them to;
- change **your own** role, exceptions or active status (ask another administrator);
- leave **no active user** who can manage roles (`roles.manage`; superusers count);
- use a permission code that does not exist.

Every change to roles, role assignments, exceptions and activation is recorded in the
**audit log** (Roles & permissions → Audit), with who did it, when, and what changed.

## Stage kinds

Every lead stage has a **kind**. The business rules follow the kind, never the stage's
name, so stages can be renamed or translated freely.

| Kind | Meaning and rules |
|---|---|
| **Open** (`open`) | a normal pipeline step. Without *Skip stage rules*, users can only move a lead to the next stage (by order) and must first upload a call record or document for the current stage |
| **Won / Enrolled** (`won`) | counts as won in the win rate and is excluded from the archive |
| **Lost** (`lost`) | exit stage: a reason is required; pending follow-ups are deleted; the lead is hidden from users without `leads.view_closed`, who also cannot add follow-ups to it |
| **Next intake** (`next_intake`) | exit stage, same rules as Lost |
| **Domestic** (`domestic`) | exit stage: a reason is required; hidden from users without `leads.view_closed` |

Exit stages (Lost, Next intake, Domestic) can always be chosen regardless of the
sequential order. Set a stage's kind under **Settings → Pipeline Stages**
(`settings.stages`). On upgrade, kinds were set from the old name rules: names containing
"lost" → Lost, "intake" → Next intake, "domestic" → Domestic, "won" or probability 100 → Won.

## Permission catalog

⚠ = shown with a red warning on screen; think twice before allowing it.

| Option | What it allows | Needs | |
|---|---|---|---|
| **See the dashboard** (`dashboard.view`) | Open the home screen with lead counts, follow-ups and charts. |  |  |
| **See leads** (`leads.view`) | Open the leads list and lead pages. Which leads they see is set by the role's lead access. |  |  |
| **Add new leads** (`leads.create`) | Create a lead by hand. | *See leads* |  |
| **Edit lead details** (`leads.edit`) | Change a lead's name, course, place and other details. | *See leads* |  |
| **Delete leads** (`leads.delete`) | Permanently remove a lead and its history. | *See leads* | ⚠ |
| **Assign leads to people** (`leads.assign`) | Choose or change who handles a lead, and move a lead to another campaign. | *See leads* |  |
| **Move leads to another stage** (`leads.change_stage`) | Update a lead's stage, for example from New to Contacted. | *See leads* |  |
| **Skip stage rules** (`leads.skip_stage_rules`) | Move a lead to any stage without following the stage order or uploading proof first. | *Move leads to another stage* | ⚠ |
| **Move a lead to another pipeline or campaign, and change a campaign's pipeline** (`leads.change_pipeline`) | Move a lead without a campaign to another pipeline, move a lead to another campaign (it goes into that campaign's pipeline), or change the pipeline of a whole campaign (its leads move along; a preview shows the numbers first). The lead lands on the stage with the same name, else the first stage. The reason is saved in each lead's history. Converted leads never move. | *Move leads to another stage* | ⚠ |
| **Change the fee amount** (`leads.edit_deal_value`) | Edit the fee or deal amount recorded for a lead. | *Edit lead details* |  |
| **See phone numbers and emails** (`leads.view_contact`) | Without this, contact details are partly hidden (like ••••••1234) and calling or WhatsApp is not available. | *See leads* |  |
| **Work on lost and next-intake leads** (`leads.view_closed`) | See leads marked Lost, Next intake or Domestic, and bring them back into the pipeline. | *See leads* |  |
| **Update many leads at once** (`leads.bulk_actions`) | Select several leads and change their stage or owner together. | *See leads* |  |
| **Import leads** (`leads.import`) | Bring in leads from a spreadsheet (**Bulk Upload**) or Google Sheets. Updating leads that are already in the CRM from a file is for Admin only. | *Add new leads* |  |
| **Download leads** (`leads.export`) | Save the lead list as a spreadsheet file. | *See leads* | ⚠ |
| **See the pipeline board** (`pipeline.view`) | Open the board view of leads grouped by stage. | *See leads* |  |
| **See a lead's history** (`activities.view`) | Read notes and past actions on a lead. | *See leads* |  |
| **Add notes** (`activities.create`) | Write notes and record what was done with a lead. | *See a lead's history* |  |
| **Delete notes** (`activities.delete`) | Remove entries from a lead's history. | *See a lead's history* | ⚠ |
| **See follow-ups** (`reminders.view`) | See scheduled follow-ups and reminders. | *See leads* |  |
| **Schedule follow-ups** (`reminders.manage`) | Create and change follow-up reminders. | *See follow-ups* |  |
| **Delete follow-ups** (`reminders.delete`) | Remove scheduled follow-ups. | *See follow-ups* |  |
| **See and download documents** (`documents.view`) | Open files attached to a lead. | *See leads* |  |
| **Upload documents** (`documents.upload`) | Attach files such as certificates or call screenshots. | *See and download documents* |  |
| **Delete documents** (`documents.delete`) | Remove files attached to a lead. | *See and download documents* | ⚠ |
| **See call records** (`calls.view`) | See logged calls and recordings. | *See leads* |  |
| **Log calls** (`calls.log`) | Record a call made to a lead. | *See call records* |  |
| **Edit or delete call records** (`calls.delete`) | Change or remove logged calls. | *See call records* | ⚠ |
| **See their own tasks** (`tasks.view`) | See tasks given to them or created by them. |  |  |
| **See everyone's tasks** (`tasks.view_all`) | See the whole team's tasks and workload. | *See their own tasks* |  |
| **Create tasks** (`tasks.create`) | Add new tasks. | *See their own tasks* |  |
| **Give tasks to other people** (`tasks.assign_others`) | Without this, they can only create tasks for themselves. | *Create tasks* |  |
| **Update tasks** (`tasks.edit`) | Change the status, notes and due date of tasks. | *See their own tasks* |  |
| **Delete tasks** (`tasks.delete`) | Remove tasks. | *See their own tasks* |  |
| **Run the daily task sync** (`tasks.daily_sync`) | Move the whole team's unfinished tasks to the next day. | *See everyone's tasks* |  |
| **See campaigns** (`campaigns.view`) | Open the campaigns page. |  |  |
| **Create campaigns** (`campaigns.create`) | Start a new campaign. | *See campaigns* |  |
| **Edit campaigns** (`campaigns.edit`) | Change campaign details, budget and team members. | *See campaigns* |  |
| **Delete campaigns** (`campaigns.delete`) | Remove a campaign that has no leads (one with leads is refused: mark it Completed). | *See campaigns* | ⚠ |
| **See reports** (`reports.view`) | Open reports with stage, source and counsellor rankings. |  |  |
| **See marketing analytics** (`reports.marketing`) | Open the **Marketing Analytics** screen (age, place and qualification of leads). |  |  |
| **See the lost & next-intake report** (`reports.lost`) | Open the report of lost and next-intake leads. | *Work on lost and next-intake leads* |  |
| **See change history** (`audit.view`) | See who changed what on a lead, and what automations did. |  |  |
| **See the user list** (`users.view`) | Open the users page. |  |  |
| **Add users** (`users.create`) | Create accounts for new staff. | *See the user list* |  |
| **Edit users** (`users.edit`) | Change user details, reset passwords, and turn accounts on or off. | *See the user list* | ⚠ |
| **Delete users** (`users.delete`) | Remove staff accounts. | *See the user list* | ⚠ |
| **See roles and access** (`roles.view`) | Open this page without being able to change anything. |  |  |
| **Manage roles and access** (`roles.manage`) | Create and change roles, give people roles, and set personal exceptions. | *See roles and access* | ⚠ |
| **Manage pipeline stages** (`settings.stages`) | Add, rename and reorder stages, and use the Stage library (search it, add its stages to a pipeline, change it, and update pipelines together). |  |  |
| **Manage custom fields** (`settings.custom_fields`) | Add extra fields to lead records. |  |  |
| **Manage automations** (`settings.workflows`) | Set up automatic actions, such as assigning or notifying. |  |  |
| **Manage integrations** (`settings.integrations`) | Connect Google Sheets and other tools. |  | ⚠ |

Everyone signed in can read the stage list, custom fields and the permission catalog.
The user list (names and roles only) is available to anyone who needs it for a picker or
report: holders of `users.view`, `leads.assign`, `tasks.assign_others`, `tasks.view_all`,
`campaigns.create`, `campaigns.edit` or `reports.view`.

## For developers

- The catalog lives in `backend/leads/rbac.py` (single source of truth). Every API view
  declares `perm_map = {action: code | [codes] | AnyOf(...)}` checked by
  `leads.permissions.HasPerm`; an action missing from the map is refused. A test fails if a
  viewset action has no entry.
- Use `has_perm(user, code)`, `lead_scope_q(user)` and `can_work_on_lead(user, lead)` from
  `leads.rbac`; never compare role keys or stage names. Effective permissions are cached on
  the user object for one request.
- API: `GET rbac/catalog/`, `roles/` (+ `clone/`, `users/`, `assign/`,
  `DELETE ?reassign_to=`), `GET|PATCH rbac/matrix/`, `GET rbac/audit/`,
  `GET users/{id}/effective_permissions/`, `GET users/me/` (includes `permissions`,
  `lead_scope`, `role`, `role_name`, `role_color`, `is_superuser`).


## Pipelines, Lost Vault and proof (Phase 1)

### Team pipelines
Every stage has a **team**: *Sales*, *Paperwork* or *Not tied to a team*. Every role has a
**team pipeline** setting next to its lead access:

| Role setting | They can work leads in |
|---|---|
| **Every team** (default for all older roles, so nothing changed on upgrade) | any stage |
| **Sales team only** | Sales stages and stages not tied to a team |
| **Paperwork team only** | Paperwork stages and stages not tied to a team |

A stage of type **Handoff to Paperwork** belongs to the Paperwork team. The moment a lead enters it,
the Sales owner is released, a handoff record is written, and Sales-only roles lose access to the
lead everywhere (lists, search, board, documents, calls, history, direct links). Only an Admin can
send a lead back from Paperwork to Sales. A stage of type **Class started (closed)** locks the lead:
only an Admin can still change it.

### Lost leads
- Marking a lead **Lost** needs a reason from the standard list (**Settings → Lost reasons**; "Other" needs a note) **and** proof.
- Lost leads disappear from every non-Admin view, including their documents, calls, notes and follow-ups.
- The **Lost Vault** (`vault.view`) lists them for Admin; **Restore** (`vault.restore`) needs a stage and a written reason and is recorded in the lead's history.

### Proof
Changing a stage or setting/changing a follow-up date needs fresh proof: a **call recording** (mp3, wav, m4a, ogg)
or a **proof file** (jpg, png, pdf). Other documents can still be uploaded but do not open the gate, and 10th/12th certificates
never count as proof. One upload approves one change. The lead history shows which files approved each change.

### Certificates
10th / 12th certificates are only listed and downloadable with *See 10th and 12th certificates*
(`documents.view_certificates`): Paperwork and Admin by default.

### New built-in roles
| Role | Lead access | Team | Notes |
|---|---|---|---|
| **Paperwork Team** (`paperwork`) | all | Paperwork only | Sales Rep-like rights plus certificates |
| **Finance Team** (`finance`) | none | every | Payment screens come in a later phase |
| **B2B Partner** (`b2b_partner`) | none | every | *External*: portal only |
| **Student** (`student`) | none | every | *External*: portal only |

**External roles** can never use the staff screens or APIs; only portal endpoints that opt in can serve them.

### New permissions
`vault.view`, `vault.restore`, `documents.view_certificates`, `settings.lost_reasons` (Administrator only by default).

## Incentives and Finance (Phase 3)
| Permission | Who has it by default | What it allows |
|---|---|---|
| `incentives.view_own` | Everyone on staff | See My Earnings (own shares and payments) |
| `incentives.view_all` | Administrator | Master totals and the Incentives page |
| `incentives.configure` | Administrator | Course amounts and split rules (each save makes a new version) |
| `incentives.allocate` | Administrator | Decide who earns a shared Sales/Paperwork share |
| `finance.settle` | Finance, Administrator | Mark a person as paid (balance returns to zero) |
| `finance.view_ledger` | Finance, Administrator | Payment history and statements |

Paid records are permanent: they cannot be edited or deleted, and a lead or user with paid records cannot be deleted.

## Catalog and public website (Phase 4)
| Permission | Who has it by default | What it allows |
|---|---|---|
| `catalog.manage` | Administrator | Add, edit, publish and archive colleges, courses, intakes and brochures |

The public website (`/site`) and its API (`/api/public/`) need no login and show only items marked **Active**. They never show commission amounts, split rules, staff names or lead data.

## Student accounts and closing the admission (Phase 6)
| Permission | Who has it by default | What it allows |
|---|---|---|
| `students.manage` | Paperwork, Administrator | Create a student's login (username = their phone number; the password is typed in or generated and shown once) |
| `students.confirm_class_start` | Paperwork, Administrator | Confirm that classes have started. Needs a PDF/JPG/PNG proof, moves the lead to the closed stage and locks it for everyone except Admin |

Writing the "what to do next" note a student sees needs only `leads.edit`. The student sees the note read-only.

## Dashboards and reports (Phase 7)
No new permission was added. Each number is worked out on the server **inside the same visibility rule as the lead list**, so nobody sees a total that includes leads they cannot open.

| Endpoint | Permission | What it returns |
|---|---|---|
| `GET /api/dashboard/overview/` | `dashboard.view` | Counts for the signed-in person: leads in view, open, converted, shared queue, own open leads, by stage. Extra blocks appear only with the matching permission: follow-ups (`reminders.view`), own earnings (`incentives.view_own`), money (`incentives.view_all`), team workload (`reports.view` and see-all scope), partner referrals (Admin only) |
| `GET /api/reports/funnel/?pipeline=sales` (or `paperwork`) | `reports.view` | How many leads reached each stage; scoped to the leads the person can see |
| `GET /api/reports/sources/` | `reports.view` | Leads, converted and conversion rate per source |
| `GET /api/reports/lost-reasons/` | `reports.lost` | Lost leads per reason (Admin and Manager; Lost leads are hidden from everyone else) |
| `GET /api/reports/payouts/` | `finance.view_ledger` | Money paid per month and per person (Finance and Admin) |
| `GET /api/reports/evidence/?days=` | `audit.view` | Which people made stage changes without proof. It names people, so it is limited to Admin and Manager |

The dashboard is picked by what the person can do, not by role name: Admin and Manager get the company overview, Sales and Paperwork their own work and queue, Marketer their own leads and earnings, Finance the payments overview, and Partners a summary on their referrals page.

**Route sweep (`PermissionSweepTests`):** the test reads the real URL table. Anonymous callers must get 401 on every route except the declared public ones; a role with no permissions must get 403 except a short declared list of pick-lists; partners and students may reach only their own portal. A new route that breaks one of these rules fails the build until its rule is written down.

## Sales mobile app (Phase 12)
One new permission, **`targets.manage`** (Set sales targets): Admin has it; any other role gets it only through Roles & Permissions. Everything else the app does uses the permissions that already exist (the app is only another screen on the same API).

| Endpoint | Permission | What it returns |
|---|---|---|
| `GET /api/my-day/` | `leads.view` | The signed-in person's overdue and due-today follow-ups (only those on leads they may still open; phone numbers masked without `leads.view_contact`), leads assigned to them that nobody has called yet, the shared Sales queue size, calls logged today and progress against their targets |
| `GET /api/recent-calls/` | `activities.view` (`?team=1` also needs `reports.view` and the see-all lead scope) | The latest 50 calls the person logged, on leads they may still open (phone numbers masked without `leads.view_contact`), and today's calls, answered calls and talk time. `?team=1` lists everybody's. Call details (direction, answered, talk time, outcome) are saved through `/api/activities/` with `activities.create`; they are typed in by hand and are never proof for a stage change |
| `GET /api/team-activity/` | `reports.view` and the see-all lead scope | One row per active sales person (open leads, untouched leads, overdue follow-ups, calls today, follow-ups set today, hand-overs this month, target progress) and how long the oldest unclaimed lead has waited |
| `GET /api/team-report/`, `/api/team-report/<person>/` | `reports.view` and the see-all lead scope | A month of the team and of one counsellor: enquiries, admissions against target, calls, answered, talk time, pipeline by stage, longest calls |
| `/api/call-lists/` | `leads.view` to use your own; `calllists.manage` to make, see all and delete | A named list of leads for one person. It only ever holds leads that person may open and never changes who owns them. Logging a call ticks the lead off |
| `/api/leads/{id}/application/` | `leads.view` to read, `activities.create` to make the link or fill it in | The application form of an enquiry. The public form `/api/public/application/{token}/` needs no login, shows only the first name and course, and can be sent once |
| `GET /api/courses/{id}/guide/` | `leads.view` | The counsellor's course guide. Writing it needs `catalog.manage`; the website never shows it |
| `/api/leads/{id}/admission/` | `leads.view` to read, `admissions.create` to admit | Admission number, batch, agreed fee, first payment. A fee other than the course fee needs `admissions.discount` and a reason. Never moves a stage or pays a commission |
| `/api/admissions/`, `/api/admissions/{id}/payments/`, `/api/payments/{id}/cancel/` | `fees.collect` | Balances, further payments, cancelling a wrong one (kept on record) |
| `/api/batches/` | `leads.view` to read, `catalog.manage` to change | Batches of a course |
| `POST /api/match-phones/` | `leads.view_contact` | Which of the given numbers belong to leads the person may open (used with the phone's call log) |
| `/api/sales-targets/` | `targets.manage` | Admin's daily / weekly / monthly targets: calls logged, follow-ups set, leads handed to Paperwork. A target with no person is the default for everybody without a personal one. A target only measures; it never blocks or changes a lead |

## Outside users: partners and students (Phase 5 and 6)
Roles flagged *external* (B2B Partner, Student) never use the staff app or any staff API. The only staff endpoint they may call is `GET /api/users/me/` (their own profile). Each portal has its own API (`/api/partner/`, `/api/student/`) with its own strict serializers. A staff member who types `/partner` sees "Access denied".

**What a student sees** (`GET /api/student/me/`): their name, their course and college, the seven-step journey, the "what to do next" note and the brochures of their own course and college. Never: other people's phone numbers, staff names, internal notes, Lost reasons or any money. A student whose lead is Lost, Next Intake or Domestic sees only "Please contact your counselor for the next steps." Deleting the lead switches the login off.

**A lead stays linked to its campaign's pipeline (Phase 10).** A lead with a campaign is always in the pipeline its campaign is connected to; nobody can put it in another pipeline by editing it, and a lead can only get a campaign that uses its own pipeline (`leads.assign` as before). Moving a lead to a campaign of another pipeline, or changing a campaign's pipeline, is the Admin-only permission above. Choosing a pipeline for a campaign that has no leads needs only `campaigns.edit` (and access to that pipeline); making a pipeline from chosen stages needs `settings.stages`.

**The Stage library (Phase 11).** Every route of the library needs `settings.stages` (Admin by default): `/api/stage-library/` (search, add, edit, archive, delete when unused), `stage-library/{id}/update_pipelines/` (the preview and the update), `pipelines/{id}/add_stage/` and `stages/{id}/unlink_library/`. Everyone else gets 403 (401 when signed out). Reading stages for the board and the forms is unchanged. A person limited to some pipelines only sees, and can only update, the copies in the pipelines they may use. An update changes only the colour, the words partners and students see, the student step and (when ticked) the name of a copy, never its type, team, order or forecast %.
