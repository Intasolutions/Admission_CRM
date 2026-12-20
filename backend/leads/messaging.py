"""Phase 8A foundation: automatic WhatsApp messages (plan: docs/plan-whatsapp-foundation.md).

Two messages exist: a welcome after a website inquiry, and a note when a lead enters a stage that has "words students see".
Everything is OFF until Admin switches it on (Settings > WhatsApp messages). A message only goes to a student who agreed
(`Lead.whatsapp_opt_in`). Every message, sent or not, is written to the MessageLog.

Two senders: PRACTICE mode (pretends to send; this is what tests and a first try use) and META (the WhatsApp Cloud API).
The Meta access token and phone-number id are SERVER SETTINGS, never stored in the database or shown on a screen:
    WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID   (and optionally WHATSAPP_API_VERSION, WHATSAPP_DEFAULT_COUNTRY_CODE)
A failed message never breaks the CRM: every entry point catches everything, and runs only after the change is saved.
The Meta sender is written from Meta's published API and is covered by tests that check the request it would send;
it has never been run against Meta itself.
"""
import json
import logging
import os
import re
import uuid
from collections import namedtuple
from urllib import error as urlerror
from urllib import request as urlrequest

from .models import Course, Lead, MessageLog, MessagingSettings

log = logging.getLogger(__name__)

TIMEOUT_SECONDS = 8
WELCOME_VALUES = ('name', 'course', 'fees')       # what the welcome wording may use, in the order a Meta template gets them
STAGE_VALUES = ('name', 'stage')
PLACEHOLDERS = {'welcome': WELCOME_VALUES, 'stage_update': STAGE_VALUES}
PLACEHOLDER = re.compile(r'\{(\w+)\}')
Result = namedtuple('Result', 'ok message_id error')


# ── wording ──────────────────────────────────────────────────────────────────

def unknown_placeholders(text, allowed):
    """Placeholders in `text` that the message cannot fill (so Admin is told when saving, not a student when reading)."""
    return sorted(set(PLACEHOLDER.findall(text or '')) - set(allowed))


def render(text, values):
    return PLACEHOLDER.sub(lambda match: str(values.get(match.group(1), match.group(0))), text or '')


def one_line(text, limit=1000):
    """WhatsApp template values may not hold line breaks or long runs of spaces."""
    return ' '.join(str(text or '').split())[:limit]


def fee_summary(course):
    """The fee words for the welcome message, from the Catalog."""
    structure = one_line(getattr(course, 'fee_structure', ''), 300) if course is not None else ''
    total = getattr(course, 'fee_total', None) if course is not None else None
    if total is None and not structure:
        return 'Our team will share the fee details with you.'
    parts = []
    if total is not None:
        parts.append(f'Total fee: \u20b9{total:,.0f}.')
    if structure:
        parts.append(f'Fee structure: {structure}')
    return ' '.join(parts)


def welcome_values(lead, course):
    course_words = 'our courses'
    if course is not None:
        college = getattr(course.college, 'name', '') if course.college_id else ''
        course_words = f'{course.name} at {college}' if college else course.name
    return {'name': one_line(lead.name, 100), 'course': one_line(course_words, 200), 'fees': fee_summary(course)}


# ── the two senders ──────────────────────────────────────────────────────────

def meta_credentials():
    token = os.environ.get('WHATSAPP_ACCESS_TOKEN', '').strip()
    number_id = os.environ.get('WHATSAPP_PHONE_NUMBER_ID', '').strip()
    return (token, number_id) if token and number_id else None


def meta_connected():
    return meta_credentials() is not None


def whatsapp_number(phone):
    """The phone as WhatsApp wants it: digits only, with the country code (a 10-digit number gets the default code, 91)."""
    digits = re.sub(r'\D', '', str(phone or ''))
    country = re.sub(r'\D', '', os.environ.get('WHATSAPP_DEFAULT_COUNTRY_CODE', '91')) or '91'
    if len(digits) == 10:
        return country + digits
    if len(digits) == 11 and digits.startswith('0'):
        return country + digits[1:]
    return digits


class PracticeProvider:
    """Pretends to send: nothing leaves the CRM. The words are in the log."""
    name = 'practice'

    def send(self, number, text, template='', language='en', params=()):
        return Result(True, f'practice-{uuid.uuid4().hex[:12]}', '')


