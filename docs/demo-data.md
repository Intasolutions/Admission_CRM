# Demo data: what is in the database and what to look at

There is **one** local database: `backend/db.sqlite3` (what `npm run dev` uses). It is filled with demo data
so every screen has something to show. Nothing here is real: the names, phone numbers, colleges and e-mail
addresses are made up.

## Start again from clean demo data

```bash
npm run db:reset              # wipe the local database, rebuild it with the demo data (about 30 seconds)
npm run db:reset -- --empty   # wipe it, keep only the Admin login and the lead stages (no demo data)
```

Sign out and sign in again afterwards (an old login token can point at a different person in the new data).
The browser tests use their own throw-away database in `frontend/e2e/.tmp`; it is rebuilt on every run and is
not part of your data.

The data is created through the real API, as the right person (a Sales rep moves their own lead, Paperwork
does the paperwork stages, Finance pays), so every rule ran: proof before each stage move, the handoff, the
incentive split, Lost reasons. Leads that exist to show one situation carry a **"[Demo] ..."** note at the top of
their activity timeline that says in plain words what to look at.

## Logins

Password for everyone except Admin: **`Demo@12345`**. Admin: **`admin` / `admin123`**.

| Login | Name | Role | What to try as this person |
|---|---|---|---|
| `admin` | Asha Founder | Admin | Everything. Settings > Incentives (decide who earns a share), Users, Roles, Lost Vault, all Reports |
| `meera.manager` | Meera Nair | Manager | Team overview dashboard, all leads, Tasks. Can upload leads but cannot "update existing leads" (Admin only) |
| `rahul.sales` | Rahul Menon | Sales | Own leads plus the shared queue; claim a lead; My Earnings |
| `priya.sales` | Priya Sharma | Sales | A second rep: lead hand-over between reps, 60/40 split |
| `arjun.sales` | Arjun Das | Sales | A third rep |
| `sneha.paperwork` | Sneha Pillai | Paperwork | Handed-over leads and the Paperwork stages; upload certificates |
| `vikram.paperwork` | Vikram Joshi | Paperwork | A second Paperwork person |
| `farhan.finance` | Farhan Ali | Finance | Pay people, the ledger, printable statements. Sees no leads (by design) |
| `kavya.marketer` | Kavya Reddy | Marketer | Only the leads she added; Marketing Analytics; campaigns assigned to her |
| `nikhil.marketer` | Nikhil Kapoor | Marketer | A second marketer |
| `abhilash.partner` | Abhilash Thomas | B2B partner | Partner portal: 5 referrals (Tier 1 and Tier 2), earnings (one paid) |
| `sunita.partner` | Sunita Rao | B2B partner | 3 referrals, two converted, earnings still unpaid |
| `9800000478` | Nandini Chatterjee | Student | Student portal: classes started (all 7 steps done) |
| `9800000464` | Aishwarya Patel | Student | Student portal: at "Offer Letter Received" with a "what you still have to do" note |
| `9800000415` | Gautam Kulkarni | Student | Student portal: at "Document Collection" with a pending-documents note |
| `deepak.sales` | Deepak Verma | Sales (inactive) | Cannot log in: shows as Inactive in Settings > Users |

A student's login is their phone number.

## What is in it

About 72 leads, 16 people, 5 campaigns, 8 courses at 5 colleges, 4 workflows, 10 internal tasks, 5 custom fields.

| Stage | Leads | Notes |
|---|---|---|
| New Lead | 23 | 13 unassigned = the shared Sales queue (marketers, website, WhatsApp, partners), the rest assigned |
| Contact Initiated / Counseling Done / Course & College Selected | 9 / 5 / 3 | spread over Rahul, Priya and Arjun |
| Handoff to Paperwork / Document Collection / 10th & 12th Verification / Application Submitted / Offer Letter Received | 2 / 3 / 2 / 2 / 2 | worked by Sneha and Vikram |
| Fee Paid & Seat Converted | 8 | every incentive situation (below) |
| Class Started (Closed) | 2 | locked for everyone but Admin |
| Lost / Next Intake / Domestic | 6 / 3 / 2 | six of the seven standard Lost reasons are used (not "Duplicate enquiry"); one more lead was Lost and then restored from the Lost Vault |

Where the leads came from: website inquiry form (3), marketers (9), Admin typing (41), one bulk file (7 imported,
1 skipped as a duplicate, 1 rejected for a bad phone number), B2B partners (8), WhatsApp (2), Google Sheets / ads (2).

## Screen by screen

