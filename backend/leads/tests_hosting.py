"""Hosting support (docs/deploy-free-testing.md): the Neon database address and the private Cloudinary file storage.

No test here talks to Neon or Cloudinary. The storage tests replace the three network calls (upload, delete,
download) with an in-memory fake; the signed links are still made by the real Cloudinary package, so a wrong
option name or a link that is not private fails here.
"""
import json
import urllib.error
from importlib.util import find_spec
from unittest import skipUnless
from unittest.mock import patch

from django.core.exceptions import ImproperlyConfigured
from django.core.files.base import ContentFile
from django.test import SimpleTestCase, override_settings
from rest_framework.test import APIClient

from core.deploy_config import database_from_url
from .tests_catalog_website import PDF, CatalogBase
from .tests import CRMTestCase

HAS_CLOUDINARY = find_spec('cloudinary') is not None
CLOUD_STORAGES = {
    'default': {'BACKEND': 'leads.storage.CloudinaryPrivateStorage'},
    'staticfiles': {'BACKEND': 'django.contrib.staticfiles.storage.StaticFilesStorage'},
}
NEON_DIRECT = 'postgresql://neondb_owner:p%40ss%2Fword@ep-cool-123.us-west-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require'


class DatabaseUrlTests(SimpleTestCase):
    def test_a_neon_address_becomes_a_django_database(self):
        db = database_from_url(NEON_DIRECT)
        self.assertEqual(db['ENGINE'], 'django.db.backends.postgresql')
        self.assertEqual((db['NAME'], db['USER'], db['HOST'], db['PORT']),
                         ('neondb', 'neondb_owner', 'ep-cool-123.us-west-2.aws.neon.tech', '5432'))
        self.assertEqual(db['PASSWORD'], 'p@ss/word')                                          # %-codes are decoded
        self.assertEqual(db['OPTIONS'], {'sslmode': 'require', 'channel_binding': 'require'})   # passed to the driver as written
        self.assertFalse(db['DISABLE_SERVER_SIDE_CURSORS'])

    def test_the_pooled_address_turns_server_side_cursors_off(self):
        db = database_from_url(NEON_DIRECT.replace('ep-cool-123', 'ep-cool-123-pooler'))
        self.assertTrue(db['DISABLE_SERVER_SIDE_CURSORS'])

    def test_port_scheme_and_connection_age(self):
        db = database_from_url('postgres://u:p@db.example.com:6543/app', conn_max_age=60)
        self.assertEqual((db['PORT'], db['CONN_MAX_AGE'], db['OPTIONS']), ('6543', 60, {}))
        self.assertTrue(db['CONN_HEALTH_CHECKS'])                                              # stale connections are checked first

    def test_bad_addresses_are_refused_without_repeating_the_password(self):
        for bad in ('mysql://u:secret-pw@h/db', 'postgresql://u:secret-pw@/db', 'postgresql://u:secret-pw@h',
                    'postgresql://u:secret-pw@h:notaport/db', '', 'not a url'):
            with self.assertRaises(ImproperlyConfigured, msg=bad) as caught:
                database_from_url(bad)
            self.assertNotIn('secret-pw', str(caught.exception))


class FakeCloud:
    """Stands in for Cloudinary: keeps uploads in a dict and answers signed-link downloads from it."""

    class Response:
        def __init__(self, data):
            self.data = data

        def read(self):
            return self.data

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    def __init__(self):
        self.files, self.uploads, self.destroyed, self.opened = {}, [], [], []
        self.broken_status = None  # set to e.g. 401 to make every download fail with that status

    def upload(self, file, **options):
        self.files[options['public_id']] = file.read()
        self.uploads.append(options)
        return {'public_id': options['public_id']}

    def destroy(self, public_id, **options):
        self.destroyed.append((public_id, options))
        self.files.pop(public_id, None)

    def urlopen(self, request, timeout=None):
        url = request.full_url
        self.opened.append(url)
        if self.broken_status:
            raise urllib.error.HTTPError(url, self.broken_status, 'broken', {}, None)
        for public_id, data in self.files.items():
            if url.endswith('/' + public_id):
                return self.Response(data)
        raise urllib.error.HTTPError(url, 404, 'Not Found', {}, None)


class FakeCloudMixin:
    """Gives a test a fake Cloudinary account (real SDK, fake network)."""

    def use_fake_cloud(self):
        import cloudinary
        config = cloudinary.config()
        before = {key: getattr(config, key, None) for key in ('cloud_name', 'api_key', 'api_secret')}
        cloudinary.config(cloud_name='democloud', api_key='123456789', api_secret='test-secret')
        self.addCleanup(lambda: cloudinary.config(**before))
        self.cloud = FakeCloud()
        for target, fake in (('cloudinary.uploader.upload', self.cloud.upload), ('cloudinary.uploader.destroy', self.cloud.destroy),
                             ('urllib.request.urlopen', self.cloud.urlopen)):
            patcher = patch(target, fake)
            patcher.start()
            self.addCleanup(patcher.stop)


