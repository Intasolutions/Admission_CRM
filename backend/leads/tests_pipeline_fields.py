"""Fields per pipeline (docs/plan-multiple-pipelines.md, section 4A and tests 14 to 24).

One library of fields; a field is "All pipelines" or attached to the pipelines that use it, where it can be required or
required from a stage. The server enforces types, choices, unique and required.
"""
from .models import CustomField, Lead, LeadCustomFieldValue, Pipeline, PipelineField
from .models_integrations import IntegrationSetting
from .testing import MigrationTestCase
from .tests_pipelines import RulesBase
from .tests_sources_import import csv_file, sample_rows


class FieldBase(RulesBase):
    """Admissions (p1) and Short Diploma (p2). Fields are made by hand so each test says what it needs."""

    def field(self, label, field_type='text', **extra):
        slug = label.lower().replace(' ', '-')
        return CustomField.objects.create(label=label, name=slug, field_type=field_type, all_pipelines=extra.pop('all_pipelines', False), **extra)

    def attach(self, field, pipeline, **extra):
        return PipelineField.objects.create(pipeline=pipeline, field=field, order=extra.pop('order', 1), **extra)

    def new_lead(self, user=None, pipeline=None, phone='9400000001', custom=None, **extra):
        body = {'name': 'Field Lead', 'phone': phone, 'pipeline_id': (pipeline or self.p1).id, **extra}
        if custom is not None:
            body['custom_data'] = {str(k): v for k, v in custom.items()}
        return self.api(user or self.admin, 'post', '/api/leads/', body)

    def edit(self, lead, user=None, **body):
        return self.api(user or self.admin, 'patch', f'/api/leads/{lead.id}/', body)

    def stored(self, lead):
        return {v.field_id: v.value for v in LeadCustomFieldValue.objects.filter(lead=lead)}


class DropdownTests(FieldBase):
    def test_a_dropdown_keeps_its_choices_and_refuses_others(self):                         # TC14
        r = self.api(self.admin, 'post', '/api/custom-fields/', {
            'label': 'Study mode', 'field_type': 'dropdown', 'options': 'Online, Offline,  online ', 'all_pipelines': True})
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()['options'], ['Online', 'Offline'])                         # the old screen sent a string
        self.assertEqual(r.json()['name'], 'study-mode')                                     # made from the label
        field = CustomField.objects.get(pk=r.json()['id'])
        self.assertEqual(field.options, ['Online', 'Offline'])                               # saved (it used to be dropped)
        listed = {f['id']: f for f in self.as_user(self.sales1).get('/api/custom-fields/').json()}
        self.assertEqual(listed[field.id]['options'], ['Online', 'Offline'])
        bad = self.new_lead(custom={field.id: 'Hybrid'})
        self.assertEqual(bad.status_code, 400, bad.content)
        self.assertIn('Online, Offline', str(bad.json()))
        good = self.new_lead(phone='9400000002', custom={field.id: 'offline'})
        self.assertEqual(good.status_code, 201, good.content)
        self.assertEqual(self.stored(Lead.objects.get(pk=good.json()['id'])), {field.id: 'Offline'})   # the exact choice

    def test_a_dropdown_needs_choices_and_a_typed_field_cannot_change_type_once_used(self):
        r = self.api(self.admin, 'post', '/api/custom-fields/', {'label': 'Empty', 'field_type': 'dropdown'})
        self.assertEqual(r.status_code, 400, r.content)
        field = self.field('City', all_pipelines=True)
        lead = self.make_lead('Has city', '9400000003')
        LeadCustomFieldValue.objects.create(lead=lead, field=field, value='Pune')
        r = self.api(self.admin, 'patch', f'/api/custom-fields/{field.id}/', {'field_type': 'number'})
        self.assertEqual(r.status_code, 400, r.content)

    def test_a_default_value_must_fit_the_type(self):
        r = self.api(self.admin, 'post', '/api/custom-fields/', {'label': 'Score', 'field_type': 'number', 'default_value': 'abc'})
        self.assertEqual(r.status_code, 400, r.content)
        ok = self.api(self.admin, 'post', '/api/custom-fields/', {'label': 'Score', 'field_type': 'number', 'default_value': '10'})
        self.assertEqual(ok.status_code, 201, ok.content)
        lead = self.new_lead(phone='9400000004')                                             # the default fills a new lead
        self.assertEqual(self.stored(Lead.objects.get(pk=lead.json()['id'])), {ok.json()['id']: '10'})


