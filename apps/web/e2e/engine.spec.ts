import { expect, test } from '@playwright/test';
import { encodeShare } from '../src/state/share';
import { editorText, hoverOffset, stepCount } from './helpers';

/** Open the page with this program in the editor. */
const open = (page: import('@playwright/test').Page, source: string) =>
  page.goto(`./${encodeShare({ source, dec: 0, step: 1 })}`);

const types = (page: import('@playwright/test').Page) =>
  page.getByRole('region', { name: 'Types' }).locator('code');

test('works out the type of code it has never seen', async ({ page }) => {
  await open(page, 'fun twice f x = f (f x)\n');
  await expect(types(page)).toHaveText(["val twice : ('a -> 'a) -> 'a -> 'a"]);
  await expect(stepCount(page)).toHaveText(/^Step 1 of \d+$/);
  await page.keyboard.press('End');
  await expect(page.locator('.tt-line-current')).toContainText('twice :');
});

test('typing updates the answer, including new type errors', async ({ page }) => {
  await open(page, 'val a = 1\n');
  await expect(types(page)).toHaveText(['val a : int']);
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  // Type at a human pace: CodeMirror reads input on Android (the phone project)
  // from DOM changes, and keys sent with no gap can be dropped there.
  await page.keyboard.type('val b = a * 2\n', { delay: 20 });
  await expect(types(page)).toHaveText(['val a : int', 'val b : int']);
  await page.keyboard.type('val c = b ^ "!', { delay: 20 });
  await expect.poll(() => editorText(page)).toBe('val a = 1\nval b = a * 2\nval c = b ^ "!"');
  const nav = page.getByRole('navigation', { name: 'Declarations' });
  await expect(nav.getByRole('button', { name: 'val c (has a type error)' })).toBeVisible();
  await expect(page.locator('.tt-diag')).toHaveCount(1);
  await expect(page.locator('.cm-content .tt-hl-error')).not.toHaveCount(0);
});

test('a syntax error says where SML got stuck, and the rest is still checked', async ({ page }) => {
  await open(page, 'fun warn n = if n < 0 then print "negative";\nval ok = 1 + 2\n');
  await expect(page.locator('.tt-diag')).toHaveCount(1);
  await expect(page.locator('.tt-diag')).toContainText('Syntax error');
  await expect(page.locator('.cm-content .tt-hl-error, .cm-content .tt-point')).not.toHaveCount(0);
  await expect(types(page)).toHaveText(['val ok : int']);
  // SML/NJ's use stops at the error, so the page says it would not bind ok.
  await expect(page.locator('.tt-bindings-stop')).toContainText('SML/NJ stops at the first error');
});

test('hovering new code shows its type', async ({ page, isMobile }) => {
  test.skip(isMobile, 'no hover on touch screens');
  const source = 'val pair = (1, "one")\n';
  await open(page, source);
  await expect(types(page)).toHaveText(['val pair : int * string']);
  await hoverOffset(page, source.indexOf('pair'));
  await expect(page.locator('.cm-tooltip-hover')).toContainText('pair : int * string');
});

test('signatures and structures print over several lines, like the REPL', async ({ page }) => {
  await open(
    page,
    [
      'signature STACK =',
      'sig',
      "  type 'a t",
      "  val empty : 'a t",
      "  val push : 'a * 'a t -> 'a t",
      'end',
      'structure S :> STACK =',
      'struct',
      "  type 'a t = 'a list",
      '  val empty = []',
      '  fun push (x, s) = x :: s',
      'end',
      '',
    ].join('\n'),
  );
  const sig = types(page).first();
  await expect(sig).toContainText('signature STACK =');
  // The line breaks are kept on screen (white-space: pre-wrap), not run together.
  const text = await sig.evaluate((el) => (el as HTMLElement).innerText);
  expect(text.split('\n').length).toBeGreaterThan(3);
  const nav = page.getByRole('navigation', { name: 'Declarations' });
  await expect(nav.getByRole('button', { name: 'signature STACK' })).toBeVisible();
  await expect(nav.getByRole('button', { name: /^structure S/ })).toBeVisible();
});

test('every declaration of a long program can be reached', async ({ page }) => {
  const names = Array.from({ length: 30 }, (_, i) => `value${i + 1}`);
  await open(page, names.map((n, i) => `val ${n} = ${i}\n`).join(''));
  const nav = page.getByRole('navigation', { name: 'Declarations' });
  await expect(nav.getByRole('button')).toHaveCount(30);
  // The chips wrap instead of running off the side.
  expect(await nav.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await nav.getByRole('button', { name: 'val value30' }).click();
  await expect(page.locator('.tt-derivation-title')).toHaveText('val value30');
});

test('stepping moves the code, not the page', async ({ page }) => {
  const source = Array.from({ length: 40 }, (_, i) => `fun f${i + 1} x = x + ${i + 1}\n`).join('');
  await page.goto(`./${encodeShare({ source, dec: 34, step: 1 })}`);
  const next = page.getByRole('button', { name: 'Next', exact: true });
  await next.scrollIntoViewIfNeeded();
  for (let i = 0; i < 4; i++) {
    await next.click();
    await expect(next).toBeInViewport();
  }
  await expect(stepCount(page)).toHaveText(/^Step 5 of/);
  // The editor scrolled by itself to the code the current step is about.
  const inside = await page.evaluate(() => {
    const hl = document.querySelector('.cm-content .tt-hl-focus')?.getBoundingClientRect();
    const box = document.querySelector('.cm-scroller')?.getBoundingClientRect();
    return !!hl && !!box && hl.top >= box.top && hl.bottom <= box.bottom;
  });
  expect(inside).toBe(true);
});
