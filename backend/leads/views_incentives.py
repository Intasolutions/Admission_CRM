"""Phase 3 API: courses, split rules, earnings dashboards, allocation and Finance settlement."""
import datetime
import re
from django.db.models import Q
from django.utils import timezone
from decimal import Decimal, InvalidOperation
from html import escape

from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import Count, Sum
from django.http import Http404, HttpResponse
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from . import fee_table, incentives
from .models import (
    Brochure,
    CourseFee,
    Course, IncentiveAccrual, IncentiveAllocation, IncentiveEntry, Lead, LedgerEntry, Pipeline, Settlement, SplitRule,
)
from .permissions import AUTHENTICATED, AnyOf, HasPerm
from .rbac import has_perm

PCT_FIELDS = ['marketer_pct', 'sales_pct', 'paperwork_pct', 'admin_pct', 'b2b_tier1_pct', 'b2b_tier2_pct']


GUIDE_FIELDS = ['sales_pitch', 'class_mode', 'timings', 'registration_fee', 'career_outcomes', 'faqs', 'whatsapp_text', 'application_questions']
CATALOG_FIELDS = ['college', 'university', 'description', 'eligibility', 'duration', 'duration_years', 'fee_period', 'fee_total',
                  'fee_structure', 'status'] + GUIDE_FIELDS


class FeeItemSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100, allow_blank=True)
    amounts = serializers.ListField(child=serializers.CharField(allow_blank=True, allow_null=True), max_length=fee_table.MAX_PERIODS)
    optional = serializers.BooleanField(default=False)


class CourseSerializer(serializers.ModelSerializer):
    college_name = serializers.ReadOnlyField(source='college.name', default=None)
    # Website inquiries about this course start in this pipeline (empty = the default pipeline)
    pipeline_id = serializers.PrimaryKeyRelatedField(source='pipeline', queryset=Pipeline.objects.all(), required=False, allow_null=True)
    pipeline_name = serializers.ReadOnlyField(source='pipeline.name', default=None)
    university_name = serializers.ReadOnlyField(source='university.name', default=None)
    fee_items = FeeItemSerializer(many=True, required=False)

    class Meta:
        model = Course
        fields = ['id', 'name', 'commissionable_amount', 'is_active', 'slug', 'college_name', 'pipeline_id', 'pipeline_name',
                  'university_name', 'fee_items'] + CATALOG_FIELDS
        read_only_fields = ['slug']

    def _can(self, code):
        request = self.context.get('request')
        return request is not None and has_perm(request.user, code)

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if not self._can('incentives.configure') and not self._can('incentives.view_all'):
            data.pop('commissionable_amount', None)  # staff pick a course; only managers see the money
        return data

    def validate(self, data):
        # Money fields and website fields have separate owners (both Admin by default)
        if not self._can('incentives.configure'):
            data.pop('commissionable_amount', None)
        if not self._can('catalog.manage'):
            for field in CATALOG_FIELDS + ['pipeline', 'fee_items']:
                data.pop(field, None)
        chosen = data.get('pipeline')
        if chosen is not None and not chosen.is_active and getattr(self.instance, 'pipeline_id', None) != chosen.id:
            raise serializers.ValidationError({'pipeline_id': 'This pipeline is archived. Choose an active pipeline.'})
        status = data.get('status', getattr(self.instance, 'status', 'draft'))
        college = data.get('college', getattr(self.instance, 'college', None))
        if status == 'active' and college is None:
            raise serializers.ValidationError({'college': 'Choose the college before publishing this course.'})
        for name in ('fee_total', 'registration_fee'):
            if data.get(name) is not None and data[name] < 0:
                raise serializers.ValidationError({name: 'The fee cannot be negative.'})
        self._validate_fee_table(data)
        return data

    def _validate_fee_table(self, data):
        """With a fee table, the total fee is its total. The typed total only counts for a course without one."""
        years = data.get('duration_years', getattr(self.instance, 'duration_years', None))
        if years is not None and not 0 < years <= 10:
            raise serializers.ValidationError({'duration_years': 'Enter the duration in years, e.g. 4 or 1.5.'})
        rows = data.get('fee_items')
        if rows is None:
            rows = [{'name': f.name, 'amounts': f.amounts, 'optional': f.optional}
                    for f in self.instance.fee_items.all()] if self.instance else []
        periods = fee_table.period_count(years, data.get('fee_period', getattr(self.instance, 'fee_period', 'year')))
        rows = fee_table.clean_rows(rows, periods)
        if rows:
            data['fee_total'] = fee_table.totals(rows, periods)[1]
        if 'fee_items' in data or (rows and self.instance):
            data['fee_items'] = rows

    def _save_rows(self, course, rows):
        if rows is not None:
            course.fee_items.all().delete()
            CourseFee.objects.bulk_create([CourseFee(course=course, order=n, **row) for n, row in enumerate(rows)])
        return course

    @transaction.atomic
    def create(self, validated_data):
        rows = validated_data.pop('fee_items', None)
        return self._save_rows(super().create(validated_data), rows)

    @transaction.atomic
    def update(self, instance, validated_data):
        rows = validated_data.pop('fee_items', None)
        course = self._save_rows(super().update(instance, validated_data), rows)
        if rows is not None:
            getattr(course, '_prefetched_objects_cache', {}).pop('fee_items', None)
        return course