class WhichFieldsTests(FieldBase):
    def test_a_field_only_works_on_the_pipelines_that_use_it(self):                         # TC15
        neet = self.field('NEET score', 'number')
        self.attach(neet, self.p2)
        everywhere = self.field('City', all_pipelines=True)
        on_p2 = self.new_lead(pipeline=self.p2, custom={neet.id: '540', everywhere.id: 'Pune'})
        self.assertEqual(on_p2.status_code, 201, on_p2.content)
        on_p1 = self.new_lead(phone='9400000011', custom={neet.id: '540'})
        self.assertEqual(on_p1.status_code, 400, on_p1.content)
        self.assertIn('NEET score', str(on_p1.json()))
        self.assertFalse(Lead.objects.filter(phone__endswith='9400000011').exists())
        both = self.new_lead(phone='9400000012', custom={everywhere.id: 'Kochi'})
        self.assertEqual(both.status_code, 201, both.content)

    def test_the_form_list_of_a_pipeline_is_everywhere_fields_then_its_own_in_order(self):
        city = self.field('City', all_pipelines=True)
        a, b, other = self.field('A'), self.field('B'), self.field('Only p1')
        self.attach(b, self.p2, order=2)
        self.attach(a, self.p2, order=1, section='Academic')
        self.attach(other, self.p1)
        archived = self.field('Old', is_archived=True)
        self.attach(archived, self.p2, order=3)
        rows = self.as_user(self.sales1).get(f'/api/pipelines/{self.p2.id}/fields/').json()
        self.assertEqual([r['label'] for r in rows], ['City', 'A', 'B'])
        self.assertEqual([r['source'] for r in rows], ['all', 'pipeline', 'pipeline'])
        self.assertEqual(rows[1]['section'], 'Academic')
        self.assertEqual(rows[0]['id'], city.id)
        self.assertEqual(self.client.__class__().get(f'/api/pipelines/{self.p2.id}/fields/').status_code, 401)


