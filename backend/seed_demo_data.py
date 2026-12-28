"""Fill the local database with DEMO DATA you can click through, one screen at a time.

    cd backend && DJANGO_DEBUG=True .venv/Scripts/python.exe seed_demo_data.py

Safe to run twice: if the demo people already exist it does nothing. To start from a clean database
use ``reset_local_db.py`` (it wipes the local database, then runs this). Never run against production.
The one exception: a database that already holds the older demo data but not the newer parts gets just those
parts added, one after the other: the second pipeline ("Short Diploma", with its own stages, fields, courses,
campaign and leads), then the Phase 10 part ("Campaign > Pipeline > Stages": the third pipeline "Weekend Batch"
made from some of the Admissions stages, three more campaigns, a shared pipeline, one old lead that does not match
its campaign and a campaign whose pipeline was changed), then the Phase 11 part (the Stage library: every stage linked to a library
entry, a few library stages no pipeline uses yet, and one library stage that was changed so its copies "look different").
If a part fails the older data is left exactly as it was.

Everything is created through the real API, in-process, as the right person (a Sales rep moves their
own lead, Paperwork does the paperwork stages, Finance pays, ...). So every business rule runs: proof
before each stage move, the handoff, the incentive split, Lost reasons. The data cannot be "impossible".

Everyone's password is ``Demo@12345`` (the Admin keeps ``admin`` / ``admin123``). The names, logins and
what to look at on each screen are in docs/demo-data.md. Scenario leads carry a "[Demo]" note in
their activity timeline that says in plain words what they are there to show.
"""
import base64
import contextlib
import json
import os
from datetime import date, timedelta
from decimal import Decimal

import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'core.settings')
django.setup()

from django.conf import settings  # noqa: E402
from django.contrib.auth.models import User  # noqa: E402
from django.core.files.base import ContentFile  # noqa: E402
from django.core.files.uploadedfile import SimpleUploadedFile  # noqa: E402
from django.db import transaction  # noqa: E402
from django.db.models import F, Max  # noqa: E402
from django.utils import timezone  # noqa: E402
from rest_framework.test import APIClient  # noqa: E402

from leads.models import (  # noqa: E402
    Activity, Brochure, CallList, CallRecord, Campaign, College, Course, CourseIntake, CustomField, InternalTask, Lead,
    LeadAuditLog, LeadCustomFieldValue, LeadDocument, LeadHandoff, LeadStage, LostReason, Pipeline, Reminder, Role,
    SplitRule, UserProfile, Workflow, WorkflowLog, IncentiveAccrual, IncentiveAllocation,
    IncentiveEntry, LibraryStage, SalesTarget, University,
)
from leads import stage_library  # noqa: E402
from seed_data import seed  # noqa: E402

PASSWORD = os.environ.get('DEMO_PASSWORD') or 'Demo@12345'  # DEMO_PASSWORD: public test deployments only
MARKER_USER = 'rahul.sales'

PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==')
PDF = b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'

SALES_STEPS = ['Contact Initiated', 'Counseling Done', 'Course & College Selected']
HANDOFF = 'Handoff to Paperwork'
PAPER_STEPS = ['Document Collection', '10th & 12th Verification', 'Application Submitted', 'Offer Letter Received']
WON = 'Fee Paid & Seat Converted'
ROUTE = SALES_STEPS + [HANDOFF] + PAPER_STEPS + [WON]

# username, first name, last name, role key
PEOPLE = [
    ('meera.manager', 'Meera', 'Nair', 'manager'),
    ('rahul.sales', 'Rahul', 'Menon', 'sales'),
    ('priya.sales', 'Priya', 'Sharma', 'sales'),
    ('arjun.sales', 'Arjun', 'Das', 'sales'),
    ('sneha.paperwork', 'Sneha', 'Pillai', 'paperwork'),
    ('vikram.paperwork', 'Vikram', 'Joshi', 'paperwork'),
    ('farhan.finance', 'Farhan', 'Ali', 'finance'),
    ('kavya.marketer', 'Kavya', 'Reddy', 'marketer'),
    ('nikhil.marketer', 'Nikhil', 'Kapoor', 'marketer'),
    ('abhilash.partner', 'Abhilash', 'Thomas', 'b2b_partner'),   # Bright Futures Consultancy
    ('sunita.partner', 'Sunita', 'Rao', 'b2b_partner'),          # EduPath Associates
]

FIRST = ['Aarav', 'Ananya', 'Rohan', 'Diya', 'Karthik', 'Ishita', 'Sanjay', 'Neha', 'Manoj', 'Pooja',
         'Siddharth', 'Lakshmi', 'Imran', 'Fatima', 'Gautam', 'Revathi', 'Harish', 'Tanvi', 'Yash', 'Meghana',
         'Varun', 'Aishwarya', 'Dev', 'Nandini', 'Suresh', 'Kritika', 'Faisal', 'Anjali', 'Mohan', 'Swati']
LAST = ['Iyer', 'Gupta', 'Khan', 'Nambiar', 'Patel', 'Singh', 'Chatterjee', 'Fernandes', 'Reddy', 'Kulkarni',
        'Bhat', 'Mishra']

# The second demo pipeline. Stage conventions follow Admissions (seed_data.py). Everyone is on the Sales lane
# (no Paperwork team); Lost / Next Intake are "not tied to a team", like the Admissions exits.
SD_NAME = 'Short Diploma'
# name, colour, order, is_final, probability, kind, team lane, student step
SD_STAGES = [
    ('Enquiry', '#3b82f6', 1, False, 10, 'open', 'sales', 1),
    ('Counselling', '#8b5cf6', 2, False, 35, 'open', 'sales', 1),
    ('Documents', '#0ea5e9', 3, False, 65, 'open', 'sales', 3),
    ('Enrolled', '#22c55e', 4, False, 100, 'won', 'sales', 6),
    ('Course Completed', '#16a34a', 5, True, 100, 'closed', 'sales', 7),
    ('Lost', '#ef4444', 6, True, 0, 'lost', 'none', None),
    ('Next Intake', '#eab308', 7, True, 0, 'next_intake', 'none', None),
]
SD_STAGES_NAMES = [stage[0] for stage in SD_STAGES]
SD_ROUTE = ['Enquiry', 'Counselling', 'Documents', 'Enrolled']
SD_ENROLLED = 'Enrolled'
# key, label, type, choices, help text, section, required, asked on the website, required from this stage
SD_FIELDS = [
    ('level', 'Current level', 'dropdown', ['Beginner', 'Intermediate', 'Advanced'],
     'Pick the closest match to your current skill.', 'About the student', True, True, None),
    ('marks', 'Previous marks (%)', 'number', [], 'Percentage in the last exam.', 'About the student', False, False, None),
    ('start', 'Preferred start date', 'date', [], 'When the student would like to begin.', 'Course plan', False, False, None),
    ('id_proof', 'ID proof number', 'text', [], 'Aadhaar, passport or any government ID number.', 'Documents', True, False,
     'Documents'),
]
SD_DM, SD_WEB = 'Diploma in Digital Marketing (6 months)', 'Diploma in Web Development (6 months)'
# name, college, commissionable amount, total fee, duration, eligibility, description
SD_COURSES = [
    (SD_DM, 'Lotus Institute of Management', 12000, 85000, '6 months', '12th pass, no experience needed',
     'Social media, search ads, e-mail and analytics: a hands-on short diploma (demo data).'),
    (SD_WEB, 'Greenfield Institute of Technology', 15000, 110000, '6 months', '12th pass with basic computer knowledge',
     'HTML, CSS, JavaScript and a small database project (demo data).'),
]
SD_CAMPAIGN = 'Skill Up: Short Diplomas 2027'
SD_REP = 'tara.sales'      # a Sales rep who may only work in Short Diploma

# The Phase 10 demo: "a campaign is connected to a pipeline, and the pipeline has the stages".
# 1. A third pipeline made from SOME of the Admissions stages (copy API), reordered, one renamed.
#    Lost / Next Intake / Domestic come along by themselves.
WB_NAME = 'Weekend Batch'
WB_DESCRIPTION = ('Made from some of the Admissions stages for weekend open days: counselling happens on the day, then a '
                  'follow-up call. No Paperwork team.')
# (Admissions stage, new name or None), in the new pipeline's order
WB_PICKS = [('New Lead', None), ('Counseling Done', None), ('Contact Initiated', 'First call'),
            ('Course & College Selected', None), ('Fee Paid & Seat Converted', None)]
WB_ROUTE = ['New Lead', 'Counseling Done', 'First call', 'Course & College Selected', 'Fee Paid & Seat Converted']
WB_STAGE_NAMES = WB_ROUTE + ['Lost', 'Next Intake', 'Domestic']
WB_CAMPAIGN = 'Weekend Batch Open Day'
# 2. A second Short Diploma campaign (shared pipeline), a small standard-pipeline campaign later connected to
#    Weekend Batch (its leads move along), and one old lead that does not match.
SD_SECOND_CAMPAIGN = 'Skill Up: Evening Classes'
AUTUMN_CAMPAIGN = 'Autumn Trial Intake'
OLD_LEAD_NAME = 'Harini Subramanian'

# The Phase 11 demo: the Stage library. Every demo stage is linked to a library stage; three library stages are
# unused by any pipeline; one was changed AFTER copying, so the Update pipelines preview has content. No leads added.
LIB_MARKER = 'Campus Visit'          # the top-up on an older database is keyed on this library stage
LIB_UNUSED = [
    {'name': LIB_MARKER, 'color': '#0ea5e9', 'probability': 45, 'kind': 'open', 'team': 'sales',
     'partner_label': 'Visiting the campus', 'student_label': 'Campus visit'},
    {'name': 'Parent Meeting', 'color': '#f59e0b', 'probability': 55, 'kind': 'open', 'team': 'sales',
     'partner_label': 'Meeting the family', 'student_label': 'Family meeting'},
    {'name': 'Scholarship Review', 'color': '#8b5cf6', 'probability': 65, 'kind': 'open', 'team': 'paperwork',
     'partner_label': 'Scholarship being checked', 'student_label': 'Scholarship review', 'student_step': 4},
]
LIB_CHANGED = 'Counseling Done'      # an Admissions stage that Weekend Batch also has
LIB_CHANGES = {'color': '#0ea5e9', 'partner_label': 'Counselling session completed'}

_state = {'phone': 9800000100, 'name': 0, 'ages': {}}
_clients = {}
_stage = {}
_lost = {}
_sd = {'pipeline': None, 'stage': {}, 'field': {}, 'course': {}, 'slug': {}, 'campaign': None, 'guardian': None}
_wb = {'pipeline': None, 'stage': {}, 'campaign': None}


# ── small helpers ────────────────────────────────────────────────────────────
def next_phone():
    _state['phone'] += 7
    return str(_state['phone'])


def next_name():
    i = _state['name']
    _state['name'] += 1
    return f'{FIRST[i % len(FIRST)]} {LAST[(i + i // len(FIRST)) % len(LAST)]}'


def api(username=None):
    if username not in _clients:
        client = APIClient(HTTP_HOST='localhost')
        if username:
            client.force_authenticate(User.objects.get(username=username))
        _clients[username] = client
    return _clients[username]


def call(who, method, url, data=None, expect=(200, 201), fmt='json'):
    extra = {} if method in ('get', 'delete') else {'format': fmt}
    response = getattr(api(who), method)(f'/api/{url}', data, **extra)
    if response.status_code not in expect:
        raise RuntimeError(f'{who} {method.upper()} {url} -> {response.status_code}: {response.content[:500]!r}')
    return response.json() if response.content else None


def upload(name, data):
    return SimpleUploadedFile(name, data, content_type='application/pdf' if name.endswith('.pdf') else 'image/png')


def ago(days=0, hours=0):
    return timezone.now() - timedelta(days=days, hours=hours)


def person(username, first, last, role_key, active=True):
    user, _ = User.objects.get_or_create(username=username, defaults={'email': f'{username}@example.com'})
    user.first_name, user.last_name, user.is_active = first, last, active
    user.set_password(PASSWORD)
    user.save()
    UserProfile.objects.update_or_create(user=user, defaults={'role': Role.objects.get(key=role_key)})
    return user


def uid(username):
    return User.objects.get(username=username).id


# ── building blocks that go through the API ──────────────────────────────────
def add_lead(by, age_days=10, name=None, **fields):
    body = {'name': name or next_name(), 'phone': next_phone(), 'stage': _stage['New Lead'], **fields}
    lead = call(by, 'post', 'leads/', body, expect=(201,))
    _state['ages'][lead['id']] = age_days
    return lead['id']


def proof(by, lead_id, category=None, pdf=False):
    body = {'lead': str(lead_id), 'file': upload('receipt.pdf' if pdf else 'proof.png', PDF if pdf else PNG)}
    if category:
        body['category'] = category
    call(by, 'post', 'documents/', body, expect=(201,), fmt='multipart')


