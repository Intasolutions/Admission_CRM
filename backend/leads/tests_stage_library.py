"""Phase 11 (L1): the Stage library (docs/plan-stage-library.md).

Covers: the migration that fills the library, search, "used in", adding a library stage to a pipeline, making a new stage,
editing the library (changes nothing by itself), the preview and the update, "Stop following", archive and delete, new
pipelines that start with the exit stages, pipelines made from ticked stages plus library stages, permissions.
"""
from django.db import connection
from django.test.utils import CaptureQueriesContext

from . import pipelines, stage_library
from .models import Lead, LeadStage, LibraryStage, Pipeline
from .tests import make_user
from .testing import MigrationTestCase
from .tests_pipelines import RulesBase


class LibraryMigrationTests(MigrationTestCase):
    """0053: today's stages go into the library; same name, type and team share one entry; nothing else changes."""

    BEFORE = ('leads', '0052_stage_library')
    AFTER = ('leads', '0053_fill_stage_library')

    def test_the_library_is_filled_from_the_stages_that_exist_and_the_step_can_be_undone(self):
        old = self.migrate([self.BEFORE])
        P, S, L = old.get_model('leads', 'Pipeline'), old.get_model('leads', 'LeadStage'), old.get_model('leads', 'Lead')
        a = P.objects.filter(is_default=True).first() or P.objects.create(name='Admissions', is_default=True)
        b = P.objects.create(name='Short Diploma', order=2)
        S.objects.all().delete()
        make = lambda into, name, **kw: S.objects.create(pipeline_ref=into, name=name, **kw)       # noqa: E731
        make(a, 'Enquiry', order=1)
        lost_a = make(a, 'Lost', order=2, kind='lost', color='#ef4444')
        docs_sales = make(a, 'Documents', order=3, pipeline='sales')
        docs_paperwork = make(a, 'Documents', order=4, pipeline='paperwork')
        twin = make(a, 'enquiry ', order=5)                                       # the same stage twice in ONE pipeline
        lost_b = make(b, 'Lost', order=1, kind='lost')
        make(b, 'Counselling', order=2)
        lead = L.objects.create(name='Keep me', phone='9460000001', stage=lost_a, pipeline=a)
        before = S.objects.count()

        new = self.migrate([self.AFTER])
        S, Lib = new.get_model('leads', 'LeadStage'), new.get_model('leads', 'LibraryStage')
        self.assertEqual(S.objects.count(), before)
        self.assertEqual(S.objects.get(pk=lost_a.pk).library_stage_id, S.objects.get(pk=lost_b.pk).library_stage_id)
        self.assertEqual(Lib.objects.get(pk=S.objects.get(pk=lost_a.pk).library_stage_id).kind, 'lost')
        self.assertNotEqual(S.objects.get(pk=docs_sales.pk).library_stage_id, S.objects.get(pk=docs_paperwork.pk).library_stage_id)
        enquiry = S.objects.get(pk=twin.pk - 4)
        self.assertIsNotNone(enquiry.library_stage_id)
        self.assertIsNone(S.objects.get(pk=twin.pk).library_stage_id)              # a pipeline holds an entry once
        self.assertEqual(Lib.objects.count(), 5)                                   # Enquiry, Lost, Documents x2, Counselling
        self.assertEqual(new.get_model('leads', 'Lead').objects.get(pk=lead.pk).stage_id, lost_a.pk)

        back = self.migrate([self.BEFORE])
        self.assertEqual(back.get_model('leads', 'LeadStage').objects.filter(library_stage__isnull=False).count(), 0)
        self.assertEqual(back.get_model('leads', 'LibraryStage').objects.count(), 0)
        self.assertEqual(back.get_model('leads', 'LeadStage').objects.count(), before)
        again = self.migrate([self.AFTER])
        self.assertEqual(again.get_model('leads', 'LibraryStage').objects.count(), 5)


