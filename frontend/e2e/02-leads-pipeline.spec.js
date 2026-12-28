// Phase 0 + 1: creating leads, the proof rule, Lost + Vault, handoff between the Sales and Paperwork teams.
import { test, expect } from '@playwright/test';
import { loginUI, client, makeLead, stageId, uniq, phone, png, pdf, advance, SALES_STAGES } from './helpers.js';

async function uploadProofOnPage(page) {
  await page.locator('input[type="file"]').last().setInputFiles({ name: 'proof.png', mimeType: 'image/png', buffer: png.buffer });
  await expect(page.getByText('proof.png').first()).toBeVisible();
}

test.describe('creating and finding leads (UI)', () => {
  test('a Sales rep creates a lead and finds it by search; a duplicate phone is refused', async ({ page }) => {
    const name = uniq('Asha ');
    const number = phone();
    await loginUI(page, 'sales1');
    await page.goto('/leads');
    await page.getByRole('button', { name: 'Create Lead' }).click();
    await page.locator('#lead-name').fill(name);
    await page.locator('#lead-phone').fill(number);
    await page.getByRole('button', { name: 'Create Lead' }).last().click();
    await expect(page.getByText('Lead created successfully')).toBeVisible();

    await page.getByPlaceholder(/Search by name, phone/).fill(name);
    await expect(page.getByText(name).first()).toBeVisible();

    // The same phone again: the form warns and creating is refused
    await page.getByRole('button', { name: 'Create Lead' }).first().click();
    await page.locator('#lead-name').fill('Someone else');
    await page.locator('#lead-phone').fill(number);
    await page.locator('#lead-phone').blur();
    await page.getByRole('button', { name: 'Create Lead' }).last().click();
    await expect(page.getByText(/already|duplicate|exists/i).first()).toBeVisible();
  });

  test('a lead cannot be created without a name', async ({ page }) => {
    await loginUI(page, 'sales1');
    await page.goto('/leads');
    await page.getByRole('button', { name: 'Create Lead' }).click();
    await page.locator('#lead-phone').fill(phone());
    await page.getByRole('button', { name: 'Create Lead' }).last().click();
    await expect(page.locator('#lead-name')).toBeFocused();
  });

  test('Marketer can add a lead but never sees other people\'s', async ({ page }) => {
    const admin = await client('admin');
    const other = await makeLead(admin, { name: uniq('NotMine ') });
    await loginUI(page, 'mkt');
    await page.goto('/leads');
    await page.getByPlaceholder(/Search by name, phone/).fill(other.name);
    await expect(page.getByText(/no leads/i).first()).toBeVisible();
    await admin.dispose();
  });
});

test.describe('the proof rule on stage changes (UI)', () => {
  test('moving a stage without proof is refused; after uploading proof it works', async ({ page }) => {
    const admin = await client('admin');
    const sales = await client('sales1');
    const lead = (await sales.get(`leads/${(await makeLead(sales, { name: uniq('Proof ') })).id}/`)).body;
    await admin.dispose(); await sales.dispose();

    await loginUI(page, 'sales1');
    await page.goto(`/leads/${lead.id}`);
    await page.getByLabel('Lead stage').selectOption({ label: 'Contact Initiated' });
    await expect(page.getByText(/Mandatory|proof|upload/i).first()).toBeVisible();
    await expect(page.getByLabel('Lead stage')).toHaveValue(String(lead.stage));

    await uploadProofOnPage(page);
    await page.getByLabel('Lead stage').selectOption({ label: 'Contact Initiated' });
    await page.getByRole('dialog').getByRole('button', { name: 'Move lead' }).click();
    await expect(page.getByText('Moved to Contact Initiated')).toBeVisible();
  });
});