@skipUnless(HAS_CLOUDINARY, 'needs the cloudinary package (requirements-local.txt)')
class CloudinaryStorageTests(FakeCloudMixin, SimpleTestCase):
    def setUp(self):
        from .storage import CloudinaryPrivateStorage
        self.use_fake_cloud()
        self.storage = CloudinaryPrivateStorage(folder='crm-test')

    def test_files_go_up_as_private_raw_files_inside_the_folder(self):
        name = self.storage.save('lead_documents/abc.pdf', ContentFile(b'hello'))
        self.assertRegex(name, r'^lead_documents/abc_[0-9a-f]{8}\.pdf$')                      # unique tail, same folder and extension
        (options,) = self.cloud.uploads
        self.assertEqual((options['resource_type'], options['type']), ('raw', 'authenticated'))   # nobody can open it without a signed link
        self.assertEqual(options['public_id'], f'crm-test/{name}')
        self.assertEqual(self.cloud.files[f'crm-test/{name}'], b'hello')

    def test_the_same_file_name_twice_never_shares_a_file(self):                              # brochures keep their own file name
        first = self.storage.save('brochures/prospectus.pdf', ContentFile(b'one'))
        second = self.storage.save('brochures/prospectus.pdf', ContentFile(b'two'))
        self.assertNotEqual(first, second)
        self.assertEqual(self.storage.open(first).read(), b'one')
        self.assertEqual(self.storage.open(second).read(), b'two')

    def test_long_names_are_cut_to_fit_the_column(self):
        name = self.storage.get_available_name('brochures/' + 'x' * 200 + '.pdf', max_length=100)
        self.assertLessEqual(len(name), 100)
        self.assertTrue(name.endswith('.pdf'))

    def test_opening_uses_a_link_only_the_account_can_sign(self):
        name = self.storage.save('lead_documents/doc.pdf', ContentFile(b'%PDF-1.4'))
        self.assertEqual(self.storage.open(name).read(), b'%PDF-1.4')
        (url,) = self.cloud.opened
        self.assertTrue(url.startswith('https://res.cloudinary.com/democloud/raw/authenticated/s--'), url)   # signed, private, raw
        self.assertTrue(url.endswith(f'/crm-test/{name}'), url)

    def test_a_missing_file_is_file_not_found_so_the_views_answer_404(self):
        with self.assertRaises(FileNotFoundError):
            self.storage.open('lead_documents/never-uploaded.pdf')

    def test_a_blocked_or_unreachable_cloudinary_is_an_oserror_not_a_missing_file(self):
        name = self.storage.save('lead_documents/doc.pdf', ContentFile(b'x'))
        self.cloud.broken_status = 401                                                          # e.g. PDF delivery not allowed on the account
        with self.assertRaises(OSError) as caught:
            self.storage.open(name)
        self.assertNotIsInstance(caught.exception, FileNotFoundError)

    def test_a_failed_upload_is_reported(self):
        with patch('cloudinary.uploader.upload', side_effect=RuntimeError('Invalid API key')):
            with self.assertRaises(OSError) as caught:
                self.storage.save('lead_documents/doc.pdf', ContentFile(b'x'))
        self.assertIn('Invalid API key', str(caught.exception))

    def test_files_can_only_be_read_not_written_through_open(self):
        with self.assertRaises(ValueError):
            self.storage.open('lead_documents/doc.pdf', 'wb')

    def test_delete_removes_the_file_and_never_raises(self):
        name = self.storage.save('lead_documents/doc.pdf', ContentFile(b'x'))
        self.storage.delete(name)
        self.assertEqual(self.cloud.destroyed[0][0], f'crm-test/{name}')
        self.assertEqual(self.cloud.destroyed[0][1]['type'], 'authenticated')
        with patch('cloudinary.uploader.destroy', side_effect=RuntimeError('timeout')):
            self.storage.delete(name)                                                           # runs after a commit: must not raise

    def test_there_is_no_public_address(self):
        self.assertEqual(self.storage.url('lead_documents/doc.pdf'), '')


