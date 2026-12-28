"""Phase 11: the Stage library (plan: docs/plan-stage-library.md).

A library entry (LibraryStage) is a stage that pipelines can take a copy of. A pipeline keeps its OWN copy (its own order,
forecast % and rules) and the copy remembers the entry (LeadStage.library_stage). So the library can say "used in 3 pipelines"
and update the copies together, but only when an Admin asks for it, after a preview, and never the type, team, order or
forecast % (those drive the business rules).

Everything here is plain Python over the models, so the one migration that fills the library from today's stages can use
`link_existing_stages` with its historical models.
"""
from django.db import transaction
from django.db.models import Count, F
from rest_framework.exceptions import ValidationError

from . import rbac
from .rbac import EXIT_KINDS

# What "Update pipelines" may change on a copy. The name is offered but not ticked by default (a pipeline often renames).
UPDATABLE_FIELDS = ('color', 'reason_required', 'partner_label', 'student_label', 'student_step', 'name')
FIELD_LABELS = {
    'color': 'Colour', 'partner_label': 'Words partners see', 'student_label': 'Words students see',
    'student_step': 'Student tracker step', 'name': 'Name', 'reason_required': 'Reason required',
}
# The three stages every pipeline needs (the rules use them): the library entries a new pipeline starts with
EXIT_DEFAULTS = {
    'lost': dict(name='Lost', color='#ef4444'),
    'next_intake': dict(name='Next Intake', color='#eab308'),
    'domestic': dict(name='Domestic', color='#0ea5e9'),
}


def name_key(name):
    return str(name or '').strip().lower()


def library_values(stage):
    """The library fields of a pipeline stage (used to put an existing stage into the library)."""
    return dict(name=str(stage.name).strip()[:100], color=stage.color, probability=stage.probability, is_final=stage.is_final,
                kind=stage.kind, team=stage.pipeline, partner_label=stage.partner_label, student_label=stage.student_label,
                student_step=stage.student_step,
                **({'reason_required': stage.reason_required} if hasattr(stage, 'reason_required') else {}))


def stage_values(library):
    """The fields a pipeline's copy gets from a library entry (not the order or the pipeline)."""
    return dict(name=library.name, color=library.color, probability=library.probability, is_final=library.is_final,
                kind=library.kind, pipeline=library.team, partner_label=library.partner_label,
                student_label=library.student_label, student_step=library.student_step,
                reason_required=library.reason_required, library_stage=library)


def link_existing_stages(LeadStage, LibraryStage):
    """Put every stage that is not linked yet into the library and link it. Stages with the same name, type and team (in any
    pipelines) share one library entry; everything else gets its own. Safe to run again. A second stage of the same kind in the
    SAME pipeline (a pipeline holds an entry once) stays unlinked. Returns (stages linked, entries made)."""
    entries = {(name_key(e.name), e.kind, e.team): e for e in LibraryStage.objects.order_by('id')}
    taken = set(LeadStage.objects.filter(library_stage__isnull=False).values_list('pipeline_ref_id', 'library_stage_id'))
    linked = made = 0
    for stage in LeadStage.objects.filter(library_stage__isnull=True).order_by('pipeline_ref_id', 'order', 'id'):
        key = (name_key(stage.name), stage.kind, stage.pipeline)
        if not key[0]:
            continue
        entry = entries.get(key)
        if entry is None:
            entry = entries[key] = LibraryStage.objects.create(**library_values(stage))
            made += 1
        if (stage.pipeline_ref_id, entry.id) in taken:
            continue
        taken.add((stage.pipeline_ref_id, entry.id))
        stage.library_stage = entry
        stage.save(update_fields=['library_stage'])
        linked += 1
    return linked, made


# ── Using the library (real models from here on) ─────────────────────────────

def models():
    from .models import LeadStage, LibraryStage
    return LeadStage, LibraryStage


def entry_exists(name, kind, team, exclude_id=None):
    _, LibraryStage = models()
    found = LibraryStage.objects.filter(name__iexact=str(name).strip(), kind=kind, team=team)
    return found.exclude(pk=exclude_id).exists() if exclude_id else found.exists()


