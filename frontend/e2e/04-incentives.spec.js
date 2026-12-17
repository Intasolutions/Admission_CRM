// Phase 3: course amounts, split rules, conversion, Admin decides shared shares, Finance pays, staff see earnings.
import { test, expect } from '@playwright/test';
import { loginUI, client, uniq, courseId, convertSeat, stageId, pdf } from './helpers.js';

const money = (n) => `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

test.describe('Admin sets up incentives (UI)', () => {
  test('add a course with an amount; it shows in the list and on the lead form', async ({ page }) => {
    const name = uniq('MBA ');
    await loginUI(page, 'admin');
    await page.goto('/settings/incentives');
    await page.getByPlaceholder('Course name').fill(name);
    await page.getByPlaceholder('Amount').fill('50000');
    await page.getByRole('button', { name: 'Add course' }).click();
    await expect(page.getByText('Course added')).toBeVisible();
    await expect(page.getByRole('cell', { name, exact: true })).toBeVisible();
    await expect(page.getByLabel(`Amount for ${name}`)).toHaveValue('50000.00');

    await page.goto('/leads');
    await page.getByRole('button', { name: 'Create Lead' }).click();
    await expect(page.locator('#lead-course-pick').locator('option', { hasText: name })).toHaveCount(1);
  });

  test('a split rule must total exactly 100 and each save is a new version', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/settings/incentives');
    // the form starts from the rule in force, so changing one number never wipes the others
    await expect(page.getByLabel('Partner tier 1 %')).toHaveValue('10');
    await expect(page.getByLabel('Partner tier 2 %')).toHaveValue('20');
    await expect(page.getByLabel('Sales %')).toHaveValue('30');
    await page.getByLabel('Marketer %').fill('20');
    await page.getByLabel('Sales %').fill('30');
    await page.getByLabel('Paperwork %').fill('20');
    await page.getByLabel('Admin / company %').fill('29');
    await expect(page.getByText('Total: 99')).toBeVisible();
    await page.getByRole('button', { name: 'Save new version' }).click();
    await expect(page.getByText(/100/).first()).toBeVisible();          // the server explains it must be 100
    await page.getByLabel('Admin / company %').fill('30');
    await expect(page.getByText('Total: 100')).toBeVisible();
    await page.getByRole('button', { name: 'Save new version' }).click();
    await expect(page.getByText(/saved as a new version/i)).toBeVisible();
    const admin = await client('admin');
    const rules = (await admin.get('split-rules/?active=true')).body;
    expect(rules.filter((r) => r.course === null)).toHaveLength(1);       // only one live default rule
    const live = rules.find((r) => r.course === null);
    expect([Number(live.b2b_tier1_pct), Number(live.b2b_tier2_pct)]).toEqual([10, 20]);   // partner rates survived the save
    await expect(page.getByRole('row', { name: /All courses.*10\.00%.*20\.00%/ }).first()).toBeVisible();
    await admin.dispose();
  });

  test('people without the permission cannot read or change money settings', async () => {
    for (const who of ['sales1', 'pw', 'mkt', 'fin']) {
      const api = await client(who);
      expect((await api.get('split-rules/')).status).toBe(403);
      expect((await api.post('courses/', { name: 'Hack', commissionable_amount: '1' })).status).toBe(403);
      expect((await api.post('incentives/allocate/', {})).status).toBe(403);
      const courses = await api.get('courses/');
      expect(courses.status).toBe(200);
      if (who !== 'fin') expect(JSON.stringify(courses.body)).not.toContain('commissionable_amount');   // staff pick a course, never see the money
      await api.dispose();
    }
  });
});

test.describe('a conversion, start to finish', () => {
  test('two Sales people worked the lead: Admin decides 60/40, Finance pays one, they see it in My Earnings', async ({ page, browser }) => {
    const admin = await client('admin');
    const course = await courseId(admin);
    const lead = await convertSeat({ admin, salesUsers: ['sales1', 'sales2'], course, name: uniq('Two Sales ') });

    // Nothing is payable for Sales until Admin decides; Paperwork (one person) was settled automatically
    const mine = await (await client('sales1')).get('incentives/my/');
    expect(mine.body.waiting_for_allocation).toBeGreaterThan(0);
    expect(mine.body.payable).toBe('0.00');

    // Admin opens Incentives and decides the split
    await loginUI(page, 'admin');
    await page.goto('/settings/incentives');
    const card = page.locator('.glass-card', { hasText: lead.name });
    await expect(card).toBeVisible();
    await expect(card).toContainText(money(30000));
    await card.getByLabel('Percent for e2e_sales1').fill('60');
    await card.getByLabel('Percent for e2e_sales2').fill('30');
    await expect(card.getByRole('button', { name: /Save split/ })).toBeDisabled();       // 90 is not 100
    await card.getByLabel('Percent for e2e_sales2').fill('40');
    await expect(card.getByRole('button', { name: /Save split/ })).toBeDisabled();       // no reason yet
    await card.getByLabel('Reason for this split').fill('Sales1 did the counselling');
    await card.getByRole('button', { name: /Save split/ }).click();
    await expect(page.getByText('Decision saved')).toBeVisible();
    await expect(page.locator('.glass-card', { hasText: lead.name })).toHaveCount(0);

    // Finance sees the balances and pays e2e_sales1
    const finPage = await (await browser.newContext()).newPage();
    await loginUI(finPage, 'fin');
    await finPage.goto('/finance');
    const row = finPage.getByRole('row', { name: /e2e_sales1/ });
    await expect(row).toContainText(money(18000));
    await expect(finPage.getByRole('row', { name: /e2e_sales2/ })).toContainText(money(12000));
    await row.getByRole('button', { name: /Settle/ }).click();
    const dialog = finPage.getByRole('dialog');
    await dialog.getByRole('button', { name: /Mark .* as paid/ }).click();       // reference is required
    await expect(finPage.getByText('Enter the payment reference.')).toBeVisible();
    await dialog.getByLabel(/Payment reference/).fill('UTR-E2E-001');
    await dialog.getByRole('button', { name: /Mark .* as paid/ }).click();
    await expect(finPage.getByText('e2e_sales1 marked as paid')).toBeVisible();
    await expect(finPage.getByRole('row', { name: /e2e_sales1/ }).first()).not.toContainText('Settle');   // moved to history
    await expect(finPage.getByRole('cell', { name: 'UTR-E2E-001' })).toBeVisible();

    // the statement opens for Finance
    const [popup] = await Promise.all([finPage.waitForEvent('popup'), finPage.getByRole('row', { name: /UTR-E2E-001/ }).getByRole('button', { name: 'Statement' }).click()]);
    await expect(popup.getByText('Payout statement')).toBeVisible();
    await expect(popup.getByText('UTR-E2E-001')).toBeVisible();

    // e2e_sales1 sees the payment, e2e_sales2 still waits
    const salesPage = await (await browser.newContext()).newPage();
    await loginUI(salesPage, 'sales1');
    await salesPage.goto('/my-earnings');
    await expect(salesPage.getByText(money(18000)).first()).toBeVisible();
    await expect(salesPage.getByText(/UTR-E2E-001/)).toBeVisible();
    const s2 = await (await client('sales2')).get('incentives/my/');
    expect(s2.body.payable).toBe('12000.00');
    await admin.dispose();
  });

  test('one Sales person: the share goes to them automatically; Admin has nothing to decide', async () => {
    const admin = await client('admin');
    const lead = await convertSeat({ admin, salesUsers: ['sales2'], course: await courseId(admin), name: uniq('One Sales ') });
    const needs = await admin.get('incentives/needs-allocation/');
    expect(JSON.stringify(needs.body)).not.toContain(lead.name);
    const mine = (await (await client('sales2')).get('incentives/my/')).body;
    expect(mine.entries.some((e) => e.lead_name === lead.name && e.status === 'payable')).toBeTruthy();
    await admin.dispose();
  });

  test('converting without a fee receipt is refused; with one it works', async () => {
    const admin = await client('admin');
    const lead = await convertSeat({ admin, salesUsers: ['sales1'], course: await courseId(admin), name: uniq('NoReceipt '), stopBeforeWin: true });
    const pw = await client('pw');
    const win = await stageId(pw, 'Fee Paid & Seat Converted');
    const refused = await pw.patch(`leads/${lead.id}/`, { stage: win });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toMatch(/receipt/i);
    expect((await pw.multipart('documents/', { lead: String(lead.id), file: pdf, category: 'fee_receipt' })).status).toBe(201);
    expect((await pw.patch(`leads/${lead.id}/`, { stage: win })).status).toBe(200);
    await admin.dispose(); await pw.dispose();
  });

  test('nobody except Finance/Admin can pay, and a payment cannot be repeated', async () => {
    const admin = await client('admin');
    const lead = await convertSeat({ admin, salesUsers: ['sales1'], course: await courseId(admin), name: uniq('Pay ') });
    const sales = await client('sales1');
    const sid = (await sales.get('users/me/')).body.id;
    expect((await sales.post('incentives/settle/', { user: sid, reference: 'x' })).status).toBe(403);
    const fin = await client('fin');
    const first = await fin.post('incentives/settle/', { user: sid, reference: 'UTR-E2E-002' });
    expect(first.status).toBe(201);
    const again = await fin.post('incentives/settle/', { user: sid, reference: 'UTR-E2E-002' });
    expect(again.status).toBe(400);
    expect((await sales.get('incentives/my/')).body.payable).toBe('0.00');
    expect(lead.id).toBeTruthy();
    await admin.dispose(); await sales.dispose(); await fin.dispose();
  });

  test('a rep sees only their own earnings, never someone else\'s statement', async () => {
    const fin = await client('fin');
    const ledger = (await fin.get('incentives/ledger/')).body;
    const other = ledger.find((s) => s.beneficiary_name === 'e2e_sales1');
    expect(other).toBeTruthy();
    const pw = await client('pw');
    const res = await pw.get(`incentives/${other.id}/statement/`);
    expect(res.status).toBe(404);
    await fin.dispose(); await pw.dispose();
  });
});
