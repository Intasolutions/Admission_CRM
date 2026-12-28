import { expect, test } from '@playwright/test';
import { client, loginUI, uniq } from './helpers';

// A real 1x1 PNG
const photo = { name: 'campus.png', mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') };

test.describe('college details', () => {
  test('Admin adds a university, a fee table and a photo, and the website shows them', async ({ page }) => {
    const admin = await client('admin');
    const collegeName = uniq('Valley College ');
    const college = (await admin.post('colleges/', { name: collegeName, city: 'Kochi', status: 'active' })).body;
    const university = uniq('Delta University ');
    const courseName = uniq('B.Com ');

    await loginUI(page, 'admin');
    await page.goto('/settings/catalog');
    await page.getByRole('tab', { name: 'Universities' }).click();
    await page.getByLabel('University name *').fill(university);
    await page.getByRole('button', { name: 'Add university' }).click();
    await expect(page.getByText('University added')).toBeVisible();

    await page.getByRole('tab', { name: 'Colleges' }).click();
    await page.getByRole('button', { name: `Edit ${collegeName}` }).click();
    await page.getByRole('tab', { name: 'Photos' }).click();
    await page.getByLabel('Upload cover photo').setInputFiles(photo);
    await expect(page.getByRole('img', { name: 'Cover photo 1' })).toBeVisible();

    await page.getByRole('tab', { name: 'Courses' }).last().click();
    await page.getByRole('button', { name: 'Add a course to this college' }).click();
    await page.getByLabel('Course name *').fill(courseName);
    await page.getByLabel('University', { exact: true }).selectOption({ label: university });
    await page.getByLabel('Number of years (for the fee table)').fill('2');
    await page.getByRole('button', { name: 'Add fee item' }).click();
    await page.getByLabel('Fee item 1', { exact: true }).fill('Tuition');
    await page.getByLabel('Item 1 Year 1').fill('40000');
    await page.getByLabel('Item 1 Year 2').fill('45000');
    await expect(page.getByText('Course total: ₹85,000')).toBeVisible();
    await page.getByLabel('Show on the website?').selectOption('active');
    await page.getByRole('button', { name: 'Save course' }).click();
    await expect(page.getByText('Course added')).toBeVisible();

    await page.goto(`/site/colleges/${college.slug}`);
    await expect(page.getByRole('img', { name: `${collegeName} campus` })).toBeVisible();
    await expect(page.getByText(university)).toBeVisible();
    await page.getByRole('link', { name: courseName }).click();
    const fees = page.getByRole('table', { name: 'Fees' });
    await expect(fees).toContainText('Year 2');
    await expect(fees).toContainText('₹45,000');
    await expect(page.getByText('Course total ₹85,000')).toBeVisible();
    await admin.dispose();
  });
});
