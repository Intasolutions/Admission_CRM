"""Pipelines: which pipeline a lead belongs to, its first and next stage, copying a pipeline, and the health check.

Naming (on purpose, see docs/PROGRESS.md "Phase 9"): in this codebase the OLD field `LeadStage.pipeline` is the TEAM
that works a stage ('sales' / 'paperwork' / 'none'); the real pipeline is the `Pipeline` model, reached through
`LeadStage.pipeline_ref`, `Lead.pipeline` and `Campaign.default_pipeline`.
"""
from django.db.models import Max, Q
from rest_framework.exceptions import ValidationError

from . import pipeline_fields, stage_library
from .models import Lead, LeadStage, Pipeline, default_pipeline_id
from .rbac import EXIT_KINDS

STAGE_COPY_FIELDS = ('name', 'color', 'order', 'is_final', 'probability', 'kind', 'pipeline',
                     'partner_label', 'student_label', 'student_step', 'reason_required')


def active_pipeline_or_error(pipeline, field='pipeline_id'):
    if not pipeline.is_active:
        raise ValidationError({field: f"Pipeline '{pipeline.name}' is archived. Choose an active pipeline."})
    return pipeline


def resolve_pipeline(explicit=None, campaign=None, course=None):
    """Which pipeline takes a new lead. First match wins: the one chosen on the form > the campaign's default >
    the course's pipeline (website inquiries) > the CRM's default pipeline. A match that is archived is skipped
    unless it was chosen explicitly (that is an error the caller reports)."""
    if explicit is not None:
        return active_pipeline_or_error(explicit)
    for source, attr in ((campaign, 'default_pipeline'), (course, 'pipeline')):
        pipeline = getattr(source, attr, None) if source is not None else None
        if pipeline is not None and pipeline.is_active:
            return pipeline
    return Pipeline.objects.get(pk=default_pipeline_id())


def campaign_pipeline(campaign):
    """The pipeline a campaign's leads live in (the CRM's default pipeline for an old campaign that names none)."""
    return campaign.default_pipeline or Pipeline.objects.get(pk=default_pipeline_id())


def _first_of(stages):
    """The first open stage worked by Sales (or by nobody in particular) of an ordered list of stages, else the very first."""
    # `s.pipeline` below is the old TEAM field of the stage
    return next((s for s in stages if s.kind == 'open' and s.pipeline in ('sales', 'none')), None) or (stages[0] if stages else None)


def first_stage(pipeline):
    """Where a new lead starts: the first open stage worked by Sales (or by nobody in particular), else the very first stage."""
    return _first_of(list(LeadStage.objects.filter(pipeline_ref=pipeline).order_by('order', 'id')))


def next_open_stage(stage):
    """The stage a lead may move to from `stage` in the normal way: the next stage of the same pipeline by order,
    skipping Lost / Next intake / Domestic (those are always reachable on their own). Gaps in the numbering
    do not matter."""
    if stage is None:
        return None
    after = Q(order__gt=stage.order) | Q(order=stage.order, id__gt=stage.id)
    return (LeadStage.objects.filter(after, pipeline_ref_id=stage.pipeline_ref_id)
            .exclude(kind__in=EXIT_KINDS).order_by('order', 'id').first())


def same_name(a, b):
    return a.strip().casefold() == b.strip().casefold()


def stage_for_move(old_stage, target_pipeline, stages=None):
    """A sensible landing stage in `target_pipeline` for a lead moved from `old_stage`: the same kind of exit stage
    for Lost / Next intake / Domestic; else the stage with the same name and kind (a pipeline made from the old stages
    keeps the names, so the lead stays where it was); else the first stage. `stages` = the target's stages in order,
    when the caller moves many leads and has them already."""
    if stages is None:
        stages = list(LeadStage.objects.filter(pipeline_ref=target_pipeline).order_by('order', 'id'))
    if old_stage is not None:
        if old_stage.kind in EXIT_KINDS:
            return next((s for s in stages if s.kind == old_stage.kind), None)
        match = next((s for s in stages if s.kind == old_stage.kind and same_name(s.name, old_stage.name)), None)
        if match is not None:
            return match
    return _first_of(stages)


def next_order():
    return (Pipeline.objects.aggregate(m=Max('order'))['m'] or 0) + 1


