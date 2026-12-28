# Plan: college and course details, university, fee structure, brochures, photos

Written 28 Dec 2026. **Status: approved 28 Dec 2026 ("go ahead") with the suggested answers in section 7; built (C1 to C3).**

## 1. What you have today

| You asked for | Today | What is needed |
|---|---|---|
| Courses of a college | Yes. Each course belongs to one college | Show and add them from inside the college |
| Fees | One total, plus a free-text "Fee structure" box | A proper fee table |
| University | No | New |
| Duration | Yes, as free text ("4 years") | Add the number of years, used by the fee table |
| College brochure | Yes (PDF), but added from a separate box on the Catalog page | Add it from inside the college |
| College images | No | New |

Because a course already belongs to a college, the same course name at two colleges is two entries, each with its own
university, duration and fee. Nothing has to be reorganised.

## 2. What will be added

### College
- **Logo** (1), **cover photo** (1), **photo gallery** (up to 12, each with a short caption)
- **Brochure** upload inside the college form (PDF, 10 MB)
- **Courses** tab: the college's courses with university, duration and total fee, and an "Add course" button
- Optional extras: address, map link, year established, facilities (one per line), hostel details,
  college contact person and phone (**staff only**, never on the website)

### University (a list you keep)
Name, short name, state, website. Each course picks one from the list, so one college can have courses under
different universities. A list, not a typed box, so the same university is not spelled three ways and visitors can
filter by it. A university in use cannot be deleted.

### Course
- **University** (from the list; may be left empty for autonomous or non-university courses)
- **Duration** in years, and how the fee is charged: per year or per semester
- **Fee table** (below)
- **Course brochure** (PDF, already supported; moves inside the course form)

### Fee table
One row per fee item, one column per year (or semester):

| Fee item | Year 1 | Year 2 | Year 3 | Year 4 | Optional? |
|---|---|---|---|---|---|
| Admission fee | 10,000 | | | | no |
| Tuition fee | 60,000 | 60,000 | 60,000 | 60,000 | no |
| Exam fee | 3,000 | 3,000 | 3,000 | 3,000 | no |
| Hostel | 48,000 | 48,000 | 48,000 | 48,000 | yes |

(Example numbers.) Totals per year and for the whole course are worked out automatically. **Optional** rows
(hostel, transport) are shown but not added to the course total.

- When a course has a fee table, its total fills "Total fee". A course without one keeps the typed total, as now.
- Students already admitted keep the fee agreed with them. Editing a table never changes it.
- Incentives are not affected: they use the separate commission amount.
- The free-text "Fee structure" box stays for notes (scholarships, payment dates).

## 3. Where it shows
- **Staff:** Settings > Catalog. Admin edits, as now.
- **Website:** college page (cover, logo, gallery, brochure, courses with university), course page (university,
  duration, fee table), filter courses by university, compare page shows university.
- **Counsellors (phone app course guide):** university and fee table, also in the WhatsApp text.

## 4. Image rules
- JPG, PNG or WebP, up to 5 MB each. Large photos are made smaller automatically.
- Suggested sizes: logo square 500 x 500; cover 1600 x 900; gallery 1200 x 900.
- College photos are **public** files, so the website loads them fast. Student documents stay private as now.
- You must have the college's permission to use its logo and photos.
- Technical: needs the `Pillow` library added to the server.

## 5. Steps

| Step | Contents |
|---|---|
| C1 | Database and API: University, fee table, college extras and images, upload checks, tests |
| C2 | Catalog screens: university list, college tabs (Details, Photos, Brochure, Courses), fee table editor |
| C3 | Website pages, phone app course guide, demo data, browser tests |

C3 changes the public website pages, which are being redesigned right now, so it starts after that redesign is
committed.

## 6. What to collect from each college

**College (once):** name, city, state, full address, map link, accreditation, website, year established, short
description, facilities, hostel details, contact person and phone, logo, cover photo, 4 to 12 photos, brochure PDF.

**Each course:** course name, university, duration, per year or per semester, eligibility, short description,
every fee item with its amount for each year or semester, which items are optional, registration fee,
intake dates and last date to apply, seats or batches, course brochure PDF.

## 7. Decisions needed (my suggestion is used unless you say otherwise)

1. **Fees on the website:** show the full fee table to everyone. (Alternative: show only the total, table for staff.)
2. **Hostel fees:** include as optional rows. (Open since the first catalog work.)
3. **Who edits:** Admin only, as now.
4. **Extra college fields** in section 2 (address, facilities, contact person and so on): include them.
