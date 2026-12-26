import { expect, test } from '@playwright/test';
import { hoverOffset, pickExample, stepCount } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await expect(stepCount(page)).toHaveText('Step 1 of 10');
});

test('steps through a derivation one line at a time', async ({ page }) => {
  const lines = page.locator('.tt-line');
  await expect(lines).toHaveCount(1);
  await expect(lines.first()).toContainText("halved : 'a -> 'b");
  // The current line spells out its rule.
  await expect(page.locator('.tt-line-current .tt-line-rule')).toContainText(
    'Start fully general.',
  );

  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(stepCount(page)).toHaveText('Step 2 of 10');
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(1)).toContainText("x : 'a");
  await expect(lines.nth(1)).toContainText('x is the input');

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(stepCount(page)).toHaveText('Step 1 of 10');
});

test('arrow keys, Home and End move through the steps', async ({ page }) => {
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(stepCount(page)).toHaveText('Step 3 of 10');
  await page.keyboard.press('End');
  await expect(stepCount(page)).toHaveText('Step 10 of 10');
  await expect(page.locator('.tt-line').last()).toContainText('halved : int -> int');
  await page.keyboard.press('ArrowLeft');
  await expect(stepCount(page)).toHaveText('Step 9 of 10');
  await page.keyboard.press('Home');
  await expect(stepCount(page)).toHaveText('Step 1 of 10');
});

test('the current line lights up its code', async ({ page }) => {
  const focus = page.locator('.cm-content .tt-hl-focus');
  await expect(focus).toHaveText(['halved']);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(focus).toHaveText(['div']);
});

test('"from (n)" references jump to the line they name', async ({ page }) => {
  await page.keyboard.press('End');
  const line6 = page.locator('.tt-line[data-line="6"]');
  await expect(line6).toContainText("'a = int");
  await line6.getByRole('button', { name: 'Go to step 2' }).click();
  await expect(stepCount(page)).toHaveText('Step 2 of 10');
});

test('clicking a line jumps to it, and "Show all lines" reveals the rest', async ({ page }) => {
  await page.getByLabel('Show all lines').check();
  await expect(page.locator('.tt-line')).toHaveCount(10);
  await page.locator('.tt-line[data-line="7"] .tt-line-main').click();
  await expect(stepCount(page)).toHaveText('Step 7 of 10');
  await expect(page.locator('.tt-line-future')).toHaveCount(3);
});

test('the type variables table says what each one stands for and what is known', async ({
  page,
}) => {
  const rows = page.getByRole('region', { name: 'Type variables' }).locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("halved's input");
  await expect(rows.first()).toContainText('not known yet');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await expect(stepCount(page)).toHaveText('Step 6 of 10');
  await expect(rows.first()).toContainText('int');
  await expect(rows.nth(1)).toContainText('not known yet');
  await page.keyboard.press('End');
  await expect(rows.nth(1)).toContainText('int');
});

test('a type stays blurred until pressed or the last step', async ({ page }) => {
  const types = page.getByRole('region', { name: 'Types' });
  const hidden = types.getByRole('button', { name: 'Reveal the type of halved' });
  await hidden.click();
  await expect(hidden).toHaveCount(0);
  await expect(types.getByRole('button', { name: 'val halved : int -> int' })).toBeVisible();
  // Reaching the end reveals it too.
  await page.goto('./');
  await expect(hidden).toBeVisible();
  await page.keyboard.press('End');
  await expect(hidden).toHaveCount(0);
});

test('a fun with several clauses gets a header per clause', async ({ page }) => {
  await pickExample(page, 'map');
  await page.getByLabel('Show all lines').check();
  await expect(page.locator('.tt-sec')).toHaveText([
    'Start',
    'Clause 1map f [] = []',
    'Clause 2map f (x :: xs) = f x :: map f xs',
    'Result',
  ]);
  // At the end, the table explains how SML/NJ renames the answer's type variables.
  // (A button, not End: the checkbox has focus and keeps the key.)
  await page.getByRole('button', { name: 'Last step' }).click();
  await expect(page.locator('.tt-vars-final')).toContainText("renames 'd to 'a and 'e to 'b");
});

test('hovering code shows its type', async ({ page, isMobile }) => {
  test.skip(isMobile, 'no hover on touch screens');
  // fun halved x = x div 2: the x in the body is at offset 15, div at 17.
  await hoverOffset(page, 15);
  await expect(page.locator('.tt-hover')).toHaveText('x : int');
  await page.mouse.move(0, 0);
  await expect(page.locator('.tt-hover')).toHaveCount(0);
  await hoverOffset(page, 18);
  await expect(page.locator('.tt-hover')).toHaveText('div : int * int -> int');
  await hoverOffset(page, 6);
  await expect(page.locator('.tt-hover')).toHaveText('halved : int -> int');
});

test('the types panel prints each binding like the REPL, hidden until revealed', async ({
  page,
}) => {
  const types = page.getByRole('region', { name: 'Types' });
  await expect(types).toContainText('val halved : int -> int');
  await types.getByRole('button', { name: 'Reveal the type of halved' }).click();
  await types.getByRole('button', { name: 'val halved : int -> int' }).click();
  await expect(stepCount(page)).toHaveText('Step 10 of 10');
});
