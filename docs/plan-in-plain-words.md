# What we are going to build — in plain words

For the business owner. No technical terms. The detailed developer version is in `roadmap.md`.

Founder and Admin are the **same person/role: Admin**.

---

## The big picture

Your CRM today tracks student enquiries. After this work it will run the **whole admission business**:

1. A **public website** shows colleges, courses, fees and brochures. Students send enquiries from it.
2. Enquiries enter the CRM and go to the **Sales team**.
3. Sales counsels the student, then **hands over to the Paperwork team**.
4. Paperwork collects documents, applies to the college, and confirms the seat.
5. When the seat is confirmed, the system **calculates everyone's commission automatically**.
6. The **Finance team** pays it and marks it paid.
7. **Students** and **B2B partners** can log in to see where their case stands.

---

## Who uses it, and what they can do

| Who | What they do | What they can see |
|---|---|---|
| **Admin** | Runs everything: adds colleges, courses, fees, brochures; sets course amounts and commission percentages; uploads leads; decides who earns shared commissions; reviews Lost leads | Everything |
| **Marketer** | Adds campaign leads, watches their progress | Only their own leads and their own earnings. Never Lost leads |
| **Sales team** | Calls students, counsels them, picks course and college | Only leads in the Sales stages. Once handed over, the lead disappears from them |
| **Paperwork team** | Checks 10th/12th certificates, submits applications, tracks offer letters, confirms seats | Only leads in the Paperwork stages. Never the Sales queue |
| **Finance team** | Pays commissions and marks them settled | Money screens only: balances, payments, history |
| **B2B partner** (outside agent) | Sends student referrals, tracks them | Only their own referrals, until they are paid |
| **Student** | Watches their own admission progress | Only their own progress |

---

## The journey of one lead

**Sales stages:** New Lead → Contact Initiated → Counseling Done → Course & College Selected → Handoff to Paperwork

**Paperwork stages:** Document Collection → 10th & 12th Verification → Application Submitted → Offer Letter Received → Fee Paid & Seat Converted → Class Started (Closed)

**Rules that always apply**
- **Proof is compulsory.** To move a lead to another stage, or to set a Next Follow-Up Date, the staff member must attach a **call recording** (mp3, wav, m4a, ogg) or a **proof file** (jpg, png, pdf: a screenshot, receipt or slip). Without it, the system will not save. The file is stored with that exact change, along with who did it and when.
- **Lost leads disappear.** Marking a lead Lost needs a reason from a fixed list plus proof. It instantly vanishes from Sales, Paperwork and Marketers. Only Admin sees it, in a **Lost Vault**, and only Admin can bring it back (with a reason).
- **Closed means closed.** After "Class Started", staff can no longer edit the lead.

---

## What we will build, step by step

Each step is shown to you and approved before the next one starts. Every step also comes with tests, so nothing that works today breaks.

### Step 0 — Safety net *(2–3 days)*
Before changing anything, we write tests that lock in everything that works today (proof rules, Lost hiding, duplicate phone blocking, permissions). After every later step, these tests must still pass.

### Step 1 — Teams and pipelines *(2–3 weeks)*
- Separate Sales and Paperwork pipelines, with the handoff between them.
- New roles: **Paperwork Team, Finance Team, B2B Partner, Student**.
- Each role is set to work on Sales leads, Paperwork leads, or both.
- Proof is attached to each change and kept in the history.
- **Lost Vault** for Admin, with fixed Lost reasons and a Restore button.
- Certificates (10th/12th) can only be opened by Paperwork and Admin.
- Closed leads are locked.

**You will see:** a new pipeline board, a Lost Vault page, a Lost Reasons settings page, and role settings that say which team's leads a role can work on.

### Step 2 — Lead sources and bulk upload *(1.5–2 weeks)*
- Every lead records where it came from: **Website, Marketer, Admin Single, Admin Bulk, B2B Partner, WhatsApp**.
- Admin can add a single lead and assign it to one Sales person or the shared Sales queue.
- Admin can upload **CSV or Excel** files. You match the columns, see a preview (valid rows, duplicates, errors) and then confirm. Leads are shared out across the Sales team.
- The same phone number can never create two leads. The first source keeps the credit.
- Admin uploads with no marketer or partner tag keep that commission share in the company pool.

**You will see:** an upload wizard with a preview, a Sales queue, and a "source" column on leads.

