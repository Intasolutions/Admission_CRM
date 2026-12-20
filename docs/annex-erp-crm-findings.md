# Annex ERP mobile app: what its CRM does, and what we could take from it

Source: `Annex-ERP.apk` (version 1.0.10, package `com.annexinstitute.mobile`, Expo / React Native, Hermes). Studied on 20 Dec 2026 by
unpacking the APK and decompiling its JavaScript bundle (screens, texts, API paths and the data fields the app sends and reads).

**How sure are we?** The app side is read directly from the code, so screens, labels, flows, API paths and field names are solid.
The server was never seen or contacted, so what each endpoint does behind the scenes is inferred from how the app uses it.
The web version has more (the app mentions "Reports > Team performance", "Settings > Messages", "Courses > sales notes").

The earlier file `thali-android-test-apk.zip` was a restaurant app with no CRM in it; nothing from it is used here.

---

## 1. What the app is

A phone app for the staff of an educational institute ("Annex Training Institute"): one login, tabs and screens depend on the role.
CRM (admissions) is one module next to HR, academics and finance. The CRM part is built for **counsellors / BDEs** (people who phone
enquiries) and their **managers**.

Sign-in: username + password to `/auth/login/` (sends `device_name: "Android Mobile"`), returns a token kept on the phone; also
password reset, Google sign-in option, push token registered at `/auth/expo-token/`. The server address is fixed inside the app.

Android permissions asked: phone state, **call log (read)**, **call phone**, **record audio**, camera, location, notifications, storage / audio files, draw over other apps.

## 2. CRM functions, screen by screen

Vocabulary: a lead is called an **enquiry** on screen; the API calls it a *student* (`/students/`) with a `lead_status`.

### 2.1 Home ("My day"), `GET /my-day/`
For a counsellor: a hero card "TODAY: N people to call" with three pills (**Overdue**, **Later today**, **Never called**), calls made today,
a **Start calling** button that walks through never-called enquiries one by one (queue mode; the lead page shows "Today's calls: 3 of 12 done"
and **Next** after saving), a **monthly admissions target** bar ("My admissions" / "Team admissions", days left, "Target reached"),
and **Up next**: follow-ups with Call and WhatsApp buttons. For a manager: unassigned enquiries ("Give them to a counsellor so someone calls"),
each counsellor's open / calls today / admitted this month with an On track / N overdue badge, and a link to the Team report. Fee reminders
(overdue balances with a ready WhatsApp text) show for finance-type roles.

### 2.2 Enquiries tab
- List of enquiries with avatar, name, course or program, stage pill, counsellor, **due pill** ("Call today", "Overdue by 3 days", "New · never called", "No follow-up set").
- Quick modes: **All open, Overdue, Due today, Never called, Unassigned** (deep-linkable `?mode=`).
- Search by name, phone or admission number. Filters: **stage, counsellor, enquiry date from/to, sort** (newest, oldest, next call first), hide dropped, hide converted.
- Row buttons: WhatsApp (`wa.me`) and Call.
- Counts per quick mode are loaded from the server (one count request per mode).
- Second list, **Recent calls**: every call the phone logged (outgoing and incoming), with the matched enquiry, duration, "not answered", the counsellor, the note and **Play recording**.
- Third list, **Call lists** (see 2.8).
- Only roles with dialer access see it; others get "Only for the admissions team".

### 2.3 Enquiry page (`/lead-details`)
- Header: name, admission number, counsellor, a **Stage pill** (tap to change) and a **Next follow-up** pill (turns red when overdue).
- **Details**: course/program ("Not chosen yet"), **Came from** (campaign, or "Direct / walk-in"), phone, email, **Edit details** sheet.
- **Summary** tiles: Calls, Answered, Talk time, and a **Replied** tile for WhatsApp.
- **Activity** timeline with five types: **Call, WhatsApp, Note, Visit / meeting, Email**. Calls show direction, answered / not answered, duration, who, play recording.
- **Bottom action bar**: Call, WhatsApp, Note.
- **Change stage** sheet. Stages come from `/crm/stages/` (a built-in fallback list exists: New Lead, Follow Up, Payment Pending, Enrolled, Dropped).
  Moving to a closing stage asks for a **reason in words**: "What happened?" or "Why not interested?" (for example "fee too high", "joined another institute").
  Moving to the *won* stage is blocked: "Joining? Use Admit student."
