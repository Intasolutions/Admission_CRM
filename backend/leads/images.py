"""Checks an uploaded picture and re-saves it smaller as WebP (which also drops camera and location data)."""
import io

from django.core.files.base import ContentFile
from PIL import Image, ImageOps, UnidentifiedImageError
from rest_framework.exceptions import ValidationError

MAX_BYTES = 5 * 1024 * 1024
MAX_PIXELS = 40_000_000                                   # refuses "decompression bombs" before they are unpacked
LONGEST_SIDE = {'logo': 500, 'cover': 1600, 'gallery': 1200}


def _bad(message):
    return ValidationError({'image': message})


def prepare_image(upload, kind):
    if upload.size > MAX_BYTES:
        raise _bad('The picture is larger than 5 MB.')
    try:
        picture = Image.open(upload)
        if picture.format not in ('JPEG', 'PNG', 'WEBP'):
            raise _bad('Use a JPG, PNG or WebP picture.')
        if picture.width * picture.height > MAX_PIXELS:
            raise _bad('The picture has too many pixels. Use one up to about 6000 x 6000.')
        picture = ImageOps.exif_transpose(picture)         # phone photos keep their right way up
        picture = picture.convert('RGBA' if picture.mode in ('RGBA', 'LA', 'P') else 'RGB')
        side = LONGEST_SIDE[kind]
        picture.thumbnail((side, side))
        out = io.BytesIO()
        picture.save(out, 'WEBP', quality=82)
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, Image.DecompressionBombError) as error:
        raise _bad('This does not look like a real picture.') from error
    return ContentFile(out.getvalue(), name=f'{kind}.webp')