class LibraryBase(RulesBase):
    """Admissions (p1), Short Diploma (p2) and a clean third pipeline `fresh` with controlled orders."""

    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.fresh = Pipeline.objects.create(name='Fresh', order=3)
        cls.fs = {}
        for name, order, kind in [('Start', 1, 'open'), ('Docs', 2, 'open'), ('Joined', 3, 'won'), ('Gone', 4, 'lost'),
                                  ('Later', 5, 'next_intake'), ('Home', 6, 'domestic')]:
            cls.fs[name] = LeadStage.objects.create(name=name, order=order, kind=kind, pipeline_ref=cls.fresh)
        stage_library.link_existing_stages(LeadStage, LibraryStage)
        for stage in cls.fs.values():
            stage.refresh_from_db()
        cls.lib_admin = make_user('lib_admin', 'manager', grant=['settings.stages'])

    def lib(self, user=None, method='get', url='/api/stage-library/', body=None):
        return self.api(user or self.admin, method, url, body)

    def entry(self, name, kind=None):
        found = LibraryStage.objects.filter(name__iexact=name)
        return found.get(kind=kind) if kind else found.get()

    def new_entry(self, name='Counselling Done', **kw):
        values = dict(name=name, color='#10b981', probability=35, kind='open', team='sales')
        values.update(kw)
        return LibraryStage.objects.create(**values)

    def stage_in(self, pipeline, name):
        return LeadStage.objects.get(pipeline_ref=pipeline, name=name)

    def order_of(self, pipeline):
        return [s.name for s in LeadStage.objects.filter(pipeline_ref=pipeline).order_by('order', 'id')]


class FillingTheLibraryTests(LibraryBase):
    def test_every_stage_is_linked_and_the_same_stage_in_two_pipelines_is_one_entry(self):
        self.assertFalse(LeadStage.objects.filter(library_stage__isnull=True).exists())
        again = stage_library.link_existing_stages(LeadStage, LibraryStage)
        self.assertEqual(again, (0, 0))                                            # safe to run again
        entry = self.entry('New Lead')
        self.assertEqual(entry.copies.count(), 1)
        shared = LeadStage.objects.create(name='New Lead', pipeline_ref=self.fresh, order=9)
        stage_library.link_existing_stages(LeadStage, LibraryStage)
        shared.refresh_from_db()
        self.assertEqual(shared.library_stage_id, entry.id)
        self.assertEqual(entry.copies.count(), 2)

    def test_a_stage_made_the_old_way_stays_unlinked_until_the_library_is_filled_again(self):
        lone = LeadStage.objects.create(name='Old way', pipeline_ref=self.p1, order=40)
        self.assertIsNone(lone.library_stage_id)
        self.assertEqual(self.api(self.admin, 'get', '/api/stages/').status_code, 200)


class SearchTests(LibraryBase):
    def setUp(self):
        super().setUp()
        self.new_entry('Counselling Done', partner_label='We spoke to the student', student_label='Counselling finished')
        self.new_entry('Pre-counselling call')
        self.new_entry('Counselled by phone', team='paperwork')
        self.new_entry('Old idea', is_archived=True)

    def names(self, query=''):
        response = self.lib(url=f'/api/stage-library/{query}')
        self.assertEqual(response.status_code, 200, response.content)
        return [row['name'] for row in response.json()]

    def test_search_finds_names_and_wording_ignoring_case_and_puts_starts_with_first(self):
        found = self.names('?q=COUNSEL')
        starts = [n for n in found if n.lower().startswith('counsel')]
        self.assertEqual(found[:len(starts)], starts)                                               # starts with: first
        self.assertIn('Pre-counselling call', found)
        self.assertLess(found.index('Counselling Done'), found.index('Pre-counselling call'))
        self.assertIn('Counselling Done', self.names('?q=spoke to the'))                # partner words
        self.assertIn('Counselling Done', self.names('?q=finished'))                    # student words
        self.assertEqual(self.names('?q=zzzz'), [])

    def test_filters_and_archived_stages(self):
        self.assertTrue(all(r['kind'] == 'lost' for r in self.lib(url='/api/stage-library/?kind=lost').json()))
        sales = self.lib(url='/api/stage-library/?team=paperwork&q=counsel').json()
        self.assertEqual([r['name'] for r in sales], ['Counselled by phone'])
        self.assertNotIn('Old idea', self.names())
        self.assertIn('Old idea', self.names('?include_archived=true'))
        unused = self.names('?unused=true')
        self.assertIn('Counselling Done', unused)
        self.assertNotIn('New Lead', unused)                                            # used by a pipeline

    def test_a_pipeline_can_ask_which_entries_it_already_has(self):
        rows = {r['name']: r['in_pipeline'] for r in self.lib(url=f'/api/stage-library/?pipeline_id={self.fresh.id}').json()}
        self.assertTrue(rows['Docs'])
        self.assertFalse(rows['Counselling Done'])
        plain = self.lib(url='/api/stage-library/').json()[0]
        self.assertIsNone(plain['in_pipeline'])

    def test_the_list_uses_a_small_fixed_number_of_queries(self):
        for n in range(40):
            self.new_entry(f'Extra {n}')
        with CaptureQueriesContext(connection) as many:
            self.assertEqual(self.lib().status_code, 200)
        for entry in LibraryStage.objects.filter(name__startswith='Extra'):
            entry.delete()
        with CaptureQueriesContext(connection) as few:
            self.assertEqual(self.lib().status_code, 200)
        self.assertLessEqual(len(many) - len(few), 2, (len(few), len(many)))