class RequiredTests(FieldBase):
    def test_required_in_one_pipeline_and_optional_in_another(self):                        # TC16
        passport = self.field('Passport number')
        self.attach(passport, self.p2, required=True)
        self.attach(passport, self.p1, required=False)
        missing = self.new_lead(pipeline=self.p2)
        self.assertEqual(missing.status_code, 400, missing.content)
        self.assertIn('Passport number is required', str(missing.json()))
        self.assertEqual(self.new_lead(phone='9400000021', pipeline=self.p2, custom={passport.id: 'P1234567'}).status_code, 201)
        self.assertEqual(self.new_lead(phone='9400000022', pipeline=self.p1).status_code, 201)

    def test_required_from_a_stage(self):                                                   # TC17
        docs = self.field('Marksheet number')
        self.attach(docs, self.p2, required=True, required_from_stage=self.st2['Counselled'])
        made = self.new_lead(pipeline=self.p2, assigned_to=self.sales1.id)
        self.assertEqual(made.status_code, 201, made.content)                               # not needed yet
        lead = Lead.objects.get(pk=made.json()['id'])
        self.upload(self.sales1, lead)
        self.assertEqual(self.edit(lead, self.sales1, stage=self.st2['Interested'].id).status_code, 200)
        self.upload(self.sales1, lead, 'second.png')
        blocked = self.edit(lead, self.sales1, stage=self.st2['Counselled'].id)
        self.assertEqual(blocked.status_code, 400, blocked.content)
        self.assertIn("Marksheet number is required before a lead can enter 'Counselled'", str(blocked.json()))
        self.assertEqual(self.edit(lead, self.sales1, custom_data={str(docs.id): 'M-77'}).status_code, 200)
        self.assertEqual(self.edit(lead, self.sales1, stage=self.st2['Counselled'].id).status_code, 200)

    def test_a_person_who_may_skip_stage_rules_is_not_blocked_and_exits_never_are(self):
        docs = self.field('Marksheet number')
        self.attach(docs, self.p2, required=True, required_from_stage=self.st2['Interested'])
        lead = Lead.objects.create(name='Skip', phone='9400000031', stage=self.st2['Enquiry'])
        self.assertEqual(self.edit(lead, self.admin, stage=self.st2['Interested'].id).status_code, 200)     # Admin may skip
        other = Lead.objects.create(name='Out', phone='9400000032', stage=self.st2['Enquiry'], assigned_to=self.sales1)
        self.upload(self.sales1, other)
        from .models import LostReason
        reason = LostReason.objects.get(name='Fees too high').id
        out = self.edit(other, self.sales1, stage=self.st2['Diploma Lost'].id, lost_reason_ref=reason)
        self.assertEqual(out.status_code, 200, out.content)                                  # Lost is never blocked

    def test_an_all_pipelines_field_can_be_required_everywhere(self):
        city = self.field('City', all_pipelines=True, required=True)
        self.assertEqual(self.new_lead().status_code, 400)
        self.assertEqual(self.new_lead(pipeline=self.p2, phone='9400000041').status_code, 400)
        self.assertEqual(self.new_lead(phone='9400000042', custom={city.id: 'Pune'}).status_code, 201)

    def test_old_leads_are_not_blocked_by_a_newly_required_field_but_are_marked(self):    # TC19
        lead = self.make_lead('Old lead', '9400000051')
        later = self.field('Guardian phone', 'phone')
        self.attach(later, self.p1, required=True)
        r = self.edit(lead, company='New company')                                           # unrelated edit
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['missing_required'], [{'field_id': later.id, 'label': 'Guardian phone'}])
        r = self.edit(lead, custom_data={str(later.id): '9811100000'})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['missing_required'], [])
        cleared = self.edit(lead, custom_data={str(later.id): ''})                          # but it cannot be emptied again
        self.assertEqual(cleared.status_code, 400, cleared.content)
        self.assertEqual(self.stored(lead), {later.id: '9811100000'})

    def test_missing_from_a_stage_counts_only_once_the_lead_reaches_it(self):
        docs = self.field('Marksheet number')
        self.attach(docs, self.p2, required=True, required_from_stage=self.st2['Interested'])
        early = Lead.objects.create(name='Early', phone='9400000061', stage=self.st2['Enquiry'])
        late = Lead.objects.create(name='Late', phone='9400000062', stage=self.st2['Counselled'])
        c = self.as_user(self.admin)
        self.assertEqual(c.get(f'/api/leads/{early.id}/').json()['missing_required'], [])
        self.assertEqual([m['label'] for m in c.get(f'/api/leads/{late.id}/').json()['missing_required']], ['Marksheet number'])


class TypeRuleTests(FieldBase):
    def test_every_type_is_checked_and_stored_in_one_form(self):                            # TC18
        kinds = {t: self.field(f'F {t}', t, all_pipelines=True, **({'options': ['Yes', 'No']} if t == 'dropdown' else {}))
                 for t in ('number', 'currency', 'date', 'email', 'phone', 'checkbox', 'text', 'textarea')}
        bad = {'number': 'abc', 'currency': 'Rs 5', 'date': 'tomorrow', 'email': 'not-an-email', 'phone': '12', 'checkbox': 'maybe'}
        for kind, value in bad.items():
            r = self.new_lead(phone='9400000071', custom={kinds[kind].id: value})
            self.assertEqual(r.status_code, 400, (kind, r.content))
            self.assertIn(f'F {kind}', str(r.json()), kind)
        good = self.new_lead(phone='9400000072', custom={
            kinds['number'].id: '1,200.50', kinds['currency'].id: '99000', kinds['date'].id: '31/12/2026',
            kinds['email'].id: 'a@example.com', kinds['phone'].id: '98111 00000', kinds['checkbox'].id: True,
            kinds['text'].id: '  hello  ', kinds['textarea'].id: 'a long note'})
        self.assertEqual(good.status_code, 201, good.content)
        saved = self.stored(Lead.objects.get(pk=good.json()['id']))
        self.assertEqual(saved[kinds['number'].id], '1200.50')
        self.assertEqual(saved[kinds['date'].id], '2026-12-31')
        self.assertEqual(saved[kinds['checkbox'].id], 'true')
        self.assertEqual(saved[kinds['text'].id], 'hello')
        self.assertTrue(saved[kinds['phone'].id].endswith('9811100000'))

    def test_a_unique_field_refuses_a_second_lead_with_the_same_value(self):
        aadhaar = self.field('Aadhaar', all_pipelines=True, unique=True)
        first = self.new_lead(custom={aadhaar.id: 'ABC-1'})
        self.assertEqual(first.status_code, 201, first.content)
        again = self.new_lead(phone='9400000081', custom={aadhaar.id: 'abc-1'})              # same value, any capitals
        self.assertEqual(again.status_code, 400, again.content)
        self.assertIn('another lead already has this value', str(again.json()))
        lead = Lead.objects.get(pk=first.json()['id'])
        self.assertEqual(self.edit(lead, custom_data={str(aadhaar.id): 'ABC-1'}).status_code, 200)   # its own value is fine

    def test_an_old_value_that_no_longer_fits_is_left_alone_when_sent_back_unchanged(self):
        mode = self.field('Mode', 'dropdown', all_pipelines=True, options=['Online'])
        lead = self.make_lead('Old', '9400000091')
        LeadCustomFieldValue.objects.create(lead=lead, field=mode, value='Evening')          # saved before the choices existed
        self.assertEqual(self.edit(lead, company='X', custom_data={str(mode.id): 'Evening'}).status_code, 200)
        self.assertEqual(self.edit(lead, custom_data={str(mode.id): 'Weekend'}).status_code, 400)


