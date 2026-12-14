# Roles & permissions

This guide is for administrators. It explains who can do what in the CRM, and how to change it.
Open **Settings → Roles & permissions** in the app (you need the *View roles & permissions*
permission to see it, and *Create / edit / delete roles…* to change anything).

## How access is worked out

Every user has exactly one **role**. A role is a named bundle of **permissions** plus a
**lead data scope**. On top of the role, an administrator can give one user **overrides**:

```
effective permissions = (role permissions + granted overrides) − revoked overrides
```

- **Superusers** (Django `is_superuser`) always have every permission and see all leads,
  whatever their role says.
- The **Administrator** role is *locked*: it always has every permission and the `all` scope,
  and it cannot be edited, renamed or deleted.
- **Deactivated** users cannot sign in (and their existing sessions stop working).
- Some permissions *require* others (for example *Edit deal value* requires *Edit lead
  details*). When you save a role or an override, the required permissions are added
  automatically. If a requirement is taken away (for example by a revoke override), every
  permission that depends on it stops working too.

### Lead data scopes

| Scope | The role's users can see and work on |
|---|---|
| **All leads** (`all`) | every lead |
| **Team leads** (`team`) | leads assigned to them, leads in a campaign they belong to, and leads they created that nobody has been assigned to yet |
| **Own leads** (`own`) | leads assigned to them, and leads they created that are still unassigned |
| **No leads** (`none`) | no lead data at all |

The scope applies everywhere lead data appears: lead lists, the pipeline, follow-ups,
documents, call records, activities, dashboards and reports.

Leads in **Lost / Next-intake / Domestic** stages are hidden from users without
*See & revive Lost / Next-intake / Domestic leads* (`leads.view_closed`), even inside their scope.

### Contact masking

Users without *See phone & email* (`leads.view_contact`) see masked contact details:
phone `••••••1234` (last four digits) and e-mail `a•••@domain.com`. They cannot search by
phone or e-mail, CSV exports they make are masked too, and they can never overwrite a
lead's phone or e-mail.

## Built-in roles

These are created on upgrade and reproduce what each role could do before roles became
configurable. All except *Developer* are **system roles**: they can be edited (except
Administrator) but not deleted.

| Role | Scope | Summary |
|---|---|---|
| **Administrator** (`admin`) | all | everything (locked) |
| **Manager** (`manager`) | all | everything except: campaigns (`campaigns.*`), users (`users.*`), roles (`roles.*`) and settings (`settings.*`) |
| **Sales Rep** (`sales`) | team | dashboard; view / create / edit leads, move stages, edit deal value, see contact details, bulk actions; pipeline; activities (incl. delete); follow-ups (incl. delete); view & upload documents; view & log calls; reports; own tasks (create, edit, delete, assign to others) |
| **Agent** (`agent`) | team | same as Sales Rep |
| **Marketer** (`marketer`) | all | read-only: dashboard, leads (contact masked), pipeline, campaigns, reports, marketing analytics; own tasks |
| **Developer** (`developer`) | all | read-only: dashboard, leads (contact masked), pipeline, activities, reports, audit & workflow logs; own tasks. Not a system role — edit or delete it freely |

Changes made by the upgrade:

- The old "LST agent" tick box became a per-user override that grants
  `leads.view_closed` and `reports.lost`.
- Marketers used to see only leads that had age / place / qualification filled in; they
  now see all leads (except closed ones), with phone and e-mail masked.
- Developers used to have no lead access; they now have the read-only role above.
- Moving a lead to another campaign needs *Assign / reassign leads* (`leads.assign`) as
  well as *Edit lead details*, because the campaign decides which team works the lead.
  Managers keep this ability; reps still cannot do it.
- Deleting entries of a lead's audit trail is now for superusers only.
- The old per-user "module permissions" matrix (which was never enforced) was removed.

## Guard rails

The system refuses (with an explanation) any change that would:

- edit, rename or delete the **Administrator** role;
- delete a **system** role; delete a custom role that still has users without choosing
  another role to move them to;
- change **your own** role, overrides or active status (ask another administrator);
- leave **no active user** who can manage roles (`roles.manage`; superusers count);
- use a permission code that does not exist.

Every change to roles, role assignments, overrides and activation is recorded in the
**audit log** (Roles & permissions → Audit), with who did it, when, and what changed.

## Stage kinds

Every lead stage has a **kind**. The business rules follow the kind, never the stage's
name, so stages can be renamed or translated freely.