def move(by, lead_id, stage_name, **extra):
    """Upload proof first (the server insists), then move the lead, exactly like a real rep."""
    if stage_name == WON:
        proof(by, lead_id, category='fee_receipt', pdf=True)
    else:
        proof(by, lead_id)
    call(by, 'patch', f'leads/{lead_id}/', {'stage': _stage[stage_name], **extra})


def progress(lead_id, upto, sales=('rahul.sales',), pw=('sneha.paperwork',)):
    """Walk a new lead along the normal route up to (and including) ``upto``. Sales reps take the
    Sales steps in turn, Paperwork people the Paperwork steps; Admin reassigns the lead between reps."""
    stops = ROUTE[:ROUTE.index(upto) + 1]
    sales_part = [s for s in stops if s in SALES_STEPS or s == HANDOFF]
    paper_part = [s for s in stops if s in PAPER_STEPS or s == WON]
    lead = call('admin', 'get', f'leads/{lead_id}/')
    if lead['assigned_to'] is None:
        call('admin', 'patch', f'leads/{lead_id}/', {'assigned_to': uid(sales[0])})
    for who, steps in zip(sales, _chunks(sales_part, len(sales))):
        if steps:
            call('admin', 'patch', f'leads/{lead_id}/', {'assigned_to': uid(who)})
        for step in steps:
            move(who, lead_id, step)
    for who, steps in zip(pw, _chunks(paper_part, len(pw))):
        for step in steps:
            move(who, lead_id, step)


def _chunks(items, parts):
    """Split ``items`` into ``parts`` consecutive pieces, the earlier pieces first (some may be empty)."""
    size, extra = divmod(len(items), parts)
    out, start = [], 0
    for i in range(parts):
        end = start + size + (1 if i < extra else 0)
        out.append(items[start:end])
        start = end
    return out


def go_lost(by, lead_id, reason, note=''):
    proof(by, lead_id)
    call(by, 'patch', f'leads/{lead_id}/', {'stage': _stage['Lost'], 'lost_reason_ref': _lost[reason], 'lost_reason': note})


def exit_to(by, lead_id, stage_name, reason):
    """Next Intake and Domestic need a written reason, like Lost does."""
    proof(by, lead_id)
    call(by, 'patch', f'leads/{lead_id}/', {'stage': _stage[stage_name], 'lost_reason': reason})


def set_won_money(lead_id, course_id):
    call('admin', 'patch', f'leads/{lead_id}/', {'course': course_id})


# ── things written straight to the database (they need back-dated times) ─────
def note(lead_id, username, kind, text, days_ago=0, hours_ago=0):
    row = Activity.objects.create(lead_id=lead_id, user_id=uid(username), activity_type=kind, note=text)
    when = ago(days_ago, hours_ago)
    Activity.objects.filter(pk=row.pk).update(timestamp=when)
    Lead.objects.filter(pk=lead_id).update(last_contacted_at=when, last_contacted_by_id=uid(username))


def demo_note(lead_id, text):
    """The plain-words explanation of why this lead exists in the demo. Written by Admin, because Admin's
    own notes never count as work on a lead (so they cannot change who earns an incentive)."""
    note(lead_id, 'admin', 'task', f'[Demo] {text}', days_ago=0, hours_ago=1)


def remind(lead_id, username, hours_from_now, text, status='pending'):
    Reminder.objects.create(lead_id=lead_id, user_id=uid(username), note=text, status=status,
                            scheduled_at=timezone.now() + timedelta(hours=hours_from_now))


def phone_call(lead_id, username, minutes, summary, days_ago=1):
    row = CallRecord.objects.create(lead_id=lead_id, user_id=uid(username), duration=minutes * 60, summary=summary,
                                    recording_url='https://example.com/demo-call-recording.mp3')
    CallRecord.objects.filter(pk=row.pk).update(timestamp=ago(days_ago))


# ── the sections ─────────────────────────────────────────────────────────────
def make_people():
    admin = User.objects.get(username='admin')
    admin.first_name, admin.last_name = 'Asha', 'Founder'
    admin.save()
    for username, first, last, role in PEOPLE:
        person(username, first, last, role)
    person('deepak.sales', 'Deepak', 'Verma', 'sales', active=False)   # left the company: shows as Inactive


def make_catalog():
    colleges = {}
    for name, city, state, status, text in [
        ('Sunrise College of Nursing', 'Bengaluru', 'Karnataka', 'active', 'Demo college: nursing and allied health.'),
        ('Lotus Institute of Management', 'Pune', 'Maharashtra', 'active', 'Demo college: business and management.'),
        ('Greenfield Institute of Technology', 'Hyderabad', 'Telangana', 'active', 'Demo college: engineering and IT.'),
        ('Harbour Paramedical Academy', 'Kochi', 'Kerala', 'active', 'Demo college: paramedical and pharmacy.'),
        ('Riverside Law College', 'Lucknow', 'Uttar Pradesh', 'draft', 'Still a DRAFT: it must NOT appear on the public website.'),
    ]:
        colleges[name] = College.objects.create(
            name=name, city=city, state=state, status=status, description=text,
            accreditation='Sample accreditation text (demo data)', website='https://example.com')
    courses = {}
    for name, college, amount, fee, duration, eligibility, status in [
        ('B.Sc Nursing', 'Sunrise College of Nursing', 60000, 480000, '4 years', '12th with Physics, Chemistry, Biology', 'active'),
        ('GNM Nursing', 'Sunrise College of Nursing', 30000, 240000, '3.5 years', '12th pass (any stream)', 'active'),
        ('MBA (Marketing & Finance)', 'Lotus Institute of Management', 45000, 520000, '2 years', 'Any graduate', 'active'),
        ('BBA', 'Lotus Institute of Management', 25000, 270000, '3 years', '12th pass', 'active'),
        ('B.Tech Computer Science', 'Greenfield Institute of Technology', 55000, 640000, '4 years', '12th with Maths and Physics', 'active'),
        ('BMLT (Medical Lab Technology)', 'Harbour Paramedical Academy', 28000, 200000, '3 years', '12th with Biology', 'active'),
        ('D.Pharm', 'Harbour Paramedical Academy', 20000, 150000, '2 years', '12th with Physics, Chemistry, Biology/Maths', 'active'),
        ('LLB (3 years)', 'Riverside Law College', 35000, 210000, '3 years', 'Any graduate', 'draft'),
    ]:
        course = Course.objects.create(
            name=name, college=colleges[college], commissionable_amount=Decimal(amount), fee_total=Decimal(fee),
            duration=duration, eligibility=eligibility, status=status, description=f'{name} at {college} (demo data).',
            fee_structure='Year 1: 40%, Year 2: 25%, Year 3: 20%, Year 4: 15%')
        CourseIntake.objects.create(course=course, label='January 2027', start_date=date(2027, 1, 15),
                                    application_deadline=date(2027, 1, 5))
        CourseIntake.objects.create(course=course, label='August 2027', start_date=date(2027, 8, 2),
                                    application_deadline=date(2027, 7, 15))
        courses[name] = course
    brochure = Brochure(title='Sunrise College of Nursing: prospectus 2027', college=colleges['Sunrise College of Nursing'],
                        uploaded_by=User.objects.get(username='admin'))
    brochure.file.save('sunrise-prospectus-2027.pdf', ContentFile(PDF), save=True)
    if not SplitRule.objects.exists():
        SplitRule.objects.create(marketer_pct=20, sales_pct=30, paperwork_pct=20, admin_pct=30,
                                 b2b_tier1_pct=10, b2b_tier2_pct=20, created_by=User.objects.get(username='admin'))
    return {name: course.id for name, course in courses.items()}


def make_campaigns():
    out = {}
    for name, status, budget, start, end, users, text in [
        ('Nursing Admissions Drive 2027', 'active', 150000, date(2026, 11, 1), date(2027, 2, 28), ['kavya.marketer'], 'Google and Facebook ads for B.Sc and GNM Nursing.'),
        ('Instagram Reels: MBA Open House', 'active', 60000, date(2026, 12, 1), date(2027, 1, 31), ['nikhil.marketer'], 'Short videos driving MBA open-house sign-ups.'),
        ('Diwali Early-Bird Offer', 'completed', 40000, date(2026, 10, 10), date(2026, 11, 15), ['kavya.marketer'], 'Finished campaign: use it to see a completed one.'),
        ('Regional Newspaper Ads', 'planned', 80000, date(2027, 1, 10), date(2027, 3, 10), [], 'Planned: no leads yet.'),
        ('Parent Seminars (Kerala)', 'paused', 25000, date(2026, 11, 20), date(2027, 1, 20), ['nikhil.marketer'], 'Paused while the venue is rebooked.'),
    ]:
        campaign = Campaign.objects.create(name=name, status=status, budget=Decimal(budget), start_date=start, end_date=end,
                                           description=text)
        campaign.assigned_users.set([User.objects.get(username=u) for u in users])
        out[name] = campaign.id
    return out


def make_custom_fields():
    return {label: CustomField.objects.create(label=label, name=slug, field_type=kind).id for label, slug, kind in [
        ('Parent / Guardian Name', 'parent-guardian-name', 'text'),
        ('NEET Score', 'neet-score', 'number'),
        ('Annual Family Income', 'annual-family-income', 'currency'),
        ('Counselling Date', 'counselling-date', 'date'),
        ('Hostel Needed', 'hostel-needed', 'checkbox'),
    ]}


def marketing_intake(courses, camp):
    """Leads that arrive from outside: marketers, the website, a bulk file, partners, WhatsApp / ads."""
    out = {}
    nursing, drive = courses['B.Sc Nursing'], camp['Nursing Admissions Drive 2027']
    # Kavya adds leads herself (source = Marketer, she earns the lead-source share if they convert)
    out['kavya'] = [add_lead('kavya.marketer', age_days=a, campaign=c, lead_source=src, preferred_course_text=pref,
                             place=place, qualification=q, age=ag, email=f'enquiry{i}@example.com')
                    for i, (a, c, src, pref, place, q, ag) in enumerate([
                        (30, drive, 'Facebook ad', 'B.Sc Nursing', 'Kochi', '12th (Science)', 18),
                        (26, drive, 'Google ad', 'B.Sc Nursing', 'Thrissur', '12th (Science)', 18),
                        (21, drive, 'Facebook ad', 'GNM Nursing', 'Mysuru', '12th (Arts)', 19),
                        (33, camp['Diwali Early-Bird Offer'], 'Diwali offer SMS', 'BBA', 'Pune', '12th (Commerce)', 18),
                        (31, camp['Diwali Early-Bird Offer'], 'Diwali offer SMS', 'D.Pharm', 'Nagpur', '12th (Science)', 19),
                    ])]
    out['nikhil'] = [add_lead('nikhil.marketer', age_days=a, campaign=camp['Instagram Reels: MBA Open House'],
                              lead_source='Instagram', preferred_course_text='MBA (Marketing & Finance)', place=place,
                              qualification='Graduate', age=ag)
                     for a, place, ag in [(9, 'Bengaluru', 24), (6, 'Chennai', 26), (2, 'Hyderabad', 23)]]
    # Admin types a few in by hand (source = Admin single)
    out['admin'] = [add_lead('admin', age_days=a, lead_source='Walk-in', preferred_course_text=pref, place=place,
                             qualification=q, age=ag, email=f'walkin{i}@example.com', course=courses[pref] if pref in courses else None)
                    for i, (a, pref, place, q, ag) in enumerate([
                        (14, 'BMLT (Medical Lab Technology)', 'Kozhikode', '12th (Science)', 19),
                        (11, 'B.Tech Computer Science', 'Hyderabad', '12th (Science)', 18),
                        (4, 'BBA', 'Pune', '12th (Commerce)', 18),
                    ])]
    # Website inquiries (no login: the public form)
    out['website'] = []
    for course_name, msg in [('B.Sc Nursing', 'Is hostel available? What is the total fee?'),
                             ('MBA (Marketing & Finance)', 'Do you accept CAT/MAT scores?'),
                             ('D.Pharm', 'Is there a scholarship for girls?')]:
        course_slug = Course.objects.get(name=course_name).slug
        before = set(Lead.objects.values_list('id', flat=True))
        call(None, 'post', 'public/inquiries/', {'name': next_name(), 'phone': next_phone(), 'email': 'student@example.com',
                                                 'course': course_slug, 'message': msg}, expect=(200, 201))
        fresh = set(Lead.objects.values_list('id', flat=True)) - before
        for lead_id in fresh:
            _state['ages'][lead_id] = 3
            out['website'].append(lead_id)
    # Bulk upload: a CSV from an education fair, shared equally between the three reps
    fair = ['Name,Phone,Email,Course,Parent / Guardian Name']
    for i in range(7):
        fair.append(f'{next_name()},{next_phone()},fair{i}@example.com,{["MBA", "BBA", "B.Sc Nursing", "GNM", "D.Pharm", "BMLT", "B.Tech CSE"][i]},Mr. Guardian {i + 1}')
    duplicate_phone = Lead.objects.get(pk=out['admin'][0]).phone
    fair.append(f'Already Here,{duplicate_phone},,MBA,Skipped on purpose (phone already in the CRM)')
    fair.append('Missing Phone,12,,BBA,Skipped on purpose (invalid phone number)')
    before = set(Lead.objects.values_list('id', flat=True))
    call('admin', 'post', 'leads/import_file/', {
        'file': SimpleUploadedFile('december_education_fair_visitors.csv', '\n'.join(fair).encode(), content_type='text/csv'),
        'mode': 'commit', 'strategy': 'skip', 'campaign': str(camp['Instagram Reels: MBA Open House']),
        'assign': json.dumps({'mode': 'round_robin', 'user_ids': [uid('rahul.sales'), uid('priya.sales'), uid('arjun.sales')]}),
    }, fmt='multipart')
    out['bulk'] = sorted(set(Lead.objects.values_list('id', flat=True)) - before)
    for lead_id in out['bulk']:
        _state['ages'][lead_id] = 5
    # B2B partners: Tier 2 = both certificates given, Tier 1 = phone number only
    out['partner'] = {}
    for who, rows in [('abhilash.partner', [('tier2', 24), ('tier1', 19), ('tier1', 12), ('tier2', 8), ('tier1', 3)]),
                      ('sunita.partner', [('tier1', 22), ('tier2', 15), ('tier1', 6)])]:
        ids = []
        for tier, days in rows:
            files = {'certificate_10th': upload('10th-marksheet.pdf', PDF), 'certificate_12th': upload('12th-marksheet.pdf', PDF)} if tier == 'tier2' else {}
            body = call(who, 'post', 'partner/leads/', {'name': next_name(), 'phone': next_phone(), **files}, expect=(201,), fmt='multipart')
            ids.append(body['id'])
            _state['ages'][body['id']] = days
        out['partner'][who] = ids
    # WhatsApp and ad-platform leads: the server tags them from their webhook; here we tag them directly
    out['other'] = []
    for source, label, days in [('whatsapp', 'WhatsApp', 7), ('whatsapp', 'WhatsApp', 2), ('integration', 'Google Sheets / ads', 10), ('integration', 'Google Sheets / ads', 1)]:
        lead_id = add_lead('admin', age_days=days)
        Lead.objects.filter(pk=lead_id).update(source=source, lead_source=label)
        out['other'].append(lead_id)
    return out


