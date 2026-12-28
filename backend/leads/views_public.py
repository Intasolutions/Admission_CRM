"""Phase 4 public API (no login). Strict, hand-written serializers: nothing internal is ever exposed
(no commissionable amount, no split rules, no staff, no lead data)."""
import re

from django.conf import settings
from django.core import signing
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.http import FileResponse, Http404, HttpResponse, HttpResponseRedirect
from rest_framework import serializers
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle

from . import fee_table, messaging, pipeline_fields, pipelines
from .models import Brochure, College, CollegeImage, Course, Lead, LeadAuditLog, LeadCustomFieldValue, University
from .views_catalog import PREVIEW_SALT, image_path
from .utils_phone import InvalidPhone, normalize_phone

PUBLIC = dict(authentication_classes=[], permission_classes=[AllowAny])
MAX_COMPARE = 4
MAX_INQUIRY_BYTES = 20 * 1024


def public_colleges():
    return College.objects.filter(status='active')


def public_courses():
    """A course is public only while it AND its college are active."""
    return (Course.objects.filter(status='active', college__status='active')
            .select_related('college', 'university').prefetch_related('college__images'))


def public_brochures():
    return Brochure.objects.filter(
        Q(college__status='active', course__isnull=True) |
        Q(course__status='active', course__college__status='active')).select_related('college', 'course')


def _cacheable(response):
    # Changes made by Admin must show on the website at once, so browsers and proxies may keep a copy
    # but must ask again every time (a cheap 304-style check), never serve a stale list.
    response['Cache-Control'] = 'public, max-age=0, must-revalidate'
    return response


def brochure_row(b):
    return {'id': b.id, 'title': b.title, 'url': f'/api/public/brochures/{b.id}/download/'}


def image_url(college, kind):
    found = [i for i in college.images.all() if i.kind == kind]
    return image_path(found[-1]) if found else None


def college_brief(c):
    return {'id': c.id, 'slug': c.slug, 'name': c.name, 'city': c.city, 'state': c.state, 'country': c.country,
            'accreditation': c.accreditation, 'logo': image_url(c, 'logo'), 'cover': image_url(c, 'cover')}


def university_brief(u):
    return {'id': u.id, 'name': u.name, 'short_name': u.short_name}


def college_row(c, with_detail=False):
    row = {**college_brief(c), 'course_count': getattr(c, 'public_course_count', None)}
    if with_detail:
        courses = public_courses().filter(college=c)
        row.update({
            'description': c.description, 'website': c.website,
            # contact_person and contact_phone are staff only and are deliberately not listed here
            'address': c.address, 'map_link': c.map_link, 'established_year': c.established_year,
            'facilities': [line.strip() for line in c.facilities.splitlines() if line.strip()],
            'hostel_details': c.hostel_details,
            'images': [{'url': image_path(i), 'caption': i.caption} for i in c.images.all() if i.kind == 'gallery'],
            'courses': [course_row(x) for x in courses],
            'brochures': [brochure_row(b) for b in public_brochures().filter(college=c, course__isnull=True)],
        })
    return row


