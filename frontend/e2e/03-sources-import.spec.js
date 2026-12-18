// Phase 2: where a lead came from, bulk file upload (preview -> import), the shared Sales queue and claiming.
import { test, expect } from '@playwright/test';
import { loginUI, client, makeLead, uniq, phone, userId } from './helpers.js';

const csv = (rows) => ({ name: 'leads.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.join('\n')) });
const listAll = async (api, search) => {
  const res = await api.get(`leads/?search=${encodeURIComponent(search)}&no_pagination=true`);
  return Array.isArray(res.body) ? res.body : res.body.results;
};

test.describe('lead sources', () => {
  test('a lead typed in by a Marketer is tagged to that Marketer; Admin leads are tagged Manual', async ({ page }) => {
    const name = uniq('MktLead ');
    await loginUI(page, 'mkt');
    await page.goto('/leads');
    await page.getByRole('button', { name: 'Create Lead' }).click();
    await page.locator('#lead-name').fill(name);
    await page.locator('#lead-phone').fill(phone());
    await page.getByRole('button', { name: 'Create Lead' }).last().click();
    await expect(page.getByText('Lead created successfully')).toBeVisible();

    const admin = await client('admin');
    const [found] = await listAll(admin, name);
    expect(found.source).toBe('marketer');
    expect(found.source_user_name).toBe('e2e_mkt');
    const mine = await makeLead(admin, { name: uniq('AdminLead ') });
    expect(mine.source).toBe('admin_single');
    await admin.dispose();
  });

  test('the Marketer sees the lead they added but not anyone else\'s', async () => {
    const admin = await client('admin');
    const mkt = await client('mkt');
    const mine = await makeLead(mkt, { name: uniq('Mine ') });
    const theirs = await makeLead(admin, { name: uniq('Theirs ') });
    expect((await mkt.get(`leads/${mine.id}/`)).status).toBe(200);
    expect((await mkt.get(`leads/${theirs.id}/`)).status).toBe(404);
    await admin.dispose(); await mkt.dispose();
  });
});

test.describe('bulk upload screen', () => {
  test('preview shows what will happen, then the leads land in the shared Sales queue', async ({ page }) => {
    const tag = uniq('Q');
    const dupPhone = phone();
    const admin = await client('admin');
    await makeLead(admin, { name: 'Already here', phone: dupPhone });
    const rows = ['Name,Phone,Email,Course',
      `${tag} One,${phone()},one@example.com,Nursing`,
      `${tag} Two,${phone()},,MBA`,
      `${tag} Dup,${dupPhone},,MBA`,
      `${tag} Bad,12,,MBA`,
      ',,,'];
    await loginUI(page, 'admin');
    await page.goto('/leads/upload');
    await page.getByLabel('Lead file').setInputFiles(csv(rows));
    await page.getByRole('button', { name: 'Preview' }).click();

    await expect(page.getByText('Match your columns')).toBeVisible();
    await expect(page.getByText(/2 will be imported/)).toBeVisible();
    await expect(page.getByText(/\d+ already in the CRM/)).toBeVisible();   // the summary line (not the "update existing" checkbox)
    await expect(page.getByText(/need fixing/)).toBeVisible();

    await page.getByLabel('Shared Sales queue').check();
    await page.getByRole('button', { name: 'Import 2 leads' }).click();
    await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible();
    await expect(page.locator('p', { hasText: '2 leads imported' })).toBeVisible();

    const imported = await listAll(admin, tag);
    expect(imported.length).toBe(2);
    expect(imported.every((l) => l.assigned_to === null)).toBeTruthy();
    expect(new Set(imported.map((l) => l.source)).size).toBe(1);
    await admin.dispose();
  });

  test('"Share equally" splits the leads between the chosen people', async ({ page }) => {
    const tag = uniq('RR');
    const rows = ['Name,Phone,Course', ...Array.from({ length: 4 }, (_, i) => `${tag} ${i},${phone()},MBA`)];
    await loginUI(page, 'admin');
    await page.goto('/leads/upload');
    await page.getByLabel('Lead file').setInputFiles(csv(rows));
    await page.getByRole('button', { name: 'Preview' }).click();
    await page.getByLabel('Share equally').check();
    await page.getByText('e2e_sales1').click();
    await page.getByText('e2e_sales2').click();
    await page.getByRole('button', { name: 'Import 4 leads' }).click();
    await expect(page.locator('p', { hasText: '4 leads imported' })).toBeVisible();

    const admin = await client('admin');
    const imported = await listAll(admin, tag);
    const owners = imported.map((l) => l.assigned_to_name).sort();
    expect(owners).toEqual(['e2e_sales1', 'e2e_sales1', 'e2e_sales2', 'e2e_sales2']);
    await admin.dispose();
  });

  test('a file without a phone column cannot be imported', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/leads/upload');
    await page.getByLabel('Lead file').setInputFiles(csv(['Name,Notes', 'Ravi,hello']));
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /Still needed/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Import \d+ leads/ })).toHaveCount(0);
  });

  test('a wrong file type is rejected with a clear message', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/leads/upload');
    await page.getByLabel('Lead file').setInputFiles({ name: 'leads.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') });
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByText(/csv|xlsx|file/i).first()).toBeVisible();
    await expect(page.getByText('Match your columns')).toHaveCount(0);
  });

  test('a campaign can be chosen, and a column that matches a custom field is picked up and saved', async ({ page }) => {
    const tag = uniq('CF');
    const fieldLabel = uniq('Hostel');
    const campaignName = uniq('Intake drive ');
    const admin = await client('admin');
    const field = await admin.post('custom-fields/', { label: fieldLabel, name: fieldLabel.toLowerCase(), field_type: 'text' });
    expect(field.status, JSON.stringify(field.body)).toBe(201);
    const campaign = await admin.post('campaigns/', { name: campaignName, status: 'active' });
    expect(campaign.status, JSON.stringify(campaign.body)).toBe(201);

    await loginUI(page, 'admin');
    await page.goto('/leads/upload');
    await page.getByLabel('Lead file').setInputFiles(csv([`Name,Phone,Course,${fieldLabel}`, `${tag} One,${phone()},MBA,Block A`, `${tag} Two,${phone()},MBA,Block B`]));
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByText('Match your columns')).toBeVisible();
    await expect(page.getByLabel(fieldLabel)).toHaveValue(fieldLabel);            // the column was matched by its name

    await page.getByLabel('Shared Sales queue').check();
    await page.getByLabel('Campaign (optional)').selectOption({ label: campaignName });
    await page.getByRole('button', { name: 'Import 2 leads' }).click();
    await expect(page.locator('p', { hasText: '2 leads imported' })).toBeVisible();

    const imported = await listAll(admin, tag);
    expect(imported.length).toBe(2);
    expect(imported.every((l) => l.campaign === campaign.body.id)).toBeTruthy();
    const hostels = imported.map((l) => l.custom_values.find((v) => v.field === field.body.id)?.value).sort();
    expect(hostels).toEqual(['Block A', 'Block B']);
    await admin.dispose();
  });

  test('Admin can update leads that are already in the CRM instead of skipping them', async ({ page }) => {
    const tag = uniq('UP');
    const samePhone = phone();
    const admin = await client('admin');
    const sales2 = await userId(admin, 'e2e_sales2');
    const existing = await makeLead(admin, { name: `${tag} Old name`, phone: samePhone, assigned_to: sales2 });

    await loginUI(page, 'admin');
    await page.goto('/leads/upload');
    await page.getByLabel('Lead file').setInputFiles(csv(['Name,Phone,Course', `${tag} New name,${samePhone},MBA`, `${tag} Fresh,${phone()},MBA`]));
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByText(/1 will be imported/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Import 1 leads', exact: true })).toBeVisible();

    await page.getByLabel(/Update the 1 leads already in the CRM/).check();
    await page.getByLabel('Shared Sales queue').check();
    await page.getByRole('button', { name: 'Import 1 leads and update 1' }).click();
    await expect(page.locator('p', { hasText: '1 leads imported' })).toContainText('1 updated');

    const after = await admin.get(`leads/${existing.id}/`);
    expect(after.body.name).toBe(`${tag} New name`);
    expect(after.body.assigned_to).toBe(sales2);                       // an upload never moves a lead that has an owner
    expect((await listAll(admin, tag)).length).toBe(2);                // updated in place, not duplicated
    await admin.dispose();
  });

  test('a Manager can upload but is not offered "update existing leads"', async ({ page }) => {
    const samePhone = phone();
    const admin = await client('admin');
    await makeLead(admin, { name: uniq('Here '), phone: samePhone });
    await admin.dispose();
    await loginUI(page, 'manager');
    await page.goto('/leads/upload');
    await page.getByLabel('Lead file').setInputFiles(csv(['Name,Phone,Course', `${uniq('M')} Dup,${samePhone},MBA`, `${uniq('M')} New,${phone()},MBA`]));
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByText(/already in the CRM/).first()).toBeVisible();
    await expect(page.getByLabel(/Update the .* leads already in the CRM/)).toHaveCount(0);
  });

  test('Sales and Paperwork cannot reach the upload screen', async () => {
    for (const who of ['sales1', 'pw', 'mkt']) {
      const api = await client(who);
      const res = await api.post('leads/import_file/', {});
      expect([403, 400, 415]).toContain(res.status);
      if (res.status !== 400) expect(res.status).toBe(403);
      await api.dispose();
    }
  });
});

