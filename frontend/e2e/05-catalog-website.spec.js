// Phase 4: Admin manages colleges/courses/brochures; the public website shows them at once; visitors ask questions.
import { test, expect } from '@playwright/test';
import { loginUI, client, uniq, phone, pdf } from './helpers.js';

const college = uniq('Aster College ');
const course = uniq('Nursing ');
const course2 = uniq('Pharmacy ');
const brochureTitle = uniq('Prospectus ');
const visitorPhone = phone();

async function openCatalog(page, tab) {
  await loginUI(page, 'admin');
  await page.goto('/settings/catalog');
  if (tab) await page.getByRole('tab', { name: tab }).click();
}

test.describe.configure({ mode: 'serial' });

test.describe('Admin builds the catalog (UI)', () => {
  test('a draft college is hidden; publishing it shows it on the website at once', async ({ page, browser }) => {
    await openCatalog(page);
    await page.getByRole('button', { name: 'Add college' }).click();
    await page.getByLabel('College name *').fill(college);
    await page.getByLabel('City').fill('Pune');
    await page.getByLabel('Accreditation').fill('NAAC A');
    await page.getByLabel('Description').fill('A friendly campus.');
    await page.getByRole('button', { name: 'Save college' }).click();
    await expect(page.getByText('College added')).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(college) })).toContainText('Draft');

    const visitor = await (await browser.newContext()).newPage();
    await visitor.goto('/site/colleges');
    await expect(visitor.getByRole('heading', { name: 'Colleges' })).toBeVisible();
    await expect(visitor.getByText(college)).toHaveCount(0);                       // still a draft

    await page.getByRole('button', { name: `Edit ${college}` }).click();
    await page.getByLabel('Show on the website?').selectOption('active');
    await page.getByRole('button', { name: 'Save college' }).click();
    await expect(page.getByText('College saved')).toBeVisible();

    await visitor.reload();
    await expect(visitor.getByRole('link', { name: college })).toBeVisible();
  });

  test('add two courses with fees; one gets an intake', async ({ page }) => {
    await openCatalog(page, 'Courses');
    for (const [name, fee] of [[course, '150000'], [course2, '90000']]) {
      await page.getByRole('button', { name: 'Add course' }).click();
      await page.getByLabel('Course name *').fill(name);
      await page.getByLabel('College', { exact: true }).selectOption({ label: college });
      await page.getByLabel('Duration').fill('4 years');
      await page.getByLabel('Total fee (₹)').fill(fee);
      await page.getByLabel('Eligibility').fill('12th with Science');
      await page.getByLabel('Show on the website?').selectOption('active');
      await page.getByRole('button', { name: 'Save course' }).click();
      await expect(page.getByText('Course added').first()).toBeVisible();
    }
    await page.getByRole('button', { name: `Edit ${course}` }).click();
    await page.getByLabel('Intake name').fill('September 2027');
    await page.getByRole('button', { name: 'Add intake' }).click();
    await expect(page.getByText('September 2027')).toBeVisible();
  });

  test('a course cannot be published without a college', async ({ page }) => {
    await openCatalog(page, 'Courses');
    await page.getByRole('button', { name: 'Add course' }).click();
    await page.getByLabel('Course name *').fill(uniq('Orphan '));
    await page.getByLabel('Show on the website?').selectOption('active');
    await page.getByRole('button', { name: 'Save course' }).click();
    await expect(page.getByText(/college/i).first()).toBeVisible();
  });

  test('upload a brochure: a PDF works, a renamed program is refused', async ({ page }) => {
    await openCatalog(page, 'Brochures');
    await page.getByLabel('Title').fill(brochureTitle);
    await page.getByLabel('Belongs to').selectOption({ label: course });
    await page.getByLabel('PDF file').setInputFiles({ name: 'bad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('MZ not a pdf at all') });
    await page.getByRole('button', { name: 'Upload brochure' }).click();
    await expect(page.getByText(/real PDF|PDF/i).first()).toBeVisible();
    await expect(page.getByRole('link', { name: brochureTitle })).toHaveCount(0);

    await page.getByLabel('PDF file').setInputFiles({ name: 'prospectus.pdf', mimeType: 'application/pdf', buffer: pdf.buffer });
    await page.getByRole('button', { name: 'Upload brochure' }).click();
    await expect(page.getByText('Brochure uploaded')).toBeVisible();
    await expect(page.getByRole('link', { name: brochureTitle })).toBeVisible();
  });
});

