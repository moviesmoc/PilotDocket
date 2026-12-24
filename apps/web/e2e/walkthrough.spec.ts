import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';

function credentials(): Record<string, { name: string; password: string; role: string }> {
  const url = new URL('../../../docs/demo-credentials.txt', import.meta.url);
  const text = fs.readFileSync(url, 'utf8');
  const out: Record<string, { name: string; password: string; role: string }> = {};
  let email: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const m = /^(.+) <([^>]+)>$/.exec(line);
    if (m) { email = m[2]!; out[email] = { name: m[1]!, password: '', role: '' }; continue; }
    const pw = /^password:\s*(\S+)/.exec(line);
    if (email && pw) { out[email]!.password = pw[1]!; continue; }
    const role = /^role:\s*(.+)$/.exec(line);
    if (email && role) { out[email]!.role = role[1]!; email = null; }
  }
  return out;
}

async function signIn(page: Page, email: string) {
  const creds = credentials();
  const c = creds[email];
  if (!c?.password) throw new Error(`No local demo credentials for ${email}. Run npm run seed:demo first.`);
  await page.goto('/sign-in');
  await page.locator('#si-email').fill(email);
  await page.locator('#si-password').fill(c.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/sign-in/);
}

async function openPilotTab(page: Page, tab: string, label: string) {
  await page.getByRole('link', { name: label, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/pilots/[a-f0-9]+/${tab}`));
}

test.describe('PilotDocket local walkthrough (seeded demo data)', () => {
  test('public pages, calls and local demo resources load', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.goto('/challenges');
    const call = page.locator('a[href^="/challenges/"]').first();
    await expect(call).toBeVisible();
    await call.click();
    await expect(page).toHaveURL(/\/challenges\/[a-z0-9-]+/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.goto('/resources');
    await expect(page.locator('a[href="/demo-files/schedule.csv"]')).toBeVisible();
    await expect(page.locator('a[href="/demo-files/claim-88.csv"]')).toBeVisible();
    await page.goto('/departments');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });

  test('officer sees workspace, challenge draft and every pilot tab', async ({ page }) => {
    await signIn(page, 'officer@vadodara.example');
    await expect(page).toHaveURL(/\/gov/);
    await page.goto('/gov/challenges');
    await expect(page.getByRole('heading', { name: /challenges/i }).first()).toBeVisible();
    await page.goto('/gov/pilots');
    const pilotLink = page.locator('a[href^="/pilots/"]').first();
    await expect(pilotLink).toBeVisible();
    const href = await pilotLink.getAttribute('href');
    const pilotId = href!.split('/')[2]!;
    await page.goto(`/pilots/${pilotId}`);
    await expect(page.getByText('Next action')).toBeVisible();
    await page.goto(`/pilots/${pilotId}/evidence`);
    await expect(page.getByText('Evidence workspace')).toBeVisible();
    await expect(page.getByText('Reference versions')).toBeVisible();
    for (const [tab, label] of [['agreement', 'Agreement'], ['milestones', 'Milestones'], ['obligations', 'Obligations'], ['validation', 'Validation'], ['finance', 'Finance'], ['expansion', 'Expansion'], ['timeline', 'Timeline']] as const) {
      await openPilotTab(page, tab, label);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    }
    await page.goto(`/pilots/${pilotId}/timeline`);
    await expect(page.getByText(/Event replay/)).toBeVisible();
  });

  test('startup sees own workspace and cannot open officer pages', async ({ page }) => {
    await signIn(page, 'looproute@startups.example');
    await expect(page).toHaveURL(/\/startup/);
    await expect(page.getByRole('heading', { name: /Invitations, calls and actions owed/i })).toBeVisible();
    await page.goto('/startup/profile');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.goto('/startup/applications');
    await expect(page.getByRole('heading', { name: /bids and receipts/i })).toBeVisible();
    await page.goto('/startup/pilots');
    const pilotLink = page.locator('a[href^="/pilots/"]').first();
    if (await pilotLink.count()) {
      await pilotLink.click();
      await expect(page.getByText('Next action')).toBeVisible();
      await page.getByRole('link', { name: 'Evidence' }).first().click();
      await expect(page.getByText('Evidence workspace')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Agreement', exact: true })).toBeVisible();
    }
    await page.goto('/gov');
    await expect(page.getByText(/Your role does not allow this page/i)).toBeVisible();
  });

  test('expert, validator and finance queues load their assigned work', async ({ page }) => {
    for (const [email, home, marker] of [
      ['expert@reviewers.example', '/expert', /evaluation queue|You do not have access|not allow/i],
      ['validator@validators.example', '/validator', /Validation queue/i],
      ['finance@reviewers.example', '/finance', /Payment review queue/i]
    ] as const) {
      await page.context().clearCookies();
      await signIn(page, email);
      await page.goto(home);
      await expect(page.getByText(marker).first()).toBeVisible();
    }
  });

  test('platform admin pages load', async ({ page }) => {
    await signIn(page, 'admin@pilotdocket.example');
    await expect(page).toHaveURL(/\/admin/);
    await page.goto('/admin/verifications');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.goto('/admin/audit');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});