class LibraryTests(FieldBase):
    def test_removing_a_field_from_a_pipeline_hides_it_and_keeps_the_values(self):         # TC20
        extra = self.field('Hostel needed', 'checkbox')
        link = self.attach(extra, self.p2)
        made = self.new_lead(pipeline=self.p2, custom={extra.id: 'yes'})
        lead = Lead.objects.get(pk=made.json()['id'])
        self.assertEqual(self.api(self.admin, 'delete', f'/api/pipeline-fields/{link.id}/').status_code, 204)
        shown = [r['label'] for r in self.as_user(self.admin).get(f'/api/pipelines/{self.p2.id}/fields/').json()]
        self.assertNotIn('Hostel needed', shown)
        self.assertEqual(self.stored(lead), {extra.id: 'true'})                              # kept
        back = self.api(self.admin, 'post', '/api/pipeline-fields/', {'pipeline_id': self.p2.id, 'field_id': extra.id})
        self.assertEqual(back.status_code, 201, back.content)
        self.assertIn('Hostel needed', [r['label'] for r in self.as_user(self.admin).get(f'/api/pipelines/{self.p2.id}/fields/').json()])
        again = self.as_user(self.admin).get(f'/api/leads/{lead.id}/').json()
        self.assertEqual([(v['field_label'], v['value']) for v in again['custom_values']], [('Hostel needed', 'true')])

    def test_a_field_with_values_is_archived_not_deleted(self):
        used = self.field('Used', all_pipelines=True)
        lead = self.make_lead('Has value', '9400000101')
        LeadCustomFieldValue.objects.create(lead=lead, field=used, value='x')
        r = self.api(self.admin, 'delete', f'/api/custom-fields/{used.id}/')
        self.assertEqual(r.status_code, 400, r.content)
        self.assertIn('Archive', str(r.json()))
        self.assertEqual(self.api(self.admin, 'patch', f'/api/custom-fields/{used.id}/', {'is_archived': True}).status_code, 200)
        shown = [x['label'] for x in self.as_user(self.admin).get(f'/api/pipelines/{self.p1.id}/fields/').json()]
        self.assertNotIn('Used', shown)
        self.assertEqual(LeadCustomFieldValue.objects.filter(field=used).count(), 1)
        unused = self.field('Unused', all_pipelines=True)
        self.assertEqual(self.api(self.admin, 'delete', f'/api/custom-fields/{unused.id}/').status_code, 204)

    def test_only_people_who_manage_fields_can_change_them(self):                            # TC23 (access)
        field = self.field('Locked')
        for user in (self.sales1, self.manager, self.marketer):
            self.assertEqual(self.api(user, 'post', '/api/custom-fields/', {'label': 'X', 'field_type': 'text'}).status_code, 403, user.username)
            self.assertEqual(self.api(user, 'post', '/api/pipeline-fields/', {'pipeline_id': self.p2.id, 'field_id': field.id}).status_code, 403)
            self.assertEqual(self.api(user, 'post', '/api/pipeline-fields/reorder/', {'pipeline_id': self.p2.id, 'ids': [1]}).status_code, 403)
        self.assertEqual(self.as_user(self.sales1).get('/api/pipeline-fields/').status_code, 200)       # reading is open

    def test_attach_rules_and_create_and_attach_in_one_step(self):
        everywhere = self.field('City', all_pipelines=True)
        r = self.api(self.admin, 'post', '/api/pipeline-fields/', {'pipeline_id': self.p2.id, 'field_id': everywhere.id})
        self.assertEqual(r.status_code, 400, r.content)                                      # already on every form
        made = self.api(self.admin, 'post', '/api/pipeline-fields/', {
            'pipeline_id': self.p2.id, 'new_field': {'label': 'Visa status', 'field_type': 'dropdown', 'options': ['Yes', 'No']},
            'required': True, 'required_from_stage_id': self.st2['Interested'].id, 'section': 'Travel'})
        self.assertEqual(made.status_code, 201, made.content)
        body = made.json()
        self.assertEqual((body['label'], body['required'], body['required_from_stage_name'], body['section']),
                         ('Visa status', True, 'Interested', 'Travel'))
        field = CustomField.objects.get(pk=body['field_id'])
        self.assertFalse(field.all_pipelines)
        self.assertEqual(self.api(self.admin, 'post', '/api/pipeline-fields/', {'pipeline_id': self.p2.id, 'field_id': field.id}).status_code, 400)
        wrong_stage = self.api(self.admin, 'patch', f'/api/pipeline-fields/{body["id"]}/', {'required_from_stage_id': self.st['S1'].id})
        self.assertEqual(wrong_stage.status_code, 400, wrong_stage.content)                  # a stage of another pipeline
        exit_stage = self.api(self.admin, 'patch', f'/api/pipeline-fields/{body["id"]}/', {'required_from_stage_id': self.st2['Diploma Lost'].id})
        self.assertEqual(exit_stage.status_code, 400, exit_stage.content)
        cleared = self.api(self.admin, 'patch', f'/api/pipeline-fields/{body["id"]}/', {'required': False})
        self.assertEqual((cleared.json()['required'], cleared.json()['required_from_stage_id']), (False, None))

    def test_reorder_and_the_stage_a_field_needs_cannot_be_deleted(self):
        a, b = self.field('A'), self.field('B')
        la, lb = self.attach(a, self.p2, order=1), self.attach(b, self.p2, order=2)
        r = self.api(self.admin, 'post', '/api/pipeline-fields/reorder/', {'pipeline_id': self.p2.id, 'ids': [lb.id, la.id]})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual([x['label'] for x in r.json()], ['B', 'A'])
        self.assertEqual(self.api(self.admin, 'post', '/api/pipeline-fields/reorder/', {'pipeline_id': self.p2.id, 'ids': [la.id, 99999]}).status_code, 400)
        la.required, la.required_from_stage = True, self.st2['Counselled']
        la.save()
        gone = self.api(self.admin, 'delete', f'/api/stages/{self.st2["Counselled"].id}/')
        self.assertEqual(gone.status_code, 400, gone.content)
        self.assertIn("'A'", str(gone.json()))
        self.assertTrue(LeadStageExists(self.st2['Counselled'].id))

    def test_narrowing_an_all_pipelines_field_keeps_it_where_it_has_values(self):
        city = self.field('City', all_pipelines=True)
        lead = self.make_lead('Has city', '9400000111')
        LeadCustomFieldValue.objects.create(lead=lead, field=city, value='Pune')
        r = self.api(self.admin, 'patch', f'/api/custom-fields/{city.id}/', {'all_pipelines': False})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual([p['name'] for p in r.json()['pipelines']], ['Admissions'])          # still on the pipeline that uses it
        self.assertEqual(r.json()['usage_count'], 1)
        self.assertIn('City', [x['label'] for x in self.as_user(self.admin).get(f'/api/pipelines/{self.p1.id}/fields/').json()])
        self.assertNotIn('City', [x['label'] for x in self.as_user(self.admin).get(f'/api/pipelines/{self.p2.id}/fields/').json()])