class UsedInTests(LibraryBase):
    def test_an_entry_says_which_pipelines_use_it_with_the_number_of_leads(self):
        lost = self.entry('Lost') if LibraryStage.objects.filter(name='Lost').exists() else self.entry('Closed Lost')
        entry = self.entry('New Lead')
        Lead.objects.create(name='In it', phone='9461000001', stage=self.st['New Lead'])
        Lead.objects.create(name='Also', phone='9461000002', stage=self.st['New Lead'])
        row = self.lib(url=f'/api/stage-library/{entry.id}/').json()
        self.assertEqual(row['used_in_count'], 1)
        self.assertEqual([(c['pipeline_name'], c['stage_name'], c['lead_count']) for c in row['copies']], [('Admissions', 'New Lead', 2)])
        self.assertEqual(lost.copies.count(), 1)

    def test_a_stage_says_which_entry_it_came_from(self):
        row = self.api(self.admin, 'get', f'/api/stages/?pipeline_id={self.p1.id}').json()
        rows = row.get('results', row) if isinstance(row, dict) else row
        first = next(r for r in rows if r['name'] == 'New Lead')
        self.assertEqual(first['library_stage_name'], 'New Lead')
        self.assertEqual(first['library_used_in'], 1)
        self.assertIsNotNone(first['library_stage'])

    def test_the_library_link_cannot_be_set_by_editing_a_stage(self):
        other = self.new_entry('Elsewhere')
        stage = self.stage_in(self.p1, 'Contacted')
        before = stage.library_stage_id
        self.api(self.admin, 'patch', f'/api/stages/{stage.id}/', {'library_stage': other.id, 'color': '#112233'})
        stage.refresh_from_db()
        self.assertEqual((stage.library_stage_id, stage.color), (before, '#112233'))


