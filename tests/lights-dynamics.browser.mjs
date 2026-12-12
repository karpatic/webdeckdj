// Imported tones make the two decks distinguishable in the actual master.
// Only the example audio files are replaced. Mixer, cue and lights run normally.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

function tone(hz, amplitude) {
  const rate = 48000, samples = rate * 20;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    wav.writeInt16LE(Math.round(32767 * amplitude * Math.sin(2 * Math.PI * hz * i / rate)), 44 + i * 2);
  }
  return { contentType: 'audio/wav', body: wav };
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
  headless: true, args: ['--no-sandbox', '--mute-audio']
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const fader = page.locator('#mixer-crossfader');
  const deck = page.locator('#deck-B-audio');
  // Stay below the compression knee so ratios follow the equal-power fader.
  await page.route('**/examples/dj-tutorial/01-*.mp3', r => r.fulfill(tone(93.75, 0.22)));
  await page.route('**/examples/dj-tutorial/02-*.mp3', r => r.fulfill(tone(6000, 0.055)));
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:8879/');
  await button('Load to Deck A').click();
  await page.locator('.crate-track-title').nth(1).click();
  await button('Load to Deck B').click();
  await page.locator('#lights-fx-toggle').click();
  await page.locator('.music-example').selectOption('Three bands');
  await page.locator('#lights-depth').fill('100');
  await fader.fill('0');
  await page.locator('#split-cue').click();
  await button('PFL B').click();
  await button('Play Deck A').click();
  await button('Play Deck B').click();

  async function levels() {
    // Allow the fader smoothing and meter release to settle during playback.
    const start = await deck.evaluate(el => el.currentTime);
    await page.waitForFunction(t => document.querySelector('#deck-B-audio').currentTime > t + 0.75, start);
    return page.locator('#lights-fx .music-live').evaluateAll(nodes => nodes.map(el => parseInt(el.textContent, 10)));
  }
  const [fullA, , cueB] = await levels();
  assert.ok(fullA > 20);
  assert.equal(cueB, 0, 'the cued deck is private');
  const readings = [];
  for (const position of [10, 50, 90, 100]) {
    await fader.fill(String(position));
    readings.push(await levels());
  }
  const [silentA, , fullB] = readings.pop();
  assert.equal(silentA, 0);
  assert.ok(fullB > 20);
  for (const [i, position] of [10, 50, 90].entries()) {
    const [a, , b] = readings[i];
    const angle = position * Math.PI / 200;
    assert.ok(Math.abs(a / fullA - Math.cos(angle)) < 0.06, 'Deck A at ' + position + '%');
    assert.ok(Math.abs(b / fullB - Math.sin(angle)) < 0.06, 'Deck B at ' + position + '%');
  }
  await page.locator('#monitor-masterVolume').press('Home');
  assert.deepEqual(await levels(), [0, 0, 0], 'master mute silences the lights even with PFL enabled');
  assert.deepEqual(errors, []);
  console.log('PASS: the three-band mix follows both decks through a crossfade, excludes private cue and respects master mute.');
} finally { await browser.close(); }
