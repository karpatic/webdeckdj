// Real DJ controls, music library and WASM. Only MIDI and the strip are simulated.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installStrip } from './fixtures/strip.mjs';
import { effectPatch, encodeMixFile, dryPattern, sceneTuple } from '../vendor/lights/music/index.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

function installCrossfader() {
  const input = Object.assign(new EventTarget(), {
    id: 'numark-test', type: 'input', manufacturer: 'Numark', name: 'Total Control',
    state: 'connected', connection: 'closed', async open() { this.connection = 'open'; },
    async close() { this.connection = 'closed'; }
  });
  const output = { ...input, type: 'output', id: 'test-out', send() { window.midiReady = true; } };
  const access = Object.assign(new EventTarget(), {
    inputs: new Map([[input.id, input]]), outputs: new Map([[output.id, output]])
  });
  window.moveFader = value => input.dispatchEvent(Object.assign(new Event('midimessage'), {
    data: new Uint8Array([0xb0, 10, value])
  }));
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => access });
}

const solid = colorOne => ({
  name: 'my.lights.json', mimeType: 'application/json',
  buffer: Buffer.from(encodeMixFile('Color', effectPatch('static', {colorOne}), {
    depth: 100, sensitivity: 100, routes: [{layer: 0, band: 'all', shape: 'level', field: 'brightness', amount: 0}]
  }))
});

