// Phase 5: B2B partners refer students, watch a simple tracker, and see their own money. Nothing else.
import { test, expect } from '@playwright/test';
import { loginUI, client, uniq, phone, courseId, convertSeat, png, pdf, USERS, PASSWORD } from './helpers.js';

const png2 = (name) => ({ name, mimeType: 'image/png', buffer: png.buffer });

async function submitViaUI(page, { name, number, tenth, twelfth }) {
  await page.goto('/partner/submit');
  await page.getByLabel('Student name *').fill(name);
  await page.getByLabel('Student phone *').fill(number);
  if (tenth) await page.getByLabel('10th certificate (optional)').setInputFiles(png2('tenth.png'));
  if (twelfth) await page.getByLabel('12th certificate (optional)').setInputFiles(png2('twelfth.png'));
  await page.getByRole('button', { name: 'Submit referral' }).click();
}

test.describe.configure({ mode: 'serial' });

test.describe('accounts', () => {
  const username = uniq('newpartner');

  test('Admin creates a partner account on the Users page; the partner signs in to the portal only', async ({ page, browser }) => {
    await loginUI(page, 'admin');
    await page.goto('/settings/users');
    await page.getByRole('button', { name: 'Add user' }).click();
    await page.locator('#um-username').fill(username);
    await page.locator('#um-email').fill(`${username}@example.com`);
    await page.locator('#um-password').fill(PASSWORD);
    await page.locator('#um-role').selectOption({ label: 'B2B Partner' });
    await page.getByRole('button', { name: 'Create user' }).click();
    await expect(page.getByText(username).first()).toBeVisible();

    const partnerPage = await (await browser.newContext()).newPage();
    await loginUI(partnerPage, username);
    await expect(partnerPage).toHaveURL(/\/partner$/);
    await expect(partnerPage.getByRole('heading', { name: 'My referrals' })).toBeVisible();
    await expect(partnerPage.getByText(/no active referrals/)).toBeVisible();
    // none of the staff menus exist
    for (const staff of ['All Leads', 'Pipeline', 'Finance', 'Lost Vault', 'Settings']) {
      await expect(partnerPage.getByRole('link', { name: staff, exact: true })).toHaveCount(0);
    }
    // typing a staff address brings them back to their own portal
    for (const path of ['/leads', '/finance', '/settings/users', '/']) {
      await partnerPage.goto(path);
      await expect(partnerPage).toHaveURL(/\/partner$/);
    }
    await partnerPage.getByRole('button', { name: 'Log out' }).click();
    await expect(partnerPage).toHaveURL(/\/login/);
  });

  test('the login page opened from the website says which portal it is', async ({ page }) => {
    await page.goto('/login?portal=partner');
    await expect(page.getByText('Referral partner login')).toBeVisible();
  });

  test('a partner who is switched off can no longer sign in', async ({ page }) => {
    const admin = await client('admin');
    const users = (await admin.get('users/')).body;
    const target = (Array.isArray(users) ? users : users.results).find((u) => u.username === username);
    expect((await admin.patch(`users/${target.id}/`, { is_active: false })).status).toBe(200);
    await page.goto('/login');
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: /sign in|log in/i }).click();
    await expect(page.getByRole('alert')).toContainText('Invalid');
    await admin.dispose();
  });
});