- **Log activity** sheet: type, "What happened?" chips (Call done, No answer, Not reachable, Call back later, Message sent, Other), notes, **next follow-up** (presets; if none is picked it defaults to **tomorrow 11 AM**), optional stage. For WhatsApp: "Did they reply?" (Yes / Message sent only).
- **Update your last call** bar: when a call ended and no outcome was saved, a banner keeps nagging; **the follow-up stays open until an outcome is given**.
- **Course guide** card (`/crm/course-guide/`, see 2.7).
- **Messages card**: welcome message, application form, course welcome (see 2.6).
- **Admit** shortcut card: "Ready to join? Admit: course, fee and first payment".

### 2.4 Calling, logging and recordings (the most distinctive part)
- **Dialer** with keypad ("call any number") and **Recent calls**. From an enquiry the call is placed through the phone's own dialer (`tel:` or a native direct-call module), with SIM checks.
- The app **listens to phone state** (ringing, off hook, idle) to know when a call starts and ends, and to catch **incoming and missed calls** even when the app is not open (a global listener). It reads the **call log** for the real talk time.
- When a call ends, a **Call result sheet** asks how it went; it saves a `CALL` interaction with: direction, status (connected / missed), duration, customer and receiver numbers, notes, "outcome logged", a unique **mobile call id**, **next follow-up date** and **pipeline status**. A local notification "Follow-up: Call X again" is scheduled for the follow-up time.
- **Call recordings**: the phone's own call recorder is used. The counsellor **maps the folder** where the phone saves recordings (Android folder access). The app finds the matching file (by time and length), **uploads it to the interaction** in the background, retries, and keeps an archive of recordings that match no enquiry. A **Call recording check** screen tells the counsellor how to turn on auto-record per phone brand and tests it. Missed / unanswered calls never get recordings.
- **Offline**: calls that cannot be sent are queued on the phone (`@pending_call_queue`) and synced later; recordings have their own retry queue; a background check looks for calls that are missing their recording.
- Outcome codes: `CALL_DONE, NO_ANSWER, NOT_REACHABLE, CALL_BACK, MESSAGE_SENT, OTHER`. Call status: `CONNECTED, MISSED, UNANSWERED, REJECTED, NO_ANSWER, BUSY`. Direction: `OUTGOING, INCOMING`.
- Note on law and privacy: recording phone calls needs the other person's awareness; the app itself says to rely on the phone's "this call is being recorded" announcement.

### 2.5 Follow-ups
- **Follow-ups screen** (`/crm/tasks/`): sections **Overdue / Today / Coming up**, with Call, WhatsApp and **Mark done** on each. Marking done opens the lead with the log sheet.
- A follow-up is a *task* attached to an enquiry with a due date and notes; saving a call outcome with a date creates the next one.

### 2.6 WhatsApp and messages (no WhatsApp API: opens the WhatsApp app with the text filled in)
- **Welcome message** per enquiry (`/students/{id}/enquiry_welcome/`): wording set by Admin on the web (Settings > Messages), editable per person before sending, and the server records "sent by X on date".
- **Application link**: a link to an **application form already tied to the enquiry** (per-course questions); the app shows "Not filled yet / Filled by the enquiry (link)", and staff can **Fill now** on the phone. Endpoints `/application/`, `/application-form`.
- **Course welcome** after admission (`/welcome/`): batch, mentor, start date.
- Fee reminder text with balance and due date.
- WhatsApp interactions are logged (`WHATSAPP`) and the counsellor taps **"They replied"** later.

### 2.7 Course guide for counsellors (`/crm/course-guide/`)
Per program / sub-program / course (and country): pitch line, **fee** (INR or AED), next batch (or "can still join"), duration, class mode and timings, **registration fee ("pay to book")**, eligibility, "Why this course" bullets, **career outcomes**, **FAQs** (question and answer), brochure PDF, and a **ready WhatsApp message** that can be sent or shared. Admin maintains it on the web ("Courses").

### 2.8 Call lists (manager assigns work)
- Managers make **call lists** (`/crm/assigned-tasks`, `/crm/lead-tasks/`): a named list of enquiries given to a counsellor, shown as "From <manager>".
- Counsellor view: progress "7 of 20 done" with a percentage bar, tabs **To call / Done / All**, each row with Call, Note, and a **check box**; saving "Save & mark done" writes the note and the next follow-up to the enquiry's history (`/update-lead/`).

### 2.9 Counsellor report and Team report (managers)
- **Team report** (`/crm/dashboard-stats/` + `/crm/targets/`): enquiries, admitted, not assigned; calls (out / in), connected, talk time; **pipeline by stage** bars; **admission targets this month** (team and per person, % done; targets are set on the web); **leaderboard** of counsellors (assigned, contacted, calls, % connected, talk time) with a month filter.
- **Counsellor report** (`/crm/bde-report/?bdeId=`): per person: enquiries, reached / not reached, calls, talk time, follow-ups due; a timeline of enquiries or activity, sorted newest / oldest / **longest calls**, with play recording; paged.