def sales_pipeline(intake, courses, camp):
    """Leads at every Sales stage, with reps, calls, notes and follow-ups. Returns ids by scenario."""
    out = {}
    nursing, mba, bba, btech = courses['B.Sc Nursing'], courses['MBA (Marketing & Finance)'], courses['BBA'], courses['B.Tech Computer Science']

    # Shared Sales queue: nobody owns these yet. A rep can claim them.
    queue = intake['kavya'][:2] + intake['nikhil'][:1] + intake['website'][:2] + intake['other'][:1]
    for lead_id in queue:
        demo_note(lead_id, 'Waiting in the shared Sales queue. Log in as a Sales rep and press "Claim this lead".')
    # Two are claimed by the reps themselves
    call('priya.sales', 'post', f"leads/{intake['kavya'][2]}/claim/", {}, expect=(200, 201))
    call('rahul.sales', 'post', f"leads/{intake['website'][2]}/claim/", {}, expect=(200, 201))
    out['claimed'] = [intake['kavya'][2], intake['website'][2]]

    # New Lead, already assigned, nothing done yet
    out['new_assigned'] = intake['bulk']   # the bulk upload already shared these between the reps; they stay at "New Lead"

    # One lead per Sales stage per rep
    def worker(rep, upto, days, course=None, **fields):
        lead_id = add_lead('admin', age_days=days, assigned_to=uid(rep), course=course, **fields)
        if upto:
            progress(lead_id, upto, sales=(rep,))
        return lead_id

    out['contact'] = [worker('rahul.sales', 'Contact Initiated', 12, nursing, preferred_course_text='B.Sc Nursing'),
                      worker('priya.sales', 'Contact Initiated', 9, mba),
                      worker('arjun.sales', 'Contact Initiated', 6, btech)]
    out['counseling'] = [worker('rahul.sales', 'Counseling Done', 18, nursing),
                         worker('priya.sales', 'Counseling Done', 16, bba),
                         worker('arjun.sales', 'Counseling Done', 13, mba)]
    out['selected'] = [worker('priya.sales', 'Course & College Selected', 22, nursing),
                       worker('arjun.sales', 'Course & College Selected', 20, courses['BMLT (Medical Lab Technology)']),
                       worker('rahul.sales', 'Course & College Selected', 17, courses['D.Pharm'])]
    # Marketer and partner leads that a rep picked up and is now working
    for lead_id, rep, upto in [(intake['kavya'][3], 'priya.sales', 'Counseling Done'), (intake['kavya'][4], 'rahul.sales', 'Contact Initiated'),
                               (intake['nikhil'][1], 'arjun.sales', 'Contact Initiated'), (intake['nikhil'][2], 'priya.sales', None)]:
        call('admin', 'patch', f'leads/{lead_id}/', {'assigned_to': uid(rep), 'course': mba if lead_id in intake['nikhil'] else bba})
        if upto:
            progress(lead_id, upto, sales=(rep,))
    ab = intake['partner']['abhilash.partner']
    for lead_id, rep, upto in [(ab[1], 'arjun.sales', 'Counseling Done'), (ab[3], 'rahul.sales', 'Contact Initiated')]:
        call('admin', 'patch', f'leads/{lead_id}/', {'assigned_to': uid(rep), 'course': nursing})
        progress(lead_id, upto, sales=(rep,))
    out['marketer_worked'] = [intake['kavya'][3], intake['kavya'][4], intake['nikhil'][1], intake['nikhil'][2]]

    # Two leads Admin moved without proof (Admin may skip the rule): they show up in Reports > Proof completeness
    for lead_id, rep in [(intake['other'][1], 'rahul.sales'), (intake['other'][3], 'priya.sales')]:
        call('admin', 'patch', f'leads/{lead_id}/', {'assigned_to': uid(rep), 'stage': _stage['Contact Initiated']})
        demo_note(lead_id, 'Admin moved this lead to Contact Initiated WITHOUT proof (Admin may). Reports > Proof completeness counts it as "without proof".')
    out['no_proof'] = [intake['other'][1], intake['other'][3]]

    # Explanations a tester can read on the lead itself
    demo_note(out['contact'][0], 'First contact made. Look at the timeline: every stage change has proof attached.')
    demo_note(out['counseling'][0], 'Counseling is done. A follow-up reminder is OVERDUE for this lead (see Dashboard reminders).')
    demo_note(out['selected'][0], 'Ready to hand off to Paperwork: course and college are chosen.')
    demo_note(intake['kavya'][3], 'Came from the Diwali campaign by Kavya (Marketer). If it converts she earns the lead-source share.')
    return out


def paperwork_pipeline(courses):
    out = {}
    nursing, mba, bba = courses['B.Sc Nursing'], courses['MBA (Marketing & Finance)'], courses['BBA']
    plan = [('Handoff to Paperwork', 'rahul.sales', nursing, 25), ('Handoff to Paperwork', 'priya.sales', bba, 23),
            ('Document Collection', 'rahul.sales', nursing, 30), ('Document Collection', 'arjun.sales', mba, 28),
            ('Document Collection', 'priya.sales', courses['GNM Nursing'], 27),
            ('10th & 12th Verification', 'arjun.sales', courses['BMLT (Medical Lab Technology)'], 34),
            ('10th & 12th Verification', 'priya.sales', nursing, 32),
            ('Application Submitted', 'rahul.sales', mba, 38), ('Application Submitted', 'arjun.sales', courses['B.Tech Computer Science'], 36),
            ('Offer Letter Received', 'priya.sales', nursing, 41), ('Offer Letter Received', 'rahul.sales', bba, 39)]
    for upto, rep, course, days in plan:
        lead_id = add_lead('admin', age_days=days, assigned_to=uid(rep), course=course, qualification='12th (Science)', age=18)
        progress(lead_id, upto, sales=(rep,), pw=('sneha.paperwork', 'vikram.paperwork'))
        out.setdefault(upto, []).append(lead_id)
    # What the student still has to do (visible to them in the Student portal)
    Lead.objects.filter(pk=out['Offer Letter Received'][0]).update(
        pending_action_note='Pay the first-year fee of Rs 1,20,000 by 10 January and upload the receipt.')
    Lead.objects.filter(pk=out['Document Collection'][0]).update(
        pending_action_note='Please upload your 12th mark sheet and a passport-size photo.')
    # Certificates uploaded by Paperwork
    proof('sneha.paperwork', out['Document Collection'][1], category='cert_10th')
    proof('sneha.paperwork', out['Document Collection'][1], category='cert_12th')
    demo_note(out['Handoff to Paperwork'][0], 'Just handed over by Sales. Sales can no longer see it; Paperwork can.')
    demo_note(out['Document Collection'][0], 'Waiting for the student\'s 12th mark sheet (see the "what you still have to do" note).')
    demo_note(out['Offer Letter Received'][0], 'Offer letter is in. The student must pay the first-year fee next.')
    return out


def conversions(intake, courses):
    """Admissions that reached "Fee Paid & Seat Converted", with every kind of incentive situation."""
    out = {}
    nursing, mba, bba, btech = courses['B.Sc Nursing'], courses['MBA (Marketing & Finance)'], courses['BBA'], courses['B.Tech Computer Science']
    ab, su = intake['partner']['abhilash.partner'], intake['partner']['sunita.partner']

    def take(lead_id, course, sales, pw, days_hint=None):
        call('admin', 'patch', f'leads/{lead_id}/', {'course': course})
        progress(lead_id, WON, sales=sales, pw=pw)

    # First batch (one person worked each part: shares are given out automatically), then Finance pays some people
    own = add_lead('admin', age_days=55, lead_source='Walk-in', course=nursing, place='Kollam', qualification='12th (Science)', age=18)
    take(own, nursing, ('rahul.sales',), ('sneha.paperwork',))
    out['own_lead'] = own
    marketer_lead = add_lead('kavya.marketer', age_days=52, campaign=Campaign.objects.get(name='Diwali Early-Bird Offer').id,
                             preferred_course_text='MBA', lead_source='Diwali offer SMS')
    take(marketer_lead, mba, ('priya.sales',), ('sneha.paperwork',))
    out['marketer_lead'] = marketer_lead
    take(ab[0], bba, ('arjun.sales',), ('vikram.paperwork',))      # Tier 2 partner lead
    out['partner_tier2'] = ab[0]
    take(su[0], btech, ('rahul.sales',), ('sneha.paperwork',))     # Tier 1 partner lead
    out['partner_tier1'] = su[0]
    # Finance pays four people now (the others stay "payable" so Finance has something to do)
    for person_name, ref, days in [('rahul.sales', 'NEFT-DEMO-0001', 9), ('sneha.paperwork', 'NEFT-DEMO-0002', 9),
                                   ('kavya.marketer', 'UPI-DEMO-0003', 8), ('abhilash.partner', 'NEFT-DEMO-0004', 8)]:
        call('farhan.finance', 'post', 'incentives/settle/', {
            'user': uid(person_name), 'reference': ref, 'paid_on': (date.today() - timedelta(days=days)).isoformat(),
            'notes': 'Demo payout for the first four conversions'}, expect=(201,))
    # Second batch: not paid yet
    two_reps = add_lead('admin', age_days=40, lead_source='Walk-in', course=mba)
    take(two_reps, mba, ('rahul.sales', 'priya.sales'), ('sneha.paperwork',))
    out['two_sales_reps_undecided'] = two_reps          # Admin has NOT decided who earns the Sales share
    decided = add_lead('admin', age_days=44, lead_source='Walk-in', course=nursing)
    take(decided, nursing, ('priya.sales', 'arjun.sales'), ('vikram.paperwork',))
    call('admin', 'post', 'incentives/allocate/', {
        'lead': decided, 'team': 'sales', 'reason': 'Priya found the student and did most of the counselling; Arjun closed it.',
        'splits': [{'user': uid('priya.sales'), 'percent': 60}, {'user': uid('arjun.sales'), 'percent': 40}]})
    out['two_sales_reps_decided'] = decided
    two_pw = add_lead('admin', age_days=37, lead_source='Walk-in', course=bba)
    take(two_pw, bba, ('arjun.sales',), ('sneha.paperwork', 'vikram.paperwork'))
    out['two_paperwork_undecided'] = two_pw
    reversed_lead = add_lead('admin', age_days=36, lead_source='Walk-in', course=bba)
    take(reversed_lead, bba, ('priya.sales',), ('vikram.paperwork',))
    call('admin', 'post', 'incentives/reverse/', {'lead': reversed_lead, 'reason': 'Student withdrew within the refund window; fee refunded.'})
    out['reversed'] = reversed_lead
    sunita_second = su[1]
    take(sunita_second, nursing, ('arjun.sales',), ('sneha.paperwork',))
    out['partner_payable'] = sunita_second
    # A conversion with no course set: the incentive could not be worked out
    no_course = add_lead('admin', age_days=33, lead_source='Walk-in')
    progress(no_course, WON, sales=('rahul.sales',), pw=('sneha.paperwork',))
    out['no_course'] = no_course

    demo_note(own, 'A clean conversion: one rep and one paperwork person, so their shares were given automatically.')
    demo_note(two_reps, 'Two Sales reps worked this lead. The Sales share is WAITING for Admin to choose who earns it (Finance screen).')
    demo_note(decided, 'Two Sales reps worked it and Admin already split the share 60/40 with a written reason.')
    demo_note(two_pw, 'Two Paperwork people worked it: the Paperwork share is waiting for Admin to decide.')
    demo_note(reversed_lead, 'The conversion was reversed after the student withdrew. Nothing was deleted; the history stays.')
    demo_note(no_course, 'Converted with NO course set, so no incentive was calculated. Set the course, then press Calculate.')
    demo_note(marketer_lead, 'Added by Kavya (Marketer): she is paid the lead-source share. Already paid by Finance.')
    demo_note(ab[0], 'A Tier 2 partner referral (both certificates given): the partner earns 20%. Already paid.')
    demo_note(sunita_second, 'A Tier 2 partner referral that converted but is not paid yet (shows as "payable" in the partner portal).')
    return out


