import { expect, test } from '@playwright/test';
import { client, loginUI, phone, uniq, USERS, userId } from './helpers';

const makeCourse = async (admin) => (await admin.post('courses/', { name: uniq('Course '), fee_total: '100000' })).body;
const makeLead = async (api, extra = {}) => (await api.post('leads/', { name: uniq('Tools '), phone: phone(), ...extra })).body;

test.describe('manager tools', () => {
  test('Admin makes a call list and sees how far along it is', async ({ page }) => {
    const admin = await client('admin');
    await makeLead(admin, { assigned_to: await userId(admin, USERS.sales1) });
    const name = uniq('List ');
    await loginUI(page, 'admin');
    await page.goto('/call-lists');
    await page.getByLabel('List name').fill(name);
    await page.getByLabel('For', { exact: true }).selectOption({ label: USERS.sales1 });
    await page.getByLabel('Which leads').selectOption({ label: 'All open leads' });
    await page.getByRole('button', { name: 'Make list' }).click();
    await expect(page.getByText(name)).toBeVisible();
    await expect(page.getByText(/0 of \d+ done/).first()).toBeVisible();
    await admin.dispose();
  });

  test('the Counsellors report shows the leaderboard and saves an admissions target', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/reports?tab=counsellors');
    await expect(page.getByRole('table', { name: 'Leaderboard' })).toBeVisible();
    await page.getByLabel('Admissions per person per month').fill('5');
    await page.getByRole('button', { name: 'Save target' }).click();
    await expect(page.getByText('Target saved')).toBeVisible();
  });
});

test.describe('application form and admission', () => {
  test('a link is made, the student fills it in, and the lead shows the answers', async ({ page }) => {
    const admin = await client('admin');
    const lead = await makeLead(admin);
    const made = await admin.post(`leads/${lead.id}/application/`, {});
    await page.goto(made.body.link);
    await page.getByLabel('Date of birth').fill('2007-03-04');
    await page.getByLabel("Parent or guardian's name").fill('R Kumar');
    await page.getByLabel("Parent or guardian's phone").fill('9876543210');
    await page.getByLabel('Home address').fill('12 Lake Road');
    await page.getByLabel('Last qualification').fill('12th');
    await page.getByRole('button', { name: 'Send my application' }).click();
    await expect(page.getByText('Your application has been received.')).toBeVisible();
    await loginUI(page, 'admin');
    await page.goto(`/leads/${lead.id}`);
    await expect(page.getByText('12 Lake Road')).toBeVisible();
    await admin.dispose();
  });

  test('Admin admits a student and the balance shows on Finance', async ({ page }) => {
    const admin = await client('admin');
    const course = await makeCourse(admin);
    const lead = await makeLead(admin, { course: course.id });
    await loginUI(page, 'admin');
    await page.goto(`/leads/${lead.id}`);
    await page.getByRole('button', { name: 'Admit student' }).click();
    await page.getByLabel('Note for the academic team').fill('Mornings');
    await page.getByLabel('Amount received (₹)').fill('25000');
    await page.getByRole('button', { name: 'Admit', exact: true }).click();
    await expect(page.getByText('balance ₹75000.00')).toBeVisible();
    await expect(page.getByRole('button', { name: /Receipt RCP-/ })).toBeVisible();
    await page.goto('/finance');
    await expect(page.getByRole('table', { name: 'Student fee balances' }).getByText(lead.name)).toBeVisible();
    await admin.dispose();
  });
});

test.describe('WhatsApp from the web lead page', () => {
  test('is kept as a WhatsApp message, not as a call', async ({ page }) => {
    const admin = await client('admin');
    const lead = await makeLead(admin);
    await page.context().route('https://wa.me/**', (route) => route.abort());   // never leave the test machine
    await loginUI(page, 'admin');
    await page.goto(`/leads/${lead.id}`);
    await page.getByRole('button', { name: `Send WhatsApp message to ${lead.name}` }).click();
    await expect(page.getByText(`Opened WhatsApp chat with ${lead.name}.`, { exact: true })).toBeVisible();
    const { body } = await admin.get(`activities/?lead=${lead.id}`);
    const types = (body.results || body).filter((a) => a.lead === lead.id).map((a) => a.activity_type);
    expect(types).toContain('whatsapp');
    expect(types).not.toContain('call');
    await admin.dispose();
  });
});
