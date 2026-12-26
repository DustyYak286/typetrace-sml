import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { encodeShare } from '../src/state/share';
import { editorText, pickExample, stepCount } from './helpers';

const shoutSource = 'fun shout x = x ^ "!"\nval n = shout 5\n';

test('a share link restores the code, the declaration and the step', async ({ page }) => {
  await page.goto(`./${encodeShare({ source: shoutSource, dec: 1, step: 3 })}`);
  await expect(stepCount(page)).toHaveText('Step 3 of 5');
  await expect(page.getByRole('button', { name: /^val n/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(await editorText(page)).toBe(shoutSource);
});

test('the address keeps up with the code and the step', async ({ page }) => {
  await page.goto('./');
  await expect(stepCount(page)).toHaveText('Step 1 of 10');
  await page.keyboard.press('End');
  await expect.poll(() => page.evaluate(() => window.location.hash)).toContain('step=10');
  await page.reload();
  await expect(stepCount(page)).toHaveText('Step 10 of 10');
});

test('Share copies a link', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'clipboard permissions are Chromium-only');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('./');
  await page.getByRole('button', { name: 'Share' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Link copied' })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('#code=');
});

test('the examples dialog lists starters and the public test corpus', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Examples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Examples' });
  await expect(dialog.getByRole('heading', { name: 'Start here' })).toBeVisible();
  // The corpus is fetched when the dialog first opens.
  await expect(dialog.getByRole('heading', { name: 'More programs' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'More type errors' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Syntax errors' })).toBeVisible();
  await expect(dialog.locator('[aria-current="true"]')).toContainText('halved');
  // Each program says what it shows.
  await expect(dialog.locator('[data-example="length"]')).toContainText('Pattern matching');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
});

test('search the examples and open one with the keyboard', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Examples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Examples' });
  const search = dialog.getByRole('searchbox', { name: 'Search examples' });
  await expect(search).toBeFocused();
  // Enter opens the best match.
  await search.fill('length of a list');
  await expect(dialog.locator('.tt-ex-item').first()).toContainText('Length of a list');
  await search.press('Enter');
  await expect(dialog).toBeHidden();
  expect(await editorText(page)).toContain('fun len [] = 0');
  // Arrow keys walk the results; a corpus program opens like the others.
  await page.getByRole('button', { name: 'Examples' }).click();
  await search.fill('datatype');
  await expect(dialog.locator('[data-example^="corpus:"]').first()).toBeVisible();
  await search.press('ArrowDown');
  await expect(dialog.locator('.tt-ex-item').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const second = dialog.locator('.tt-ex-item').nth(1);
  await expect(second).toBeFocused();
  const id = await second.getAttribute('data-example');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  expect(await editorText(page)).toContain('datatype');
  // Reopened, the dialog marks the program in the editor.
  await page.getByRole('button', { name: 'Examples' }).click();
  await expect(dialog.locator('[aria-current="true"]')).toHaveAttribute('data-example', id ?? '');
  // Escape clears the search first (the browser's own behaviour), then closes.
  await expect(search).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('a search with no match says so', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Examples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Examples' });
  await dialog.getByRole('searchbox').fill('zzzz qqqq');
  await expect(dialog.getByText('No example matches')).toBeVisible();
  await expect(dialog.getByText('0 examples match')).toBeVisible();
});

test('typing never breaks the page', async ({ page }) => {
  await page.goto('./');
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('\nval y = halved 3\n');
  // Arrow keys in the editor move the cursor, not the derivation.
  await page.keyboard.press('ArrowLeft');
  // The page answers for the new code: a derivation or a notice, never a crash.
  await expect(page.locator('.tt-right .tt-card').first()).toBeVisible();
  await expect(page.locator('.tt-notice-crash')).toHaveCount(0);
  // The code is no longer an example.
  await expect(page.getByRole('button', { name: 'Examples' })).toHaveAttribute('title', 'Examples');
});

test('the theme button cycles dark, light and system', async ({ page }) => {
  await page.goto('./');
  const root = page.locator('html');
  const button = page.getByRole('button', { name: /^Theme/ });
  await button.click();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await button.click();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await button.click();
  await expect(root).not.toHaveAttribute('data-theme', /.*/);
});

test('help opens with ? and closes with Escape', async ({ page }) => {
  await page.goto('./');
  await page.keyboard.press('?');
  const dialog = page.getByRole('dialog', { name: 'How to read a derivation' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Equal types unify');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('everything is reachable with the keyboard', async ({ page, isMobile }) => {
  test.skip(isMobile, 'keyboard navigation is a desktop concern');
  await page.goto('./');
  const reached = new Set<string>();
  await expect(stepCount(page)).toHaveText('Step 1 of 10');
  for (let i = 0; i < 25; i++) {
    // Tab indents inside the code editor; Escape first lets it move the focus on.
    if (await page.evaluate(() => !!document.activeElement?.closest('.cm-editor'))) {
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('Tab');
    const name = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return el?.getAttribute('aria-label') ?? el?.textContent?.trim() ?? '';
    });
    reached.add(name);
  }
  for (const name of ['Share', 'Help', 'Next']) expect([...reached]).toContain(name);
});

test('no sideways scrolling at this width', async ({ page }) => {
  await page.goto('./');
  await pickExample(page, 'shout');
  await expect(page.locator('.tt-diag')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('the build uses relative paths, so any static host works', () => {
  const html = readFileSync(fileURLToPath(new URL('../dist/index.html', import.meta.url)), 'utf8');
  expect(html).toMatch(/src="\.\/assets\//);
  expect(html).not.toMatch(/(src|href)="\/assets\//);
});