def class_started_and_students(conv, paper):
    out = {}
    for key in ('own_lead', 'partner_tier2'):
        lead_id = conv[key]
        call('admin', 'post', f'leads/{lead_id}/confirm_class_start/', {'evidence': upload('attendance-sheet.pdf', PDF)}, fmt='multipart')
        out.setdefault('closed', []).append(lead_id)
    # Student logins (username = the phone number)
    for lead_id in [conv['own_lead'], paper['Offer Letter Received'][0], paper['Document Collection'][0]]:
        result = call('admin', 'post', f'leads/{lead_id}/create_student_login/', {'password': PASSWORD}, expect=(201,))
        out.setdefault('students', []).append((lead_id, result['username']))
    return out


def exits(intake, sales, courses):
    """Lost, Next Intake and Domestic leads, plus one that was restored from the Lost Vault."""
    out = {'lost': [], 'next': [], 'domestic': []}
    reasons = [('Fees too high', 'rahul.sales', 28), ('Joined another institute', 'priya.sales', 25), ('Not interested', 'arjun.sales', 21),
               ('Unreachable', 'rahul.sales', 19), ('Other', 'priya.sales', 15), ('Not eligible', 'arjun.sales', 12)]
    known = set(LostReason.objects.values_list('name', flat=True))
    missing = [r[0] for r in reasons if r[0] not in known]
    if missing:
        raise RuntimeError(f'These Lost reasons are not in the database: {missing}. Known: {sorted(known)}')
    for i, (reason, rep, days) in enumerate(reasons):
        lead_id = add_lead('admin', age_days=days, assigned_to=uid(rep), course=courses['BBA'])
        progress(lead_id, SALES_STEPS[min(i, 2)], sales=(rep,))
        go_lost(rep, lead_id, reason, 'Parents want a college closer to home.' if reason == 'Other' else '')
        out['lost'].append((lead_id, reason))
    demo_note(out['lost'][0][0], 'Marked Lost with a standard reason. Admin sees it in the Lost Vault together with the proof.')
    other = [lead_id for lead_id, reason in out['lost'] if reason == 'Other'][0]
    demo_note(other, 'Lost with the reason "Other": a written note is mandatory for this one.')
    # Restore one from the vault (Admin only, with a written reason)
    restore_id = add_lead('admin', age_days=24, assigned_to=uid('arjun.sales'), course=courses['B.Tech Computer Science'])
    progress(restore_id, 'Counseling Done', sales=('arjun.sales',))
    go_lost('arjun.sales', restore_id, reasons[0][0])
    call('admin', 'post', f'lost-vault/{restore_id}/restore/', {'reason': 'Student called back: fee instalments agreed with the college.',
                                                                    'stage': _stage['Contact Initiated']}, expect=(200, 201))
    out['restored'] = restore_id
    demo_note(restore_id, 'Was Lost, then Admin RESTORED it from the Lost Vault with a written reason. See the audit trail.')
    for days, rep in [(26, 'rahul.sales'), (18, 'priya.sales'), (11, 'arjun.sales')]:
        lead_id = add_lead('admin', age_days=days, assigned_to=uid(rep), course=courses['MBA (Marketing & Finance)'])
        progress(lead_id, 'Counseling Done', sales=(rep,))
        exit_to(rep, lead_id, 'Next Intake', 'Cannot join now; wants the August 2027 intake.')
        out['next'].append(lead_id)
    demo_note(out['next'][0], 'Student cannot join now; wants the August intake. Shows under "Lost & Next Intake".')
    for days, rep in [(20, 'rahul.sales'), (8, 'priya.sales')]:
        lead_id = add_lead('admin', age_days=days, assigned_to=uid(rep), preferred_course_text='Wants a college in their home state')
        progress(lead_id, 'Contact Initiated', sales=(rep,))
        exit_to(rep, lead_id, 'Domestic', 'Prefers a college in their home state.')
        out['domestic'].append(lead_id)
    return out


def activity_and_follow_ups(everything):
    """Calls, notes and follow-up reminders spread over the people and days (the Dashboard, Tasks, Reminders)."""
    leads = {p.id: p for p in Lead.objects.select_related('assigned_to')}
    owned = [l for l in leads.values() if l.assigned_to and l.assigned_to.username.endswith('.sales') and l.stage.kind == 'open'
             and l.stage.pipeline in ('sales', 'none')]
    owned.sort(key=lambda l: l.id)
    texts = [('call', 'Called the student. Interested, asked for the fee structure.'), ('email', 'Sent the brochure and fee structure by e-mail.'),
             ('meeting', 'Met the parents at the counselling centre.'), ('call', 'No answer. Will try again in the evening.'),
             ('follow_up', 'Reminded about the application deadline.')]
    for i, lead in enumerate(owned):
        kind, text = texts[i % len(texts)]
        note(lead.id, lead.assigned_to.username, kind, text, days_ago=(i * 2) % 9 + 1)
        if i % 3 == 0:
            phone_call(lead.id, lead.assigned_to.username, 3 + i % 8, 'Student asked about hostel and scholarship options.', days_ago=(i % 6) + 1)
    # Follow-ups: overdue, due today, coming up, done
    plan = [(-52, 'Overdue: call back about the fee instalments'), (-30, 'Overdue: send the college shortlist'), (-8, 'Overdue: confirm the counselling slot'),
            (-3, 'Overdue: parents asked for a call after 6 pm'), (1, 'Due today: share the scholarship form'), (2, 'Due today: confirm the visit'),
            (3, 'Due today: ask for the 12th mark sheet'), (26, 'Tomorrow: campus visit reminder'), (30, 'Tomorrow: follow up on the application'),
            (50, 'This week: send the offer-letter checklist'), (74, 'This week: check the document upload'), (100, 'Next week: second counselling session')]
    for i, (hours, text) in enumerate(plan):
        lead = owned[i % len(owned)]
        remind(lead.id, lead.assigned_to.username, hours, text)
    # Dashboard follow-up cards count the signed-in person's OWN reminders, so Admin and Manager get a few too
    for who, hours, text, lead in [('admin', -20, 'Overdue: ask Priya why this lead has gone quiet', owned[0]),
                                   ('admin', 2, 'Due today: approve the fee instalment plan', owned[1]),
                                   ('admin', 30, 'Tomorrow: review the Diwali campaign results', owned[2]),
                                   ('meera.manager', -5, 'Overdue: check the hand-off notes', owned[3]),
                                   ('meera.manager', 4, 'Due today: coach the new rep on this lead', owned[4])]:
        remind(lead.id, who, hours, text)
    done = owned[-1]
    remind(done.id, done.assigned_to.username, -72, 'Done: sent the brochure', status='completed')
    remind(owned[-2].id, owned[-2].assigned_to.username, -96, 'Missed: student was travelling', status='missed')
    # A lead nobody has touched for a long time (for "no activity" workflows and the stale filter)
    stale = owned[0]
    Lead.objects.filter(pk=stale.id).update(last_contacted_at=ago(14))
    demo_note(stale.id, 'No contact for 14 days: this is what a stale lead looks like.')


def internal_work():
    rows = [
        ('Reconcile December incentive payouts', 'farhan.finance', 'admin', 'high', 'finance', 3, 'pending', 'Match the ledger with the bank statement.'),
        ('Renew Instagram ads budget approval', 'kavya.marketer', 'meera.manager', 'medium', 'marketing', 5, 'pending', ''),
        ('Collect signed MoU from Sunrise College', 'meera.manager', 'admin', 'critical', 'legal', -2, 'pending', 'OVERDUE on purpose: shows the red overdue state.'),
        ('Update brochure PDFs on the website', 'nikhil.marketer', 'admin', 'low', 'marketing', 10, 'pending', ''),
        ('Share the January intake calendar with all reps', 'meera.manager', 'admin', 'medium', 'ops', 0.2, 'pending', 'Due in a few hours.'),
        ('Fix the printer on the counselling floor', 'vikram.paperwork', 'meera.manager', 'low', 'it', -1, 'pending', 'OVERDUE on purpose.'),
        ('Onboard two new sales trainees', 'meera.manager', 'admin', 'high', 'hr', 7, 'ongoing', 'Started: laptops are ready.'),
        ('Verify the GST invoice for newspaper ads', 'farhan.finance', 'admin', 'medium', 'finance', -4, 'completed', 'Completed task.'),
        ('Prepare parent seminar slides (Kerala)', 'priya.sales', 'meera.manager', 'medium', 'marketing', 6, 'pending', ''),
        ('Call colleges for the January seat matrix', 'arjun.sales', 'meera.manager', 'high', 'ops', 1, 'pending', ''),
    ]
    for title, to, by, priority, category, days, status, text in rows:
        due = timezone.now() + timedelta(days=days)
        task = InternalTask(title=title, assigned_to=User.objects.get(username=to), created_by=User.objects.get(username=by),
                            priority=priority, category=category, due_date=due, status='pending' if status == 'completed' else status,
                            description=text, rollover_count=2 if days == -2 else 0)
        if status == 'completed':
            task.status, task.completed_at = 'completed', ago(2)
        task.save()


def automation(courses):
    stage_id = _stage['Counseling Done']
    for name, trigger, value, action, data, active in [
        ('New lead: call within 1 hour', 'lead_created', '', 'create_task', {'note': 'Call this new lead within 1 hour', 'delay_hours': 1}, True),
        ('Counseling done: follow up in 2 days', 'stage_change', str(stage_id), 'create_task',
         {'note': 'Share the college shortlist and ask for a decision', 'delay_hours': 48}, True),
        ('No activity for 5 days: alert', 'no_activity', '5', 'send_notification', {'message': 'This lead has had no activity for 5 days'}, True),
        ('Move cold leads to Next Intake (switched OFF)', 'no_activity', '30', 'update_stage', {'stage_id': _stage['Next Intake']}, False),
    ]:
        workflow = Workflow.objects.create(name=name, trigger_type=trigger, trigger_value=value, action_type=action,
                                           action_data=data, is_active=active)
        if active and action == 'create_task':
            for lead in Lead.objects.filter(stage__kind='open', pipeline__is_default=True).order_by('-id')[:3]:
                WorkflowLog.objects.create(workflow=workflow, lead=lead, action_taken=f'Reminder created for {lead.assigned_to or "admin"}: {data["note"]}')


def custom_values(fields, leads):
    values = [('Parent / Guardian Name', 'Mr. Suresh Nair'), ('NEET Score', '412'), ('Annual Family Income', '650000'),
              ('Counselling Date', (date.today() + timedelta(days=4)).isoformat()), ('Hostel Needed', 'true')]
    for i, lead_id in enumerate(leads[:12]):
        label, value = values[i % len(values)]
        LeadCustomFieldValue.objects.get_or_create(lead_id=lead_id, field_id=fields[label], defaults={'value': value})
        if i % 2 == 0:
            LeadCustomFieldValue.objects.get_or_create(lead_id=lead_id, field_id=fields['Parent / Guardian Name'], defaults={'value': 'Mrs. Latha Menon'})


