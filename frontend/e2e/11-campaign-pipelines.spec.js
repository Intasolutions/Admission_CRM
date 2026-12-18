// Phase 10: a campaign is connected to a pipeline, and the pipeline has the stages.
// Everything an Admin does here is done through the screens; the API is only used to arrange the data and to check it.
import { test, expect } from '@playwright/test';
import { loginUI, client, makeLead, userId, uniq, phone } from './helpers.js';

const rows = (body) => (Array.isArray(body) ? body : (body?.results || []));
const byOrder = (a, b) => (a.order - b.order) || (a.id - b.id);

test.describe('campaigns are connected to a pipeline', () => {
  test.describe.configure({ mode: 'serial' });

  const tag = uniq('CP');
  const campaignName = `${tag} Nursing drive`;
  const pipelineName = `${campaignName} pipeline`;        // the name the screen suggests
  const targetName = `${tag} Target pipeline`;
  const secondCampaignName = `${tag} Open day`;
  const sharedCampaignName = `${tag} Walk-in week`;
  const reason = 'The drive now follows the short pipeline';
  let admin;
  let standard;          // the CRM's standard pipeline
  let sourceStages;      // its stages
  let unticked;          // an open stage the Admin leaves out
  let renamed;           // an open stage the Admin renames
  const renamedTo = `${tag} Counselling`;
  let campaign;          // the campaign made through the screen
  let ownPipeline;       // the pipeline made with it
  let target;            // a second pipeline, made through the API
  let lead;              // the lead made through the lead form
  let secondLead;        // a lead sitting in the renamed stage
  let secondCampaign;

  test.beforeAll(async () => {
    admin = await client('admin');
    standard = rows((await admin.get('pipelines/')).body).find((p) => p.is_default);
    sourceStages = rows((await admin.get(`stages/?pipeline_id=${standard.id}`)).body).sort(byOrder);
    const open = sourceStages.filter((s) => s.kind === 'open');
    expect(open.length, 'the standard pipeline has at least three open stages').toBeGreaterThan(2);
    [, unticked, renamed] = open;
  });

  // Leave the shared database as it was found: this test's leads, then its campaigns, then its pipelines go
  test.afterAll(async () => {
    try {
      const mine = (name) => String(name || '').includes(tag);
      for (const l of rows((await admin.get('leads/?no_pagination=true')).body).filter((x) => mine(x.name))) await admin.delete(`leads/${l.id}/`);
      for (const c of rows((await admin.get('campaigns/')).body).filter((x) => mine(x.name))) await admin.delete(`campaigns/${c.id}/`);
      for (const p of rows((await admin.get('pipelines/')).body).filter((x) => mine(x.name))) await admin.delete(`pipelines/${p.id}/`);
    } catch { /* clean-up must never fail the run */ }
    await admin.dispose();
  });

  test('an Admin makes a campaign with its own pipeline from the old stages', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/campaigns');
    await page.getByRole('button', { name: 'New Campaign' }).click();
    await page.locator('#camp-name').fill(campaignName);

    // The existing pipelines say how many campaigns use them
    const existing = await page.locator('#camp-pipeline option').allTextContents();
    expect(existing.some((text) => /\(used by \d+ campaigns?\)|not used by a campaign yet/.test(text))).toBe(true);

    await page.getByRole('radio', { name: 'Make a new pipeline from the old stages' }).check();
    const list = page.getByRole('list', { name: 'Stages of the new pipeline' });
    await expect(list).toBeVisible();
    await expect(page.getByRole('checkbox', { name: `Include ${unticked.name}` })).toBeChecked();
    // Lost / Next Intake / Domestic cannot be left out
    await expect(list.getByText('always included').first()).toBeVisible();
    await expect(page.locator('#camp-pipeline-newname')).toHaveValue(pipelineName);

    await page.getByRole('checkbox', { name: `Include ${unticked.name}` }).uncheck();
    await page.getByLabel(`Name of ${renamed.name}`).fill(renamedTo);
    await page.getByRole('button', { name: 'Create Campaign' }).click();
    await expect(page.getByText(`Campaign created with its new pipeline "${pipelineName}"`)).toBeVisible();

    // The card shows the pipeline and how many stages it has
    const card = page.locator('article', { hasText: campaignName });
    await expect(card.getByText(`Pipeline: ${pipelineName}`)).toBeVisible();
    await expect(card.getByText(`${sourceStages.length - 1} stages`)).toBeVisible();
    await expect(card.getByRole('link', { name: `Edit stages of ${campaignName}` })).toBeVisible();

    // The pipeline Settings screen says which campaign uses it
    await page.goto('/settings/pipelines');
    const row = page.getByTestId(/^pipeline-row-/).filter({ hasText: pipelineName });
    await expect(row.getByText(`Used by: ${campaignName}`)).toBeVisible();

    // What the server holds
    campaign = rows((await admin.get('campaigns/')).body).find((c) => c.name === campaignName);
    ownPipeline = rows((await admin.get('pipelines/')).body).find((p) => p.name === pipelineName);
    expect(campaign.default_pipeline_id).toBe(ownPipeline.id);
    const names = rows((await admin.get(`stages/?pipeline_id=${ownPipeline.id}`)).body).map((s) => s.name);
    expect(names).not.toContain(unticked.name);
    expect(names).not.toContain(renamed.name);
    expect(names).toContain(renamedTo);
    expect(names).toHaveLength(sourceStages.length - 1);
    expect(rows((await admin.get(`stages/?pipeline_id=${ownPipeline.id}`)).body).map((s) => s.kind)).toEqual(expect.arrayContaining(['lost', 'next_intake', 'domestic']));
  });

  test('a lead added for that campaign follows the campaign pipeline', async ({ page }) => {
    const name = uniq(`${tag} Asha `);
    await loginUI(page, 'admin');
    await page.goto('/leads');
    await page.getByRole('button', { name: 'Create Lead' }).click();
    await page.locator('#lead-name').fill(name);
    await page.locator('#lead-phone').fill(phone());
    await page.locator('#lead-campaign').selectOption({ label: campaignName });

    // No pipeline to choose: the campaign decides it, and only its stages are offered
    await expect(page.getByTestId('lead-pipeline-text')).toHaveText(`Pipeline: ${pipelineName} (set by the campaign)`);
    await expect(page.locator('select#lead-pipeline')).toHaveCount(0);
    const wanted = rows((await admin.get(`stages/?pipeline_id=${ownPipeline.id}`)).body).map((s) => s.name).sort();
    await expect.poll(async () => (await page.locator('#lead-stage option').allTextContents()).sort()).toEqual(wanted);

    await page.getByRole('button', { name: 'Create Lead' }).last().click();
    await expect(page.getByText('Lead created successfully')).toBeVisible();

    lead = rows((await admin.get('leads/?no_pagination=true')).body).find((l) => l.name === name);
    expect(lead, 'the lead was saved').toBeTruthy();
    expect(lead.pipeline_id).toBe(ownPipeline.id);
    expect(lead.campaign).toBe(campaign.id);
    expect(lead.pipeline_matches_campaign).toBe(true);
  });

  test('an Admin changes the campaign pipeline after seeing what would happen', async ({ page }) => {
    // Arrange: a second pipeline with the old stage names, a second lead sitting in the renamed stage
    const made = await admin.post(`pipelines/${standard.id}/copy/`, { name: targetName });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    target = made.body;
    const ownStages = rows((await admin.get(`stages/?pipeline_id=${ownPipeline.id}`)).body);
    const renamedStage = ownStages.find((s) => s.name === renamedTo);
    secondLead = await makeLead(admin, { name: uniq(`${tag} Ben `), campaign: campaign.id, stage: renamedStage.id });
    expect(secondLead.pipeline_id).toBe(ownPipeline.id);

    await loginUI(page, 'admin');
    await page.goto('/campaigns');
    await page.getByRole('button', { name: `Edit ${campaignName}` }).click();
    // A campaign with leads shows its pipeline as text; only "Change pipeline" may swap it
    const form = page.getByRole('dialog', { name: 'Update Campaign' });
    await expect(form.getByText(`Pipeline: ${pipelineName}`)).toBeVisible();
    await expect(form.locator('#camp-pipeline')).toHaveCount(0);
    await form.getByRole('button', { name: 'Change pipeline' }).click();

    const dialog = page.getByRole('dialog', { name: 'Change pipeline' });
    await dialog.locator('#campaign-pipeline-target').selectOption({ label: targetName });
    // The preview: nothing has changed yet
    await expect(dialog.getByText('2 leads will move')).toBeVisible();
    const table = dialog.getByRole('table', { name: 'Where the leads go' });
    await expect(table.getByRole('row')).toHaveCount(3);                     // header + the two stages the leads are in
    await expect(table.getByText(/^goes to /)).toHaveCount(1);              // the renamed stage has no match in the new pipeline
    expect((await admin.get(`leads/${lead.id}/`)).body.pipeline_id).toBe(ownPipeline.id);

    // A reason is required
    await dialog.getByRole('button', { name: 'Move campaign and leads' }).click();
    await expect(dialog.getByText('Write why the leads are moving to another pipeline.')).toBeVisible();
    await dialog.locator('#campaign-pipeline-reason').fill(reason);
    await dialog.getByRole('button', { name: 'Move campaign and leads' }).click();
    await expect(page.getByText(`Campaign and 2 leads moved to ${targetName}`)).toBeVisible();

    const card = page.locator('article', { hasText: campaignName });
    await expect(card.getByText(`Pipeline: ${targetName}`)).toBeVisible();

    // What the server holds: the campaign and both leads moved, and the history says why
    expect(rows((await admin.get('campaigns/')).body).find((c) => c.id === campaign.id).default_pipeline_id).toBe(target.id);
    for (const l of [lead, secondLead]) {
      const now = (await admin.get(`leads/${l.id}/`)).body;
      expect(now.pipeline_id).toBe(target.id);
      expect(now.pipeline_matches_campaign).toBe(true);
      const history = rows((await admin.get(`leads/${l.id}/audit_logs/`)).body);
      const line = history.find((h) => h.action === 'Pipeline Changed');
      expect(line, 'a history line was written').toBeTruthy();
      expect(line.new_value).toContain(reason);
    }
  });

  test('an Admin moves one lead to another campaign from the lead page', async ({ page }) => {
    // Arrange: a second campaign that uses the pipeline made in the first test
    const made = await admin.post('campaigns/', { name: secondCampaignName, status: 'active', default_pipeline_id: ownPipeline.id });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    secondCampaign = made.body;

    await loginUI(page, 'admin');
    await page.goto(`/leads/${lead.id}`);
    await expect(page.getByText(`Pipeline: ${targetName}`)).toBeVisible();
    // A lead with a campaign is moved with its campaign, so this is the button instead of "Change pipeline"
    await expect(page.getByRole('button', { name: 'Change pipeline' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Move to another campaign' }).click();
    const dialog = page.getByRole('dialog', { name: 'Move to another campaign' });
    await dialog.locator('#move-campaign-target').selectOption({ label: `${secondCampaignName} - Pipeline: ${pipelineName}` });
    await expect(dialog.locator('#move-campaign-stage')).toBeVisible();      // the pipeline differs, so a landing stage may be chosen

    await dialog.getByRole('button', { name: 'Move lead' }).click();
    await expect(dialog.getByText('Write why this lead is moving to another campaign.')).toBeVisible();
    await dialog.locator('#move-campaign-reason').fill('Came to the open day instead');
    await dialog.getByRole('button', { name: 'Move lead' }).click();
    await expect(page.getByText(`Moved to ${secondCampaignName} (${pipelineName})`)).toBeVisible();
    await expect(page.getByText(`Pipeline: ${pipelineName}`).first()).toBeVisible();

    const now = (await admin.get(`leads/${lead.id}/`)).body;
    expect(now.campaign).toBe(secondCampaign.id);
    expect(now.pipeline_id).toBe(ownPipeline.id);
    const history = rows((await admin.get(`leads/${lead.id}/audit_logs/`)).body);
    expect(history.some((h) => h.action === 'Campaign Changed' && h.new_value.includes('Came to the open day instead'))).toBe(true);
  });

  test('editing a lead only offers campaigns of its own pipeline', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto(`/leads/${lead.id}`);
    await page.getByRole('button', { name: 'Options' }).click();
    await page.getByRole('button', { name: 'Edit Details' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit Lead Details' });
    await expect(dialog.getByTestId('lead-pipeline-text')).toHaveText(`Pipeline: ${pipelineName} (set by the campaign)`);
    // the first campaign now uses another pipeline than this lead
    await expect(dialog.locator('#lead-campaign option', { hasText: `${campaignName} (other pipeline)` })).toBeDisabled();
    await expect(dialog.getByText('To move a lead to a campaign of another pipeline, an Admin uses "Move to another campaign" on the lead page.')).toBeVisible();
  });

  test('a pipeline shared by two campaigns warns, and "Make its own copy" separates them', async ({ page }) => {
    const made = await admin.post('campaigns/', { name: sharedCampaignName, status: 'planned', default_pipeline_id: ownPipeline.id });
    expect(made.status, JSON.stringify(made.body)).toBe(201);

    await loginUI(page, 'admin');
    await page.goto(`/settings/pipelines/${ownPipeline.id}`);
    const banner = page.getByRole('note', { name: 'Shared pipeline' });
    await expect(banner).toContainText('Shared with 2 campaigns:');
    await expect(banner).toContainText(secondCampaignName);
    await expect(banner).toContainText(sharedCampaignName);
    await expect(banner).toContainText('Changes to its stages affect all of them.');

    await page.goto('/campaigns');
    const card = page.locator('article', { hasText: sharedCampaignName });
    await expect(card.getByText('Shared with 1 other campaign. Changes to its stages affect all of them.')).toBeVisible();
    await card.getByRole('button', { name: 'Make its own copy' }).click();
    const copyName = `${sharedCampaignName} pipeline`;
    await expect(page.getByText(`${sharedCampaignName} now has its own pipeline "${copyName}"`)).toBeVisible();
    await expect(card.getByText(`Pipeline: ${copyName}`)).toBeVisible();
    await expect(card.getByRole('button', { name: 'Make its own copy' })).toHaveCount(0);

    const own = rows((await admin.get('campaigns/')).body).find((c) => c.name === sharedCampaignName);
    const copy = rows((await admin.get('pipelines/')).body).find((p) => p.name === copyName);
    expect(own.default_pipeline_id).toBe(copy.id);
    expect(copy.stage_count).toBe(ownPipeline.stage_count);
  });

  test('a pipeline that a campaign uses cannot be archived, and the message names the campaign', async ({ page }) => {
    await loginUI(page, 'admin');
    await page.goto('/settings/pipelines');
    await page.getByRole('button', { name: `Archive ${targetName}`, exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByText(new RegExp(`These campaigns use this pipeline: .*${campaignName}`))).toBeVisible();
  });

  test('bulk upload follows the campaign: the pipeline is plain text and the lead lands in it', async ({ page }) => {
    const name = uniq(`${tag} Upload `);
    await loginUI(page, 'admin');
    await page.goto('/leads/upload');
    await expect(page.locator('#import-pipeline')).toBeVisible();                       // without a campaign the pipeline is a choice
    await page.getByLabel('Campaign (optional)').selectOption({ label: secondCampaignName });
    await expect(page.getByTestId('import-pipeline-text')).toHaveText(`Pipeline: ${pipelineName} (set by the campaign)`);
    await expect(page.locator('#import-pipeline')).toHaveCount(0);

    await page.getByLabel('Lead file').setInputFiles({ name: 'leads.csv', mimeType: 'text/csv', buffer: Buffer.from(`Name,Phone,Course\n${name},${phone()},MBA`) });
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByText('Match your columns')).toBeVisible();
    await page.getByRole('button', { name: 'Import 1 leads' }).click();
    await expect(page.locator('p', { hasText: '1 leads imported' })).toBeVisible();

    const found = rows((await admin.get(`leads/?search=${encodeURIComponent(name)}&no_pagination=true`)).body)[0];
    expect(found.campaign).toBe(secondCampaign.id);
    expect(found.pipeline_id).toBe(ownPipeline.id);
  });

  test('Reports and the Dashboard can be narrowed to one campaign, and the funnel follows its pipeline', async ({ page }) => {
    await loginUI(page, 'admin');
    // Dashboard: the overview counts only that campaign's leads
    const overview = (await admin.get(`dashboard/overview/?campaign=${campaign.id}`)).body;
    await expect(page.locator('section[aria-label="Overview"]')).toBeVisible();
    await page.locator('#dashboard-campaign').selectOption({ label: campaignName });
    await expect.poll(async () => (await page.locator('section[aria-label="Overview"] .glass-card', { hasText: 'Leads in view' }).first().innerText())).toContain(String(overview.leads.total));
    expect(overview.leads.total).toBe(1);

    // Reports: the funnel of that campaign is its pipeline, and the pipeline box is locked
    await page.goto('/reports?tab=funnel');
    await page.locator('#reports-campaign').selectOption({ label: campaignName });
    const pipelineBox = page.locator('#funnel-pipeline');
    await expect(pipelineBox).toBeDisabled();
    await expect(pipelineBox).toContainText(targetName);
    const funnel = (await admin.get(`reports/funnel/?pipeline=sales&campaign=${campaign.id}`)).body;
    expect(funnel.pipeline_name).toBe(targetName);
    expect(funnel.campaign_name).toBe(campaignName);
    await expect(page.getByRole('table', { name: 'Funnel' }).getByRole('row')).toHaveCount(funnel.steps.length + 1);

    // The choice stays when the tab changes
    await page.getByRole('tab', { name: 'Lead sources' }).click();
    await expect(page.locator('#reports-campaign')).toHaveValue(String(campaign.id));
    const sources = (await admin.get(`reports/sources/?campaign=${campaign.id}`)).body.sources;
    await expect(page.getByRole('table', { name: 'Lead sources' }).getByRole('row')).toHaveCount(sources.length + 1);
  });

  test('a sales rep sees neither "Change pipeline" nor "Move to another campaign"', async ({ page }) => {
    const salesId = await userId(admin, 'e2e_sales1');
    const mine = await makeLead(admin, { name: uniq(`${tag} Mine `), assigned_to: salesId, campaign: secondCampaign.id, stage: undefined });   // no stage: it starts in the campaign's pipeline
    await loginUI(page, 'sales1');
    await page.goto(`/leads/${mine.id}`);
    await expect(page.getByText(mine.name).first()).toBeVisible();
    await expect(page.getByText(`Pipeline: ${pipelineName}`).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Change pipeline' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Move to another campaign' })).toHaveCount(0);

    // and the server agrees
    const sales = await client('sales1');
    const refused = await sales.post(`leads/${mine.id}/move_campaign/`, { campaign_id: campaign.id, reason: 'trying' });
    expect(refused.status).toBe(403);
    await sales.dispose();
  });
});
