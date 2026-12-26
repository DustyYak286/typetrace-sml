import { expect, type Page } from '@playwright/test';

/** Screen rectangle of a character offset in the editor (lines joined with \n). */
export async function offsetBox(page: Page, offset: number) {
  const box = await page.evaluate((target) => {
    const lines = Array.from(document.querySelectorAll('.cm-content .cm-line'));
    let base = 0;
    for (const line of lines) {
      const len = line.textContent?.length ?? 0;
      if (target < base + len) {
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        let pos = base;
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const l = n.textContent?.length ?? 0;
          if (target < pos + l) {
            const range = document.createRange();
            range.setStart(n, target - pos);
            range.setEnd(n, target - pos + 1);
            const r = range.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          }
          pos += l;
        }
      }
      base += len + 1;
    }
    return null;
  }, offset);
  expect(box, `offset ${offset} is on screen`).not.toBeNull();
  return box as { x: number; y: number };
}

export async function hoverOffset(page: Page, offset: number) {
  const { x, y } = await offsetBox(page, offset);
  await page.mouse.move(x, y);
}

export async function pickExample(page: Page, id: string) {
  await page.getByRole('button', { name: 'Examples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Examples' });
  await dialog.locator(`[data-example="${id}"]`).click();
  await expect(dialog).toBeHidden();
}

export const stepCount = (page: Page) => page.locator('.tt-step-count');

/** The text in the editor, lines joined with \n. */
export async function editorText(page: Page): Promise<string> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('.cm-content .cm-line'))
      .map((l) => l.textContent ?? '')
      .join('\n'),
  );
}