def price_leads(leads=None):
    """The expected deal value of a lead is the total fee of its course (or the course it asked about).
    The Dashboard forecast and the lead score both use it. ``leads``: only these (default: every lead)."""
    fees = {c.name: c.fee_total for c in Course.objects.all() if c.fee_total}
    for lead in (Lead.objects if leads is None else leads).select_related('course', 'stage'):
        wanted = lead.course.name if lead.course else (lead.preferred_course_text or '')
        fee = fees.get(wanted) or next((f for n, f in fees.items() if wanted and n.lower().startswith(wanted.lower().split()[0])), None)
        if fee and not lead.deal_value:
            lead.deal_value = fee
        Lead.objects.filter(pk=lead.pk).update(deal_value=lead.deal_value, lead_score=lead.calculate_score())


def spread_history():
    """Real use happens over weeks: move each lead (and what happened on it) back in time."""
    for lead_id, days in _state['ages'].items():
        Lead.objects.filter(pk=lead_id).update(created_at=F('created_at') - timedelta(days=days))
        shift = timedelta(days=int(days * 0.6))
        LeadAuditLog.objects.filter(lead_id=lead_id).update(timestamp=F('timestamp') - shift)
        LeadDocument.objects.filter(lead_id=lead_id).update(uploaded_at=F('uploaded_at') - shift)
        LeadHandoff.objects.filter(lead_id=lead_id).update(created_at=F('created_at') - shift)
        Activity.objects.filter(lead_id=lead_id, note__startswith='[Demo]').update(timestamp=F('timestamp') - shift)
        IncentiveAccrual.objects.filter(lead_id=lead_id).update(created_at=F('created_at') - shift)
        IncentiveEntry.objects.filter(lead_id=lead_id).update(created_at=F('created_at') - shift)
        IncentiveAllocation.objects.filter(lead_id=lead_id).update(decided_at=F('decided_at') - shift)


# ── the second pipeline: Short Diploma ───────────────────────────────────────
@contextlib.contextmanager
def workflows_paused():
    """The demo leads are history, not new work: the automation rules (a follow-up reminder for every new lead)
    must not fire for them. It matters when Short Diploma is added to a database that already has its workflows."""
    from leads import views as lead_views
    original = lead_views.process_workflows
    lead_views.process_workflows = lambda *args, **kwargs: None
    try:
        yield
    finally:
        lead_views.process_workflows = original


def sd_setup():
    """The pipeline, its stages, its fields, its courses and its campaign: what Admin does in Settings, Catalog and
    Campaigns, through the same API."""
    top = Pipeline.objects.aggregate(m=Max('order'))['m'] or 0
    pipeline = call('admin', 'post', 'pipelines/', {
        'name': SD_NAME, 'order': top + 1,
        'description': 'A 6-month short diploma: a shorter journey with no Paperwork team and its own questions for the student.'},
        expect=(201,))
    pid = _sd['pipeline'] = pipeline['id']
    for name, color, order, is_final, probability, kind, team, step in SD_STAGES:
        body = {'name': name, 'color': color, 'order': order, 'is_final': is_final, 'probability': probability,
                'kind': kind, 'pipeline': team, 'pipeline_id': pid}
        if step:
            body['student_step'] = step
        _sd['stage'][name] = call('admin', 'post', 'stages/', body, expect=(201,))['id']
    # The library field first, then attached to this pipeline (where "required" and "required from a stage" are set)
    for key, label, kind, choices, help_text, section, required, on_website, from_stage in SD_FIELDS:
        field = call('admin', 'post', 'custom-fields/', {'label': label, 'field_type': kind, 'options': choices,
                                                          'help_text': help_text, 'all_pipelines': False}, expect=(201,))
        _sd['field'][key] = field['id']
        link = {'pipeline_id': pid, 'field_id': field['id'], 'section': section, 'required': required, 'on_website': on_website}
        if from_stage:
            link['required_from_stage_id'] = _sd['stage'][from_stage]
        call('admin', 'post', 'pipeline-fields/', link, expect=(201,))
    # Courses (published like the other demo courses) whose website inquiries start in this pipeline
    for name, college_name, amount, fee, duration, eligibility, text in SD_COURSES:
        college = College.objects.filter(name=college_name).first() or College.objects.filter(status='active').first()
        if college is None:
            raise RuntimeError('There is no college to put the Short Diploma courses in.')
        course = call('admin', 'post', 'courses/', {
            'name': name, 'college': college.id, 'commissionable_amount': amount, 'fee_total': fee, 'duration': duration,
            'eligibility': eligibility, 'description': text, 'status': 'active', 'pipeline_id': pid,
            'fee_structure': 'Month 1: 40%, Month 3: 30%, Month 5: 30%'}, expect=(201,))
        _sd['course'][name], _sd['slug'][name] = course['id'], course['slug']
        for label, start, deadline in [('March 2027', date(2027, 3, 1), date(2027, 2, 20)),
                                       ('September 2027', date(2027, 9, 1), date(2027, 8, 20))]:
            call('admin', 'post', 'course-intakes/', {'course': course['id'], 'label': label, 'start_date': start.isoformat(),
                                                      'application_deadline': deadline.isoformat()}, expect=(201,))
    # A campaign whose leads start in this pipeline without anyone choosing it
    _sd['campaign'] = call('admin', 'post', 'campaigns/', {
        'name': SD_CAMPAIGN, 'status': 'active', 'budget': '45000', 'start_date': '2026-12-01', 'end_date': '2027-03-31',
        'description': 'Instagram and website push for the 6-month diplomas. New leads start in Short Diploma.',
        'assigned_users': [uid('nikhil.marketer')], 'default_pipeline_id': pid}, expect=(201,))['id']
    # One Sales rep who may only work in this pipeline (Admin sets it on the user, like in Settings > Users)
    rep = person(SD_REP, 'Tara', 'Kurian', 'sales')
    call('admin', 'patch', f'users/{rep.id}/', {'pipeline_ids': [pid]})
    _sd['guardian'] = (CustomField.objects.filter(label='Parent / Guardian Name', all_pipelines=True, is_archived=False)
                       .values_list('id', flat=True).first())     # an "All pipelines" field, untouched, on this form too


def sd_lead(by, name, phone, level, days, marks=None, start=None, guardian=None, **fields):
    """A Short Diploma lead through the API. A lead WITH a campaign sends just the campaign (its pipeline decides); Admin
    names the pipeline only for a lead without one. "Current level" is required from the start, so every lead carries it."""
    form = {str(_sd['field']['level']): level}
    for key, value in (('marks', marks), ('start', start)):
        if value is not None:
            form[str(_sd['field'][key])] = value
    if guardian and _sd['guardian']:
        form[str(_sd['guardian'])] = guardian
    body = {'name': name, 'phone': phone, 'custom_data': form, **fields}
    if by == 'admin' and not fields.get('campaign'):
        body['pipeline_id'] = _sd['pipeline']
    lead_id = call(by, 'post', 'leads/', body, expect=(201,))['id']
    _state['ages'][lead_id] = days
    return lead_id


def sd_inquiry(name, phone, course_name, level, message):
    """The public website form for a Short Diploma course (it asks "Current level", which is required)."""
    call(None, 'post', 'public/inquiries/', {
        'name': name, 'phone': phone, 'email': f"{name.split()[0].lower()}@example.com", 'course': _sd['slug'][course_name],
        'message': message, 'answers': {str(_sd['field']['level']): level}}, expect=(200, 201))
    lead_id = Lead.objects.get(phone=phone).id
    _state['ages'][lead_id] = 3
    return lead_id


def sd_move(by, lead_id, stage_name, id_proof=None):
    """Proof first (the server insists), then the move. Entering Documents also needs the ID proof number."""
    if stage_name == SD_ENROLLED:
        proof(by, lead_id, category='fee_receipt', pdf=True)
    else:
        proof(by, lead_id)
    body = {'stage': _sd['stage'][stage_name]}
    if id_proof:
        body['custom_data'] = {str(_sd['field']['id_proof']): id_proof}
    call(by, 'patch', f'leads/{lead_id}/', body)


def sd_progress(lead_id, upto, rep, id_proof=None):
    """Walk an Enquiry lead along the route up to (and including) ``upto``, as the rep who owns it."""
    for step in SD_ROUTE[1:SD_ROUTE.index(upto) + 1]:
        sd_move(rep, lead_id, step, id_proof if step == 'Documents' else None)


def sd_exit(by, lead_id, stage_name, reason, note='', stages=None):
    """Lost / Next Intake / Domestic of a pipeline (``stages``: its {name: id}; default Short Diploma), with proof first."""
    proof(by, lead_id)
    body = {'stage': (stages or _sd['stage'])[stage_name]}
    if stage_name == 'Lost':
        body.update(lost_reason_ref=_lost[reason], lost_reason=note)
    else:
        body['lost_reason'] = reason
    call(by, 'patch', f'leads/{lead_id}/', body)