| Screen | What you will see |
|---|---|
| **Dashboard** (differs per role) | Admin/Manager: company or team overview with the pipeline forecast and follow-ups (17 pending follow-ups: 6 overdue, 5 due in the next few hours, 6 later; Admin and Manager have a few of their own, because the overview cards count the signed-in person's own follow-ups). Sales, Paperwork, Finance and Marketer each get their own overview |
| **Tasks** | 10 internal tasks: 2 overdue (red), 1 ongoing, 1 completed, the rest pending, across Finance, Legal, HR, IT, Marketing, Operations |
| **All Leads** | 72 leads; filter by stage, owner, source; the stale lead (no contact for 14 days) is **Rohan Khan** |
| **Pipeline** | Every stage column has cards. As a Sales rep, a move is refused until proof (a file or a call recording) is uploaded for the current stage |
| **Lost & Next Intake** / **Lost Vault** | 6 Lost leads (every reason, including "Other" with its written note), 3 Next Intake, 2 Domestic. The Vault shows the proof; **Sanjay Reddy** was restored with a written reason |
| **Bulk Upload** | Upload a CSV and choose a campaign. To try "update existing leads": as Admin, upload a file that contains a phone number already in the CRM (a Manager is not offered the option). The seeded file was `december_education_fair_visitors.csv` (7 imported, 1 duplicate skipped, 1 bad phone number rejected) |
| **My Earnings** (Sales, Paperwork, Marketer) | Paid and payable amounts per person |
| **Finance** (Admin, Finance) | "Waiting to be paid" balances and the permanent payment history (4 payments: NEFT-DEMO-0001, -0002, UPI-DEMO-0003, NEFT-DEMO-0004), printable statements |
| **Settings > Incentives** (Admin) | Courses and their shared amount, the split rule, and "Shares waiting for your decision" (Kritika Reddy and Anjali Bhat, below) |
| **Reports** | Team & campaigns, Funnel, Lead sources (7 of the 8 sources used), Lost reasons, Payouts, Proof completeness (3 stage changes **without** proof: two Admin moves and one Vault restore) |
| **Campaigns** / **Marketing Analytics** | 5 campaigns: active (2), completed, paused, planned (no leads) |
| **Settings** | Users (incl. an inactive one), Roles & Permissions, Pipeline Stages, Custom Fields (5), Workflows (3 on, 1 off), Integrations (empty: needs outside accounts), Catalog (courses, intakes, one brochure), Lost Reasons, Incentives |
| **Public website** `/site` | 4 colleges and 7 courses, with intakes and a brochure. **Riverside Law College** is a draft: it must NOT appear |
| **Partner portal** / **Student portal** | Log in as the partner or student logins above |

## The incentive cases (Settings > Incentives, Finance, My Earnings, Partner earnings)

Course amounts: B.Sc Nursing 60,000; MBA 45,000; BBA 25,000; B.Tech 55,000. Split: marketer or partner 20 % (partner Tier 1 gets 10 %), Sales 30 %, Paperwork 20 %, company 30 %.

| Lead | Situation |
|---|---|
| **Nandini Chatterjee** (Closed) | One rep, one Paperwork person: shares were given automatically; both already **paid** |
| **Suresh Fernandes** | Added by marketer Kavya: she earned the lead-source share (paid). Priya's Sales share is still payable |
| **Aishwarya Kulkarni** (Closed) | Partner Tier 2 referral from Abhilash: partner share paid; Sales and Paperwork shares payable |
| **Faisal Khan** | Partner Tier 1 referral from Sunita (10 %), payable |
| **Anjali Nambiar** | Partner Tier 2 referral from Sunita (20 %), payable |
| **Kritika Reddy** | Two Sales reps worked it: the Sales share is **waiting for Admin to choose** (Settings > Incentives, "Shares waiting for your decision") |
| **Faisal Kulkarni** | Two Sales reps: Admin already split it 60/40 with a written reason |
| **Anjali Bhat** | Two Paperwork people: the Paperwork share waits for Admin |
| **Mohan Mishra** | Conversion **reversed** after the student withdrew; nothing deleted |
| **Swati Iyer** | Converted with **no course set**: no incentive was calculated. Set the course, then press Calculate |

## Other named leads

| Lead | Phone | What it is for |
|---|---|---|
| Aarav Iyer, Ananya Gupta, Ishita Singh | 9800000107, ...114, ...142 | Marketer leads waiting in the shared Sales queue: log in as a Sales rep and press "Claim this lead" |
| Lakshmi Mishra, Imran Iyer | 9800000184, ...191 | Website inquiries in the queue |
| Diya Nambiar | 9800000128 | From the Diwali campaign by Kavya; at Counseling Done with Priya |
| Aarav Fernandes, Rohan Kulkarni | 9800000317, ...331 | Moved by Admin without proof (Reports > Proof completeness) |
| Sanjay Gupta | 9800000359 | At Counseling Done with an **overdue** follow-up |
| Pooja Patel | 9800000380 | Course & College Selected: ready to hand off to Paperwork |
| Imran Fernandes | 9800000401 | Just handed over to Paperwork |
| Gautam Kulkarni | 9800000415 | Document Collection; student login; pending-documents note |
| Aishwarya Patel | 9800000464 | Offer Letter Received; student login; fee note |
| Karthik Chatterjee | 9800000555 | Lost with the reason "Other" and its written note |

## Limits to know about

- Follow-up times are relative to the moment the data was built. "Due today" items become overdue as the hours pass: run `npm run db:reset` for a fresh set.
- The WhatsApp and Google Sheets / ads leads are tagged directly (their real feeds need outside accounts). Integrations is empty for the same reason, and the WhatsApp/AI work (Phase 8) is not built.
- E-mail addresses use `example.com`; nothing is ever sent.
