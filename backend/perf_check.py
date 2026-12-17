"""Scale check (TC7.2): load many leads into a THROW-AWAY database and time the busiest endpoints.

    DJANGO_DB_PATH=/tmp/perf.sqlite3 DJANGO_DEBUG=True .venv/Scripts/python.exe perf_check.py --leads 50000

It refuses to run unless DJANGO_DB_PATH points at a file that does not exist yet, so it can never touch the
real database. For every endpoint it prints the number of database queries and the time for one request, for
an Admin and for a Sales rep (whose visibility rule is the most expensive one).
"""
import argparse
import os
import random
import sys
import time

import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'core.settings')
path = os.environ.get('DJANGO_DB_PATH')
if not path or os.path.exists(path):
    sys.exit('Set DJANGO_DB_PATH to a NEW file (this script fills the database with fake leads).')
django.setup()

from django.conf import settings  # noqa: E402

# the in-process test client calls itself "testserver"
settings.ALLOWED_HOSTS = [*settings.ALLOWED_HOSTS, 'testserver']

from django.core.management import call_command  # noqa: E402
from django.db import connection  # noqa: E402
from django.test.utils import CaptureQueriesContext  # noqa: E402
from django.utils import timezone  # noqa: E402
from rest_framework.test import APIClient  # noqa: E402

from e2e_seed import make  # noqa: E402
from leads.models import Lead, LeadAuditLog, LeadStage, Reminder  # noqa: E402
from seed_data import seed  # noqa: E402

ENDPOINTS = [
    ('lead list (page 1)', '/api/leads/', ('admin', 'sales')),
    ('lead list, searched', '/api/leads/?search=Perf%20Lead%20123', ('admin', 'sales')),
    ('lead list, filtered by stage', '/api/leads/?stage={stage}', ('admin', 'sales')),
    ('pipeline stats', '/api/leads/pipeline_stats/', ('admin', 'sales')),
    ('dashboard overview', '/api/dashboard/overview/', ('admin', 'sales')),
    ('funnel (sales)', '/api/reports/funnel/?pipeline=sales', ('admin', 'sales')),
    ('sources report', '/api/reports/sources/', ('admin', 'sales')),
    ('evidence report', '/api/reports/evidence/', ('admin',)),
    ('lost reasons report', '/api/reports/lost-reasons/', ('admin',)),
    ('lead export (csv)', '/api/leads/export_csv/', ('admin',)),
]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--leads', type=int, default=50000)
    n = parser.parse_args().leads
    print(f'Creating the database and {n} leads ...')
    call_command('migrate', verbosity=0)
    seed()
    admin, sales = make('perf_admin', 'admin'), make('perf_sales', 'sales')
    others = [make(f'perf_sales{i}', 'sales') for i in range(2, 12)]
    stages = list(LeadStage.objects.order_by('order'))
    rnd = random.Random(7)
    started = time.time()
    batch = []
    for i in range(n):
        batch.append(Lead(name=f'Perf Lead {i}', phone=f'8{i:09d}', email=f'p{i}@example.com', stage=rnd.choice(stages),
                          assigned_to=rnd.choice([sales] + others + [None]), source=rnd.choice(['website', 'marketer', 'admin_bulk']),
                          lead_source=rnd.choice(['Facebook', 'Google', 'Walk-in'])))
        if len(batch) == 2000:
            Lead.objects.bulk_create(batch)
            batch = []
    Lead.objects.bulk_create(batch)
    ids = list(Lead.objects.values_list('id', flat=True)[: n // 5])
    LeadAuditLog.objects.bulk_create([LeadAuditLog(lead_id=i, user=admin, action='Stage Changed', old_value='a', new_value='b') for i in ids], batch_size=2000)
    Reminder.objects.bulk_create([Reminder(lead_id=i, user=sales, scheduled_at=timezone.now(), status='pending') for i in ids[:2000]], batch_size=2000)
    print(f'  loaded in {time.time() - started:.1f}s; leads in database: {Lead.objects.count()}')

    first_stage = stages[1].id
    print(f'{"endpoint":34} {"who":6} {"queries":>7} {"seconds":>8}  status')
    for label, url, who in ENDPOINTS:
        for name in who:
            client = APIClient()
            client.force_authenticate(admin if name == 'admin' else sales)
            client.get(url.format(stage=first_stage))                      # warm up
            with CaptureQueriesContext(connection) as ctx:
                t = time.time()
                r = client.get(url.format(stage=first_stage))
                took = time.time() - t
            size = len(r.content) // 1024
            print(f'{label:34} {name:6} {len(ctx):>7} {took:>8.2f}  {r.status_code} ({size} KB)')


if __name__ == '__main__':
    main()