def short_diploma_demo():
    """A second pipeline with its own stages and fields, and leads in every stage. Everything goes through the API as
    the right person, so the same rules run (proof before a move, the next-stage rule, "ID proof number" required from
    Documents, the incentive split). Looks up what it needs in the database, so it also works on older demo data."""
    for username in ('admin', 'rahul.sales', 'priya.sales', 'nikhil.marketer', 'abhilash.partner'):
        if not User.objects.filter(username=username).exists():
            raise RuntimeError(f"The demo person '{username}' is missing, so the Short Diploma demo cannot be added.")
    sd_setup()
    pid = _sd['pipeline']
    rahul, priya, tara = uid('rahul.sales'), uid('priya.sales'), uid(SD_REP)
    marketing, web = _sd['course'][SD_DM], _sd['course'][SD_WEB]
    out = {}

    # Nikhil (Marketer) adds three leads to the Short Diploma campaign and does NOT choose a pipeline
    campaign = {'campaign': _sd['campaign'], 'lead_source': 'Instagram'}
    out['queue_marketer'] = sd_lead('nikhil.marketer', 'Meenakshi Varma', '9811000101', 'Beginner', 6, email='meenakshi.varma@example.com',
                                    preferred_course_text=SD_DM, place='Kochi', qualification='12th (Commerce)', age=18, **campaign)
    out['claimed'] = sd_lead('nikhil.marketer', 'Rohit Bansal', '9811000108', 'Intermediate', 9, marks='64', email='rohit.bansal@example.com',
                             preferred_course_text=SD_WEB, place='Bengaluru', qualification='12th (Science)', age=19, **campaign)
    out['marketer_won'] = sd_lead('nikhil.marketer', 'Aditi Joshi', '9811000115', 'Advanced', 26, marks='81.5', start='2027-03-01',
                                  guardian='Mr. Sanjay Joshi', preferred_course_text=SD_DM, place='Pune', qualification='Graduate',
                                  age=22, **campaign)
    # Website inquiries about the two courses: the form asks "Current level"
    out['website'] = [sd_inquiry('Kabir Malhotra', '9811000122', SD_DM, 'Beginner', 'Is there a weekend batch?'),
                      sd_inquiry('Zoya Siddiqui', '9811000129', SD_WEB, 'Intermediate', 'Is the certificate recognised by employers?')]
    # Admin types in the rest, each owned by a rep
    walk = {'lead_source': 'Walk-in'}
    out['needs_id'] = sd_lead('admin', 'Pallavi Deshmukh', '9811000136', 'Beginner', 12, marks='58', course=marketing, assigned_to=tara,
                              preferred_course_text=SD_DM, place='Nagpur', qualification='12th (Arts)', age=18, **walk)
    out['documents'] = [
        sd_lead('admin', 'Joseph Mathew', '9811000143', 'Intermediate', 20, marks='72', start='2027-03-01', guardian='Mr. Mathew Joseph',
                course=web, assigned_to=rahul, preferred_course_text=SD_WEB, place='Kottayam', qualification='12th (Science)', age=19, **walk),
        sd_lead('admin', 'Shreya Banerjee', '9811000150', 'Advanced', 18, marks='88', course=marketing, assigned_to=priya,
                preferred_course_text=SD_DM, place='Kolkata', qualification='Graduate', age=23, **walk)]
    out['enrolled'] = sd_lead('admin', 'Tejas Kamath', '9811000157', 'Beginner', 30, marks='61', start='2027-03-01', course=web,
                              assigned_to=tara, preferred_course_text=SD_WEB, place='Mangaluru', qualification='12th (Commerce)', age=18, **walk)
    out['completed'] = sd_lead('admin', 'Ritika Sood', '9811000164', 'Intermediate', 36, marks='69', course=marketing, assigned_to=tara,
                               preferred_course_text=SD_DM, place='Chandigarh', qualification='Graduate', age=21, **walk)
    out['lost'] = sd_lead('admin', 'Omkar Patil', '9811000171', 'Beginner', 16, course=web, assigned_to=rahul,
                          preferred_course_text=SD_WEB, place='Pune', qualification='12th (Science)', age=18, **walk)
    out['next_intake'] = sd_lead('admin', 'Anaya Hegde', '9811000178', 'Intermediate', 11, marks='75', course=marketing, assigned_to=priya,
                                 preferred_course_text=SD_DM, place='Mysuru', qualification='12th (Commerce)', age=19, **walk)

    # Move each lead along the route as its owner
    call(SD_REP, 'post', f"leads/{out['claimed']}/claim/", {}, expect=(200, 201))
    sd_progress(out['claimed'], 'Counselling', SD_REP)
    call('admin', 'patch', f"leads/{out['marketer_won']}/", {'assigned_to': rahul, 'course': marketing})
    sd_progress(out['marketer_won'], SD_ENROLLED, 'rahul.sales', id_proof='DEMO-ID-2001')
    sd_progress(out['needs_id'], 'Counselling', SD_REP)
    sd_progress(out['documents'][0], 'Documents', 'rahul.sales', id_proof='DEMO-ID-2002')
    sd_progress(out['documents'][1], 'Documents', 'priya.sales', id_proof='DEMO-ID-2003')
    sd_progress(out['enrolled'], SD_ENROLLED, SD_REP, id_proof='DEMO-ID-2004')
    sd_progress(out['completed'], SD_ENROLLED, SD_REP, id_proof='DEMO-ID-2005')
    call('admin', 'post', f"leads/{out['completed']}/confirm_class_start/", {'evidence': upload('attendance-sheet.pdf', PDF)}, fmt='multipart')
    sd_progress(out['lost'], 'Counselling', 'rahul.sales')
    sd_exit('rahul.sales', out['lost'], 'Lost', 'Joined another institute')
    sd_progress(out['next_intake'], 'Counselling', 'priya.sales')
    sd_exit('priya.sales', out['next_intake'], 'Next Intake', 'Cannot start in March; wants the September 2027 batch.')

    # Short Diploma has no Paperwork team, so Admin gives the Paperwork share of each conversion to the company
    for key in ('marketer_won', 'enrolled', 'completed'):
        call('admin', 'post', 'incentives/allocate/', {
            'lead': out[key], 'team': 'paperwork', 'company': True,
            'reason': 'Short Diploma has no Paperwork team, so the company keeps that share.'})
    # A student login for a lead at Documents, with what the student still has to do
    call('admin', 'post', f"leads/{out['documents'][0]}/create_student_login/", {'password': PASSWORD}, expect=(201,))
    Lead.objects.filter(pk=out['documents'][0]).update(pending_action_note='Please upload a scan of your ID proof and your last mark sheet.')

    # One Admissions partner referral: Admin moves it here with a written reason (its Current level is still missing)
    moved = (Lead.objects.filter(b2b_partner__username='abhilash.partner', pipeline__is_default=True, stage__kind='open',
                                 stage__pipeline='sales', assigned_to__isnull=True).order_by('-id').first())
    if moved is not None:
        call('admin', 'post', f'leads/{moved.id}/change_pipeline/', {
            'pipeline_id': pid, 'reason': 'The student wants a 6-month diploma, not a degree.'})
        out['moved'] = moved.id

    # Calls, notes, follow-ups
    for lead_id, who, kind, text, days in [
            (out['claimed'], SD_REP, 'call', 'Called Rohit: wants the web development diploma, asked about the evening batch.', 5),
            (out['needs_id'], SD_REP, 'meeting', 'Counselling session done at the centre. She will bring her ID proof next week.', 4),
            (out['documents'][0], 'rahul.sales', 'email', 'Sent the document checklist and the batch timetable.', 6),
            (out['documents'][1], 'priya.sales', 'call', 'Confirmed the fee instalments with her father.', 3),
            (out['enrolled'], SD_REP, 'follow_up', 'Welcome call after enrolment: the batch starts on 1 March.', 12),
            (out['lost'], 'rahul.sales', 'call', 'Joined a cheaper local institute.', 10),
            (out['next_intake'], 'priya.sales', 'email', 'Sent the September 2027 intake dates.', 7)]:
        note(lead_id, who, kind, text, days_ago=days)
    phone_call(out['needs_id'], SD_REP, 6, 'Asked about the batch timings and the certificate.', days_ago=5)
    phone_call(out['documents'][0], 'rahul.sales', 4, 'Parents asked about the fee instalments.', days_ago=2)
    remind(out['claimed'], SD_REP, -6, 'Overdue: call Rohit back about the counselling slot')
    remind(out['needs_id'], SD_REP, 3, 'Due today: ask Pallavi for her ID proof number')
    remind(out['documents'][0], 'rahul.sales', 30, 'Tomorrow: send Joseph the batch timetable')
    remind(out['documents'][1], 'priya.sales', 52, 'This week: collect the first fee instalment from Shreya')

    demo_note(out['queue_marketer'], 'Added by Nikhil (Marketer) WITHOUT choosing a pipeline: the campaign\'s default pipeline (Short Diploma) took it. '
                                     'It waits in the shared Sales queue of this pipeline.')
    demo_note(out['website'][0], 'Website inquiry about a Short Diploma course. The website form asked "Current level" (required) because the course belongs to this pipeline.')
    demo_note(out['needs_id'], 'At Counselling. Try moving it to Documents as Tara: it is refused until the "ID proof number" is filled in (required from the Documents stage).')
    demo_note(out['documents'][0], 'At Documents, with a student login (Student portal) and a "what you still have to do" note. The ID proof number was entered when it entered this stage.')
    demo_note(out['marketer_won'], 'Converted. Rahul earned the Sales share and Nikhil (Marketer) the lead-source share. Short Diploma has no Paperwork team, so Admin gave the Paperwork share to the company.')
    demo_note(out['enrolled'], 'Converted. Tara (who may only work in Short Diploma) earned the Sales share; the Paperwork share went to the company.')
    demo_note(out['completed'], 'Classes started (Course Completed): locked for everyone but Admin, like Class Started in Admissions.')
    demo_note(out['lost'], 'Marked Lost with a standard reason. It sits in this pipeline\'s own Lost stage and shows in the Lost Vault.')
    demo_note(out['next_intake'], 'Cannot start in March; wants the September 2027 batch (this pipeline\'s Next Intake stage).')
    if moved is not None:
        demo_note(moved.id, 'A partner referral that started in Admissions. Admin moved it to Short Diploma with a written reason (see the history). '
                            '"Current level" is still empty, so the lead shows a "missing" marker.')
    return pid


def add_short_diploma_to_existing_data():
    """A database seeded before Short Diploma existed (for example the live demo): add just that part. If anything
    goes wrong the older data is left exactly as it was, and the deploy carries on."""
    if Pipeline.objects.filter(name=SD_NAME).exists():
        return False
    print(f"Adding the '{SD_NAME}' demo pipeline to the demo data already in this database...")
    prepare()
    try:
        with transaction.atomic():
            with workflows_paused():
                pid = short_diploma_demo()
            price_leads(Lead.objects.filter(pipeline_id=pid))
            spread_history()
    except Exception as error:  # noqa: BLE001 - the older demo data must survive; the message says what happened
        print(f"Could not add the '{SD_NAME}' demo pipeline ({error!r}). The existing demo data was not changed.")
        return False
    print(f"The '{SD_NAME}' demo pipeline is added. Logins are listed in docs/demo-data.md.")
    return True


# ── Phase 10: a campaign is connected to a pipeline, and the pipeline has the stages ─────────────────
def load_short_diploma():
    """Find the Short Diploma pipeline, its stages, fields, courses and campaign in the database. They were made earlier
    (or a moment ago in the same run), so the Phase 10 part also works on a database that already had Short Diploma."""
    pipeline = Pipeline.objects.get(name=SD_NAME)
    _sd['pipeline'] = pipeline.id
    _sd['stage'] = {s.name: s.id for s in LeadStage.objects.filter(pipeline_ref=pipeline)}
    gone = [name for name in SD_STAGES_NAMES if name not in _sd['stage']]
    if gone:
        raise RuntimeError(f"The '{SD_NAME}' pipeline has no stage called {', '.join(gone)}, so the Phase 10 demo cannot be added.")
    _sd['field'] = {}
    for key, label, *_ in SD_FIELDS:
        field_id = CustomField.objects.filter(label=label, all_pipelines=False).values_list('id', flat=True).first()
        if field_id is None:
            raise RuntimeError(f"The field '{label}' of '{SD_NAME}' is missing, so the Phase 10 demo cannot be added.")
        _sd['field'][key] = field_id
    _sd['course'] = {c.name: c.id for c in Course.objects.filter(pipeline=pipeline)}
    for name in (SD_DM, SD_WEB):
        if name not in _sd['course']:
            raise RuntimeError(f"The course '{name}' is missing, so the Phase 10 demo cannot be added.")
    _sd['campaign'] = Campaign.objects.filter(name=SD_CAMPAIGN).values_list('id', flat=True).first()
    if _sd['campaign'] is None:
        raise RuntimeError(f"The campaign '{SD_CAMPAIGN}' is missing, so the Phase 10 demo cannot be added.")
    _sd['guardian'] = (CustomField.objects.filter(label='Parent / Guardian Name', all_pipelines=True, is_archived=False)
                       .values_list('id', flat=True).first())


def campaign_lead(by, name, phone, days, campaign, **fields):
    """A lead for a campaign through the API. Nobody names a pipeline or a stage: the campaign's pipeline decides, and the
    lead starts in that pipeline's first stage (this is the Phase 10 rule: a lead with a campaign sends just the campaign)."""
    body = {'name': name, 'phone': phone, 'campaign': campaign, **fields}
    lead_id = call(by, 'post', 'leads/', body, expect=(201,))['id']
    _state['ages'][lead_id] = days
    return lead_id


def wb_move(by, lead_id, stage_name):
    """Proof first (the server insists), then the move to a Weekend Batch stage. Converting also needs the fee receipt."""
    if stage_name == WON:
        proof(by, lead_id, category='fee_receipt', pdf=True)
    else:
        proof(by, lead_id)
    call(by, 'patch', f'leads/{lead_id}/', {'stage': _wb['stage'][stage_name]})


def wb_progress(lead_id, upto, rep):
    """Walk a new Weekend Batch lead along the route up to (and including) ``upto``, as the rep who owns it."""
    for step in WB_ROUTE[1:WB_ROUTE.index(upto) + 1]:
        wb_move(rep, lead_id, step)


def wb_setup():
    """Admin makes the third pipeline from SOME of the Admissions stages (the copy API with a list of stages: in this order,
    one renamed; Lost / Next Intake / Domestic come along), describes it, and connects a new campaign to it."""
    home = Pipeline.objects.get(is_default=True)
    picks = [{'id': _stage[old], **({'name': new} if new else {})} for old, new in WB_PICKS]
    made = call('admin', 'post', f'pipelines/{home.id}/copy/', {'name': WB_NAME, 'stages': picks}, expect=(201,))
    pid = _wb['pipeline'] = made['id']
    call('admin', 'patch', f'pipelines/{pid}/', {'description': WB_DESCRIPTION})
    _wb['stage'] = {s.name: s.id for s in LeadStage.objects.filter(pipeline_ref_id=pid)}
    # No Paperwork team here, so the converted stage is worked by Sales (like Enrolled in Short Diploma)
    call('admin', 'patch', f"stages/{_wb['stage'][WON]}/", {'pipeline': 'sales'})
    _wb['campaign'] = call('admin', 'post', 'campaigns/', {
        'name': WB_CAMPAIGN, 'status': 'active', 'budget': '30000', 'start_date': '2026-12-10', 'end_date': '2027-02-28',
        'description': 'Weekend open days for the BBA and MBA evening and weekend batches. New leads start in Weekend Batch.',
        'assigned_users': [uid('nikhil.marketer')], 'default_pipeline_id': pid}, expect=(201,))['id']


