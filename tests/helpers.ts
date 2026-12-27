import type { Page } from '@playwright/test';

export const HINT = 'Choose a provider and paste your API key in Settings to enable live AI.';

export async function seedMockKey(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('byok', JSON.stringify({ provider: 'mock', apiKey: 'test', model: 'mock' }));
  });
}

export function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}