test.describe('Lost leads and the Lost Vault (UI)', () => {
  test('Lost needs a reason; the rep loses sight of it; Admin finds it in the Vault and restores it', async ({ page, browser }) => {
    const sales = await client('sales1');
    const lead = await makeLead(sales, { name: uniq('Vaulted ') });
    // give valid proof through the API so the stage rule passes
    const upload = await sales.multipart('documents/', { lead: String(lead.id), file: png });
    expect(upload.status, JSON.stringify(upload.body)).toBe(201);
    await sales.dispose();

    await loginUI(page, 'sales1');
    await page.goto(`/leads/${lead.id}`);
    await page.getByLabel('Lead stage').selectOption({ label: 'Lost' });
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    // submitting without a reason is not allowed
    await dialog.getByRole('button', { name: /confirm|mark|save|ok|lost/i }).last().click();
    await expect(dialog).toBeVisible();
    await dialog.getByLabel(/Reason/).selectOption({ index: 1 });
    await dialog.getByRole('button', { name: /confirm|mark|save|ok|lost/i }).last().click();
    await expect(page.getByText('Moved to Lost')).toBeVisible();

    // the rep can no longer open it
    await page.goto('/leads');
    await page.getByPlaceholder(/Search by name, phone/).fill(lead.name);
    await expect(page.getByText(/no leads/i).first()).toBeVisible();
    const gone = await (await client('sales1')).get(`leads/${lead.id}/`);
    expect(gone.status).toBe(404);

    // Admin sees it in the vault with the reason and restores it
    const adminPage = await (await browser.newContext()).newPage();
    await loginUI(adminPage, 'admin');
    await adminPage.goto('/lost-vault');
    await adminPage.getByLabel('Search lost leads').fill(lead.name);
    const row = adminPage.getByRole('row', { name: new RegExp(lead.name) });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: /Restore/ }).click();
    await adminPage.getByLabel(/Restore into stage/).selectOption({ label: 'New Lead' });
    await adminPage.getByLabel(/Why is it being restored/).fill('Student called back');
    await adminPage.getByRole('button', { name: 'Restore lead' }).click();
    await expect(adminPage.getByText(`${lead.name} was restored`)).toBeVisible();
    await expect(adminPage.getByRole('row', { name: new RegExp(lead.name) })).toHaveCount(0);

    // and the rep sees it again
    const back = await (await client('sales1')).get(`leads/${lead.id}/`);
    expect(back.status).toBe(200);
  });

  test('Admin can add a Lost reason in Settings and it appears in the list', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/settings/lost-reasons');
    const reason = uniq('Moved abroad ');
    await page.getByPlaceholder(/reason/i).first().fill(reason);
    await page.getByRole('button', { name: /^add/i }).click();
    await expect(page.getByText('Reason added')).toBeVisible();
    await expect(page.getByText(reason)).toBeVisible();
  });
});

test.describe('handoff from Sales to Paperwork (UI + API)', () => {
  test('after the handoff Sales loses the lead and Paperwork gets it', async ({ page }) => {
    const sales = await client('sales1');
    const lead = await makeLead(sales, { name: uniq('Handoff ') });
    await advance(sales, lead, SALES_STAGES);
    expect((await sales.multipart('documents/', { lead: String(lead.id), file: png })).status).toBe(201);
    await sales.dispose();

    await loginUI(page, 'sales1');
    await page.goto(`/leads/${lead.id}`);
    await page.getByLabel('Lead stage').selectOption({ label: 'Handoff to Paperwork' });
    await page.getByRole('dialog').getByRole('button', { name: 'Move lead' }).click();
    await expect(page.getByText('Moved to Handoff to Paperwork')).toBeVisible();

    expect((await (await client('sales1')).get(`leads/${lead.id}/`)).status).toBe(404);
    const pw = await client('pw');
    const seen = await pw.get(`leads/${lead.id}/`);
    expect(seen.status).toBe(200);
    await pw.dispose();
  });

  test('Paperwork cannot move a lead back into the Sales stages', async () => {
    const admin = await client('admin');
    const lead = await makeLead(admin, { name: uniq('Back ') });
    const handoff = await stageId(admin, 'Handoff to Paperwork');
    const newLead = await stageId(admin, 'New Lead');
    await admin.patch(`leads/${lead.id}/`, { stage: handoff });
    const pw = await client('pw');
    const res = await pw.patch(`leads/${lead.id}/`, { stage: newLead });
    expect([400, 403, 404]).toContain(res.status);
    await admin.dispose(); await pw.dispose();
  });
});

