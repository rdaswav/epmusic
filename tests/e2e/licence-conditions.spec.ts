// C-15: the licence product page shows the client's conditions as buyers read them: the number
// tokens stored in the editor ({PERFORMANCES}, {TIMES}) show as TWO performances / TWICE, never raw.
import { test, expect } from '@playwright/test';

test('licence conditions show TWO and TWICE, with no tokens or placeholders', async ({ page }) => {
  await page.goto('/product-page/additional-performing-rights-licence');
  const list = page.locator('.buy__conditions li');
  await expect(list).toHaveCount(17);
  const text = (await list.allTextContents()).join('\n');
  expect(text).toContain('give TWO performances of the above-named musical;');
  expect(text).toContain('perform the above-named musical TWICE to a non-paying or paying audience of up to 800 people;');
  expect(text).toContain('give more than TWO performances of this musical');
  expect(text).toContain('Licences are issued to the school, not to individual teachers');
  expect(text).not.toMatch(/\{(PERFORMANCES|TIMES|NUMBER)\}|INSERT NUMBER/);
});
