"""Fill the local database with DEMO DATA you can click through, one screen at a time.

    cd backend && DJANGO_DEBUG=True .venv/Scripts/python.exe seed_demo_data.py

Safe to run twice: if the demo people already exist it does nothing. To start from a clean database
use ``reset_local_db.py`` (it wipes the local database, then runs this). Never run against production.

Everything is created through the real API, in-process, as the right person (a Sales rep moves their
own lead, Paperwork does the paperwork stages, Finance pays, ...). So every business rule runs: proof
before each stage move, the handoff, the incentive split, Lost reasons. The data cannot be "impossible".

Everyone's password is ``Demo@12345`` (the Admin keeps ``admin`` / ``admin123``). The names, logins and
what to look at on each screen are in docs/demo-data.md. Scenario leads carry a "[Demo]" note in
their activity timeline that says in plain words what they are there to show.
"""
import base64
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
from django.db.models import F  # noqa: E402
from django.utils import timezone  # noqa: E402
from rest_framework.test import APIClient  # noqa: E402

from leads.models import (  # noqa: E402
    Activity, Brochure, CallRecord, Campaign, College, Course, CourseIntake, CustomField, InternalTask, Lead,
    LeadAuditLog, LeadCustomFieldValue, LeadDocument, LeadHandoff, LeadStage, LostReason, Reminder, Role,
    SplitRule, UserProfile, Workflow, WorkflowLog, IncentiveAccrual, IncentiveAllocation,
    IncentiveEntry,
)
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

_state = {'phone': 9800000100, 'name': 0, 'ages': {}}
_clients = {}
_stage = {}
_lost = {}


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
    # The Dashboard's follow-up cards count the signed-in person's OWN reminders, so Admin and Manager get a few too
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
            for lead in Lead.objects.filter(stage__kind='open').order_by('-id')[:3]:
                WorkflowLog.objects.create(workflow=workflow, lead=lead, action_taken=f'Reminder created for {lead.assigned_to or "admin"}: {data["note"]}')


def custom_values(fields, leads):
    values = [('Parent / Guardian Name', 'Mr. Suresh Nair'), ('NEET Score', '412'), ('Annual Family Income', '650000'),
              ('Counselling Date', (date.today() + timedelta(days=4)).isoformat()), ('Hostel Needed', 'true')]
    for i, lead_id in enumerate(leads[:12]):
        label, value = values[i % len(values)]
        LeadCustomFieldValue.objects.get_or_create(lead_id=lead_id, field_id=fields[label], defaults={'value': value})
        if i % 2 == 0:
            LeadCustomFieldValue.objects.get_or_create(lead_id=lead_id, field_id=fields['Parent / Guardian Name'], defaults={'value': 'Mrs. Latha Menon'})


def price_leads():
    """The expected deal value of a lead is the total fee of its course (or the course it asked about).
    The Dashboard forecast and the lead score both use it."""
    fees = {c.name: c.fee_total for c in Course.objects.all() if c.fee_total}
    for lead in Lead.objects.select_related('course', 'stage'):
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


def run():
    seed()   # the admin login and the BRD lead stages, only if they are missing
    if User.objects.filter(username=MARKER_USER).exists():
        print('Demo data is already in this database. To start again run reset_local_db.py.')
        return False
    settings.ALLOWED_HOSTS = list(settings.ALLOWED_HOSTS) + ['localhost', 'testserver']
    _clients.clear(); _stage.clear(); _lost.clear()
    _state.update(phone=9800000100, name=0, ages={})
    _stage.update({s.name: s.id for s in LeadStage.objects.all()})
    _lost.update({r.name: r.id for r in LostReason.objects.all()})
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
    internal_work()
    automation(courses)
    price_leads()
    custom_values(fields, intake['bulk'] + sales['contact'] + sales['counseling'] + sales['selected'])
    spread_history()
    print(f"Demo data ready: {Lead.objects.count()} leads, {User.objects.count()} people, "
          f"{Campaign.objects.count()} campaigns, {Course.objects.count()} courses. Logins are listed in docs/demo-data.md "
          f"(password for everyone: {PASSWORD}).")
    return True


if __name__ == '__main__':
    run()
