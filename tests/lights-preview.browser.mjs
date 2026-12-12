// Isolated Chromium, muted playback of the first bundled track, no devices.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
  headless: true, args: ['--no-sandbox', '--mute-audio']
});
try {
  const desktop = { width: 1440, height: 900 };
  const page = await browser.newPage({ viewport: desktop, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const url = process.env.TEST_URL || 'http://127.0.0.1:8879/';
  const strip = page.locator('#lights-preview');
  const ready = () => strip.locator('button:enabled').filter({ hasText: /Stop/i }).waitFor();
  const pixels = () => strip.locator('canvas').evaluate(canvas => canvas.toDataURL());
  const brightness = async () => parseInt(await strip.locator('output').textContent(), 10);
  const waitForLight = () => page.waitForFunction(() =>
    parseInt(document.querySelector('#lights-preview output').textContent, 10) > 8);
  const band = strip.locator('select');
  const deck = page.locator('#deck-A-audio');
  const fader = page.locator('#mixer-crossfader');
  await page.goto(url);
  await ready();
  assert.equal(await brightness(), 8);
  assert.equal(await band.inputValue(), 'bass');
  assert.deepEqual(await band.locator('option').evaluateAll(nodes => nodes.map(n => n.value).sort()),
    ['all', 'bass', 'highs', 'mids']);

  // A is playing in the headphones while the master is faded entirely to empty B.
  await page.getByRole('button', { name: 'Load to Deck A', exact: true }).click();
  await fader.press('End');
  await page.locator('#split-cue').click();
  await page.getByRole('button', { name: 'PFL A', exact: true }).click();
  await page.getByRole('button', { name: 'Play Deck A', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#deck-A-audio').currentTime > 1.2);
  assert.equal(await brightness(), 8, 'a private cue must leave the strip idle');
  const idlePixels = await pixels();
  await fader.press('Home');
  await waitForLight();
  assert.notEqual(await pixels(), idlePixels, 'the master changes the rendered strip');

  await strip.getByRole('button', { name: /Stop/i }).click();
  const stoppedAt = await deck.evaluate(audio => audio.currentTime);
  await page.waitForFunction(t => document.querySelector('#deck-A-audio').currentTime > t + 0.5, stoppedAt);
  assert.equal(await brightness(), 8, 'Stop restores idle brightness while the music continues');
  await band.selectOption('all');
  await strip.getByRole('button', { name: /Follow/i }).click();
  await waitForLight();
  await page.getByRole('button', { name: 'Pause Deck A', exact: true }).click();
  await page.waitForFunction(() => parseInt(document.querySelector('#lights-preview output').textContent, 10) === 8);

  for (const [width, height] of [[320, 568], [568, 320], [360, 720], [393, 852], [852, 393]]) {
    await page.setViewportSize({ width, height });
    const fits = await strip.evaluate(panel => {
      window.scrollTo({ top: 0, behavior: 'instant' });
      const rect = panel.getBoundingClientRect();
      return document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector('.shared-transport').getBoundingClientRect().bottom <= rect.top &&
        panel.querySelector('canvas').getBoundingClientRect().bottom <= innerHeight &&
        rect.bottom <= document.querySelector('.wd-crate').getBoundingClientRect().top &&
        [...panel.querySelectorAll('canvas, select, button')].every(el => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth;
        });
    });
    assert.ok(fits, `Lights fits between mixer and crate at ${width}x${height}`);
  }

  await page.setViewportSize(desktop);
  const settings = page.locator('#dj-settings-button');
  const toggle = page.locator('#dj-settings-panel').getByRole('checkbox', { name: /Lights preview/i });
  await settings.click();
  await toggle.uncheck();
  await strip.waitFor({ state: 'detached' });
  const rendererUrl = /\/renderer\.wasm(?:\?.*)?$/;
  let requests = 0;
  page.on('request', request => { if (rendererUrl.test(request.url())) requests++; });
  await page.goto(new URL('dj.html', url).href);
  await settings.click();
  assert.equal(await toggle.isChecked(), false, 'visibility survives navigation');
  assert.equal(await strip.count(), 0);
  assert.equal(requests, 0, 'disabled preview skips the renderer');
  await page.route(rendererUrl, route => route.fulfill({ status: 503 }), { times: 1 });
  await toggle.check();
  await settings.click();
  const retry = strip.getByRole('button', { name: /Retry/i });
  await retry.waitFor();
  await page.getByRole('button', { name: 'Load to Deck A', exact: true }).click();
  await deck.waitFor({ state: 'attached' });
  await retry.click();
  await ready();
  assert.equal(await brightness(), 8);
  assert.deepEqual(errors, []);
  console.log('PASS: Lights master response, cue isolation, Stop and Follow, mobile layout, settings and renderer retry.');
} finally { await browser.close(); }
