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


# ── Student tracker ──────────────────────────────────────────────────────────
STUDENT_STEPS = ['Counseling', 'Course & College', 'Documents', 'Application', 'Offer Letter',
                 'Fee / Seat Confirmed', 'Classes Started']
AUTO_STEP = {'sales': 1, 'paperwork': 3, 'won': 6, 'closed': 7}


def student_tracker(stage):
    """The read-only journey a student sees. Nothing internal: only step names and a state per step."""
    key = stage_key(stage)
    if key == 'ended':
        return {'on_hold': True, 'completed': False, 'current': None, 'label': student_label(stage),
                'message': 'Please contact your counselor for the next steps.',
                'steps': [{'name': n, 'state': 'upcoming'} for n in STUDENT_STEPS]}
    step = (stage.student_step if stage is not None and stage.student_step else AUTO_STEP[key])
    step = max(1, min(int(step), len(STUDENT_STEPS)))
    kind = stage.kind if stage is not None else 'open'
    completed = kind == 'closed' or step >= len(STUDENT_STEPS)
    if kind == 'won':
        done_up_to, current = 6, 7                    # the seat is confirmed; classes are next
    elif completed:
        done_up_to, current = len(STUDENT_STEPS), None
    else:
        done_up_to, current = step - 1, step
    steps = []
    for number, name in enumerate(STUDENT_STEPS, start=1):
        state = 'done' if number <= done_up_to else ('current' if number == current else 'upcoming')
        steps.append({'name': name, 'state': state})
    return {'on_hold': False, 'completed': completed, 'current': current, 'label': student_label(stage),
            'message': 'Your admission journey is complete. Welcome to your classes!' if completed else '', 'steps': steps}
