"""Phase 2 tests (docs/roadmap.md, TC2.x): lead sources, bulk file import, Marketer entry,
shared Sales queue."""
import io

from django.core.files.uploadedfile import SimpleUploadedFile
from openpyxl import Workbook

from .models import Campaign, CustomField, ImportBatch, Lead, LeadCustomFieldValue, Role
from .tests import make_user
from .tests_pipelines_vault import PipelineBase

HEADER = ['Student name', 'Phone number', 'Preferred course', 'Email']


def csv_file(rows, header=HEADER, name='leads.csv'):
    lines = [','.join(header)] + [','.join(str(c) for c in r) for r in rows]
    return SimpleUploadedFile(name, '\n'.join(lines).encode(), content_type='text/csv')


def xlsx_file(rows, header=HEADER, name='leads.xlsx'):
    wb = Workbook()
    ws = wb.active
    ws.append(header)
    for r in rows:
        ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return SimpleUploadedFile(name, buf.getvalue(), content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')


def sample_rows(n, start=0):
    return [[f'Student {i}', f'98{start + i:08d}', 'B.Sc Nursing', f's{i}@example.com'] for i in range(n)]


class SourceTests(PipelineBase):
    def create(self, user, phone):
        return self.as_user(user).post('/api/leads/', {'name': 'N', 'phone': phone, 'stage': self.st['New Lead'].id}, format='json')

    def test_marketer_entry_is_tagged_with_the_marketer(self):
        r = self.create(self.marketer, '9700000001')
        self.assertEqual(r.status_code, 201, r.content)
        lead = Lead.objects.get(pk=r.json()['id'])
        self.assertEqual((lead.source, lead.source_user, lead.created_by), ('marketer', self.marketer, self.marketer))
        self.assertIsNone(lead.assigned_to)  # no leads.assign: goes to the queue

    def test_admin_entry_is_admin_single_with_no_source_owner(self):
        lead = Lead.objects.get(pk=self.create(self.admin, '9700000002').json()['id'])
        self.assertEqual((lead.source, lead.source_user), ('admin_single', None))

    def test_clients_cannot_choose_the_source(self):
        r = self.as_user(self.admin).post('/api/leads/', {'name': 'N', 'phone': '9700000003', 'stage': self.st['New Lead'].id,
                                                          'source': 'website', 'source_user': self.sales1.id}, format='json')
        lead = Lead.objects.get(pk=r.json()['id'])
        self.assertEqual((lead.source, lead.source_user), ('admin_single', None))

    def test_the_lead_list_and_the_export_can_be_filtered_by_source(self):
        by_admin = Lead.objects.get(pk=self.create(self.admin, '9700000011').json()['id'])
        by_marketer = Lead.objects.get(pk=self.create(self.marketer, '9700000012').json()['id'])
        admin = self.as_user(self.admin)

        def ids(query=''):
            return {row['id'] for row in admin.get(f'/api/leads/?no_pagination=true{query}').json()}
        self.assertEqual(ids(), {by_admin.id, by_marketer.id})
        self.assertEqual(ids('&source=marketer'), {by_marketer.id})
        self.assertEqual(ids('&source=admin_single'), {by_admin.id})
        self.assertEqual(ids('&source=website'), set())
        self.assertEqual(ids('&source=not_a_source'), set())          # an unknown value matches nothing, it is not an error
        # the list says where each lead came from, in words
        row = admin.get('/api/leads/?no_pagination=true&source=marketer').json()[0]
        self.assertEqual((row['source'], row['source_label']), ('marketer', 'Marketer'))
        # the filter never widens what a person may see: the marketer still sees only their own lead
        mine = self.as_user(self.marketer).get('/api/leads/?no_pagination=true&source=admin_single').json()
        self.assertEqual(mine, [])
        # the CSV export follows the same filter (a header line and one row)
        lines = self.as_user(self.admin).get('/api/leads/export_csv/?source=marketer').content.decode().strip().splitlines()   # signed in as Admin again
        self.assertEqual(len(lines), 2, lines)
        self.assertTrue(lines[1].startswith('N,'))

    def test_marketer_sees_what_they_added_and_nothing_else(self):
        mine = Lead.objects.get(pk=self.create(self.marketer, '9700000004').json()['id'])
        other = self.make_lead('Other', '9700000005', assigned_to=self.sales1)
        ids = {l['id'] for l in self.as_user(self.marketer).get('/api/leads/?no_pagination=true').json()}
        self.assertEqual(ids, {mine.id})
        self.assertEqual(self.as_user(self.marketer).get(f'/api/leads/{other.id}/').status_code, 404)

    def test_same_phone_from_two_sources_is_one_lead(self):
        self.assertEqual(self.create(self.marketer, '9700000006').status_code, 201)
        self.assertEqual(self.create(self.admin, '9700000006').status_code, 400)
        self.assertEqual(Lead.objects.filter(phone__endswith='9700000006').count(), 1)


class ImportFileTests(PipelineBase):
    def post(self, user, file, **fields):
        return self.as_user(user).post('/api/leads/import_file/', {'file': file, **fields}, format='multipart')

    def test_csv_and_xlsx_give_identical_previews(self):
        rows = sample_rows(5)
        a = self.post(self.admin, csv_file(rows), mode='preview').json()
        b = self.post(self.admin, xlsx_file(rows), mode='preview').json()
        self.assertEqual(a['counts'], b['counts'])
        self.assertEqual(a['counts']['will_import'], 5)
        self.assertEqual(a['mapping'], b['mapping'])
        self.assertEqual(a['mapping']['preferred_course'], 'Preferred course')

    def test_preview_saves_nothing(self):
        before = Lead.objects.count()
        self.post(self.admin, csv_file(sample_rows(4)), mode='preview')
        self.assertEqual(Lead.objects.count(), before)
        self.assertEqual(ImportBatch.objects.count(), 0)

    def test_duplicates_and_invalid_rows_are_flagged_before_import(self):
        self.make_lead('Existing', '9800000001')
        rows = sample_rows(3) + [['Dup in file', '9800000002', 'MBA', ''], ['', '9899999999', 'MBA', ''],
                                 ['No course', '9877777777', '', ''], ['Bad phone', '123', 'MBA', '']]
        body = self.post(self.admin, csv_file(rows), mode='preview').json()
        self.assertEqual(body['counts'], {'will_import': 2, 'invalid': 3, 'duplicate_in_crm': 1, 'duplicate_in_file': 1})
        reasons = ' '.join(' '.join(p['problems']) for p in body['problems'])
        self.assertIn('Student name is missing', reasons)
        self.assertIn('Preferred course is missing', reasons)

    def test_missing_required_columns_are_reported(self):
        body = self.post(self.admin, csv_file([['A', '9801234567']], header=['Student name', 'Phone number']), mode='preview').json()
        self.assertEqual(body['missing_columns'], ['Preferred course'])
        # a mapping fixes it
        header = ['Who', 'Mobile', 'Interest']
        body = self.post(self.admin, csv_file([['A', '9801234567', 'MBA']], header=header), mode='preview',
                         mapping='{"name": "Who", "phone": "Mobile", "preferred_course": "Interest"}').json()
        self.assertEqual(body['missing_columns'], [])
        self.assertEqual(body['counts']['will_import'], 1)

    def test_bad_files_are_clean_400s(self):
        c = lambda f: self.post(self.admin, f, mode='preview')
        self.assertEqual(c(SimpleUploadedFile('x.exe', b'MZ')).status_code, 400)
        self.assertEqual(c(SimpleUploadedFile('x.csv', b'')).status_code, 400)
        self.assertEqual(c(SimpleUploadedFile('x.xlsx', b'not a zip')).status_code, 400)
        self.assertEqual(self.as_user(self.admin).post('/api/leads/import_file/', {}, format='multipart').status_code, 400)

    def test_commit_creates_leads_with_admin_bulk_source_and_a_batch(self):
        r = self.post(self.admin, csv_file(sample_rows(3, start=100)), mode='commit')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['created'], 3)
        batch = ImportBatch.objects.get()
        self.assertEqual((batch.created_count, batch.user, batch.file_name), (3, self.admin, 'leads.csv'))
        for lead in Lead.objects.filter(import_batch=batch):
            self.assertEqual((lead.source, lead.source_user), ('admin_bulk', None))  # unallocated: company pool
            self.assertEqual(lead.preferred_course_text, 'B.Sc Nursing')
            self.assertEqual(lead.created_by, self.admin)

    def test_commit_skips_duplicates(self):
        self.make_lead('Existing', '9800000200')
        rows = sample_rows(2, start=300) + [['Dup', '9800000200', 'MBA', '']]
        r = self.post(self.admin, csv_file(rows), mode='commit').json()
        self.assertEqual((r['created'], r['skipped']), (2, 1))
        self.assertEqual(Lead.objects.filter(phone__endswith='9800000200').count(), 1)

    def test_round_robin_split(self):
        users = [self.sales1, self.sales2, self.lst]
        r = self.post(self.admin, csv_file(sample_rows(10, start=400)), mode='commit',
                      assign='{"mode": "round_robin", "user_ids": [%s]}' % ','.join(str(u.id) for u in users))
        self.assertEqual(r.json()['created'], 10, r.content)
        counts = sorted(Lead.objects.filter(assigned_to=u).count() for u in users)
        self.assertEqual(counts, [3, 3, 4])

    def test_assign_to_one_user_and_bad_assignees(self):
        r = self.post(self.admin, csv_file(sample_rows(2, start=500)), mode='commit',
                      assign='{"mode": "user", "user_ids": [%d]}' % self.sales1.id)
        self.assertEqual(Lead.objects.filter(assigned_to=self.sales1).count(), 2, r.content)
        inactive = make_user('gone', 'sales', is_active=False)
        partner = make_user('partner', 'b2b_partner')
        for bad in (inactive, partner):
            r = self.post(self.admin, csv_file(sample_rows(1, start=600)), mode='commit',
                          assign='{"mode": "user", "user_ids": [%d]}' % bad.id)
            self.assertEqual(r.status_code, 400, bad.username)

    def test_campaign_is_put_on_every_new_lead(self):
        camp = Campaign.objects.create(name='Spring fair')
        r = self.post(self.admin, csv_file(sample_rows(3, start=700)), mode='commit', campaign=str(camp.id))
        self.assertEqual(r.json()['created'], 3, r.content)
        self.assertEqual(Lead.objects.filter(campaign=camp).count(), 3)

    def test_unknown_campaign_or_strategy_is_a_clean_400(self):
        for extra in ({'campaign': '99999'}, {'campaign': 'abc'}, {'strategy': 'delete-everything'}):
            r = self.post(self.admin, csv_file(sample_rows(1, start=710)), mode='preview', **extra)
            self.assertEqual(r.status_code, 400, extra)

    def test_custom_field_columns_are_offered_guessed_and_saved(self):
        field = CustomField.objects.create(label='Guardian name', name='guardian-name', field_type='text')
        header = HEADER + ['Guardian name']
        rows = [[*row, f'Parent {i}'] for i, row in enumerate(sample_rows(2, start=720))]
        body = self.post(self.admin, csv_file(rows, header=header), mode='preview').json()
        self.assertIn(f'custom_{field.id}', [t['key'] for t in body['targets']])
        self.assertEqual(body['mapping'][f'custom_{field.id}'], 'Guardian name')
        r = self.post(self.admin, csv_file(rows, header=header), mode='commit')
        self.assertEqual(r.json()['created'], 2, r.content)
        saved = LeadCustomFieldValue.objects.filter(field=field).values_list('value', flat=True)
        self.assertEqual(sorted(saved), ['Parent 0', 'Parent 1'])

    def test_a_made_up_mapping_key_is_ignored(self):
        mapping = ('{"name": "Student name", "phone": "Phone number", "preferred_course": "Preferred course", '
                   '"assigned_to": "Email", "status": "Email"}')
        body = self.post(self.admin, csv_file(sample_rows(1, start=730)), mode='preview', mapping=mapping).json()
        self.assertNotIn('assigned_to', body['mapping'])
        self.assertNotIn('status', body['mapping'])
        self.assertEqual(body['counts']['will_import'], 1)

    def test_update_existing_leads_instead_of_skipping(self):
        existing = self.make_lead('Old Name', '9800000740', assigned_to=self.sales2)
        rows = [['New Name', '9800000740', 'MBA', 'new@example.com']] + sample_rows(1, start=741)
        plain = self.post(self.admin, csv_file(rows), mode='preview').json()
        self.assertNotIn('will_update', plain['counts'])  # the default answer is unchanged
        asked = self.post(self.admin, csv_file(rows), mode='preview', strategy='overwrite').json()
        self.assertEqual((asked['counts']['will_import'], asked['counts']['will_update']), (1, 1))
        self.assertTrue(asked['can_update_existing'])
        r = self.post(self.admin, csv_file(rows), mode='commit', strategy='overwrite',
                      assign='{"mode": "user", "user_ids": [%d]}' % self.sales1.id)
        body = r.json()
        self.assertEqual((body['created'], body['updated'], body['skipped']), (1, 1, 0), r.content)
        existing.refresh_from_db()
        self.assertEqual((existing.name, existing.email), ('New Name', 'new@example.com'))
        self.assertEqual(existing.assigned_to, self.sales2)  # an upload never moves a lead that already has an owner
        self.assertEqual(Lead.objects.get(phone__endswith='9800000741').assigned_to, self.sales1)
        self.assertEqual(Lead.objects.filter(phone__endswith='9800000740').count(), 1)

    def test_only_an_admin_may_update_existing_leads(self):
        manager = self.manager
        rows = csv_file(sample_rows(1, start=750))
        self.assertEqual(self.post(manager, rows, mode='preview').status_code, 200)  # a Manager can still upload
        self.assertFalse(self.post(manager, csv_file(sample_rows(1, start=750)), mode='preview').json()['can_update_existing'])
        r = self.post(manager, csv_file(sample_rows(1, start=750)), mode='commit', strategy='overwrite')
        self.assertEqual(r.status_code, 403, r.content)
        self.assertEqual(Lead.objects.filter(phone__endswith='9800000750').count(), 0)

    def test_only_import_permission_holders_can_upload(self):
        for user in (self.sales1, self.marketer):
            self.assertEqual(self.post(user, csv_file(sample_rows(1)), mode='preview').status_code, 403)
        self.assertEqual(self.as_user(self.sales1).get('/api/leads/import_template/').status_code, 403)

    def test_template_and_many_rows(self):
        r = self.as_user(self.admin).get('/api/leads/import_template/')
        self.assertEqual(r.status_code, 200)
        self.assertIn('Student name', r.content.decode())
        r = self.post(self.admin, csv_file(sample_rows(1500, start=10000)), mode='commit')
        self.assertEqual(r.json()['created'], 1500)

    def test_spreadsheet_formulas_are_exported_safely(self):
        self.post(self.admin, csv_file([["=HYPERLINK(\"http://x\")", '9801110000', 'MBA', '']]), mode='commit')
        out = self.as_user(self.admin).get('/api/leads/export_csv/').content.decode()
        self.assertIn("'=HYPERLINK", out)


