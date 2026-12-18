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

A database that already holds the older demo data (for example the hosted demo) but not Short Diploma gets just that part added the next time
`seed_demo_data.py` runs (on Render: at the next deploy). If adding it fails, the older data is left exactly as it was.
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
| `tara.sales` | Tara Kurian | Sales (Short Diploma only) | A rep who may work **only in the Short Diploma pipeline**: she sees its leads and its shared queue and nothing from Admissions. Try moving **Pallavi Deshmukh** to Documents (see "The second pipeline" below) |
| `sneha.paperwork` | Sneha Pillai | Paperwork | Handed-over leads and the Paperwork stages; upload certificates |
| `vikram.paperwork` | Vikram Joshi | Paperwork | A second Paperwork person |
| `farhan.finance` | Farhan Ali | Finance | Pay people, the ledger, printable statements. Sees no leads (by design) |
| `kavya.marketer` | Kavya Reddy | Marketer | Only the leads she added; Marketing Analytics; campaigns assigned to her |
| `nikhil.marketer` | Nikhil Kapoor | Marketer | A second marketer; also runs the Short Diploma campaign (his leads there start in Short Diploma without him choosing it) |
| `abhilash.partner` | Abhilash Thomas | B2B partner | Partner portal: 5 referrals (Tier 1 and Tier 2), earnings (one paid) |
| `sunita.partner` | Sunita Rao | B2B partner | 3 referrals, two converted, earnings still unpaid |
| `9800000478` | Nandini Chatterjee | Student | Student portal: classes started (all 7 steps done) |
| `9800000464` | Aishwarya Patel | Student | Student portal: at "Offer Letter Received" with a "what you still have to do" note |
| `9800000415` | Gautam Kulkarni | Student | Student portal: at "Document Collection" with a pending-documents note |
| `9811000143` | Joseph Mathew | Student | Student portal for a Short Diploma lead: at "Documents" (step 3 of the 7-step tracker) with a pending-documents note |
| `deepak.sales` | Deepak Verma | Sales (inactive) | Cannot log in: shows as Inactive in Settings > Users |

A student's login is their phone number.

## What is in it

About 84 leads, 18 people, 6 campaigns, 10 courses at 5 colleges, 2 pipelines, 4 workflows, 10 internal tasks, 9 custom fields
(5 that every pipeline uses and 4 that only Short Diploma uses).

**Admissions** is the main pipeline (71 leads). **Short Diploma** is a second pipeline with its own stages and fields (13 leads): see "The second pipeline: Short Diploma" below.

| Admissions stage | Leads | Notes |
|---|---|---|
| New Lead | 22 | 12 unassigned = the shared Sales queue (marketers, website, WhatsApp, partners), the rest assigned |
| Contact Initiated / Counseling Done / Course & College Selected | 9 / 5 / 3 | spread over Rahul, Priya and Arjun |
| Handoff to Paperwork / Document Collection / 10th & 12th Verification / Application Submitted / Offer Letter Received | 2 / 3 / 2 / 2 / 2 | worked by Sneha and Vikram |
| Fee Paid & Seat Converted | 8 | every incentive situation (below) |
| Class Started (Closed) | 2 | locked for everyone but Admin |
| Lost / Next Intake / Domestic | 6 / 3 / 2 | six of the seven standard Lost reasons are used (not "Duplicate enquiry"); one more lead was Lost and then restored from the Lost Vault |

Where the leads came from (both pipelines): website inquiry form (5), marketers (12), Admin typing (48), one bulk file (7 imported,
1 skipped as a duplicate, 1 rejected for a bad phone number), B2B partners (8), WhatsApp (2), Google Sheets / ads (2).

## Screen by screen