### 2.10 Admit student (turns an enquiry into a student) (`POST /students/{id}/convert/`)
A five-step form: **1 Student** (name, phone, email) > **2 Course and batch** (program > sub-program > course; batches with start date, mentor and student count, or "Decide later") > **3 Agreed fee** (standard fee shown; **only a Sales Manager or Admin can change the fee**, others must admit at the standard fee; a reason is required for a different fee; optional balance due date) > **4 First payment** (paid now or not; amount, mode Cash / UPI / Card / Bank transfer / Cheque, transaction number, paid date; checks amount is not more than the total) > **5 Note for the academic team** (which batch timing suits; required).
Result screen: **admission number**, mentor told, **receipt id**, "Send welcome on WhatsApp" with a ready text.
Also: fee collection, refunds and fee-hold approvals live in the Approvals tab (finance side).

### 2.11 Notifications
Push (Expo) and local. Tapping a push opens the right screen through a deep-link router (lead, task, call list, student, approvals, attendance). Local notifications are used for follow-up reminders.

### 2.12 Roles that see the CRM
`SALES, BDE, TEAM_LEAD, SALES_LEAD, SALES_HEAD, SALES_MANAGER, MANAGER, ADMIN, SUPER_ADMIN` (managers are those with `is_manager`). Mentors / teachers / academic roles get the student side instead.
A `canGiveDiscount` right exists (Sales Manager / Admin).

### 2.13 Data the app keeps per enquiry (seen in the code)
`id, first_name, last_name, mobile / phone, email, program_name, course_name, lead_status, lead_status_display, lead_stage_id, crm_student_id (enquiry number), admission_number, campaign_name, assigned_to_name, next_call_due, last_activity_at, country, program_type, sub_program`.
Per interaction: `interaction_type, call_direction, call_status, call_duration, customer_number, receiver_number, caller_number, mobile_call_id, outcome_logged, notes, next_followup_date, pipeline_status, start_time, end_time, author_name, audio_recording / recording_file_or_url, is_matched, telephony_provider ("MANUAL")`.
Per task: `task_id, student_id, student_name, student_mobile, due_date, status (PENDING / COMPLETED), notes, is_completed, progress_percent`.

### 2.14 API paths used by the CRM
`/crm/leads/ · /crm/stages/ · /crm/sales-users/ · /crm/interactions/ · /crm/tasks/ · /crm/lead-tasks/ · /crm/assigned-tasks · /crm/bde-report/ · /crm/dashboard-stats/ · /crm/targets/ · /crm/course-guide/ · /crm/check-phone/ · /my-day/ · /students/{id}/{convert, enquiry_welcome, welcome, add_feedback}/ · /students/batch_options/ · /update-lead/ · /programs/ · /sub-programs/ · /courses/ · /auth/{login, logout, me, password-reset, sign-in-options, expo-token}/`.

## 3. Other ERP modules in the same app (not the CRM; listed for completeness)
- **HRMS**: attendance clock in / out with photo and location, my attendance, leave requests and balances with approval, payroll, payslips, tax declarations, expenses, company posts and comments, festive greetings and birthday "celebrations", HR tasks, reviews.
- **Academic**: batches, **take attendance**, class logs, students and student profile, mentor batches, feedback with voice recording, courses and program hierarchy, break metrics.
- **Finance**: collect fee, confirm / reject payment, refunds, fee hold, finance expenses and categories, approvals tab.
- **Wall / tasks / notifications / reports** (general).

## 4. Compared with our Admission CRM (checked in our code on 20 Dec 2026)

Our lead already has: configurable pipelines and stages, proof rule, Lost vault, source and campaign, shared Sales queue with Claim, follow-up reminders, activity notes (type, free text), a `CallRecord` model (built for Twilio: duration, recording URL, AI summary), documents, incentives, partner and student portals, WhatsApp foundation (settings, log, sender, welcome after a website inquiry), and the Android Sales app (My Day, leads, queue, lead page with call / WhatsApp / SMS, "How did it go?", follow-up, move stage, Lost, proof, earnings, Team tab).