test.describe('the shared Sales queue', () => {
  test('a Sales rep sees queue leads, claims one, and then nobody else can', async ({ page }) => {
    const admin = await client('admin');
    const lead = await makeLead(admin, { name: uniq('Queue ') });   // nobody owns it
    expect(lead.assigned_to).toBeNull();

    await loginUI(page, 'sales1');
    await page.goto(`/leads/${lead.id}`);
    await expect(page.getByText(/shared Sales queue/)).toBeVisible();
    await page.getByRole('button', { name: 'Claim this lead' }).click();
    await expect(page.getByText('You now own this lead')).toBeVisible();
    await expect(page.getByText(/shared Sales queue/)).toHaveCount(0);

    const other = await client('sales2');
    expect((await other.get(`leads/${lead.id}/`)).status).toBe(404);
    expect((await other.post(`leads/${lead.id}/claim/`)).status).toBeGreaterThanOrEqual(400);
    const sales1Id = await userId(admin, 'e2e_sales1');
    expect((await admin.get(`leads/${lead.id}/`)).body.assigned_to).toBe(sales1Id);
    await admin.dispose(); await other.dispose();
  });

  test('claiming from the list works too', async ({ page }) => {
    const admin = await client('admin');
    const lead = await makeLead(admin, { name: uniq('ListQueue ') });
    await loginUI(page, 'sales2');
    await page.goto('/leads');
    await page.getByPlaceholder(/Search by name, phone/).fill(lead.name);
    await page.getByRole('button', { name: `Claim ${lead.name}` }).click();
    await expect(page.getByText(`You now own ${lead.name}`)).toBeVisible();
    await expect(page.getByRole('button', { name: `Claim ${lead.name}` })).toHaveCount(0);
    await admin.dispose();
  });

  test('Paperwork never sees the Sales queue', async () => {
    const admin = await client('admin');
    const lead = await makeLead(admin, { name: uniq('NoPW ') });
    const pw = await client('pw');
    expect((await pw.get(`leads/${lead.id}/`)).status).toBe(404);
    await admin.dispose(); await pw.dispose();
  });
});

