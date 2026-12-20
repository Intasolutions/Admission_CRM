# Plan: Sales team mobile app (Phase 12, DRAFT for the owner to approve)

Written for the owner. Nothing here is built yet. You answered: a **mobile app**, to **work leads faster**, **never miss a follow-up**, **see earnings and targets**, and give **managers tracking**.

## 1. The idea in one page

The CRM web app already does everything a sales rep needs, but it is a desktop-style app. A rep on the road needs one thing: **open the phone, see who to call next, call, log what happened, attach proof, done.** The app is a phone-first front door to the **same** Django API. It adds no second set of rules: the proof gate, the Sales/Paperwork wall, the Lost vault and the commission split all stay on the server. The app only shows and sends.

## 2. What the rep gets (screens)

| Screen | What it does | Uses (already built) |
|---|---|---|
| **My Day** (home) | Overdue and due-today follow-ups first, new leads in the Sales queue, today's calls done vs target | reminders, queue, `dashboard/overview` |
| **Queue** | Unassigned Sales leads, one-tap **Claim** | `leads/{id}/claim/` |
| **My Leads** | Search, filter by stage / campaign, mask rules respected | `leads/` |
| **Lead card** | Call, WhatsApp, notes, documents, stage timeline, next stage button | `leads/{id}`, stages |
| **Move stage / set follow-up** | Pick the next stage, **attach proof in the same action** (camera photo, file, or a recorded voice note), saved with the audit row | the existing proof gate (R1.8) |
| **Mark Lost** | Reason from the list plus proof | Lost reasons |
| **Hand off to Paperwork** | One button where the stage allows it | handoff |
| **My Earnings** | Balance, entries waiting for allocation, history | `incentives/my/` |
| **Targets** (new) | Calls, follow-ups done, conversions this week/month vs target | new, see section 4 |
| **Notifications** | A reminder is due, a lead was assigned to me, a lead was handed back, a commission was settled | new push, see section 4 |

**Manager view** (same app, shown only to people with the right permission): team activity today, who has overdue follow-ups, leads sitting untouched in the queue, targets vs actual per rep, tap a rep to see their leads.

## 3. How it is built (recommended)

| Choice | Recommendation | Why |
|---|---|---|
| Technology | **React Native with Expo**, one codebase for Android and iPhone | You already work in React, so most of the thinking is shared; no second language |
| Where it lives | New folder `mobile/` next to `backend/` and `frontend/` | Keeps the web app untouched |
| Talking to the server | The same JWT login and `/api/` endpoints, one small API client | No rules are copied into the app |
| Building the app | Expo's cloud build (EAS), because this is a Windows computer and iPhone apps normally need a Mac | |
| Cheaper first step (option) | An installable web version (PWA) of the same screens | Only if you want to test with the team before paying for the app stores |

**Calling.** The first version uses the phone's normal dialer (tap, the call happens, the app then asks "how did it go?" and logs it). **Automatic call recording is not in this plan**: it is Phase 8B (telephony provider and cost approval), and phone recording rules differ by country and by Android/iPhone. Until then the proof for a call stage is a voice note or file the rep attaches.

**Offline.** Version 1 reads from the last screen loaded and says "no connection", but **does not save changes offline**. A stage change needs proof and the server's rules, so queueing it silently could break the "nothing moves without proof" rule.

## 4. What the backend needs (small, additive)

1. **Device token** model + `POST /api/devices/` (register / remove a phone), so the server can send push notifications (Expo push service, no extra account for testing).
2. **Push on events**: reminder due, lead assigned or claimed to me, lead handed off, commission settled. Every push is logged; a failed push never breaks the CRM; a switch in Settings turns each kind on or off. Off by default, like WhatsApp.
3. **`GET /api/my-day/`**: one call returning overdue, due today, queue count, calls today. Fixed query count (the project already tests this).
4. **Targets**: a `SalesTarget` model (person or role, period, kind: calls, follow-ups done, conversions) with an Admin screen in the web app and progress numbers in the app. *Needs your decision, see section 6.*
5. **Manager team-activity endpoint**, scoped by the existing `lead_scope_q`, so a manager sees only the people and leads they already may see.
6. **Phone-safe sign-in**: refresh-token rotation on (already on the recommendations list in `PROGRESS.md`), sign out of one phone, optional lock after repeated wrong passwords.

## 5. Steps (each one ticked in `docs/PROGRESS.md` when finished; you approve each)

| Step | Contents | Tests |
|---|---|---|
| **S1 Backend** | Device tokens, `my-day`, team-activity, token rotation, push sender (fake sender for tests, Expo sender for real) | `tests_sales_app.py`, every route in the permission sweep |
| **S2 Targets** | `SalesTarget`, Admin screen in the web CRM, progress API | `tests_sales_targets.py`, web browser spec |
| **S3 App core** | Sign-in, My Day, Queue, My Leads, Lead card, call and log | App checks against a real local server |
| **S4 Proof and stages** | Camera / file / voice-note proof, move stage, follow-up, Lost, handoff, My Earnings | Same rules as the API tests, plus a "no proof, no move" check from the app |
| **S5 Push, targets, manager view** | Notifications, Targets screen, manager team view | |
| **S6 Finish** | Phone-size checks, docs for reps, test build to your team, `PROGRESS.md` and roadmap | Full backend + browser suites stay green |

**Safety rules (same as the rest of the project):** every old test stays green; new migrations are additive; the app can never do what the API refuses; external users (partners, students) still cannot use staff endpoints; no secrets in the app; a stolen phone is handled by signing that phone out.

## 6. Decisions I need from you

1. **App or PWA first?** Recommendation: build the real app (Expo). Say "PWA first" if you want a free test with the team before app stores.
2. **Targets:** which numbers per rep? (calls per day, follow-ups done, conversions per month, all three?) Set by Admin only, or also by managers for their team?
3. **Calling:** is the plain phone dialer plus "log the call" enough for version 1, or must calls be recorded automatically (that pulls in Phase 8B and its provider and cost)?
4. **Who gets the manager view?** Existing Manager role only, or any role with a new permission?
5. **Store accounts:** Apple Developer (about USD 99 per year) and Google Play (about USD 25 once) are needed to put it on the stores. A private team test build needs neither on Android. Do you want stores, or private installs for now?
6. **Languages:** English only, or also Malayalam / Hindi labels?

## 7. What I cannot check from here

I cannot test on real phones, with real push delivery, or on the App Store and Play Store from this computer. Everything else (server rules, push request shape, permissions) is covered by automated tests; the on-phone feel needs you or the team to try a test build.
