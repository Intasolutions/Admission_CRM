"""Seed a LOCAL development database: an admin login and a default set of lead stages.

Safe to run on every start: it only adds the admin when there are no users at all, and the
stages when there are no stages at all. Do not run against production.
"""
import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'core.settings')
django.setup()

from leads.models import LeadStage, Role, UserProfile
from django.contrib.auth.models import User

def seed():
    if not User.objects.exists():
        # SEED_ADMIN_PASSWORD lets a public test deployment avoid the well-known local password
        password = os.environ.get('SEED_ADMIN_PASSWORD') or 'admin123'
        admin = User.objects.create_superuser('admin', 'admin@example.com', password)
        UserProfile.objects.update_or_create(user=admin, defaults={'role': Role.objects.get(key='admin')})
        print("Superuser created: admin / admin123" if password == 'admin123' else "Superuser created: admin")

    if LeadStage.objects.exists():
        return

    # Initial Lead Stages (BRD 4.3): (name, color, order, is_final, probability, kind, pipeline)
    # The business rules follow each stage's `kind` and `pipeline`, never its name (rename freely).
    # "Handoff to Paperwork" is the first Paperwork-pipeline stage: the moment a lead enters it,
    # Sales loses access and Paperwork gains it.
    stages = [
        ('New Lead', '#3b82f6', 1, False, 10, 'open', 'sales'),
        ('Contact Initiated', '#8b5cf6', 2, False, 20, 'open', 'sales'),
        ('Counseling Done', '#10b981', 3, False, 35, 'open', 'sales'),
        ('Course & College Selected', '#f59e0b', 4, False, 50, 'open', 'sales'),
        ('Handoff to Paperwork', '#6366f1', 5, False, 60, 'handoff', 'paperwork'),
        ('Document Collection', '#0ea5e9', 6, False, 65, 'open', 'paperwork'),
        ('10th & 12th Verification', '#06b6d4', 7, False, 70, 'open', 'paperwork'),
        ('Application Submitted', '#14b8a6', 8, False, 80, 'open', 'paperwork'),
        ('Offer Letter Received', '#84cc16', 9, False, 90, 'open', 'paperwork'),
        ('Fee Paid & Seat Converted', '#22c55e', 10, False, 100, 'won', 'paperwork'),
        ('Class Started (Closed)', '#16a34a', 11, True, 100, 'closed', 'paperwork'),
        ('Lost', '#ef4444', 12, True, 0, 'lost', 'none'),
        ('Next Intake', '#eab308', 13, True, 0, 'next_intake', 'none'),
        ('Domestic', '#0ea5e9', 14, True, 0, 'domestic', 'none'),
    ]
    # The student's 7-step tracker (Counseling, Course & College, Documents, Application, Offer Letter, Fee / Seat, Classes)
    steps = {'New Lead': 1, 'Contact Initiated': 1, 'Counseling Done': 1, 'Course & College Selected': 2,
             'Handoff to Paperwork': 3, 'Document Collection': 3, '10th & 12th Verification': 3,
             'Application Submitted': 4, 'Offer Letter Received': 5, 'Fee Paid & Seat Converted': 6,
             'Class Started (Closed)': 7}
    for name, color, order, is_final, probability, kind, pipeline in stages:
        LeadStage.objects.create(name=name, color=color, order=order, is_final=is_final,
                                 probability=probability, kind=kind, pipeline=pipeline, student_step=steps.get(name))
    # The Stage library starts with these stages (each linked to its library entry)
    from leads import stage_library
    from leads.models import LibraryStage
    stage_library.link_existing_stages(LeadStage, LibraryStage)
    # Pipelines only separate the teams when the Sales role is limited to the Sales stages
    # (Paperwork's role is already limited to Paperwork by migration 0033).
    Role.objects.filter(key='sales').update(pipeline_access='sales')
    print(f"Created {len(stages)} default lead stages")

if __name__ == '__main__':
    seed()