### Step 3 — Commission and Finance *(2–3 weeks)*
- Admin sets the **commissionable amount per course** and the **percentages**: Marketer, Sales, Paperwork, Admin/Company, B2B Tier 1, B2B Tier 2. They must total 100.
- When a seat is converted (with the fee receipt on file), the system **splits the amount automatically** and adds each person's share to their earnings screen. Doing it twice never pays twice.
- **If several people worked a lead, Admin decides who earns the Sales and Paperwork shares:** one person, or a split such as 60/40. Until Admin decides, Finance cannot pay it. If only one person worked the lead, it goes to them automatically.
- **Finance** sees who is owed what and clicks **Settle / Mark Paid**. That person's balance goes to **0**, a permanent record is written (amount, seats, date, finance officer), and a payout statement (PDF) can be downloaded.
- Payment records can never be edited or deleted by anyone, not even Admin.

**You will see:** an Incentives settings page, a "needs allocation" list for Admin, "My earnings" for everyone, a Finance payments page, and a master earnings dashboard for Admin.

### Step 4 — Catalog and public website *(about 3 weeks)*
- Admin adds and edits **colleges** (profile, location, accreditation), **courses** (eligibility, duration, intakes, fees) and **brochures** (PDF). Items can be archived, never lost.
- Anything set to **Active** shows on the public website immediately.
- The website has college and course pages, fees, brochure download, search and a course comparison.
- The **enquiry form** on each page creates a lead in the Sales queue. It blocks duplicate numbers and spam.
- Login links for Students and B2B Partners sit in the website header.
- The public site never shows internal data such as commission amounts.

**You will see:** Catalog screens for Admin and a mobile-friendly public website.

### Step 5 — B2B Partner portal *(about 2 weeks)*
- Admin creates partner accounts.
- A partner submits a referral:
  - **Phone number only → Tier 1** (lower commission).
  - **With 10th and 12th certificates → Tier 2** (higher commission).
- The partner sees a simple tracker for their own referrals: *In Sales Counseling → Under Paperwork → Seat Converted*.
- Once Finance pays the commission, **that lead disappears from the partner's portal**.
- Partners see their own balance only, and never other partners' leads or any staff details.

### Step 6 — Student portal *(about 1.5 weeks)*
- Staff create a student's login. The student sees a step-by-step progress bar, any pending action (documents or fees), and their course brochure.
- When Paperwork confirms **classes have started**, the journey shows **Completed** and the lead is locked.
- Students see only their own case.

### Step 7 — Dashboards and final checks *(1.5–2 weeks)*
- A dashboard for each role.
- Reports: funnel per pipeline, source performance, Lost reasons, payment history.
- An automatic check of **every screen and every role**, to prove nobody sees what they shouldn't.
- A full end-to-end test: website enquiry → Sales → Paperwork → seat converted → commission split → Finance paid → class started.
- Speed and mobile checks.

### Step 8 — WhatsApp and AI *(later, separate plan)*
Instant brochure on WhatsApp, stage updates to students, partner WhatsApp bot, certificate reading (OCR), call transcription, AI counselor, automatic follow-up reminders. These need outside accounts (WhatsApp Business, phone provider, AI service) and a monthly cost, so we decide on them after Steps 1–7 are working.

---

## How we make sure nothing breaks

1. Tests are written **first**, and every step must pass **all old tests plus the new ones**.
2. Database changes only **add**; nothing is removed in the same step. Each change can be reversed.
3. All "who can see what" rules live in **one place**, so no screen can bypass them.
4. Partners and students are walled off from the staff system.
5. You review and approve each step before the next one starts.

---

## Choices I have assumed (tell me to change any)

| # | Topic | What I assumed |
|---|---|---|
| 1 | Existing stages | They map onto the new ones (New Lead→New Lead, Contacted→Contact Initiated, Qualified→Counseling Done, Follow-up→Course & College Selected, Proposal Sent→Handoff to Paperwork, Negotiation→Document Collection, Closed Won→Seat Converted, Closed Lost→Lost). You approve the mapping before it is applied. |
| 2 | "Next Intake" and "Domestic" stages | Kept as they are today |
| 3 | Marking Lost | Sales and Paperwork can, with reason and proof. Only Admin restores |
| 4 | Sending a lead back from Paperwork to Sales | Admin only |
| 5 | Money | Rupees, two decimals; any leftover paisa goes to Admin's share |
| 6 | Commission percentages | One standard set, with an optional different set per course |
| 7 | Partner accounts | Created by Admin only |
| 8 | Partner sends only one certificate | Counted as Tier 1 |
| 9 | Student login | Phone number + password given by staff |
| 10 | Handoff to Paperwork | Automatic, no "accept" step |
| 11 | Refund after commission was paid | Admin reverses it; the person shows a negative balance to recover |
| 12 | Who earns a shared Sales/Paperwork share | **Admin decides** (confirmed by you) |

## Questions the document did not answer

- How many hours can a new lead sit untouched before it is escalated or reassigned?
- If a partner's account is switched off before being paid, should the commission still be paid? (I assume yes, through Finance.)
- Should the catalog also hold hostel fees and scholarships?