@skipUnless(HAS_CLOUDINARY, 'needs the cloudinary package (requirements-local.txt)')
class CloudinaryThroughTheApiTests(FakeCloudMixin, CRMTestCase):
    """The real upload, download and delete endpoints, with Cloudinary as the disk."""

    def setUp(self):
        self.use_fake_cloud()
        override = override_settings(STORAGES=CLOUD_STORAGES)
        override.enable()
        self.addCleanup(override.disable)

    def test_a_document_lives_on_cloudinary_and_is_served_only_by_the_crm(self):
        lead = self.make_lead()
        r = self.upload(self.admin, lead)
        self.assertEqual(r.status_code, 201, r.content)
        (public_id,) = self.cloud.files
        self.assertRegex(public_id, r'^admission-crm/lead_documents/[0-9a-f]{32}_[0-9a-f]{8}\.png$')
        link = r.json()['file']
        self.assertIn('/api/documents/', link)
        self.assertNotIn('cloudinary', link)                                                    # the browser never sees a Cloudinary address
        self.assertNotIn('cloudinary', json.dumps(r.json()))
        d = APIClient().get(link)                                                               # the signed link needs no login, like before
        self.assertEqual(d.status_code, 200)
        self.assertEqual(b''.join(d.streaming_content), b'fake-bytes')
        self.assertEqual(APIClient().get(link.split('?')[0] + '?token=wrong').status_code, 403)   # a bad signature still gets nothing

    def test_a_file_missing_from_cloudinary_is_a_404_not_a_crash(self):
        r = self.upload(self.admin, self.make_lead())
        self.cloud.files.clear()
        self.assertEqual(APIClient().get(r.json()['file']).status_code, 404)

    def test_deleting_the_document_deletes_the_cloudinary_file(self):
        r = self.upload(self.admin, self.make_lead())
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.as_user(self.admin).delete(f"/api/documents/{r.json()['id']}/").status_code, 204)
        self.assertEqual(self.cloud.files, {})
        self.assertEqual(len(self.cloud.destroyed), 1)


@skipUnless(HAS_CLOUDINARY, 'needs the cloudinary package (requirements-local.txt)')
class CloudinaryBrochureTests(FakeCloudMixin, CatalogBase):
    def setUp(self):
        super().setUp()
        self.use_fake_cloud()
        override = override_settings(STORAGES=CLOUD_STORAGES)
        override.enable()
        self.addCleanup(override.disable)

    def upload_brochure(self, title, content):
        from django.core.files.uploadedfile import SimpleUploadedFile
        data = {'title': title, 'course': self.course.id, 'file': SimpleUploadedFile('brochure.pdf', content)}
        return self.as_user(self.admin).post('/api/brochures/', data, format='multipart')

    def test_two_brochures_with_the_same_file_name_keep_their_own_content(self):
        one, two = self.upload_brochure('One', PDF + b'1'), self.upload_brochure('Two', PDF + b'2')
        self.assertEqual((one.status_code, two.status_code), (201, 201))
        self.assertEqual(len(self.cloud.files), 2)
        public = APIClient()
        for response, expected in ((one, PDF + b'1'), (two, PDF + b'2')):
            d = public.get(f"/api/public/brochures/{response.json()['id']}/download/")
            self.assertEqual(d.status_code, 200)
            self.assertEqual(b''.join(d.streaming_content), expected)


class HostedBuildGuardTests(SimpleTestCase):
    """deploy_boot.check_hosted_settings: a Render build must not finish on a throw-away database."""

    @staticmethod
    def fake_settings(debug=False, engine='django.db.backends.postgresql', storage='leads.storage.CloudinaryPrivateStorage'):
        from types import SimpleNamespace
        return SimpleNamespace(DEBUG=debug, DATABASES={'default': {'ENGINE': engine}}, STORAGES={'default': {'BACKEND': storage}})

    @staticmethod
    def guard():
        import deploy_boot
        return deploy_boot.check_hosted_settings

    def test_nothing_is_checked_outside_render(self):
        self.guard()(self.fake_settings(debug=True, engine='django.db.backends.sqlite3'), {})

    def test_a_complete_render_setup_passes_quietly(self):
        self.guard()(self.fake_settings(), {'RENDER': 'true'})

    def test_render_without_a_hosted_database_stops_the_build(self):
        with self.assertRaises(SystemExit) as stop:
            self.guard()(self.fake_settings(engine='django.db.backends.sqlite3'), {'RENDER': 'true'})
        self.assertIn('DATABASE_URL', str(stop.exception))

    def test_render_with_debug_on_stops_the_build_and_says_why(self):
        with self.assertRaises(SystemExit) as stop:
            self.guard()(self.fake_settings(debug=True, engine='django.db.backends.sqlite3'), {'RENDER': 'true'})
        self.assertIn('DJANGO_DEBUG', str(stop.exception))

    def test_render_without_cloudinary_only_warns(self):
        import io
        from contextlib import redirect_stdout
        out = io.StringIO()
        with redirect_stdout(out):
            self.guard()(self.fake_settings(storage='django.core.files.storage.FileSystemStorage'), {'RENDER': 'true'})
        self.assertIn('CLOUDINARY_URL', out.getvalue())


