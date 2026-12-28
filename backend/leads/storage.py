"""Where uploaded files live when the CRM is hosted without a disk of its own (free Render, see
docs/deploy-free-testing.md): on Cloudinary, as PRIVATE files.

Switched on by CLOUDINARY_URL (settings.py). Without it the CRM keeps using the local media folder.

Why private: the CRM never serves documents from a public address. The API hands out short-lived signed
links to /api/documents/<id>/download/, and Django streams the bytes after checking the signature. This
storage keeps that rule: every file is uploaded as a Cloudinary "authenticated" raw asset, which only a link
signed with the account's API secret can open, and `url()` returns nothing so no Cloudinary address can leak.
The download views call `file.open()`; here that fetches the bytes with a signed link made on the spot.

Limits worth knowing: the Cloudinary free plan accepts raw files up to 10 MB (set DOCUMENT_MAX_UPLOAD_MB=10);
the whole file is held in memory while it moves; there is no cheap "does it exist" call, so every new file
gets a random tail on its name (`get_available_name`) and `exists()` says no.
"""
import io
import logging
import posixpath
import urllib.error
import urllib.request
import uuid

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.core.files.base import ContentFile
from django.core.files.storage import Storage

log = logging.getLogger('leads')

RESOURCE_TYPE = 'raw'          # Cloudinary's bucket for files that are not images or video (pdf, docx, mp3 ...)
DELIVERY_TYPE = 'authenticated'  # only signed links open the file
TIMEOUT_SECONDS = 30


def _sdk():
    try:
        import cloudinary
        import cloudinary.uploader
        import cloudinary.utils
    except ImportError as error:  # pragma: no cover - requirements-local.txt installs it
        raise ImproperlyConfigured('The "cloudinary" package is not installed (pip install -r requirements-deploy.txt).') from error
    return cloudinary


class CloudinaryPrivateStorage(Storage):
    def __init__(self, folder=None):
        folder = getattr(settings, 'CLOUDINARY_FOLDER', '') if folder is None else folder
        self.folder = (folder or '').strip('/')

    def _public_id(self, name):
        name = name.replace('\\', '/').lstrip('/')
        return f'{self.folder}/{name}' if self.folder else name

    def _save(self, name, content):
        cloudinary = _sdk()
        content.seek(0)
        data = content.read()
        try:
            cloudinary.uploader.upload(
                io.BytesIO(data), public_id=self._public_id(name), filename=posixpath.basename(name),
                resource_type=RESOURCE_TYPE, type=DELIVERY_TYPE,
                overwrite=False, use_filename=False, unique_filename=False, timeout=TIMEOUT_SECONDS,
            )
        except Exception as error:
            log.warning('Cloudinary upload failed for %s: %s', name, error)
            raise OSError(f'Could not store the file on Cloudinary: {error}') from error
        return name

    def _open(self, name, mode='rb'):
        if mode != 'rb':
            raise ValueError('Files on Cloudinary storage can only be read.')
        cloudinary = _sdk()
        url, _ = cloudinary.utils.cloudinary_url(
            self._public_id(name), resource_type=RESOURCE_TYPE, type=DELIVERY_TYPE, sign_url=True, secure=True)
        request = urllib.request.Request(url, headers={'User-Agent': 'admission-crm'})
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
                data = response.read()
        except urllib.error.HTTPError as error:
            if error.code == 404:
                raise FileNotFoundError(name) from error
            # 401 usually means Cloudinary blocks this kind of file (see docs/deploy-free-testing.md)
            log.warning('Cloudinary answered %s when opening %s', error.code, name)
            raise OSError(f'Cloudinary answered {error.code} for {name}') from error
        except (urllib.error.URLError, TimeoutError) as error:
            log.warning('Cloudinary could not be reached while opening %s: %s', name, error)
            raise OSError(f'Cloudinary could not be reached: {error}') from error
        return ContentFile(data, name=name)

    def delete(self, name):
        """Best effort, like deleting a missing local file: it runs after a database commit and must not raise."""
        try:
            _sdk().uploader.destroy(self._public_id(name), resource_type=RESOURCE_TYPE, type=DELIVERY_TYPE, invalidate=True)
        except Exception as error:  # noqa: BLE001
            log.warning('Cloudinary could not delete %s: %s', name, error)

    def get_available_name(self, name, max_length=None):
        """Every stored file gets a fresh random tail, so two uploads can never share a Cloudinary file
        (brochures keep their own file name, so "brochure.pdf" twice would otherwise be one file)."""
        root, ext = posixpath.splitext(name.replace('\\', '/'))
        token = '_' + uuid.uuid4().hex[:8]
        if max_length is not None:
            root = root[:max(0, max_length - len(ext) - len(token))]
        return f'{root}{token}{ext}'

    def exists(self, name):
        return False  # uniqueness comes from get_available_name; there is no cheap existence check

    def url(self, name):
        return ''  # private on purpose: files are served only through the CRM's signed download links


class CloudinaryPublicImageStorage(CloudinaryPrivateStorage):
    """College photos only. Unlike everything else these are public, so the website loads them straight from
    Cloudinary's own servers. Never use this for documents."""

    def _image_id(self, name):
        return posixpath.splitext(self._public_id(name))[0]

    def _save(self, name, content):
        cloudinary = _sdk()
        content.seek(0)
        try:
            cloudinary.uploader.upload(
                io.BytesIO(content.read()), public_id=self._image_id(name), resource_type='image', type='upload',
                overwrite=False, use_filename=False, unique_filename=False, timeout=TIMEOUT_SECONDS,
            )
        except Exception as error:
            log.warning('Cloudinary upload failed for %s: %s', name, error)
            raise OSError(f'Could not store the image on Cloudinary: {error}') from error
        return name

    def delete(self, name):
        try:
            _sdk().uploader.destroy(self._image_id(name), resource_type='image', type='upload', invalidate=True)
        except Exception as error:  # noqa: BLE001 - best effort, like the private storage
            log.warning('Cloudinary could not delete %s: %s', name, error)

    def url(self, name):
        url, _ = _sdk().utils.cloudinary_url(self._image_id(name), format='webp', resource_type='image', type='upload', secure=True)
        return url


def public_image_storage():
    """Cloudinary's public images when the CRM keeps its files there, else the same storage as everything else."""
    from django.core.files.storage import default_storage
    if settings.STORAGES['default']['BACKEND'] == 'leads.storage.CloudinaryPrivateStorage':
        return CloudinaryPublicImageStorage()
    return default_storage
