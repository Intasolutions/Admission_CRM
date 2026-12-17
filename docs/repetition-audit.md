# Repetition audit (17 Dec 2026)

Done before the page-by-page testing, so nobody tests the same thing twice. Three kinds of repetition were looked for:
duplicate screens, the same numbers shown twice, and copied code.

## 1. Removed now (no behaviour change)

| What was repeated | Where | Now |
|---|---|---|
| `IntegrationModal.jsx`, 300 lines, imported by nothing (its own comment says no provider uses it; `GoogleSheetsModal` replaced it) | `components/` | **deleted** |
| `asList` (turn a paginated or plain API answer into a list), 10 identical copies | 9 pages/components + `api/rbac.js` | one copy: `src/api/lists.js` |
| `EXIT_KINDS` / `CLOSED_KINDS` (which stage kinds are Lost, Next intake, Domestic), 6 copies, one of them written as a `Set` | `LeadModal`, `LeadDetails`, `Leads`, `Pipeline`, `Dashboard`, `NotificationManager` | one copy: `src/constants/stageKinds.js` (same values as `leads/rbac.py`) |
| `FOCUSABLE` (the keyboard-focus selector), 2 identical copies | `Dialog`, RBAC `Drawer` | one copy: `src/components/ui/focusable.js` |

## 2. Looked like repetition, is not

- `labelStyle` (5), `StatusBadge` (2), `COLORS` (3), `STEPS` (2), `fmt` (2): same name, different content.
- Backend `money()` is two different functions (`incentives.py` rounds a `Decimal`; `views_reports.py` formats a string for the screen). Same name only.
- Backend import: both import endpoints already share one engine (`_run_import`). Only the second *screen* repeats (see 3A).
- Google Sheets intake (a webhook) is a different thing from importing a file.
- Roles & Permissions "users access" (per-person permission exceptions) is not the Users screen (accounts).
- Lost Vault (Admin, proof, restore) and Lost & Next Intake (managers, also lists finished tasks) overlap by design (roadmap T1.9).
- Backend: no function defined in two modules except `money()`; no constant defined twice.

## 3. Still repeated on screen: your decision

**A. Two import screens.** *Import Leads* (`/leads/import`) and *Bulk Upload* (`/leads/upload`), both in the sidebar, same permission.

| Only Import Leads can | Only Bulk Upload can |
|---|---|
| map **custom fields** | read **Excel** (.xlsx), not just CSV |
| pick a **campaign** for the batch | **preview** on the server with duplicate and bad-row flags before saving |
| **update** existing leads that match (not only skip) | assign to one person or **round-robin** |
| take **Lead Source** and **Activity Note 1 to 3** columns | tag the batch as a **source**, keep an import record |

So the old screen cannot just be deleted without losing four things. Recommendation: if you do not use them, retire Import Leads (remove menu item, route and page; the API stays for the
tests). If you do, add "campaign", "custom fields" and "update matches" to Bulk Upload first, then retire it. I did not do either without your answer.

**B. The Dashboard shows the same facts twice.** The new role overview (top) and the older cards below it:

| New overview (server-side, role-aware) | Older card or chart | Same? |
|---|---|---|
| Leads in view | Total Leads | same number |
| Converted, "x% of leads" | Win Rate | same definition (won ÷ all leads) |
| Follow-ups overdue / due today | Due Follow-ups | overlapping |
| Leads by stage (bars) | Lead Conversion Funnel / Pipeline Forecast | same stage counts |
| (none) | Pipeline Value, Inbound Lead Flow, Win Rate Leaderboard, Leads Missing Follow-up | only here |

Recommendation: keep the overview; remove the cards that repeat it (Total Leads, Win Rate, Due Follow-ups, the funnel); keep Pipeline Value and the "only here" items. Note: those items still
need the full lead list (the "download every lead" call PROGRESS.md already flags), so this tidies the screen but does not fix that.

**C. Funnel and sources appear in three places.** Stage funnel: Dashboard, Reports ("Sales Funnel Conversion"; both read `leads/pipeline_stats/`), and Insights ("Funnel", per team).
Lead sources: Dashboard ("Source Distribution") and Insights ("Lead sources"). Recommendation: Insights owns funnel and sources; the Dashboard keeps only a small summary.

**D. Reports and Insights are two report screens** next to each other in the sidebar. Recommendation: one screen "Reports" with Insights' tabs, plus Reports' export and campaign performance.

None of B to D was changed: they alter what each role sees on the main screens, and the dashboard/report browser specs (`08-dashboards-reports`) would need updating with them.

## 4. How this was checked

Lint and production build pass. Full browser suite after the code changes: see the result in `docs/PROGRESS.md`. No backend code changed in this step (354 tests last run in the naming step).
