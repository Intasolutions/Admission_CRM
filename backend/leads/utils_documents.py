"""Lead document uploads: validation rules and short-lived signed download links.

Documents are never served from a public /media/ URL by the API. The `file` value returned
for a document is a signed link to the download view that stays valid for
settings.DOCUMENT_URL_MAX_AGE seconds, so it can be opened with a plain <a href> / window.open
(no Authorization header) without making the files public.
"""
import os
from urllib.parse import urlencode

from django.conf import settings
from django.core import signing
from django.urls import reverse

SALT = 'leads.document-download'

# Evidence is screenshots, scanned documents and call recordings
ALLOWED_EXTENSIONS = {
    # documents
    '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv',
    # images / screenshots
    '.jpg', '.jpeg', '.jfif', '.png', '.webp', '.heic', '.gif',
    # call recordings (phone recorders commonly produce m4a, amr, 3gp, aac, opus)
    '.mp3', '.m4a', '.wav', '.ogg', '.oga', '.opus', '.aac', '.amr', '.3gp', '.webm',
    # video
    '.mp4', '.mov',
}
# What counts as proof for the stage / follow-up gate (BRD 4.3): a call recording or documentary
# proof. General uploads may be wider (above), but only these open the gate.
GATE_RECORDING_EXTENSIONS = {'.mp3', '.wav', '.m4a', '.ogg'}
GATE_PROOF_EXTENSIONS = {'.jpg', '.jpeg', '.png', '.pdf'}
GATE_EXTENSIONS = GATE_RECORDING_EXTENSIONS | GATE_PROOF_EXTENSIONS
# Certificates are student records, not proof of an interaction
NON_PROOF_CATEGORIES = ('cert_10th', 'cert_12th')

# Types a browser would execute or render as an active page
BLOCKED_CONTENT_TYPES = {
    'text/html', 'application/xhtml+xml', 'image/svg+xml', 'application/javascript',
    'text/javascript', 'application/x-msdownload', 'application/x-sh',
}
# Served inline (opened in the browser); anything else is downloaded as an attachment
INLINE_EXTENSIONS = {
    '.pdf', '.jpg', '.jpeg', '.jfif', '.png', '.webp', '.gif',
    '.mp3', '.m4a', '.wav', '.ogg', '.oga', '.opus', '.aac', '.webm', '.mp4', '.mov',
}


def extension_of(name):
    return os.path.splitext(name or '')[1].lower()


def max_upload_bytes():
    return int(getattr(settings, 'DOCUMENT_MAX_UPLOAD_MB', 20)) * 1024 * 1024


def sign_document(doc_id):
    return signing.TimestampSigner(salt=SALT).sign(str(doc_id))


def token_is_valid(doc_id, token):
    if not token:
        return False
    try:
        value = signing.TimestampSigner(salt=SALT).unsign(
            token, max_age=int(getattr(settings, 'DOCUMENT_URL_MAX_AGE', 3600)))
    except signing.BadSignature:  # also covers SignatureExpired
        return False
    return value == str(doc_id)


def document_url(doc, request=None):
    path = reverse('document-download', kwargs={'pk': doc.pk}) + '?' + urlencode({'token': sign_document(doc.pk)})
    return request.build_absolute_uri(path) if request is not None else path