test.describe('referring students (UI)', () => {
  const a = { name: uniq('Tier One '), number: phone() };
  const b = { name: uniq('Tier Two '), number: phone() };
  const c = { name: uniq('One Cert '), number: phone() };

  test('phone only is Tier 1 and shows "In Sales Counseling"', async ({ page }) => {
    await loginUI(page, 'partner');
    await submitViaUI(page, a);
    await expect(page).toHaveURL(/\/partner$/);
    const card = page.getByRole('article', { name: `Referral ${a.name}` });
    await expect(card).toContainText('Tier 1');
    await expect(card).toContainText(a.number);
    await expect(card.getByRole('img', { name: 'Progress: In Sales Counseling' })).toBeVisible();
  });

  test('both certificates make Tier 2', async ({ page }) => {
    await loginUI(page, 'partner');
    await submitViaUI(page, { ...b, tenth: true, twelfth: true });
    await expect(page.getByRole('article', { name: `Referral ${b.name}` })).toContainText('Tier 2');
  });

  test('one certificate stays Tier 1 with a clear message; adding the other upgrades it', async ({ page }) => {
    await loginUI(page, 'partner');
    await submitViaUI(page, { ...c, tenth: true });
    await expect(page.getByText(/Saved as Tier 1/)).toBeVisible();
    const card = page.getByRole('article', { name: `Referral ${c.name}` });
    await expect(card).toContainText('Tier 1');
    await card.getByLabel(`12th certificate for ${c.name}`).setInputFiles(png2('twelfth.png'));
    await card.getByRole('button', { name: 'Upload' }).click();
    await expect(page.getByText('Certificates saved')).toBeVisible();
    await expect(page.getByRole('article', { name: `Referral ${c.name}` })).toContainText('Tier 2');
  });

  test('the form checks the name and phone, and refuses a duplicate without naming the owner', async ({ page }) => {
    await loginUI(page, 'partner');
    await page.goto('/partner/submit');
    await page.getByRole('button', { name: 'Submit referral' }).click();
    await expect(page.getByText("Enter the student's name.")).toBeVisible();
    await expect(page.getByText('Enter a valid phone number.')).toBeVisible();

    const admin = await client('admin');
    const existing = await admin.post('leads/', { name: 'Owned By Sales', phone: phone(), stage: 1 });
    await submitViaUI(page, { name: 'Copy Cat', number: existing.body.phone });
    await expect(page.getByText('This student is already registered with us.')).toBeVisible();
    const body = await page.locator('body').innerText();
    expect(body).not.toContain('Owned By Sales');
    expect(body).not.toContain('e2e_sales');
    await admin.dispose();
  });

  test('a file that is not a real certificate is refused', async ({ page }) => {
    await loginUI(page, 'partner');
    await page.goto('/partner/submit');
    await page.getByLabel('Student name *').fill('Fake Cert');
    await page.getByLabel('Student phone *').fill(phone());
    await page.getByLabel('10th certificate (optional)').setInputFiles({ name: 'tenth.png', mimeType: 'image/png', buffer: Buffer.from('this is not a png') });
    await page.getByRole('button', { name: 'Submit referral' }).click();
    await expect(page.getByText(/not a real PDF, JPG or PNG/)).toBeVisible();
    await expect(page).toHaveURL(/\/partner\/submit/);
  });

  test('another partner never sees these students', async ({ page }) => {
    await loginUI(page, 'partner2');
    await expect(page.getByText(a.name)).toHaveCount(0);
    await expect(page.getByText(b.name)).toHaveCount(0);
    const api = await client('partner2');
    const mine = (await api.get('partner/leads/')).body;
    const other = await client('partner');
    const theirs = (await other.get('partner/leads/')).body;
    expect(theirs.length).toBeGreaterThanOrEqual(3);
    for (const lead of theirs) expect((await api.get(`partner/leads/${lead.id}/`)).status).toBe(404);
    expect(mine.map((l) => l.id).filter((id) => theirs.some((t) => t.id === id))).toEqual([]);
    await api.dispose(); await other.dispose();
  });
});