def parse_faqs(text):
    """Blocks separated by a blank line: the first line is the question, the rest the answer."""
    out = []
    for block in re.split(r'\n\s*\n', (text or '').replace('\r\n', '\n').strip()):
        lines = [l.strip() for l in block.split('\n') if l.strip()]
        if lines:
            out.append({'question': lines[0], 'answer': ' '.join(lines[1:])})
    return out


def course_guide(course, request):
    today = timezone.localdate()
    intake = course.intakes.filter(start_date__gte=today).order_by('start_date').first()
    college = course.college
    # Only brochures the public website would serve, so that the link works for the student
    brochures = []
    if college is not None and college.status == 'active' and course.status == 'active':
        brochures = [{'title': b.title, 'url': request.build_absolute_uri(f'/api/public/brochures/{b.id}/download/')}
                     for b in Brochure.objects.filter(Q(course=course) | Q(college=college, course__isnull=True))]
    money = lambda v: None if v is None else f'{v:.2f}'
    guide = {
        'id': course.id, 'name': course.name, 'college': college.name if college else None,
        'duration': course.duration, 'fee_total': money(course.fee_total), 'registration_fee': money(course.registration_fee),
        'eligibility': course.eligibility, 'class_mode': course.class_mode, 'timings': course.timings,
        'sales_pitch': course.sales_pitch, 'outcomes': [l.strip() for l in course.career_outcomes.splitlines() if l.strip()],
        'faqs': parse_faqs(course.faqs), 'brochures': brochures,
        'university': course.university.name if course.university_id else None, 'fee_table': fee_table.table(course),
        'next_batch': {'label': intake.label, 'start_date': intake.start_date} if intake else None,
    }
    text = course.whatsapp_text.strip()
    if not text:
        fee = f"Fee: Rs {course.fee_total:,.0f}." if course.fee_total is not None else ''
        text = '\n'.join(x for x in [
            course.name + (f' at {college.name}' if college else ''), course.sales_pitch,
            f'University: {course.university.name}.' if course.university_id else '',
            f'Duration: {course.duration}.' if course.duration else '', fee,
            f'Eligibility: {course.eligibility}' if course.eligibility else '',
            f'Next batch starts {intake.start_date:%d %b %Y}.' if intake else ''] if x)
    guide['whatsapp_text'] = '\n'.join([text] + [f"{b['title']}: {b['url']}" for b in brochures])
    return guide


class CourseViewSet(viewsets.ModelViewSet):
    permission_classes = [HasPerm]
    serializer_class = CourseSerializer
    pagination_class = None
    _write = AnyOf('incentives.configure', 'catalog.manage')
    perm_map = {'list': AUTHENTICATED, 'retrieve': AUTHENTICATED, 'create': _write,
                'update': _write, 'partial_update': _write, 'destroy': _write, 'archive': 'catalog.manage', 'guide': 'leads.view'}

    def get_queryset(self):
        queryset = Course.objects.select_related('college', 'university', 'pipeline').prefetch_related('fee_items')
        if not has_perm(self.request.user, 'incentives.configure') and not has_perm(self.request.user, 'catalog.manage'):
            queryset = queryset.filter(is_active=True)
        return queryset

    def perform_destroy(self, instance):
        if instance.leads.exists() or instance.accrual_set_exists():
            raise ValidationError('This course is used by leads. Turn it off or archive it instead of deleting it.')
        instance.delete()

    @action(detail=True, methods=['get'])
    def guide(self, request, pk=None):
        """What a counsellor needs on the phone: the pitch, fees, next batch, outcomes, questions and a ready message."""
        return Response(course_guide(self.get_object(), request))

    @action(detail=True, methods=['post'])
    def archive(self, request, pk=None):
        """Take the course off the website without deleting anything."""
        course = self.get_object()
        course.status = 'archived'
        course.save(update_fields=['status'])
        return Response(self.get_serializer(course).data)


