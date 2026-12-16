"""Shared helpers for the outside-user portals (B2B partner, student): plain-language stage labels
and the certificate upload check. Nothing here knows about staff-only details."""
import os

from django.conf import settings
from rest_framework.exceptions import ValidationError

# What a visitor in a portal sees when Admin has not written a custom label for a stage
DEFAULT_LABELS = {
    'sales': 'In Sales Counseling',
    'paperwork': 'Under Paperwork',
    'won': 'Seat Converted',
    'closed': 'Seat Converted',
    'ended': 'Closed',
}


def stage_key(stage):
    if stage is None:
        return 'sales'
    if stage.kind in ('won', 'closed'):
        return stage.kind
    if stage.kind in ('lost', 'next_intake', 'domestic'):
        return 'ended'
    if stage.kind == 'handoff' or stage.pipeline == 'paperwork':
        return 'paperwork'
    return 'sales'


def partner_label(stage):
    if stage is not None and stage.partner_label.strip():
        return stage.partner_label.strip()
    return DEFAULT_LABELS[stage_key(stage)]


def student_label(stage):
    if stage is not None and stage.student_label.strip():
        return stage.student_label.strip()
    return DEFAULT_LABELS[stage_key(stage)]


MAGIC = {'.pdf': (b'%PDF-',), '.png': (b'\x89PNG\r\n\x1a\n',), '.jpg': (b'\xff\xd8\xff',), '.jpeg': (b'\xff\xd8\xff',)}


def validate_certificate(upload, field):
    """A certificate must be a real PDF, JPG or PNG within the size limit (the content is checked, not just the name)."""
    ext = os.path.splitext(upload.name or '')[1].lower()
    if ext not in MAGIC:
        raise ValidationError({field: 'Upload a PDF, JPG or PNG file.'})
    if upload.size <= 0:
        raise ValidationError({field: 'This file is empty.'})
    if upload.size > settings.DOCUMENT_MAX_UPLOAD_MB * 1024 * 1024:
        raise ValidationError({field: f'The file is larger than {settings.DOCUMENT_MAX_UPLOAD_MB} MB.'})
    head = upload.read(16)
    upload.seek(0)
    if not any(head.startswith(m) for m in MAGIC[ext]):
        raise ValidationError({field: 'This file is not a real PDF, JPG or PNG.'})