| # | Annex CRM function | Ours today | Gap |
|---|---|---|---|
| 1 | My Day home with overdue / today / never-called and **Start calling queue** | My Day exists (overdue, today, new, queue) | Small: a "next lead" queue-walk and progress "3 of 12" |
| 2 | Quick modes + filters (stage, counsellor, dates, sort by next call, hide closed) | Search + priority order | Medium: filters on the phone list |
| 3 | Due pill on each row | Not on list rows | Small |
| 4 | Enquiry page with stage pill, summary tiles, activity timeline | Lead page with the same basics | Small: summary tiles (calls, answered, talk time) |
| 5 | Interaction types Call / WhatsApp / Note / Visit / Email, with **status, direction, duration** | Activity has only type + free-text note | **Medium: structured call log** (status, duration, direction) |
| 6 | **Automatic call detection**, incoming and missed calls, real talk time from the call log | Plain dialer then "log the call" by hand | **Large**: needs a development build with native code; not possible in Expo Go |
| 7 | **Call recording** attach, upload, retry, recording check screen | None (Twilio field exists, unused by the app) | **Large**, plus a legal / consent decision |
| 8 | Offline queue for calls | Not built (listed as not in version 1) | Medium |
| 9 | Outcome must be filled before the follow-up closes ("Update your last call") | "How did it go?" is optional | Small |
| 10 | Default follow-up "tomorrow 11 AM"; follow-up list with Overdue / Today / Coming up and Mark done | Reminders and local alerts exist | Small: a dedicated follow-ups screen |
| 11 | **Call lists** assigned by a manager, with progress | Unassigned leads + bulk assign only | **Medium: new feature** |
| 12 | Counsellor report and Team report (reached / not reached, talk time, longest calls, leaderboard, pipeline by stage) | Team tab (team-activity) | Medium: per-person drill-down, talk time, reach rate |
| 13 | **Admission target** per person and team with days left | Targets are calls, follow-ups, hand-offs | Decision: add "admissions (won) per month" as a target type |
| 14 | **Course guide** (pitch, fee, batch, FAQs, career outcomes, brochure, ready WhatsApp text) | Catalog has courses, colleges, intakes, brochures | Medium: add sales fields (pitch, FAQs, outcomes, WhatsApp text) and show them in the phone app |
| 15 | WhatsApp via `wa.me` with logged "sent" and "replied" | Opens WhatsApp; backend has a log and sender | Small: log it and add "they replied" |
| 16 | Welcome message and **application link tied to the enquiry**, with per-course questions | Welcome after website inquiry; no per-course application form | Medium: application form for the lead |
| 17 | **Admit student** wizard (batch, agreed fee, discount rule, first payment, receipt, admission number, mentor told) | Won stage + fee receipt document + student login + incentives | **Large and a scope decision**: we have no batches, fee ledger, receipts or admission numbers |
| 18 | Discount only by Sales Manager / Admin | Not applicable (no fee negotiation) | Follows from 17 |
| 19 | Stage reason in words on closing | Lost reason list + proof; stage proof | We are stricter; nothing to take |
| 20 | Push notifications with deep links | Local alerts only (push needs a development build) | Medium |
| 21 | Phone-side add-enquiry | Neither app has it ("add it on the web") | Optional: quick add on the phone |
| 22 | Fee reminder WhatsApp for overdue balances | None | Follows from 17 |

Where we are ahead: pipelines with proof rules, Lost vault, incentives and payouts, partner portal, role-based visibility everywhere, audit trail, website and catalog, tests.

## 5. Suggested order if we build from this (each step small enough to test on its own)
1. **Quick wins in the existing Sales app (no native code):** filters and due pills on the list, "Start calling" queue with progress, follow-ups screen, summary tiles, outcome-before-close nag, WhatsApp "sent / replied" logging. (#1 to #4, #9, #10, #15)
2. **Structured call log on the server:** status, direction, duration, outcome code on an interaction (reuse or extend `CallRecord`), shown in the lead timeline and in a Recent calls list. Manual entry of duration at first. (#5)
3. **Manager tools:** call lists with progress; counsellor report with reach rate and talk time; admissions target. (#11, #12, #13)
4. **Course guide:** sales fields on the course, shown on the lead page with a ready WhatsApp text. (#14)
5. **Application link for an enquiry** (per-course questions). (#16)
6. **Native call capture and recordings** (development build, call-log and microphone permissions, folder mapping, upload queue, offline queue). Biggest and riskiest: Play Store restricts call-log permissions (private install only), brand-specific phone recorders, and consent rules. (#6 to #8)
7. **Admit student / fees:** only if the owner wants fees, batches and receipts inside this CRM. (#17, #18, #22)

## 6. Questions for the owner (nothing here is decided)
1. Is call recording wanted at all, and are installs private (not on the Play Store)?
2. Should "admission" become a monthly target type, next to calls and follow-ups?
3. Does this CRM take over fees, batches, receipts and admission numbers (Admit student), or stay a lead tool?
4. Should the application form and course guide be editable by Admin in Settings, like Messages?
5. Do managers need call lists, or is the shared queue plus bulk assign enough?