Course.accrual_set_exists = lambda self: IncentiveAccrual.objects.filter(course=self).exists()


class SplitRuleSerializer(serializers.ModelSerializer):
    course_name = serializers.ReadOnlyField(source='course.name', default=None)

    class Meta:
        model = SplitRule
        fields = ['id', 'course', 'course_name', 'version', 'is_active'] + PCT_FIELDS + ['created_at']
        read_only_fields = ['version', 'is_active', 'created_at']

    def validate(self, data):
        # A new version is a copy of the live rule with changes: a percentage the caller leaves out keeps its
        # current value instead of silently becoming 0 (which would, for example, stop paying partners)
        live = (SplitRule.objects.filter(course=data.get('course'), is_active=True).first()
                or SplitRule.objects.filter(course__isnull=True, is_active=True).first())
        for field in PCT_FIELDS:
            if field not in data and live is not None:
                data[field] = getattr(live, field)
        values = {f: data.get(f, 0) for f in PCT_FIELDS}
        incentives.validate_rule_percentages(values)
        return data


class SplitRuleViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    """Rules are versioned: saving a rule creates the next version and retires the old one."""
    permission_classes = [HasPerm]
    serializer_class = SplitRuleSerializer
    pagination_class = None
    perm_map = {'list': 'incentives.configure', 'retrieve': 'incentives.configure', 'create': 'incentives.configure'}

    def get_queryset(self):
        queryset = SplitRule.objects.select_related('course')
        if self.request.query_params.get('active') == 'true':
            queryset = queryset.filter(is_active=True)
        return queryset

    @transaction.atomic
    def perform_create(self, serializer):
        course = serializer.validated_data.get('course')
        previous = SplitRule.objects.select_for_update().filter(course=course)
        version = (previous.order_by('-version').values_list('version', flat=True).first() or 0) + 1
        previous.filter(is_active=True).update(is_active=False)
        serializer.save(version=version, is_active=True, created_by=self.request.user)


def m(value):
    """Money as a two-place string: never a float in JSON."""
    return f'{Decimal(value or 0):.2f}'


def _entry_row(e):
    return {'id': e.id, 'lead': e.lead_id, 'lead_name': e.lead.name, 'role': e.role, 'role_label': e.get_role_display(),
            'percent': str(e.percent), 'amount': m(e.amount), 'status': e.status, 'status_label': e.get_status_display(),
            'note': e.note, 'created_at': e.created_at}


def _settlement_row(s, with_lines=False):
    row = {'id': s.id, 'beneficiary': s.beneficiary_id, 'beneficiary_name': s.beneficiary.username, 'total': m(s.total),
           'reference': s.reference, 'paid_on': s.paid_on, 'notes': s.notes,
           'finance_user': s.finance_user.username, 'created_at': s.created_at}
    if with_lines:
        row['lines'] = [{'lead': l.lead_id_ref, 'lead_name': l.lead_name, 'role': l.role, 'amount': m(l.amount)}
                        for l in s.lines.all()]
    return row


def _dec(value, name):
    try:
        return Decimal(str(value))
    except (InvalidOperation, TypeError):
        raise ValidationError({name: 'Enter a number.'})


