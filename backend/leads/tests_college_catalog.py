"""University, college photos and extra details, and the course fee table."""
import io

from django.core.files.uploadedfile import SimpleUploadedFile
from PIL import Image
from rest_framework.test import APIClient, APITestCase

from .models import College, CollegeImage, Course, University
from .tests import make_user


def picture(name='photo.jpg', size=(2400, 1200), fmt='JPEG'):
    out = io.BytesIO()
    Image.new('RGB', size, (200, 30, 30)).save(out, fmt)
    return SimpleUploadedFile(name, out.getvalue(), content_type=f'image/{fmt.lower()}')


class CollegeCatalogTests(APITestCase):
    def setUp(self):
        self.admin = make_user('cat_admin', 'admin')
        self.client.force_authenticate(self.admin)
        self.college = College.objects.create(name='Hill College', status='active')
        self.university = University.objects.create(name='State University', short_name='SU')

    def course(self, **extra):
        body = {'name': 'B.Sc Nursing', 'college': self.college.id, 'university': self.university.id, 'status': 'active',
                'duration_years': '2', 'fee_period': 'year', 'fee_total': '1',
                'fee_items': [{'name': 'Tuition', 'amounts': ['60000', '50000']},
                              {'name': 'Admission', 'amounts': ['10000', '']},
                              {'name': 'Hostel', 'amounts': ['40000', '40000'], 'optional': True}], **extra}
        return self.client.post('/api/courses/', body, format='json')

    def upload(self, kind='gallery', upload=None, college=None):
        return self.client.post('/api/college-images/', {'college': (college or self.college).id, 'kind': kind,
                                                        'image': upload or picture()}, format='multipart')

    def test_the_fee_table_sets_the_total_and_leaves_out_optional_items(self):
        made = self.course()
        self.assertEqual(made.status_code, 201, made.content)
        self.assertEqual(made.json()['fee_total'], '120000.00')
        self.assertEqual(made.json()['university_name'], 'State University')
        public = APIClient().get(f"/api/public/courses/{made.json()['slug']}/").json()
        self.assertEqual(public['university']['short_name'], 'SU')
        self.assertEqual(public['fee_table']['periods'], ['Year 1', 'Year 2'])
        self.assertEqual(public['fee_table']['period_totals'], ['70000.00', '50000.00'])
        self.assertEqual(public['fee_table']['total'], '120000.00')
        guide = self.client.get(f"/api/courses/{made.json()['id']}/guide/").json()
        self.assertEqual(guide['fee_table']['total'], '120000.00')
        self.assertIn('University: State University.', guide['whatsapp_text'])

    def test_a_typed_total_cannot_override_the_table_and_a_course_without_one_keeps_it(self):
        course = self.course().json()
        patched = self.client.patch(f"/api/courses/{course['id']}/", {'fee_total': '5'}, format='json')
        self.assertEqual(patched.json()['fee_total'], '120000.00')
        emptied = self.client.patch(f"/api/courses/{course['id']}/", {'fee_items': [], 'fee_total': '5'}, format='json')
        self.assertEqual((emptied.json()['fee_total'], emptied.json()['fee_items']), ('5.00', []))

    def test_shortening_the_course_never_drops_money_silently(self):
        course = self.course().json()
        response = self.client.patch(f"/api/courses/{course['id']}/", {'duration_years': '1'}, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Course.objects.get(pk=course['id']).fee_items.count(), 3)
        more = self.client.patch(f"/api/courses/{course['id']}/", {'fee_period': 'semester'}, format='json')
        self.assertEqual(len(more.json()['fee_items'][0]['amounts']), 4)

    def test_bad_amounts_and_names_are_refused(self):
        for items in ([{'name': '', 'amounts': ['1']}], [{'name': 'X', 'amounts': ['-1']}], [{'name': 'X', 'amounts': ['abc']}],
                      [{'name': 'X', 'amounts': ['NaN']}]):
            self.assertEqual(self.course(fee_items=items).status_code, 400, items)
        self.assertEqual(Course.objects.count(), 0)

    def test_university_names_are_unique_and_a_used_one_cannot_be_deleted(self):
        self.assertEqual(self.client.post('/api/universities/', {'name': 'state  university'}, format='json').status_code, 400)
        self.course()
        self.assertEqual(self.client.delete(f'/api/universities/{self.university.id}/').status_code, 400)
        self.assertEqual([u['name'] for u in APIClient().get('/api/public/universities/').json()], ['State University'])

    def test_pictures_are_checked_made_smaller_and_logo_replaces_logo(self):
        made = self.upload('logo')
        self.assertEqual(made.status_code, 201, made.content)
        stored = CollegeImage.objects.get()
        self.assertTrue(stored.image.name.endswith('.webp'))
        with stored.image.open('rb') as handle, Image.open(handle) as saved:
            self.assertEqual(saved.size, (500, 250))
        self.assertEqual(self.upload('logo').status_code, 201)
        self.assertEqual(CollegeImage.objects.filter(kind='logo').count(), 1)
        fake = SimpleUploadedFile('x.jpg', b'<html>not a picture</html>', content_type='image/jpeg')
        self.assertEqual(self.upload(upload=fake).status_code, 400)
        self.assertEqual(self.upload(upload=picture('a.gif', (10, 10), 'GIF')).status_code, 400)

    def test_the_gallery_holds_twelve(self):
        for _ in range(12):
            self.assertEqual(self.upload(upload=picture(size=(20, 20))).status_code, 201)
        self.assertEqual(self.upload(upload=picture(size=(20, 20))).status_code, 400)

    def test_photos_of_a_draft_college_need_the_staff_preview_link(self):
        draft = College.objects.create(name='Draft College')
        url = self.upload(college=draft).json()['url']
        visitor = APIClient()
        self.assertEqual(visitor.get(url.split('?')[0]).status_code, 404)
        self.assertEqual(visitor.get(url).status_code, 200)

    def test_contact_details_stay_off_the_website(self):
        self.client.patch(f'/api/colleges/{self.college.id}/', {'contact_person': 'Meera', 'contact_phone': '9876501234',
                          'facilities': 'Library\nLab', 'established_year': 1998}, format='json')
        self.upload('cover')
        response = APIClient().get(f'/api/public/colleges/{self.college.slug}/')
        self.assertNotIn(b'Meera', response.content)
        self.assertNotIn(b'9876501234', response.content)
        self.assertEqual(response.json()['facilities'], ['Library', 'Lab'])
        self.assertTrue(response.json()['cover'].startswith('/api/public/college-images/'))
