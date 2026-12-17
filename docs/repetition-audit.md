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

## 3. Repeated on screen: decided and DONE (17 Dec 2026)

The owner asked for all four recommendations to be applied.

- **A. Two import screens.** *Import Leads* is gone. **Bulk Upload** gained a campaign picker, custom-field columns (matched by their label) and an Admin-only option to
  update leads that are already in the CRM (matched by phone number, or e-mail) instead of skipping them. `/leads/import` redirects to `/leads/upload`; the `leads/bulk_import/`
  API is kept for its tests; the unused `papaparse` package was removed. Not carried over: the old *Lead Source* and *Activity Note 1 to 3* columns.
- **B. Dashboard numbers shown twice.** The older cards Total Leads, Win Rate, Due Follow-ups and the Lead Conversion Funnel were removed; the role overview at the top owns those facts.
  Pipeline Value moved into the Pipeline Forecast header; Inbound Lead Flow, Win Rate Leaderboard and Leads Missing Follow-up stay (they exist only there).
- **C. Funnel and sources in three places.** The Reports screen owns the funnel and sources. The Dashboard keeps a small Source Distribution with a "Full source report" link
  (`/reports?tab=sources`). The stage-by-stage value and probability list now exists only on the Dashboard's Pipeline Forecast.
- **D. Reports and Insights merged** into one **Reports** screen (`/reports`, tabs: Team & campaigns, Funnel, Lead sources, Lost reasons, Payouts, Proof completeness; a tab can
  be opened by link, `?tab=`). The Export Report button moved onto it. `/reports/insights` redirects to `/reports`.

Still shown twice, on purpose or not yet judged: the weighted forecast total appears in the Dashboard's Pipeline Forecast and in the Team & campaigns tab ("Forecasted Revenue").

## 4. How this was checked

Lint and production build pass. Full browser suite after the code changes: see the result in `docs/PROGRESS.md`. No backend code changed in this step (354 tests last run in the naming step).
