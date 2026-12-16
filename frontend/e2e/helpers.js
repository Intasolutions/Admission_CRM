import { expect, request as pwRequest } from '@playwright/test';

export const API = 'http://localhost:8010/api/';
export const PASSWORD = 'E2e-pass-123';
export const USERS = {
  admin: 'e2e_admin', manager: 'e2e_manager', sales1: 'e2e_sales1', sales2: 'e2e_sales2',
  pw: 'e2e_pw', fin: 'e2e_fin', mkt: 'e2e_mkt',
  partner: 'e2e_partner', partner2: 'e2e_partner2', student: 'e2e_student',
};

let counter = 0;
export const uniq = (prefix = 'x') => `${prefix}${Date.now().toString().slice(-7)}${(counter += 1)}`;
// A valid-looking unique Indian mobile number
export const phone = () => `9${String(Date.now()).slice(-6)}${String(counter += 1).padStart(3, '0')}`.slice(0, 10);

/** Log in through the real login form. */
export async function loginUI(page, who) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(USERS[who] || who);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

/** A small API client for arranging data quickly (the screens are what we test, not the set-up). */
export async function client(who) {
  const ctx = await pwRequest.newContext({ baseURL: API });
  const res = await ctx.post('token/', { data: { username: USERS[who] || who, password: PASSWORD } });
  if (!res.ok()) throw new Error(`login failed for ${who}: ${res.status()}`);
  const { access } = await res.json();
  const headers = { Authorization: `Bearer ${access}` };
  const wrap = (method) => async (url, data, extra = {}) => {
    const response = await ctx[method](url, { headers, data, ...extra });
    let body = null;
    try { body = await response.json(); } catch { /* not json */ }
    return { status: response.status(), body, ok: response.ok(), response };
  };
  return { get: wrap('get'), post: wrap('post'), patch: wrap('patch'), put: wrap('put'), delete: wrap('delete'),
    multipart: async (url, multipart) => {
      const response = await ctx.post(url, { headers, multipart });
      let body = null; try { body = await response.json(); } catch { /* */ }
      return { status: response.status(), body, ok: response.ok() };
    },
    dispose: () => ctx.dispose() };
}

export async function stageId(api, name) {
  const { body } = await api.get('stages/');
  const list = Array.isArray(body) ? body : body.results;
  const found = list.find((s) => s.name === name);
  if (!found) throw new Error(`No stage called ${name}`);
  return found.id;
}

export async function userId(api, username) {
  const { body } = await api.get('users/');
  const list = Array.isArray(body) ? body : body.results;
  return list.find((u) => u.username === username).id;
}

export const png = { name: 'proof.png', mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') };
export const pdf = { name: 'doc.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF') };

/** Create a lead through the API as `who`; returns the lead JSON. */
let firstStage = null;
export async function makeLead(api, over = {}) {
  if (!firstStage) firstStage = await stageId(api, 'New Lead');
  const res = await api.post('leads/', { name: uniq('Lead '), phone: phone(), email: '', stage: firstStage, ...over });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

export async function expectNav(page, label, visible) {
  const link = page.getByRole('navigation').getByRole('link', { name: label, exact: true });
  if (visible) await expect(link).toBeVisible(); else await expect(link).toHaveCount(0);
}

/** Walk a lead through stages like a real rep: proof first, then the move (the server requires proof per stage). */
export async function advance(api, lead, stageNames) {
  for (const name of stageNames) {
    const proof = await api.multipart('documents/', { lead: String(lead.id), file: png });
    expect(proof.status, JSON.stringify(proof.body)).toBe(201);
    const move = await api.patch(`leads/${lead.id}/`, { stage: await stageId(api, name) });
    expect(move.status, `${name}: ${JSON.stringify(move.body)}`).toBe(200);
  }
}
export const SALES_STAGES = ['Contact Initiated', 'Counseling Done', 'Course & College Selected'];

export const PAPERWORK_STAGES = ['Document Collection', '10th & 12th Verification', 'Application Submitted', 'Offer Letter Received'];

export async function courseId(api, name = 'E2E B.Sc Nursing') {
  const { body } = await api.get('courses/');
  return (Array.isArray(body) ? body : body.results).find((c) => c.name === name).id;
}

/**
 * Take a brand-new lead all the way to "Fee Paid & Seat Converted" like the real teams do.
 * `salesWorkers` (api clients) each do some work; the lead is passed to the next one in turn.
 */
export async function convertSeat({ admin, salesUsers = ['sales1'], course, name, extra = {}, stopBeforeWin = false, existingLead = null }) {
  const sales = [];
  for (const who of salesUsers) sales.push({ who, api: await client(who) });
  const ids = {};
  for (const { who } of sales) ids[who] = await userId(admin, USERS[who]);
  let lead = existingLead;
  if (lead) {
    const set = await admin.patch(`leads/${lead.id}/`, { assigned_to: ids[salesUsers[0]], course });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
  } else {
    lead = await makeLead(admin, { name: name || uniq('Seat '), course, assigned_to: ids[salesUsers[0]], ...extra });
  }
  const steps = [...SALES_STAGES];
  for (let i = 0; i < salesUsers.length; i += 1) {
    if (i > 0) await admin.patch(`leads/${lead.id}/`, { assigned_to: ids[salesUsers[i]] });
    const mine = steps.splice(0, i === salesUsers.length - 1 ? steps.length : 1);
    await advance(sales[i].api, lead, mine);
  }
  const lastSales = sales[sales.length - 1].api;
  expect((await lastSales.multipart('documents/', { lead: String(lead.id), file: png })).status).toBe(201);
  expect((await lastSales.patch(`leads/${lead.id}/`, { stage: await stageId(lastSales, 'Handoff to Paperwork') })).status).toBe(200);
  const pw = await client('pw');
  await advance(pw, lead, PAPERWORK_STAGES);
  if (stopBeforeWin) { await pw.dispose(); for (const s of sales) await s.api.dispose(); return lead; }
  const receipt = await pw.multipart('documents/', { lead: String(lead.id), file: pdf, category: 'fee_receipt' });
  expect(receipt.status, JSON.stringify(receipt.body)).toBe(201);
  const done = await pw.patch(`leads/${lead.id}/`, { stage: await stageId(pw, 'Fee Paid & Seat Converted') });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  await pw.dispose();
  for (const s of sales) await s.api.dispose();
  return lead;
}
