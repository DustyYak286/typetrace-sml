import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { pickExample, stepCount } from './helpers';

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`accessibility (${colorScheme})`, () => {
    test.use({ colorScheme });

    test('the derivation view has no axe violations', async ({ page }) => {
      await page.goto('./');
      await expect(stepCount(page)).toHaveText('Step 1 of 10');
      await page.keyboard.press('End');
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual(
        [],
      );
    });

    test('the error view has no axe violations', async ({ page }) => {
      await page.goto('./');
      await pickExample(page, 'shout');
      await expect(page.locator('.tt-diag-body')).toBeVisible();
      await page.locator('.tt-smlnj summary').click();
      // Leave the explanation, so the code is not dimmed (dimming lowers contrast on purpose).
      await page.mouse.move(0, 0);
      await expect(page.locator('.cm-content .tt-hl-dim')).toHaveCount(0);
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual(
        [],
      );
    });

    test('the examples dialog has no axe violations', async ({ page }) => {
      await page.goto('./');
      await page.getByRole('button', { name: 'Examples' }).click();
      const dialog = page.getByRole('dialog', { name: 'Examples' });
      await expect(dialog.getByRole('heading', { name: 'More programs' })).toBeVisible();
      const { violations } = await new AxeBuilder({ page })
        .include('.tt-examples-dialog')
        .analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual(
        [],
      );
    });
  });
}