class AddingToAPipelineTests(LibraryBase):
    def add(self, pipeline, **body):
        return self.api(self.admin, 'post', f'/api/pipelines/{pipeline.id}/add_stage/', body)

    def test_an_open_stage_lands_after_the_last_open_stage_and_makes_room(self):
        entry = self.new_entry()
        response = self.add(self.fresh, library_stage_id=entry.id)
        self.assertEqual(response.status_code, 201, response.content)
        body = response.json()
        self.assertEqual((body['name'], body['color'], body['probability'], body['kind'], body['pipeline']),
                         ('Counselling Done', '#10b981', 35, 'open', 'sales'))
        self.assertEqual(body['library_stage'], entry.id)
        self.assertEqual(body['library_used_in'], 1)
        self.assertEqual(self.order_of(self.fresh), ['Start', 'Docs', 'Counselling Done', 'Joined', 'Gone', 'Later', 'Home'])

    def test_other_types_go_before_the_exit_stages_and_an_exit_stage_goes_last(self):
        self.assertEqual(self.add(self.fresh, library_stage_id=self.new_entry('Seat paid', kind='won', team='paperwork').id).status_code, 201)
        self.assertEqual(self.order_of(self.fresh), ['Start', 'Docs', 'Joined', 'Seat paid', 'Gone', 'Later', 'Home'])
        self.assertEqual(self.add(self.fresh, library_stage_id=self.new_entry('Cannot reach', kind='lost', team='none').id).status_code, 201)
        self.assertEqual(self.order_of(self.fresh)[-1], 'Cannot reach')

    def test_the_name_and_forecast_can_be_changed_on_the_way_and_the_link_stays(self):
        entry = self.new_entry()
        response = self.add(self.fresh, library_stage_id=entry.id, name='First call', probability=40)
        self.assertEqual(response.status_code, 201, response.content)
        stage = LeadStage.objects.get(pk=response.json()['id'])
        self.assertEqual((stage.name, stage.probability, stage.library_stage_id), ('First call', 40, entry.id))
        entry.refresh_from_db()
        self.assertEqual((entry.name, entry.probability), ('Counselling Done', 35))
        self.assertEqual(self.add(self.fresh, library_stage_id=entry.id, name='X', probability=500).status_code, 400)

    def test_an_entry_goes_in_once_and_names_stay_unique_in_a_pipeline(self):
        entry = self.new_entry()
        self.assertEqual(self.add(self.fresh, library_stage_id=entry.id).status_code, 201)
        again = self.add(self.fresh, library_stage_id=entry.id, name='Another name')
        self.assertEqual(again.status_code, 400)
        self.assertIn('already in this pipeline', str(again.json()))
        clash = self.add(self.fresh, library_stage_id=self.new_entry('Other', team='none').id, name='docs')
        self.assertEqual(clash.status_code, 400)
        self.assertIn('name', clash.json())
        self.assertEqual(self.add(self.p2, library_stage_id=entry.id).status_code, 201)       # another pipeline may have it

    def test_an_archived_or_unknown_entry_cannot_be_added(self):
        archived = self.new_entry('Retired', is_archived=True)
        self.assertEqual(self.add(self.fresh, library_stage_id=archived.id).status_code, 400)
        self.assertEqual(self.add(self.fresh, library_stage_id=99999).status_code, 400)
        self.assertEqual(self.add(self.fresh).status_code, 400)

    def test_a_new_stage_is_also_put_in_the_library_unless_the_tick_is_removed(self):
        stage = {'name': 'Campus visit', 'color': '#abcdef', 'kind': 'open', 'pipeline': 'sales', 'probability': 55}
        made = self.add(self.fresh, new_stage=stage)
        self.assertEqual(made.status_code, 201, made.content)
        entry = LibraryStage.objects.get(name='Campus visit')
        self.assertEqual((entry.color, entry.probability, entry.kind, entry.team), ('#abcdef', 55, 'open', 'sales'))
        self.assertEqual(made.json()['library_stage'], entry.id)
        self.assertEqual(self.order_of(self.fresh)[2], 'Campus visit')
        one_off = self.add(self.fresh, new_stage={**stage, 'name': 'One-off'}, save_to_library=False)
        self.assertEqual(one_off.status_code, 201, one_off.content)
        self.assertIsNone(one_off.json()['library_stage'])
        self.assertFalse(LibraryStage.objects.filter(name='One-off').exists())

    def test_a_new_stage_with_a_name_the_library_has_is_refused_and_nothing_is_made(self):
        self.new_entry('Campus visit')
        before = LeadStage.objects.count(), LibraryStage.objects.count()
        refused = self.add(self.fresh, new_stage={'name': 'campus VISIT', 'kind': 'open', 'pipeline': 'sales'})
        self.assertEqual(refused.status_code, 400)
        self.assertIn('Stage library already has', str(refused.json()))
        self.assertEqual((LeadStage.objects.count(), LibraryStage.objects.count()), before)
        self.assertEqual(self.add(self.fresh, new_stage={'name': '', 'kind': 'open'}).status_code, 400)
        self.assertEqual(self.add(self.fresh, new_stage={'name': 'Docs', 'kind': 'open'}, save_to_library=False).status_code, 400)


