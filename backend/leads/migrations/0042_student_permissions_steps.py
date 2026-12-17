"""Phase 6 data: student permissions for Admin and Paperwork, and tracker steps for the standard BRD stages."""
from django.db import migrations

NEW = ['students.manage', 'students.confirm_class_start']
GRANTS = {'admin': NEW, 'paperwork': NEW}
BRD_STEPS = {
    'New Lead': 1, 'Contact Initiated': 1, 'Counseling Done': 1, 'Course & College Selected': 2,
    'Handoff to Paperwork': 3, 'Document Collection': 3, '10th & 12th Verification': 3,
    'Application Submitted': 4, 'Offer Letter Received': 5, 'Fee Paid & Seat Converted': 6, 'Class Started (Closed)': 7,
}


def forwards(apps, schema_editor):
    Role = apps.get_model('leads', 'Role')
    for key, codes in GRANTS.items():
        role = Role.objects.filter(key=key).first()
        if role:
            role.permissions = list(role.permissions or []) + [c for c in codes if c not in (role.permissions or [])]
            role.save(update_fields=['permissions'])
    Stage = apps.get_model('leads', 'LeadStage')
    for name, step in BRD_STEPS.items():
        Stage.objects.filter(name=name, student_step__isnull=True).update(student_step=step)


def backwards(apps, schema_editor):
    Role = apps.get_model('leads', 'Role')
    for role in Role.objects.all():
        kept = [c for c in (role.permissions or []) if c not in NEW]
        if kept != list(role.permissions or []):
            role.permissions = kept
            role.save(update_fields=['permissions'])


class Migration(migrations.Migration):
    dependencies = [('leads', '0041_student_accounts_tracker')]
    operations = [migrations.RunPython(forwards, backwards)]
