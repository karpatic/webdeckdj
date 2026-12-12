// Exercise the master analyzer and the actual editor in a fresh, muted browser.
// Only Web Bluetooth is simulated. No test signal is injected into the mixer.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installStrip } from './fixtures/strip.mjs';
import { sceneTuple } from '../vendor/lights/music/codec.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
  headless: true, args: ['--no-sandbox', '--mute-audio']
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(installStrip);
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:8879/');
  const connect = page.locator('#lights-connect');
  const editor = page.locator('#lights-fx');
  const effect = editor.locator('#lights-effect');
  const target = editor.locator('#lights-target');
  const routes = editor.locator('.music-route');
  const log = () => page.evaluate(() => window.testStrip);
  const disconnect = async () => {
    await connect.click();
    await page.waitForSelector('#lights-follow:enabled');
    const result = await log();
    assert.equal(result.closed.at(-1), 0, 'disconnect waits for the final ACK');
    return result;
  };
  // Skip every previously sent command, including the one awaiting its ACK.
  const changing = async (mode, ...fields) => {
    const start = await page.evaluate(() => window.testStrip.writes.length);
    await page.waitForFunction(({ start, mode, fields }) => {
      const frames = window.testStrip.frames.slice(start).filter(f => f.lightMode === mode);
      return fields.every(key => new Set(frames.filter(f => f[key] != null)
        .map(f => JSON.stringify(f[key]))).size >= 3);
    }, { start, mode, fields });
    return (await log()).frames.slice(start).filter(f => f.lightMode === mode);
  };
  const checkLayout = async () => {
    for (const [width, height] of [[320, 568], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      const fits = await editor.evaluate(el => document.documentElement.scrollWidth <= innerWidth &&
        [...el.querySelectorAll('#lights-effect, #lights-target, .music-example, .music-export, ' +
          '.music-band, .music-shape, .music-destination, .music-amount')].every(control => {
          const r = control.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth;
        }));
      assert.ok(fits, `Open mix controls fit at ${width}x${height}`);
    }
  };

  await page.waitForSelector('#lights-connect:enabled');
  assert.equal((await log()).mocked, true);
  await page.getByRole('button', { name: 'Load to Deck A', exact: true }).click();
  await page.getByRole('button', { name: 'Play Deck A', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#deck-A-audio').currentTime > 1);
  await connect.click();
  await changing('static', 'brightness');
  await page.locator('#lights-fx-toggle').click();
  await effect.selectOption('sweep');
  if (await target.inputValue() !== 'mix') await target.selectOption('mix');
  await changing('sweep', 'brightness', 'intensity');
  assert.equal(await routes.count(), 2);
  await checkLayout();

  // Move the second route, then duck the trail against the same bass signal
  // that raises brightness. Check acknowledged strip values after each edit.
  const trail = routes.nth(1);
  const destination = trail.locator('select.music-destination');
  const dryIntensity = Number(await editor.locator('#lights-effect-intensity').inputValue());
  await destination.selectOption('0:speed');
  await changing('sweep', 'brightness', 'speed');
  assert.equal((await log()).state.intensity, dryIntensity);
  await destination.selectOption('0:intensity');
  await trail.locator('select.music-band').selectOption('bass');
  await trail.locator('select.music-shape').selectOption('level');
  await trail.locator('input.music-amount').fill('-100');
  assert.equal(await trail.locator('input.music-amount').inputValue(), '-100');
  const ducked = await changing('sweep', 'brightness', 'intensity');
  ducked.sort((a, b) => a.brightness - b.brightness);
  assert.ok(ducked[0].intensity > ducked.at(-1).intensity, 'louder bass shortens the trail');
  await page.locator('#lights-fx-toggle').click();
  const fader = page.locator('#lights-live-depth');
  await fader.fill('0');
  await page.waitForFunction(max => window.testStrip.state.brightness === 40 &&
    window.testStrip.state.intensity === max, dryIntensity);
  await fader.fill('80');
  await changing('sweep', 'brightness', 'intensity');
  await page.locator('#lights-fx-toggle').click();
  assert.equal(await editor.locator('#lights-depth').inputValue(), '80');
  assert.equal(await trail.locator('input.music-amount').inputValue(), '-100');
  const sweep = await disconnect();
  assert.equal(sweep.state.lightMode, 'sweep');
  assert.equal(sweep.state.brightness, 40);
  assert.equal(sweep.state.intensity, dryIntensity);

  await connect.click();
  await changing('sweep', 'brightness');
  await effect.selectOption('plasma');
  await changing('plasma', 'brightness');
  await effect.selectOption('static');
  await changing('static', 'brightness');

  await editor.locator('select.music-example').selectOption('Tidal sparks');
  await changing('scene', 'scene');
  assert.equal(await routes.count(), 4);
  await checkLayout();
  const amount = routes.last().locator('input.music-amount');
  await amount.fill('-50');
  await target.selectOption('brightness');
  assert.equal(await routes.first().isVisible(), false);
  await target.selectOption('mix');
  assert.equal(await amount.inputValue(), '-50', 'manual control preserves the custom scene routes');
  const [download] = await Promise.all([
    page.waitForEvent('download'), editor.locator('button.music-export').click()
  ]);
  const buffer = await readFile(await download.path());
  const file = JSON.parse(buffer.toString());
  assert.equal(file.format, 'lights-mix');
  assert.equal(file.mix.routes.at(-1).amount, -50);
  assert.deepEqual(Object.keys(file.pattern), ['scene']);
  assert.equal(file.pattern.scene.layers.length, 3);
  const dryScene = sceneTuple(file.pattern.scene);
  await effect.selectOption('static');
  await changing('static', 'brightness');
  await editor.locator('input.music-file').setInputFiles({
    name: download.suggestedFilename(), mimeType: 'application/json', buffer
  });
  await changing('scene', 'scene');
  assert.equal(await amount.inputValue(), '-50', 'import restored the edited route');
  const layered = await disconnect();
  assert.deepEqual(layered.frames.at(-1).scene, dryScene, 'disconnect restores all three authored layers');
  assert.equal(layered.state.brightness, 40);

  // Reconnecting exposes only the scene summary. Preserve its unknown layers
  // while the user decides whether to replace them.
  await connect.click();
  await changing('scene', 'brightness');
  await effect.selectOption('static');
  const choice = page.locator('#lights-preview .strip-scene');
  await choice.waitFor();
  await changing('scene', 'brightness');
  await choice.getByRole('button', { name: 'Replace scene' }).click();
  await changing('static', 'brightness');
  const final = await disconnect();
  assert.equal(final.state.brightness, 40);
  const recall = editor.locator('.music-example optgroup[label="This session"] option').filter({hasText: 'Tidal sparks'});
  assert.equal(await recall.count(), 1);
  await editor.locator('select.music-example').selectOption(await recall.getAttribute('value'));
  assert.equal(await amount.inputValue(), '-50', 'session recall keeps the last authored mix');
  assert.equal(await page.locator('#lights-led-count').inputValue(), '', 'session recall never includes hardware');
  assert.deepEqual(final.closed, [0, 0, 0]);
  assert.equal(final.peak, 1, 'only one Bluetooth command can await confirmation');
  for (const command of final.writes) {
    assert.equal(command.live, 1);
    if (command.scene) {
      assert.equal(command.ledCount, 15);
      assert.equal(command.maxCurrent, 3000);
      assert.equal(command.colorOrder, 'GRB');
      assert.equal(command.scene[0], 2);
      assert.equal(command.scene[1].length, 3);
      for (const layer of command.scene[1]) assert.match(layer, /^[0-9a-f]{45}$/);
    }
  }
  assert.deepEqual(errors, []);
  console.log('PASS: master mix routes, ducking, effect changes, layered file round-trip, mobile and strip restoration.');
} finally { await browser.close(); }
