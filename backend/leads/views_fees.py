"""A7: batches, admitting a student, payments, receipts and fee balances.

  /api/batches/                              list: leads.view; change: catalog.manage
  GET  /api/leads/<id>/admission/            leads.view           the admission (or what is needed to make one)
  POST /api/leads/<id>/admission/            admissions.create    admit, with an optional first payment
  POST /api/admissions/<id>/payments/        fees.collect         a further payment
  POST /api/payments/<id>/cancel/            fees.collect         cancel a wrong payment, with a reason
  GET  /api/admissions/                      fees.collect         balances; ?overdue=1 only the late ones
  GET  /api/payments/<id>/receipt/           whoever may see the admission; a printable page
"""
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.http import HttpResponse
from django.utils import timezone
from django.utils.dateparse import parse_date
from django.utils.html import escape
from rest_framework import serializers, viewsets
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Admission, Batch, FeePayment, Lead, LeadAuditLog
from .permissions import AnyOf, HasPerm
from .rbac import EXIT_KINDS, has_perm, lead_scope_q


def money(value):
    return None if value is None else f'{value:.2f}'


def amount_from(value, name, allow_zero=False):
    try:
        amount = Decimal(str(value)).quantize(Decimal('0.01'))
    except (InvalidOperation, ValueError, TypeError):
        raise ValidationError({name: 'Write an amount, for example 25000.'})
    if amount < 0 or (amount == 0 and not allow_zero) or amount >= Decimal('10000000000'):
        raise ValidationError({name: 'Write an amount above zero.'})
    return amount


def date_from(value, name, default=None):
    if not value:
        return default
    try:
        parsed = parse_date(str(value))
    except ValueError:
        parsed = None
    if parsed is None:
        raise ValidationError({name: 'Write the date as YYYY-MM-DD.'})
    return parsed


class BatchSerializer(serializers.ModelSerializer):
    student_count = serializers.IntegerField(source='admissions.count', read_only=True)

    class Meta:
        model = Batch
        fields = ['id', 'course', 'name', 'start_date', 'timing', 'mentor', 'capacity', 'is_active', 'student_count']


class BatchViewSet(viewsets.ModelViewSet):
    permission_classes = [HasPerm]
    serializer_class = BatchSerializer
    pagination_class = None
    perm_map = {'list': 'leads.view', 'retrieve': 'leads.view',
                **{a: 'catalog.manage' for a in ('create', 'update', 'partial_update', 'destroy')}}

    def get_queryset(self):
        queryset = Batch.objects.all()
        course = self.request.query_params.get('course')
        return queryset.filter(course_id=int(course)) if course and course.isdigit() else queryset

    def perform_destroy(self, instance):
        if instance.admissions.exists():
            raise ValidationError('Students are in this batch. Turn it off instead of deleting it.')
        instance.delete()


def payment_row(p):
    return {'id': p.id, 'receipt_number': p.receipt_number, 'amount': money(p.amount), 'mode': p.get_mode_display(),
            'reference': p.reference, 'paid_on': p.paid_on, 'received_by': p.received_by.username,
            'cancelled': p.cancelled_at is not None, 'cancel_reason': p.cancel_reason}


def admission_row(a):
    return {'id': a.id, 'lead_id': a.lead_id, 'lead_name': a.lead.name, 'number': a.number, 'course': a.course.name,
            'batch': a.batch.name if a.batch_id else None, 'standard_fee': money(a.standard_fee), 'agreed_fee': money(a.agreed_fee),
            'discount_reason': a.discount_reason, 'paid': money(a.paid), 'balance': money(a.balance),
            'balance_due_date': a.balance_due_date, 'academic_note': a.academic_note, 'admitted_by': a.admitted_by.username,
            'created_at': a.created_at, 'payments': [payment_row(p) for p in a.payments.all()]}


def admissions():
    return Admission.objects.select_related('lead', 'course', 'batch', 'admitted_by').prefetch_related('payments__received_by')


def seen_leads(user):
    leads = Lead.objects.filter(lead_scope_q(user))
    if not has_perm(user, 'leads.view_closed'):
        leads = leads.exclude(stage__kind__in=EXIT_KINDS)
    return leads


def may_see(user, admission):
    return has_perm(user, 'finance.view_ledger') or seen_leads(user).filter(pk=admission.lead_id).exists()


