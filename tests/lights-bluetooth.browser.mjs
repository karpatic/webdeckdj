// Real mixer and muted bundled audio, isolated Chromium and an in-memory GATT device.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
  headless: true, args: ['--no-sandbox', '--mute-audio']
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const serviceId = '4fafc201-1fb5-459e-8fcc-c5c9c3319123';
  await page.addInitScript(serviceId => {
    const log = window.testStrip = { requests: [], writes: [], disconnectedAt: null, pending: 0, peakPending: 0 };
    const commandId = 'beb5483e-36e1-4688-b7f5-ea07361b2623';
    const infoId = 'beb5483e-36e1-4688-b7f5-ea07361b2624';
    const statusUuid = 'beb5483e-36e1-4688-b7f5-ea07361b2625';
    // Protocol 2 before live:1. Instant transitions are explicitly advertised.
    const caps = {
      protocol: 2, statusUuid, pixelPin: 15, currentCeiling: 3000, maxPixels: 1000,
      scene: [2, 6, 512], registry: 1, transitions: ['instant', 'crossfade'],
      state: {
        lightMode: 'static', brightness: 20, ledCount: 300, pixelCount: 300,
        colorOrder: 'GRB', maxCurrent: 3000, colorOne: 16711680, colorTwo: 65280,
        colorThree: 255, speed: 50, intensity: 75, count: 2, direction: 0
      }
    };
    log.state = caps.state;
    log.deviceId = 'fake-strip';
    log.infoReads = 0;
    const bytes = value => new DataView(new TextEncoder().encode(value).buffer);
    const device = Object.assign(new EventTarget(), { id: 'fake-strip', name: 'Music Strip' });
    const notifications = Object.assign(new EventTarget(), {
      uuid: statusUuid, async startNotifications() { return this; }, async stopNotifications() { return this; }
    });
    const command = {
      uuid: commandId,
      async writeValueWithResponse(data) {
        const payload = JSON.parse(new TextDecoder().decode(data));
        log.writes.push(payload);
        log.peakPending = Math.max(log.peakPending, ++log.pending);
        setTimeout(() => {
          for (const key of Object.keys(caps.state)) {
            if (Object.hasOwn(payload, key)) caps.state[key] = payload[key];
          }
          if ('ledCount' in payload) caps.state.pixelCount = payload.ledCount;
          --log.pending;
          if (log.dropAck || (log.dropMode && payload.lightMode === log.dropMode)) {
            log.dropAck = false;
            log.dropMode = null;
            log.readsAtDrop = log.infoReads;
            return;
          }
          notifications.value = bytes('A:' + payload.id);
          notifications.dispatchEvent(new Event('characteristicvaluechanged'));
        }, 20);
      }
    };
    const service = {
      device, uuid: serviceId,
      async getCharacteristic(uuid) {
        if (uuid === commandId) return command;
        if (uuid === statusUuid) return notifications;
        if (uuid === infoId) return { uuid, async readValue() {
          log.infoReads++;
          return bytes(JSON.stringify(caps));
        } };
        throw new DOMException('No such characteristic', 'NotFoundError');
      }
    };
    device.gatt = {
      device, connected: false,
      async connect() { this.connected = true; return this; },
      async getPrimaryService(uuid) {
        if (uuid !== serviceId) throw Error('Wrong service');
        return service;
      },
      disconnect() {
        if (!this.connected) return;
        this.connected = false;
        log.disconnectedAt = log.writes.length;
        device.dispatchEvent(new Event('gattserverdisconnected'));
      }
    };
    const bluetooth = {
      getAvailability: async () => true,
      async requestDevice(options) {
        log.requests.push({ options, gesture: navigator.userActivation.isActive });
        device.id = log.deviceId;
        return device;
      }
    };
    Object.defineProperty(navigator, 'bluetooth', { value: bluetooth });
    log.mocked = navigator.bluetooth === bluetooth;
  }, serviceId);

  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:8879/');
  const connect = page.locator('#lights-connect');
  const follow = page.locator('#lights-follow');
  const state = () => page.evaluate(() => window.testStrip);
  const waitForMusic = (field, start) => page.waitForFunction(({ field, start }) => {
    const updates = window.testStrip.writes.slice(start)
      .filter(p => !p.lightMode && Number.isInteger(p[field]));
    return new Set(updates.map(p => p[field])).size >= 3;
  }, { field, start });
  const disconnect = async () => {
    const previous = (await state()).disconnectedAt;
    await connect.click();
    await page.waitForFunction(n => window.testStrip.disconnectedAt !== n, previous);
    await follow.waitFor();
    const log = await state();
    assert.equal(log.pending, 0, 'disconnect waits for the final acknowledgment');
    return log;
  };

  await page.waitForSelector('#lights-follow:enabled');
  assert.equal((await state()).mocked, true, 'Bluetooth replaced before the app loads');
  assert.deepEqual((await state()).requests, []);
  // Even a paused preview should go live as soon as the strip is connected.
  await follow.click();
  assert.match(await follow.innerText(), /Follow/);
  await connect.click();
  await page.waitForFunction(() => window.testStrip.state.brightness === 2);
  const { requests } = await state();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].gesture, true);
  assert.deepEqual(requests[0].options.filters, [{ name: 'Music Strip' }]);
  assert.ok(requests[0].options.optionalServices.includes(serviceId));
  assert.equal(await page.locator('#lights-send, #lights-follow').count(), 0);
  assert.ok((await page.locator('#lights-device').innerText()).trim());
  for (const [width, height] of [[320, 568], [393, 852], [852, 393]]) {
    await page.setViewportSize({ width, height });
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      ['#lights-connect', '#lights-fx-toggle', '#lights-device'].every(selector => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= innerWidth;
      }));
    assert.ok(fits, `Connected controls fit at ${width}x${height}`);
  }

  await page.getByRole('button', { name: 'Load to Deck A', exact: true }).click();
  await page.getByRole('button', { name: 'Play Deck A', exact: true }).click();
  await waitForMusic('brightness', 0);

  // The board applied the frame, but one notification never reached the app.
  await page.evaluate(() => { window.testStrip.dropAck = true; });
  await page.waitForFunction(() => window.testStrip.infoReads > window.testStrip.readsAtDrop);
  await waitForMusic('brightness', (await state()).writes.length);
  assert.equal((await state()).requests.length, 1, 'a missed acknowledgment recovers without pairing again');
  assert.equal(await page.locator('#lights-preview').getAttribute('data-live'), 'true');

  // Exercise the visibility listener without taking focus from any real tab.
  const hiddenAt = await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    return window.testStrip.writes.length;
  });
  await waitForMusic('brightness', hiddenAt);
  await page.evaluate(() => {
    delete document.hidden;
    delete document.visibilityState;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const { writes, disconnectedAt } = await disconnect();
  assert.equal(writes.at(-1).brightness, 20, 'disconnect restores the original level');
  for (const command of writes) {
    assert.ok(Number.isInteger(command.id) && command.id > 0);
    assert.ok(Number.isInteger(command.brightness) && command.brightness >= 0 && command.brightness <= 20);
    assert.deepEqual(Object.keys(command).sort(), ['brightness', 'id'],
      'static compatibility mode preserves transitions, hardware and effect settings');
  }

  await page.locator('#lights-fx-toggle').click();
  const editor = page.locator('#lights-fx');
  await editor.waitFor();
  const effect = editor.locator('#lights-effect');
  const target = editor.locator('#lights-target');
  assert.equal(await effect.locator('option').count(), 32);
  await effect.selectOption('sweepdual');
  await effect.selectOption('current');
  assert.equal((await state()).writes.length, disconnectedAt, 'offline previews never send');
  await connect.click();
  await waitForMusic('brightness', disconnectedAt);
  assert.equal(await page.locator('#lights-apply, #lights-send').count(), 0);
  assert.equal(await target.inputValue(), 'brightness');

  // A synthetic Current option used to trap the arrow keys at the first effect.
  assert.equal(await effect.locator('option[value="current"]').count(), 0);
  assert.equal(await effect.inputValue(), 'static');
  await effect.selectOption('palette');
  await target.selectOption('speed');
  await effect.press('ArrowDown');
  assert.equal(await effect.inputValue(), 'plasma');
  assert.equal(await target.inputValue(), 'speed');
  await page.waitForFunction(() => window.testStrip.state.lightMode === 'plasma');
  await waitForMusic('speed', (await state()).writes.length);

  // Zero is a valid ceiling. Raising it again must resume the same mapping.
  const speed = editor.locator('#lights-effect-speed');
  await speed.press('Home');
  await page.waitForFunction(() => window.testStrip.state.speed === 0);
  assert.equal(await target.inputValue(), 'speed');
  await speed.press('End');
  await waitForMusic('speed', (await state()).writes.length);
  assert.equal(await target.inputValue(), 'speed');

  await target.selectOption('intensity');
  await effect.selectOption('percenttri');
  await page.waitForFunction(() => window.testStrip.state.lightMode === 'percenttri');
  assert.equal(await effect.inputValue(), 'percenttri');
  assert.equal(await target.inputValue(), 'intensity');
  assert.equal(await target.locator('option:checked').innerText(), 'Fill');
  await waitForMusic('intensity', (await state()).writes.length);
  await target.selectOption('brightness');
  await editor.locator('#lights-effect-colorOne').fill('#42ce71');
  const intensity = editor.locator('#lights-effect-intensity');
  await intensity.press('End');
  await intensity.press('ArrowLeft');
  await page.waitForFunction(() => window.testStrip.state.colorOne === 0x42ce71 &&
    window.testStrip.state.intensity === 99);
  assert.equal(await intensity.inputValue(), '99');
  const switchedAt = (await state()).writes.length;
  await target.selectOption('intensity');
  await editor.locator('#lights-depth').press('End');
  await waitForMusic('intensity', switchedAt);
  assert.equal((await state()).state.brightness, 20, 'changing the target restores the previous one');
  for (const [width, height] of [[320, 568], [393, 852], [852, 393], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    const fits = await editor.evaluate(panel => document.documentElement.scrollWidth <= innerWidth &&
      ['#lights-effect', '#lights-target', '#lights-depth', '#lights-sensitivity', '#lights-effect-intensity']
        .every(selector => {
          const rect = panel.querySelector(selector)?.getBoundingClientRect();
          return rect?.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= innerWidth;
        }));
    assert.ok(fits, `Open audio FX controls fit at ${width}x${height}`);
  }
  const second = await disconnect();
  assert.equal(second.state.intensity, 99, 'disconnect restores the edited fill ceiling');
  assert.equal(second.state.lightMode, 'percenttri');
  assert.equal(second.state.colorOne, 0x42ce71);
  const music = second.writes.slice(switchedAt);
  const firstFill = music.findIndex(p => Number.isInteger(p.intensity) && !p.lightMode);
  assert.ok(firstFill >= 0);
  for (const [index, command] of music.slice(firstFill).entries()) {
    assert.ok(Number.isInteger(command.intensity) && command.intensity >= 0 && command.intensity <= 99);
    const keys = ['id', 'intensity', 'transition'];
    // The first fill frame can also restore the previous brightness ceiling.
    if (index === 0 && command.brightness === 20) keys.push('brightness');
    assert.ok(Object.keys(command).every(key => keys.includes(key)),
      'fill modulation only changes the selected setting after the handoff');
  }

  // Brightness remains live while an existing layered scene is protected.
  await page.evaluate(() => { window.testStrip.state.lightMode = 'scene'; });
  await connect.click();
  await waitForMusic('brightness', second.disconnectedAt);
  assert.deepEqual(await target.locator('option').allTextContents(), ['Brightness']);
  const decision = async accept => {
    await effect.selectOption('plasma');
    const choice = page.locator('#lights-preview .strip-scene');
    await choice.waitFor();
    assert.match(await choice.innerText(), /layered scene/i);
    await waitForMusic('brightness', (await state()).writes.length);
    await choice.getByRole('button', { name: accept ? 'Replace scene' : 'Keep scene' }).click();
    await choice.waitFor({ state: 'hidden' });
  };
  await decision(false);
  await waitForMusic('brightness', (await state()).writes.length);
  const cancelled = await state();
  assert.equal(cancelled.state.lightMode, 'scene');
  assert.ok(cancelled.writes.slice(second.disconnectedAt).every(p => !p.lightMode),
    'cancelling preserves the entire layered scene and music keeps running');
  await decision(true);
  await page.waitForFunction(() => window.testStrip.state.lightMode === 'plasma');
  await waitForMusic('brightness', (await state()).writes.length);
  // Reproduce the reported path on a short strip. Lose the confirmation
  // specifically on returning to Solid Color while Speed follows the mix.
  await page.locator('#lights-led-count').fill('15');
  await page.locator('#lights-led-count').press('Enter');
  await page.waitForFunction(() => window.testStrip.state.ledCount === 15);
  await target.selectOption('speed');
  await effect.selectOption('swipe');
  await waitForMusic('speed', (await state()).writes.length);
  await editor.locator('#lights-depth').fill('54');
  await editor.locator('#lights-sensitivity').fill('99');
  await page.evaluate(() => { window.testStrip.dropMode = 'static'; });
  await effect.selectOption('static');
  await page.waitForFunction(() => window.testStrip.state.lightMode === 'static' &&
    window.testStrip.infoReads > window.testStrip.readsAtDrop);
  const returned = await state();
  await waitForMusic('brightness', returned.writes.length);
  assert.equal(await target.inputValue(), 'brightness');
  assert.equal((await state()).requests.length, returned.requests.length);
  assert.equal(await page.locator('#lights-preview').getAttribute('data-live'), 'true');
  await page.getByRole('button', { name: 'Forget count' }).click();
  const final = await disconnect();
  assert.equal(final.state.brightness, 20);
  assert.equal(final.peakPending, 1, 'a new command waits for the previous acknowledgment');
  assert.deepEqual(final.writes.filter(c => 'ledCount' in c).map(c => c.ledCount), [15]);
  for (const command of final.writes) {
    assert.ok(Object.keys(command).every(key => ['id', 'ledCount', 'lightMode', 'brightness', 'intensity', 'speed',
      'colorOne', 'colorTwo', 'colorThree', 'direction', 'transition'].includes(key)), 'no unrelated hardware changes');
    if (command.lightMode || command.transition) assert.deepEqual(command.transition, [0, 0]);
  }
  // The hardware edit is a single committed change, even while the master
  // continues sending. The previous test explicitly set the length once.
  await page.evaluate(() => {
    window.testStrip.state.lightMode = 'scene';
    window.testStrip.state.ledCount = window.testStrip.state.pixelCount = 300;
  });
  const count = page.locator('#lights-led-count');
  let from = final.writes.length;
  const lengthWrites = async () => (await state()).writes.slice(from).filter(w => 'ledCount' in w);
  await page.setViewportSize({ width: 320, height: 568 });
  await connect.click();
  await page.waitForFunction(() => document.querySelector('#lights-led-count')?.value === '300');
  await count.fill('1');
  await count.press('5');
  await waitForMusic('brightness', (await state()).writes.length);
  assert.equal(await count.inputValue(), '15');
  assert.deepEqual(await lengthWrites(), [], 'typing a number never sends an intermediate length');
  await count.press('Enter');
  await page.waitForFunction(() => window.testStrip.state.ledCount === 15 &&
    document.querySelector('#lights-device').textContent.includes('15 LEDs') &&
    document.querySelector('#lights-preview canvas').getAttribute('aria-label').includes('15 LEDs'));
  await waitForMusic('brightness', (await state()).writes.length);
  assert.equal((await state()).state.lightMode, 'scene');
  assert.equal((await state()).state.pixelCount, 15);
  assert.equal((await lengthWrites()).length, 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.match(await page.locator('#lights-count-hint').innerText(), /saved/i);
  await count.fill('1001');
  await count.press('Tab');
  assert.match(await page.locator('#lights-count-hint').innerText(), /whole number/i);
  assert.equal(await count.inputValue(), '15');
  await disconnect();
  assert.equal((await lengthWrites()).length, 1);

  // Simulate a power cycle. A saved length follows this Bluetooth ID only.
  from = 0;
  await page.reload();
  await page.waitForSelector('#lights-follow:enabled');
  await connect.click();
  await page.waitForFunction(() => window.testStrip.state.ledCount === 15);
  assert.equal((await state()).writes[0].ledCount, 15, 'saved count is part of the first music frame');
  await disconnect();
  await page.evaluate(() => {
    const strip = window.testStrip;
    strip.deviceId = 'different-strip';
    strip.state.ledCount = strip.state.pixelCount = 300;
  });
  await connect.click();
  await page.waitForFunction(() => document.querySelector('#lights-led-count')?.value === '300');
  await disconnect();
  assert.equal((await lengthWrites()).length, 1, 'another device keeps its reported count');

  await page.locator('#lights-fx-toggle').click();
  await count.fill('15');
  await connect.click();
  await page.waitForFunction(() => window.testStrip.state.ledCount === 15);
  await page.getByRole('button', { name: 'Forget count' }).click();
  await disconnect();
  assert.equal((await state()).state.ledCount, 15, 'forgetting the override leaves current output alone');
  await page.reload();
  await page.evaluate(() => { window.testStrip.deviceId = 'different-strip'; });
  await page.waitForSelector('#lights-follow:enabled');
  await connect.click();
  await page.waitForFunction(() => document.querySelector('#lights-led-count')?.value === '300');
  await disconnect();
  assert.deepEqual(await lengthWrites(), [], 'forgetting a count restores Auto for future connections');
  assert.deepEqual(errors, []);
  console.log('PASS: automatic Bluetooth output, hidden tab, mobile controls, live edits, scene protection, per-strip LED count and restoration.');
} finally { await browser.close(); }
