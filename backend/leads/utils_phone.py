import re

EMPTY_VALUES = {'', 'none', 'null', 'na', 'n/a', 'nil', '-', '--', 'undefined'}
# Spreadsheet exports turn long numbers into e.g. "9.87654E+09", which loses digits
SCIENTIFIC_RE = re.compile(r'^[+-]?\d+(\.\d+)?[eE][+-]?\d+$')
MIN_DIGITS = 10
MAX_DIGITS = 15


class InvalidPhone(ValueError):
    pass


def normalize_phone(phone, strict=False):
    """
    Cleans and standardizes a phone / mobile number:
    - Empty string, 'None', 'null', 'na', etc. are returned as None
    - Extracts digits; an international '00' prefix is dropped
    - Standard Indian mobile numbers become 10 digits:
        '9876543210', '09876543210', '919876543210', '0919876543210' -> '9876543210'
    - Other numbers are returned as their digits

    With ``strict=True`` values that cannot be a real number (scientific notation from a
    spreadsheet, fewer than 10 or more than 15 digits) raise ``InvalidPhone`` instead of being
    stored in a corrupted form.
    """
    if phone is None:
        return None
    phone_str = str(phone).strip()
    if phone_str.lower() in EMPTY_VALUES:
        return None

    if SCIENTIFIC_RE.match(phone_str):
        if strict:
            raise InvalidPhone(f"'{phone_str}' looks like a number in scientific notation; digits were lost. Format the column as text and re-export.")
        return None

    digits = re.sub(r'\D', '', phone_str)
    if not digits:
        if strict:
            raise InvalidPhone(f"'{phone_str}' is not a phone number.")
        return None

    if digits.startswith('00') and len(digits) > 12:
        digits = digits[2:]

    if len(digits) == 11 and digits.startswith('0'):
        digits = digits[1:]
    elif len(digits) == 12 and digits.startswith('91'):
        digits = digits[2:]
    elif len(digits) == 13 and digits.startswith('091'):
        digits = digits[3:]

    if strict and not (MIN_DIGITS <= len(digits) <= MAX_DIGITS):
        raise InvalidPhone(f"'{phone_str}' must have between {MIN_DIGITS} and {MAX_DIGITS} digits.")
    return digits
