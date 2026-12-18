// Phase 11: the Stage library. Stages are searchable and addable, a pipeline keeps its own linked copy of a library stage,
// and the pipelines are updated together only when an Admin presses "Update pipelines".
// Everything an Admin does here is done through the screens; the API is only used to arrange the data and to check it.
import { test, expect } from '@playwright/test';
import { loginUI, client, expectNav, uniq } from './helpers.js';

const rows = (body) => (Array.isArray(body) ? body : (body?.results || []));

test.describe('the Stage library', () => {
  test.describe.configure({ mode: 'serial' });

  const tag = uniq('SL');
  const visitName = `${tag} Visit`;
  const phoneName = `${tag} Phone interview`;
  const tourName = `${tag} Campus tour`;
  const pipelineName = `${tag} Weekend pipeline`;
  const copyName = `${tag} Second pipeline`;
  const campaignName = `${tag} Tour campaign`;
  let admin;
  let pipeline;
  let entry;

  test.beforeAll(async () => {
    admin = await client('admin');
  });

  // Leave the shared database as it was found: this test's campaign, then its pipelines, then its library stages go
  test.afterAll(async () => {
    try {
      const mine = (name) => String(name || '').includes(tag);
      for (const c of rows((await admin.get('campaigns/')).body).filter((x) => mine(x.name))) await admin.delete(`campaigns/${c.id}/`);
      for (const p of rows((await admin.get('pipelines/')).body).filter((x) => mine(x.name))) await admin.delete(`pipelines/${p.id}/`);
      for (const s of rows((await admin.get(`stage-library/?q=${tag}&include_archived=true`)).body)) await admin.delete(`stage-library/${s.id}/`);
    } catch { /* clean-up must never fail the run */ }
    await admin.dispose();
  });

  test('an Admin finds the old stages in the library and adds a new one', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/settings/stage-library');
    await expect(page.getByRole('heading', { name: 'Stage library', level: 1 })).toBeVisible();

    // The stages that already existed are in the library, and the search narrows them
    await page.locator('#library-search').fill('counsel');
    await expect(page.getByRole('heading', { name: /Counseling Done/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'New Lead' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Add stage', exact: true }).click();
    await page.locator('#lib-new-name').fill(visitName);
    await page.locator('#lib-new-probability').fill('30');
    await page.getByRole('button', { name: 'Save to library' }).click();
    await expect(page.getByText(`“${visitName}” added to the Stage library`)).toBeVisible();

    await page.locator('#library-search').fill(tag);
    const row = page.getByTestId(/^library-row-/).filter({ hasText: visitName });
    await expect(row.getByText('not used in any pipeline')).toBeVisible();

    // The same name cannot be made twice
    await page.getByRole('button', { name: 'Add stage', exact: true }).click();
    await page.locator('#lib-new-name').fill(visitName.toUpperCase());
    await page.getByRole('button', { name: 'Save to library' }).click();
    await expect(page.getByText(/already has a stage called/)).toBeVisible();

    entry = rows((await admin.get(`stage-library/?q=${encodeURIComponent(visitName)}`)).body).find((s) => s.name === visitName);
    expect(entry, 'the library stage exists').toBeTruthy();
    expect(entry).toMatchObject({ probability: 30, used_in_count: 0, kind: 'open' });
  });

  test('a new pipeline starts with its exit stages and takes a stage from the library, and a brand-new stage goes into the library too', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/settings/pipelines');
    await page.getByRole('button', { name: 'New pipeline' }).click();
    await page.locator('#pipeline-name').fill(pipelineName);
    await expect(page.locator('#pipeline-exit-stages')).toBeChecked();
    await page.getByRole('button', { name: 'Create pipeline' }).click();
    await expect(page).toHaveURL(/\/settings\/pipelines\/\d+\?tab=stages/);
    await expect(page.getByRole('heading', { name: new RegExp(pipelineName), level: 1 })).toBeVisible();
    await expect(page.getByText('Next Intake').first()).toBeVisible();
    await expect(page.getByText('Domestic').first()).toBeVisible();

    // Search the library and add a stage from it
    await page.getByRole('button', { name: 'Add Stage' }).click();
    await page.getByLabel('Search the Stage library').fill(tag);
    await page.getByRole('button', { name: `Add ${visitName}` }).click();
    await expect(page.getByText(`Stage "${visitName}" added from the library`)).toBeVisible();
    await expect(page.getByText('already here')).toBeVisible();
    await expect(page.getByText(/From the Stage library \(used in 1 pipeline\)/)).toBeVisible();

    // A stage nobody has yet: typing it offers "Create ... as a new stage"; it is kept in the library by default
    await page.getByLabel('Search the Stage library').fill(phoneName);
    await page.getByRole('button', { name: `Create “${phoneName}” as a new stage` }).click();
    await expect(page.locator('#new-stage-name')).toHaveValue(phoneName);
    await expect(page.locator('#new-stage-library')).toBeChecked();
    await page.getByRole('button', { name: 'Save Stage' }).click();
    await expect(page.getByText(`Stage "${phoneName}" added`, { exact: true })).toBeVisible();

    // What the server holds: the open stages come before the exit stages, both are linked to the library
    pipeline = rows((await admin.get('pipelines/')).body).find((p) => p.name === pipelineName);
    const stages = rows((await admin.get(`stages/?pipeline_id=${pipeline.id}`)).body).sort((a, b) => a.order - b.order);
    expect(stages.map((s) => s.name).slice(0, 2)).toEqual([visitName, phoneName]);
    expect(stages.filter((s) => ['lost', 'next_intake', 'domestic'].includes(s.kind))).toHaveLength(3);
    expect(stages.every((s) => s.library_stage)).toBe(true);
    const made = rows((await admin.get(`stage-library/?q=${encodeURIComponent(phoneName)}`)).body).find((s) => s.name === phoneName);
    expect(made, 'the new stage is in the library').toBeTruthy();
    expect(made.used_in_count).toBe(1);
  });

  test('changing a library stage changes nothing until an Admin presses Update pipelines', async ({ page }) => {
    // A second pipeline with its own copy of the stages
    const copied = await admin.post(`pipelines/${pipeline.id}/copy/`, { name: copyName });
    expect(copied.status).toBe(201);
    entry = rows((await admin.get(`stage-library/?q=${encodeURIComponent(visitName)}`)).body).find((s) => s.name === visitName);
    expect(entry.used_in_count).toBe(2);

    await loginUI(page, 'admin');
    await page.goto('/settings/stage-library');
    await page.locator('#library-search').fill(visitName);
    const row = page.getByTestId(`library-row-${entry.id}`);
    await expect(row.getByText('used in 2 pipelines')).toBeVisible();
    await row.getByRole('button', { name: `Show where ${visitName} is used` }).click();
    await expect(row.getByRole('link', { name: pipelineName })).toBeVisible();
    await expect(row.getByRole('link', { name: copyName })).toBeVisible();

    await row.getByRole('button', { name: `Edit ${visitName}`, exact: true }).click();
    await page.locator(`#lib-edit-${entry.id}-color`).fill('#ff0000');
    await page.locator(`#lib-edit-${entry.id}-plabel`).fill('We visited them');
    await page.getByRole('button', { name: 'Save library stage' }).click();
    await expect(page.getByText('Library stage updated. The pipelines have not changed.')).toBeVisible();

    // Nothing changed in the pipelines yet
    const before = rows((await admin.get(`stages/?pipeline_id=${pipeline.id}`)).body).find((s) => s.name === visitName);
    expect(before.color).not.toBe('#ff0000');
    await expect(row.getByText('2 copies look different')).toBeVisible();

    // The preview lists both pipelines; nothing is ticked that is not safe
    await row.getByRole('button', { name: `Update pipelines with ${visitName}` }).click();
    const dialog = page.getByRole('dialog', { name: `Update pipelines with “${visitName}”` });
    await expect(dialog.getByText(pipelineName)).toBeVisible();
    await expect(dialog.getByText(copyName)).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: `Colour in ${pipelineName}` })).toBeChecked();
    await expect(dialog.getByRole('checkbox', { name: `Words partners see in ${copyName}` })).toBeChecked();
    await dialog.getByRole('button', { name: 'Update 2 stages' }).click();
    await expect(page.getByText('2 stages updated')).toBeVisible();
    await expect(row.getByText(/copies look different/)).toHaveCount(0);

    // What the server holds: colour and words follow, the forecast % and the team stay each pipeline's own
    for (const p of [pipeline.id, copied.body.id]) {
      const stage = rows((await admin.get(`stages/?pipeline_id=${p}`)).body).find((s) => s.name === visitName);
      expect(stage).toMatchObject({ color: '#ff0000', partner_label: 'We visited them', probability: 30 });
    }
  });

  test('a stage can stop following the library', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto(`/settings/pipelines/${pipeline.id}?tab=stages`);
    await page.getByRole('button', { name: `Edit stage ${visitName}` }).click();
    await expect(page.getByText(/From the Stage library:/)).toBeVisible();
    await page.getByRole('button', { name: 'Stop following the library' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Stop following' }).click();
    await expect(page.getByText('This stage now stands on its own')).toBeVisible();

    const stage = rows((await admin.get(`stages/?pipeline_id=${pipeline.id}`)).body).find((s) => s.name === visitName);
    expect(stage.library_stage).toBeNull();
    expect(rows((await admin.get(`stage-library/?q=${encodeURIComponent(visitName)}`)).body).find((s) => s.name === visitName).used_in_count).toBe(1);
  });

  test('the campaign form adds a stage from the library to the pipeline it makes', async ({ page }) => {
    const made = await admin.post('stage-library/', { name: tourName, kind: 'open', team: 'sales', color: '#0ea5e9', probability: 45 });
    expect(made.status).toBe(201);
    await loginUI(page, 'admin');
    await page.goto('/campaigns');
    await page.getByRole('button', { name: 'New Campaign' }).click();
    await page.locator('#camp-name').fill(campaignName);
    await page.getByRole('radio', { name: 'Make a new pipeline from the old stages' }).check();
    await expect(page.getByRole('list', { name: 'Stages of the new pipeline' })).toBeVisible();

    await page.getByLabel('Add a stage from the Stage library').fill(tag);
    await page.getByRole('button', { name: `Add ${tourName}` }).click();
    await expect(page.getByLabel(`Name of ${tourName}`)).toHaveValue(tourName);
    await expect(page.getByText('from the library').first()).toBeVisible();
    // it cannot be added twice
    await expect(page.getByText('already added')).toBeVisible();
    // the three exit stages are never offered here: they come with the pipeline
    await page.getByLabel('Add a stage from the Stage library').fill('Lost');
    await expect(page.getByRole('button', { name: /^Add Lost/ })).toHaveCount(0);

    await page.getByRole('button', { name: 'Create Campaign' }).click();
    await expect(page.getByText(/Campaign created with its new pipeline/)).toBeVisible();

    const campaign = rows((await admin.get('campaigns/')).body).find((c) => c.name === campaignName);
    const stages = rows((await admin.get(`stages/?pipeline_id=${campaign.default_pipeline_id}`)).body);
    const tour = stages.find((s) => s.name === tourName);
    expect(tour, 'the library stage is in the campaign pipeline').toBeTruthy();
    expect(tour).toMatchObject({ library_stage: made.body.id, probability: 45, kind: 'open', pipeline: 'sales' });
    expect(stages.filter((s) => ['lost', 'next_intake', 'domestic'].includes(s.kind)).length).toBeGreaterThanOrEqual(2);
  });

  test('only people who manage stages see or use the library', async ({ page }) => {
    await loginUI(page, 'sales1');
    await page.goto('/leads');
    await expectNav(page, 'Stage library', false);
    const sales = await client('sales1');
    expect((await sales.get('stage-library/')).status).toBe(403);
    expect((await sales.get('stages/')).status).toBe(200);          // reading stages for the board and the forms still works
    await sales.dispose();
  });
});
