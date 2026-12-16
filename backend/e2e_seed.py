"""Fill a THROW-AWAY database for the browser (end-to-end) tests.

Used only by frontend/e2e. It creates one login per role, the BRD lead stages, a course and a split
rule. Password for every user: E2e-pass-123. Never run against a real database.
"""
import os
from decimal import Decimal

import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'core.settings')
django.setup()

from django.contrib.auth.models import User  # noqa: E402

from leads.models import Course, Role, SplitRule, UserProfile  # noqa: E402
from seed_data import seed  # noqa: E402

PASSWORD = 'E2e-pass-123'
USERS = [
    ('e2e_admin', 'admin'), ('e2e_manager', 'manager'), ('e2e_sales1', 'sales'), ('e2e_sales2', 'sales'),
    ('e2e_pw', 'paperwork'), ('e2e_fin', 'finance'), ('e2e_mkt', 'marketer'),
]
EXTRA = [('e2e_partner', 'b2b_partner'), ('e2e_partner2', 'b2b_partner'), ('e2e_student', 'student')]


def make(username, role_key):
    user, created = User.objects.get_or_create(username=username, defaults={'email': f'{username}@example.com'})
    user.set_password(PASSWORD)
    user.save()
    UserProfile.objects.update_or_create(user=user, defaults={'role': Role.objects.get(key=role_key)})
    return user


def run():
    seed()
    for username, role_key in USERS + EXTRA:
        make(username, role_key)
    Course.objects.get_or_create(name='E2E B.Sc Nursing', defaults={'commissionable_amount': Decimal('100000.00')})
    if not SplitRule.objects.exists():
        SplitRule.objects.create(marketer_pct=20, sales_pct=30, paperwork_pct=20, admin_pct=30,
                                 b2b_tier1_pct=10, b2b_tier2_pct=20)
    print('E2E data ready')


if __name__ == '__main__':
    run()