| Kind | Meaning and rules |
|---|---|
| **Open** (`open`) | a normal pipeline step. Without *Bypass stage rules*, users can only move a lead to the next stage (by order) and must first upload a call record or document for the current stage |
| **Won / Enrolled** (`won`) | counts as won in the win rate and is excluded from the archive |
| **Lost** (`lost`) | exit stage: a reason is required; pending follow-ups are deleted; the lead is hidden from users without `leads.view_closed`, who also cannot add follow-ups to it |
| **Next intake** (`next_intake`) | exit stage, same rules as Lost |
| **Domestic** (`domestic`) | exit stage: a reason is required; hidden from users without `leads.view_closed` |

Exit stages (Lost, Next intake, Domestic) can always be chosen regardless of the
sequential order. Set a stage's kind under **Settings → Lead stages**
(`settings.stages`). On upgrade, kinds were set from the old name rules: names containing
"lost" → Lost, "intake" → Next intake, "domestic" → Domestic, "won" or probability 100 → Won.

## Permission catalog

Danger ⚠ = shown with a red warning; think twice before granting it.

| Code | What it allows | Requires | |
|---|---|---|---|
| `dashboard.view` | View dashboard | | |
| `leads.view` | View leads (within data scope) | | |
| `leads.create` | Create leads (without *assign*, new leads stay unassigned for an admin to assign) | leads.view | |
| `leads.edit` | Edit lead details | leads.view | |
| `leads.delete` | Delete leads (single and bulk) | leads.view | ⚠ |
| `leads.assign` | Assign / reassign leads (owner and campaign) | leads.view | |
| `leads.change_stage` | Move leads between stages | leads.view | |
| `leads.skip_stage_rules` | Bypass stage rules (sequential order + evidence upload; complete follow-ups directly) | leads.change_stage | ⚠ |
| `leads.edit_deal_value` | Edit deal value | leads.edit | |
| `leads.view_contact` | See phone & email (otherwise masked) | leads.view | |
| `leads.view_closed` | See & revive Lost / Next-intake / Domestic leads; follow-ups on them | leads.view | |
| `leads.bulk_actions` | Bulk stage change / assign | leads.view | |
| `leads.import` | Import leads (CSV / Google Sheets) | leads.create | |
| `leads.export` | Export leads to CSV | leads.view | ⚠ |
| `pipeline.view` | View pipeline board | leads.view | |
| `activities.view` | View activity timeline | leads.view | |
| `activities.create` | Add notes / log activities | activities.view | |
| `activities.delete` | Delete activities | activities.view | ⚠ |
| `reminders.view` | View follow-ups | leads.view | |
| `reminders.manage` | Create & edit follow-ups | reminders.view | |
| `reminders.delete` | Delete follow-ups | reminders.view | |
| `documents.view` | View & download documents | leads.view | |
| `documents.upload` | Upload documents / evidence | documents.view | |
| `documents.delete` | Delete (or change) documents | documents.view | ⚠ |
| `calls.view` | View call records | leads.view | |
| `calls.log` | Log calls | calls.view | |
| `calls.delete` | Delete / edit call records | calls.view | ⚠ |
| `tasks.view` | View own tasks | | |
| `tasks.view_all` | View everyone's tasks | tasks.view | |
| `tasks.create` | Create tasks | tasks.view | |
| `tasks.assign_others` | Assign tasks to other users | tasks.create | |
| `tasks.edit` | Edit tasks | tasks.view | |
| `tasks.delete` | Delete tasks | tasks.view | |
| `tasks.daily_sync` | Run daily sync / rollover for everyone | tasks.view_all | |
| `campaigns.view` | View campaigns | | |
| `campaigns.create` | Create campaigns | campaigns.view | |
| `campaigns.edit` | Edit campaigns & members | campaigns.view | |
| `campaigns.delete` | Delete campaigns | campaigns.view | ⚠ |
| `reports.view` | View reports & leaderboard | | |
| `reports.marketing` | View marketing analytics | | |
| `reports.lost` | View lost / next-intake report | leads.view_closed | |
| `audit.view` | View audit & workflow logs | | |
| `users.view` | View user management (incl. e-mails and everyone's effective permissions) | | |
| `users.create` | Create users | users.view | |
| `users.edit` | Edit users, reset passwords, activate/deactivate | users.view | ⚠ |
| `users.delete` | Delete users | users.view | ⚠ |
| `roles.view` | View roles & permissions (and the audit log) | | |
| `roles.manage` | Create / edit / delete roles, assign roles, set user overrides | roles.view | ⚠ |
| `settings.stages` | Manage lead stages (incl. kinds) | | |
| `settings.custom_fields` | Manage custom fields | | |
| `settings.workflows` | Manage workflows | | |
| `settings.integrations` | Manage integrations (holds secrets) | | ⚠ |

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