const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
  headless: true, args: ['--no-sandbox', '--mute-audio']
});
try {
  const page = await browser.newPage({ viewport: { width: 375, height: 760 }, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(installCrossfader);
  await page.addInitScript(installStrip);
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:8879/');
  const el = s => page.locator(s);
  const click = s => el(s).click();
  const button = name => page.getByRole('button', { name, exact: true }).click();
  const move = async n => {
    await page.evaluate(value => window.moveFader(value), n);
    // The mixer publishes the new position to subscribers after its render.
    await page.waitForFunction(value => {
      const mixer = document.querySelector('#mixer-crossfader');
      const linked = document.querySelector('.music-link[aria-pressed=true]:enabled') ? document.querySelector('.music-position')
        : document.querySelector('#lights-live-blend:disabled');
      return Number(mixer.value) === value && (!linked || Number(linked.value) === value);
    }, Math.round(100 * (1 - n / 127)), {timeout: 2500});
  };
  const fader = el('#mixer-crossfader');
  const blend = el('.music-position');
  const pair = el('.music-pair');
  const settle = () => page.waitForFunction(() => testStrip.frames.length && !testStrip.pending);
  const exported = async () => {
    const [file] = await Promise.all([page.waitForEvent('download'), click('.music-export')]);
    return JSON.parse(await readFile(await file.path(), 'utf8'));
  };
  const choose = async (color, selector) => {
    await el('.music-file').setInputFiles(solid(color));
    await page.waitForFunction(value => document.querySelector('#lights-effect-colorOne')?.value === value, selector);
  };
  await button('MIDI');
  await page.waitForFunction(() => window.midiReady);
  await button('MIDI');
  await click('#lights-fx-toggle');
  await el('.music-example').selectOption('Shoreline');

  // Filtering is purely visual. The eighth route targets the shared blend,
  // then follows its new destination to B without losing its original index.
  await click('[data-scope=a]');
  assert.equal(await el('.music-route:visible').count(), 3);
  await click('[data-scope=b]');
  assert.equal(await el('.music-route:visible').count(), 4);
  assert.ok(await el('.music-route:visible .music-destination').last().evaluate(control => {
    control.scrollIntoView({block: 'start', behavior: 'instant'});
    const {x, y} = control.getBoundingClientRect();
    return y > document.querySelector('#lights-preview canvas').getBoundingClientRect().bottom &&
      document.elementFromPoint(x + 10, y + 5) === control;
  }), 'the pinned strip leaves room for a focused control');
  await click('[data-scope=shared]');
  await click('.music-add');
  assert.equal(await el('.music-route:visible .music-destination').inputValue(), '0:blend');
  await el('.music-route:visible .music-destination').selectOption('0:rightLevel');
  assert.equal(await el('[data-scope=b]').getAttribute('aria-pressed'), 'true');
  assert.equal(await el('.music-route:visible').count(), 5);
  await click('.music-reset');
  assert.equal(await el('.music-route:visible').count(), 7);

  // Reset must clear a side filter even when the routes already match.
  await click('[data-scope=b]');
  await click('.music-reset');
  assert.equal(await el('.music-route:visible').count(), 7);

  await choose(0xff0000, '#ff0000');
  await choose(0x0000ff, '#0000ff');
  await pair.selectOption({label: 'Color (2)'});
  assert.equal(await blend.inputValue(), '0');
  await move(115);
  await click('.music-link');
  assert.equal(await blend.inputValue(), '9');
  assert.ok(await blend.isDisabled());

  // Moving a fader only affects the balance and live meters. Leave the
  // route controls alone, especially when editing on a smaller screen.
  await page.evaluate(() => {
    window.controlChanges = 0;
    window.monitor = new MutationObserver(records => { window.controlChanges += records.length; });
    monitor.observe(document.querySelector('.music-rows'), {
      attributes: true, subtree: true, attributeFilter: ['aria-valuetext', 'disabled', 'data-band']
    });
  });
  for (const value of [80, 55, 20, 115]) await move(value);
  assert.equal(await page.evaluate(() => {
    monitor.disconnect();
    return controlChanges;
  }), 0);

  // Hold the chooser while MIDI moves. A scene summary needs an explicit
  // replacement. Only the current fader may reach the wire on approval.
  await page.evaluate(() => {
    testStrip.state.lightMode = 'scene';
    const gatt = testStrip.device.gatt;
    const connect = gatt.connect.bind(gatt);
    gatt.connect = async () => {
      await new Promise(resolve => { window.finishPairing = resolve; });
      return connect();
    };
  });
  await click('#lights-connect');
  await page.waitForFunction(() => window.finishPairing);
  await move(40);
  await page.evaluate(() => window.finishPairing());
  await el('.strip-scene').waitFor();
  await move(8);
  assert.ok(await page.evaluate(() => testStrip.writes.every(w => !w.scene)));
  await button('Replace scene');
  await page.waitForFunction(() => testStrip.frames.some(f => f.scene));
  const position = p => parseInt(p.scene[1][1].slice(25, 27), 16);
  assert.deepEqual((await page.evaluate(() => testStrip.frames.filter(f => f.scene))).map(position), [94]);
  assert.equal(await blend.inputValue(), '94');
  assert.ok(await pair.isDisabled());

  // The private preview can inspect either side. No extra writes or
  // changes to the audience mix, even while connected.
  await move(127);
  await page.waitForFunction(() => testStrip.frames.at(-1).scene?.[1][1].slice(25, 27) === '00');
  const writes = await page.evaluate(() => testStrip.writes.length);
  for (const [side, color] of [['A', 'rgb(0, 0, 168)'], ['B', 'rgb(168, 0, 0)']]) {
    await button('Cue ' + side);
    await page.waitForFunction(c => {
      const lights = [...document.querySelectorAll('.music-cue i')];
      return lights.length === 15 && lights.every(l => l.style.color === c);
    }, color);
  }
  assert.equal(await page.evaluate(() => testStrip.writes.length), writes);
  // Recolor the hidden pattern while monitoring it. A stays blue, MIDI
  // stays linked and the private cue updates to green.
  await click('[data-scope=b]');
  await el('.music-palette input').fill('#00ff00');
  await page.waitForFunction(() => document.querySelector('.music-cue i')?.style.color === 'rgb(0, 168, 0)');
  await page.waitForFunction(() => testStrip.frames.at(-1).scene?.[1][1].slice(7,13) === '00ff00');
  const visible = await page.evaluate(() => testStrip.frames.at(-1).scene[1]);
  assert.equal(visible[0].slice(7,13), '0000ff');
  assert.equal(visible[1].slice(25,27), '00');
  assert.equal(await fader.inputValue(), '0');
  assert.equal(await pair.getAttribute('aria-label'), 'Load B');
  await pair.selectOption('pacifica');
  await page.waitForFunction(() => testStrip.frames.at(-1).scene?.[1][1].slice(3, 5) === '06');
  await move(0);
  assert.equal(await pair.getAttribute('aria-label'), 'Load A');
  await pair.selectOption('statictri');
  assert.equal(await el('.music-link').getAttribute('aria-pressed'), 'true');
  assert.equal(await fader.inputValue(), '100');
  await click('#lights-fx-toggle');
  await move(52);
  assert.equal(await el('#lights-live-blend').inputValue(), '59');
  await click('#lights-fx-toggle');
  await click('.music-link');
  await blend.fill('36');
  assert.equal(await fader.inputValue(), '59', 'light edits never move the audio mixer');
  const file = await exported();
  assert.equal(file.version, 2);
  assert.equal(file.mix.blend.position, 36);
  assert.equal('linked' in file.mix.blend, false);
  assert.equal(file.pattern.scene.layers[0].mode, 'statictri');
  assert.equal(file.pattern.scene.layers[1].mode, 'pacifica');
  for (const width of [320, 375, 667, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits ' + width);
  }
  await settle();
  await click('#lights-connect');
  await el('#lights-follow:enabled').waitFor();
  const log = await page.evaluate(() => testStrip);
  assert.deepEqual(log.frames.at(-1).scene, sceneTuple(dryPattern(file.pattern, file.mix).scene));
  assert.equal(log.peak, 1);
  assert.deepEqual(log.closed, [0]);
  assert.deepEqual(errors, []);
  console.log('PASS: route filters, duplicate file names, BLE scene approval, MIDI, cue isolation, two handoffs and dry restore.');
} finally { await browser.close(); }