test.describe('tracker, conversion and payment', () => {
  const student = { name: uniq('Tracked '), number: phone() };
  let leadId;

  test('the tracker follows the student from Sales to Paperwork to Seat Converted', async ({ page }) => {
    const partner = await client('partner');
    const made = await partner.multipart('partner/leads/', { name: student.name, phone: student.number });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    leadId = made.body.id;

    await loginUI(page, 'partner');
    const card = () => page.getByRole('article', { name: `Referral ${student.name}` });
    await expect(card().getByRole('img', { name: 'Progress: In Sales Counseling' })).toBeVisible();

    const admin = await client('admin');
    await convertSeat({ admin, salesUsers: ['sales1'], course: await courseId(admin), existingLead: { id: leadId }, stopBeforeWin: true });
    await page.reload();
    await expect(card().getByRole('img', { name: 'Progress: Under Paperwork' })).toBeVisible();

    const pw = await client('pw');
    expect((await pw.multipart('documents/', { lead: String(leadId), file: pdf, category: 'fee_receipt' })).status).toBe(201);
    const stages = (await admin.get('stages/')).body;
    const won = (Array.isArray(stages) ? stages : stages.results).find((s) => s.name === 'Fee Paid & Seat Converted');
    expect((await pw.patch(`leads/${leadId}/`, { stage: won.id })).status).toBe(200);
    await page.reload();
    await expect(card().getByRole('img', { name: 'Progress: Seat Converted' })).toBeVisible();
    await admin.dispose(); await pw.dispose(); await partner.dispose();
  });

  test('earnings show the commission waiting; after Finance pays, the student leaves the list and the payment shows', async ({ page, browser }) => {
    await loginUI(page, 'partner');
    await page.goto('/partner/earnings');
    await expect(page.getByText('₹10,000.00').first()).toBeVisible();                  // Tier 1 = 10% of ₹1,00,000
    await expect(page.getByRole('cell', { name: student.name })).toBeVisible();

    const finPage = await (await browser.newContext()).newPage();
    await loginUI(finPage, 'fin');
    await finPage.goto('/finance');
    await finPage.getByRole('row', { name: /e2e_partner\b/ }).getByRole('button', { name: /Settle/ }).click();
    await finPage.getByLabel(/Payment reference/).fill('UTR-PARTNER-1');
    await finPage.getByRole('button', { name: /Mark .* as paid/ }).click();
    await expect(finPage.getByText('e2e_partner marked as paid')).toBeVisible();

    await page.goto('/partner');
    await expect(page.getByText(student.name)).toHaveCount(0);                        // gone at once
    await page.goto('/partner/earnings');
    await expect(page.getByRole('cell', { name: 'UTR-PARTNER-1' })).toBeVisible();
    await expect(page.getByText('Paid so far')).toBeVisible();

    const admin = await client('admin');
    expect((await admin.get(`leads/${leadId}/`)).status).toBe(200);                    // still in the CRM
    await admin.dispose();
  });

  test('Admin can rename what partners see for a stage', async ({ page, browser }) => {
    const partner = await client('partner');
    const fresh = await partner.multipart('partner/leads/', { name: uniq('Relabel '), phone: phone() });
    await loginUI(page, 'admin');
    await page.goto('/settings/stages');
    await page.getByRole('button', { name: 'Edit stage New Lead' }).click();
    await page.getByLabel('Words partners see').fill('Just received');
    await page.getByRole('button', { name: 'Update Stage' }).click();
    await expect(page.getByText('Stage updated')).toBeVisible();
    const partnerPage = await (await browser.newContext()).newPage();
    await loginUI(partnerPage, 'partner');
    await expect(partnerPage.getByRole('article', { name: `Referral ${fresh.body.name}` }).getByRole('img', { name: 'Progress: Just received' })).toBeVisible();
    await partner.dispose();
  });
});

test.describe('walls between staff and partners', () => {
  test('staff cannot open the partner portal and partners cannot call staff APIs', async ({ page }) => {
    await loginUI(page, 'sales1');
    await page.goto('/partner');
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible();
    const sales = await client('sales1');
    expect((await sales.get('partner/leads/')).status).toBe(403);
    const partner = await client('partner');
    for (const url of ['leads/', 'documents/', 'incentives/my/', 'courses/', 'users/', 'stages/']) {
      expect((await partner.get(url)).status, url).toBe(403);
    }
    await sales.dispose(); await partner.dispose();
  });

  test('a student account cannot use the partner portal', async () => {
    const student = await client('student');
    expect((await student.get('partner/leads/')).status).toBe(403);
    expect((await student.post('partner/leads/', { name: 'x', phone: phone() })).status).toBe(403);
    await student.dispose();
  });

  test('the portal data contains no staff names or internal notes', async () => {
    const partner = await client('partner');
    const all = JSON.stringify([(await partner.get('partner/leads/')).body, (await partner.get('partner/earnings/')).body]).toLowerCase();
    for (const leak of ['e2e_sales', 'e2e_pw', 'e2e_admin', 'assigned', 'deal_value', 'lost_reason']) expect(all).not.toContain(leak);
    await partner.dispose();
    expect(USERS.partner).toBe('e2e_partner');
  });
});
