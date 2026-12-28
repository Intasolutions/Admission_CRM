"""The application form of an enquiry.

  GET  /api/leads/<id>/application/        leads.view          the link, the questions and the answers so far
  POST /api/leads/<id>/application/        activities.create   make the link; with {answers: {...}} fill it in for them
  GET/POST /api/public/application/<token>/   no login: the form the student sees. Can be sent once.

The questions are a fixed set plus the course's own lines. The public page shows only the first name and the course,
so a forwarded link gives away nothing else.
"""
import secrets

from django.http import HttpResponse
from django.utils import timezone
from django.utils.html import escape
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .models import Lead, LeadApplication, LeadAuditLog
from .permissions import HasPerm
from .rbac import EXIT_KINDS, can_work_on_lead, has_perm, lead_scope_q

MAX_ANSWER = 500
BASE_QUESTIONS = [
    ('date_of_birth', 'Date of birth', True, 'date'),
    ('parent_name', "Parent or guardian's name", True, 'text'),
    ('parent_phone', "Parent or guardian's phone", True, 'tel'),
    ('address', 'Home address', True, 'longtext'),
    ('qualification', 'Last qualification', True, 'text'),
    ('marks', 'Marks or grade', False, 'text'),
]


def questions_for(lead):
    out = [{'key': k, 'label': label, 'required': req, 'type': kind} for k, label, req, kind in BASE_QUESTIONS]
    lines = (lead.course.application_questions if lead.course_id else '').splitlines()
    for line in (l.strip() for l in lines):
        label = line.lstrip('*').strip()
        if label:
            out.append({'key': f'q:{label[:100]}', 'label': label, 'required': line.startswith('*'), 'type': 'text'})
    return out


def clean_answers(lead, raw):
    if not isinstance(raw, dict):
        raise ValidationError({'answers': 'Send the answers by question.'})
    answers, missing = {}, []
    for q in questions_for(lead):
        value = str(raw.get(q['key']) or '').strip()[:MAX_ANSWER]
        if value:
            answers[q['key']] = value
        elif q['required']:
            missing.append(q['label'])
    if missing:
        raise ValidationError({'answers': 'Please answer: ' + ', '.join(missing)})
    return answers


def state(lead, request):
    application = LeadApplication.objects.filter(lead=lead).select_related('filled_by').first()
    filled = None
    if application and application.submitted_at:
        filled = application.filled_by.username if application.filled_by else 'the student (link)'
    return {
        'exists': application is not None,
        'link': request.build_absolute_uri(f'/api/public/application/{application.token}/') if application else None,
        'submitted_at': application.submitted_at if application else None,
        'filled_by': filled,
        'questions': questions_for(lead),
        'answers': application.answers if application else {},
    }


class LeadApplicationView(APIView):
    permission_classes = [HasPerm]
    perm_map = {'get': 'leads.view', 'post': 'activities.create'}

    def _lead(self, pk):
        leads = Lead.objects.filter(lead_scope_q(self.request.user)).select_related('course', 'stage')
        if not has_perm(self.request.user, 'leads.view_closed'):
            leads = leads.exclude(stage__kind__in=EXIT_KINDS)
        lead = leads.filter(pk=pk).first()
        if lead is None:
            raise NotFound('There is no such lead.')
        return lead

    def get(self, request, pk):
        return Response(state(self._lead(pk), request))

    def post(self, request, pk):
        lead = self._lead(pk)
        if not can_work_on_lead(request.user, lead) or (lead.stage_id and lead.stage.kind == 'closed' and not has_perm(request.user, 'leads.view_closed')):
            raise PermissionDenied('You cannot change this lead.')
        data = request.data if isinstance(request.data, dict) else {}
        answers = clean_answers(lead, data['answers']) if 'answers' in data else None
        application, _ = LeadApplication.objects.get_or_create(lead=lead, defaults={'token': secrets.token_urlsafe(32)})
        if answers is not None:
            application.answers, application.submitted_at, application.filled_by = answers, timezone.now(), request.user
            application.save()
            LeadAuditLog.objects.create(lead=lead, user=request.user, action='Application Form Filled', new_value='Filled in by staff')
        return Response(state(lead, request))


PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Application form</title>
<style>body{font-family:Arial,sans-serif;max-width:520px;margin:24px auto;padding:0 16px;color:#111}label{display:block;margin:14px 0 4px;font-weight:700}
input,textarea{width:100%;box-sizing:border-box;padding:10px;border:1px solid #cbd5e1;border-radius:8px;font-size:16px}
button{margin-top:20px;width:100%;padding:14px;border:0;border-radius:10px;background:#1d4ed8;color:#fff;font-size:16px;font-weight:700}
.err{background:#fee2e2;color:#991b1b;padding:10px;border-radius:8px}</style></head><body>__BODY__</body></html>"""


def page(body, status=200):
    response = HttpResponse(PAGE.replace('__BODY__', body), content_type='text/html; charset=utf-8', status=status)
    response['Cache-Control'] = 'no-store'
    response['Referrer-Policy'] = 'no-referrer'
    return response


def form_page(lead, values, error=''):
    name = escape((lead.name or '').split(' ')[0])
    course = f' for {escape(lead.course.name)}' if lead.course_id else ''
    fields = []
    for i, q in enumerate(questions_for(lead)):
        key, value = escape(q['key']), escape(values.get(q['key'], ''))
        required = ' required' if q['required'] else ''
        label = f'<label for="f{i}">{escape(q["label"])}{" *" if q["required"] else ""}</label>'
        if q['type'] == 'longtext':
            fields.append(f'{label}<textarea id="f{i}" name="{key}" rows="3" maxlength="{MAX_ANSWER}"{required}>{value}</textarea>')
        else:
            fields.append(f'{label}<input id="f{i}" name="{key}" type="{q["type"]}" maxlength="{MAX_ANSWER}" value="{value}"{required}>')
    warning = f'<p class="err" role="alert">{escape(error)}</p>' if error else ''
    return page(f'<h1>Application form</h1><p>Hello {name}, please fill in your application{course}.</p>{warning}'
                f'<form method="post">{"".join(fields)}<button type="submit">Send my application</button></form>',
                status=400 if error else 200)


@api_view(['GET', 'POST'])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([ScopedRateThrottle])
def public_application(request, token):
    application = LeadApplication.objects.select_related('lead__course', 'lead__stage').filter(token=token).first()
    if application is None or (application.lead.stage_id and application.lead.stage.kind in EXIT_KINDS):
        return page('<h1>This link is not available</h1><p>Please ask your admission counsellor for a new one.</p>', status=404)
    if application.submitted_at:
        return page('<h1>Thank you</h1><p>Your application has been received.</p>')
    if request.method == 'GET':
        return form_page(application.lead, {})
    values = {k: str(v) for k, v in request.data.items()} if hasattr(request.data, 'items') else {}
    try:
        answers = clean_answers(application.lead, values)
    except ValidationError as error:
        return form_page(application.lead, values, str(error.detail['answers']))
    updated = LeadApplication.objects.filter(pk=application.pk, submitted_at__isnull=True).update(answers=answers, submitted_at=timezone.now())
    if updated:
        LeadAuditLog.objects.create(lead=application.lead, user=None, action='Application Form Filled', new_value='Filled in from the link')
    return page('<h1>Thank you</h1><p>Your application has been received.</p>')


public_application.cls.throttle_scope = 'public_inquiry'
