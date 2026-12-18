"""Fields per pipeline (docs/plan-multiple-pipelines.md, section 4A).

One library of fields (`CustomField`). A field marked "All pipelines" is on every lead form; any other field is attached to
the pipelines that use it (`PipelineField`), where it can be required, or required from a stage.

This module is the single place that decides which fields a lead may carry and what a valid value is, so the staff form,
the lead page, bulk upload and every other entry point follow the same rules, and the server (not the screen) enforces them.
"""
import datetime
from collections import namedtuple
from decimal import Decimal, InvalidOperation

from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email
from rest_framework.exceptions import ValidationError

from .models import CustomField, LeadCustomFieldValue, PipelineField
from .rbac import EXIT_KINDS
from .utils_phone import InvalidPhone, normalize_phone

# One field as one pipeline sees it. `source` is 'all' (an All-pipelines field) or 'pipeline' (attached).
Spec = namedtuple('Spec', 'field link required from_stage section order source')

TRUE_WORDS = {'true', '1', 'yes', 'y', 'on'}
FALSE_WORDS = {'false', '0', 'no', 'n', 'off'}
MAX_TEXT, MAX_TEXTAREA = 1000, 10000


def specs_for(pipeline_id, cache=None):
    """The fields a lead of this pipeline can carry, in form order: All-pipelines fields first, then the attached ones.
    Archived fields are left out. `cache` (a dict) keeps the answer for the length of a request or an import."""
    if cache is not None and pipeline_id in cache:
        return cache[pipeline_id]
    specs = [Spec(f, None, f.required, None, '', 0, 'all')
             for f in CustomField.objects.filter(all_pipelines=True, is_archived=False).order_by('id')]
    links = (PipelineField.objects.filter(pipeline_id=pipeline_id, field__all_pipelines=False, field__is_archived=False)
             .select_related('field', 'required_from_stage').order_by('order', 'id'))
    specs += [Spec(link.field, link, link.required, link.required_from_stage if link.required else None,
                   link.section, link.order, 'pipeline') for link in links]
    if cache is not None:
        cache[pipeline_id] = specs
    return specs


def next_link_order(pipeline_id):
    from django.db.models import Max
    return (PipelineField.objects.filter(pipeline_id=pipeline_id).aggregate(m=Max('order'))['m'] or 0) + 1


def spec_payload(spec):
    field, link, stage = spec.field, spec.link, spec.from_stage
    return {
        'id': field.id, 'link_id': link.id if link else None, 'label': field.label, 'name': field.name,
        'field_type': field.field_type, 'options': field.options or [], 'help_text': field.help_text,
        'unique': field.unique, 'default_value': field.default_value, 'required': spec.required,
        'required_from_stage': stage.id if stage else None, 'required_from_stage_name': stage.name if stage else None,
        'section': spec.section, 'order': spec.order, 'source': spec.source,
        'on_website': bool(link and link.on_website),
    }


def clean_value(field, raw):
    """The value as it is stored (a string), or ValueError with a plain message. Empty input gives ''."""
    if raw is None:
        return ''
    text = ('true' if raw else 'false') if isinstance(raw, bool) else str(raw).strip()
    if text == '':
        return ''
    kind = field.field_type
    if kind == 'checkbox':
        word = text.lower()
        if word in TRUE_WORDS:
            return 'true'
        if word in FALSE_WORDS:
            return 'false'
        raise ValueError('Choose yes or no.')
    if kind in ('number', 'currency'):
        compact = text.replace(',', '').replace(' ', '')
        try:
            number = Decimal(compact)
        except InvalidOperation:
            raise ValueError('Enter a number (digits and a decimal point only).')
        if not number.is_finite() or abs(number) >= Decimal('1e15'):
            raise ValueError('Enter a number (digits and a decimal point only).')
        return format(number, 'f')
    if kind == 'date':
        for pattern in ('%Y-%m-%d', '%d/%m/%Y', '%d-%m-%Y'):
            try:
                return datetime.datetime.strptime(text, pattern).date().isoformat()
            except ValueError:
                continue
        raise ValueError('Enter a date like 2027-06-30.')
    if kind == 'email':
        try:
            validate_email(text)
        except DjangoValidationError:
            raise ValueError('Enter a valid e-mail address.')
        return text
    if kind == 'phone':
        try:
            phone = normalize_phone(text, strict=True)
        except InvalidPhone as exc:
            raise ValueError(str(exc))
        if not phone:
            raise ValueError('Enter a valid phone number.')
        return phone
    if kind == 'dropdown':
        options = [str(o) for o in (field.options or [])]
        for option in options:
            if option.lower() == text.lower():
                return option
        raise ValueError(f"Choose one of: {', '.join(options)}." if options else 'This dropdown has no choices yet.')
    if len(text) > (MAX_TEXTAREA if kind == 'textarea' else MAX_TEXT):
        raise ValueError('This is too long.')
    return text