class MetaProvider:
    """WhatsApp Cloud API: a business-started message must be an approved template, so the template name and its values are sent."""
    name = 'meta'

    @staticmethod
    def _refusal(error):
        """What Meta said, in a short line. Never includes the access token."""
        try:
            detail = json.loads(error.read().decode('utf-8', 'replace')).get('error', {})
            message = one_line(detail.get('message', ''), 150)
            code = detail.get('code')
            return f'WhatsApp refused it: {message}' + (f' (code {code})' if code else '')
        except Exception:  # noqa: BLE001 - the answer was not the usual shape
            return f'WhatsApp refused it (HTTP {getattr(error, "code", "?")}).'

    def request_for(self, number, template, language, params):
        """The request that would be sent (also what the tests look at): (url, headers, body)."""
        token, number_id = meta_credentials()
        version = os.environ.get('WHATSAPP_API_VERSION', 'v21.0').strip() or 'v21.0'
        body = {
            'messaging_product': 'whatsapp', 'to': number, 'type': 'template',
            'template': {'name': template, 'language': {'code': language or 'en'},
                         'components': [{'type': 'body', 'parameters': [{'type': 'text', 'text': one_line(p, 1000)} for p in params]}]},
        }
        return (f'https://graph.facebook.com/{version}/{number_id}/messages',
                {'Authorization': f'Bearer {token}', 'Content-Type': 'application/json'}, body)

    def send(self, number, text, template='', language='en', params=()):
        if not meta_connected():
            return Result(False, '', 'WhatsApp (Meta) is not connected on the server yet.')
        if not template:
            return Result(False, '', 'No approved message template name is set for this message.')
        url, headers, body = self.request_for(number, template, language, params)
        request = urlrequest.Request(url, data=json.dumps(body).encode('utf-8'), headers=headers, method='POST')
        try:
            with urlrequest.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
                answer = json.loads(response.read().decode('utf-8', 'replace') or '{}')
        except urlerror.HTTPError as error:
            return Result(False, '', self._refusal(error))
        except Exception as error:  # noqa: BLE001 - network down, timeout, a strange answer
            return Result(False, '', f'Could not reach WhatsApp ({type(error).__name__}).')
        sent = answer.get('messages') or []
        return Result(True, str(sent[0].get('id', '')) if sent and isinstance(sent[0], dict) else '', '')


def provider_for(config):
    return MetaProvider() if config.provider == 'meta' else PracticeProvider()


# ── delivering and logging ───────────────────────────────────────────────────

def settings_row():
    return MessagingSettings.objects.get_or_create(pk=1)[0]


def record(lead, event, config, number, text, status, detail='', message_id=''):
    return MessageLog.objects.create(lead=lead, event=event, provider=config.provider, to_phone=number[:20], body=(text or '')[:2000],
                                     status=status, detail=detail[:255], provider_message_id=message_id[:100])


def deliver(event, lead, config, text, template, params, require_opt_in=True, number=None):
    """Send one message (or log why not). Returns the MessageLog row."""
    number = number or whatsapp_number(lead.phone if lead else '')
    if require_opt_in and not lead.whatsapp_opt_in:
        return record(lead, event, config, number, text, 'skipped', 'The student has not agreed to WhatsApp messages.')
    if not number:
        return record(lead, event, config, number, text, 'skipped', 'The lead has no phone number.')
    if config.provider == 'meta' and not meta_connected():
        return record(lead, event, config, number, text, 'skipped', 'WhatsApp (Meta) is not connected on the server yet.')
    result = provider_for(config).send(number, text, template, config.meta_language, params)
    return record(lead, event, config, number, text, 'sent' if result.ok else 'failed', result.error, result.message_id)


def on_inquiry(lead_id, course_id=None):
    """The welcome after a website inquiry. Called after the lead is saved; never raises."""
    try:
        config = settings_row()
        if not (config.whatsapp_enabled and config.welcome_enabled):
            return None
        lead = Lead.objects.filter(pk=lead_id).first()
        if lead is None:
            return None
        course = Course.objects.select_related('college').filter(pk=course_id).first() if course_id else None
        values = welcome_values(lead, course)
        return deliver('welcome', lead, config, render(config.welcome_text, values), config.meta_welcome_template,
                       [values[key] for key in WELCOME_VALUES])
    except Exception:  # noqa: BLE001 - a message must never break the CRM
        log.exception('WhatsApp welcome message failed for lead %s', lead_id)
        return None


def on_stage_change(lead_id):
    """The note when a lead enters a stage that has "words students see". Called after the change is saved; never raises."""
    try:
        config = settings_row()
        if not (config.whatsapp_enabled and config.stage_updates_enabled):
            return None
        lead = Lead.objects.select_related('stage').filter(pk=lead_id).first()
        words = one_line(lead.stage.student_label, 100) if lead is not None and lead.stage is not None else ''
        if not words:
            return None
        values = {'name': one_line(lead.name, 100), 'stage': words}
        return deliver('stage_update', lead, config, render(config.stage_text, values), config.meta_stage_template,
                       [values[key] for key in STAGE_VALUES])
    except Exception:  # noqa: BLE001
        log.exception('WhatsApp stage message failed for lead %s', lead_id)
        return None


def send_test(phone, event='welcome'):
    """Admin's "send a test": a sample message to one number, whatever the switches and opt-in say. Returns the MessageLog row.
    Raises ValueError (with words for Admin) if the chosen sender cannot send."""
    config = settings_row()
    if config.provider == 'meta' and not meta_connected():
        raise ValueError('WhatsApp (Meta) is not connected on the server yet, so a real test cannot be sent. Use Practice mode, or add the server settings first.')
    number = whatsapp_number(phone)
    if event == 'stage_update':
        values = {'name': 'Test', 'stage': 'Application submitted'}
        text, template, keys = render(config.stage_text, values), config.meta_stage_template, STAGE_VALUES
    else:
        event = 'welcome'
        values = {'name': 'Test', 'course': 'a sample course', 'fees': 'Total fee: \u20b9100,000.'}
        text, template, keys = render(config.welcome_text, values), config.meta_welcome_template, WELCOME_VALUES
    return deliver('test', None, config, text, template, [values[key] for key in keys], require_opt_in=False, number=number)
