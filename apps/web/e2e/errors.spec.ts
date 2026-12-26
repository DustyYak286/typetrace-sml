import { expect, test } from '@playwright/test';
import { editorText, pickExample, stepCount } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await pickExample(page, 'shout');
  await expect(page.locator('.tt-diag')).toHaveCount(1);
});

test('explains the type error with evidence for both sides', async ({ page }) => {
  const diag = page.locator('.tt-diag');
  await expect(diag).toContainText('shout expects a string, but 5 is an int');
  await expect(diag.locator('.tt-evidence-expected')).toContainText('Expected string');
  await expect(diag.locator('.tt-evidence-actual')).toContainText('Found int');
  // The two sides are coloured in the code, and the error is underlined.
  await expect(page.locator('.cm-content .tt-hl-expected').first()).toBeVisible();
  await expect(page.locator('.cm-content .tt-hl-actual')).toHaveText(['5']);
  await expect(page.locator('.cm-content .tt-hl-error')).toContainText(['shout 5']);
});

test("ranks suspects and shows SML/NJ's message on request", async ({ page }) => {
  const suspects = page.locator('.tt-suspect');
  await expect(suspects).toHaveCount(2);
  await expect(suspects.first()).toContainText('The argument 5 is an int');
  await expect(suspects.first()).toContainText('most likely');
  // The fixes sit with the suspect they change.
  await expect(page.locator('.tt-suspects li').first().locator('.tt-fix')).toHaveCount(2);
  await suspects.first().hover();
  await expect(page.locator('.cm-content .tt-hl-suspect')).toHaveText(['5']);

  const smlnj = page.locator('.tt-smlnj');
  await expect(smlnj.locator('pre')).toBeHidden();
  await smlnj.locator('summary').click();
  await expect(smlnj.locator('pre')).toContainText(/operator and operand do(?:n't| not) agree/);
});

test('Apply puts a fix into the code, and undo takes it back', async ({ page }) => {
  await page
    .locator('.tt-fix', { hasText: 'Int.toString' })
    .getByRole('button', { name: 'Apply' })
    .click();
  expect(await editorText(page)).toContain('val n = shout (Int.toString 5)');
  await page.keyboard.press('ControlOrMeta+z');
  expect(await editorText(page)).toContain('val n = shout 5');
});

test('links the error and the derivation both ways', async ({ page }) => {
  await page.getByRole('button', { name: 'Show step 5 in the derivation' }).click();
  await expect(page.getByRole('button', { name: /^val n/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(stepCount(page)).toHaveText('Step 5 of 5');
  const clash = page.locator('.tt-line-clash');
  await expect(clash).toContainText('string ≠ int');

  // Close the explanation, then reopen it from the clash line.
  await page.locator('.tt-diag-head').click();
  await expect(page.locator('.tt-diag-body')).toHaveCount(0);
  await clash.getByRole('button', { name: 'Why?' }).click();
  await expect(page.locator('.tt-diag-body')).toBeVisible();
});

test('the declaration navigator marks the declaration with the error', async ({ page }) => {
  const nav = page.getByRole('navigation', { name: 'Declarations' });
  await expect(nav.getByRole('button')).toHaveCount(2);
  await expect(nav.getByRole('button', { name: 'val n (has a type error)' })).toBeVisible();
  await page.keyboard.press(']');
  await expect(nav.getByRole('button', { name: /^val n/ })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('[');
  await expect(nav.getByRole('button', { name: 'fun shout' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('reading the explanation dims the code that plays no part', async ({ page, isMobile }) => {
  test.skip(isMobile, 'no hover on touch screens');
  const dim = page.locator('.cm-content .tt-hl-dim');
  await expect(dim).toHaveCount(0);
  await page.locator('.tt-evidence-expected').hover();
  await expect(dim.first()).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(dim).toHaveCount(0);
});
