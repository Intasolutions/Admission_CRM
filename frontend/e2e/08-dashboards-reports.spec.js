// Phase 7: role dashboards, reports, phone-sized screens and the full journey from website to completed admission.
import { test, expect } from '@playwright/test';
import { loginUI, client, makeLead, stageId, uniq, phone, courseId, convertSeat, png, advance, SALES_STAGES, PASSWORD, userId, USERS } from './helpers.js';

test.describe.configure({ mode: 'serial' });

let admin;
let course;
test.beforeAll(async () => {
  admin = await client('admin');
  course = await courseId(admin);
});
test.afterAll(async () => { await admin.dispose(); });

const card = (page, label) => page.locator('section[aria-label="Overview"] .glass-card', { hasText: label }).first();
const overviewOf = async (who) => { const c = await client(who); const r = await c.get('dashboard/overview/'); await c.dispose(); expect(r.status).toBe(200); return r.body; };
const overflowOf = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
// When a page is too wide, name the elements that stick out so the failure says what to fix
const wideElements = (page) => page.evaluate(() => [...document.querySelectorAll('body *')]
  .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1 && el.getBoundingClientRect().width > 0)
  .slice(0, 6).map((el) => `${el.tagName.toLowerCase()}${el.className ? `.${String(el.className).split(' ')[0]}` : ''} "${(el.textContent || '').trim().slice(0, 30)}" right=${Math.round(el.getBoundingClientRect().right)}`));