class IncentiveViewSet(viewsets.ViewSet):
    permission_classes = [HasPerm]
    perm_map = {
        'my': 'incentives.view_own',
        'master': 'incentives.view_all',
        'pending': 'incentives.view_all',
        'needs_allocation': 'incentives.allocate',
        'allocate': 'incentives.allocate',
        'settle': 'finance.settle',
        'ledger': 'finance.view_ledger',
        'statement': AnyOf('finance.view_ledger', 'incentives.view_own'),
        'reverse': 'incentives.configure',
        'calculate': 'incentives.configure',
    }

    @action(detail=False, methods=['get'])
    def my(self, request):
        user = request.user
        entries = IncentiveEntry.objects.filter(beneficiary=user).exclude(status='reversed').select_related('lead').order_by('-id')
        payable = entries.filter(status='payable').aggregate(t=Sum('amount'))['t'] or Decimal('0')
        paid = entries.filter(status='settled').aggregate(t=Sum('amount'))['t'] or Decimal('0')
        # Shares Admin still has to decide have no owner yet: count the ones this person helped earn
        awaiting = list(IncentiveEntry.objects.filter(status='awaiting_allocation').values_list('lead_id', 'role'))
        found = incentives.contributors_for(awaiting)
        waiting = sum(1 for pair in awaiting if any(p['user'].id == user.id for p in found[pair]))
        receipts = Settlement.objects.filter(beneficiary=user).select_related('beneficiary', 'finance_user')[:50]
        return Response({'payable': m(payable), 'paid': m(paid), 'waiting_for_allocation': waiting,
                         'entries': [_entry_row(e) for e in entries[:200]],
                         'receipts': [_settlement_row(s) for s in receipts]})

    @action(detail=False, methods=['get'])
    def master(self, request):
        totals = {row['status']: row['t'] for row in
                  IncentiveEntry.objects.values('status').annotate(t=Sum('amount'))}
        by_role = [{'role': r['role'], 'total': m(r['total'])} for r in IncentiveEntry.objects.exclude(status='reversed').values('role').annotate(total=Sum('amount'))]
        awaiting = IncentiveEntry.objects.filter(status='awaiting_allocation')
        return Response({
            'payable_total': m(totals.get('payable')),
            'paid_total': m(totals.get('settled')),
            'company_total': m(totals.get('company')),
            'awaiting_allocation_amount': m(totals.get('awaiting_allocation')),
            'awaiting_allocation_leads': awaiting.values('lead').distinct().count(),
            'by_role': by_role,
            'balances': [{'user': b['user'].id, 'username': b['user'].username, 'total': m(b['total'])} for b in incentives.balances()],
            'conversions': IncentiveAccrual.objects.filter(reversed_at__isnull=True).count(),
        })

    @action(detail=False, methods=['get'])
    def pending(self, request):
        counts = dict(IncentiveEntry.objects.filter(status='payable').values_list('beneficiary').annotate(c=Count('id')))
        awaiting = IncentiveEntry.objects.filter(status='awaiting_allocation').count()
        return Response({
            'people': [{'user': b['user'].id, 'username': b['user'].username,
                        'role': b['user'].profile.role.name if hasattr(b['user'], 'profile') else '',
                        'total': m(b['total']), 'entries': counts.get(b['user'].id, 0)} for b in incentives.balances()],
            'blocked_awaiting_allocation': awaiting,
        })

    @action(detail=False, methods=['get'], url_path='needs-allocation')
    def needs_allocation(self, request):
        rows = []
        waiting = (IncentiveEntry.objects.filter(status='awaiting_allocation').select_related('lead')
                   .order_by('lead_id', 'role'))
        waiting = list(waiting)
        found = incentives.contributors_for([(e.lead_id, e.role) for e in waiting])
        for e in waiting:
            people = found[(e.lead_id, e.role)]
            rows.append({
                'lead': e.lead_id, 'lead_name': e.lead.name, 'team': e.role, 'share_amount': m(e.amount), 'share_percent': str(e.percent),
                'contributors': [{'user': p['user'].id, 'username': p['user'].username, 'stage_changes': p['stage_changes'],
                                  'uploads': p['uploads'], 'calls': p['calls'], 'notes': p['notes']} for p in people],
            })
        return Response(rows)

    @action(detail=False, methods=['post'])
    def allocate(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        lead = Lead.objects.filter(pk=data.get('lead')).first()
        if lead is None:
            raise ValidationError({'lead': 'Choose a lead.'})
        company = bool(data.get('company'))
        splits = []
        for item in data.get('splits') or []:
            user = User.objects.filter(pk=item.get('user')).select_related('profile__role').first()
            if user is None:
                raise ValidationError({'splits': 'Unknown person.'})
            splits.append((user, _dec(item.get('percent'), 'splits')))
        incentives.allocate(lead, data.get('team'), splits, decided_by=request.user,
                            reason=data.get('reason'), company=company)
        return Response({'ok': True})

    @action(detail=False, methods=['post'])
    def settle(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        try:
            paid_on = datetime.date.fromisoformat(str(data.get('paid_on') or datetime.date.today().isoformat()))
        except ValueError:
            raise ValidationError({'paid_on': 'Use a date like 2026-12-31.'})
        user = User.objects.filter(pk=data.get('user')).first()
        if user is None:
            raise ValidationError({'user': 'Choose who is being paid.'})
        settlement = incentives.settle(user.id, request.user, data.get('reference'), paid_on, data.get('notes'))
        settlement = Settlement.objects.select_related('beneficiary', 'finance_user').prefetch_related('lines').get(pk=settlement.pk)
        return Response(_settlement_row(settlement, with_lines=True), status=201)

    @action(detail=False, methods=['get'])
    def ledger(self, request):
        queryset = Settlement.objects.select_related('beneficiary', 'finance_user').prefetch_related('lines')
        user_id = request.query_params.get('user')
        if user_id and user_id.isdigit():
            queryset = queryset.filter(beneficiary_id=int(user_id))
        return Response([_settlement_row(s, with_lines=True) for s in queryset[:300]])

    @action(detail=True, methods=['get'])
    def statement(self, request, pk=None):
        """A printable payout statement (open it and use the browser's Print > Save as PDF)."""
        settlement = Settlement.objects.select_related('beneficiary', 'finance_user').prefetch_related('lines').filter(pk=pk).first()
        if settlement is None:
            raise Http404
        if settlement.beneficiary_id != request.user.id and not has_perm(request.user, 'finance.view_ledger'):
            raise Http404
        rows = ''.join(
            f'<tr><td>{l.lead_id_ref}</td><td>{escape(l.lead_name)}</td><td>{escape(l.role)}</td>'
            f'<td style="text-align:right">{l.amount}</td></tr>' for l in settlement.lines.all())
        html = f"""<!doctype html><html><head><meta charset="utf-8"><title>Payout statement #{settlement.id}</title>
<style>body{{font-family:Arial,sans-serif;max-width:720px;margin:32px auto;color:#111}}table{{width:100%;border-collapse:collapse}}
th,td{{border-bottom:1px solid #ddd;padding:8px;text-align:left}}h1{{font-size:20px}}</style></head><body>
<h1>Payout statement #{settlement.id}</h1>
<p><strong>Paid to:</strong> {escape(settlement.beneficiary.username)}<br>
<strong>Date:</strong> {settlement.paid_on}<br><strong>Reference:</strong> {escape(settlement.reference)}<br>
<strong>Finance officer:</strong> {escape(settlement.finance_user.username)}</p>
<table><thead><tr><th>Seat</th><th>Student</th><th>Role</th><th style="text-align:right">Amount</th></tr></thead>
<tbody>{rows}</tbody><tfoot><tr><th colspan="3">Total</th><th style="text-align:right">{settlement.total}</th></tr></tfoot></table>
</body></html>"""
        return HttpResponse(html, content_type='text/html; charset=utf-8')

    @action(detail=False, methods=['post'])
    def reverse(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        lead = Lead.objects.filter(pk=data.get('lead')).first()
        if lead is None:
            raise ValidationError({'lead': 'Choose a lead.'})
        incentives.reverse_conversion(lead, request.user, data.get('reason'))
        return Response({'ok': True})

    @action(detail=False, methods=['post'])
    def calculate(self, request):
        """Calculate (again) the incentive of an already converted lead, e.g. after setting its course."""
        data = request.data if isinstance(request.data, dict) else {}
        lead = Lead.objects.select_related('stage', 'course').filter(pk=data.get('lead')).first()
        if lead is None:
            raise ValidationError({'lead': 'Choose a lead.'})
        if lead.stage is None or lead.stage.kind != 'won':
            raise ValidationError('Only a converted (won) lead has an incentive.')
        accrual = incentives.accrue(lead, actor=request.user)
        return Response({'calculated': accrual is not None})