class EditingTheLibraryTests(LibraryBase):
    def setUp(self):
        super().setUp()
        self.entry_ = self.new_entry(partner_label='We spoke')
        for pipeline in (self.fresh, self.p2):
            stage_library.add_copy(pipeline, self.entry_)

    def edit(self, **body):
        return self.lib(method='patch', url=f'/api/stage-library/{self.entry_.id}/', body=body)

    def test_editing_an_entry_changes_nothing_in_any_pipeline_and_counts_the_copies_that_differ(self):
        response = self.edit(color='#ff0000', partner_label='Spoke to them')
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual((body['used_in_count'], body['differs_count']), (2, 2))
        self.assertTrue(all(c['differs'] == ['color', 'partner_label'] for c in body['copies']))
        self.assertEqual(self.stage_in(self.fresh, 'Counselling Done').color, '#10b981')
        self.assertEqual(self.stage_in(self.p2, 'Counselling Done').partner_label, 'We spoke')

    def test_changing_the_type_or_team_only_affects_stages_added_afterwards(self):
        self.assertEqual(self.edit(kind='won', team='paperwork').status_code, 200)
        self.entry_.refresh_from_db()
        old = self.stage_in(self.fresh, 'Counselling Done')
        self.assertEqual((old.kind, old.pipeline), ('open', 'sales'))
        third = Pipeline.objects.create(name='Third')
        added = stage_library.add_copy(third, self.entry_)
        self.assertEqual((added.kind, added.pipeline), ('won', 'paperwork'))

    def test_the_same_name_type_and_team_cannot_be_made_twice(self):
        twin = self.lib(method='post', body={'name': 'counselling done', 'kind': 'open', 'team': 'sales', 'color': '#123456'})
        self.assertEqual(twin.status_code, 400)
        self.assertIn('already has a stage', str(twin.json()))
        self.assertEqual(self.lib(method='post', body={'name': 'Counselling Done', 'kind': 'open', 'team': 'paperwork', 'color': '#123456'}).status_code, 201)
        self.assertEqual(self.edit(name='  '.strip()).status_code, 400)

    def test_bad_values_are_refused(self):
        self.assertEqual(self.edit(color='red').status_code, 400)
        self.assertEqual(self.edit(probability=101).status_code, 400)
        self.assertEqual(self.edit(student_step=9).status_code, 400)
        self.assertEqual(self.edit(kind='nonsense').status_code, 400)

    def test_a_stage_can_be_made_in_the_library_and_added_to_a_pipeline_in_one_step(self):
        response = self.lib(method='post', body={'name': 'Brand new', 'kind': 'open', 'team': 'sales', 'color': '#654321',
                                                 'pipeline_id': self.fresh.id})
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()['used_in_count'], 1)
        self.assertIn('Brand new', self.order_of(self.fresh))
        bad = self.lib(method='post', body={'name': 'Nope', 'kind': 'open', 'team': 'sales', 'color': '#654321', 'pipeline_id': 9999})
        self.assertEqual(bad.status_code, 400)
        self.assertFalse(LibraryStage.objects.filter(name='Nope').exists())