test.describe('dashboards by role', () => {
  test.beforeAll(async () => {
    // some work for everyone to see: a queue lead, a claimed lead, a converted seat
    await makeLead(admin, { name: uniq('Queue ') });
    const ids = await userId(admin, USERS.sales1);
    await makeLead(admin, { name: uniq('Mine '), assigned_to: ids });
    await convertSeat({ admin, course, name: uniq('Won ') });
  });

  test('Admin sees the company overview, and the numbers match the server', async ({ page }) => {
    await loginUI(page, 'admin');
    const o = await overviewOf('admin');
    await expect(page.locator('section[aria-label="Overview"]')).toHaveAttribute('data-kind', 'admin');
    await expect(page.getByRole('heading', { name: 'Company overview' })).toBeVisible();
    await expect(card(page, 'Leads in view')).toContainText(String(o.leads.total));
    await expect(card(page, 'Converted')).toContainText(String(o.leads.converted));
    await expect(card(page, 'Payable now')).toBeVisible();
    await expect(card(page, 'Active partner referrals')).toBeVisible();
    await expect(page.getByRole('table').filter({ hasText: 'Team workload' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Leads by stage' })).toContainText('Fee Paid & Seat Converted');
  });

  test('the Dashboard shows each fact once: no second set of cards or stage funnel under the overview', async ({ page }) => {
    await loginUI(page, 'admin');
    await expect(page.getByRole('heading', { name: 'Company overview' })).toBeVisible();
    for (const repeated of ['Total Leads', 'Due Follow-ups', 'Lead Conversion Funnel']) {
      await expect(page.getByText(repeated, { exact: true }), repeated).toHaveCount(0);
    }
    await expect(page.getByText(/total pipeline value/)).toBeVisible();                       // kept: shown with the forecast
    await expect(page.getByRole('link', { name: 'Full source report' })).toHaveAttribute('href', '/reports?tab=sources');
  });

  test('the Dashboard only asks for what the person may open (no refused requests in the browser)', async ({ browser }) => {
    test.slow();
    for (const who of ['pw', 'fin', 'mkt', 'sales1']) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const refused = [];
      page.on('response', (r) => { if (r.status() === 403 && r.url().includes('/api/')) refused.push(r.url()); });
      await loginUI(page, who);
      await page.waitForLoadState('networkidle');
      expect(refused, who).toEqual([]);
      await ctx.close();
    }
  });

  test('a Sales rep sees own work and the shared queue; never money for others, team tables or Paperwork stages', async ({ page }) => {
    await loginUI(page, 'sales1');
    const o = await overviewOf('sales1');
    await expect(page.getByRole('heading', { name: 'My sales work' })).toBeVisible();
    await expect(card(page, 'My open leads')).toContainText(String(o.mine.open));
    await expect(card(page, 'Shared queue')).toContainText(String(o.queue));
    expect(o.queue).toBeGreaterThan(0);
    await expect(card(page, 'Payable now')).toHaveCount(0);
    await expect(page.getByRole('table').filter({ hasText: 'Team workload' })).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Leads by stage' })).not.toContainText('Document Collection');
    await expect(card(page, 'My earnings waiting')).toBeVisible();
  });

  test('claiming a queue lead moves the numbers', async ({ page }) => {
    const before = await overviewOf('sales1');
    const lead = await makeLead(admin, { name: uniq('Claim me ') });
    await loginUI(page, 'sales1');
    await expect(card(page, 'Shared queue')).toContainText(String(before.queue + 1));
    await page.goto(`/leads/${lead.id}`);
    await page.getByRole('button', { name: 'Claim this lead' }).click();
    await expect(page.getByText('You now own this lead')).toBeVisible();
    await page.goto('/');
    await expect(card(page, 'Shared queue')).toContainText(String(before.queue));
    await expect(card(page, 'My open leads')).toContainText(String(before.mine.open + 1));
  });

  test('Paperwork sees its own desk', async ({ page }) => {
    await loginUI(page, 'pw');
    await expect(page.getByRole('heading', { name: 'Paperwork desk' })).toBeVisible();
    await expect(card(page, 'Shared queue')).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Leads by stage' })).toContainText('Fee Paid & Seat Converted');
    await expect(page.getByRole('list', { name: 'Leads by stage' })).not.toContainText('Contact Initiated');
  });

  test('a Marketer sees leads they brought and their own earnings', async ({ page }) => {
    await loginUI(page, 'mkt');
    await expect(page.getByRole('heading', { name: 'My leads and earnings' })).toBeVisible();
    await expect(card(page, 'My earnings waiting')).toBeVisible();
    await expect(card(page, 'Payable now')).toHaveCount(0);
  });

  test('Finance gets a payments overview and no empty lead cards', async ({ page }) => {
    await loginUI(page, 'fin');
    await expect(page.getByRole('heading', { name: 'Payments overview' })).toBeVisible();
    await expect(card(page, 'Payable now')).toBeVisible();
    await expect(card(page, 'Paid in the last 30 days')).toBeVisible();
    await expect(page.getByText('Total Leads')).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Leads by stage' })).toHaveCount(0);
  });

  test('a partner sees a summary on the first page', async ({ page }) => {
    const partner = await client('partner');
    expect((await partner.multipart('partner/leads/', { name: uniq('Dash '), phone: phone() })).status).toBe(201);
    await partner.dispose();
    await loginUI(page, 'partner');
    const summary = page.getByRole('group', { name: 'Summary' });
    await expect(summary).toContainText('Active referrals');
    await expect(summary).toContainText('Seats converted');
    await expect(summary).toContainText('Commission waiting');
    await summary.getByRole('link', { name: /Commission waiting/ }).click();
    await expect(page).toHaveURL(/\/partner\/earnings$/);
  });
});

test.describe('Reports', () => {
  const tabs = async (page) => (await page.getByRole('tab').allTextContents()).map((t) => t.trim());

  test('each role sees only the reports it may open', async ({ browser }) => {
    test.slow();   // signs in as every role through the real login screen
    const expected = {
      admin: ['Team & campaigns', 'Counsellors', 'Funnel', 'Lead sources', 'Lost reasons', 'Payouts', 'Proof completeness'],
      manager: ['Team & campaigns', 'Counsellors', 'Funnel', 'Lead sources', 'Lost reasons', 'Proof completeness'],
      sales1: ['Team & campaigns', 'Funnel', 'Lead sources'],
      mkt: ['Team & campaigns', 'Funnel', 'Lead sources'],
      fin: ['Payouts'],
    };
    for (const [who, want] of Object.entries(expected)) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await loginUI(page, who);
      await page.getByRole('navigation').getByRole('link', { name: 'Reports', exact: true }).click();
      await expect(page).toHaveURL(/\/reports$/);
      // The first visit loads the Reports code from the dev server on a cold start, which can take longer than 10 s
      await expect(page.getByRole('heading', { name: 'Reports', exact: true })).toBeVisible({ timeout: 30_000 });
      expect(await tabs(page), who).toEqual(want);
      await ctx.close();
    }
  });

  test('Paperwork and outside users have no Reports', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await loginUI(page, 'pw');
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Reports', exact: true })).toHaveCount(0);
    await page.goto('/reports');
    await expect(page.getByRole('heading', { name: /Access denied/i })).toBeVisible();
    await ctx.close();
    const partner = await client('partner');
    for (const url of ['dashboard/overview/', 'reports/funnel/', 'reports/sources/', 'reports/payouts/', 'reports/evidence/', 'reports/lost-reasons/']) {
      expect((await partner.get(url)).status, url).toBe(403);
    }
    await partner.dispose();
    const anon = await client('admin');                               // sanity: the same URLs work for Admin
    expect((await anon.get('reports/funnel/')).status).toBe(200);
    await anon.dispose();
  });

  test('the old Insights address still lands on Reports, and a tab can be opened by link', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/reports/insights');
    await expect(page).toHaveURL(/\/reports$/);
    await expect(page.getByRole('heading', { name: 'Reports', exact: true })).toBeVisible();
    await page.goto('/reports?tab=sources');
    await expect(page.getByRole('tab', { name: 'Lead sources' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('table', { name: 'Lead sources' })).toBeVisible();
  });

  test('Team & campaigns keeps the forecast tiles, campaign and rep tables, and Admin can export', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/reports');
    await expect(page.getByRole('tab', { name: 'Team & campaigns' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('Forecasted Revenue')).toBeVisible();
    await expect(page.getByRole('heading', { name: /Campaign Performance/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Sales Representative Performance/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Sales Funnel Conversion/ })).toHaveCount(0);   // the Funnel tab owns this now
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export Report' }).click();
    expect((await download).suggestedFilename()).toMatch(/\.csv$/);
  });

  test('the funnel shows each step and switches between the Sales and Paperwork team', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/reports?tab=funnel');
    const api = (await admin.get('reports/funnel/?pipeline=sales')).body;
    const table = page.getByRole('table', { name: 'Funnel' });
    await expect(table.getByRole('row')).toHaveCount(api.steps.length + 1);
    const first = api.steps[0];
    await expect(table.getByRole('row', { name: new RegExp(first.stage) })).toContainText(String(first.reached));
    await page.getByRole('button', { name: 'Paperwork team' }).click();
    await expect(table.getByRole('row', { name: /Document Collection/ })).toBeVisible();
    await expect(table.getByRole('row', { name: /Contact Initiated/ })).toHaveCount(0);
  });

  test('lead sources list every source with its conversion', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/reports');
    await page.getByRole('tab', { name: 'Lead sources' }).click();
    const table = page.getByRole('table', { name: 'Lead sources' });
    const api = (await admin.get('reports/sources/')).body.sources;
    await expect(table.getByRole('row')).toHaveCount(api.length + 1);
    await expect(table.getByRole('row', { name: /Admin \(single\)/ })).toBeVisible();
  });

  test('Lost reasons show why leads were lost', async ({ page }) => {
    const lead = await makeLead(admin, { name: uniq('Lost ') });
    const reasons = (await admin.get('lost-reasons/')).body;
    const reason = (Array.isArray(reasons) ? reasons : reasons.results).find((r) => r.name === 'Fees too high');
    expect((await admin.multipart('documents/', { lead: String(lead.id), file: png })).status).toBe(201);
    expect((await admin.patch(`leads/${lead.id}/`, { stage: await stageId(admin, 'Lost'), lost_reason_ref: reason.id })).status).toBe(200);
    await loginUI(page, 'admin');
    await page.goto('/reports');
    await page.getByRole('tab', { name: 'Lost reasons' }).click();
    await expect(page.getByRole('table', { name: 'Lost reasons' }).getByRole('row', { name: /Fees too high/ })).toBeVisible();
  });

  test('Payouts show what Finance has paid', async ({ browser }) => {
    test.slow();   // converts a seat, settles it, then reads the report as Finance
    const lead = await convertSeat({ admin, course, name: uniq('Pay ') });
    expect(lead.id).toBeTruthy();
    const fin = await client('fin');
    const sales = await userId(admin, USERS.sales1);
    const paid = await fin.post('incentives/settle/', { user: sales, reference: uniq('UTR-INS-'), paid_on: new Date().toISOString().slice(0, 10) });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    await fin.dispose();
    for (const who of ['fin', 'admin']) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await loginUI(page, who);
      await page.goto('/reports');
      if (who === 'admin') await page.getByRole('tab', { name: 'Payouts' }).click();
      await expect(page.getByRole('table', { name: 'Payouts per month' }).getByRole('row').nth(1)).toContainText(new Date().toISOString().slice(0, 7));
      await expect(page.getByRole('table', { name: 'Payouts per person' })).toContainText('e2e_sales1');
      await ctx.close();
    }
  });

  test('Proof completeness lists changes made without proof (Admin may skip the rule)', async ({ page }) => {
    const lead = await makeLead(admin, { name: uniq('NoProof ') });
    expect((await admin.patch(`leads/${lead.id}/`, { stage: await stageId(admin, 'Contact Initiated') })).status).toBe(200);
    await loginUI(page, 'admin');
    await page.goto('/reports');
    await page.getByRole('tab', { name: 'Proof completeness' }).click();
    await expect(page.getByText(/of \d+ stage changes had proof attached/)).toBeVisible();
    const gaps = page.getByRole('table', { name: 'Changes without proof' });
    await expect(gaps.getByRole('row', { name: new RegExp(lead.name) })).toContainText('e2e_admin');
    await page.getByLabel('Period').selectOption('7');
    await expect(page.getByRole('table', { name: 'Proof by person' })).toBeVisible();
  });
});