def stage_position(stage):
    return (stage.order, stage.id)


def validate_custom_values(*, pipeline_id, incoming, instance=None, stage=None, creating=False, stage_changed=False,
                           skip_stage_rules=False, cache=None):
    """Check what a form (or an import row) sends for custom fields and return what to save: {field id: text}, where ''
    means "clear it". Raises a DRF ValidationError shaped {'custom_data': {field id: message}}.

    - Only fields of the lead's pipeline are accepted (a stored value echoed back unchanged is quietly ignored).
    - Types, dropdown choices and "unique" are enforced.
    - Required: on creation, and when an edit would clear an existing value. Old leads that simply lack a newly required
      field are NOT blocked when something unrelated is edited (they show up in `missing_required`).
    - "Required from stage X": checked when the lead enters X or a later stage (not for Lost / Next intake / Domestic),
      and skipped for people who may skip stage rules.
    """
    specs = specs_for(pipeline_id, cache)
    by_id = {spec.field.id: spec for spec in specs}
    incoming = incoming or {}
    stored = {}
    if instance is not None:
        stored = {v.field_id: (v.value or '') for v in instance.custom_values.all()}
    errors, cleaned = {}, {}

    for field_id, raw in incoming.items():
        if raw is None:
            continue                                       # not sent
        spec = by_id.get(field_id)
        unchanged = field_id in stored and (raw if isinstance(raw, str) else str(raw)).strip() == stored[field_id]
        if spec is None:
            if unchanged:
                continue
            found = CustomField.objects.filter(pk=field_id).values_list('label', flat=True).first()
            errors[field_id] = f"'{found or field_id}' is not on this lead's pipeline form."
            continue
        try:
            value = clean_value(spec.field, raw)
        except ValueError as exc:
            if unchanged:
                continue                                   # an old value that no longer fits the rules is left alone
            errors[field_id] = f'{spec.field.label}: {exc}'
            continue
        if instance is not None and value == stored.get(field_id, ''):
            continue
        if value and spec.field.unique:
            clash = LeadCustomFieldValue.objects.filter(field_id=field_id, value__iexact=value)
            if instance is not None:
                clash = clash.exclude(lead_id=instance.pk)
            if clash.exists():
                errors[field_id] = f'{spec.field.label}: another lead already has this value.'
                continue
        cleaned[field_id] = value

    final = {**stored, **cleaned}
    for spec in specs:
        field = spec.field
        fid = field.id
        if creating and not final.get(fid) and fid not in incoming and field.default_value:
            try:
                default = clean_value(field, field.default_value)
            except ValueError:
                default = ''
            if default:
                cleaned[fid] = final[fid] = default
        if not spec.required or final.get(fid) or fid in errors:
            continue
        clearing = fid in cleaned and bool(stored.get(fid))
        if spec.from_stage is None:
            if creating or clearing:
                errors[fid] = f'{field.label} is required.'
        elif (creating or stage_changed or clearing) and stage is not None and not skip_stage_rules \
                and stage.kind not in EXIT_KINDS and stage_position(stage) >= stage_position(spec.from_stage):
            errors[fid] = f"{field.label} is required before a lead can enter '{spec.from_stage.name}'."

    if errors:
        raise ValidationError({'custom_data': {str(k): v for k, v in errors.items()}})
    return cleaned