def wb_leads():
    """Six leads for the Weekend Batch campaign, typed by the marketer (no pipeline chosen) and by Admin (just the campaign),
    spread over the stages and moved with the same rules as everywhere (proof, next stage, Lost reason, incentive split)."""
    rahul, priya = uid('rahul.sales'), uid('priya.sales')
    mba = Course.objects.get(name='MBA (Marketing & Finance)').id
    bba = Course.objects.get(name='BBA').id
    campaign, day = _wb['campaign'], {'lead_source': 'Open day walk-in'}
    out = {
        'queue': campaign_lead('nikhil.marketer', 'Isha Verma', '9822000101', 4, campaign, lead_source='Instagram',
                               email='isha.verma@example.com', preferred_course_text='BBA', place='Pune',
                               qualification='12th (Commerce)', age=18),
        'first_call': campaign_lead('admin', 'Mohit Arora', '9822000108', 9, campaign, assigned_to=priya, course=bba,
                                    preferred_course_text='BBA', place='Mumbai', qualification='12th (Commerce)', age=18, **day),
        'selected': campaign_lead('admin', 'Sana Qureshi', '9822000115', 14, campaign, assigned_to=rahul, course=mba,
                                  preferred_course_text='MBA (Marketing & Finance)', place='Hyderabad', qualification='Graduate', age=23, **day),
        'converted': campaign_lead('nikhil.marketer', 'Devika Menon', '9822000122', 21, campaign, lead_source='Instagram',
                                   preferred_course_text='MBA (Marketing & Finance)', place='Bengaluru', qualification='Graduate', age=24),
        'lost': campaign_lead('admin', 'Arnav Kapoor', '9822000129', 11, campaign, assigned_to=priya, course=bba,
                              preferred_course_text='BBA', place='Delhi', qualification='12th (Commerce)', age=18, **day),
        'domestic': campaign_lead('admin', 'Lavanya Pillai', '9822000136', 8, campaign, assigned_to=rahul, course=mba,
                                  preferred_course_text='MBA (Marketing & Finance)', place='Kochi', qualification='Graduate', age=25, **day),
    }
    wb_progress(out['first_call'], 'First call', 'priya.sales')
    wb_progress(out['selected'], 'Course & College Selected', 'rahul.sales')
    call('admin', 'patch', f"leads/{out['converted']}/", {'assigned_to': rahul, 'course': mba})
    wb_progress(out['converted'], WON, 'rahul.sales')
    # Weekend Batch has no Paperwork team, so Admin gives the Paperwork share of the conversion to the company
    call('admin', 'post', 'incentives/allocate/', {
        'lead': out['converted'], 'team': 'paperwork', 'company': True,
        'reason': 'Weekend Batch has no Paperwork team, so the company keeps that share.'})
    wb_progress(out['lost'], 'Counseling Done', 'priya.sales')
    sd_exit('priya.sales', out['lost'], 'Lost', 'Joined another institute', stages=_wb['stage'])
    wb_progress(out['domestic'], 'Counseling Done', 'rahul.sales')
    sd_exit('rahul.sales', out['domestic'], 'Domestic', 'Prefers a college in their home state.', stages=_wb['stage'])

    for lead_id, who, kind, text, days in [
            (out['first_call'], 'priya.sales', 'call', 'Called Mohit after the open day: he liked the weekend timetable.', 3),
            (out['selected'], 'rahul.sales', 'email', 'Sent the MBA fee structure and the Lotus Institute prospectus.', 5),
            (out['converted'], 'rahul.sales', 'follow_up', 'Welcome call after the fee was paid: the weekend batch starts in January.', 6)]:
        note(lead_id, who, kind, text, days_ago=days)
    demo_note(out['queue'], 'Added by Nikhil (Marketer) WITHOUT choosing a pipeline: the campaign is connected to the Weekend Batch pipeline, '
                            'so the lead started in its first stage and waits in the shared Sales queue.')
    demo_note(out['first_call'], 'At "First call". In Admissions this stage is called "Contact Initiated": Weekend Batch was made from some of '
                                 'the Admissions stages and this one was renamed (see Settings > Pipelines > Weekend Batch).')
    demo_note(out['selected'], 'At "Course & College Selected". The next stage is the converted one: this pipeline has no Paperwork hand-off.')
    demo_note(out['converted'], 'Converted. Rahul earned the Sales share and Nikhil (Marketer) the lead-source share. Weekend Batch has no '
                                'Paperwork team, so Admin gave the Paperwork share to the company.')
    demo_note(out['lost'], 'Marked Lost with a standard reason: this pipeline kept the Admissions Lost stage and its rules.')
    demo_note(out['domestic'], 'Prefers a college in their home state: the Domestic stage came along with the copy.')
    return out


def evening_classes():
    """A second campaign on the Short Diploma pipeline, so the pipeline is SHARED ("shared with 1 other campaign")."""
    campaign = call('admin', 'post', 'campaigns/', {
        'name': SD_SECOND_CAMPAIGN, 'status': 'active', 'budget': '20000', 'start_date': '2027-01-05', 'end_date': '2027-04-30',
        'description': 'Facebook push for the evening batch of the Short Diploma courses. Shares the Short Diploma pipeline with '
                       f'"{SD_CAMPAIGN}": editing its stages changes both campaigns.',
        'assigned_users': [uid('kavya.marketer')], 'default_pipeline_id': _sd['pipeline']}, expect=(201,))['id']
    first = sd_lead('kavya.marketer', 'Nisha Rangan', '9833000101', 'Beginner', 5, email='nisha.rangan@example.com',
                    preferred_course_text=SD_DM, place='Thrissur', qualification='12th (Arts)', age=18,
                    campaign=campaign, lead_source='Facebook ad')
    second = sd_lead('admin', 'Prakash Naik', '9833000108', 'Intermediate', 8, marks='66', course=_sd['course'][SD_WEB],
                     assigned_to=uid('priya.sales'), preferred_course_text=SD_WEB, place='Margao', qualification='12th (Science)',
                     age=19, campaign=campaign, lead_source='Walk-in')
    sd_progress(second, 'Counselling', 'priya.sales')
    demo_note(first, f'Added by Kavya (Marketer) for "{SD_SECOND_CAMPAIGN}", which shares the Short Diploma pipeline with "{SD_CAMPAIGN}": '
                     'the lead started in its first stage without anyone choosing a pipeline.')
    demo_note(second, 'Typed by Admin with just the campaign (no pipeline chosen). The campaign is shared with Skill Up: Short Diplomas 2027, '
                      'so both campaigns show "shared with 1 other campaign".')
    return [first, second]


def autumn_trial():
    """A small campaign on the standard pipeline whose pipeline is changed later: Admin connects it to Weekend Batch and its
    leads move along (the same-name stages keep their place, the others go to the first stage), with a history line each."""
    home = Pipeline.objects.get(is_default=True)
    campaign = call('admin', 'post', 'campaigns/', {
        'name': AUTUMN_CAMPAIGN, 'status': 'active', 'budget': '18000', 'start_date': '2026-10-01', 'end_date': '2026-12-31',
        'description': 'A small trial run that started on the standard Admissions pipeline. Admin later connected it to Weekend Batch: '
                       'open one of its leads and read the history.',
        'assigned_users': [uid('kavya.marketer')], 'default_pipeline_id': home.id}, expect=(201,))['id']
    ads = {'lead_source': 'Facebook ad'}
    counseling = campaign_lead('kavya.marketer', 'Rhea Fernandes', '9844000101', 30, campaign, preferred_course_text='BBA',
                               place='Goa', qualification='12th (Commerce)', age=18, **ads)
    contacted = campaign_lead('kavya.marketer', 'Yusuf Ansari', '9844000108', 22, campaign, preferred_course_text='MBA (Marketing & Finance)',
                              place='Mumbai', qualification='Graduate', age=24, **ads)
    later = campaign_lead('kavya.marketer', 'Tanya Bose', '9844000115', 27, campaign, preferred_course_text='BBA',
                          place='Kolkata', qualification='12th (Commerce)', age=18, **ads)
    progress(counseling, 'Counseling Done', sales=('rahul.sales',))
    progress(contacted, 'Contact Initiated', sales=('priya.sales',))
    progress(later, 'Counseling Done', sales=('arjun.sales',))
    exit_to('arjun.sales', later, 'Next Intake', 'Cannot join this term; wants the next intake.')
    # Admin looks first (nothing changes), then confirms with a written reason
    url = f'campaigns/{campaign}/change_pipeline/'
    preview = call('admin', 'post', url, {'pipeline_id': _wb['pipeline'], 'dry_run': True})
    if preview['will_move'] != 3:
        raise RuntimeError(f"The preview for '{AUTUMN_CAMPAIGN}' expected 3 leads to move, it said {preview['will_move']}.")
    call('admin', 'post', url, {'pipeline_id': _wb['pipeline'], 'reason': 'The trial worked: this intake continues as a weekend batch, '
                                                                          'which has a shorter route and no Paperwork team.'})
    demo_note(counseling, 'The campaign was connected to Weekend Batch with its leads. This lead was at "Counseling Done", a stage Weekend Batch '
                          'also has, so it kept its place. See the history: "Pipeline Changed".')
    demo_note(contacted, 'This lead was at "Contact Initiated". Weekend Batch has no stage with that name (it is called "First call" there), '
                         'so it went to the first stage when the campaign changed pipeline.')
    demo_note(later, 'Next Intake stays Next Intake: an exit stage lands on the new pipeline\'s stage of the same kind, with its reason.')
    return campaign


def old_mismatched_lead():
    """ONE lead that does not match its campaign, as old data would be (the API refuses to make one now, so it is written
    straight to the database): it is in Admissions but its campaign uses Short Diploma. Never blocked; Admin fixes it."""
    campaign = Campaign.objects.get(name=SD_CAMPAIGN)
    lead = Lead.objects.create(
        name=OLD_LEAD_NAME, phone='9811000185', email='harini.subramanian@example.com', campaign=campaign, stage_id=_stage['New Lead'],
        assigned_to=User.objects.get(username='priya.sales'), created_by=User.objects.get(username='admin'), source='admin_single',
        lead_source='Instagram', preferred_course_text=SD_DM, place='Coimbatore', qualification='12th (Commerce)', age=18)
    _state['ages'][lead.id] = 12
    demo_note(lead.id, f'An OLD lead, typed when the lead form still let staff pick any pipeline: it is in Admissions, but its campaign "{SD_CAMPAIGN}" '
                       f'is connected to {SD_NAME}. It is never blocked: the lead page shows a notice, the Campaigns screen counts it, and Admin fixes it '
                       'on the lead page with "Move to its campaign\'s pipeline" (a reason is required).')
    return lead.id


def phase10_demo():
    """The Phase 10 demo: Weekend Batch (made from some of the Admissions stages) with its campaign and leads, a second campaign on
    the Short Diploma pipeline, a campaign whose pipeline was changed and one old lead that does not match its campaign.
    Everything goes through the API as the right person, except the old lead. The last step is the old lead, so a failure
    anywhere leaves nothing behind (the caller runs this in a savepoint)."""
    for username in ('admin', 'rahul.sales', 'priya.sales', 'arjun.sales', 'nikhil.marketer', 'kavya.marketer'):
        if not User.objects.filter(username=username).exists():
            raise RuntimeError(f"The demo person '{username}' is missing, so the '{WB_NAME}' demo cannot be added.")
    for name in ('MBA (Marketing & Finance)', 'BBA'):
        if not Course.objects.filter(name=name).exists():
            raise RuntimeError(f"The demo course '{name}' is missing, so the '{WB_NAME}' demo cannot be added.")
    if not Pipeline.objects.filter(is_default=True).exists() or 'Fee Paid & Seat Converted' not in _stage:
        raise RuntimeError(f"The standard Admissions stages are missing, so the '{WB_NAME}' demo cannot be added.")
    load_short_diploma()
    wb_setup()
    wb_leads()
    evening_classes()
    autumn_trial()
    old_mismatched_lead()
    return _wb['pipeline']


def add_phase10_to_existing_data():
    """A database that has the older demo data (and Short Diploma) but not the Phase 10 part, for example the live demo: add
    just that part, in a savepoint with the automation paused. If anything goes wrong the older data is left exactly as it
    was and the reason is printed, so the deploy carries on. Keyed on the Weekend Batch pipeline: a second run adds nothing."""
    if Pipeline.objects.filter(name=WB_NAME).exists():
        return False
    if not Pipeline.objects.filter(name=SD_NAME).exists():
        print(f"The '{WB_NAME}' demo part needs the '{SD_NAME}' demo pipeline first, so it was not added.")
        return False
    print(f"Adding the '{WB_NAME}' demo pipeline, its campaigns and leads to the demo data already in this database...")
    prepare()
    try:
        with transaction.atomic():
            with workflows_paused():
                phase10_demo()
            price_leads(Lead.objects.filter(pk__in=list(_state['ages'])))
            spread_history()
    except Exception as error:  # noqa: BLE001 - the older demo data must survive; the message says what happened
        print(f"Could not add the '{WB_NAME}' demo part ({error!r}). The existing demo data was not changed.")
        return False
    print(f"The '{WB_NAME}' demo part is added. Logins and what to look at are listed in docs/demo-data.md.")
    return True


