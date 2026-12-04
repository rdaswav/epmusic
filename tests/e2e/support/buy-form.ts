// C-17: the buy form asks who is buying before it posts. Tests that submit it fill the required answers first.
import type { Locator } from '@playwright/test';

export const BUYER = {
  school: 'Test Primary School', contactName: 'Pat Smith', email: 'pat@school.example', state: 'vic', howHeard: 'google',
} as const;

/** Fills every required question (and the optional ones when given). The perusal musical is left to the test. */
export async function fillBuyForm(form: Locator, over: Partial<Record<'school' | 'contactName' | 'email' | 'state' | 'howHeard' | 'howHeardOther' | 'performanceDates' | 'performanceVenue', string>> = {}) {
  const a = { ...BUYER, ...over };
  await form.locator('input[name="school"]').fill(a.school);
  await form.locator('input[name="contactName"]').fill(a.contactName);
  await form.locator('input[name="email"]').fill(a.email);
  await form.locator('select[name="state"]').selectOption(a.state);
  await form.locator('select[name="howHeard"]').selectOption(a.howHeard);
  if (a.howHeardOther !== undefined) await form.locator('input[name="howHeardOther"]').fill(a.howHeardOther);
  if (a.performanceDates !== undefined) await form.locator('input[name="performanceDates"]').fill(a.performanceDates);
  if (a.performanceVenue !== undefined) await form.locator('input[name="performanceVenue"]').fill(a.performanceVenue);
}
