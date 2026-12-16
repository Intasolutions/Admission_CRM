"""Phase 5: the B2B partner portal API (/api/partner/). Partners are outside users: they only ever
see their own referrals, in plain words, with no staff names, notes or other students."""
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models import Sum
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .models import IncentiveEntry, Lead, LeadAuditLog, LeadDocument, LeadStage, Settlement
from .portal import partner_label, validate_certificate
from .utils_phone import InvalidPhone, normalize_phone


class IsPartner(BasePermission):
    message = 'This area is for referral partners.'

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated and user.is_active):
            return False
        profile = getattr(user, 'profile', None)
        return bool(profile and profile.role.key == 'b2b_partner')


def partner_leads(user):
    """The ONLY place that decides what a partner may see: their own referrals that Finance has not
    yet paid out. Once the incentive is settled the lead leaves the portal."""
    return Lead.objects.filter(b2b_partner=user, incentive_settled_at__isnull=True).select_related('stage')


def m(value):
    return f'{Decimal(value or 0):.2f}'


def lead_row(lead):
    cert_categories = set(lead.documents.filter(category__in=['cert_10th', 'cert_12th']).values_list('category', flat=True))
    return {
        'id': lead.id, 'name': lead.name, 'phone': lead.phone, 'tier': lead.b2b_tier,
        'status': partner_label(lead.stage), 'submitted_at': lead.created_at,
        'certificates': {'tenth': 'cert_10th' in cert_categories, 'twelfth': 'cert_12th' in cert_categories},
    }


def _save_certificate(lead, user, upload, category):
    LeadDocument.objects.create(lead=lead, user=user, file=upload, file_name=(upload.name or 'certificate')[:255],
                                file_size=upload.size, category=category)


def _read_certificates(request):
    files = {}
    for field, category in (('certificate_10th', 'cert_10th'), ('certificate_12th', 'cert_12th')):
        upload = request.FILES.get(field)
        if upload is not None:
            validate_certificate(upload, field)
            files[category] = upload
    return files


def _tier_for(has_10th, has_12th):
    """Tier 2 only with BOTH certificates; anything less is Tier 1."""
    return 2 if has_10th and has_12th else 1


class PartnerBase(APIView):
    permission_classes = [IsPartner]
    allow_external = True
    parser_classes = [MultiPartParser, FormParser, JSONParser]


class PartnerLeads(PartnerBase):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'partner_submit'

    def get_throttles(self):
        return super().get_throttles() if self.request.method == 'POST' else []

    def get(self, request):
        return Response([lead_row(l) for l in partner_leads(request.user).order_by('-created_at', '-id')[:500]])

    def post(self, request):
        data = request.data
        name = ' '.join(str(data.get('name') or '').split())
        if len(name) < 2 or len(name) > 100:
            raise ValidationError({'name': 'Enter the student\'s name.'})
        try:
            phone = normalize_phone(data.get('phone'), strict=True)
        except InvalidPhone:
            phone = None
        if not phone or not (10 <= len(phone) <= 15):
            raise ValidationError({'phone': 'Enter a valid phone number.'})
        files = _read_certificates(request)
        if Lead.objects.filter(phone=phone).exists():
            # Same answer whoever owns the lead: we never say who it belongs to
            raise ValidationError({'phone': 'This student is already registered with us.'})
        tier = _tier_for('cert_10th' in files, 'cert_12th' in files)
        stage = LeadStage.objects.filter(pipeline__in=['sales', 'none'], kind='open').order_by('order').first() \
            or LeadStage.objects.order_by('order').first()
        try:
            with transaction.atomic():
                lead = Lead.objects.create(
                    name=name, phone=phone, stage=stage, assigned_to=None, source='b2b_partner', lead_source='B2B partner',
                    source_user=request.user, b2b_partner=request.user, b2b_tier=tier, created_by=request.user)
                for category, upload in files.items():
                    _save_certificate(lead, request.user, upload, category)
                LeadAuditLog.objects.create(lead=lead, user=request.user, action='Partner Submission',
                                            new_value=f'Tier {tier} referral from {request.user.username}')
        except IntegrityError:
            raise ValidationError({'phone': 'This student is already registered with us.'})
        body = lead_row(lead)
        if len(files) == 1:
            body['message'] = 'Saved as Tier 1. Add BOTH the 10th and 12th certificates to make it Tier 2.'
        return Response(body, status=201)


class PartnerLeadDetail(PartnerBase):
    def get(self, request, pk):
        return Response(lead_row(get_object_or_404(partner_leads(request.user), pk=pk)))


class PartnerCertificates(PartnerBase):
    """Add certificates later: with both on file the lead becomes Tier 2."""

    def post(self, request, pk):
        lead = get_object_or_404(partner_leads(request.user), pk=pk)
        files = _read_certificates(request)
        if not files:
            raise ValidationError('Choose a certificate to upload.')
        with transaction.atomic():
            for category, upload in files.items():
                lead.documents.filter(category=category, user=request.user).delete()   # a new file replaces the old one
                _save_certificate(lead, request.user, upload, category)
            have = set(lead.documents.filter(category__in=['cert_10th', 'cert_12th']).values_list('category', flat=True))
            tier = _tier_for('cert_10th' in have, 'cert_12th' in have)
            if lead.b2b_tier != tier and lead.b2b_tier != 2:      # never move a paid-up Tier 2 back down
                lead.b2b_tier = tier
                lead.save(update_fields=['b2b_tier'])
        lead.refresh_from_db()
        return Response(lead_row(lead))


class PartnerEarnings(PartnerBase):
    def get(self, request):
        mine = IncentiveEntry.objects.filter(beneficiary=request.user, role='b2b_partner').exclude(status='reversed')
        payable = mine.filter(status='payable').aggregate(t=Sum('amount'))['t']
        paid = mine.filter(status='settled').aggregate(t=Sum('amount'))['t']
        receipts = Settlement.objects.filter(beneficiary=request.user).order_by('-paid_on', '-id')[:50]
        return Response({
            'payable': m(payable), 'paid': m(paid),
            'entries': [{'id': e.id, 'student': e.lead.name, 'amount': m(e.amount), 'status': e.get_status_display()}
                        for e in mine.select_related('lead').order_by('-id')[:200]],
            'payments': [{'id': s.id, 'paid_on': s.paid_on, 'total': m(s.total), 'reference': s.reference} for s in receipts],
        })