def chosen_stages(source, stages):
    """`stages` = [{"id": a stage of `source`, "name"?: new name} or {"library_id": a Stage library entry, "name"?}, ...] in the
    wanted order -> [(stage or library entry, name)]. Lost / Next intake / Domestic of `source` always come along (the rules
    need them), at the end. Needs at least one open stage. A library entry the source's stages already carry is not added twice."""
    from .models import LibraryStage
    source_stages = list(LeadStage.objects.filter(pipeline_ref=source).order_by('order', 'id'))
    by_id = {s.id: s for s in source_stages}
    if not isinstance(stages, list):
        raise ValidationError({'stages': 'Send the stages as a list.'})
    chosen, seen, seen_library = [], set(), set()
    for item in stages:
        raw_library = item.get('library_id') if isinstance(item, dict) else None
        if raw_library not in (None, ''):
            try:
                entry = LibraryStage.objects.get(pk=int(raw_library))
            except (LibraryStage.DoesNotExist, TypeError, ValueError):
                raise ValidationError({'stages': 'Choose stages of the Stage library only.'})
            if entry.is_archived:
                raise ValidationError({'stages': f"'{entry.name}' is archived in the Stage library."})
            if entry.id in seen_library:
                continue
            seen_library.add(entry.id)
            label = str(item.get('name') or entry.name).strip()[:100]
            chosen.append((entry, label or entry.name))
            continue
        raw = item.get('id') if isinstance(item, dict) else item
        try:
            stage = by_id.get(int(raw))
        except (TypeError, ValueError):
            stage = None
        if stage is None:
            raise ValidationError({'stages': f"Choose stages of '{source.name}' only."})
        if stage.id in seen:
            continue
        seen.add(stage.id)
        if stage.library_stage_id:
            seen_library.add(stage.library_stage_id)
        label = str((item.get('name') if isinstance(item, dict) else '') or stage.name).strip()[:100]
        chosen.append((stage, label or stage.name))
    chosen += [(s, s.name) for s in source_stages
               if s.kind in EXIT_KINDS and s.id not in seen and s.library_stage_id not in seen_library]
    if not any(s.kind == 'open' for s, _ in chosen):
        raise ValidationError({'stages': 'Tick at least one open stage, so new leads have somewhere to start.'})
    names = [label.casefold() for _, label in chosen]
    if len(set(names)) != len(names):
        raise ValidationError({'stages': 'Two stages have the same name. Give each stage its own name.'})
    return chosen


def copy_pipeline(source, name, description=None, stages=None):
    """A new pipeline that starts as a copy of `source`: same stages (types, teams, words for partners and students).
    Its fields (order, sections, required, required-from-stage) are copied too. `stages` (see chosen_stages) copies
    only the stages the owner ticked, in the order and with the names given."""
    picked = chosen_stages(source, stages) if stages is not None else None
    new = Pipeline.objects.create(name=name, description=source.description if description is None else description,
                                  order=next_order())
    mapping = {}
    if picked is None:
        picked = [(s, s.name) for s in LeadStage.objects.filter(pipeline_ref=source).order_by('order', 'id')]
        keep_order = True
    else:
        keep_order = False
    for position, (stage, label) in enumerate(picked, start=1):
        if isinstance(stage, LeadStage):
            values = {f: getattr(stage, f) for f in STAGE_COPY_FIELDS}
            values['library_stage_id'] = stage.library_stage_id     # the copy follows the same library entry as its source
        else:                                                       # a Stage library entry
            values = stage_library.stage_values(stage)
            values['order'] = position
        values['name'] = label
        if not keep_order:
            values['order'] = position
        copy = LeadStage.objects.create(pipeline_ref=new, **values)
        if isinstance(stage, LeadStage):
            mapping[stage.id] = copy
    pipeline_fields.copy_attachments(source, new, mapping)
    return new


def health(pipeline):
    """Plain-words warnings for the Pipelines settings screen. Level 'warning' = something will not work as expected."""
    stages = list(LeadStage.objects.filter(pipeline_ref=pipeline).order_by('order', 'id'))
    kinds = {s.kind for s in stages}
    teams = {s.pipeline for s in stages}      # the TEAM of each stage
    out = []

    def add(level, message):
        out.append({'level': level, 'message': message})

    if not stages:
        add('warning', 'This pipeline has no stages yet. Add at least one open stage so new leads have somewhere to start.')
        return out
    if 'open' not in kinds:
        add('warning', 'No open stage: new leads need an open stage to start in.')
    if 'lost' not in kinds:
        add('warning', 'No Lost stage, so a lead in this pipeline cannot be marked Lost.')
    if 'won' not in kinds:
        add('warning', 'No converted ("won") stage, so no commission is calculated for leads in this pipeline.')
    if 'closed' not in kinds:
        add('info', 'No "class started" (closed) stage, so a converted student cannot be marked as having started classes.')
    if 'paperwork' in teams and 'handoff' not in kinds:
        add('warning', 'Paperwork stages but no Handoff stage, so Sales cannot hand a lead over.')
    if 'handoff' in kinds and 'paperwork' not in teams:
        add('warning', 'A Handoff stage but no Paperwork stages after it.')
    # Leads and their campaign should share one pipeline; older leads may not (never blocked, only reported)
    elsewhere = (Lead.objects.filter(campaign__default_pipeline=pipeline).exclude(pipeline=pipeline).count())
    if elsewhere:
        add('info', f"{elsewhere} lead(s) of campaigns that use this pipeline are in another pipeline. "
                    "An Admin can fix them one by one with \"Move to another campaign\" on the lead page.")
    away = (Lead.objects.filter(pipeline=pipeline, campaign__isnull=False, campaign__default_pipeline__isnull=False)
            .exclude(campaign__default_pipeline=pipeline).count())
    if away:
        add('info', f"{away} lead(s) in this pipeline belong to a campaign that uses another pipeline.")
    return out + pipeline_fields.health(pipeline)
