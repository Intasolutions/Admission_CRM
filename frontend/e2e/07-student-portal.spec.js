// Phase 6: students get a login (their phone number), follow a 7-step journey and download their brochures;
// staff add a "what to do next" note and close the admission with proof that classes started.
import { test, expect } from '@playwright/test';
import { loginUI, client, makeLead, stageId, uniq, courseId, convertSeat, png, pdf, advance, SALES_STAGES, PASSWORD } from './helpers.js';

test.describe.configure({ mode: 'serial' });

async function signInStudent(page, username, password = PASSWORD) {
  await page.goto('/login?portal=student');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

const steps = (page, state) => page.locator(`ol[aria-label="Your admission journey"] li[data-state="${state}"]`);

let admin;
let course;
let otherCourse;
test.beforeAll(async () => {
  admin = await client('admin');
  course = await courseId(admin);
  const made = await admin.post('courses/', { name: uniq('E2E Other Course '), commissionable_amount: '1000.00' });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  otherCourse = made.body.id;
});
test.afterAll(async () => { await admin.dispose(); });

/** A converted seat with a student login already created through the API. */
async function seatWithLogin(name = uniq('Stu ')) {
  const lead = await convertSeat({ admin, course, name });
  const made = await admin.post(`leads/${lead.id}/create_student_login/`, { password: PASSWORD });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return { lead, username: made.body.username };
}

test.describe('staff create the login (UI)', () => {
  const name = uniq('Login ');
  let lead;

  test('Paperwork creates a login with a generated password; it is shown once; the student signs in with the phone number', async ({ page, browser }) => {
    lead = await convertSeat({ admin, course, name });
    await loginUI(page, 'pw');
    await page.goto(`/leads/${lead.id}`);
    const panel = page.getByRole('region', { name: 'Student portal' });
    await expect(panel.getByText('Pending action for the student')).toBeVisible();
    await panel.getByRole('button', { name: 'Create student login' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(lead.phone)).toBeVisible();
    await dialog.getByRole('button', { name: 'Create login' }).click();
    const password = (await page.getByTestId('generated-password').textContent()).trim();
    expect(password.length).toBeGreaterThanOrEqual(10);
    await expect(page.getByRole('dialog').getByText('It is shown only once')).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(panel.getByText('Student login is active')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Create student login' })).toHaveCount(0);

    // reload: the password is gone for good
    await page.reload();
    await expect(page.getByText(password)).toHaveCount(0);

    const student = await (await browser.newContext()).newPage();
    await signInStudent(student, lead.phone, password);
    await expect(student).toHaveURL(/\/student$/);
    await expect(student.getByRole('heading', { name: `Hello, ${name}` })).toBeVisible();
    await student.context().close();
  });

  test('a wrong password and a made-up phone number both fail with the same message', async ({ page }) => {
    for (const [user, pass] of [[lead.phone, 'wrong-password-1'], ['9000000000', PASSWORD]]) {
      await page.goto('/login?portal=student');
      await page.getByLabel('Username').fill(user);
      await page.getByLabel('Password').fill(pass);
      await page.getByRole('button', { name: /sign in|log in/i }).click();
      await expect(page.getByRole('alert')).toContainText('Invalid');
    }
  });

  test('people without the right permission do not get the login or class-start buttons', async ({ browser }) => {
    const sales = await client('sales1');
    const mine = await makeLead(sales);
    await sales.dispose();
    for (const [who, leadId] of [['sales1', mine.id], ['manager', lead.id], ['fin', lead.id], ['mkt', lead.id]]) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await loginUI(page, who);
      await page.goto(`/leads/${leadId}`);
      await expect(page.getByRole('button', { name: /Create student login|Confirm classes started/ })).toHaveCount(0);
      await ctx.close();
    }
  });

  test('a lead that has no phone number cannot get a login', async () => {
    const res = await admin.post('leads/', { name: uniq('NoPhone '), stage: await stageId(admin, 'New Lead') });
    if (res.status === 201) {
      const made = await admin.post(`leads/${res.body.id}/create_student_login/`, {});
      expect(made.status).toBe(400);
    } else {
      expect(res.status).toBe(400);                  // leads without a phone are refused at creation
    }
  });
});

test.describe('the student sees their own journey', () => {
  let s;
  test.beforeAll(async () => { s = await seatWithLogin(); });

  test('seven steps: six done, classes next; only the portal menu; staff pages bounce back', async ({ page }) => {
    await signInStudent(page, s.username);
    await expect(page).toHaveURL(/\/student$/);
    await expect(steps(page, 'done')).toHaveCount(6);
    await expect(steps(page, 'current')).toHaveCount(1);
    await expect(steps(page, 'current')).toContainText('Classes Started');
    await expect(steps(page, 'upcoming')).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Student Portal' }).getByRole('link')).toHaveCount(1);
    for (const staff of ['All Leads', 'Pipeline', 'Finance', 'My Earnings', 'Settings', 'Lost Vault']) {
      await expect(page.getByRole('link', { name: staff, exact: true })).toHaveCount(0);
    }
    for (const path of ['/leads', '/finance', '/settings/users', '/partner', '/']) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/student$/);
    }
    await expect(page.locator('body')).not.toContainText(/e2e_|assigned|incentive|commission|deal value/i);
  });

  test('the page title is set', async ({ page }) => {
    await signInStudent(page, s.username);
    await expect(page).toHaveTitle(/My admission journey/);
  });

  test('a staff member typing /student sees "Access denied"', async ({ page }) => {
    await loginUI(page, 'pw');
    await page.goto('/student');
    await expect(page.getByRole('heading', { name: /Access denied/i })).toBeVisible();
  });

  test('log out returns to the sign-in page and the portal is closed again', async ({ page }) => {
    await signInStudent(page, s.username);
    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto('/student');
    await expect(page).toHaveURL(/\/login/);
  });

  test('the layout fits a phone screen', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signInStudent(page, s.username);
    await expect(steps(page, 'done')).toHaveCount(6);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe('the "what to do next" note', () => {
  test('staff write it; the student sees it; clearing it removes it', async ({ page, browser }) => {
    const s = await seatWithLogin();
    const note = `Upload your marksheet ${uniq('')}`;
    await loginUI(page, 'pw');
    await page.goto(`/leads/${s.lead.id}`);
    const panel = page.getByRole('region', { name: 'Student portal' });
    await panel.getByLabel('Pending action for the student').fill(note);
    await panel.getByRole('button', { name: 'Save note' }).click();
    await expect(page.getByText('Saved. The student sees this on their page.')).toBeVisible();

    const student = await (await browser.newContext()).newPage();
    await signInStudent(student, s.username);
    await expect(student.getByRole('region', { name: 'What you need to do next' })).toContainText(note);

    await panel.getByLabel('Pending action for the student').fill('');
    await panel.getByRole('button', { name: 'Save note' }).click();
    await expect(page.getByText('Saved. The student sees this on their page.').last()).toBeVisible();
    await student.reload();
    await expect(student.getByRole('region', { name: 'What you need to do next' })).toHaveCount(0);
    await student.context().close();
  });

  test('a Sales rep may write the note on their own lead', async ({ page }) => {
    const sales = await client('sales1');
    const lead = await makeLead(sales);
    await sales.dispose();
    await loginUI(page, 'sales1');
    await page.goto(`/leads/${lead.id}`);
    const panel = page.getByRole('region', { name: 'Student portal' });
    await panel.getByLabel('Pending action for the student').fill('Bring original documents');
    await panel.getByRole('button', { name: 'Save note' }).click();
    await expect(page.getByText('Saved. The student sees this on their page.')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Create student login' })).toHaveCount(0);
  });
});

test.describe('brochures', () => {
  test('a student downloads their own course brochure and never sees another course\'s', async ({ page }) => {
    const mine = uniq('MyBrochure ');
    const theirs = uniq('OtherBrochure ');
    const a = await admin.multipart('brochures/', { title: mine, course: String(course), file: { name: 'b.pdf', mimeType: 'application/pdf', buffer: pdf.buffer } });
    const b = await admin.multipart('brochures/', { title: theirs, course: String(otherCourse), file: { name: 'o.pdf', mimeType: 'application/pdf', buffer: pdf.buffer } });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    const s = await seatWithLogin();
    await signInStudent(page, s.username);
    await expect(page.getByRole('button', { name: `Download: ${theirs}` })).toHaveCount(0);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: `Download: ${mine}` }).click()]);
    expect(download.suggestedFilename()).toBe(`${mine}.pdf`);

    // asking for the other brochure directly is refused
    const student = await client(s.username);
    expect((await student.get(`student/brochures/${b.body.id}/download/`)).status).toBe(404);
    expect((await student.get(`student/brochures/${a.body.id}/download/`)).status).toBe(200);
    await student.dispose();
  });
});