def LeadStageExists(pk):
    from .models import LeadStage
    return LeadStage.objects.filter(pk=pk).exists()


class CopyAndMoveTests(FieldBase):
    def test_copying_a_pipeline_copies_its_fields_and_where_they_are_required(self):
        docs = self.field('Marksheet number')
        plain = self.field('Hobby')
        self.attach(docs, self.p2, order=1, required=True, required_from_stage=self.st2['Counselled'], section='Papers')
        self.attach(plain, self.p2, order=2)
        r = self.api(self.admin, 'post', f'/api/pipelines/{self.p2.id}/copy/', {'name': 'Diploma 2027'})
        self.assertEqual(r.status_code, 201, r.content)
        new = Pipeline.objects.get(pk=r.json()['id'])
        links = list(PipelineField.objects.filter(pipeline=new).order_by('order'))
        self.assertEqual([(l.field.label, l.required, l.section) for l in links], [('Marksheet number', True, 'Papers'), ('Hobby', False, '')])
        self.assertEqual(links[0].required_from_stage.pipeline_ref_id, new.id)                # the copy's OWN Counselled stage
        self.assertEqual(links[0].required_from_stage.name, 'Counselled')
        self.assertEqual(PipelineField.objects.filter(pipeline=self.p2).count(), 2)           # the original is untouched
        self.assertEqual(PipelineField.objects.get(pipeline=self.p2, field=docs).required_from_stage_id, self.st2['Counselled'].id)

    def test_deleting_an_empty_pipeline_removes_its_field_links(self):
        field = self.field('Temp')
        self.attach(field, self.p2, required=True, required_from_stage=self.st2['Counselled'])
        self.assertEqual(self.api(self.admin, 'delete', f'/api/pipelines/{self.p2.id}/').status_code, 204)
        self.assertTrue(CustomField.objects.filter(pk=field.pk).exists())                     # the library keeps the field

    def test_moving_a_lead_keeps_every_value_and_names_the_new_empty_required_fields(self):  # TC22
        old_only = self.field('Hostel')
        needed = self.field('Visa number')
        self.attach(old_only, self.p1)
        self.attach(needed, self.p2, required=True)
        made = self.new_lead(custom={old_only.id: 'yes'})
        lead = Lead.objects.get(pk=made.json()['id'])
        r = self.change(self.admin, lead, pipeline_id=self.p2.id, reason='Switched course')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['missing_required'], [{'field_id': needed.id, 'label': 'Visa number'}])
        self.assertEqual(self.stored(lead), {old_only.id: 'true' if False else 'yes'})        # nothing was lost
        from .models import Activity
        self.assertTrue(Activity.objects.filter(lead=lead, note__contains='kept but hidden').exists())
        shown = [f['label'] for f in self.as_user(self.admin).get(f'/api/pipelines/{self.p2.id}/fields/').json()]
        self.assertNotIn('Hostel', shown)
        self.assertEqual(self.change(self.admin, lead, pipeline_id=self.p1.id, reason='Back again').status_code, 200)
        again = self.as_user(self.admin).get(f'/api/leads/{lead.id}/').json()
        self.assertEqual([v['value'] for v in again['custom_values']], ['yes'])               # visible again on the old pipeline

    def test_pipeline_health_mentions_dropdowns_without_choices(self):
        broken = self.field('Empty dropdown', 'dropdown')
        self.attach(broken, self.p2)
        messages = [m['message'] for m in self.as_user(self.admin).get(f'/api/pipelines/{self.p2.id}/health/').json()]
        self.assertTrue(any('Empty dropdown' in m and 'no choices' in m for m in messages), messages)


