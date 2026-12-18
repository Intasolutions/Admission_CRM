"""Pipelines, phase P5: who may work in which pipeline, a pipeline per course, and website questions per pipeline."""
from decimal import Decimal as D

from django.core.cache import cache
from rest_framework.test import APIClient

from .models import Course, CustomField, Lead, LeadCustomFieldValue, LeadStage, Pipeline, PipelineField, Role, RoleAuditLog
from .tests import make_user
from .tests_catalog_website import CatalogBase
from .tests_pipelines import RulesBase


class AccessBase(RulesBase):
    """sales1 / sales2 are Sales reps; one lead sits in each pipeline."""

    def setUp(self):
        self.in_p1 = Lead.objects.create(name='In p1', phone='9600000001', stage=self.st['S1'], assigned_to=self.sales1)
        self.in_p2 = Lead.objects.create(name='In p2', phone='9600000002', stage=self.st2['Enquiry'], assigned_to=self.sales1)
        self.queue_p2 = Lead.objects.create(name='Queue p2', phone='9600000003', stage=self.st2['Enquiry'])   # nobody owns it

    def ids(self, user, url='/api/leads/?no_pagination=true'):
        return {row['id'] for row in self.as_user(user).get(url).json()}


class RestrictedRoleTests(AccessBase):
    def test_a_role_limited_to_one_pipeline_sees_only_its_leads(self):
        Role.objects.get(key='sales').pipelines.set([self.p1])
        self.assertEqual(self.ids(self.sales1), {self.in_p1.id})
        self.assertEqual(self.as_user(self.sales1).get(f'/api/leads/{self.in_p2.id}/').status_code, 404)
        self.assertNotIn(self.queue_p2.id, self.ids(self.sales2))                    # the shared Sales queue never leaks across
        self.assertEqual(self.as_user(self.sales1).get(f'/api/leads/?pipeline_id={self.p2.id}&no_pagination=true').json(), [])

    def test_an_empty_list_means_every_pipeline_and_admin_is_never_limited(self):
        self.assertEqual(self.ids(self.sales1), {self.in_p1.id, self.in_p2.id, self.queue_p2.id})   # Sales queue included
        Role.objects.get(key='sales').pipelines.set([self.p1])
        self.assertEqual(self.ids(self.admin), {self.in_p1.id, self.in_p2.id, self.queue_p2.id})
        Role.objects.get(key='admin').pipelines.set([self.p1])                      # even a stray setting cannot limit the locked role
        self.assertEqual(self.ids(self.admin), {self.in_p1.id, self.in_p2.id, self.queue_p2.id})

    def test_a_personal_list_wins_over_the_role_list(self):
        Role.objects.get(key='sales').pipelines.set([self.p1])
        self.sales1.profile.pipelines.set([self.p2])
        self.assertEqual(self.ids(self.sales1), {self.in_p2.id, self.queue_p2.id})
        self.assertNotIn(self.queue_p2.id, self.ids(self.sales2))                   # others keep the role's list (Admissions only)

    def test_pickers_only_list_what_a_limited_person_can_use(self):
        Role.objects.get(key='sales').pipelines.set([self.p2])
        names = [p['name'] for p in self.as_user(self.sales1).get('/api/pipelines/').json()]
        self.assertEqual(names, ['Short Diploma'])
        rows = self.as_user(self.sales1).get('/api/stages/').json()
        rows = rows.get('results', rows) if isinstance(rows, dict) else rows
        self.assertEqual({r['pipeline_name'] for r in rows}, {'Short Diploma'})
        self.assertEqual(self.as_user(self.sales1).get(f'/api/pipelines/{self.p1.id}/fields/').status_code, 404)
        everyone = [p['name'] for p in self.as_user(self.admin).get('/api/pipelines/').json()]
        self.assertEqual(everyone, ['Admissions', 'Short Diploma'])

    def test_child_records_follow_the_lead(self):
        Role.objects.get(key='sales').pipelines.set([self.p1])
        rows = self.as_user(self.sales1).get(f'/api/activities/?lead={self.in_p2.id}&no_pagination=true').json()
        self.assertEqual(rows, [])

    def test_new_leads_start_only_in_a_pipeline_the_person_may_use(self):
        Role.objects.get(key='sales').pipelines.set([self.p2])
        refused = self.api(self.sales1, 'post', '/api/leads/', {'name': 'X', 'phone': '9600000011', 'pipeline_id': self.p1.id,
                                                                'assigned_to': self.sales1.id})
        self.assertEqual(refused.status_code, 400, refused.content)
        self.assertIn('do not have access', str(refused.json()))
        by_stage = self.api(self.sales1, 'post', '/api/leads/', {'name': 'X', 'phone': '9600000012', 'stage': self.st['S1'].id})
        self.assertEqual(by_stage.status_code, 400, by_stage.content)
        # nothing chosen: the CRM default (Admissions) is not theirs, so the lead starts in their own pipeline
        mine = self.api(self.sales1, 'post', '/api/leads/', {'name': 'Y', 'phone': '9600000013'})
        self.assertEqual(mine.status_code, 201, mine.content)
        self.assertEqual(Lead.objects.get(pk=mine.json()['id']).pipeline_id, self.p2.id)

    def test_a_limited_person_cannot_import_into_another_pipeline(self):
        from .tests_sources_import import csv_file, sample_rows
        role = Role.objects.get(key='manager')
        role.pipelines.set([self.p2])
        r = self.as_user(self.manager).post('/api/leads/import_file/', {
            'file': csv_file(sample_rows(1, start=700)), 'mode': 'commit', 'pipeline_id': self.p1.id}, format='multipart')
        self.assertEqual(r.status_code, 400, r.content)

    def test_reports_count_only_what_the_person_may_see(self):
        Role.objects.get(key='manager').pipelines.set([self.p2])
        total = self.as_user(self.manager).get('/api/dashboard/overview/').json()['leads']['total']
        everything = self.as_user(self.admin).get('/api/dashboard/overview/').json()['leads']['total']
        self.assertEqual((total, everything), (2, 3))
        funnel = self.as_user(self.manager).get('/api/reports/funnel/').json()
        self.assertEqual(funnel['pipeline_name'], 'Short Diploma')                  # the default (Admissions) is not theirs
        self.assertEqual(self.as_user(self.manager).get(f'/api/reports/funnel/?pipeline_id={self.p1.id}').status_code, 400)