test.describe('the journey follows the stage', () => {
  test('early stages show early steps; the paperwork steps follow the lead; on-hold for lost with no reason shown', async ({ page }) => {
    const lead = await makeLead(admin, { course });
    const login = await admin.post(`leads/${lead.id}/create_student_login/`, { password: PASSWORD });
    expect(login.status).toBe(201);
    await signInStudent(page, login.body.username);
    await expect(steps(page, 'current')).toContainText('Counseling');
    await expect(steps(page, 'done')).toHaveCount(0);

    await advance(admin, lead, SALES_STAGES);                       // Course & College Selected
    await page.reload();
    await expect(steps(page, 'current')).toContainText('Course & College');
    await expect(steps(page, 'done')).toHaveCount(1);

    // Lost: the student sees only a neutral message
    const reasons = (await admin.get('lost-reasons/')).body;
    const reason = (Array.isArray(reasons) ? reasons : reasons.results)[0];
    const proof = await admin.multipart('documents/', { lead: String(lead.id), file: png });
    expect(proof.status).toBe(201);
    const lost = await admin.patch(`leads/${lead.id}/`, { stage: await stageId(admin, 'Lost'), lost_reason_ref: reason.id, lost_reason: 'Secret internal reason' });
    expect(lost.status, JSON.stringify(lost.body)).toBe(200);
    await page.reload();
    await expect(page.getByText('On hold')).toBeVisible();
    await expect(page.getByText('Please contact your counselor for the next steps.')).toBeVisible();
    await expect(steps(page, 'upcoming')).toHaveCount(7);
    await expect(page.locator('body')).not.toContainText(/lost|secret internal|reason/i);
  });

  test('Admin can change which student step a stage shows', async ({ page, browser }) => {
    const lead = await makeLead(admin, { course });
    const login = await admin.post(`leads/${lead.id}/create_student_login/`, { password: PASSWORD });
    const student = await (await browser.newContext()).newPage();
    await signInStudent(student, login.body.username);
    await expect(steps(student, 'current')).toContainText('Counseling');

    await loginUI(page, 'admin');
    await page.goto('/settings/stages');
    const stages = (await admin.get('stages/')).body;
    const stage = (Array.isArray(stages) ? stages : stages.results).find((x) => x.name === 'New Lead');
    await page.getByRole('button', { name: 'Edit stage New Lead' }).click();
    await page.locator(`#edit-sstep-${stage.id}`).selectOption({ label: '3. Documents' });
    await page.getByRole('button', { name: 'Update Stage' }).click();
    await expect(page.getByText('Stage updated')).toBeVisible();
    await student.reload();
    await expect(steps(student, 'current')).toContainText('Documents');
    await expect(steps(student, 'done')).toHaveCount(2);

    // put it back so the other tests see the standard journey
    await page.getByRole('button', { name: 'Edit stage New Lead' }).click();
    await page.locator(`#edit-sstep-${stage.id}`).selectOption({ label: '1. Counseling' });
    await page.getByRole('button', { name: 'Update Stage' }).click();
    await expect(page.getByText('Stage updated').last()).toBeVisible();
    await student.reload();
    await expect(steps(student, 'current')).toContainText('Counseling');
    await student.context().close();
  });
});

