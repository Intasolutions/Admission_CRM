// Phase 4: more than one pipeline, each with its own stages and its own form fields.
// Everything an Admin does here is done through the screens; the API is only used to arrange and to check.
import { test, expect } from '@playwright/test';
import { loginUI, client, makeLead, userId, uniq, phone } from './helpers.js';

const rows = (body) => (Array.isArray(body) ? body : (body?.results || []));

test.describe('pipelines with their own stages and fields', () => {
  test.describe.configure({ mode: 'serial' });

  const pipelineName = uniq('Short courses ');
  const copyName = `${pipelineName} (copy)`;
  const fieldLabel = uniq('Exam score ');
  let admin;
  let pipeline;      // the pipeline created in the first test

  test.beforeAll(async () => { admin = await client('admin'); });

  // Leave the shared database as it was found: leads go back to the default pipeline, then the test pipelines are deleted
  test.afterAll(async () => {
    try {
      const all = rows((await admin.get('pipelines/')).body);
      const fallback = all.find((p) => p.is_default);
      const mine = all.filter((p) => p.name === pipelineName || p.name === copyName);
      for (const p of mine) {
        const leads = rows((await admin.get(`leads/?pipeline_id=${p.id}&no_pagination=true`)).body);
        for (const lead of leads) {
          await admin.post(`leads/${lead.id}/change_pipeline/`, { pipeline_id: fallback.id, reason: 'e2e clean-up' });
        }
      }
      for (const p of mine) await admin.delete(`pipelines/${p.id}/`);
    } catch { /* clean-up must never fail the run */ }
    await admin.dispose();
  });

  test('an Admin creates a pipeline, adds two stages and a required field', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/settings/pipelines');
    await expect(page.getByRole('heading', { name: 'Pipelines', level: 1 })).toBeVisible();

    await page.getByRole('button', { name: 'New pipeline' }).click();
    await page.locator('#pipeline-name').fill(pipelineName);
    await page.getByRole('button', { name: 'Create pipeline' }).click();
    await expect(page).toHaveURL(/\/settings\/pipelines\/\d+\?tab=stages/);
    await expect(page.getByRole('heading', { name: new RegExp(pipelineName), level: 1 })).toBeVisible();

    for (const stage of ['First call', 'Second call']) {
      await page.getByRole('button', { name: 'Add Stage' }).click();
      await page.locator('#new-stage-name').fill(stage);
      await page.getByRole('button', { name: 'Save Stage' }).click();
      await expect(page.getByText(`Stage "${stage}" added`)).toBeVisible();
    }

    await page.getByRole('tab', { name: 'Fields' }).click();
    await page.getByRole('button', { name: 'Create a new field' }).click();
    await page.locator('#newfield-label').fill(fieldLabel);
    await page.locator('#newfield-required-mode').selectOption({ label: 'Yes, always' });
    await page.getByRole('button', { name: 'Create field' }).click();
    await expect(page.getByText(`${fieldLabel} added to this pipeline`)).toBeVisible();
    const fieldList = page.getByRole('list', { name: 'Fields of this pipeline' });
    await expect(fieldList.getByText(fieldLabel)).toBeVisible();
    await expect(fieldList.getByText('Required', { exact: true })).toBeVisible();

    // What the server now holds
    pipeline = rows((await admin.get('pipelines/')).body).find((p) => p.name === pipelineName);
    expect(pipeline, 'the pipeline exists').toBeTruthy();
    const stages = rows((await admin.get(`stages/?pipeline_id=${pipeline.id}`)).body);
    // a new pipeline now starts with its Lost, Next Intake and Domestic stages (Phase 11): look at the stages added here
    expect(stages.filter((s) => s.kind === 'open').map((s) => s.name).sort()).toEqual(['First call', 'Second call']);
    expect(stages.filter((s) => ['lost', 'next_intake', 'domestic'].includes(s.kind))).toHaveLength(3);
    const fields = (await admin.get(`pipelines/${pipeline.id}/fields/`)).body;
    expect(fields.find((f) => f.label === fieldLabel)).toMatchObject({ required: true });
  });

  test('a lead in that pipeline is refused without the required field, then saved with it', async ({ page }) => {
    const name = uniq('Asha ');
    await loginUI(page, 'admin');
    await page.goto('/leads');
    await page.getByRole('button', { name: 'Create Lead' }).click();
    await page.locator('#lead-name').fill(name);
    await page.locator('#lead-phone').fill(phone());
    await page.locator('#lead-pipeline').selectOption({ label: pipelineName });
    await expect(page.getByLabel(fieldLabel)).toBeVisible();

    // First without the field: the server's sentence shows under the field and nothing is saved
    await page.getByRole('button', { name: 'Create Lead' }).last().click();
    await expect(page.getByText(`${fieldLabel} is required.`)).toBeVisible();
    expect(rows((await admin.get(`leads/?pipeline_id=${pipeline.id}&no_pagination=true`)).body).some((l) => l.name === name)).toBe(false);

    // Then with it
    await page.getByLabel(fieldLabel).fill('650');
    await page.getByRole('button', { name: 'Create Lead' }).last().click();
    await expect(page.getByText('Lead created successfully')).toBeVisible();

    const saved = rows((await admin.get(`leads/?pipeline_id=${pipeline.id}&no_pagination=true`)).body).find((l) => l.name === name);
    expect(saved, 'the lead is in the new pipeline').toBeTruthy();
    expect(saved.pipeline_name).toBe(pipelineName);
    expect(saved.missing_required || []).toHaveLength(0);
  });

  test('an Admin copies a pipeline and the copy keeps its stages and fields', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/settings/pipelines');
    await page.getByRole('button', { name: `Copy ${pipelineName}`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Copy this pipeline' });
    await dialog.getByLabel('Name of the new pipeline').fill(copyName);
    await dialog.getByRole('button', { name: 'Copy pipeline' }).click();
    await expect(page.getByText(`Copied as "${copyName}"`)).toBeVisible();
    await expect(page.getByRole('heading', { name: copyName, level: 2 })).toBeVisible();

    const copy = rows((await admin.get('pipelines/')).body).find((p) => p.name === copyName);
    expect(copy, 'the copy exists').toBeTruthy();
    expect(rows((await admin.get(`stages/?pipeline_id=${copy.id}`)).body).filter((s) => s.kind === 'open').map((s) => s.name).sort()).toEqual(['First call', 'Second call']);
    const fields = (await admin.get(`pipelines/${copy.id}/fields/`)).body;
    expect(fields.find((f) => f.label === fieldLabel)).toMatchObject({ required: true });
  });

  test('an archived pipeline is no longer offered for new leads', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/settings/pipelines');
    await page.getByRole('button', { name: `Archive ${copyName}`, exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByText(`${copyName} archived`)).toBeVisible();
    await expect(page.getByTestId(/^pipeline-row-/).filter({ hasText: copyName }).getByText('Archived', { exact: true })).toBeVisible();

    await page.goto('/leads');
    await page.getByRole('button', { name: 'Create Lead' }).click();
    const choices = page.locator('#lead-pipeline option');
    await expect.poll(async () => (await choices.allTextContents()).includes(pipelineName)).toBe(true);
    expect((await choices.allTextContents()).some((text) => text.includes(copyName))).toBe(false);
  });

  test('an Admin moves a lead to another pipeline with a reason', async ({ page }) => {
    const lead = await makeLead(admin, { name: uniq('Mover ') });
    await loginUI(page, 'admin');
    await page.goto(`/leads/${lead.id}`);
    await page.getByRole('button', { name: 'Change pipeline' }).click();
    const dialog = page.getByRole('dialog', { name: 'Change pipeline' });
    await dialog.locator('#change-pipeline-target').selectOption({ label: pipelineName });

    // The reason is required
    await dialog.getByRole('button', { name: 'Move lead' }).click();
    await expect(dialog.getByText('Write why this lead is moving to another pipeline.')).toBeVisible();

    await dialog.locator('#change-pipeline-reason').fill('Wants a short course instead');
    await dialog.getByRole('button', { name: 'Move lead' }).click();
    await expect(page.getByText(`Pipeline: ${pipelineName}`)).toBeVisible();
    // The new pipeline asks for a detail this lead does not have yet
    await expect(page.getByRole('note', { name: 'Missing required details' })).toContainText(fieldLabel);

    const moved = (await admin.get(`leads/${lead.id}/`)).body;
    expect(moved.pipeline_name).toBe(pipelineName);
  });

  test('a Sales rep does not see the Change pipeline button', async ({ page }) => {
    const salesId = await userId(admin, 'e2e_sales1');
    const lead = await makeLead(admin, { name: uniq('Mine '), assigned_to: salesId });
    await loginUI(page, 'sales1');
    await page.goto(`/leads/${lead.id}`);
    await expect(page.getByText(lead.name).first()).toBeVisible();
    await expect(page.getByText(/Pipeline: /).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Change pipeline' })).toHaveCount(0);

    // and the server agrees
    const sales = await client('sales1');
    const refused = await sales.post(`leads/${lead.id}/change_pipeline/`, { pipeline_id: pipeline.id, reason: 'trying' });
    expect(refused.status).toBe(403);
    await sales.dispose();
  });
});