class ManagingAccessTests(AccessBase):
    def test_roles_carry_a_pipeline_list_and_cloning_keeps_it(self):
        role = Role.objects.get(key='sales')
        r = self.api(self.admin, 'patch', f'/api/roles/{role.id}/', {'pipeline_ids': [self.p2.id]})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['pipeline_ids'], [self.p2.id])
        self.assertEqual(self.as_user(self.admin).get(f'/api/roles/{role.id}/').json()['pipeline_ids'], [self.p2.id])
        clone = self.api(self.admin, 'post', f'/api/roles/{role.id}/clone/', {'name': 'Sales (diploma)'})
        self.assertEqual(clone.status_code, 201, clone.content)
        self.assertEqual(clone.json()['pipeline_ids'], [self.p2.id])
        logged = RoleAuditLog.objects.filter(target_id=role.id, action='role_updated').first()
        self.assertEqual(logged.changes['fields']['pipeline_ids'], [[], [self.p2.id]])
        bad = self.api(self.admin, 'patch', f'/api/roles/{role.id}/', {'pipeline_ids': [99999]})
        self.assertEqual(bad.status_code, 400, bad.content)

    def test_only_people_who_manage_roles_change_a_personal_list(self):
        url = f'/api/users/{self.sales2.id}/'
        self.assertEqual(self.api(self.manager, 'patch', url, {'pipeline_ids': [self.p2.id]}).status_code, 403)
        r = self.api(self.admin, 'patch', url, {'pipeline_ids': [self.p2.id]})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual((r.json()['pipeline_ids'], r.json()['effective_pipeline_ids']), ([self.p2.id], [self.p2.id]))
        self.assertEqual(self.api(self.admin, 'patch', url, {'pipeline_ids': [99999]}).status_code, 400)
        self.assertEqual(self.api(self.admin, 'patch', f'/api/users/{self.admin.id}/', {'pipeline_ids': [self.p1.id]}).status_code, 400)  # not their own
        cleared = self.api(self.admin, 'patch', url, {'pipeline_ids': []})
        self.assertEqual((cleared.json()['pipeline_ids'], cleared.json()['effective_pipeline_ids']), ([], None))

    def test_a_new_user_can_be_created_with_a_pipeline_list(self):
        r = self.api(self.admin, 'post', '/api/users/', {'username': 'diploma-rep', 'password': 'Passw0rd!x', 'role': 'sales',
                                                         'pipeline_ids': [self.p2.id]})
        self.assertEqual(r.status_code, 201, r.content)
        rep = make_user('placeholder', 'sales') and __import__('django.contrib.auth.models', fromlist=['User']).User.objects.get(username='diploma-rep')
        self.assertEqual([p.pk for p in rep.profile.pipelines.all()], [self.p2.id])
        self.assertEqual(self.api(self.manager, 'post', '/api/users/', {'username': 'x2', 'password': 'Passw0rd!x', 'role': 'sales',
                                                                         'pipeline_ids': [self.p2.id]}).status_code, 403)

    def test_a_user_sees_their_effective_list_on_me(self):
        Role.objects.get(key='sales').pipelines.set([self.p1])
        me = self.as_user(self.sales1).get('/api/users/me/').json()
        self.assertEqual(me['effective_pipeline_ids'], [self.p1.id])


class CourseBase(CatalogBase):
    def setUp(self):
        cache.clear()
        self.other = Pipeline.objects.create(name='Short Diploma', order=2)
        self.enquiry = LeadStage.objects.create(name='Enquiry', order=1, kind='open', pipeline='sales', pipeline_ref=self.other)

    def inquire_as_visitor(self, **over):
        body = {'name': 'Meera Nair', 'phone': '9812345678', 'course': self.course.slug, **over}
        return APIClient().post('/api/public/inquiries/', body, format='json')


