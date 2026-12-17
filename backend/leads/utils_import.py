"""Read lead spreadsheets (.csv and .xlsx) into plain rows, and guess the column mapping.

Used by the Admin bulk upload (preview first, nothing saved; then commit)."""
import csv
import io
import os
import re

MAX_FILE_BYTES = 10 * 1024 * 1024
ALLOWED_SUFFIXES = ('.csv', '.xlsx')

# The columns we understand. `required` ones must be present for a row to import (BRD 4.2).
TARGETS = [
    {'key': 'name', 'label': 'Student name', 'required': True},
    {'key': 'phone', 'label': 'Phone number', 'required': True},
    {'key': 'preferred_course', 'label': 'Preferred course', 'required': True},
    {'key': 'email', 'label': 'Email', 'required': False},
    {'key': 'place', 'label': 'Place', 'required': False},
    {'key': 'qualification', 'label': 'Qualification', 'required': False},
    {'key': 'age', 'label': 'Age', 'required': False},
    {'key': 'company', 'label': 'Company / school', 'required': False},
]
SYNONYMS = {
    'name': {'name', 'studentname', 'student', 'fullname', 'leadname', 'candidate'},
    'phone': {'phone', 'phonenumber', 'mobile', 'mobilenumber', 'contact', 'contactnumber', 'whatsapp', 'number'},
    'preferred_course': {'preferredcourse', 'course', 'coursename', 'interestedcourse', 'program', 'programme'},
    'email': {'email', 'emailid', 'emailaddress', 'mail'},
    'place': {'place', 'city', 'district', 'location', 'town'},
    'qualification': {'qualification', 'education', 'lastqualification'},
    'age': {'age'},
    'company': {'company', 'school', 'college', 'institute', 'organisation', 'organization'},
}


class FileProblem(ValueError):
    """The uploaded file cannot be read; the message is safe to show the user."""


def _norm_header(text):
    return re.sub(r'[^a-z0-9]', '', str(text or '').lower())


def _cell(value):
    if value is None:
        return ''
    if isinstance(value, float) and value.is_integer():
        value = int(value)  # Excel stores 9876543210 as a float
    return str(value).strip()


def read_rows(upload, max_rows):
    """Return ``(headers, rows)`` where each row is a dict header -> text."""
    name = getattr(upload, 'name', '') or ''
    suffix = os.path.splitext(name)[1].lower()
    if suffix not in ALLOWED_SUFFIXES:
        raise FileProblem('Upload a .csv or .xlsx file.')
    if upload.size > MAX_FILE_BYTES:
        raise FileProblem(f'The file is too large ({upload.size // (1024 * 1024)} MB). The limit is {MAX_FILE_BYTES // (1024 * 1024)} MB.')
    raw = upload.read()
    if suffix == '.csv':
        grid = _csv_grid(raw)
    else:
        grid = _xlsx_grid(raw, max_rows)
    grid = [row for row in grid if any(_cell(c) for c in row)]
    if not grid:
        raise FileProblem('The file is empty.')
    headers = [_cell(h) or f'Column {i + 1}' for i, h in enumerate(grid[0])]
    if len(set(headers)) != len(headers):  # keep duplicate headers addressable
        seen = {}
        for i, h in enumerate(headers):
            seen[h] = seen.get(h, 0) + 1
            if seen[h] > 1:
                headers[i] = f'{h} ({seen[h]})'
    body = grid[1:]
    if len(body) > max_rows:
        raise FileProblem(f'At most {max_rows} rows per upload. Split the file.')
    rows = [{h: _cell(row[i]) if i < len(row) else '' for i, h in enumerate(headers)} for row in body]
    return headers, rows


def _csv_grid(raw):
    try:
        text = raw.decode('utf-8-sig')
    except UnicodeDecodeError:
        text = raw.decode('latin-1')
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=',;\t')
    except csv.Error:
        dialect = csv.excel
    return list(csv.reader(io.StringIO(text), dialect))


def _xlsx_grid(raw, max_rows):
    try:
        from openpyxl import load_workbook
        workbook = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    except Exception:
        raise FileProblem('This does not look like a valid .xlsx file.')
    sheet = workbook.worksheets[0]
    grid = []
    for row in sheet.iter_rows(values_only=True):
        grid.append(list(row))
        if len(grid) > max_rows + 2:
            break
    workbook.close()
    return grid


def guess_mapping(headers, targets=None):
    """{target key: header} using common header names. Custom-field targets (not in SYNONYMS) match on their label."""
    mapping = {}
    taken = set()
    for target in (targets or TARGETS):
        names = SYNONYMS.get(target['key']) or {_norm_header(target['label'])}
        for header in headers:
            if header in taken:
                continue
            if _norm_header(header) in names:
                mapping[target['key']] = header
                taken.add(header)
                break
    return mapping


def apply_mapping(rows, mapping):
    """Rows keyed by target field instead of file headers."""
    out = []
    for row in rows:
        out.append({key: row.get(header, '') for key, header in mapping.items() if header})
    return out
