// Real clicks in a real browser: a customer and the desk, on one parcel. Needs an installed Chrome (npm run test:browser).
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { type BrowserContextOptions, chromium } from 'playwright-core';
import { boot, mock } from './server.ts';

const [app, browser] = await Promise.all([
  boot({ BACKGROUND_JOBS: '1', POLL_INTERVAL_MS: '3600000' }),
  chromium.launch({ channel: 'chrome' }),
]);
after(() => browser.close());

/** A page of its own visitor. Errors in the console, blocked scripts and failed requests fail the test. */
async function visit(path: string, options: BrowserContextOptions = {}) {
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 860 }, ...options })).newPage();
  const problems: string[] = [];
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
  await page.goto(app.url + path);
  return {
    page,
    see: (text: string | RegExp, inside = 'body') => page.locator(inside).getByText(text).last().waitFor(),
    tap: (name: string | RegExp) => page.getByRole('button', { name }).first().click(),
    clean: () => assert.deepEqual(problems, []),
    fitsTheScreen: async () =>
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page scrolls sideways'),
  };
}

test('a customer books with two taps; the desk takes over, calls, writes and moves the slot', async () => {
  const customer = await visit('/home', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await customer.fitsTheScreen();
  await customer.page.getByText('Not reachable').click();
  await customer.page.getByText('Hinglish', { exact: true }).click();
  await customer.tap('Open the chat');
  await customer.see(/^Namaste Asha/);
  await customer.page.locator('#suggestions button').first().click(); // the first free slot
  await customer.see(/Kya ye sahi hai/);
  await customer.tap('Haan');
  await customer.see(/✅ Ho gaya/);
  const awb = mock.ndrs.at(-1)!.awb;
  assert.equal(mock.events(awb, 'REATTEMPT_SCHEDULED').length, 1);
  await customer.fitsTheScreen();

  const desk = await visit(`/console#awb=${awb}`);
  await desk.page.getByLabel('User name').fill('ops');
  await desk.page.getByLabel('Password').fill('pw');
  await desk.tap('Log in');
  await desk.see(/✅ Done\. We will deliver/, '.chat'); // in English, next to the customer's language
  await desk.see('TMS updated', '.side');
  await desk.tap('Take over');
  await desk.page.getByLabel('Message').fill('Hum abhi check kar rahe hain.');
  await desk.page.getByLabel('Message').press('Enter');
  await customer.see('Hum abhi check kar rahe hain.');
  await customer.see('Support team', 'header');
  await desk.page.getByLabel('Slot').selectOption({ index: 1 });
  await desk.tap('Book slot');
  await desk.see(/new slot, by ops/, '.side');
  assert.equal(mock.events(awb, 'REATTEMPT_SCHEDULED').length, 2);
  await desk.tap('Hand back');
  await desk.page.getByRole('button', { name: 'Take over' }).waitFor();

  await desk.tap(/^Call$/);
  await customer.tap('Answer');
  await customer.see(/Dellivery/, '#call .words');
  await customer.tap('Hang up');
  await customer.page.locator('#call').waitFor({ state: 'hidden' });
  await desk.see('Voice call ended', '.side');

  for (const [section, sign] of [
    ['Insights', 'No message after STOP'],
    ['Backlog', 'Nobody is waiting.'],
    ['Rules', 'Book a new slot'],
    ['Chats', 'Needs desk'],
  ]) {
    await desk.tap(section!);
    await desk.see(sign!);
    await desk.fitsTheScreen();
  }
  customer.clean();
  desk.clean();
});

test('STOP ends the chat for good, also on the page', async () => {
  const customer = await visit('/home');
  await customer.page.getByText('Address issue').first().click();
  await customer.page.getByText('தமிழ்').click();
  await customer.tap('Open the chat');
  await customer.see(/^வணக்கம் Asha/);
  await customer.page.getByLabel('Message').fill('STOP');
  await customer.tap('Send');
  await customer.see('You opted out. No more messages will be sent.');
  assert.equal(await customer.page.locator('#suggestions button').count(), 0);
  assert.equal(mock.shipments.get(mock.ndrs.at(-1)!.awb)!.opted_out, true);
  customer.clean();
});