def add_payment(admission, data, user):
    """Checked against the balance inside the caller's transaction, with the admission row locked."""
    amount = amount_from(data.get('amount'), 'amount')
    balance = admission.agreed_fee - sum((p.amount for p in admission.payments.filter(cancelled_at__isnull=True)), Decimal('0'))
    if amount > balance:
        raise ValidationError({'amount': f'That is more than what is left to pay ({money(balance)}).'})
    mode = data.get('mode')
    if mode not in dict(FeePayment.MODES):
        raise ValidationError({'mode': 'Choose how it was paid.'})
    paid_on = date_from(data.get('paid_on'), 'paid_on', timezone.localdate())
    if paid_on > timezone.localdate():
        raise ValidationError({'paid_on': 'A payment cannot be dated in the future.'})
    payment = FeePayment.objects.create(admission=admission, amount=amount, mode=mode, paid_on=paid_on, received_by=user,
                                        reference=str(data.get('reference') or '').strip()[:100])
    payment.receipt_number = f'RCP-{payment.id:06d}'
    payment.save(update_fields=['receipt_number'])
    LeadAuditLog.objects.create(lead_id=admission.lead_id, user=user, action='Fee Received',
                                new_value=f'{money(amount)} ({payment.receipt_number})')
    return payment


class LeadAdmission(APIView):
    permission_classes = [HasPerm]
    perm_map = {'get': 'leads.view', 'post': 'admissions.create'}

    def _lead(self, pk):
        lead = seen_leads(self.request.user).filter(pk=pk).select_related('course', 'stage').first()
        if lead is None:
            raise NotFound('There is no such lead.')
        return lead

    def _state(self, lead):
        admission = admissions().filter(lead=lead).first()
        batches = []
        if admission is None and lead.course_id:
            batches = BatchSerializer(Batch.objects.filter(course_id=lead.course_id, is_active=True), many=True).data
        user = self.request.user
        return {'admission': admission_row(admission) if admission else None,
                'course': lead.course.name if lead.course_id else None,
                'standard_fee': money(lead.course.fee_total) if lead.course_id else None, 'batches': batches,
                'can_admit': has_perm(user, 'admissions.create'), 'can_discount': has_perm(user, 'admissions.discount'),
                'can_collect': has_perm(user, 'fees.collect')}

    def get(self, request, pk):
        return Response(self._state(self._lead(pk)))

    def post(self, request, pk):
        data = request.data if isinstance(request.data, dict) else {}
        with transaction.atomic():
            lead = self._lead(pk)
            Lead.objects.select_for_update().filter(pk=lead.pk).first()     # two people admitting at once: one wins
            if Admission.objects.filter(lead=lead).exists():
                raise ValidationError('This student is already admitted.')
            if lead.stage_id and lead.stage.kind in EXIT_KINDS:
                raise ValidationError('This lead is not active. Bring it back before admitting.')
            if not lead.course_id:
                raise ValidationError({'course': 'Choose the course on the lead first.'})
            course = lead.course
            standard = course.fee_total
            agreed = amount_from(data.get('agreed_fee') if data.get('agreed_fee') not in (None, '') else standard, 'agreed_fee', allow_zero=True)
            reason = str(data.get('discount_reason') or '').strip()[:300]
            if standard is not None and agreed != standard:
                if not has_perm(request.user, 'admissions.discount'):
                    raise PermissionDenied('Only a manager or Admin can change the fee. Admit at the course fee.')
                if not reason:
                    raise ValidationError({'discount_reason': 'Say why the fee is different.'})
            note = str(data.get('academic_note') or '').strip()[:500]
            if not note:
                raise ValidationError({'academic_note': 'Write a note for the academic team (which batch timing suits).'})
            batch = None
            if data.get('batch'):
                batch = Batch.objects.select_for_update().filter(pk=data['batch'] if str(data['batch']).isdigit() else 0,
                                                                 course=course, is_active=True).first()
                if batch is None:
                    raise ValidationError({'batch': 'Choose a batch of this course.'})
                if batch.capacity and batch.admissions.count() >= batch.capacity:
                    raise ValidationError({'batch': 'That batch is full.'})
            admission = Admission.objects.create(
                lead=lead, course=course, batch=batch, standard_fee=standard, agreed_fee=agreed, discount_reason=reason,
                balance_due_date=date_from(data.get('balance_due_date'), 'balance_due_date'), academic_note=note,
                admitted_by=request.user)
            admission.number = f'ADM-{timezone.localdate().year}-{admission.id:05d}'
            admission.save(update_fields=['number'])
            LeadAuditLog.objects.create(lead=lead, user=request.user, action='Student Admitted', new_value=admission.number)
            if data.get('payment'):
                if not isinstance(data['payment'], dict):
                    raise ValidationError({'payment': 'Send the payment details.'})
                add_payment(admission, data['payment'], request.user)
        return Response(self._state(lead), status=201)