def next_order(pipeline, kind):
    """Where a new stage of this type goes in the pipeline, making room for it. An open stage lands after the last open stage,
    another type before the Lost / Next Intake / Domestic stages, and an exit stage at the very end."""
    LeadStage, _ = models()
    rows = list(LeadStage.objects.filter(pipeline_ref=pipeline).values_list('order', 'kind'))
    if not rows:
        return 1
    if kind in EXIT_KINDS:
        return max(order for order, _ in rows) + 1
    anchors = [order for order, k in rows if k == 'open'] if kind == 'open' else []
    anchors = anchors or [order for order, k in rows if k not in EXIT_KINDS]
    position = (max(anchors) if anchors else 0) + 1
    LeadStage.objects.filter(pipeline_ref=pipeline, order__gte=position).update(order=F('order') + 1)
    return position


def check_room(pipeline, name, library=None):
    """The pipeline's stage names stay unique and one library entry goes in once."""
    LeadStage, _ = models()
    stages = LeadStage.objects.filter(pipeline_ref=pipeline)
    if library is not None and stages.filter(library_stage=library).exists():
        raise ValidationError({'library_stage_id': f"'{library.name}' is already in this pipeline."})
    if stages.filter(name__iexact=name.strip()).exists():
        raise ValidationError({'name': f"This pipeline already has a stage called '{name.strip()}'. Give the stage another name."})


def add_copy(pipeline, library, name=None, probability=None):
    """A copy of a library entry in this pipeline (the name and forecast % may be changed on the way)."""
    LeadStage, _ = models()
    if library.is_archived:
        raise ValidationError({'library_stage_id': f"'{library.name}' is archived in the library. Bring it back first."})
    values = stage_values(library)
    if name is not None and str(name).strip():
        values['name'] = str(name).strip()[:100]
    if probability not in (None, ''):
        try:
            values['probability'] = int(probability)
        except (TypeError, ValueError):
            raise ValidationError({'probability': 'Use a whole number from 0 to 100.'})
        if not 0 <= values['probability'] <= 100:
            raise ValidationError({'probability': 'Use a whole number from 0 to 100.'})
    check_room(pipeline, values['name'], library)
    with transaction.atomic():
        values['order'] = next_order(pipeline, values['kind'])
        return LeadStage.objects.create(pipeline_ref=pipeline, **values)


def exit_entries():
    """The library entries a new pipeline starts with: Lost, Next Intake and Domestic (the most used of each type; made when the
    library has none)."""
    _, LibraryStage = models()
    entries = []
    for kind, defaults in EXIT_DEFAULTS.items():
        entry = (LibraryStage.objects.filter(kind=kind, is_archived=False).annotate(used=Count('copies'))
                 .order_by('-used', 'id').first())
        if entry is None:
            entry = LibraryStage.objects.create(kind=kind, team='none', probability=0, is_final=True, **defaults)
        entries.append(entry)
    return entries


def start_with_exit_stages(pipeline):
    """Give a new pipeline its Lost, Next Intake and Domestic stages (linked to the library)."""
    for entry in exit_entries():
        add_copy(pipeline, entry)


def add_new(pipeline, values, save_to_library=True):
    """A brand-new stage typed in a pipeline (`values` = the checked stage fields). By default it is also put in the library, so
    the next pipeline can find it; a name the library already has (same type and team) is refused so nobody makes a twin."""
    LeadStage, LibraryStage = models()
    values = {k: v for k, v in values.items() if k not in ('pipeline_ref', 'order', 'library_stage')}
    stage = LeadStage(pipeline_ref=pipeline, **values)
    stage.name = str(stage.name or '').strip()[:100]
    check_room(pipeline, stage.name)
    with transaction.atomic():
        if save_to_library:
            if entry_exists(stage.name, stage.kind, stage.pipeline):
                raise ValidationError({'name': f"The Stage library already has '{stage.name}'. Search for it and add that one, "
                                               'or untick "Also keep it in the Stage library".'})
            stage.library_stage = LibraryStage.objects.create(**library_values(stage))
        stage.order = next_order(pipeline, stage.kind)
        stage.save()
    return stage


