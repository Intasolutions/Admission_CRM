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
        admin = User.objects.create_superuser('admin', 'admin@example.com', 'admin123')
        UserProfile.objects.update_or_create(user=admin, defaults={'role': Role.objects.get(key='admin')})
        print("Superuser created: admin / admin123")

    if LeadStage.objects.exists():
        return

    # Initial Lead Stages: (name, color, order, is_final, probability, kind)
    # The business rules follow each stage's `kind`, never its name (rename freely).
    stages = [
        ('New Lead', '#3b82f6', 1, False, 10, 'open'),
        ('Contacted', '#8b5cf6', 2, False, 20, 'open'),
        ('Qualified', '#10b981', 3, False, 40, 'open'),
        ('Follow-up', '#f59e0b', 4, False, 50, 'open'),
        ('Proposal Sent', '#6366f1', 5, False, 60, 'open'),
        ('Negotiation', '#f43f5e', 6, False, 80, 'open'),
        ('Closed Won', '#22c55e', 7, True, 100, 'won'),
        ('Closed Lost', '#ef4444', 8, True, 0, 'lost'),
        ('Next Intake', '#eab308', 9, True, 0, 'next_intake'),
        ('Domestic', '#0ea5e9', 10, True, 0, 'domestic'),
    ]
    for name, color, order, is_final, probability, kind in stages:
        LeadStage.objects.create(name=name, color=color, order=order, is_final=is_final,
                                 probability=probability, kind=kind)
    print(f"Created {len(stages)} default lead stages")

if __name__ == '__main__':
    seed()