class UpdatingPipelinesTests(LibraryBase):
    def setUp(self):
        super().setUp()
        self.e = self.new_entry(partner_label='We spoke', student_label='Counselled', student_step=1)
        self.on_fresh = stage_library.add_copy(self.fresh, self.e)
        self.on_p2 = stage_library.add_copy(self.p2, self.e, name='First call')           # this pipeline renamed it on purpose
        LeadStage.objects.filter(pk=self.on_p2.pk).update(probability=40)
        self.lead = Lead.objects.create(name='Sits there', phone='9462000001', stage=self.on_fresh, pipeline=self.fresh)
        self.e.color, self.e.partner_label, self.e.student_step = '#ff0000', 'Spoke to them', 2
        self.e.kind, self.e.team, self.e.probability = 'won', 'paperwork', 99               # never pushed
        self.e.save()

    url = property(lambda self: f'/api/stage-library/{self.e.id}/update_pipelines/')

    def preview(self):
        response = self.lib(method='post', url=self.url, body={'dry_run': True})
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def test_the_preview_lists_every_copy_that_differs_and_changes_nothing(self):
        snapshot = list(LeadStage.objects.order_by('id').values())
        body = self.preview()
        self.assertEqual((body['stages_to_change'], body['leads_in_those_stages']), (2, 1))
        by_pipeline = {row['pipeline_name']: row for row in body['copies']}
        fresh = by_pipeline['Fresh']
        self.assertEqual((fresh['stage_name'], fresh['lead_count']), ('Counselling Done', 1))
        changes = {c['field']: c for c in fresh['changes']}
        self.assertEqual(set(changes), {'color', 'partner_label', 'student_step'})
        self.assertEqual((changes['color']['from'], changes['color']['to']), ('#10b981', '#ff0000'))
        self.assertTrue(all(c['default_ticked'] for c in changes.values()))
        renamed = {c['field']: c for c in by_pipeline['Short Diploma']['changes']}
        self.assertIn('name', renamed)
        self.assertFalse(renamed['name']['default_ticked'])                                    # a rename is not ticked
        self.assertEqual(list(LeadStage.objects.order_by('id').values()), snapshot)

    def test_confirming_changes_only_what_was_ticked_and_never_the_type_team_order_or_forecast(self):
        before = LeadStage.objects.get(pk=self.on_fresh.pk)
        response = self.lib(method='post', url=self.url, body={'copies': [
            {'stage_id': self.on_fresh.id, 'fields': ['color', 'partner_label']},
            {'stage_id': self.on_p2.id, 'fields': ['color']},
        ]})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual((response.json()['updated_stages'], response.json()['updated_fields']), (2, 3))
        fresh, p2 = LeadStage.objects.get(pk=self.on_fresh.pk), LeadStage.objects.get(pk=self.on_p2.pk)
        self.assertEqual((fresh.color, fresh.partner_label), ('#ff0000', 'Spoke to them'))
        self.assertEqual(fresh.student_step, before.student_step)                              # not ticked
        self.assertEqual((fresh.kind, fresh.pipeline, fresh.order, fresh.probability),
                         (before.kind, before.pipeline, before.order, before.probability))
        self.assertEqual((p2.color, p2.name, p2.probability), ('#ff0000', 'First call', 40))   # the rename stayed
        self.assertEqual(Lead.objects.get(pk=self.lead.pk).stage_id, self.on_fresh.id)
        again = self.preview()
        self.assertEqual({r['pipeline_name'] for r in again['copies']}, {'Fresh', 'Short Diploma'})
        self.assertNotIn('color', [c['field'] for r in again['copies'] for c in r['changes']])

    def test_the_name_changes_only_when_ticked(self):
        response = self.lib(method='post', url=self.url, body={'copies': [{'stage_id': self.on_p2.id, 'fields': ['name']}]})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(LeadStage.objects.get(pk=self.on_p2.pk).name, 'Counselling Done')

    def test_it_is_all_or_nothing(self):
        LeadStage.objects.create(name='Counselling Done', pipeline_ref=self.p2, order=70)       # the name is taken there
        response = self.lib(method='post', url=self.url, body={'copies': [
            {'stage_id': self.on_fresh.id, 'fields': ['color']}, {'stage_id': self.on_p2.id, 'fields': ['name']}]})
        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(LeadStage.objects.get(pk=self.on_fresh.pk).color, '#10b981')

    def test_bad_requests_are_refused(self):
        other = LeadStage.objects.get(pipeline_ref=self.p2, name='Enquiry')
        for copies in (None, [], 'x', [{'stage_id': other.id, 'fields': ['color']}],
                       [{'stage_id': self.on_fresh.id, 'fields': ['probability']}],
                       [{'stage_id': self.on_fresh.id, 'fields': ['kind', 'pipeline']}],
                       [{'stage_id': 'abc', 'fields': ['color']}], ['nonsense']):
            response = self.lib(method='post', url=self.url, body={'copies': copies})
            self.assertEqual(response.status_code, 400, (copies, response.content))
        self.assertEqual(LeadStage.objects.get(pk=self.on_fresh.pk).color, '#10b981')

    def test_a_person_limited_to_some_pipelines_sees_and_updates_only_those(self):
        limited = make_user('limited', 'manager', grant=['settings.stages'])
        limited.profile.pipelines.set([self.fresh])
        body = self.api(limited, 'post', self.url, {'dry_run': True}).json()
        self.assertEqual([r['pipeline_name'] for r in body['copies']], ['Fresh'])
        row = self.api(limited, 'get', f'/api/stage-library/{self.e.id}/').json()
        self.assertEqual([c['pipeline_name'] for c in row['copies']], ['Fresh'])
        refused = self.api(limited, 'post', self.url, {'copies': [{'stage_id': self.on_p2.id, 'fields': ['color']}]})
        self.assertEqual(refused.status_code, 400)
        self.assertEqual(LeadStage.objects.get(pk=self.on_p2.pk).color, '#10b981')
        ok = self.api(limited, 'post', self.url, {'copies': [{'stage_id': self.on_fresh.id, 'fields': ['color']}]})
        self.assertEqual(ok.status_code, 200, ok.content)