class CoursePipelineTests(CourseBase):
    def test_admin_chooses_the_pipeline_of_a_course_and_the_inquiry_follows_it(self):
        r = self.as_user(self.admin).patch(f'/api/courses/{self.course.id}/', {'pipeline_id': self.other.id}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual((r.json()['pipeline_id'], r.json()['pipeline_name']), (self.other.id, 'Short Diploma'))
        self.assertEqual(self.inquire_as_visitor().status_code, 201)
        lead = Lead.objects.get(phone__endswith='9812345678')
        self.assertEqual((lead.pipeline_id, lead.stage_id), (self.other.id, self.enquiry.id))
        self.assertEqual(lead.course_id, self.course.id)

    def test_a_course_without_a_pipeline_uses_the_default_and_archived_ones_are_refused(self):
        self.assertEqual(self.inquire_as_visitor(phone='9812345679').status_code, 201)
        self.assertEqual(Lead.objects.get(phone__endswith='9812345679').pipeline.name, 'Admissions')
        self.other.is_active = False
        self.other.save()
        r = self.as_user(self.admin).patch(f'/api/courses/{self.course.id}/', {'pipeline_id': self.other.id}, format='json')
        self.assertEqual(r.status_code, 400, r.content)

    def test_only_the_catalog_managers_change_it(self):
        r = self.as_user(self.fin).patch(f'/api/courses/{self.course.id}/', {'pipeline_id': self.other.id}, format='json')
        self.assertIn(r.status_code, (200, 403))
        self.course.refresh_from_db()
        self.assertIsNone(self.course.pipeline_id)


class WebsiteQuestionTests(CourseBase):
    def setUp(self):
        super().setUp()
        self.course.pipeline = self.other
        self.course.save()
        self.level = CustomField.objects.create(label='Current level', name='current-level', field_type='dropdown',
                                                options=['Beginner', 'Intermediate'], all_pipelines=False, help_text='Pick the closest')
        self.attach_level = PipelineField.objects.create(pipeline=self.other, field=self.level, order=1, required=True, on_website=True)
        self.hidden = CustomField.objects.create(label='Internal note', name='internal-note', field_type='text', all_pipelines=False)
        PipelineField.objects.create(pipeline=self.other, field=self.hidden, order=2, required=True)      # required, but not asked here

    def test_the_course_page_lists_only_the_questions_marked_for_the_website(self):
        detail = self.public(f'courses/{self.course.slug}/').json()
        self.assertEqual(detail['inquiry_questions'], [{
            'id': self.level.id, 'label': 'Current level', 'type': 'dropdown', 'options': ['Beginner', 'Intermediate'],
            'help_text': 'Pick the closest', 'required': True}])
        plain = Course.objects.create(name='Plain', college=self.college, status='active', fee_total=D('1000'))
        self.assertEqual(self.public(f'courses/{plain.slug}/').json()['inquiry_questions'], [])           # default pipeline: none

    def test_answers_are_checked_and_saved_on_the_lead(self):
        missing = self.inquire_as_visitor()
        self.assertEqual(missing.status_code, 400, missing.content)
        self.assertIn('Current level is required', str(missing.json()))
        bad = self.inquire_as_visitor(answers={str(self.level.id): 'Expert'})
        self.assertEqual(bad.status_code, 400, bad.content)
        self.assertFalse(Lead.objects.filter(phone__endswith='9812345678').exists())
        ok = self.inquire_as_visitor(answers={str(self.level.id): 'intermediate', str(self.hidden.id): 'sneaky', '99999': 'x'})
        self.assertEqual(ok.status_code, 201, ok.content)
        lead = Lead.objects.get(phone__endswith='9812345678')
        self.assertEqual({v.field_id: v.value for v in LeadCustomFieldValue.objects.filter(lead=lead)}, {self.level.id: 'Intermediate'})
        self.assertEqual(lead.pipeline_id, self.other.id)

    def test_a_repeat_inquiry_does_not_change_the_existing_lead_and_still_says_thanks(self):
        self.assertEqual(self.inquire_as_visitor(answers={str(self.level.id): 'Beginner'}).status_code, 201)
        again = self.inquire_as_visitor(answers={str(self.level.id): 'Intermediate'})
        self.assertEqual(again.status_code, 201)
        lead = Lead.objects.get(phone__endswith='9812345678')
        self.assertEqual(list(LeadCustomFieldValue.objects.filter(lead=lead).values_list('value', flat=True)), ['Beginner'])

    def test_answers_to_a_course_without_questions_are_ignored(self):
        plain = Course.objects.create(name='Plain', college=self.college, status='active', fee_total=D('1000'))
        r = APIClient().post('/api/public/inquiries/', {'name': 'Ravi Kumar', 'phone': '9812300000', 'course': plain.slug,
                                                         'answers': {'1': 'x'}}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertFalse(LeadCustomFieldValue.objects.filter(lead__phone__endswith='9812300000').exists())