# ── Which copies look different, and updating them together ──────────────────

def field_value(obj, field):
    return obj.needs_reason if field == 'reason_required' else getattr(obj, field)


def differences(library, stage):
    """The fields on which a pipeline's copy no longer matches its library entry."""
    out = []
    for field in UPDATABLE_FIELDS:
        mine, theirs = field_value(stage, field), field_value(library, field)
        if isinstance(mine, str):
            mine, theirs = mine.strip(), str(theirs or '').strip()
        if mine != theirs:
            out.append(field)
    return out


def allowed_pipeline_ids(user):
    """None = every pipeline; else the ids this person may use."""
    return rbac.pipeline_ids(user)


def copies_of(library, user=None):
    """The library entry's copies, with the pipeline and the number of leads in each (only pipelines `user` may use)."""
    LeadStage, _ = models()
    queryset = LeadStage.objects.filter(library_stage=library).select_related('pipeline_ref').annotate(lead_total=Count('leads'))
    allowed = allowed_pipeline_ids(user) if user is not None else None
    if allowed is not None:
        queryset = queryset.filter(pipeline_ref_id__in=allowed)
    return queryset.order_by('pipeline_ref__order', 'pipeline_ref_id', 'id')


def preview_update(library, user):
    """What "Update pipelines" would change: one row per copy that differs. Nothing is changed."""
    rows, leads = [], 0
    for stage in copies_of(library, user):
        fields = differences(library, stage)
        if not fields:
            continue
        leads += stage.lead_total
        rows.append({
            'stage_id': stage.id, 'stage_name': stage.name, 'pipeline_id': stage.pipeline_ref_id,
            'pipeline_name': stage.pipeline_ref.name, 'lead_count': stage.lead_total,
            'changes': [{'field': f, 'label': FIELD_LABELS[f], 'from': field_value(stage, f), 'to': field_value(library, f),
                         'default_ticked': f != 'name'} for f in fields],
        })
    return {'library_stage_id': library.id, 'library_stage_name': library.name, 'copies': rows,
            'stages_to_change': len(rows), 'leads_in_those_stages': leads}


def apply_update(library, user, picks):
    """Update the ticked copies in one step (all or nothing). `picks` = [{"stage_id", "fields": [...]}, ...]. Only colour,
    words, student step and (when ticked) the name can change; never the type, team, order or forecast %."""
    LeadStage, _ = models()
    if not isinstance(picks, list) or not picks:
        raise ValidationError({'copies': 'Tick at least one stage to update.'})
    allowed = allowed_pipeline_ids(user)
    done = fields_changed = 0
    with transaction.atomic():
        for pick in picks:
            try:
                stage = LeadStage.objects.select_for_update().get(pk=pick.get('stage_id'), library_stage=library)
            except (LeadStage.DoesNotExist, AttributeError, TypeError, ValueError):
                raise ValidationError({'copies': 'One of the stages is not a copy of this library stage any more. Reload and try again.'})
            if allowed is not None and stage.pipeline_ref_id not in allowed:
                raise ValidationError({'copies': f"You do not have access to the pipeline '{stage.pipeline_ref.name}'."})
            wanted = pick.get('fields')
            if not isinstance(wanted, list) or any(f not in UPDATABLE_FIELDS for f in wanted):
                raise ValidationError({'copies': 'Only the colour, the words partners and students see, the student step and the name can be updated.'})
            changing = [f for f in wanted if f in differences(library, stage)]
            if not changing:
                continue
            if 'name' in changing and LeadStage.objects.filter(pipeline_ref_id=stage.pipeline_ref_id, name__iexact=library.name.strip()) \
                    .exclude(pk=stage.pk).exists():
                raise ValidationError({'copies': f"'{stage.pipeline_ref.name}' already has a stage called '{library.name}'."})
            for field in changing:
                setattr(stage, field, field_value(library, field))
            stage.save(update_fields=changing)
            done += 1
            fields_changed += len(changing)
    return {'updated_stages': done, 'updated_fields': fields_changed}