test.describe('the public website (no login)', () => {
  test('home, college page, course page with fee, intake and brochure', async ({ browser }) => {
    const page = await (await browser.newContext()).newPage();
    await page.goto('/site');
    await expect(page.getByRole('heading', { name: /Find the right college/ })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Student login' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Partner login' })).toBeVisible();

    await page.goto('/site/colleges');
    await page.getByRole('link', { name: college }).click();
    await expect(page.getByRole('heading', { name: college })).toBeVisible();
    await expect(page.getByText('A friendly campus.')).toBeVisible();
    await page.getByRole('link', { name: course }).click();
    await expect(page.getByRole('heading', { name: course })).toBeVisible();
    await expect(page.getByText('₹1,50,000').first()).toBeVisible();
    await expect(page.getByText('September 2027')).toBeVisible();
    await expect(page.getByText('12th with Science')).toBeVisible();
    await expect(page).toHaveTitle(new RegExp(course));

    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: new RegExp(`Download brochure: ${brochureTitle}`) }).click()]);
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  });

  test('nothing internal is shown anywhere on the public pages', async ({ browser }) => {
    const page = await (await browser.newContext()).newPage();
    for (const path of ['/site', '/site/colleges', '/site/courses']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const text = (await page.locator('body').innerText()).toLowerCase();
      for (const word of ['commission', 'incentive', 'split rule', 'e2e_']) expect(text).not.toContain(word);
    }
    const api = await (await browser.newContext()).request.get('http://localhost:8010/api/public/courses/');
    expect(JSON.stringify(await api.json())).not.toContain('commissionable');
  });

  test('search, filter by fee and compare two courses', async ({ browser }) => {
    const page = await (await browser.newContext()).newPage();
    await page.goto('/site/courses');
    await page.getByLabel('Search courses').fill(course.slice(0, 8));
    await expect(page.getByRole('link', { name: course })).toBeVisible();
    await expect(page.getByRole('link', { name: course2 })).toHaveCount(0);

    await page.getByLabel('Search courses').fill(college);
    await page.getByLabel('Maximum fee').fill('100000');
    await expect(page.getByRole('link', { name: course2 })).toBeVisible();
    await expect(page.getByRole('link', { name: course })).toHaveCount(0);
    await page.getByLabel('Maximum fee').fill('');

    for (const name of [course, course2]) {
      await page.locator('article', { hasText: name }).getByLabel('Compare').check();
    }
    await page.getByRole('link', { name: /Compare 2 courses/ }).click();
    await expect(page.getByRole('heading', { name: 'Compare courses' })).toBeVisible();
    const table = page.locator('table');
    await expect(table).toContainText(course);
    await expect(table).toContainText(course2);
    await expect(table).toContainText('₹1,50,000');
    await expect(table).toContainText('₹90,000');
  });

  test('an unknown course or college shows a friendly page, not a crash', async ({ browser }) => {
    const page = await (await browser.newContext()).newPage();
    await page.goto('/site/courses/does-not-exist');
    await expect(page.getByRole('heading', { name: 'Course not found' })).toBeVisible();
    await page.goto('/site/colleges/does-not-exist');
    await expect(page.getByRole('heading', { name: 'College not found' })).toBeVisible();
  });

  test('on a phone the pages fit the screen (no sideways scrolling)', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 375, height: 700 }, isMobile: true });
    const page = await context.newPage();
    for (const path of ['/site', '/site/colleges', '/site/courses', '/site/compare']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, path).toBeLessThanOrEqual(1);
    }
    await page.goto('/site/courses');
    await page.getByRole('link', { name: course }).click();
    await expect(page.getByLabel('Your name *')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

test.describe('inquiry form', () => {
  const fill = async (page, { name = 'Meera Nair', number = visitorPhone } = {}) => {
    await page.getByLabel('Your name *').fill(name);
    await page.getByLabel('Phone number *').fill(number);
  };
  const openCourse = async (page) => {
    await page.goto('/site/courses');
    await page.getByRole('link', { name: course }).click();
  };

  test('the form asks for a name and a valid phone before sending', async ({ browser }) => {
    const page = await (await browser.newContext()).newPage();
    await openCourse(page);
    await page.getByRole('button', { name: 'Request a call back' }).click();
    await expect(page.getByText('Please enter your name.')).toBeVisible();
    await expect(page.getByText('Please enter a valid phone number.')).toBeVisible();
    await fill(page, { number: '123' });
    await page.getByRole('button', { name: 'Request a call back' }).click();
    await expect(page.getByText('Please enter a valid phone number.')).toBeVisible();
  });

  test('a visitor asks about a course and the lead appears in the Sales queue', async ({ browser }) => {
    const page = await (await browser.newContext()).newPage();
    await openCourse(page);
    await fill(page);
    await page.getByRole('button', { name: 'Request a call back' }).click();
    await expect(page.getByRole('status').filter({ hasText: /Thank you/ })).toBeVisible();

    const sales = await client('sales1');
    const found = (await sales.get(`leads/?search=${visitorPhone}&no_pagination=true`)).body;
    const lead = (Array.isArray(found) ? found : found.results)[0];
    expect(lead.name).toBe('Meera Nair');
    expect(lead.source).toBe('website');
    expect(lead.assigned_to).toBeNull();
    expect(lead.course_name).toBe(course);
    const pw = await client('pw');
    expect((await pw.get(`leads/${lead.id}/`)).status).toBe(404);
    await sales.dispose(); await pw.dispose();
  });

  test('asking again with the same phone shows the same thank-you and makes no second lead', async ({ browser }) => {
    const page = await (await browser.newContext()).newPage();
    await openCourse(page);
    await fill(page, { name: 'Someone Else' });
    await page.getByRole('button', { name: 'Request a call back' }).click();
    await expect(page.getByRole('status').filter({ hasText: /Thank you/ })).toBeVisible();
    const admin = await client('admin');
    const found = (await admin.get(`leads/?search=${visitorPhone}&no_pagination=true`)).body;
    expect((Array.isArray(found) ? found : found.results)).toHaveLength(1);
    await admin.dispose();
  });

  test('a bot that fills the hidden box gets a thank-you but no lead', async ({ browser }) => {
    const page = await (await browser.newContext()).newPage();
    await openCourse(page);
    const botPhone = phone();
    await fill(page, { name: 'Robot Bob', number: botPhone });
    await page.locator('.site-hp input').fill('http://spam.example');
    await page.getByRole('button', { name: 'Request a call back' }).click();
    await expect(page.getByRole('status').filter({ hasText: /Thank you/ })).toBeVisible();
    const admin = await client('admin');
    const found = (await admin.get(`leads/?search=${botPhone}&no_pagination=true`)).body;
    expect((Array.isArray(found) ? found : found.results)).toHaveLength(0);
    await admin.dispose();
  });
});

test.describe('archiving and permissions', () => {
  test('archiving a course removes it from the website at once; staff routes are untouched', async ({ page, browser }) => {
    await openCatalog(page, 'Courses');
    await page.getByRole('button', { name: `Archive ${course2}` }).click();
    await expect(page.getByText(`${course2} archived`)).toBeVisible();
    const visitor = await (await browser.newContext()).newPage();
    await visitor.goto('/site/courses');
    await expect(visitor.getByRole('link', { name: course })).toBeVisible();
    await expect(visitor.getByRole('link', { name: course2 })).toHaveCount(0);

    // the staff app still works for a normal user
    const rep = await (await browser.newContext()).newPage();
    await loginUI(rep, 'sales1');
    await rep.goto('/leads');
    await expect(rep.getByRole('button', { name: 'Create Lead' })).toBeVisible();
  });

  test('a college with courses cannot be deleted from the screen, only archived', async ({ page }) => {
    await openCatalog(page);
    const row = page.getByRole('row', { name: new RegExp(college) });
    await expect(row.getByRole('button', { name: `Delete ${college}` })).toHaveCount(0);
    await row.getByRole('button', { name: `Archive ${college}` }).click();
    await expect(page.getByText(`${college} archived`)).toBeVisible();
  });

  test('only Admin can open the catalog screen or change it', async ({ page }) => {
    await loginUI(page, 'sales1');
    await page.goto('/settings/catalog');
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible();
    for (const who of ['sales1', 'pw', 'fin', 'mkt', 'manager']) {
      const api = await client(who);
      expect((await api.post('colleges/', { name: 'Hack' })).status).toBe(403);
      expect((await api.get('brochures/')).status).toBe(403);
      await api.dispose();
    }
  });

  test('after the college is archived its courses vanish from the website too', async ({ browser }) => {
    const page = await (await browser.newContext()).newPage();
    await page.goto('/site/courses');
    await expect(page.getByRole('link', { name: course })).toHaveCount(0);
    await page.goto(`/site/colleges`);
    await expect(page.getByRole('link', { name: college })).toHaveCount(0);
  });
});