class EnsureAdminTests(CRMTestCase):
    """deploy_boot.ensure_admin: a known Admin login for a database that already has users."""

    @staticmethod
    def ensure(environ):
        import deploy_boot
        return deploy_boot.ensure_admin(environ)

    def test_it_creates_an_admin_with_the_admin_role(self):
        from django.contrib.auth.models import User
        self.assertTrue(self.ensure({'SEED_ADMIN_USERNAME': 'demoadmin', 'SEED_ADMIN_PASSWORD': 'Str0ng-pass-99'}))
        user = User.objects.get(username='demoadmin')
        self.assertTrue(user.is_superuser)
        self.assertEqual(user.profile.role.key, 'admin')
        client = APIClient()
        login = client.post('/api/token/', {'username': 'demoadmin', 'password': 'Str0ng-pass-99'}, format='json')
        self.assertEqual(login.status_code, 200)

    def test_an_existing_user_is_never_changed(self):
        from django.contrib.auth.models import User
        before = User.objects.get(username=self.admin.username).password
        result = self.ensure({'SEED_ADMIN_USERNAME': self.admin.username.upper(), 'SEED_ADMIN_PASSWORD': 'Other-pass-12345'})
        self.assertFalse(result)
        self.assertEqual(User.objects.get(username=self.admin.username).password, before)

    def test_a_repeat_deploy_does_nothing(self):
        from django.contrib.auth.models import User
        env = {'SEED_ADMIN_USERNAME': 'demoadmin', 'SEED_ADMIN_PASSWORD': 'Str0ng-pass-99'}
        self.ensure(env)
        count = User.objects.count()
        self.assertFalse(self.ensure(env))
        self.assertEqual(User.objects.count(), count)

    def test_nothing_happens_without_both_values(self):
        from django.contrib.auth.models import User
        count = User.objects.count()
        for env in ({}, {'SEED_ADMIN_USERNAME': 'demoadmin'}, {'SEED_ADMIN_PASSWORD': 'Str0ng-pass-99'},
                    {'SEED_ADMIN_USERNAME': '  ', 'SEED_ADMIN_PASSWORD': 'Str0ng-pass-99'}):
            self.assertIsNone(self.ensure(env))
        self.assertEqual(User.objects.count(), count)


class PasswordGuardTests(SimpleTestCase):
    """deploy_boot.check_passwords: a weak DEMO_PASSWORD must stop the build at the start, not at the end."""

    @staticmethod
    def check(environ):
        import deploy_boot
        return deploy_boot.check_passwords(environ)

    def test_a_common_demo_password_stops_the_build_and_names_the_variable(self):
        with self.assertRaises(SystemExit) as stop:
            self.check({'SEED_DEMO_DATA': 'true', 'DEMO_PASSWORD': 'password123'})
        self.assertIn('DEMO_PASSWORD', str(stop.exception))
        self.assertIn('common', str(stop.exception))

    def test_the_built_in_demo_password_and_a_strong_one_pass(self):
        self.check({'SEED_DEMO_DATA': 'true', 'DEMO_PASSWORD': 'Demo@12345'})
        self.check({'SEED_DEMO_DATA': 'true', 'DEMO_PASSWORD': 'Str0ng-pass-99'})

    def test_the_demo_password_is_ignored_when_demo_data_is_off(self):
        self.check({'DEMO_PASSWORD': '123'})

    def test_a_weak_extra_admin_password_stops_the_build(self):
        with self.assertRaises(SystemExit) as stop:
            self.check({'SEED_ADMIN_USERNAME': 'demoadmin', 'SEED_ADMIN_PASSWORD': '12345678'})
        self.assertIn('SEED_ADMIN_PASSWORD', str(stop.exception))

    def test_the_admin_password_alone_is_not_checked(self):
        self.check({'SEED_ADMIN_PASSWORD': 'admin123'})


class BootOrderTests(CRMTestCase):
    """deploy_boot.main: the extra Admin survives a failure in the demo step; the demo step still rolls back whole."""

    ENV = {'SEED_DEMO_DATA': 'true', 'DEMO_PASSWORD': 'Str0ng-Demo-Pass-7',
           'SEED_ADMIN_USERNAME': 'demoadmin', 'SEED_ADMIN_PASSWORD': 'Str0ng-Admin-Pass-7'}

    def test_a_failing_demo_step_keeps_the_new_admin_and_leaves_no_demo_people(self):
        import os
        import deploy_boot
        from django.contrib.auth.models import User

        def fail_halfway():
            User.objects.create_user('half.made', password='x')      # something the demo step had already written
            raise RuntimeError('boom')

        with patch.dict(os.environ, self.ENV), override_settings(SECURE_SSL_REDIRECT=True), \
                patch.object(deploy_boot.seed_demo_data, 'run', side_effect=fail_halfway):
            with self.assertRaises(RuntimeError):
                deploy_boot.main()
        self.assertTrue(User.objects.filter(username='demoadmin').exists())
        self.assertFalse(User.objects.filter(username='half.made').exists())
