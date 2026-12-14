"""Seed a LOCAL development database: an admin login and a default set of lead stages.

Safe to run on every start: it only adds the admin when there are no users at all, and the
stages when there are no stages at all. Do not run against production.
"""
import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'core.settings')
django.setup()

from leads.models import LeadStage, UserProfile
from django.contrib.auth.models import User

def seed():
    if not User.objects.exists():
        admin = User.objects.create_superuser('admin', 'admin@example.com', 'admin123')
        UserProfile.objects.update_or_create(user=admin, defaults={'role': 'admin'})
        print("Superuser created: admin / admin123")

    if LeadStage.objects.exists():
        return

    # Initial Lead Stages: (name, color, order, is_final, probability)
    # Stage names matter: "lost", "intake" and "domestic" trigger the exit-stage rules.
    stages = [
        ('New Lead', '#3b82f6', 1, False, 10),
        ('Contacted', '#8b5cf6', 2, False, 20),
        ('Qualified', '#10b981', 3, False, 40),
        ('Follow-up', '#f59e0b', 4, False, 50),
        ('Proposal Sent', '#6366f1', 5, False, 60),
        ('Negotiation', '#f43f5e', 6, False, 80),
        ('Closed Won', '#22c55e', 7, True, 100),
        ('Closed Lost', '#ef4444', 8, True, 0),
        ('Next Intake', '#eab308', 9, True, 0),
        ('Domestic', '#0ea5e9', 10, True, 0),
    ]
    for name, color, order, is_final, probability in stages:
        LeadStage.objects.create(name=name, color=color, order=order, is_final=is_final, probability=probability)
    print(f"Created {len(stages)} default lead stages")

if __name__ == '__main__':
    seed()