class UnlinkArchiveDeleteTests(LibraryBase):
    def test_stop_following_unlinks_only_that_copy_and_changes_nothing_else(self):
        entry = self.new_entry()
        a, b = stage_library.add_copy(self.fresh, entry), stage_library.add_copy(self.p2, entry)
        response = self.api(self.admin, 'post', f'/api/stages/{a.id}/unlink_library/')
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNone(response.json()['library_stage'])
        a.refresh_from_db()
        b.refresh_from_db()
        self.assertEqual((a.name, a.color, a.probability, a.order), ('Counselling Done', '#10b981', 35, a.order))
        self.assertEqual(b.library_stage_id, entry.id)
        self.assertEqual(self.lib(url=f'/api/stage-library/{entry.id}/').json()['used_in_count'], 1)
        self.assertEqual(self.api(self.sales1, 'post', f'/api/stages/{b.id}/unlink_library/').status_code, 403)

    def test_a_used_entry_is_archived_not_deleted_and_an_unused_one_can_be_deleted(self):
        entry = self.new_entry()
        stage = stage_library.add_copy(self.fresh, entry)
        refused = self.lib(method='delete', url=f'/api/stage-library/{entry.id}/')
        self.assertEqual(refused.status_code, 400)
        self.assertIn('Archive it instead', str(refused.json()))
        archived = self.lib(method='patch', url=f'/api/stage-library/{entry.id}/', body={'is_archived': True})
        self.assertEqual(archived.status_code, 200)
        self.assertNotIn('Counselling Done', [r['name'] for r in self.lib().json()])
        stage.refresh_from_db()
        self.assertEqual(stage.library_stage_id, entry.id)                                # the copy keeps working
        stage.delete()
        self.assertEqual(self.lib(method='delete', url=f'/api/stage-library/{entry.id}/').status_code, 204)
        self.assertFalse(LibraryStage.objects.filter(pk=entry.pk).exists())

    def test_deleting_a_pipeline_stage_takes_it_out_of_used_in(self):
        entry = self.new_entry()
        stage = stage_library.add_copy(self.fresh, entry)
        self.assertEqual(self.api(self.admin, 'delete', f'/api/stages/{stage.id}/').status_code, 204)
        self.assertEqual(self.lib(url=f'/api/stage-library/{entry.id}/').json()['used_in_count'], 0)


class NewPipelinesTests(LibraryBase):
    def make(self, name='From library', **extra):
        return self.api(self.admin, 'post', '/api/pipelines/', {'name': name, **extra})

    def test_a_new_pipeline_can_start_with_the_three_exit_stages_linked_to_the_library(self):
        response = self.make(start_with_exit_stages=True)
        self.assertEqual(response.status_code, 201, response.content)
        pipeline = Pipeline.objects.get(name='From library')
        stages = list(LeadStage.objects.filter(pipeline_ref=pipeline).order_by('order'))
        self.assertEqual(sorted(s.kind for s in stages), ['domestic', 'lost', 'next_intake'])
        self.assertTrue(all(s.library_stage_id for s in stages))
        warnings = ' '.join(w['message'] for w in pipelines.health(pipeline))
        self.assertIn('open stage', warnings)                                               # it still needs an open stage
        added = self.api(self.admin, 'post', f'/api/pipelines/{pipeline.id}/add_stage/',
                         {'library_stage_id': self.entry('New Lead').id})
        self.assertEqual(added.status_code, 201, added.content)
        self.assertEqual(self.order_of(pipeline)[0], 'New Lead')

    def test_a_plain_new_pipeline_is_still_empty(self):
        self.assertEqual(self.make().status_code, 201)
        self.assertEqual(LeadStage.objects.filter(pipeline_ref__name='From library').count(), 0)

    def test_the_exit_entries_are_made_when_the_library_has_none(self):
        LeadStage.objects.all().delete()
        LibraryStage.objects.all().delete()
        self.assertEqual(self.make(start_with_exit_stages=True).status_code, 201)
        self.assertEqual(sorted(LibraryStage.objects.values_list('name', flat=True)), ['Domestic', 'Lost', 'Next Intake'])