| Screen | What you will see |
|---|---|
| **Dashboard** (differs per role) | Admin/Manager: company or team overview with the pipeline forecast and follow-ups (21 pending follow-ups: 7 overdue, 6 due in the next few hours, 8 later; Admin and Manager have a few of their own, because the overview cards count the signed-in person's own follow-ups). Sales, Paperwork, Finance and Marketer each get their own overview |
| **Tasks** | 10 internal tasks: 2 overdue (red), 1 ongoing, 1 completed, the rest pending, across Finance, Legal, HR, IT, Marketing, Operations |
| **All Leads** | 84 leads; filter by pipeline, stage, owner, source; the stale lead (no contact for 14 days) is **Rohan Khan** |
| **Pipeline** | The board shows one pipeline at a time (a tab for Admissions and one for Short Diploma); every stage column has cards. As a Sales rep, a move is refused until proof (a file or a call recording) is uploaded for the current stage |
| **Lost & Next Intake** / **Lost Vault** | In Admissions: 6 Lost leads (every reason, including "Other" with its written note), 3 Next Intake, 2 Domestic; in Short Diploma: 1 Lost and 1 Next Intake. The Vault shows the proof; **Sanjay Reddy** was restored with a written reason |
| **Bulk Upload** | Upload a CSV and choose a campaign. To try "update existing leads": as Admin, upload a file that contains a phone number already in the CRM (a Manager is not offered the option). The seeded file was `december_education_fair_visitors.csv` (7 imported, 1 duplicate skipped, 1 bad phone number rejected) |
| **My Earnings** (Sales, Paperwork, Marketer) | Paid and payable amounts per person |
| **Finance** (Admin, Finance) | "Waiting to be paid" balances and the permanent payment history (4 payments: NEFT-DEMO-0001, -0002, UPI-DEMO-0003, NEFT-DEMO-0004), printable statements |
| **Settings > Incentives** (Admin) | Courses and their shared amount, the split rule, and "Shares waiting for your decision" (Kritika Reddy and Anjali Bhat, below) |
| **Reports** | Team & campaigns, Funnel (one pipeline at a time), Lead sources (7 of the 8 sources used), Lost reasons, Payouts, Proof completeness (4 stage changes **without** proof: two Admin moves, one Vault restore and one Admin move of a lead to another pipeline) |
| **Campaigns** / **Marketing Analytics** | 6 campaigns: active (3, one of them "Skill Up: Short Diplomas 2027", whose new leads start in Short Diploma), completed, paused, planned (no leads) |
| **Settings** | Users (incl. an inactive one and Tara, who is limited to one pipeline), Roles & Permissions, Pipelines (Admissions and Short Diploma, each with its own stages and fields), Pipeline Stages, Custom Fields (9: 5 for every pipeline, 4 for Short Diploma), Workflows (3 on, 1 off), Integrations (empty: needs outside accounts), Catalog (courses, intakes, one brochure), Lost Reasons, Incentives |
| **Public website** `/site` | 4 colleges and 9 courses (two of them Short Diploma courses, whose inquiry form asks an extra question), with intakes and a brochure. **Riverside Law College** is a draft: it must NOT appear |
| **Partner portal** / **Student portal** | Log in as the partner or student logins above |

## The second pipeline: Short Diploma

Admissions is a long journey with a Paperwork team. **Short Diploma** is a second pipeline for 6-month diplomas that works
differently on purpose: its own 7 stages, its own fields, no Paperwork team, and its own courses and campaign. A lead stays in the
pipeline it started in. (Colours, chance of closing and the student tracker steps follow the Admissions stages.)

| Stage | Meaning | Leads |
|---|---|---|
| Enquiry | first stage (new leads start here) | 4, all in the shared Sales queue |
| Counselling | | 2 |
| Documents | needs the **ID proof number** to enter | 2 |
| Enrolled | converted: the incentive is worked out here | 2 |
| Course Completed | classes started: locked for everyone but Admin | 1 |
| Lost / Next Intake | this pipeline's own exit stages | 1 / 1 |

| Field | Where it shows |
|---|---|
| **Current level** (dropdown: Beginner, Intermediate, Advanced) | Required for every lead from the start, and asked on the website inquiry form of both Short Diploma courses |
| **Previous marks (%)** (number), **Preferred start date** (date) | Optional |
| **ID proof number** (text) | Required **from the Documents stage**: a rep cannot move a lead into Documents (or later) without it |
| the five older fields (Parent / Guardian Name, NEET Score, ...) | Still on every pipeline's form, including this one |

Courses: **Diploma in Digital Marketing (6 months)** at Lotus Institute of Management (fee 85,000, shared amount 12,000) and
**Diploma in Web Development (6 months)** at Greenfield Institute of Technology (fee 1,10,000, shared amount 15,000), both published,
with March and September 2027 intakes. Campaign: **Skill Up: Short Diplomas 2027** (Nikhil), whose default pipeline is Short Diploma.
`tara.sales` may only work in this pipeline.

| Lead | Phone | Stage / owner | What it is for |
|---|---|---|---|
| Meenakshi Varma | 9811000101 | Enquiry, queue | Added by Nikhil in the campaign **without choosing a pipeline**: the campaign's default put it in Short Diploma |
| Kabir Malhotra, Zoya Siddiqui | 9811000122, ...129 | Enquiry, queue | Website inquiries about the two courses (the form asked "Current level") |
| Kritika Gupta | 9800000282 | Enquiry, queue | A partner (Abhilash) referral that started in Admissions; Admin moved it here with a written reason (see its history). "Current level" is empty, so it shows a **missing** marker. Abhilash still sees it in the Partner portal |
| Rohit Bansal | 9811000108 | Counselling, Tara | Claimed from the queue by Tara; overdue follow-up |
| Pallavi Deshmukh | 9811000136 | Counselling, Tara | **Try it:** as Tara move her to Documents. It is refused until you fill in "ID proof number"; with it, the move works |
| Joseph Mathew | 9811000143 | Documents, Rahul | Student login (see Logins) with a pending-documents note |
| Shreya Banerjee | 9811000150 | Documents, Priya | A follow-up later this week about the first fee instalment |
| Aditi Joshi | 9811000115 | Enrolled, Rahul | Nikhil's lead, converted: Rahul's Sales share (3,600) and Nikhil's lead-source share (2,400) are payable |
| Tejas Kamath | 9811000157 | Enrolled, Tara | Converted: Tara's Sales share (4,500) is payable |
| Ritika Sood | 9811000164 | Course Completed, Tara | Classes started (locked for everyone but Admin); Tara's Sales share (3,600) is payable |
| Omkar Patil | 9811000171 | Lost, Rahul | Lost with the reason "Joined another institute" |
| Anaya Hegde | 9811000178 | Next Intake, Priya | Wants the September 2027 batch |

Short Diploma has no Paperwork team, so on each conversion Admin gave the Paperwork share to the company (nothing waits for a decision).

Things to try:
1. Sign in as `tara.sales`: only Short Diploma leads and its shared queue are there, nothing from Admissions. Admin and the other reps see both pipelines.
2. As Admin open Settings > Pipelines > Short Diploma: its stages and its fields, including the "required from Documents" rule on ID proof number.
3. On the public website (`/site`) open either Short Diploma course: the inquiry form asks "Current level" and will not send without it. An Admissions course asks nothing extra.
4. As Admin open **Kritika Gupta**: the pipeline move and its reason are in the history, and "Current level" is flagged as missing.
5. Reports: the Funnel shows one pipeline at a time, and Lead sources and Lost reasons can be narrowed to one pipeline.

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
