// Author: Codex app agent, 2026-09-14
// Isolated browser, muted playback of bundled examples and synthetic MIDI only.
// PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node tests/install-navigation.browser.mjs
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launchPersistentContext('', { viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--mute-audio'] });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const input = new EventTarget();
    Object.assign(input, { id: 'test-midi', type: 'input', manufacturer: 'Numark', name: 'Total Control', state: 'connected', async open() {}, async close() {} });
    const access = new EventTarget();
    access.inputs = new Map([[input.id, input]]); access.outputs = new Map();
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => access });
    window.sendMidi = note => {
      for (const data of [[0x90, note, 127], [0x80, note, 0]]) {
        const event = new Event('midimessage'); event.data = new Uint8Array(data); input.dispatchEvent(event);
      }
    };
    window.scrollCalls = [];
    const scroll = window.scrollTo.bind(window);
    window.scrollTo = options => { window.scrollCalls.push(options); scroll(options); };
    window.directoryCalls = [];
    const intoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function(options) { window.directoryCalls.push(options); intoView.call(this, options); };
  });
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:8879/');
  await page.waitForSelector('.crate-track-row', { timeout: 60000 });
  const noPlayback = async () => assert.ok(await page.locator('audio').evaluateAll(els => els.every(a => a.paused)));
  const emptyDecks = async () => assert.equal(await page.locator('#deck-A-audio, #deck-B-audio').count(), 0, 'examples load only on request');
  await emptyDecks();
  await noPlayback();
  const session = await page.context().newCDPSession(page);
  const manifest = await session.send('Page.getAppManifest');
  assert.deepEqual(manifest.errors, []);
  assert.deepEqual((await session.send('Page.getInstallabilityErrors')).installabilityErrors, [], 'Chromium installability checks');
  const data = JSON.parse(manifest.data);
  assert.equal(data.display, 'standalone');
  for (const icon of data.icons) {
    const result = await page.evaluate(async src => {
      const img = new Image(); img.src = src; await img.decode(); return [img.naturalWidth, img.naturalHeight];
    }, icon.src);
    assert.equal(result.join('x'), icon.sizes);
  }
  const phones = [[393, 852], [852, 393], [320, 568], [568, 320]];
  const checkLayout = async ([width, height]) => {
    await page.setViewportSize({ width, height });
    const layout = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const a = box('.eq-controls-A'), b = box('.eq-controls-B');
      const loopsA = box('.eq-controls-A .loop-buttons'), loopsB = box('.eq-controls-B .loop-buttons');
      const fxA = box('.eq-controls-A .deck-fx-section'), fxB = box('.eq-controls-B .deck-fx-section');
      const beatRows = [...document.querySelectorAll('.deck-row .bar-boxes')].map(row =>
        [...row.children].map(beat => beat.getBoundingClientRect()));
      const beatsInOrder = beatRows.length === 2 && ['x', 'y'].some(axis =>
        beatRows.every(beats => beats.length === 4 &&
          beats.every((beat, i) => i === 0 || beat[axis] > beats[i - 1][axis])));
      const controls = [...document.querySelectorAll(
        ':is(.deck-row, .shared-transport) :is(button, .rotary-control, input[type=range], .track-timeline-canvas)'
      )];
      const unreachable = controls.filter(control => {
        const r = control.getBoundingClientRect();
        const center = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !r.width || !r.height || r.left < 0 || r.top < 0 || r.right > innerWidth ||
          r.bottom > innerHeight || (!control.matches(':disabled') && !control.contains(center));
      }).map(control => control.id || control.getAttribute('aria-label') || control.className);
      const crate = box('.wd-crate'), tools = box('.dj-tools');
      return {
        contentWidth: document.documentElement.scrollWidth,
        sameRow: a.y === b.y && a.right <= b.left,
        deckTop: box('.deck-row').top,
        noHeader: !document.querySelector('.wd-top, [data-layout], header nav'),
        controlCount: controls.length,
        beatsInOrder,
        unreachable,
        timeClear: [...document.querySelectorAll('.deck-row .card')].every(deck =>
          deck.querySelector('.wd-left').getBoundingClientRect().right <= deck.querySelector('.deck-bpm-readout').getBoundingClientRect().left),
        outerLoops: loopsA.right <= fxA.x && loopsB.x >= fxB.right,
        alignedLoops: loopsA.y === fxA.y && loopsB.y === fxB.y,
        gap: box('.shared-transport').y - Math.max(a.bottom, b.bottom),
        knobs: [...document.querySelectorAll('.rotary-control')].every(e => e.offsetWidth >= 44 && e.offsetHeight >= 44),
        toolsBelowCrate: tools.top >= crate.bottom && ['#shared-dj-help-button', '.midi-popup-button', '#dj-settings-button']
          .every(selector => box(selector).top >= crate.bottom && box(selector).height > 0),
        footerBelowCrate: !document.querySelector('.midi-status-footer') || box('.midi-status-footer').top >= crate.bottom
      };
    });
    assert.ok(layout.contentWidth <= width, `no horizontal overflow at ${width}`);
    assert.ok(layout.noHeader && layout.deckTop >= 0 && layout.deckTop <= 4, `decks begin at the top at ${width}`);
    assert.equal(layout.controlCount, 49, 'both decks, transport, crossfader and monitor controls');
    assert.deepEqual(layout.unreachable, [], `all mixer controls fit and accept touch at ${width}x${height}`);
    assert.ok(layout.timeClear, `BPM and time remaining do not overlap at ${width}`);
    assert.ok(layout.beatsInOrder, `both decks count beats left to right or both top to bottom at ${width}x${height}`);
    assert.ok(layout.sameRow && layout.outerLoops && layout.alignedLoops, `mirrored outer loops at ${width}`);
    // The new mixer has up to 10px of space between panels and a 1px card border.
    assert.ok(layout.gap >= 0 && layout.gap <= 11, `compact deck-to-transport gap at ${width}: ${layout.gap}`);
    assert.ok(layout.knobs, `touch knobs retained at ${width}`);
    assert.ok(layout.toolsBelowCrate, 'Help, MIDI and Settings follow the crate');
    assert.ok(layout.footerBelowCrate, 'MIDI status stays below crate');
  };
  for (const size of [...phones, [576, 800], [1024, 768], [1440, 900]]) await checkLayout(size);
  await emptyDecks();
  await page.setViewportSize({ width: 393, height: 852 });
  await page.getByRole('button', { name: 'MIDI', exact: true }).click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'MIDI', exact: true }).click();
  for (const reduced of ['no-preference', 'reduce']) {
    await page.emulateMedia({ reducedMotion: reduced });
    const behavior = reduced === 'reduce' ? 'instant' : 'smooth';
    await page.evaluate(() => { window.scrollCalls = []; window.directoryCalls = []; window.sendMidi(0x48); });
    await page.waitForFunction(() => window.directoryCalls.length === 1);
    assert.equal(await page.evaluate(() => window.directoryCalls[0].behavior), behavior);
    await page.waitForTimeout(500);
    assert.ok(await page.evaluate(() => scrollY > 0));
    await page.getByRole('button', { name: 'Directory', exact: true }).click();
    assert.equal(await page.evaluate(() => window.directoryCalls.length), 2);
    await page.locator('.crate-track-row > button').first().tap();
    await page.getByRole('button', { name: /^Load left to Deck A:/ }).tap();
    await page.waitForFunction(() => window.scrollCalls.length === 1);
    await page.waitForFunction(() => scrollY === 0);
    assert.equal(await page.evaluate(() => window.scrollCalls[0].behavior), behavior);
    await noPlayback();
    for (const note of [0x34, 0x4b]) {
      await page.evaluate(() => window.sendMidi(0x48));
      await page.waitForTimeout(200);
      await page.locator('.crate-directories[data-browse-focus="true"]').waitFor();
      await page.evaluate(() => window.sendMidi(0x4f));
      await page.locator('.crate-files[data-browse-focus="true"]').waitFor();
      await page.locator('.wd-pending').first().waitFor({ state: 'hidden' });
      const before = await page.evaluate(() => window.scrollCalls.length);
      await page.evaluate(note => window.sendMidi(note), note);
      await page.waitForFunction(before => window.scrollCalls.length === before + 1, before).catch(async error => { console.log(await page.locator('.crate-browser').innerText(), await page.locator('.midi-status-footer').allTextContents()); throw error; });
      await page.waitForFunction(() => scrollY === 0);
      await noPlayback();
    }
    const count = await page.evaluate(() => window.scrollCalls.length);
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => window.scrollCalls.length), count, 'renders do not scroll again');
  }
  const search = page.getByRole('searchbox', { name: 'Search this folder' });
  const loadA = page.getByRole('button', { name: 'Load to Deck A', exact: true });
  const loadB = page.getByRole('button', { name: 'Load to Deck B', exact: true });
  await search.fill('not in this folder');
  assert.equal(await page.locator('.crate-track-row').count(), 0);
  assert.ok(await loadA.isDisabled() && await loadB.isDisabled(), 'no hidden selection can be loaded');
  await search.fill('mAkE tHe BlEnD');
  assert.equal(await page.locator('.crate-track-row').count(), 1);
  assert.match(await page.locator('.wd-selected').textContent(), /Make the Blend/);
  const guiBefore = await page.evaluate(() => window.scrollCalls.length);
  await loadB.tap();
  await page.waitForFunction(before => window.scrollCalls.length === before + 1, guiBefore);
  await page.waitForFunction(() => scrollY === 0);
  assert.match(await page.locator('.deck-track-title').nth(1).textContent(), /Make the Blend/);
  await noPlayback();
  // Relocated loop controls still use the same paused deck transport and state.
  for (const deck of ['A', 'B']) {
    await page.evaluate(deck => { document.querySelector(`#deck-${deck}-audio`).currentTime = 1; }, deck);
    await page.locator(`#deck-${deck}-loop-in`).click();
    await page.evaluate(deck => { document.querySelector(`#deck-${deck}-audio`).currentTime = 2; }, deck);
    await page.locator(`#deck-${deck}-loop-out`).click();
    assert.equal(await page.locator(`#deck-${deck}-loop-out`).getAttribute('aria-pressed'), 'true');
    if (deck === 'B') {
      // Exercise the longer loop labels and real track names with both decks loaded.
      for (const size of phones) await checkLayout(size);
      await page.setViewportSize({ width: 393, height: 852 });
    }
    await page.locator(`#deck-${deck}-loop-out`).click();
    assert.equal(await page.locator(`#deck-${deck}-loop-out`).getAttribute('aria-pressed'), 'false');
    const secondsLeft = await page.locator(`#deck-${deck}-audio`).evaluate(audio => Math.floor(audio.duration - audio.currentTime));
    const expected = [Math.floor(secondsLeft / 60), secondsLeft % 60].map(n => String(n).padStart(2, '0')).join(':');
    const clock = page.locator('.wd-left').nth(deck === 'A' ? 0 : 1);
    assert.ok((await clock.textContent()).endsWith(expected), `Deck ${deck} shows remaining time after seeking`);
    for (const beats of [8, 16, 4]) {
      await page.getByRole('button', { name: `Cycle Deck ${deck} Auto Loop length: 4, 8, then 16 measured beats`, exact: true }).click();
      assert.equal(await page.locator(`#deck-${deck}-auto-loop`).getAttribute('aria-label'), `Deck ${deck} Auto Loop, ${beats} measured beats`);
    }
    await noPlayback();
  }
  await page.screenshot({ path: '/tmp/webdeck-mobile.png', fullPage: true });
  // Explicit, muted playback: a declined replacement leaves the live deck running.
  const deckA = page.locator('#deck-A-audio');
  const originalUrl = await deckA.getAttribute('src');
  await page.getByRole('button', { name: 'Play Deck A', exact: true }).tap();
  await page.waitForFunction(() => !document.querySelector('#deck-A-audio').paused);
  let warning;
  page.once('dialog', async dialog => {
    warning = dialog.message();
    await dialog.dismiss();
  });
  await loadA.tap();
  assert.match(warning, /Deck A is playing/);
  assert.equal(await deckA.getAttribute('src'), originalUrl);
  assert.ok(await deckA.evaluate(audio => !audio.paused));
  await page.getByRole('button', { name: 'Pause Deck A', exact: true }).tap();
  await page.waitForFunction(() => document.querySelector('#deck-A-audio').paused);
  await noPlayback();
  // A response whose bytes have already arrived can finish after a newer load.
  // Hold the first result past cancellation and then let its blob() resolve.
  await page.evaluate(() => {
    const fetch = window.fetch.bind(window);
    window.fetch = async (url, options) => {
      if (!String(url).includes('examples/dj-tutorial/')) return fetch(url, options);
      window.fetch = fetch;
      const response = await fetch(url, options);
      const data = await response.blob();
      response.blob = () => new Promise(resolve => { window.finishOldLoad = () => resolve(data); });
      return response;
    };
  });
  await loadA.tap();
  await page.waitForFunction(() => !!window.finishOldLoad);
  await search.fill('Finish the Set');
  await loadA.tap();
  await page.waitForFunction(() => document.querySelector('.deck-track-title').textContent.includes('Finish the Set'));
  await page.evaluate(() => { window.finishOldLoad(); return new Promise(resolve => requestAnimationFrame(resolve)); });
  assert.match(await page.locator('.deck-track-title').first().textContent(), /Finish the Set/, 'last requested track stays loaded');
  await noPlayback();
  // Failed network loads must leave the user in the crate with an error.
  await page.route('**/examples/dj-tutorial/*.mp3', route => route.abort());
  await search.fill('');
  await page.locator('.crate-track-row > button').first().click();
  const before = await page.evaluate(() => window.scrollCalls.length);
  await loadB.click();
  await page.getByText(/Could not load.*bundled audio file/).waitFor();
  assert.equal(await page.evaluate(() => window.scrollCalls.length), before);
  assert.deepEqual(errors, [], 'no browser runtime errors');
  console.log('PASS: installability, all 49 mixer controls in view, mirrored loops, footer tools, touch and MIDI loads, search, playing-deck protection, reduced motion, no autoplay and failed loads.');
} finally { await browser.close(); }