class ImportFieldTests(FieldBase):
    def preview(self, header, rows, **fields):
        return self.as_user(self.admin).post('/api/leads/import_file/', {'file': csv_file(rows, header=header), 'mode': 'preview', **fields}, format='multipart')

    def test_the_columns_offered_are_the_chosen_pipelines_fields(self):                      # TC21
        neet = self.field('NEET score', 'number')
        hostel = self.field('Hostel')
        self.attach(neet, self.p2, order=1)
        self.attach(hostel, self.p1, order=1)
        header = ['Student name', 'Phone number', 'Preferred course', 'Email', 'NEET score', 'Hostel']
        rows = [['Asha', '9800001001', 'Nursing', 'a@example.com', '540', 'yes']]
        r = self.preview(header, rows, pipeline_id=self.p2.id).json()
        labels = [t['label'] for t in r['targets']]
        self.assertIn('NEET score', labels)
        self.assertNotIn('Hostel', labels)
        self.assertEqual(r['other_pipeline_columns'], [{'column': 'Hostel', 'field': 'Hostel'}])
        self.assertEqual(r['pipeline_name'], 'Short Diploma')
        self.assertFalse(Lead.objects.filter(phone__endswith='9800001001').exists())          # a preview saves nothing
        p1 = self.preview(header, rows, pipeline_id=self.p1.id).json()
        self.assertEqual(p1['other_pipeline_columns'], [{'column': 'NEET score', 'field': 'NEET score'}])

    def test_a_required_field_without_a_column_is_flagged_and_nothing_is_saved(self):
        needed = self.field('Visa number')
        self.attach(needed, self.p2, required=True)
        header = ['Student name', 'Phone number', 'Preferred course', 'Email']
        r = self.preview(header, [['Asha', '9800001002', 'Nursing', 'a@example.com']], pipeline_id=self.p2.id).json()
        self.assertEqual(r['missing_columns'], ['Visa number'])
        done = self.as_user(self.admin).post('/api/leads/import_file/', {
            'file': csv_file([['Asha', '9800001002', 'Nursing', 'a@example.com']], header=header), 'mode': 'commit',
            'pipeline_id': self.p2.id}, format='multipart')
        self.assertEqual(done.json().get('created', 0), 0, done.content)
        self.assertFalse(Lead.objects.filter(phone__endswith='9800001002').exists())

    def test_rows_with_bad_values_are_reported_and_good_rows_are_saved(self):
        neet = self.field('NEET score', 'number', unique=True)
        self.attach(neet, self.p2, order=1, required=True)
        header = ['Student name', 'Phone number', 'Preferred course', 'Email', 'NEET score']
        rows = [['Good', '9800001003', 'Nursing', 'g@example.com', '540'],
                ['BadNumber', '9800001004', 'Nursing', 'b@example.com', 'five hundred'],
                ['Empty', '9800001005', 'Nursing', 'e@example.com', ''],
                ['SameScore', '9800001006', 'Nursing', 's@example.com', '540']]
        r = self.as_user(self.admin).post('/api/leads/import_file/', {
            'file': csv_file(rows, header=header), 'mode': 'commit', 'pipeline_id': self.p2.id}, format='multipart')
        self.assertEqual(r.status_code, 200, r.content)
        body = r.json()
        self.assertEqual(body['created'], 1, body)
        self.assertEqual(body['error_count'], 3, body)
        self.assertEqual(list(Lead.objects.filter(import_batch__isnull=False).values_list('name', flat=True)), ['Good'])
        self.assertEqual(self.stored(Lead.objects.get(name='Good')), {neet.id: '540'})

    def test_the_sheets_import_attaches_fields_it_creates_to_the_leads_pipeline(self):
        IntegrationSetting.objects.create(provider='sheets', is_connected=True, config_data={
            'import_token': 'tok', 'default_pipeline_id': self.p2.id})
        self.client.force_authenticate(None)
        r = self.client.post('/api/leads/sheet_import/', {'Name': 'Sheet Lead', 'Phone': '9333300001', 'District': 'Kollam'},
                             format='json', HTTP_X_IMPORT_TOKEN='tok')
        self.assertEqual(r.status_code, 201, r.content)
        lead = Lead.objects.get(name='Sheet Lead')
        self.assertEqual((lead.pipeline_id, lead.stage_id), (self.p2.id, self.st2['Enquiry'].id))
        field = CustomField.objects.get(name='district')
        self.assertFalse(field.all_pipelines)
        self.assertTrue(PipelineField.objects.filter(pipeline=self.p2, field=field).exists())
        self.assertFalse(PipelineField.objects.filter(pipeline=self.p1, field=field).exists())
        self.assertEqual(self.stored(lead), {field.id: 'Kollam'})


