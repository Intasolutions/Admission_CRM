# Operating guide: who does what, day to day

Written for the people who use the CRM, not for developers. Each team has one page of "what you do, in order".
What each role may open is decided by Admin in **Settings → Roles & Permissions**; this guide describes the standard roles.

## Admin (founder and administrator are the same person)
**Once, when you set up**
0. **Settings → Pipelines**: each pipeline is one admission journey (for example *Admissions* and *Short Diploma*) with its own stages and its own lead questions. Press **Copy** to start a new pipeline from an existing one, then change what differs. The little **health check** on each pipeline tells you in plain words what is missing (for example no Lost stage). A pipeline that already has leads is **archived**, not deleted. In each pipeline's **Fields** tab choose the questions its leads are asked, mark which are **required**, or **required from a stage** (a lead cannot enter that stage until it is filled). The shared list of questions lives in **Settings → Custom Fields**.
1. **Pipeline stages** (inside each pipeline; to add one, search the **Stage library** first, see point 10): check each stage's *team* (Sales or Paperwork) and *type* (open, converted, lost…). Fill "Words partners see" and "Words students see" if you want friendlier wording. "Student tracker step" decides which of the seven steps a student sees at that stage (leave it on *Automatic* unless you have a reason).
2. **Settings → Colleges, Courses and Website**: add colleges, courses, intakes and brochures. Nothing shows on the public website until you set it to **Active**.
3. **Settings → Incentives**: set the commissionable amount per course and the split rule (Marketer + Sales + Paperwork + Admin = 100). The form starts from the current rule, so change only what you mean to change. Partner Tier 1 and Tier 2 percentages are part of the same rule.
4. **Settings → Users**: create the people and give each a role. Partners and students are created differently (below). To keep a role or a person to certain pipelines, tick them under *Pipelines* (empty = all).
5. **Campaigns** → every campaign is connected to **one pipeline**, and the pipeline holds the stages. On the campaign form choose **Use an existing pipeline** (several campaigns may share one) or **Make a new pipeline from the old stages**: tick which of the old stages to keep, put them in order, rename them if you like (Lost, Next Intake and Domestic always come along). The campaign card shows its pipeline, how many stages it has and who shares it; **Edit stages** opens that pipeline. Editing a shared pipeline changes it for every campaign that uses it, so use **Make its own copy** first if you want to change only one.
6. **Changing a campaign's pipeline later** (Admin): open the campaign and press **Change pipeline**. You first see a preview ("212 leads will move, 9 converted leads stay") and nothing changes until you write a reason and confirm. Its leads move along: a lead keeps its place when the new pipeline has a stage with the same name, otherwise it goes to the first stage; Lost leads stay Lost; converted leads never move. Every moved lead gets a line in its history. There is no undo button: changing the campaign back puts most leads back.
7. A lead with a campaign always stays in its campaign's pipeline; the lead form hides the pipeline box and takes the stages and questions from the campaign. Only Admin can move such a lead with **Move to another campaign** on the lead page (a reason is required, the history keeps it, a converted lead cannot move). A lead with no campaign (walk-in, website, partner) uses the standard pipeline, or the course's pipeline on the website; Admin can move it with **Change pipeline**. Older leads that do not match their campaign are listed in the pipeline's health check and show a notice with a one-click fix.
8. A campaign that has leads **cannot be deleted** (its leads would lose their campaign and the pipeline they follow): set its status to **Completed** instead. An empty campaign can be deleted.
9. A **course** can have a pipeline too: website inquiries about that course start there, and the inquiry form asks that pipeline's website questions.
10. **Settings → Stage library** is the shared list of stages, so you do not retype the same stage for every pipeline. **Search** it by name (or by the words partners and students see), narrow it by type and team, tick **Not used in any pipeline** to see what is waiting, and see for each stage **where it is used** and how many leads sit in it. To use a stage, open the pipeline's **Add Stage** panel and search: pick the library stage (a stage a pipeline already has says "already here"), or make a brand-new stage there and leave **Also keep it in the Stage library** ticked so other pipelines can use it later. A stage you add lands after the pipeline's last open stage, or before Lost / Next Intake / Domestic for other types. A new pipeline starts with Lost, Next Intake and Domestic (a tick you can switch off). **A pipeline's stage is its own copy**: editing it changes only that pipeline. Editing a library stage changes only the library, and shows "2 copies look different". To pass that change on, press **Update pipelines**: you see a preview of every stage that would change and the leads in it, tick the ones you want, and only then is anything changed (colour, the words partners and students see, student step; the name only if you tick it). The type, team, order and forecast % of a pipeline's stage are never changed by an update. A stage can **Stop following the library** (edit the stage in its pipeline). A library stage that pipelines use cannot be deleted, **archive** it instead (it can no longer be added, the pipelines keep it).

**Every day**
- **Dashboard** shows the company overview: leads, conversions, leads untouched for 7+ days, money waiting, team workload. In **All Leads** every lead shows where it came from (Website, Marketer, Admin, Bulk upload, B2B partner, WhatsApp, Google Sheets / ads) and the **Source** filter narrows the list (the CSV download follows it).
- **Incentives → Shares waiting for your decision**: when several people worked on a lead, you choose who earns the Sales or Paperwork share. Nothing can be paid until you decide.
- **Reports** (left menu): the first tab shows the forecast and how each campaign and sales rep is doing (with an Export Report button); the other tabs show the funnel per team, which sources bring students, why leads are lost, what was paid, and how many stage changes had proof.
- **Lost Vault**: only you can bring a lost lead back, and you must write why.

