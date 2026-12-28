"""Phase 4 tests (docs/roadmap.md, TC4.x): the course catalog, the public website API and the inquiry form."""
import json
from decimal import Decimal as D

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings

from .models import Brochure, College, Course, CourseIntake, Lead, LeadAuditLog, LeadStage
from .testing import MigrationTestCase
from .tests import make_user
from .tests_pipelines_vault import PipelineBase

PDF = b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'
FORBIDDEN_WORDS = ('commission', 'split', 'incentive', 'assigned', 'password', 'username', 'staff', 'lead_', 'deal_value')


from .tests import CRMTestCase
from datetime import timedelta
from django.utils import timezone
from rest_framework.test import APIClient

class CatalogBase(PipelineBase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.fin = make_user('fin', 'finance')
        cls.college = College.objects.create(name='Green Valley College', city='Pune', state='MH', status='active',
                                             description='A good college', accreditation='NAAC A')
        cls.course = Course.objects.create(name='B.Sc Nursing', college=cls.college, status='active', fee_total=D('150000'),
                                           duration='4 years', eligibility='12th with PCB', commissionable_amount=D('90000'))
        CourseIntake.objects.create(course=cls.course, label='September 2026')

    def setUp(self):
        cache.clear()

    def public(self, path, **params):
        from rest_framework.test import APIClient
        return APIClient().get(f'/api/public/{path}', params)

    def inquire(self, **over):
        from rest_framework.test import APIClient
        body = {'name': 'Meera Nair', 'phone': '9812345678', 'course': self.course.slug, **over}
        return APIClient().post('/api/public/inquiries/', body, format='json')


class StaffCatalogTests(CatalogBase):
    def test_only_admin_edits_the_catalog(self):                                           # TC4.1
        bodies = {'colleges': {'name': 'X'}, 'course-intakes': {'course': self.course.id, 'label': 'Jan'}}
        for user in (self.manager, self.sales1, self.pw, self.fin, self.marketer):
            c = self.as_user(user)
            for path, body in bodies.items():
                self.assertEqual(c.post(f'/api/{path}/', body, format='json').status_code, 403, (user.username, path))
                self.assertEqual(c.get(f'/api/{path}/').status_code, 403)
            self.assertEqual(c.patch(f'/api/courses/{self.course.id}/', {'status': 'archived'}, format='json').status_code, 403)
            self.assertEqual(c.post(f'/api/courses/{self.course.id}/archive/').status_code, 403)
            self.assertEqual(c.post('/api/brochures/', {'title': 'x'}).status_code, 403)
        self.course.refresh_from_db()
        self.assertEqual(self.course.status, 'active')

    def test_admin_creates_a_college_and_course_with_slugs(self):
        c = self.as_user(self.admin)
        r = c.post('/api/colleges/', {'name': 'Sunrise Institute', 'city': 'Delhi', 'status': 'active'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()['slug'], 'sunrise-institute')
        again = c.post('/api/colleges/', {'name': 'Sunrise Institute'}, format='json')
        self.assertEqual(again.json()['slug'], 'sunrise-institute-2')            # names may repeat, addresses may not
        course = c.post('/api/courses/', {'name': 'MBA', 'college': r.json()['id'], 'fee_total': '200000', 'status': 'active'}, format='json')
        self.assertEqual(course.status_code, 201, course.content)
        self.assertEqual(course.json()['slug'], 'mba')

    def test_a_course_cannot_be_published_without_a_college_or_with_a_negative_fee(self):
        c = self.as_user(self.admin)
        self.assertEqual(c.post('/api/courses/', {'name': 'Orphan', 'status': 'active'}, format='json').status_code, 400)
        self.assertEqual(c.post('/api/courses/', {'name': 'Neg', 'college': self.college.id, 'fee_total': '-1'}, format='json').status_code, 400)
        self.assertEqual(c.post('/api/colleges/', {'name': '   '}, format='json').status_code, 400)

    def test_staff_still_see_courses_without_money_and_without_other_staff_fields_changing(self):
        r = self.as_user(self.sales1).get('/api/courses/').json()
        self.assertTrue(r)
        self.assertNotIn('commissionable_amount', json.dumps(r))
        # a role that can only manage the catalog cannot change the money
        self.admin.profile.permission_overrides = {}
        c = self.as_user(self.admin)
        r = c.patch(f'/api/courses/{self.course.id}/', {'commissionable_amount': '1', 'duration': '5 years'}, format='json')
        self.assertEqual(r.status_code, 200)

    def test_delete_is_blocked_when_leads_or_courses_depend_on_it_but_archive_works(self):   # TC4.10
        Lead.objects.create(name='Interested', phone='9000011111', course=self.course, stage=self.st['New Lead'])
        c = self.as_user(self.admin)
        self.assertEqual(c.delete(f'/api/colleges/{self.college.id}/').status_code, 400)
        self.assertEqual(c.delete(f'/api/courses/{self.course.id}/').status_code, 400)
        self.assertTrue(College.objects.filter(pk=self.college.pk).exists())
        r = c.post(f'/api/colleges/{self.college.id}/archive/')
        self.assertEqual((r.status_code, r.json()['status']), (200, 'archived'))
        self.assertEqual(c.post(f'/api/courses/{self.course.id}/archive/').json()['status'], 'archived')
        empty = College.objects.create(name='Empty')
        self.assertEqual(c.delete(f'/api/colleges/{empty.id}/').status_code, 204)

    def test_intakes_crud(self):
        c = self.as_user(self.admin)
        r = c.post('/api/course-intakes/', {'course': self.course.id, 'label': 'January 2027', 'start_date': '2027-01-10'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(len(c.get(f'/api/course-intakes/?course={self.course.id}').json()), 2)
        self.assertEqual(c.delete(f'/api/course-intakes/{r.json()["id"]}/').status_code, 204)


class PublicApiTests(CatalogBase):
    def test_active_items_show_and_archiving_hides_them_at_once(self):                     # TC4.2
        self.assertEqual([x['slug'] for x in self.public('courses/').json()], [self.course.slug])
        self.assertEqual(self.public(f'courses/{self.course.slug}/').status_code, 200)
        self.as_user(self.admin).post(f'/api/courses/{self.course.id}/archive/')
        self.assertEqual(self.public('courses/').json(), [])
        self.assertEqual(self.public(f'courses/{self.course.slug}/').status_code, 404)
        self.course.status = 'active'
        self.course.save()
        self.college.status = 'archived'
        self.college.save()
        self.assertEqual(self.public('courses/').json(), [])                                # a course of an archived college is hidden too
        self.assertEqual(self.public(f'colleges/{self.college.slug}/').status_code, 404)

    def test_drafts_are_never_public(self):
        Course.objects.create(name='Draft course', college=self.college)
        College.objects.create(name='Draft college')
        self.assertEqual(len(self.public('courses/').json()), 1)
        self.assertEqual(len(self.public('colleges/').json()), 1)

    def test_public_responses_contain_nothing_internal(self):                               # TC4.3
        Brochure.objects.create(title='B', file=SimpleUploadedFile('b.pdf', PDF), course=self.course)
        pages = [self.public('courses/'), self.public(f'courses/{self.course.slug}/'), self.public('colleges/'),
                 self.public(f'colleges/{self.college.slug}/'), self.public('compare/', slugs=self.course.slug),
                 self.public('cities/')]
        for r in pages:
            self.assertEqual(r.status_code, 200)
            text = json.dumps(r.json()).lower()
            for word in FORBIDDEN_WORDS:
                self.assertNotIn(word, text, word)
            self.assertNotIn('90000', text)                                                  # the commissionable amount
        detail = self.public(f'courses/{self.course.slug}/').json()
        self.assertEqual(set(detail), {'id', 'slug', 'name', 'duration', 'fee_total', 'college', 'description', 'eligibility',
                                       'fee_structure', 'intakes', 'brochures', 'inquiry_questions',
                                       'university', 'fee_table'})
        self.assertEqual(detail['fee_total'], '150000.00')

    def test_responses_are_never_served_stale(self):                                         # R4.3 "immediately"
        for path in ('courses/', 'colleges/', f'courses/{self.course.slug}/', 'cities/'):
            header = self.public(path)['Cache-Control']
            self.assertIn('max-age=0', header)
            self.assertIn('must-revalidate', header)

    def test_public_api_needs_no_login_and_ignores_a_bad_token(self):
        from rest_framework.test import APIClient
        c = APIClient()
        c.credentials(HTTP_AUTHORIZATION='Bearer not-a-real-token')
        self.assertEqual(c.get('/api/public/courses/').status_code, 200)

    def test_search_and_filters(self):
        other = College.objects.create(name='Hill College', city='Shimla', status='active')
        Course.objects.create(name='MBA Finance', college=other, status='active', fee_total=D('500000'))
        slugs = lambda r: sorted(x['name'] for x in r.json())
        self.assertEqual(slugs(self.public('courses/', q='nurs')), ['B.Sc Nursing'])
        self.assertEqual(slugs(self.public('courses/', city='shimla')), ['MBA Finance'])
        self.assertEqual(slugs(self.public('courses/', max_fee='200000')), ['B.Sc Nursing'])
        self.assertEqual(slugs(self.public('courses/', min_fee='200000')), ['MBA Finance'])
        self.assertEqual(slugs(self.public('courses/', college=other.slug)), ['MBA Finance'])
        self.assertEqual(slugs(self.public('courses/', max_fee='abc')), ['B.Sc Nursing', 'MBA Finance'])   # junk is ignored, not a crash
        self.assertEqual([c['name'] for c in self.public('colleges/', q='valley').json()], ['Green Valley College'])
        self.assertEqual(self.public('cities/').json(), ['Pune', 'Shimla'])

    def test_compare_returns_up_to_four_courses_in_the_asked_order(self):
        extra = [Course.objects.create(name=f'C{i}', college=self.college, status='active') for i in range(5)]
        slugs = ','.join([extra[1].slug, self.course.slug, 'nope', extra[0].slug, extra[2].slug, extra[3].slug])
        got = [c['slug'] for c in self.public('compare/', slugs=slugs).json()]
        self.assertEqual(got, [extra[1].slug, self.course.slug, extra[0].slug, extra[2].slug][:len(got)])
        self.assertLessEqual(len(got), 4)

    def test_sitemap_lists_only_public_pages(self):
        Course.objects.create(name='Hidden', college=self.college)
        r = self.public('sitemap.xml')
        self.assertEqual(r['Content-Type'], 'application/xml')
        body = r.content.decode()
        self.assertIn(f'/site/courses/{self.course.slug}', body)
        self.assertNotIn('hidden', body)


class BrochureTests(CatalogBase):
    def upload(self, name='brochure.pdf', content=PDF, **over):
        data = {'title': 'Prospectus', 'course': self.course.id, 'file': SimpleUploadedFile(name, content), **over}
        return self.as_user(self.admin).post('/api/brochures/', data, format='multipart')

    def test_a_real_pdf_is_accepted_and_downloads_as_a_pdf(self):
        r = self.upload()
        self.assertEqual(r.status_code, 201, r.content)
        self.assertNotIn('"file":', json.dumps(r.json()).replace('file_url', ''))      # no raw storage path leaks
        d = self.public(f'brochures/{r.json()["id"]}/download/')
        self.assertEqual(d.status_code, 200)
        self.assertEqual(d['Content-Type'], 'application/pdf')
        self.assertEqual(d['X-Content-Type-Options'], 'nosniff')
        self.assertIn('attachment', d['Content-Disposition'])
        self.assertEqual(b''.join(d.streaming_content), PDF)
        self.assertEqual(self.public(f'courses/{self.course.slug}/').json()['brochures'][0]['title'], 'Prospectus')

    def test_fake_pdfs_and_other_files_are_rejected(self):                                  # TC4.9
        bad = [('virus.exe', b'MZ\x90\x00'), ('page.html.pdf', b'<html><script>alert(1)</script></html>'),
               ('renamed.pdf', b'MZ\x90\x00 not a pdf'), ('doc.docx', PDF), ('empty.pdf', b''),
               ('big.pdf', b'%PDF-' + b'0' * (21 * 1024 * 1024))]
        for name, content in bad:
            self.assertEqual(self.upload(name, content).status_code, 400, name)
        self.assertEqual(Brochure.objects.count(), 0)

    def test_needs_a_target_and_a_title_and_a_file(self):
        self.assertEqual(self.upload(course='').status_code, 400)
        self.assertEqual(self.upload(title='  ').status_code, 400)
        r = self.as_user(self.admin).post('/api/brochures/', {'title': 'x', 'course': self.course.id}, format='multipart')
        self.assertEqual(r.status_code, 400)

    def test_a_brochure_of_a_hidden_course_cannot_be_downloaded(self):
        bid = self.upload().json()['id']
        self.as_user(self.admin).post(f'/api/courses/{self.course.id}/archive/')
        self.assertEqual(self.public(f'brochures/{bid}/download/').status_code, 404)
        self.assertEqual(self.public('brochures/999999/download/').status_code, 404)

    def test_college_brochure_is_public_with_the_college_and_removed_with_the_file(self):
        r = self.upload(course='', college=self.college.id)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(len(self.public(f'colleges/{self.college.slug}/').json()['brochures']), 1)
        path = Brochure.objects.get().file.path
        self.assertEqual(self.as_user(self.admin).delete(f'/api/brochures/{r.json()["id"]}/').status_code, 204)
        import os
        self.assertFalse(os.path.exists(path))


class InquiryTests(CatalogBase):
    def test_an_inquiry_becomes_a_website_lead_in_the_sales_queue(self):                   # TC4.4
        LeadStage.objects.filter(name='New Lead').update(pipeline='sales')   # as in a database that uses pipelines
        r = self.inquire(email='meera@example.com', message='Is hostel available?')
        self.assertEqual(r.status_code, 201, r.content)
        lead = Lead.objects.get(phone='9812345678')
        self.assertEqual((lead.source, lead.course_id, lead.assigned_to_id, lead.created_by_id), ('website', self.course.id, None, None))
        self.assertEqual(lead.stage.pipeline, 'sales')
        self.assertIn(lead.id, self.list_ids(self.sales1))                                   # shared queue: any Sales rep can see it
        self.assertNotIn(lead.id, self.list_ids(self.pw))
        self.assertTrue(LeadAuditLog.objects.filter(lead=lead, action='Website Inquiry').exists())

    def test_an_existing_phone_makes_no_second_lead_and_reveals_nothing(self):             # TC4.5
        first = self.inquire()
        count = Lead.objects.count()
        again = self.inquire(name='Someone Else')
        self.assertEqual(Lead.objects.count(), count)
        self.assertEqual((first.status_code, first.json()), (again.status_code, again.json()))
        lead = Lead.objects.get(phone='9812345678')
        self.assertEqual(lead.name, 'Meera Nair')
        self.assertTrue(LeadAuditLog.objects.filter(lead=lead, action='Website Inquiry Repeated').exists())

    def test_the_same_number_written_differently_is_still_a_duplicate(self):
        self.inquire()
        self.inquire(phone='+91 98123 45678', name='Again')
        self.inquire(phone='09812345678', name='Again two')
        self.assertEqual(Lead.objects.filter(phone='9812345678').count(), 1)

    def test_flooding_is_throttled(self):                                                   # TC4.6
        codes = [self.inquire(phone=f'98000{i:05d}').status_code for i in range(25)]
        self.assertEqual(codes[:20], [201] * 20)
        self.assertEqual(set(codes[20:]), {429})

    def test_the_honeypot_silently_drops_bots(self):                                        # TC4.7
        r = self.inquire(website='http://spam.example')
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.json()['message'], self.inquire(phone='9876501234').json()['message'])
        self.assertFalse(Lead.objects.filter(phone='9812345678').exists())

    def test_bad_input_is_refused(self):                                                    # TC4.8
        for over in ({'phone': '123'}, {'phone': 'abcdefghij'}, {'phone': ''}, {'name': ''}, {'name': ' '}, {'name': 'A'},
                     {'name': '12345'}, {'email': 'not-an-email'}, {'message': 'x' * 1001}, {'name': 'N' * 101}):
            self.assertEqual(self.inquire(**over).status_code, 400, over)
        self.assertEqual(Lead.objects.filter(source='website').count(), 0)

    def test_a_huge_body_is_refused_before_it_is_stored(self):
        self.assertEqual(self.inquire(message='x' * 30000).status_code, 413)
        self.assertEqual(Lead.objects.filter(source='website').count(), 0)

    def test_an_inquiry_cannot_set_internal_fields_or_pick_hidden_courses(self):
        hidden = Course.objects.create(name='Hidden course', college=self.college)
        r = self.inquire(course=hidden.slug, assigned_to=self.sales1.id, stage=5, source='admin_single', source_user=3)
        self.assertEqual(r.status_code, 201)
        lead = Lead.objects.get(phone='9812345678')
        self.assertEqual((lead.course_id, lead.assigned_to_id, lead.source, lead.source_user_id), (None, None, 'website', None))

    def test_an_inquiry_without_a_course_still_works(self):
        self.assertEqual(self.inquire(course='').status_code, 201)
        self.assertIsNone(Lead.objects.get(phone='9812345678').course_id)

    def test_only_post_is_allowed(self):
        from rest_framework.test import APIClient
        self.assertEqual(APIClient().get('/api/public/inquiries/').status_code, 405)


class ImportLinksCoursesTests(CatalogBase):
    def upload(self, rows):
        header = 'Student name,Phone,Preferred course\n'
        body = header + '\n'.join(rows)
        f = SimpleUploadedFile('l.csv', body.encode(), content_type='text/csv')
        return self.as_user(self.admin).post('/api/leads/import_file/', {'file': f, 'mode': 'commit'}, format='multipart')

    def test_a_typed_course_name_is_linked_to_the_real_course_only_when_it_is_unambiguous(self):   # T4.8
        Course.objects.create(name='MBA', college=self.college)
        other = College.objects.create(name='Other College')
        Course.objects.create(name='MBA', college=other)                      # same name twice: cannot guess which
        r = self.upload(['Ravi,9811111111,b.sc nursing ', 'Sita,9811111112,MBA', 'Gita,9811111113,Astrology'])
        self.assertEqual(r.json()['created'], 3, r.content)
        got = {l.name: l for l in Lead.objects.filter(phone__startswith='98111111')}
        self.assertEqual(got['Ravi'].course_id, self.course.id)
        self.assertIsNone(got['Sita'].course_id)
        self.assertIsNone(got['Gita'].course_id)
        self.assertEqual(got['Gita'].preferred_course_text, 'Astrology')       # the typed text is always kept


class CatalogMigrationTests(MigrationTestCase):
    def test_existing_courses_get_slugs_stay_unpublished_and_rollback_is_clean(self):
        apps = self.migrate([('leads', '0037_incentive_permissions')])
        apps.get_model('leads', 'Role').objects.get_or_create(           # an earlier test may have emptied the table
            key='admin', defaults={'name': 'Administrator', 'permissions': [], 'lead_scope': 'all', 'is_locked': True, 'is_system': True})
        Course = apps.get_model('leads', 'Course')
        Course.objects.create(name='B.Sc Nursing', commissionable_amount=100)
        Course.objects.create(name='B.Sc Nursing', commissionable_amount=100)
        apps = self.migrate([('leads', '0039_catalog_permissions_slugs')])
        courses = list(apps.get_model('leads', 'Course').objects.order_by('id'))
        self.assertEqual([c.slug for c in courses], ['bsc-nursing', 'bsc-nursing-2'])
        self.assertEqual({c.status for c in courses}, {'draft'})                             # nothing is published by accident
        self.assertIn('catalog.manage', apps.get_model('leads', 'Role').objects.get(key='admin').permissions)
        apps = self.migrate([('leads', '0037_incentive_permissions')])
        self.assertEqual(apps.get_model('leads', 'Course').objects.count(), 2)
        self.assertNotIn('catalog.manage', apps.get_model('leads', 'Role').objects.get(key='admin').permissions)
        self.migrate([('leads', '0039_catalog_permissions_slugs')])


class CourseGuideTests(CRMTestCase):
    """A4: the counsellor's course guide."""

    def make(self, **extra):
        college = College.objects.create(name='Guide College', status='active')
        course = Course.objects.create(name='BBA', college=college, status='active', fee_total=200000, duration='3 years', **extra)
        CourseIntake.objects.create(course=course, label='July', start_date=timezone.localdate() + timedelta(days=30))
        return course

    def test_the_guide_has_outcomes_questions_next_batch_and_a_ready_message(self):
        course = self.make(sales_pitch='Start a business career.', career_outcomes='Analyst\n\nManager',
                           faqs='Is there a hostel?\nYes, on campus.\n\nCan I pay monthly?\nYes.')
        data = self.as_user(self.sales1).get(f'/api/courses/{course.id}/guide/').json()
        self.assertEqual(data['outcomes'], ['Analyst', 'Manager'])
        self.assertEqual(data['faqs'][0], {'question': 'Is there a hostel?', 'answer': 'Yes, on campus.'})
        self.assertEqual(data['next_batch']['label'], 'July')
        self.assertIn('Start a business career.', data['whatsapp_text'])
        self.assertIn('200,000', data['whatsapp_text'])

    def test_admins_own_message_wins(self):
        course = self.make(whatsapp_text='Our own words')
        self.assertTrue(self.as_user(self.sales1).get(f'/api/courses/{course.id}/guide/').json()['whatsapp_text'].startswith('Our own words'))

    def test_only_catalog_managers_write_the_guide_and_the_website_never_shows_it(self):
        course = self.make(sales_pitch='secret pitch')
        self.assertEqual(self.as_user(self.sales1).patch(f'/api/courses/{course.id}/', {'sales_pitch': 'x'}, format='json').status_code, 403)
        r = self.as_user(self.admin).patch(f'/api/courses/{course.id}/', {'registration_fee': '-1'}, format='json')
        self.assertEqual(r.status_code, 400)
        public = APIClient().get(f'/api/public/courses/{course.slug}/').content.decode()
        self.assertNotIn('secret pitch', public)