class AdmissionPayments(APIView):
    permission_classes = [HasPerm]
    perm_map = {'post': 'fees.collect'}

    def post(self, request, pk):
        with transaction.atomic():
            admission = Admission.objects.select_for_update().filter(pk=pk).first()
            if admission is None or not may_see(request.user, admission):
                raise NotFound('There is no such admission.')
            add_payment(admission, request.data if isinstance(request.data, dict) else {}, request.user)
        return Response(admission_row(admissions().get(pk=pk)), status=201)


class CancelPayment(APIView):
    permission_classes = [HasPerm]
    perm_map = {'post': 'fees.collect'}

    def post(self, request, pk):
        reason = str((request.data if isinstance(request.data, dict) else {}).get('reason') or '').strip()[:300]
        with transaction.atomic():
            payment = FeePayment.objects.select_for_update().select_related('admission').filter(pk=pk).first()
            if payment is None or not may_see(request.user, payment.admission):
                raise NotFound('There is no such payment.')
            if payment.cancelled_at:
                raise ValidationError('This payment is already cancelled.')
            if not reason:
                raise ValidationError({'reason': 'Say why the payment is cancelled.'})
            payment.cancelled_at, payment.cancelled_by, payment.cancel_reason = timezone.now(), request.user, reason
            payment.save(update_fields=['cancelled_at', 'cancelled_by', 'cancel_reason'])
            LeadAuditLog.objects.create(lead_id=payment.admission.lead_id, user=request.user, action='Fee Payment Cancelled',
                                        new_value=f'{payment.receipt_number}: {reason}'[:500])
        return Response(admission_row(admissions().get(pk=payment.admission_id)))


class AdmissionList(APIView):
    """Fee balances, for the people who collect them."""
    permission_classes = [HasPerm]
    perm_map = {'get': 'fees.collect'}

    def get(self, request):
        rows = admissions()
        if not has_perm(request.user, 'finance.view_ledger'):
            rows = rows.filter(lead__in=seen_leads(request.user))
        today = timezone.localdate()
        overdue = request.query_params.get('overdue') in ('1', 'true')
        if overdue:
            rows = rows.filter(balance_due_date__lt=today)
        out = []
        for a in rows.order_by('balance_due_date', 'id')[:500]:
            if a.balance <= 0:
                continue
            row = admission_row(a)
            row.pop('payments')
            row['overdue'] = bool(a.balance_due_date and a.balance_due_date < today)
            phone = a.lead.phone if has_perm(request.user, 'leads.view_contact') else None
            row['phone'] = phone
            row['reminder_text'] = (f'Hello {a.lead.name.split(" ")[0]}, a reminder: Rs {money(a.balance)} of your fee for '
                                    f'{a.course.name} is pending'
                                    + (f' (due {a.balance_due_date:%d %b %Y}).' if a.balance_due_date else '.'))
            out.append(row)
        return Response(out)


class Receipt(APIView):
    permission_classes = [HasPerm]
    perm_map = {'get': AnyOf('leads.view', 'fees.collect')}

    def get(self, request, pk):
        p = FeePayment.objects.select_related('admission__lead', 'admission__course', 'received_by').filter(pk=pk).first()
        if p is None or not may_see(request.user, p.admission):
            raise NotFound('There is no such receipt.')
        cancelled = '<p style="color:#b91c1c;font-weight:700">CANCELLED</p>' if p.cancelled_at else ''
        lines = [('Receipt', p.receipt_number), ('Date', p.paid_on), ('Student', p.admission.lead.name),
                 ('Admission number', p.admission.number), ('Course', p.admission.course.name), ('Amount', money(p.amount)),
                 ('Paid by', p.get_mode_display()), ('Reference', p.reference or '-'), ('Received by', p.received_by.username)]
        body = ''.join(f'<tr><th style="text-align:left;padding:6px 16px 6px 0">{label}</th><td>{escape(str(v))}</td></tr>' for label, v in lines)
        return HttpResponse(f'<!doctype html><html><head><meta charset="utf-8"><title>Receipt {p.receipt_number}</title></head>'
                            f'<body style="font-family:Arial,sans-serif;max-width:560px;margin:32px auto"><h1 style="font-size:20px">Fee receipt</h1>'
                            f'{cancelled}<table>{body}</table></body></html>', content_type='text/html; charset=utf-8')