test.describe('Pipeline board', () => {
  test('the board opens for Sales and shows the stages', async ({ page }) => {
    await loginUI(page, 'sales1');
    await page.goto('/pipeline');
    await expect(page.getByText('New Lead').first()).toBeVisible();
  });
});

test.describe('the type of an uploaded file (UI)', () => {
  const documentsOf = async (api, leadId) => {
    const { body } = await api.get(`documents/?lead=${leadId}`);
    return Array.isArray(body) ? body : body.results;
  };

  test('Admin chooses what a file is before uploading it, and the list says so', async ({ page }) => {
    const admin = await client('admin');
    const lead = await makeLead(admin, { name: uniq('FileTypes ') });
    await loginUI(page, 'admin');
    await page.goto(`/leads/${lead.id}`);
    const picker = page.getByLabel('Type of the next document');
    await expect(picker).toHaveValue('proof');                       // a file with no choice made is proof, as before

    await picker.selectOption({ label: 'Fee receipt' });
    await page.locator('input[type="file"]').last().setInputFiles({ name: 'receipt.pdf', mimeType: pdf.mimeType, buffer: pdf.buffer });
    await expect(page.getByText('Fee receipt · ').first()).toBeVisible();

    await picker.selectOption({ label: '10th certificate' });          // Admin may see certificates, so it is offered
    await page.locator('input[type="file"]').last().setInputFiles({ name: 'tenth.png', mimeType: png.mimeType, buffer: png.buffer });
    await expect(page.getByText('10th certificate · ').first()).toBeVisible();

    // the recording button always saves "Call recording", whatever the picker says
    await page.locator('input[type="file"]').first().setInputFiles({ name: 'call.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('ID3\u0003\u0000\u0000\u0000\u0000\u0000\u0000') });
    await expect(page.getByText('Call recording · ').first()).toBeVisible();

    const saved = Object.fromEntries((await documentsOf(admin, lead.id)).map((d) => [d.file_name, d.category]));
    expect(saved['receipt.pdf']).toBe('fee_receipt');
    expect(saved['tenth.png']).toBe('cert_10th');
    expect(saved['[Recording] call.mp3']).toBe('call_recording');
    await admin.dispose();
  });

  test('a Sales rep is not offered the certificate types, and a fee receipt they upload is kept as one', async ({ page }) => {
    const sales = await client('sales1');
    const lead = await makeLead(sales, { name: uniq('SalesFiles ') });
    await loginUI(page, 'sales1');
    await page.goto(`/leads/${lead.id}`);
    const picker = page.getByLabel('Type of the next document');
    await expect(picker.locator('option')).toHaveText(['Proof (screenshot, receipt, slip)', 'Offer letter', 'Fee receipt', 'Other']);

    await picker.selectOption({ label: 'Fee receipt' });
    await page.locator('input[type="file"]').last().setInputFiles({ name: 'fees.pdf', mimeType: pdf.mimeType, buffer: pdf.buffer });
    await expect(page.getByText('Fee receipt · ').first()).toBeVisible();
    const [saved] = (await documentsOf(sales, lead.id)).filter((d) => d.file_name === 'fees.pdf');
    expect(saved.category).toBe('fee_receipt');
    await sales.dispose();
  });
});

test.describe('a call logged on the phone', () => {
  test('the lead page shows whether it was answered and for how long', async ({ page }) => {
    const sales = await client('sales1');
    const lead = await makeLead(sales, { name: uniq('CallLog ') });
    const saved = await sales.post('activities/', {
      lead: lead.id, activity_type: 'call', note: 'Spoke about the fees', call_outcome: 'interested', call_duration: 180,
    });
    expect(saved.status).toBe(201);
    await loginUI(page, 'sales1');
    await page.goto(`/leads/${lead.id}`);
    await expect(page.getByText('Outgoing · Answered · 3 min')).toBeVisible();
    await expect(page.getByText('Spoke about the fees', { exact: true })).toBeVisible();
    await sales.dispose();
  });
});