test.describe('classes started', () => {
  test('proof is required; a bad file is refused; with proof the journey completes and the lead locks', async ({ page, browser }) => {
    test.slow();   // two browser sessions and a full conversion before the class-start step
    const s = await seatWithLogin();
    const student = await (await browser.newContext()).newPage();
    await signInStudent(student, s.username);
    await expect(student.getByText('Completed')).toHaveCount(0);

    await loginUI(page, 'pw');
    await page.goto(`/leads/${s.lead.id}`);
    const panel = page.getByRole('region', { name: 'Student portal' });
    await panel.getByRole('button', { name: 'Confirm classes started' }).click();
    const dialog = page.getByRole('dialog');

    // no file
    await dialog.getByRole('button', { name: 'Confirm and close admission' }).click();
    await expect(page.getByText('Attach proof that classes have started.')).toBeVisible();
    // a program renamed to .png
    await dialog.getByLabel('Proof (PDF, JPG or PNG)').setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('MZ not an image') });
    await dialog.getByRole('button', { name: 'Confirm and close admission' }).click();
    await expect(dialog).toBeVisible();
    await expect(student.getByText('Completed')).toHaveCount(0);

    // real proof
    await dialog.getByLabel('Proof (PDF, JPG or PNG)').setInputFiles({ name: 'attendance.png', mimeType: 'image/png', buffer: png.buffer });
    await dialog.getByLabel('Note (optional)').fill('First day attended');
    await dialog.getByRole('button', { name: 'Confirm and close admission' }).click();
    await expect(page.getByText('Classes started. The admission is complete.')).toBeVisible();
    await expect(panel.getByText('Classes started. This admission is complete.')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Confirm classes started' })).toHaveCount(0);

    // Paperwork has no Audit tab; Admin sees the proof in the history
    await expect(page.getByRole('tab', { name: 'Audit' })).toHaveCount(0);
    const adminPage = await (await browser.newContext()).newPage();
    await loginUI(adminPage, 'admin');
    await adminPage.goto(`/leads/${s.lead.id}`);
    await adminPage.getByRole('tab', { name: 'Audit' }).click();
    await expect(adminPage.getByRole('link', { name: 'attendance.png' })).toBeVisible();
    await adminPage.context().close();

    await student.reload();
    await expect(student.getByText('Completed')).toBeVisible();
    await expect(student.getByText('Your admission journey is complete. Welcome to your classes!')).toBeVisible();
    await expect(steps(student, 'done')).toHaveCount(7);
    await student.context().close();

    // the lead is locked for Paperwork, still editable by Admin; the proof is on the record
    const pw = await client('pw');
    expect((await pw.patch(`leads/${s.lead.id}/`, { name: 'Changed' })).status).toBe(403);
    expect((await admin.patch(`leads/${s.lead.id}/`, { name: s.lead.name })).status).toBe(200);
    const audit = (await admin.get(`leads/${s.lead.id}/audit_logs/`)).body;
    expect(JSON.stringify(audit)).toContain('attendance.png');
    await pw.dispose();
  });

  test('the button only appears once the seat is converted', async ({ page }) => {
    const lead = await convertSeat({ admin, course, name: uniq('Early '), stopBeforeWin: true });
    await loginUI(page, 'pw');
    await page.goto(`/leads/${lead.id}`);
    const panel = page.getByRole('region', { name: 'Student portal' });
    await expect(panel.getByRole('button', { name: 'Create student login' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Confirm classes started' })).toHaveCount(0);
    const refused = await (await client('pw')).multipart(`leads/${lead.id}/confirm_class_start/`, { evidence: png });
    expect(refused.status).toBe(400);
  });
});

test.describe('walls', () => {
  test('a student, staff and a partner each only reach their own APIs', async () => {
    const s = await seatWithLogin();
    const student = await client(s.username);
    for (const url of ['leads/', 'documents/', 'incentives/my/', 'courses/', 'stages/', 'partner/leads/', 'users/', 'brochures/']) {
      expect((await student.get(url)).status, url).toBe(403);
    }
    expect((await student.get('users/me/')).body.role).toBe('student');
    expect((await student.get(`leads/${s.lead.id}/`)).status).toBe(403);
    expect((await student.patch(`leads/${s.lead.id}/`, { name: 'Hacked' })).status).toBe(403);
    expect((await student.post(`leads/${s.lead.id}/confirm_class_start/`, {})).status).toBe(403);
    expect((await student.post(`leads/${s.lead.id}/create_student_login/`, {})).status).toBe(403);
    await student.dispose();
    for (const who of ['admin', 'sales1', 'partner', 'pw']) {
      const c = await client(who);
      expect((await c.get('student/me/')).status, who).toBe(403);
      await c.dispose();
    }
  });

  test('two students cannot see each other', async () => {
    const a = await seatWithLogin(uniq('Alpha '));
    const b = await seatWithLogin(uniq('Bravo '));
    const ca = await client(a.username);
    const cb = await client(b.username);
    expect((await ca.get('student/me/')).body.name).toBe(a.lead.name);
    expect((await cb.get('student/me/')).body.name).toBe(b.lead.name);
    expect(JSON.stringify((await ca.get('student/me/')).body)).not.toContain(b.lead.name);
    await ca.dispose(); await cb.dispose();
  });

  test('deleting the lead switches the student login off', async ({ page }) => {
    const s = await seatWithLogin();
    expect((await admin.delete(`leads/${s.lead.id}/`)).status).toBe(204);
    await page.goto('/login?portal=student');
    await page.getByLabel('Username').fill(s.username);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: /sign in|log in/i }).click();
    await expect(page.getByRole('alert')).toContainText('Invalid');
  });

  test('the old seeded student account (no lead linked) gets nothing', async () => {
    const orphan = await client('student');
    expect((await orphan.get('student/me/')).status).toBe(403);
    await orphan.dispose();
  });
});