def phase11_demo():
    """The Phase 11 demo: link every demo stage to the Stage library (stages made through the API are not linked yet), add the
    library stages nobody uses yet, and change one library stage so its copies differ. All through the API as Admin."""
    if not User.objects.filter(username='admin').exists():
        raise RuntimeError("The Admin login is missing, so the Stage library demo cannot be added.")
    stage_library.link_existing_stages(LeadStage, LibraryStage)
    for entry in LIB_UNUSED:
        call('admin', 'post', 'stage-library/', entry, expect=(201,))
    changed = LibraryStage.objects.filter(name=LIB_CHANGED, kind='open', team='sales', is_archived=False).first()
    if changed is None:
        raise RuntimeError(f"The library stage '{LIB_CHANGED}' is missing, so the Stage library demo cannot be added.")
    call('admin', 'patch', f'stage-library/{changed.id}/', LIB_CHANGES)


def add_phase11_to_existing_data():
    """A database that has the older demo data but not the Stage library part, for example the live demo: add just that part,
    in a savepoint. If anything goes wrong the older data is left exactly as it was and the reason is printed. Keyed on the
    library stage 'Campus Visit': a second run adds nothing."""
    if LibraryStage.objects.filter(name__iexact=LIB_MARKER).exists():
        return False
    print('Adding the Stage library demo (linked stages, three unused library stages, one changed library stage) to the demo data already in this database...')
    prepare()
    try:
        with transaction.atomic():
            phase11_demo()
    except Exception as error:  # noqa: BLE001 - the older demo data must survive; the message says what happened
        print(f'Could not add the Stage library demo part ({error!r}). The existing demo data was not changed.')
        return False
    print('The Stage library demo part is added. Look at Settings > Stage library; what to look at is listed in docs/demo-data.md.')
    return True


def sales_targets_demo():
    """The Sales mobile app's targets (Phase 12): the same default for everybody, and one personal target that beats it.
    Set through the API as Admin, like Admin would on the screen."""
    for kind, period, value in (('calls', 'day', 12), ('followups', 'day', 8), ('handoffs', 'month', 6)):
        call('admin', 'post', 'sales-targets/', {'user': None, 'kind': kind, 'period': period, 'value': value}, expect=(201,))
    call('admin', 'post', 'sales-targets/', {'user': uid('rahul.sales'), 'kind': 'calls', 'period': 'day', 'value': 15}, expect=(201,))


def add_sales_targets_to_existing_data():
    """An older demo database has no sales targets: add them, in a savepoint. Keyed on any target existing, so a second run adds nothing."""
    if SalesTarget.objects.exists():
        return False
    print('Adding the sales targets (for the Sales mobile app) to the demo data already in this database...')
    prepare()
    try:
        with transaction.atomic():
            sales_targets_demo()
    except Exception as error:  # noqa: BLE001 - the older demo data must survive; the message says what happened
        print(f'Could not add the sales targets ({error!r}). The existing demo data was not changed.')
        return False
    print('The sales targets are added. They show on the My Day screen of the Sales mobile app.')
    return True


# The demo calls that carry structured details: note text -> (outcome, direction, talk time in seconds)
DEMO_CALLS = {
    'Called the student. Interested, asked for the fee structure.': ('interested', 'outgoing', 260),
    'No answer. Will try again in the evening.': ('no_answer', 'outgoing', None),
    'Called Rohit: wants the web development diploma, asked about the evening batch.': ('interested', 'outgoing', 340),
    'Confirmed the fee instalments with her father.': ('needs_time', 'incoming', 185),
    'Joined a cheaper local institute.': ('not_interested', 'outgoing', 95),
    'Called Mohit after the open day: he liked the weekend timetable.': ('interested', 'outgoing', 420),
}


def call_details_demo():
    """Give the demo calls their structured details. Only the demo's own texts are touched, and only once."""
    changed = 0
    for text, (outcome, direction, seconds) in DEMO_CALLS.items():
        status = 'no_answer' if outcome == 'no_answer' else 'connected'
        changed += Activity.objects.filter(activity_type='call', note=text, call_outcome='').update(
            call_outcome=outcome, call_direction=direction, call_status=status, call_duration=seconds)
    return changed


def a_series_demo():
    """Something to see for the manager tools, course guide, application form and admissions. Set through the API as Admin.
    Only leads of the default pipeline are used, so the other demo parts stay independent."""
    leads = list(Lead.objects.filter(pipeline__is_default=True, course__isnull=False, course__fee_total__isnull=False)
                 .exclude(stage__kind__in=['lost', 'next_intake', 'domestic']).order_by('id')[:2])
    for who, value in (('rahul.sales', 4), ('priya.sales', 3)):
        call('admin', 'post', 'sales-targets/', {'user': uid(who), 'kind': 'admissions', 'period': 'month', 'value': value}, expect=(201,))
    call('admin', 'post', 'call-lists/', {'name': 'Ring the new enquiries', 'assigned_to': uid('rahul.sales'), 'pick': 'all_open',
                                         'limit': 8, 'note': 'Start with anyone who asked about hostel.'}, expect=(201,))
    for number, lead in enumerate(leads):
        course = lead.course_id
        call('admin', 'patch', f'courses/{course}/', {
            'sales_pitch': 'A practical course with placement support from the first year.', 'class_mode': 'Classroom',
            'timings': 'Monday to Friday, 9 am to 3 pm', 'registration_fee': '5000',
            'career_outcomes': 'Junior analyst\nOperations executive\nHigher studies',
            'faqs': 'Is there a hostel?\nYes, separate hostels near the campus.\n\nCan the fee be paid in parts?\nYes, ask the office.',
            'application_questions': '*Preferred batch timing\nDo you need a hostel?'})
        if number == 0:
            batch = call('admin', 'post', 'batches/', {'course': course, 'name': 'June morning batch', 'timing': '9 am', 'mentor': 'Meera',
                                                      'capacity': 40}, expect=(201,))
            call('admin', 'post', f'leads/{lead.id}/admission/', {
                'batch': batch['id'], 'academic_note': 'Prefers mornings.', 'balance_due_date': (timezone.localdate() - timedelta(days=5)).isoformat(),
                'payment': {'amount': '10000', 'mode': 'upi', 'reference': 'DEMO-UPI-1'}}, expect=(201,))
        else:
            call('admin', 'post', f'leads/{lead.id}/application/', {})


def add_a_series_to_existing_data():
    """An older demo database has none of this: add it, in a savepoint. Keyed on any call list, so a second run adds nothing."""
    if CallList.objects.exists() or not User.objects.filter(username='rahul.sales').exists():
        return False
    print('Adding the call list, course guide, application form and admission to the demo data already in this database...')
    prepare()
    try:
        with transaction.atomic():
            a_series_demo()
    except Exception as error:  # noqa: BLE001 - the older demo data must survive; the message says what happened
        print(f'Could not add them ({error!r}). The existing demo data was not changed.')
        return False
    print('The manager tools and admission demo part is added.')
    return True


def college_catalog_demo():
    """Universities, a fee table and campus details for the demo colleges. Each table adds up to the course's
    present total fee, so no amount anywhere changes."""
    universities = {}
    for short, name in (('KHSU', 'Kerala Health Sciences University (demo)'), ('CTU', 'Coastal Technical University (demo)'),
                        ('SMU', 'State Management University (demo)')):
        universities[short] = call('admin', 'post', 'universities/', {'name': name, 'short_name': short, 'state': 'Kerala'}, expect=(201,))['id']
    for name, short, years in (('B.Sc Nursing', 'KHSU', 4), ('GNM Nursing', 'KHSU', 3.5), ('BMLT (Medical Lab Technology)', 'KHSU', 3),
                               ('D.Pharm', 'KHSU', 2), ('B.Tech Computer Science', 'CTU', 4), ('MBA (Marketing & Finance)', 'SMU', 2),
                               ('BBA', 'CTU', 3)):   # one college (Lotus) with courses under two universities
        course = Course.objects.filter(name=name, fee_total__isnull=False).first()
        if course is None:
            continue
        columns = int(-(-years // 1))
        admission, exam = 20000, 5000
        tuition, extra = divmod(int(course.fee_total) - admission - exam * columns, columns)
        if tuition <= 0:
            continue
        call('admin', 'patch', f'courses/{course.id}/', {
            'university': universities[short], 'duration_years': years, 'fee_period': 'year', 'fee_items': [
                {'name': 'Admission fee', 'amounts': [str(admission)]},
                {'name': 'Tuition fee', 'amounts': [str(tuition + (extra if n == 0 else 0)) for n in range(columns)]},
                {'name': 'Exam fee', 'amounts': [str(exam)] * columns},
                {'name': 'Hostel', 'amounts': ['60000'] * columns, 'optional': True}]})
    for college in College.objects.filter(status='active', address=''):
        call('admin', 'patch', f'colleges/{college.id}/', {
            'address': f'College Road, {college.city} (demo address)', 'established_year': 1998,
            'facilities': 'Library\nLaboratories\nTransport\nSports ground',
            'hostel_details': 'Separate hostels for men and women near the campus (demo text).',
            'contact_person': 'Admissions office', 'contact_phone': '9000000000'})


def add_college_catalog_to_existing_data():
    """An older demo database has no universities: add them, in a savepoint. Keyed on any university."""
    if University.objects.exists() or not User.objects.filter(username='rahul.sales').exists():
        return False
    print('Adding universities, fee tables and campus details to the demo colleges...')
    prepare()
    try:
        with transaction.atomic():
            college_catalog_demo()
    except Exception as error:  # noqa: BLE001 - the older demo data must survive; the message says what happened
        print(f'Could not add them ({error!r}). The existing demo data was not changed.')
        return False
    print('The college details demo part is added.')
    return True


def add_to_existing_data():
    """The older demo data is already here: add whichever newer parts are missing, one after the other."""
    added = add_short_diploma_to_existing_data()
    added = add_phase10_to_existing_data() or added
    added = add_phase11_to_existing_data() or added
    added = add_sales_targets_to_existing_data() or added
    added = add_a_series_to_existing_data() or added
    added = add_college_catalog_to_existing_data() or added
    if call_details_demo():
        print('Added call details (answered, talk time) to the demo calls.')
        added = True
    if added:
        stage_library.link_existing_stages(LeadStage, LibraryStage)   # stages an earlier part made through the API (safe to repeat)
    if (not added and Pipeline.objects.filter(name=SD_NAME).exists() and Pipeline.objects.filter(name=WB_NAME).exists()
            and LibraryStage.objects.filter(name__iexact=LIB_MARKER).exists() and SalesTarget.objects.exists()):
        print('Demo data is already in this database. To start again run reset_local_db.py.')
    return added


def prepare():
    settings.ALLOWED_HOSTS = list(settings.ALLOWED_HOSTS) + ['localhost', 'testserver']
    _clients.clear(); _stage.clear(); _lost.clear()
    _sd.update(pipeline=None, stage={}, field={}, course={}, slug={}, campaign=None, guardian=None)
    _wb.update(pipeline=None, stage={}, campaign=None)
    _state.update(phone=9800000100, name=0, ages={})
    _stage.update({s.name: s.id for s in LeadStage.objects.filter(pipeline_ref__is_default=True)})
    _lost.update({r.name: r.id for r in LostReason.objects.all()})


def run():
    seed()   # the admin login and the BRD lead stages, only if they are missing
    if User.objects.filter(username__in=[MARKER_USER, 'sales']).exists():
        return add_to_existing_data()
    prepare()
    make_people()
    courses = make_catalog()
    camp = make_campaigns()
    fields = make_custom_fields()
    intake = marketing_intake(courses, camp)
    sales = sales_pipeline(intake, courses, camp)
    paper = paperwork_pipeline(courses)
    conv = conversions(intake, courses)
    class_started_and_students(conv, paper)
    exit_info = exits(intake, sales, courses)
    activity_and_follow_ups({})
    with workflows_paused():
        short_diploma_demo()     # after the Admissions data and its follow-ups, before the workflows exist
    internal_work()
    automation(courses)
    with workflows_paused():
        phase10_demo()           # after the older data, so that is exactly what it was before this part existed
    phase11_demo()               # last: links every demo stage to the Stage library, then adds / changes library stages
    sales_targets_demo()
    call_details_demo()
    a_series_demo()
    college_catalog_demo()
    price_leads()
    custom_values(fields, intake['bulk'] + sales['contact'] + sales['counseling'] + sales['selected'])
    spread_history()
    print(f"Demo data ready: {Lead.objects.count()} leads, {User.objects.count()} people, "
          f"{Campaign.objects.count()} campaigns, {Course.objects.count()} courses, {Pipeline.objects.count()} pipelines. "
          f"Logins are listed in docs/demo-data.md (password for everyone: {PASSWORD}).")
    return True


if __name__ == '__main__':
    run()