def missing_required(lead, cache=None):
    """Required fields this lead has no value for (the "missing" marker). A field required from a stage counts once the
    lead has reached that stage."""
    specs = specs_for(lead.pipeline_id, cache)
    if not any(spec.required for spec in specs):
        return []
    have = {v.field_id for v in lead.custom_values.all() if (v.value or '').strip()}
    stage, out = lead.stage, []
    for spec in specs:
        if not spec.required or spec.field.id in have:
            continue
        if spec.from_stage is not None and (
                stage is None or stage.kind in EXIT_KINDS or stage_position(stage) < stage_position(spec.from_stage)):
            continue
        out.append({'field_id': spec.field.id, 'label': spec.field.label})
    return out


def website_specs(pipeline_id):
    return [spec for spec in specs_for(pipeline_id) if spec.link is not None and spec.link.on_website]


def website_questions(pipeline_id):
    """What the public inquiry form may ask for a course of this pipeline. Only what a visitor needs to fill it in."""
    return [{'id': spec.field.id, 'label': spec.field.label, 'type': spec.field.field_type, 'options': spec.field.options or [],
             'help_text': spec.field.help_text, 'required': bool(spec.required and spec.from_stage is None)}
            for spec in website_specs(pipeline_id)]


def validate_website_answers(pipeline_id, answers):
    """The visitor's answers: {field id: text}. Same type / choice / unique rules as the staff form. Only fields marked
    "ask on the website" are read (anything else sent is ignored); required fields not asked on the website never block."""
    if answers in (None, ''):
        answers = {}
    if not isinstance(answers, dict):
        raise ValidationError({'answers': 'Send the answers as an object.'})
    cleaned, errors = {}, {}
    for spec in website_specs(pipeline_id):
        field = spec.field
        raw = answers.get(str(field.id), answers.get(field.id))
        try:
            value = clean_value(field, raw)
        except ValueError as exc:
            errors[str(field.id)] = f'{field.label}: {exc}'
            continue
        if not value:
            if spec.required and spec.from_stage is None:
                errors[str(field.id)] = f'{field.label} is required.'
            continue
        if field.unique and LeadCustomFieldValue.objects.filter(field=field, value__iexact=value).exists():
            errors[str(field.id)] = f'{field.label}: this value is already registered with us.'
            continue
        cleaned[field.id] = value
    if errors:
        raise ValidationError({'answers': errors})
    return cleaned


def copy_attachments(source, new, mapping):
    """Give a copied pipeline the same fields, in the same order, with the same requirements. `mapping` is
    {old stage id: new stage} so "required from stage" points at the copy's own stage."""
    for link in PipelineField.objects.filter(pipeline=source).order_by('order', 'id'):
        target = mapping.get(link.required_from_stage_id)
        # "required from a stage" whose stage was not copied (a pipeline made from some of the stages) becomes optional
        required = link.required and not (link.required_from_stage_id and target is None)
        PipelineField.objects.create(
            pipeline=new, field_id=link.field_id, order=link.order, section=link.section, required=required,
            required_from_stage=target, on_website=link.on_website)


def health(pipeline):
    """Plain-words notes about this pipeline's fields, added to the pipeline's health check."""
    out = []
    links = list(PipelineField.objects.filter(pipeline=pipeline).select_related('field', 'required_from_stage'))
    fields = [link.field for link in links] + list(CustomField.objects.filter(all_pipelines=True, is_archived=False))
    for field in fields:
        if field.field_type == 'dropdown' and not field.options and not field.is_archived:
            out.append({'level': 'warning', 'message': f"The dropdown '{field.label}' has no choices yet, so nobody can pick a value."})
    for link in links:
        if link.field.is_archived:
            out.append({'level': 'info', 'message': f"'{link.field.label}' is archived, so it is hidden on this pipeline's form."})
        if link.required and link.required_from_stage_id and link.required_from_stage.kind in EXIT_KINDS:
            out.append({'level': 'info', 'message': f"'{link.field.label}' is required from '{link.required_from_stage.name}', "
                                                    "but a Lost / Next intake / Domestic stage never blocks a lead."})
    return out