def course_row(c, with_detail=False):
    row = {'id': c.id, 'slug': c.slug, 'name': c.name, 'duration': c.duration,
           'fee_total': None if c.fee_total is None else f'{c.fee_total:.2f}',
           'college': college_brief(c.college) if c.college_id else None,
           'university': university_brief(c.university) if c.university_id else None}
    if with_detail:
        row.update({
            'description': c.description, 'eligibility': c.eligibility, 'fee_structure': c.fee_structure,
            'fee_table': fee_table.table(c),
            'intakes': [{'label': i.label, 'start_date': i.start_date, 'application_deadline': i.application_deadline}
                        for i in c.intakes.all()],
            'brochures': [brochure_row(b) for b in public_brochures().filter(course=c)],
            # extra questions this course's pipeline wants answered on the inquiry form (usually none)
            'inquiry_questions': pipeline_fields.website_questions(pipelines.resolve_pipeline(course=c).id),
        })
    return row


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
def colleges(request):
    queryset = public_colleges().prefetch_related('images').annotate(
        public_course_count=Count('courses', filter=Q(courses__status='active'), distinct=True))
    city = (request.query_params.get('city') or '').strip()
    q = (request.query_params.get('q') or '').strip()
    if city:
        queryset = queryset.filter(city__iexact=city)
    if q:
        queryset = queryset.filter(Q(name__icontains=q) | Q(city__icontains=q) | Q(description__icontains=q))
    return _cacheable(Response([college_row(c) for c in queryset[:200]]))


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
def college_detail(request, slug):
    college = public_colleges().filter(slug=slug).first()
    if college is None:
        raise Http404
    return _cacheable(Response(college_row(college, with_detail=True)))


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
def courses(request):
    queryset = public_courses()
    params = request.query_params
    q = (params.get('q') or '').strip()
    if q:
        queryset = queryset.filter(Q(name__icontains=q) | Q(college__name__icontains=q) | Q(description__icontains=q))
    college = (params.get('college') or '').strip()
    if college:
        queryset = queryset.filter(college__slug=college)
    city = (params.get('city') or '').strip()
    if city:
        queryset = queryset.filter(college__city__iexact=city)
    university = (params.get('university') or '').strip()
    if university.isdigit():
        queryset = queryset.filter(university_id=int(university))
    for key, lookup in (('min_fee', 'fee_total__gte'), ('max_fee', 'fee_total__lte')):
        value = params.get(key)
        if value:
            try:
                queryset = queryset.filter(**{lookup: float(value)})
            except ValueError:
                pass
    return _cacheable(Response([course_row(c) for c in queryset.order_by('name')[:200]]))


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
def course_detail(request, slug):
    course = public_courses().filter(slug=slug).prefetch_related('intakes').first()
    if course is None:
        raise Http404
    return _cacheable(Response(course_row(course, with_detail=True)))


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
def compare(request):
    """Side by side: ?slugs=a,b,c (2 to 4 courses)."""
    slugs = [s for s in (request.query_params.get('slugs') or '').split(',') if s.strip()][:MAX_COMPARE]
    found = {c.slug: c for c in public_courses().filter(slug__in=slugs).prefetch_related('intakes')}
    return _cacheable(Response([course_row(found[s], with_detail=True) for s in slugs if s in found]))


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
def cities(request):
    names = sorted({c for c in public_colleges().values_list('city', flat=True) if c})
    return _cacheable(Response(names))


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
def universities(request):
    """Only universities that have a course on the website."""
    ids = public_courses().values_list('university_id', flat=True)
    return _cacheable(Response([university_brief(u) for u in University.objects.filter(id__in=ids)]))


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
def college_image(request, pk):
    """A photo of a published college (or any college, with the staff screen's signed preview link)."""
    image = CollegeImage.objects.select_related('college').filter(pk=pk).first()
    if image is None:
        raise Http404
    if image.college.status != 'active':
        try:
            allowed = signing.loads(request.query_params.get('preview') or '', salt=PREVIEW_SALT, max_age=86400) == image.id
        except signing.BadSignature:
            allowed = False
        if not allowed:
            raise Http404
    address = image.image.storage.url(image.image.name) if hasattr(image.image.storage, '_image_id') else ''
    if address:
        return HttpResponseRedirect(address)
    try:
        response = FileResponse(image.image.open('rb'), content_type='image/webp')
    except (FileNotFoundError, ValueError):
        raise Http404
    response['X-Content-Type-Options'] = 'nosniff'
    response['Cache-Control'] = 'public, max-age=86400'
    return response


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
def brochure_download(request, pk):
    brochure = public_brochures().filter(pk=pk).first()
    if brochure is None:
        raise Http404
    try:
        handle = brochure.file.open('rb')
    except (FileNotFoundError, ValueError):
        raise Http404
    safe = re.sub(r'[^A-Za-z0-9._-]+', '_', brochure.title)[:80] or 'brochure'
    response = FileResponse(handle, content_type='application/pdf')
    response['Content-Disposition'] = f'attachment; filename="{safe}.pdf"'
    response['X-Content-Type-Options'] = 'nosniff'
    return response


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
def sitemap(request):
    base = getattr(settings, 'PUBLIC_SITE_URL', '').rstrip('/') or request.build_absolute_uri('/').rstrip('/')
    urls = [f'{base}/site', f'{base}/site/colleges', f'{base}/site/courses']
    urls += [f'{base}/site/colleges/{c.slug}' for c in public_colleges()]
    urls += [f'{base}/site/courses/{c.slug}' for c in public_courses()]
    body = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + \
           ''.join(f'  <url><loc>{u}</loc></url>\n' for u in urls) + '</urlset>\n'
    return HttpResponse(body, content_type='application/xml')