class CopyingWithTheLibraryTests(LibraryBase):
    def test_copying_a_pipeline_links_the_copies_to_the_same_library_entries(self):
        response = self.api(self.admin, 'post', f'/api/pipelines/{self.fresh.id}/copy/', {'name': 'Fresh copy'})
        self.assertEqual(response.status_code, 201, response.content)
        copy = Pipeline.objects.get(name='Fresh copy')
        pairs = {s.name: s.library_stage_id for s in LeadStage.objects.filter(pipeline_ref=copy)}
        self.assertEqual(pairs, {s.name: s.library_stage_id for s in LeadStage.objects.filter(pipeline_ref=self.fresh)})
        self.assertTrue(all(pairs.values()))

    def test_a_pipeline_made_from_ticked_stages_and_library_stages_keeps_order_names_and_links(self):
        extra = self.new_entry('Campus visit')
        response = self.api(self.admin, 'post', f'/api/pipelines/{self.fresh.id}/copy/', {'name': 'Mixed', 'stages': [
            {'id': self.fs['Docs'].id, 'name': 'Papers'},
            {'library_id': extra.id},
            {'id': self.fs['Start'].id},
            {'library_id': self.entry('New Lead').id, 'name': 'Fresh enquiry'},
        ]})
        self.assertEqual(response.status_code, 201, response.content)
        mixed = Pipeline.objects.get(name='Mixed')
        self.assertEqual(self.order_of(mixed), ['Papers', 'Campus visit', 'Start', 'Fresh enquiry', 'Gone', 'Later', 'Home'])
        links = {s.name: s.library_stage_id for s in LeadStage.objects.filter(pipeline_ref=mixed)}
        self.assertEqual(links['Campus visit'], extra.id)
        self.assertEqual(links['Papers'], self.fs['Docs'].library_stage_id)
        self.assertEqual(links['Fresh enquiry'], self.entry('New Lead').id)
        self.assertEqual(links['Gone'], self.fs['Gone'].library_stage_id)

    def test_bad_library_choices_are_refused_and_nothing_is_made(self):
        for stages in ([{'library_id': 99999}], [{'library_id': self.new_entry('Old', is_archived=True).id}],
                       [{'library_id': self.entry('New Lead').id, 'name': 'Docs'}, {'id': self.fs['Docs'].id}]):
            response = self.api(self.admin, 'post', f'/api/pipelines/{self.fresh.id}/copy/', {'name': 'Nope', 'stages': stages})
            self.assertEqual(response.status_code, 400, (stages, response.content))
        self.assertFalse(Pipeline.objects.filter(name='Nope').exists())

    def test_a_library_stage_the_source_already_carries_is_not_added_twice(self):
        response = self.api(self.admin, 'post', f'/api/pipelines/{self.fresh.id}/copy/', {'name': 'Once', 'stages': [
            {'id': self.fs['Start'].id}, {'library_id': self.fs['Start'].library_stage_id}]})
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(self.order_of(Pipeline.objects.get(name='Once')).count('Start'), 1)


class LibraryPermissionTests(LibraryBase):
    def test_only_people_who_manage_stages_can_use_the_library_routes(self):
        entry = self.new_entry()
        stage = stage_library.add_copy(self.fresh, entry)
        routes = [
            ('get', '/api/stage-library/', None), ('get', f'/api/stage-library/{entry.id}/', None),
            ('post', '/api/stage-library/', {'name': 'X', 'kind': 'open', 'team': 'sales', 'color': '#111111'}),
            ('patch', f'/api/stage-library/{entry.id}/', {'color': '#222222'}),
            ('delete', f'/api/stage-library/{entry.id}/', None),
            ('post', f'/api/stage-library/{entry.id}/update_pipelines/', {'dry_run': True}),
            ('post', f'/api/pipelines/{self.fresh.id}/add_stage/', {'library_stage_id': entry.id}),
            ('post', f'/api/stages/{stage.id}/unlink_library/', None),
        ]
        finance, partner = make_user('fin_lib', 'finance'), make_user('partner_lib', 'b2b_partner')
        student = make_user('student_lib', 'student')
        for user in (self.sales1, self.manager, self.marketer, finance, partner, student):
            for method, url, body in routes:
                self.assertEqual(self.api(user, method, url, body).status_code, 403, (user.username, method, url))
        self.client.force_authenticate(None)
        for method, url, body in routes:
            self.assertEqual(getattr(self.client, method)(url, body or {}, format='json').status_code, 401, (method, url))
        for user in (self.admin, self.lib_admin):
            self.assertEqual(self.api(user, 'get', '/api/stage-library/').status_code, 200)

    def test_reading_stages_for_the_board_and_forms_works_as_before(self):
        self.new_entry()
        for user in (self.sales1, self.manager, self.marketer):
            self.assertEqual(self.api(user, 'get', '/api/stages/').status_code, 200)
        self.assertEqual(self.api(self.sales1, 'post', '/api/stages/', {'name': 'No'}).status_code, 403)