test.describe('the Source column and filter in All Leads', () => {
  test('each lead says where it came from, and the Source filter narrows the list and the address', async ({ page }) => {
    const prefix = uniq('SrcList');
    const admin = await client('admin');
    const mkt = await client('mkt');
    const byAdmin = await makeLead(admin, { name: `${prefix} Admin lead` });
    const byMarketer = await makeLead(mkt, { name: `${prefix} Marketer lead` });
    expect([byAdmin.source, byMarketer.source]).toEqual(['admin_single', 'marketer']);

    await loginUI(page, 'admin');
    await page.goto(`/leads?search=${encodeURIComponent(prefix)}`);
    const rowOf = (name) => page.getByRole('row').filter({ hasText: name });
    await expect(rowOf(byAdmin.name)).toContainText('Admin (single)');
    await expect(rowOf(byMarketer.name)).toContainText('Marketer');

    // from the address: only that source is listed, and the filter shows it
    await page.goto(`/leads?search=${encodeURIComponent(prefix)}&source=marketer`);
    await expect(page.getByLabel('SOURCE', { exact: true })).toHaveValue('marketer');
    await expect(rowOf(byMarketer.name)).toBeVisible();
    await expect(rowOf(byAdmin.name)).toHaveCount(0);

    // from the screen: pick another source, then all of them again
    await page.getByLabel('SOURCE', { exact: true }).selectOption('admin_single');
    await expect(page).toHaveURL(/source=admin_single/);
    await expect(rowOf(byAdmin.name)).toBeVisible();
    await expect(rowOf(byMarketer.name)).toHaveCount(0);
    await page.getByLabel('SOURCE', { exact: true }).selectOption('');
    await expect(page).not.toHaveURL(/source=/);
    await expect(rowOf(byAdmin.name)).toBeVisible();
    await expect(rowOf(byMarketer.name)).toBeVisible();
    await admin.dispose(); await mkt.dispose();
  });
});