## Sales team
1. Open **Dashboard**: your open leads, the **shared queue** (leads nobody owns yet: website inquiries, partner referrals) and overdue follow-ups.
2. Open a queue lead and press **Claim this lead**. It is now yours. When you add a lead by hand you choose its **campaign** (the campaign decides the pipeline, its stages and its questions); with no campaign you choose the pipeline yourself.
3. Work the lead. **Before every stage change attach proof** (a call recording or screenshot). Without it the move is refused. When you upload a file on the lead page, first choose **what it is** in the little list beside **Upload** (Proof, Offer letter, **Fee receipt**, Other; Paperwork and Admin also see the 10th and 12th certificates). Paperwork cannot confirm the seat until a file of the type *Fee receipt* is on the lead. The **Upload Recording** button always saves the file as a call recording.
4. Pick the **course** on the lead; the commission is calculated from it.
5. Moving a lead to **Handoff to Paperwork** passes it to the Paperwork team. You can no longer see it.
6. To mark a lead **Lost**, choose a reason from the list and attach proof. Only Admin can bring it back.
7. **My Earnings** shows what you are owed and what was paid.

## Paperwork team
1. You only see leads that Sales has handed over.
2. Collect the 10th and 12th certificates (upload them with the right *category*; they are visible to Paperwork and Admin only), then move the lead step by step. Every move needs proof.
3. Before **Fee Paid & Seat Converted**, upload the **fee receipt**: on the lead page choose the type *Fee receipt* in the list beside **Upload**, then upload the file. Converting creates the commission entries.
4. After conversion, open the lead and use the **Student portal** box:
   - **Create student login**: the student signs in with their phone number. Leave the password empty to have one generated; it is shown once, so copy it and give it to the student.
   - **Pending action for the student**: a short note such as "Please upload your marksheet by Friday". The student sees it on their page.
   - **Confirm classes started**: attach proof that classes began. This closes the admission, shows the student the journey as **Completed**, and locks the lead for everyone except Admin.

## Marketer
- **Dashboard** shows the leads you brought and your own earnings. **Marketing Analytics** shows age, place and qualification of your leads.
- You can add leads (they are tagged as yours). You see only leads you added or from your campaigns.

## Finance
1. **Dashboard** shows what is payable now, how many people are owed, and what was paid recently.
2. **Finance** lists the balance per person. Press **Settle**, enter the payment reference and date. The balance returns to zero and a permanent receipt is written. Paid records can never be edited or deleted.
3. **Reports → Payouts** shows what was paid per month and per person. Statements can be printed from Finance.

## Referral partners (outside the company)
- Open the website's **Partner login** link. Your account is created by Admin.
- **Refer a student**: name and phone are enough (Tier 1). Adding both the 10th and 12th certificates (now or later) makes it **Tier 2**, which pays more.
- **My referrals** shows where each student is: *In Sales Counseling*, *Under Paperwork*, *Seat Converted*. You never see staff names or other partners' students. After your commission is paid, the student leaves your list.
- **My earnings** shows what is waiting and what was paid.

## Students (outside the company)
- Open the website's **Student login**. Your username is your phone number; your counselor gives you the password.
- You see a seven-step journey (Counseling → Course & College → Documents → Application → Offer Letter → Fee / Seat Confirmed → Classes Started), any note about what you must do next, and the brochures for your course. If your admission is on hold you see "Please contact your counselor for the next steps."

## Rules that never change (the system enforces them)
- Proof before every stage change; one proof covers one change.
- A lost lead disappears from everyone except Admin (and people Admin gave the right to).
- Paid money is permanent.
- Partners and students can only reach their own page.

## Calling work, applications and admissions

- **Call lists** (Admin, Manager): Call lists > name it, choose the person and which leads, Make list. A logged call ticks the lead off.
- **Counsellors** (Reports): a month of the team and of each person. Admin sets the admissions target there.
- **Course guide** (Admin): Colleges, Courses and Website > edit a course. The guide fields are for staff only. Batches are added on the same form.
- **Application form**: on the lead page, Make a link and send it. The student can send it once; staff can fill it in from the phone app.
- **Admit student** (Paperwork, Manager, Admin): on the lead page. It records batch, fee, payment and receipt and gives the admission number. It does **not** move the stage: keep doing that with proof as before. Only a Manager or Admin can change the fee. Wrong payments are cancelled with a reason, never deleted.
- **Fee balances**: Finance page, or Me > Fee balances in the phone app.
- **Call recording**: tell callers they are recorded. See `mobile/README.md`.

## College and course details (Admin: Settings > Colleges, Courses and Website)

- **Universities** tab: add each university once, then pick it on a course.
- **College**: save it first, then open it again for **Photos** (logo, cover, up to 12 more; public), **Brochure** (PDF) and **Courses**. Contact person and phone are never shown on the website.
- **Course fee table**: set the number of years and whether the fee is per year or per semester, then add one row per fee item. Tick **Optional** for hostel or transport so it is not added to the total. With a table, the total fee is worked out for you.
- Changing a table does not change the fee of students already admitted.
