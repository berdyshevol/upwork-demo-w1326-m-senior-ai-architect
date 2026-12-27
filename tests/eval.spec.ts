import { test, expect } from '@playwright/test';
import { HINT, seedMockKey, trackConsoleErrors } from './helpers';

test('AC1: picking a seeded case and clicking Run returns two answers, each with judge score, rationale and coverage % within ~2s', async ({ page }) => {
  await seedMockKey(page);
  await page.goto('/');
  await page.getByTestId('case-support-refund').click();
  await expect(page.getByLabel('Prompt')).toHaveValue(/annual plan 12 days ago/);
  const t0 = Date.now();
  await page.getByRole('button', { name: 'Run eval' }).click();
  for (const i of [0, 1]) {
    const r = page.getByTestId(`result-${i}`);
    await expect(r.getByTestId('answer')).toContainText('Mock answer covering');
    await expect(r.getByTestId('judge-score')).toHaveText(/^\d{1,3}$/);
    await expect(r.getByTestId('rationale')).toContainText('Mock judge');
    await expect(r.getByTestId('coverage')).toHaveText(/^\d{1,3}%$/);
  }
  expect(Date.now() - t0).toBeLessThan(4000);
  // Deterministic metric is independent of the judge: A covers all terms, B half.
  await expect(page.getByTestId('result-0').getByTestId('coverage')).toHaveText('100%');
  await expect(page.getByTestId('result-1').getByTestId('coverage')).toHaveText('60%');
});

test('AC2: results table shows a side-by-side comparison with a highlighted winner badge', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('case-medical-summary').click();
  await page.getByRole('button', { name: 'Run eval' }).click();
  const table = page.getByRole('table', { name: 'Comparison' });
  await expect(table).toBeVisible();
  await expect(table.getByRole('columnheader', { name: /Claude/ })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: /GPT/ })).toBeVisible();
  await expect(table.getByRole('rowheader', { name: 'Judge score' })).toBeVisible();
  await expect(table.getByRole('rowheader', { name: 'Coverage' })).toBeVisible();
  await expect(page.getByTestId('winner-badge')).toBeVisible();
  await expect(page.getByTestId('verdict')).toContainText('Claude wins');
});

test('AC3: each answer carries a visible failure-mode tag', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('case-medical-summary').click();
  await page.getByRole('button', { name: 'Run eval' }).click();
  await expect(page.getByTestId('result-0').getByTestId('failure-tag')).toHaveText('pass');
  await expect(page.getByTestId('result-1').getByTestId('failure-tag')).toHaveText('incomplete');
  await expect(page.getByTestId('verdict')).toContainText('GPT answer incomplete');
});

test('AC4: Share run produces a URL that restores identical inputs and results in a fresh tab', async ({ page, context, browser }) => {
  await seedMockKey(page);
  await page.goto('/');
  await page.getByTestId('case-contract-extraction').click();
  await page.getByLabel('Rubric terms').fill('notice_days, 90, cure_period_days, 30, termination fee');
  await page.getByRole('button', { name: 'Run eval' }).click();
  await expect(page.getByTestId('result-0').getByTestId('answer')).toContainText('Mock answer');
  const answer0 = await page.getByTestId('result-0').getByTestId('answer').innerText();
  const score1 = await page.getByTestId('result-1').getByTestId('judge-score').innerText();
  const cov1 = await page.getByTestId('result-1').getByTestId('coverage').innerText();
  const verdict = await page.getByTestId('verdict').innerText();
  await page.getByRole('button', { name: 'Share run' }).click();
  const url = await page.getByTestId('share-url').inputValue();
  expect(url).toMatch(/\/r\/z[\w-]+$/);

  // A brand-new browser context: no localStorage, no shared memory with the first tab.
  const fresh = await browser.newContext();
  const p2 = await fresh.newPage();
  await p2.goto(url);
  await expect(p2.getByLabel('Prompt')).toHaveValue(/Clause 14.2/);
  await expect(p2.getByLabel('Rubric terms')).toHaveValue('notice_days\n90\ncure_period_days\n30\ntermination fee');
  await expect(p2.getByTestId('result-0').getByTestId('answer')).toHaveText(answer0);
  await expect(p2.getByTestId('result-1').getByTestId('judge-score')).toHaveText(score1);
  await expect(p2.getByTestId('result-1').getByTestId('coverage')).toHaveText(cov1);
  await expect(p2.getByTestId('verdict')).toHaveText(verdict);
  await expect(p2.getByText('Shared run')).toBeVisible();
  await fresh.close();
  void context;
});

test('AC5: with no API key, Run renders a complete seeded comparison with the BYOK hint and no console errors', async ({ page }) => {
  const errors = trackConsoleErrors(page);
  await page.goto('/');
  await expect(page.getByText(HINT).first()).toBeVisible();
  for (const id of ['medical-summary', 'contract-extraction', 'support-refund']) {
    await page.getByTestId(`case-${id}`).click();
    await page.getByRole('button', { name: 'Run eval' }).click();
    await expect(page.getByTestId('source-label')).toContainText('Seeded');
    for (const i of [0, 1]) {
      const r = page.getByTestId(`result-${i}`);
      await expect(r.getByTestId('answer')).not.toBeEmpty();
      await expect(r.getByTestId('judge-score')).toHaveText(/^\d{1,3}$/);
      await expect(r.getByTestId('failure-tag')).toBeVisible();
    }
    await expect(page.getByTestId('winner-badge')).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('Edge: editing the rubric recomputes deterministic coverage without touching the judge score', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('case-medical-summary').click();
  await page.getByRole('button', { name: 'Run eval' }).click();
  await expect(page.getByTestId('result-1').getByTestId('coverage')).toHaveText('33%');
  const judge = await page.getByTestId('result-1').getByTestId('judge-score').innerText();
  await page.getByLabel('Rubric terms').fill('pneumonia\namoxicillin-clavulanate');
  await page.getByRole('button', { name: 'Run eval' }).click();
  await expect(page.getByTestId('result-1').getByTestId('coverage')).toHaveText('100%');
  await expect(page.getByTestId('result-1').getByTestId('judge-score')).toHaveText(judge);
});

test('Edge: a corrupted share link shows a friendly error instead of crashing', async ({ page }) => {
  await page.goto('/r/znot-a-real-run');
  await expect(page.getByText('This share link could not be decoded')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run eval' })).toBeVisible();
});

test('Settings: BYOK save persists one JSON blob and Clear wipes it', async ({ page }) => {
  await page.goto('/settings');
  await page.getByLabel('Provider').selectOption('openai');
  await expect(page.getByText('OpenAI API key')).toBeVisible();
  await expect(page.getByLabel('Model')).toHaveValue('gpt-4o-mini');
  await page.getByLabel('OpenAI API key').fill('sk-test-123');
  await page.getByRole('button', { name: 'Save' }).click();
  const saved = await page.evaluate(() => localStorage.getItem('byok'));
  expect(JSON.parse(saved!)).toEqual({ provider: 'openai', apiKey: 'sk-test-123', model: 'gpt-4o-mini' });
  await page.getByLabel('Provider').selectOption('google');
  await expect(page.getByLabel('Model')).toHaveValue('gemini-2.0-flash');
  await page.getByRole('button', { name: 'Clear' }).click();
  expect(await page.evaluate(() => localStorage.getItem('byok'))).toBeNull();
});
