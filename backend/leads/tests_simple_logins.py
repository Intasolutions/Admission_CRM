"""The opt-in deploy step that renames the demo logins to position names."""
from django.contrib.auth.models import User
from django.test import TestCase

import deploy_boot


class SimpleLoginsTests(TestCase):
    def setUp(self):
        User.objects.create_user('admin', password='old-password-1')
        User.objects.create_user('rahul.sales', password='old-password-1')

    def test_off_without_the_setting(self):
        self.assertEqual(deploy_boot.simple_logins({}), [])
        self.assertTrue(User.objects.filter(username='rahul.sales').exists())

    def test_renames_once_and_keeps_later_passwords(self):
        env = {'SIMPLE_LOGINS_PASSWORD': 'Demo@12345'}
        self.assertEqual(sorted(deploy_boot.simple_logins(env)), ['admin', 'sales'])
        sales = User.objects.get(username='sales')
        self.assertTrue(sales.check_password('Demo@12345'))
        self.assertTrue(User.objects.get(username='admin').check_password('Demo@12345'))
        sales.set_password('changed-in-app-9')
        sales.save()
        self.assertEqual(deploy_boot.simple_logins(env), [])
        self.assertTrue(User.objects.get(username='sales').check_password('changed-in-app-9'))
