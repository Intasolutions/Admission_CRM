// Phase 5: a course can start its enquiries in its own pipeline and ask that pipeline's website questions;
// a person can be limited to some pipelines. The screens are tested; the API arranges the data and checks the result.
import { test, expect } from '@playwright/test';
import { loginUI, client, makeLead, userId, uniq, phone } from './helpers.js';

const rows = (body) => (Array.isArray(body) ? body : (body?.results || []));

test.describe.configure({ mode: 'serial' });

test.describe('pipelines on the website and who can work in which pipeline', () => {
  const pipelineName = uniq('Diploma ');
  const questionLabel = uniq('Highest marks ');
  const college = uniq('Pipeline College ');
  const course = uniq('Diploma course ');
  const visitorPhone = phone();
  let admin;
  let pipeline;
  let defaultPipeline;
  let courseRow;

  test.beforeAll(async () => {
    admin = await client('admin');
    defaultPipeline = rows((await admin.get('pipelines/')).body).find((p) => p.is_default);
    const copy = await admin.post(`pipelines/${defaultPipeline.id}/copy/`, { name: pipelineName });
    expect(copy.status, JSON.stringify(copy.body)).toBe(201);
    pipeline = copy.body;
    const field = await admin.post('pipeline-fields/', {
      pipeline_id: pipeline.id, required: true, on_website: true,
      new_field: { label: questionLabel, field_type: 'text' },
    });
    expect(field.status, JSON.stringify(field.body)).toBe(201);
    const col = await admin.post('colleges/', { name: college, city: 'Pune', state: 'MH', description: 'A friendly campus.', status: 'active' });
    expect(col.status, JSON.stringify(col.body)).toBe(201);
    const crs = await admin.post('courses/', { name: course, college: col.body.id, duration: '2 years', status: 'active' });
    expect(crs.status, JSON.stringify(crs.body)).toBe(201);
    courseRow = crs.body;
  });

  // Leave the shared database as it was found
  test.afterAll(async () => {
    try {
      const salesId = await userId(admin, 'e2e_sales2');
      await admin.patch(`users/${salesId}/`, { pipeline_ids: [] });
      const leads = rows((await admin.get(`leads/?pipeline_id=${pipeline.id}&no_pagination=true`)).body);
      for (const lead of leads) {
        await admin.post(`leads/${lead.id}/change_pipeline/`, { pipeline_id: defaultPipeline.id, reason: 'e2e clean-up' });
      }
      await admin.patch(`courses/${courseRow.id}/`, { pipeline_id: null, status: 'archived' });
      await admin.delete(`pipelines/${pipeline.id}/`);
    } catch { /* clean-up must never fail the run */ }
    await admin.dispose();
  });

  test('Admin gives the course its own pipeline; the website then asks that pipeline\'s question', async ({ page, browser }) => {
    await loginUI(page, 'admin');
    await page.goto('/settings/catalog');
    await page.getByRole('tab', { name: 'Courses' }).click();
    await page.getByRole('button', { name: `Edit ${course}` }).click();
    await page.getByLabel('Pipeline for enquiries about this course').selectOption({ label: pipelineName });
    await page.getByRole('button', { name: 'Save course' }).click();
    await expect(page.getByText('Course saved')).toBeVisible();

    const visitor = await (await browser.newContext()).newPage();
    await visitor.goto(`/site/courses/${courseRow.slug}`);
    await expect(visitor.getByLabel(`${questionLabel} *`)).toBeVisible();

    // the question is required: the visitor is told before anything is sent
    await visitor.getByLabel('Your name *').fill('Asha Menon');
    await visitor.getByLabel('Phone number *').fill(visitorPhone);
    await visitor.getByRole('button', { name: 'Request a call back' }).click();
    await expect(visitor.getByText(`${questionLabel} is required.`)).toBeVisible();

    await visitor.getByLabel(`${questionLabel} *`).fill('87 percent');
    await visitor.getByRole('button', { name: 'Request a call back' }).click();
    await expect(visitor.getByRole('status').filter({ hasText: /Thank you/ })).toBeVisible();

    // the lead started in the course's pipeline and kept the answer
    const found = rows((await admin.get(`leads/?search=${visitorPhone}&no_pagination=true`)).body)[0];
    expect(found.pipeline_id).toBe(pipeline.id);
    const detail = (await admin.get(`leads/${found.id}/`)).body;
    expect(JSON.stringify(detail.custom_values)).toContain('87 percent');
  });

  test('Admin limits one salesperson to that pipeline on the Users screen', async ({ page }) => {
    const mine = await makeLead(admin, { name: uniq('Default pipeline lead ') });   // a lead in the default pipeline
    await loginUI(page, 'admin');
    await page.goto('/settings/users');
    await page.getByLabel('Search users').fill('e2e_sales2');
    await page.getByRole('button', { name: /^Edit / }).first().click();
    await page.getByTestId(`user-pipeline-${pipeline.id}`).check();
    await page.getByRole('button', { name: "Save changes" }).click();
    await expect(page.getByText('User updated')).toBeVisible();

    const sales = await client('sales2');
    const visible = rows((await sales.get('pipelines/')).body);
    expect(visible.map((p) => p.id)).toEqual([pipeline.id]);
    // the default pipeline's lead is invisible to this person, even though they are in the Sales team
    expect((await sales.get(`leads/${mine.id}/`)).status).toBe(404);
    const refused = await sales.post('leads/', { name: uniq('Nope '), phone: phone(), pipeline_id: defaultPipeline.id });
    expect(refused.status).toBe(400);
    await sales.dispose();
  });

  test('a person limited to a pipeline cannot change their own limit', async () => {
    const sales = await client('sales2');
    const me = (await sales.get('users/me/')).body;
    const attempt = await sales.patch(`users/${me.id}/`, { pipeline_ids: [] });
    expect([400, 403]).toContain(attempt.status);
    await sales.dispose();
  });
});