test.describe('phone-sized screens', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  for (const [who, paths] of [
    ['admin', ['/', '/reports', '/leads', '/finance', '/settings/incentives']],
    ['sales1', ['/', '/leads', '/my-earnings', '/reports']],
    ['fin', ['/', '/finance', '/reports']],
    ['partner', ['/partner', '/partner/submit', '/partner/earnings']],
  ]) {
    test(`${who}: no sideways scrolling`, async ({ page }) => {
      test.slow();   // a full page load per screen, and every Reports tab
      await loginUI(page, who);
      for (const path of paths) {
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        if (path === '/reports') {
          for (const tab of await page.getByRole('tab').all()) {
            await tab.click();
            await page.waitForLoadState('networkidle');
            expect(await overflowOf(page), `${who} ${path} ${await tab.textContent()}`).toBeLessThanOrEqual(1);
          }
        }
        const wide = await overflowOf(page);
        expect(wide, `${who} ${path} too wide: ${wide > 1 ? (await wideElements(page)).join(' | ') : ''}`).toBeLessThanOrEqual(1);
      }
    });
  }
});

test.describe('the whole journey, as the people involved would live it', () => {
  test('website inquiry, Sales queue, claim, proof at every step, handoff, seat, money, class start, completed student journey', async ({ browser }) => {
    test.slow();   // five people, every step with proof: it took over 60 s twice in a full run on a busy machine (21 s alone)
    // set-up that a real Admin does once: a published college and course
    const stamp = uniq('J');
    const college = await admin.post('colleges/', { name: `Journey College ${stamp}`, city: 'Pune', status: 'active' });
    expect(college.status, JSON.stringify(college.body)).toBe(201);
    const made = await admin.post('courses/', { name: `Journey Nursing ${stamp}`, commissionable_amount: '100000.00', college: college.body.id, status: 'active' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);

    // 1. a visitor asks about the course on the website
    const visitor = await (await browser.newContext()).newPage();
    const number = phone();
    await visitor.goto(`/site/courses/${made.body.slug}`);
    await visitor.getByLabel('Your name *').fill('Journey Student');
    await visitor.getByLabel('Phone number *').fill(number);
    await visitor.getByRole('button', { name: 'Request a call back' }).click();
    await expect(visitor.getByRole('status').filter({ hasText: /Thank you/ })).toBeVisible();

    // 2. Sales sees it in the shared queue and claims it
    const salesPage = await (await browser.newContext()).newPage();
    await loginUI(salesPage, 'sales1');
    await salesPage.goto('/leads');
    await salesPage.getByPlaceholder(/Search by name, phone/).fill('Journey Student');
    await salesPage.getByText('Journey Student').first().click();
    await salesPage.getByRole('button', { name: 'Claim this lead' }).click();
    await expect(salesPage.getByText('You now own this lead')).toBeVisible();
    const sales = await client('sales1');
    const found = (await sales.get(`leads/?search=${number}&no_pagination=true`)).body;
    const lead = (Array.isArray(found) ? found : found.results)[0];
    expect(lead.source).toBe('website');

    // 3. proof at every move, then the handoff releases it to Paperwork
    expect((await sales.patch(`leads/${lead.id}/`, { stage: await stageId(sales, 'Contact Initiated') })).status).toBe(400);   // no proof yet
    await sales.patch(`leads/${lead.id}/`, { course: made.body.id });
    await advance(sales, lead, [...SALES_STAGES, 'Handoff to Paperwork']);
    expect((await sales.get(`leads/${lead.id}/`)).status).toBe(404);
    await sales.dispose();

    // 4. Paperwork takes over, collects documents and converts the seat
    const pw = await client('pw');
    await advance(pw, lead, ['Document Collection', '10th & 12th Verification', 'Application Submitted', 'Offer Letter Received']);
    const noReceipt = await pw.patch(`leads/${lead.id}/`, { stage: await stageId(pw, 'Fee Paid & Seat Converted') });
    expect(noReceipt.status).toBe(400);                                                                                         // fee receipt first
    expect((await pw.multipart('documents/', { lead: String(lead.id), file: png, category: 'fee_receipt' })).status).toBe(201);
    expect((await pw.patch(`leads/${lead.id}/`, { stage: await stageId(pw, 'Fee Paid & Seat Converted') })).status).toBe(200);

    // 5. the money was split and Finance pays Sales
    const fin = await client('fin');
    const salesId = await userId(admin, USERS.sales1);
    const paid = await fin.post('incentives/settle/', { user: salesId, reference: uniq('UTR-J-'), paid_on: new Date().toISOString().slice(0, 10) });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    await fin.dispose();

    // 6. Paperwork gives the student a login through the screen; the student signs in
    const pwPage = await (await browser.newContext()).newPage();
    await loginUI(pwPage, 'pw');
    await pwPage.goto(`/leads/${lead.id}`);
    const panel = pwPage.getByRole('region', { name: 'Student portal' });
    await panel.getByRole('button', { name: 'Create student login' }).click();
    await pwPage.getByRole('dialog').getByLabel(/Password/).fill(PASSWORD);
    await pwPage.getByRole('dialog').getByRole('button', { name: 'Create login' }).click();
    await pwPage.getByRole('button', { name: 'Done' }).click();
    const student = await (await browser.newContext()).newPage();
    await student.goto('/login?portal=student');
    await student.getByLabel('Username').fill(number);
    await student.getByLabel('Password').fill(PASSWORD);
    await student.getByRole('button', { name: /sign in|log in/i }).click();
    await expect(student.getByRole('heading', { name: 'Hello, Journey Student' })).toBeVisible();
    await expect(student.locator('li[data-state="done"]')).toHaveCount(6);

    // 7. classes start: proof, then the student's journey is Completed and the lead is locked
    await panel.getByRole('button', { name: 'Confirm classes started' }).click();
    await pwPage.getByRole('dialog').getByLabel('Proof (PDF, JPG or PNG)').setInputFiles({ name: 'class.png', mimeType: 'image/png', buffer: png.buffer });
    await pwPage.getByRole('dialog').getByRole('button', { name: 'Confirm and close admission' }).click();
    await expect(pwPage.getByText('Classes started. The admission is complete.')).toBeVisible();
    await student.reload();
    await expect(student.getByText('Your admission journey is complete. Welcome to your classes!')).toBeVisible();
    expect((await pw.patch(`leads/${lead.id}/`, { name: 'Nope' })).status).toBe(403);
    await pw.dispose();

    // 8. management reports show the converted seat and no gaps in proof for this lead
    const report = (await admin.get('reports/evidence/?days=7')).body;
    expect(report.without_proof.filter((g) => g.lead === lead.id)).toEqual([]);
    expect((await admin.get('reports/sources/')).body.sources.find((s) => s.source === 'website').converted).toBeGreaterThan(0);
  });

  test('the Lost branch: hidden from Sales, found in the Vault, restored by Admin with a reason', async ({ browser }) => {
    const sales = await client('sales1');
    const lead = await makeLead(sales, { name: uniq('Branch ') });
    await advance(sales, lead, ['Contact Initiated']);
    const reasons = (await admin.get('lost-reasons/')).body;
    const reason = (Array.isArray(reasons) ? reasons : reasons.results)[0];
    expect((await sales.multipart('documents/', { lead: String(lead.id), file: png })).status).toBe(201);
    expect((await sales.patch(`leads/${lead.id}/`, { stage: await stageId(sales, 'Lost'), lost_reason_ref: reason.id })).status).toBe(200);
    expect((await sales.get(`leads/${lead.id}/`)).status).toBe(404);
    await sales.dispose();

    const page = await (await browser.newContext()).newPage();
    await loginUI(page, 'admin');
    await page.goto('/lost-vault');
    await page.getByLabel('Search lost leads').fill(lead.name);
    await expect(page.getByText(lead.name).first()).toBeVisible();
    const back = await client('admin');
    const restored = await back.post(`lost-vault/${lead.id}/restore/`, { stage: await stageId(back, 'Contact Initiated'), reason: 'Parent called back' });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    await back.dispose();
    const again = await client('sales1');
    expect((await again.get(`leads/${lead.id}/`)).status).toBe(200);
    await again.dispose();
  });
});