class SalesQueueTests(PipelineBase):
    def test_unowned_sales_stage_leads_are_a_shared_queue(self):
        queued = self.make_lead('Queued', '9900000001', stage='S1')  # no owner
        taken = self.make_lead('Taken', '9900000002', stage='S1', assigned_to=self.sales2)
        later = self.make_lead('Paperwork', '9900000003', stage='DocCollection')
        for user in (self.sales1, self.sales2):
            ids = self.list_ids(user)
            self.assertIn(queued.id, ids)
            self.assertNotIn(later.id, ids)
        self.assertNotIn(taken.id, self.list_ids(self.sales1))
        self.assertNotIn(queued.id, self.list_ids(self.pw))

    def test_claiming_takes_it_off_the_queue(self):
        queued = self.make_lead('Queued', '9900000004', stage='S1')
        r = self.as_user(self.sales1).post(f'/api/leads/{queued.id}/claim/')
        self.assertEqual(r.status_code, 200, r.content)
        queued.refresh_from_db()
        self.assertEqual(queued.assigned_to, self.sales1)
        self.assertNotIn(queued.id, self.list_ids(self.sales2))
        self.assertEqual(self.as_user(self.sales2).post(f'/api/leads/{queued.id}/claim/').status_code, 404)

    def test_queue_lead_can_be_worked_with_proof(self):
        queued = self.make_lead('Queued', '9900000005', stage='S1')
        self.assertEqual(self.move(self.sales1, queued, 'S2').status_code, 200)

    def test_marketer_lead_lands_in_the_queue(self):
        r = self.as_user(self.marketer).post('/api/leads/', {'name': 'M', 'phone': '9900000006', 'stage': self.st['S1'].id}, format='json')
        self.assertIn(r.json()['id'], self.list_ids(self.sales1))