class ExportAndMigrationTests(FieldBase):
    def test_the_csv_export_carries_the_pipelines_fields(self):                              # TC23
        neet = self.field('NEET score', 'number')
        self.attach(neet, self.p2)
        made = self.new_lead(pipeline=self.p2, custom={neet.id: '540'})
        self.assertEqual(made.status_code, 201, made.content)
        self.make_lead('Other pipeline', '9400000121')
        text = self.as_user(self.admin).get(f'/api/leads/export_csv/?pipeline_id={self.p2.id}').content.decode()
        lines = text.strip().splitlines()
        self.assertTrue(lines[0].endswith('NEET score'), lines[0])
        self.assertTrue(lines[1].endswith('540'), lines[1])
        self.assertEqual(len(lines), 2)
        plain = self.as_user(self.admin).get('/api/leads/export_csv/').content.decode().splitlines()[0]
        self.assertNotIn('NEET score', plain)                                                 # no pipeline chosen: the old columns

    def test_the_lead_list_stays_cheap_with_fields(self):
        city = self.field('City', all_pipelines=True)
        req = self.field('Visa number')
        self.attach(req, self.p1, required=True)
        for i in range(12):
            lead = self.make_lead(f'Lead {i}', f'94000002{i:02d}')
            LeadCustomFieldValue.objects.create(lead=lead, field=city, value=str(i))
        client = self.as_user(self.admin)
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        with CaptureQueriesContext(connection) as few:
            client.get('/api/leads/?no_pagination=true')
        for i in range(12, 24):
            lead = self.make_lead(f'Lead {i}', f'94000002{i:02d}')
            LeadCustomFieldValue.objects.create(lead=lead, field=city, value=str(i))
        with CaptureQueriesContext(connection) as many:
            rows = client.get('/api/leads/?no_pagination=true').json()
        self.assertEqual(len(rows), 24)
        self.assertEqual(len(many), len(few))                                                 # no extra query per lead for fields

    def test_old_fields_start_as_all_pipelines_and_forms_do_not_change(self):               # TC24
        old = CustomField.objects.create(label='Legacy', name='legacy', field_type='text')   # made the old way: no new columns sent
        self.assertTrue(old.all_pipelines)
        for pipeline in (self.p1, self.p2):
            self.assertIn('Legacy', [f['label'] for f in self.as_user(self.sales1).get(f'/api/pipelines/{pipeline.id}/fields/').json()])
        r = self.api(self.admin, 'post', '/api/custom-fields/', {'label': 'Made today', 'field_type': 'text'})   # the old screen's call
        self.assertEqual(r.status_code, 201, r.content)
        self.assertTrue(r.json()['all_pipelines'])