# ── Inquiry form ─────────────────────────────────────────────────────────────

THANKS = 'Thank you! Our counselor will contact you shortly.'


class InquirySerializer(serializers.Serializer):
    name = serializers.CharField(min_length=2, max_length=100)
    phone = serializers.CharField(max_length=30)
    email = serializers.CharField(max_length=254, required=False, allow_blank=True)
    course = serializers.CharField(max_length=80, required=False, allow_blank=True)   # course slug
    college = serializers.CharField(max_length=80, required=False, allow_blank=True)  # college slug
    message = serializers.CharField(max_length=1000, required=False, allow_blank=True)
    answers = serializers.JSONField(required=False)                                    # {question id: answer}
    website = serializers.CharField(max_length=200, required=False, allow_blank=True)  # honeypot: real people leave it empty
    whatsapp_opt_in = serializers.BooleanField(required=False, default=False)          # the unticked "Send me updates on WhatsApp" box

    def validate_name(self, value):
        value = ' '.join(value.split())
        if len(value) < 2 or re.fullmatch(r'[\W\d_]+', value):
            raise serializers.ValidationError('Enter your name.')
        return value

    def validate_phone(self, value):
        try:
            phone = normalize_phone(value, strict=True)
        except InvalidPhone:
            phone = None
        if not phone or not (10 <= len(phone) <= 15):
            raise serializers.ValidationError('Enter a valid phone number.')
        return phone

    def validate_email(self, value):
        value = value.strip()
        if value:
            try:
                validate_email(value)
            except DjangoValidationError:
                raise serializers.ValidationError('Enter a valid email address.')
        return value


@api_view(['POST'])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([ScopedRateThrottle])
def inquiry(request):
    """A visitor asks about a course: creates a lead in the shared Sales queue (source Website).
    Always answers the same friendly message, so nobody can learn which phone numbers we already have."""
    if len(request.body or b'') > MAX_INQUIRY_BYTES:
        return Response({'detail': 'That message is too large.'}, status=413)
    serializer = InquirySerializer(data=request.data if isinstance(request.data, dict) else {})
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    if data.get('website'):                       # a bot filled the hidden field: pretend it worked
        return Response({'ok': True, 'message': THANKS}, status=201)

    course = public_courses().filter(slug=data.get('course')).first() if data.get('course') else None
    college = course.college if course else (public_colleges().filter(slug=data.get('college')).first() if data.get('college') else None)
    phone = data['phone']
    note = ' | '.join(x for x in [
        f'Asked about {course.name} at {course.college.name}' if course else (f'Asked about {college.name}' if college else ''),
        data.get('message', '').strip()] if x)

    pipeline = pipelines.resolve_pipeline(course=course)       # the course's pipeline, else the default
    answers = pipeline_fields.validate_website_answers(pipeline.id, data.get('answers'))

    existing = Lead.objects.filter(phone=phone).first()
    if existing is not None:
        LeadAuditLog.objects.create(lead=existing, user=None, action='Website Inquiry Repeated', new_value=note[:500] or 'Asked again on the website')
        return Response({'ok': True, 'message': THANKS}, status=201)

    stage = pipelines.first_stage(pipeline)
    try:
        with transaction.atomic():
            lead = Lead.objects.create(
                name=data['name'][:255], phone=phone, email=data.get('email') or None, stage=stage, assigned_to=None,
                source='website', lead_source='Website', course=course, whatsapp_opt_in=bool(data.get('whatsapp_opt_in')),
                company=(course.name if course else None), preferred_course_text=(course.name if course else None))
            if note:
                LeadAuditLog.objects.create(lead=lead, user=None, action='Website Inquiry', new_value=note[:500])
            LeadCustomFieldValue.objects.bulk_create(
                [LeadCustomFieldValue(lead=lead, field_id=fid, value=value) for fid, value in answers.items()])
            # the welcome WhatsApp (off unless Admin switched it on, and only for a student who agreed); after the lead is saved
            transaction.on_commit(lambda: messaging.on_inquiry(lead.id, course.id if course else None))
    except IntegrityError:
        pass   # the same phone arrived at the same moment: one lead is enough
    return Response({'ok': True, 'message': THANKS}, status=201)


inquiry.cls.throttle_scope = 'public_inquiry'
