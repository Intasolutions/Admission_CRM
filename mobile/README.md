# Admissions Sales (mobile app)

The Sales team's phone app (Android first). It is another front door to the **same CRM server** as the website: every rule (proof before a stage change, the Sales/Paperwork wall, hidden phone numbers, commissions) is enforced by the server. The app only shows and sends. Plan and decisions: [../docs/plan-sales-app.md](../docs/plan-sales-app.md).

## What a rep can do
- **My Day**: overdue and due-today follow-ups, new leads nobody has called, the shared queue, calls today and progress against targets
- **Leads** (search, "my leads" first by priority) and **Queue** (one-tap Claim)
- **Lead page**: Call, WhatsApp, SMS; after a call the app asks "How did it go?"; set a follow-up; move to the next stage; Mark Lost with a reason; add proof (photo, gallery, file, voice note)
- **Start calling** (button on My Day): walks through overdue follow-ups, today's follow-ups and new leads one at a time, "3 of 12", and asks how each call went
- **Leads filters**: Overdue, Due today, Never called, No follow-up (and Unassigned for managers), a stage filter, "Next call first" sorting; every row shows a follow-up pill like "Overdue 3 d"
- **All follow-ups** (button on My Day): Overdue, Later today, Coming up
- **Update your last call**: the phone remembers a call until how it went is saved; the reminder shows on My Day and on that lead
- Lead page also has summary tiles (calls, WhatsApp, notes, follow-ups) and WhatsApp logging ("Message sent", "They replied")
- **Call details**: "I called" or "They called", how it went, and the minutes talked. The lead page shows **Answered** and **Talk time**, My Day and Team show today's answered calls and talk time
- **Call lists** (button on My Day and Team): the lists a manager made on the web, with progress; logging a call ticks the lead off
- **Counsellor report** (tap a person on Team): admissions against target, calls, answered, talk time, reach and longest calls this month
- **Course guide** (lead page, or Me > Course guides): pitch, fees, next batch, questions and answers, and a ready WhatsApp message. Admin fills it in on the web course form
- **Application form** (lead page): send the student a private link to fill in, or fill it in with them. Admin adds course questions on the web course form
- **Admission and fees** (lead page): admit a student (batch, fee, first payment), get an admission number, send the welcome and receipts on WhatsApp, record later payments. Only a manager or Admin can change the fee. **Fee balances** (on Me, for people who collect fees) has ready reminders
- **Recent calls** (button on My Day and Team): the latest 50 calls; managers can switch to everyone's
- **Me**: earnings (balance, entries) and sign out
- **Team** (managers and Admin only): every sales person's open leads, uncalled leads, overdue follow-ups, calls and target progress, and how long the oldest queue lead has waited
- Follow-up **alerts** are local notifications set on the phone from today's follow-ups every time My Day loads

## Call log and recordings (installed build only)
Expo Go cannot read the call log, so these need the app built and installed from this computer (Android SDK and JDK 17 or newer):
```bash
cd mobile
npx expo run:android --device     # phone on USB with USB debugging on
```
Then: **Me > Call recordings** (turn on the phone's own recorder, allow the call log, choose its folder) and **My Day > Calls from this phone**. The call form fills in the talk time from the log, sends the recording to the lead, and keeps both on the phone until there is a signal. Notes: the app records nothing itself; only mp3, m4a, wav and ogg files are accepted; an uploaded recording counts as proof for a stage change, like any recording; the Play Store restricts the call-log permission, so use private installs; tell callers they are recorded. Incoming and missed calls are picked up when you open "Calls from this phone", not in the background.

## Try it on an Android phone (about 5 minutes)
Needs the computer and the phone on the **same Wi-Fi**, the **Expo Go** app from the Play Store (it must support Expo SDK 58, so update it), and Node 22.13 or newer (Expo warns on 22.12 but it still runs).

1. In the project root, start the API for the phone (it also brings the database up to date and tops up the demo data):
   ```bash
   npm run phone-api
   ```
   It prints the address to use, for example `http://192.168.1.160:8001`. If Windows asks, allow Python on **private networks**.
2. In a second terminal:
   ```bash
   cd mobile
   npm install          # first time only
   npx expo start
   ```
3. Open Expo Go on the phone and scan the QR code (or type the `exp://` address).
4. Sign in. The server address is filled in automatically; if the app cannot reach it, type the address from step 1.

Logins (password `Demo@12345`): `rahul.sales` (a sales rep with a target of his own), `priya.sales`, `meera.manager` (also sees the **Team** tab), `admin` (password `admin123`). More in [../docs/demo-data.md](../docs/demo-data.md).

If the phone shows "Cannot reach the server": check it is the same Wi-Fi, that `npm run phone-api` is still running, and the firewall allowed Python. For the hosted test CRM, type its `https://` address in "Server address" instead.

## Checks
```bash
npx tsc --noEmit     # types
npx expo lint        # lint
npx expo export --platform android --output-dir ../.tmp-export   # does it bundle?
```

## How it is built
Expo (React Native, SDK 58) with Expo Router. `src/app` holds the screens, `src/lib/api.ts` is the only code that talks to the server (token refresh, readable errors), `src/lib/auth.tsx` the sign-in state, `src/components` the shared pieces. Tokens are kept in the phone's secure storage.

## Known limits (version 1)
- Changes are not saved offline: a stage change needs the server's proof rule, so the app asks for a connection.
- Calls use the phone's normal dialer and are logged by hand; automatic call recording is not part of this version.
- Alerts are local notifications; server push messages need a development build (Expo Go on Android cannot receive them).
- Sales targets are set by Admin in the Django admin (`/admin/` > Sales targets) or through `/api/sales-targets/`; there is no web screen for them yet.
- The Android build allows plain `http://` addresses so a local server works. Use the hosted `https://` address for anything real.
- Not tried on a real phone by the developer: the screens were checked for types, lint, bundling and against the real API only.