class FieldMigrationTests(MigrationTestCase):
    """0048 and 0049: old fields become All pipelines, their never-enforced ticks are cleared, nothing is lost, reversible."""

    BEFORE = ('leads', '0047_pipeline_permission')
    AFTER = ('leads', '0049_pipeline_fields_reset_flags')

    def test_old_fields_stay_everywhere_with_their_values_and_the_forgotten_ticks_are_cleared(self):
        old = self.migrate([self.BEFORE])
        Field, Lead, Value = (old.get_model('leads', n) for n in ('CustomField', 'Lead', 'LeadCustomFieldValue'))
        Stage = old.get_model('leads', 'LeadStage')
        field = Field.objects.create(label='Old', name='old', field_type='dropdown', required=True, unique=True)
        lead = Lead.objects.create(name='L', phone='9500000001', stage=Stage.objects.create(name='S', order=1, kind='open'))
        Value.objects.create(lead=lead, field=field, value='kept')

        new = self.migrate([self.AFTER])
        field = new.get_model('leads', 'CustomField').objects.get(name='old')
        self.assertEqual((field.all_pipelines, field.is_archived, field.options, field.help_text), (True, False, [], ''))
        self.assertEqual((field.required, field.unique), (False, False))
        self.assertEqual(new.get_model('leads', 'LeadCustomFieldValue').objects.get().value, 'kept')

        back = self.migrate([self.BEFORE])
        self.assertEqual(back.get_model('leads', 'LeadCustomFieldValue').objects.count(), 1)
        again = self.migrate([self.AFTER])
        self.assertEqual(again.get_model('leads', 'CustomField').objects.count(), 1)
