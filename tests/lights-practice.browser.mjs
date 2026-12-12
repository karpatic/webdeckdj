// Exercise real Web Audio on mobile with the two bundled practice tracks.
import assert from 'node:assert/strict';
import { installStrip } from './fixtures/strip.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
  headless: true, args: ['--no-sandbox', '--mute-audio']
});
try {
  const page = await browser.newPage({viewport: {width: 375, height: 760}, hasTouch: true});
  const errors = [], downloads = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', req => {
    if (req.url().includes('/lights-practice/') && req.url().endsWith('.mp3')) downloads.push(req.url());
  });
  const el = s => page.locator(s);
  const button = name => page.getByRole('button', {name, exact: true});
  await page.addInitScript(installStrip);
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:8879/');
  await button('Lights practice').tap();
  const titles = el('.crate-track-title');
  assert.deepEqual(await titles.allTextContents(), ['Window Seat', 'Paper Lanterns']);
  assert.deepEqual(downloads, [], 'no practice music is fetched before choosing a deck');
  for (const [i, deck] of ['A','B'].entries()) {
    await titles.nth(i).tap();
    await page.getByRole('button', {name: new RegExp('^Load (left|right) to Deck ' + deck + ':')}).tap();
    await page.waitForFunction(key => document.querySelector('#deck-' + key + '-audio')?.duration > 23.9, deck);
    const track = el('#deck-' + deck + '-audio');
    assert.ok(await track.evaluate(audio => audio.paused && audio.duration < 24.1));
  }
  assert.equal(downloads.length, 2);
  await el('#mixer-crossfader').fill('0');
  await el('#lights-fx-toggle').tap();
  await el('.music-example').selectOption('Side step');
  assert.equal(await el('.music-shape').inputValue(), 'step');
  await el('#lights-connect').tap();
  await page.waitForFunction(() => testStrip.frames.some(f => f.scene));
  await el('#lights-fx-toggle').tap();
  await button('Play Deck A').tap();
  await page.waitForFunction(() => document.querySelector('.strip-balance')?.textContent === '100% B');
  await page.waitForFunction(() => document.querySelector('.strip-balance')?.textContent === '100% A');
  await page.waitForFunction(() => document.querySelector('#deck-A-audio').currentTime > 3.25);
  assert.equal(await el('#lights-live-blend').inputValue(), '100', 'the ceiling stays put as Step switches');
  const frames = await page.evaluate(() => testStrip.frames.filter(f => f.scene));
  // The two patterns use static colors and a single held switch. Verify
  // sparse absolute updates, no interpolated leakage and no repeated writes.
  const positions = frames.map(f => parseInt(f.scene[1][1].slice(25, 27), 16));
  assert.ok(positions.length >= 5 && positions.length <= 10, JSON.stringify(positions));
  assert.ok(positions.every((p, i) => p === (i % 2) * 100));
  await el('#lights-fx-toggle').tap();
  await page.waitForFunction(() => document.querySelector('.music-percent-a').textContent === 'A 100%' &&
    document.querySelector('#lights-preview .strip-hint').textContent.includes('Following the audience mix'));
  await el('.music-shape').selectOption('flow');
  await page.waitForFunction(() => testStrip.frames.some(f => {
    const p = parseInt(f.scene[1][1].slice(25, 27), 16);
    return p > 0 && p < 100;
  }));
  await el('#lights-connect').tap();
  await el('#lights-follow:enabled').waitFor();
  assert.ok(await el('#deck-B-audio').evaluate(audio => audio.paused && audio.currentTime === 0));
  assert.equal(await page.evaluate(() => testStrip.peak), 1);
  assert.deepEqual(errors, []);
  console.log('PASS: mobile practice crate, Step endpoints, compact live balance and switching to Flow.', positions);
} finally { await browser.close(); }
