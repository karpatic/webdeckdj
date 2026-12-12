import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { createStripLink } from '../js/lights/bluetooth.mjs';

function fixture(overrides = {}, onWrite, onRead) {
  const statuses = new EventTarget();
  statuses.startNotifications = async () => statuses;
  const writes = [];
  const states = [];
  const caps = {
    protocol: 2, statusUuid: 'beb5483e-36e1-4688-b7f5-ea07361b2625',
    currentCeiling: 3000, pixelPin: 15, transitions: ['instant', 'crossfade'],
    state: { lightMode: 'static', brightness: 20, maxCurrent: 3000, ledCount: 300 },
    ...overrides
  };
  const device = new EventTarget();
  const service = {
    async getCharacteristic(uuid) {
      if (uuid.endsWith('2624')) return { async readValue() {
        await onRead?.();
        return new TextEncoder().encode(JSON.stringify(caps));
      } };
      if (uuid === caps.statusUuid) return statuses;
      if (uuid.endsWith('2623')) return { async writeValueWithResponse(data) {
        writes.push(JSON.parse(new TextDecoder().decode(data)));
        await onWrite?.();
      } };
      throw Error('Unexpected characteristic');
    }
  };
  device.gatt = {
    connected: false,
    async connect() { this.connected = true; return this; },
    async getPrimaryService() { return service; },
    disconnect() {
      this.connected = false;
      device.dispatchEvent(new Event('gattserverdisconnected'));
    }
  };
  const link = createStripLink(state => states.push(state), { requestDevice: async () => device });
  const reply = async (message = 'A:' + writes.at(-1).id) => {
    statuses.value = new TextEncoder().encode(message);
    statuses.dispatchEvent(new Event('characteristicvaluechanged'));
    await flush();
  };
  return { link, writes, reply, device, state: () => states.at(-1) };
}

test('Connect immediately sends the latest level, drops stale beats and drains before disconnect', async () => {
  const { link, writes, reply, state } = fixture();
  link.update(0.1);
  assert.deepEqual(writes, []);
  await link.connect();
  assert.equal(state().phase, 'sending');
  assert.deepEqual(writes[0], { id: writes[0].id, brightness: 2 });
  link.update(0.7);
  link.update(0.5);
  await reply('A:0');
  assert.equal(state().applied, 20);
  assert.equal(writes.length, 1);
  await reply();
  assert.equal(state().applied, 2);
  assert.deepEqual(writes.map(c => c.brightness), [2, 10], 'no extra delay after a confirmed frame');
  link.update(0.9);
  link.disconnect();
  link.update(0.7);
  assert.equal(writes.length, 2, 'restoration waits for the last acknowledgment');
  await reply();
  assert.deepEqual(writes.map(c => c.brightness), [2, 10, 20]);
  await reply();
  assert.equal(state().phase, 'idle');
  link.update(0.2);
  assert.equal(writes.length, 3);
});

test('live output waits for both BLE completion and firmware confirmation in either order', async () => {
  let finish;
  const delayed = new Promise(resolve => { finish = resolve; });
  const { link, writes, reply, state } = fixture({ live: 1 }, () => delayed);
  link.update(0.25);
  await link.connect();
  assert.deepEqual(writes[0], { id: writes[0].id, brightness: 5, live: 1 });
  await reply();
  link.update(0.7);
  assert.equal(writes.length, 1, 'an early ACK cannot race the GATT write');
  finish();
  await flush();
  assert.equal(writes.at(-1).brightness, 14);
  assert.equal(state().applied, 5);
  await reply();
  link.update(0.701);
  link.update(NaN);
  assert.equal(writes.length, 2, 'skip unchanged integer levels');
  link.dispose();
  assert.equal(writes.at(-1).brightness, 20);
  await reply();
});

const scene = { lightMode: 'scene', brightness: 35, maxCurrent: 3000, ledCount: 300 };

test('cancelling a preselected effect keeps layers intact and brightness live', async () => {
  const { link, writes, reply, state } = fixture({ state: scene });
  link.update(0.4);
  await link.connect({ pattern: { lightMode: 'stream' }, field: 'speed' });
  assert.equal(state().replacement, 'stream');
  assert.equal(state().field, 'brightness');
  assert.equal(state().profile.mode, 'scene');
  assert.equal(state().profile.pattern, null);
  assert.deepEqual(writes[0], { id: writes[0].id, brightness: 14, transition: [0, 0] });
  await reply();
  link.update(0.8);
  assert.deepEqual(writes[1], { id: writes[1].id, brightness: 28, transition: [0, 0] });
  link.resolveScene(false);
  assert.equal(state().replacement, undefined);
  await reply();
  assert.equal(writes.length, 2);
  link.disconnect();
  await reply();
});

test('coalesce edits with the latest level and restore the old field in the same frame', async () => {
  const { link, writes, reply, state } = fixture({ live: 1, state: scene });
  link.update(0.2);
  await link.connect();
  link.configure({ lightMode: 'plasma', speed: 80, intensity: 60, brightness: 95, ledCount: 40 }, 'speed');
  link.resolveScene(true);
  link.configure({ lightMode: 'plasma', speed: 72, intensity: 65 }, 'speed');
  link.update(0.25);
  assert.equal(writes.length, 1);
  await reply();
  assert.deepEqual(writes[1], {
    id: writes[1].id, brightness: 35, lightMode: 'plasma', speed: 18, intensity: 65, live: 1
  });
  assert.equal(state().profile.count, 300);
  assert.equal(state().profile.base, 35);
  assert.equal(state().profile.pattern.speed, 72);
  await reply();
  link.configure(state().profile.pattern, 'intensity');
  assert.deepEqual(writes[2], { id: writes[2].id, speed: 72, intensity: 16, live: 1 });
  await reply();
  link.configure({ lightMode: 'plasma', speed: 72, intensity: 80 }, 'intensity');
  assert.deepEqual(writes[3], { id: writes[3].id, intensity: 20, live: 1 });
  await reply();
  link.disconnect();
  assert.deepEqual(writes[4], { id: writes[4].id, intensity: 80, live: 1 });
  await reply();
  assert.equal(state().phase, 'idle');
});

test('an offline effect starts on the first frame and can change while the link is busy', async () => {
  const { link, writes, reply, state } = fixture();
  link.update(0.5);
  await link.connect({ pattern: { lightMode: 'plasma', intensity: 42 }, field: 'intensity' });
  assert.deepEqual(writes[0], {
    id: writes[0].id, lightMode: 'plasma', intensity: 21, speed: 55, transition: [0, 0]
  });
  link.configure({ lightMode: 'static', colorOne: 0x042da3 });
  await reply();
  assert.deepEqual(writes[1], {
    id: writes[1].id, lightMode: 'static', colorOne: 0x042da3, speed: 50,
    brightness: 10, intensity: 42, transition: [0, 0]
  });
  await reply();
  link.update(0.2);
  assert.deepEqual(writes[2], { id: writes[2].id, brightness: 4 });
  await reply();
  link.disconnect();
  await reply();
  assert.equal(state().phase, 'idle');
});

test('zero keeps the target selected and unsupported fields fall back to brightness', async () => {
  const { link, writes, reply, state } = fixture({
    state: { ...scene, lightMode: 'plasma', speed: 0, intensity: 32 }
  });
  link.update(0.25);
  await link.connect({ field: 'speed' });
  assert.equal(state().field, 'speed');
  assert.equal(writes[0].speed, 0);
  await reply();
  link.configure({ lightMode: 'plasma', speed: 88, intensity: 32 }, 'speed');
  assert.equal(writes[1].speed, 22);
  await reply();
  link.configure(null, 'maxCurrent');
  assert.equal(state().field, 'brightness');
  assert.equal(writes[2].brightness, 9);
  assert.equal(writes[2].speed, 88);
  await reply();
  link.configure(null, 'intensity');
  assert.deepEqual(writes[3], { id: writes[3].id, intensity: 8, brightness: 35, transition: [0, 0] });
  await reply();
  link.disconnect();
  assert.equal(writes.at(-1).intensity, 32);
  await reply();
  assert.equal(state().phase, 'idle');
});

test('unsupported firmware and unavailable output cannot be armed', async () => {
  for (const bad of [{ protocol: 1 }, { statusUuid: 'unknown' }, { currentCeiling: 0 },
    { state: {} }, { transitions: [] }, { live: 0 }]) {
    const { link, writes, state, device } = fixture(bad);
    await link.connect();
    assert.equal(state().phase, 'idle');
    assert.ok(state().message);
    assert.equal(device.gatt.connected, false);
    link.update(0.5);
    assert.equal(writes.length, 0);
  }
});

test('firmware rejection or signal loss clears the queue and every new connection starts live', async () => {
  for (const lost of [true, false]) {
    const { link, writes, reply, state, device } = fixture();
    link.update(0.6);
    await link.connect();
    link.update(0.8);
    if (lost) device.gatt.disconnect();
    else await reply('E:' + writes[0].id + ':field');
    await reply();
    assert.equal(state().phase, 'idle');
    assert.match(state().message, lost ? /lost/i : /field/);
    link.update(0.5);
    assert.equal(writes.length, 1);
    await link.connect();
    assert.equal(state().phase, 'sending');
    assert.equal(writes.length, 2);
    assert.equal(writes.at(-1).brightness, 10);
    await reply();
    link.dispose();
    await reply();
  }
});


test('a busy board gets the latest level after a frame instead of disconnecting or replaying the queue', async () => {
  const { link, writes, reply, state } = fixture();
  await link.connect();
  await reply('E:' + writes[0].id + ':busy');
  link.update(0.2);
  link.update(0.8);
  assert.equal(writes.length, 1);
  await new Promise(resolve => setTimeout(resolve, 65));
  assert.equal(state().phase, 'sending');
  assert.equal(writes.length, 2);
  assert.equal(writes[1].brightness, 16);
  await reply();
  link.disconnect();
  await reply();
});

test('a resize shares the next music frame, stays out of later levels and keeps the scene', async () => {
  const { link, writes, reply, state } = fixture({ state: scene, maxPixels: 400 });
  await link.connect();
  for (const bad of [0, -1, 1.5, NaN, 401, '15']) assert.equal(link.setLedCount(bad), false);
  assert.equal(link.setLedCount(15), true);
  link.update(0.4);
  assert.equal(writes.length, 1);
  assert.equal(state().appliedCount, 300, 'the first music write is still pending');
  await reply();
  assert.deepEqual(writes[1], { id: writes[1].id, ledCount: 15, brightness: 14, transition: [0, 0] });
  assert.equal(state().appliedCount, 300, 'the board has yet to confirm the resize');
  await reply();
  assert.equal(state().appliedCount, 15);
  assert.equal(state().profile.mode, 'scene');
  link.update(0.8);
  assert.deepEqual(writes[2], { id: writes[2].id, brightness: 28, transition: [0, 0] });
  await reply();
  link.disconnect();
  assert.equal(writes.at(-1).brightness, 35);
  assert.equal(writes.filter(command => command.ledCount).length, 1);
  await reply();
});

test('the count committed by a disconnect click reaches the device before closing', async () => {
  const { link, writes, reply, state } = fixture({ live: 1 });
  await link.connect();
  link.setLedCount(15);
  link.disconnect();
  await reply();
  assert.deepEqual(writes[1], { id: writes[1].id, ledCount: 15, brightness: 20, live: 1 });
  await reply();
  assert.equal(state().phase, 'idle');
});

test('a preselected length can correct an oversized strip without raising its current limit', async () => {
  const { link, writes, reply, state } = fixture({ state: { ...scene, maxCurrent: 540 } });
  await link.connect({ ledCount: 40 });
  assert.equal(state().phase, 'idle');
  assert.match(state().message, /1 to 39/);
  assert.equal(writes.length, 0);
  await link.connect({ ledCount: 15 });
  assert.equal(writes[0].ledCount, 15);
  assert.equal('maxCurrent' in writes[0], false);
  await reply();
  assert.equal(state().appliedCount, 15);
  link.disconnect();
  await reply();
});

test('a missing notification cannot confirm a different device state', async () => {
  const { link, writes, state } = fixture();
  link.update(0.25);
  await link.connect();
  link.update(0.8);
  const deadline = performance.now() + 2500;
  while (state().phase === 'sending' && performance.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(state().phase, 'idle');
  assert.match(state().message, /did not confirm/i);
  assert.equal(writes.length, 1, 'no additional writes while the state is uncertain');
});

test('legacy Dual Color Sweep keeps its speed between steps without delaying edits or disconnect', async () => {
  const { link, writes, reply, state } = fixture();
  link.update(0.1);
  await link.connect({ pattern: { lightMode: 'sweepdual', speed: 100 }, field: 'speed' });
  await reply();
  for (const fraction of [0.11, 0.13, 0.10, 0.22]) link.update(fraction);
  assert.equal(writes.length, 1, 'tiny speed changes would otherwise force extra motion');
  link.update(1);
  assert.equal(writes[1].speed, 100, 'a full-speed hit can advance the step immediately');
  await reply();
  link.update(0.12);
  await reply();
  link.update(0.15);
  assert.equal(writes.length, 3);
  link.configure(state().profile.pattern, 'brightness');
  assert.equal(writes[3].speed, 100);
  assert.equal(writes[3].brightness, 3);
  await reply();
  link.disconnect();
  await reply();
  assert.equal(state().phase, 'idle');
});

const shortStrip = () => ({
  lightMode: 'static', colorOne: 0x3c6e79, brightness: 20, maxCurrent: 3000, ledCount: 15, colorOrder: 'GRB'
});

test('dropouts never turn a matching quiet frame into a new dry ceiling', async () => {
  for (const live of [undefined, 1]) {
    const hardware = shortStrip();
    const {link, writes, reply, device, state} = fixture({state: hardware, live});
    device.id = 'short-strip';
    for (const fraction of [0.1, 0.1, 0, 0.45]) {
      link.update(fraction);
      await link.connect();
      assert.equal(state().profile.base, 20);
      assert.equal(writes.at(-1).brightness, Math.round(20 * fraction));
      hardware.brightness = writes.at(-1).brightness;
      await reply();
      device.gatt.disconnect();
    }
    await link.connect();
    link.disconnect();
    await reply();
    assert.equal(writes.at(-1).brightness, 20);
    await reply();
    assert.equal(state().phase, 'idle');
  }
});

test('a dropout at the dry setting keeps the selected route on the same strip', async () => {
  const mix = {depth: 0, sensitivity: 100, routes: [
    {band: 'mids', shape: 'level', field: 'speed', layer: 0, amount: 100}
  ]};
  for (const field of ['mix', 'speed']) {
    const hardware = {...shortStrip(), lightMode: 'plasma', speed: 60, intensity: 45};
    const {link, device, state, writes, reply} = fixture({state: hardware, live: 1});
    device.id = 'short-strip';
    link.update(1, {mids: {level: 0.5}});
    await link.connect({field, mix});
    await reply();
    device.gatt.disconnect();
    link.update(0.25, {mids: {level: 0.5}});
    await link.connect();
    assert.equal(state().field, field);
    await reply();
    if (field === 'mix') {
      assert.deepEqual(state().mix, mix);
      link.configure(null, 'mix', {...state().mix, depth: 100});
      await reply();
    }
    assert.equal(writes.at(-1).speed, field === 'mix' ? 30 : 15);
    link.disconnect();
    assert.equal(writes.at(-1).speed, 60);
    await reply();
  }
});

test('unrelated strips and edited presets never inherit the previous ceiling or override a blackout', async () => {
  for (const change of ['device','color','count','power','order']) {
    const hardware = shortStrip();
    const {link, writes, reply, device, state} = fixture({state: hardware});
    device.id = 'short-strip';
    link.update(0);
    await link.connect();
    await reply();
    hardware.brightness = 0;
    device.gatt.disconnect();
    if (change === 'device') device.id = 'another-strip';
    if (change === 'color') hardware.colorOne = 0xff0000;
    if (change === 'count') hardware.ledCount++;
    if (change === 'power') hardware.maxCurrent--;
    if (change === 'order') hardware.colorOrder = 'BGR';
    await link.connect();
    assert.equal(state().phase, 'idle');
    assert.match(state().message, /brightness is zero/i);
    assert.equal(writes.length, 1);
  }
});

test('recovery compares the entire frame, including the one awaiting confirmation', async () => {
  const hardware = shortStrip();
  const {link, writes, reply, device, state} = fixture({state: hardware, live: 1});
  device.id = 'short-strip';
  const pattern = {lightMode: 'sweep', colorOne: 0x123456, speed: 65, intensity: 80, count: 2, direction: 0};
  const mix = {depth: 100, sensitivity: 100, routes: [
    {band: 'bass', shape: 'level', field: 'brightness', layer: 0, amount: 100},
    {band: 'mids', shape: 'flow', field: 'intensity', layer: 0, amount: 100}
  ]};
  link.update(0.2, {bass: {level: 0.25}, mids: {flow: 0.2}});
  await link.connect({pattern, field: 'mix', mix});
  Object.assign(hardware, pattern, {brightness: 5, intensity: 16});
  device.gatt.disconnect(); // Physical frame arrived, notification did not.
  await flush();
  link.update(0.5, {bass: {level: 0.75}, mids: {flow: 0.5}});
  await link.connect();
  assert.deepEqual(state().mix, mix);
  assert.equal(writes.at(-1).brightness, 15);
  assert.equal(writes.at(-1).intensity, 40);
  await reply();
  link.disconnect();
  assert.equal(writes.at(-1).intensity, 80);
  await reply();
});

test('short brightness writes never consume the scene budget or starve short high hits', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const {examples} = await import('../vendor/lights/music/examples.mjs');
  const {pattern} = examples[1];
  const mix = {depth:100, sensitivity:100, routes: [
    {layer: 0, field: 'brightness', band: 'bass', shape: 'level', amount: 100},
    {layer: 2, field: 'opacity', band: 'highs', shape: 'hit', amount: 100}
  ]};
  for (const live of [undefined, 1]) {
    const {link, writes, reply} = fixture({state: shortStrip(), live, scene: [2,6,512], registry: 1});
    const sequence = [];
    for (let i = 0; i <= 12; i++) {
      now = i * 25;
      link.update(1, {bass: {level: i%2 ? 0.9 : 0.1}, highs: {hit: [3,4,12].includes(i) ? 1 : 0}});
      if (!i) await link.connect({pattern, field: 'mix', mix});
      if (writes.at(-1).scene) sequence.push([now, writes.at(-1).scene[1][1].slice(25,27)]);
      assert.equal(writes.at(-1).brightness, i % 2 ? 18 : 2);
      await reply();
    }
    assert.deepEqual(sequence, [[0,'00'],[100,'64'],[200,'00'],[300,'64']]);
    link.disconnect();
    await reply();
  }
});

test('legacy dual sweep pacing also applies to brightness and trail routes together', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const {link, writes, reply, state} = fixture({state: shortStrip()});
  const {defaultMix} = await import('../vendor/lights/music/mapping.mjs');
  const pattern = {lightMode: 'sweepdual', speed: 0};
  const mix = defaultMix(pattern);
  await link.connect({pattern, field: 'mix', mix});
  await reply();
  for (now = 25; now < 950; now += 25) link.update(1, {bass: {level: 0.7}, highs: {flow: 0.5}});
  assert.equal(writes.length, 1);
  link.update(1, {bass: {level: 1}, highs: {flow: 1}});
  assert.equal(writes.length, 2);
  await reply();
  link.configure({...state().profile.pattern, speed: 100}, 'mix', mix);
  assert.equal(writes.at(-1).speed, 100, 'editing the speed is immediate');
  await reply();
  link.disconnect();
});

test('a matching scene summary permits one reassertion, never an inferred acknowledgment', async () => {
  const {examples} = await import('../vendor/lights/music/examples.mjs');
  const {pattern, mix} = examples[1];
  const hardware = shortStrip();
  const {link, writes, reply, state} = fixture({state: hardware, live: 1, scene: [2,6,512], registry: 1});
  await link.connect({pattern, field:'mix', mix});
  hardware.lightMode = 'scene';
  const first = writes[0];
  link.update(0.8, {bass: {flow: 0.8}});
  const end = performance.now() + 2000;
  while (writes.length < 2 && performance.now() < end) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].scene, first.scene);
  assert.notEqual(writes[1].id, first.id);
  assert.equal(state().appliedField, 'brightness', 'the summary cannot confirm node changes');
  await reply('A:' + first.id);
  assert.equal(state().appliedField, 'brightness', 'late receipt cannot confirm a new ID');
  await reply();
  assert.equal(state().appliedField, 'mix');
  link.disconnect();
  await reply();
  assert.equal(state().phase, 'idle');
});

test('a strip without scene support stays live on its current pattern after a rejected import', async () => {
  const {examples} = await import('../vendor/lights/music/examples.mjs');
  const {pattern, mix} = examples[1];
  const {link, writes, reply, state} = fixture({state: shortStrip(), live: 1});
  await link.connect();
  await reply();
  link.configure(pattern, 'mix', mix);
  assert.match(state().message, /does not report support/);
  assert.equal(state().profile.mode, 'static');
  link.update(0.6);
  assert.equal(writes.at(-1).brightness, 12);
  assert.ok(writes.every(command => !command.scene));
  await reply();
  assert.match(state().message, /does not report support/, 'music updates keep the rejection visible');
  link.configure(null, 'brightness');
  assert.equal(state().message, '');
  link.disconnect();
  await reply();
});

test('a 150 ms transport gap keeps a high attack, uses the latest motion, and sends no backlog', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const {examples} = await import('../vendor/lights/music/examples.mjs');
  const {pattern, mix} = examples[1];
  const {link, writes, reply} = fixture({state:shortStrip(),live:1,scene:[2,6,512],registry:1});
  await link.connect({pattern, field:'mix', mix});
  for (now = 25; now <= 150; now += 25) {
    link.update(0.4, {highs: {hit:now===25 ? 1 : 0.1}, bass:{flow:now===150 ? 1 : 0.1}});
  }
  now = 150;
  assert.equal(writes.length, 1);
  await reply();
  assert.equal(writes.length, 2);
  const nodes = writes[1].scene[1];
  assert.equal(parseInt(nodes[1].slice(25,27),16), 100, 'carry an unsent high hit to the next slot');
  assert.equal(parseInt(nodes[0].slice(28,30),16), pattern.scene.layers[0].speed, 'use the current bass flow');
  now = 300;
  await reply();
  assert.equal(writes.length, 3);
  assert.ok(parseInt(writes[2].scene[1][1].slice(25,27),16) < 25, 'the attack is consumed only once');
  link.disconnect();
  await reply();
  await reply();
});

test('a busy response keeps the rejected attack but uses the newest motion on retry', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const {effectPatch, defaultMix} = await import('../vendor/lights/music/index.mjs');
  const pattern = effectPatch('plasma', {speed:80});
  const mix = defaultMix(pattern);
  const {link, writes, reply} = fixture({state:shortStrip(),live:1});
  await link.connect({pattern, field:'mix', mix});
  await reply();
  now = 25;
  link.update(0.5, {all:{hit:1}, bass:{flow:0}});
  const rejected = writes.at(-1);
  now = 50;
  link.update(0.5, {all:{hit:0.3}, bass:{flow:1}});
  await reply('E:' + rejected.id + ':busy');
  now = 100;
  await new Promise(resolve => setTimeout(resolve, 70));
  const retry = writes.at(-1);
  assert.notEqual(retry.id, rejected.id);
  assert.equal(retry.speed, 80);
  assert.equal(retry.brightness, rejected.brightness);
  link.disconnect();
  await reply();
  await reply();
});

const layeredStrip = live => ({state: shortStrip(), live, scene: [2,6,512], registry: 1});

test('compact scene edits keep the 10 Hz budget and reference the last accepted definition', async t => {
  const {examples, blendExamples} = await import('../vendor/lights/music/examples.mjs');
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const {link, writes, reply} = fixture({...layeredStrip(1), edits: 1});
  await link.connect({...examples[1], field: 'mix'});
  assert.ok(writes[0].scene);
  await reply();
  now = 100;
  link.update(1, {bass: {flow: 1}});
  assert.deepEqual(writes[1], {id: writes[1].id, live: 1, edits: [writes[0].id, [1, 100, 78, 72, 70]]});
  now = 125;
  link.update(1, {});
  await reply();
  assert.equal(writes.length, 2);
  now = 200;
  link.update(1, {});
  assert.deepEqual(writes[2].edits, [writes[0].id, [1, 100, 78, 21, 70]]);
  const {pattern, mix} = blendExamples[0];
  now = 300;
  link.configure(pattern, 'mix', mix);
  assert.equal(writes.length, 3, 'the replacement waits for the edit receipt');
  await reply();
  assert.ok(writes[3].scene);
  await reply();
  now = 400;
  link.update(1, {bass: {level: 1}, mids: {level: 1}, highs: {level: 1}});
  const {colorOne, colorTwo, colorThree} = pattern.scene.layers[0];
  assert.equal(writes[4].edits[0], writes[3].id);
  assert.deepEqual(writes[4].edits[1], [1, 100, 100, 50, 75, colorOne, colorTwo, colorThree]);
  link.disconnect();
  await reply();
  await reply();
});

test('Depth edits and layer fades keep unsent attacks on the same musical phrase', async t => {
  const {examples} = await import('../vendor/lights/music/examples.mjs');
  const {pattern, mix} = examples[1];
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  for (const live of [undefined, 1]) {
    now = 0;
    const {link, writes, reply, state} = fixture(layeredStrip(live));
    await link.connect({pattern, field:'mix', mix});
    for (now = 25; now <= 75; now += 25) {
      link.update(0.5, {highs: {hit:now === 25 ? 1 : 0.1}, bass:{flow:now / 75}});
      const draft = structuredClone(state().profile.pattern);
      draft.scene.layers[1].opacity = 100 - now;
      link.configure(draft, 'mix', {...mix, depth:now + 25});
    }
    await reply();
    const nodes = writes[1].scene[1];
    assert.equal(parseInt(nodes[1].slice(25,27),16), 25, 'the original hit reaches the latest opacity ceiling');
    assert.equal(parseInt(nodes[0].slice(28,30),16), pattern.scene.layers[0].speed, 'flow stays current');
    link.disconnect();
    await reply();
    await reply();
  }
});

test('an unsent attack survives loading the hidden side only while the playing side stays intact', async t => {
  const {pairMix, replaceSide, effectPatch, examples, compileMix, sceneTuple} = await import('../vendor/lights/music/index.mjs');
  const side = {
    pattern: effectPatch('static', {colorOne: 0xff0000}),
    mix: {depth: 100, sensitivity: 100, routes: [
      {layer: 0, field: 'brightness', band: 'bass', shape: 'hit', amount: 100}
    ]}
  };
  const peak = {bass: {hit: 1}};
  const quiet = {bass: {hit: 0}};
  const master = {layer: 0, field: 'brightness', band: 'mids', shape: 'level', amount: 20};
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  async function check(position, expected, label, edit) {
    const original = pairMix(side, side, position);
    const next = replaceSide(original, position ? 'left' : 'right', examples[1]);
    edit?.(next, original);
    const render = compileMix(next.pattern, next.mix);
    const scene = sample => sceneTuple(render(sample).pattern.scene);
    for (const live of [undefined, 1]) {
      const {link, writes, reply, device} = fixture(layeredStrip(live));
      now = 0;
      await link.connect({...original, field: 'mix'});
      now = 10;
      link.update(1, peak);
      now = 25;
      link.update(0, quiet);
      now = 33;
      link.configure(next.pattern, 'mix', next.mix);
      assert.equal(writes.length, 1, 'load waits for the first receipt');
      now = 100;
      await reply();
      const sent = writes[1].scene;
      now = 200;
      await reply();
      device.gatt.disconnect();
      assert.deepEqual(sent, scene(expected), label);
      assert.deepEqual(writes.at(-1).scene, scene(quiet), 'the peak is consumed only once');
    }
  }
  await check(0, peak, 'B loaded behind A');
  await check(100, peak, 'A loaded behind B');
  await check(0, peak, 'pair assembly moved the shared route', (next, original) => {
    original.mix.routes.unshift(master);
    next.mix.routes.push(master);
  });
  await check(0, quiet, 'foreground changed', next => { next.pattern.scene.layers[0].colorOne = 0x00ff00; });
  await check(0, quiet, 'visible route changed', next => { next.mix.routes[0].field = 'opacity'; });
  await check(0, quiet, 'shared route changed', next => { next.mix.routes.push(master); });
  await check(0, quiet, 'both sides exposed', next => { next.mix.blend.position = 50; });
  await check(100, quiet, 'music can still reveal A', (next, original) => {
    original.mix.routes.push({layer: 0, field: 'blend', band: 'bass', shape: 'hit', amount: 100});
  });
});

test('scene budget starts at the Bluetooth handoff after synchronous work', async t => {
  const {examples} = await import('../vendor/lights/music/examples.mjs');
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const {link, writes, reply} = fixture(layeredStrip(1), () => { now += 12; });
  await link.connect({...examples[1], field:'mix'});
  await reply();
  now = 100;
  link.configure(examples[2].pattern, 'mix', examples[2].mix);
  assert.equal(writes.length, 1, 'preparing the previous write does not count as radio quiet time');
  now = 112;
  link.update(1, {highs:{hit:0}});
  assert.equal(writes.length, 2);
  link.disconnect();
  await reply();
  await reply();
});

test('full scenes share a 10 Hz budget across imports, even between flat effects', async t => {
  const {examples} = await import('../vendor/lights/music/examples.mjs');
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  for (const live of [undefined, 1]) {
    now = 0;
    const {link, writes, reply} = fixture(layeredStrip(live));
    await link.connect({...examples[1], field:'mix'});
    await reply();
    now = 25;
    link.configure({lightMode:'static'}, 'brightness');
    assert.equal(writes.at(-1).lightMode, 'static', 'flat changes are immediate');
    await reply();
    for (now = 50; now < 100; now += 25) {
      const {pattern, mix} = examples[now === 50 ? 1 : 2];
      link.configure(pattern, 'mix', mix);
      assert.equal(writes.length, 2, 'a replacement scene waits for its slot');
    }
    link.update(1, {highs:{hit:0}});
    assert.equal(writes[2].scene[1].length, 2, 'only the newest scene is sent');
    await reply();
    now = 125;
    const next = structuredClone(examples[2]);
    next.pattern.scene.layers[1].opacity = 40;
    link.configure(next.pattern, 'mix', next.mix);
    assert.equal(writes.length, 3, 'cloning and editing the same scene cannot bypass pacing');
    now = 200;
    link.update(1, {highs:{hit:0}, bass:{level:1}});
    assert.equal(parseInt(writes[3].scene[1][1].slice(25,27),16), 40);
    link.disconnect();
    await reply();
    await reply();
  }
});

test('legacy Dual Color Sweep does not accelerate while dragging mix controls', async t => {
  const {effectPatch, defaultMix} = await import('../vendor/lights/music/index.mjs');
  const pattern = effectPatch('sweepdual', {speed:0});
  const mix = defaultMix(pattern);
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const {link, writes, reply} = fixture({state:shortStrip()});
  await link.connect({pattern, field:'mix', mix});
  await reply();
  for (now = 25; now <= 250; now += 25) {
    link.update(1, {bass:{level:0.8}, highs:{flow:0.6}});
    link.configure({...pattern}, 'mix', {...mix, depth:Math.round(now / 3)});
  }
  assert.equal(writes.length, 1);
  link.configure({...pattern, speed:100}, 'mix', mix);
  assert.equal(writes[1].speed, 100, 'a direct speed change remains immediate');
  link.disconnect();
  await reply();
  await reply();
});

test('a stalled sampler cannot replay an expired attack when the board catches up', async t => {
  const {examples} = await import('../vendor/lights/music/examples.mjs');
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const {link, writes, reply} = fixture(layeredStrip(1));
  await link.connect({...examples[1], field:'mix'});
  now = 25;
  const frozen = {highs:{hit:1}, bass:{flow:1}};
  link.update(1, frozen);
  now = 350;
  link.update(1, frozen); // The preview may redraw the same sample on a UI edit.
  await reply();
  const nodes = writes[1].scene[1];
  assert.equal(parseInt(nodes[1].slice(25,27),16), 6, 'no delayed flash');
  assert.equal(parseInt(nodes[0].slice(28,30),16), 72, 'preserve the last motion');
  assert.equal(frozen.highs.hit, 1, 'the preview snapshot remains unchanged');
  link.disconnect();
  await reply();
  await reply();
});

test('interrupted strips recover independently even if the first reconnect also drops', async () => {
  const hardware = shortStrip();
  const {link, writes, reply, device, state} = fixture({state:hardware, live:1});
  for (const id of ['A','B']) {
    device.id = id;
    hardware.brightness = id === 'A' ? 20 : 40;
    link.update(0.1);
    await link.connect();
    hardware.brightness = writes.at(-1).brightness;
    await reply();
    device.gatt.disconnect();
  }
  for (const id of ['A','B']) {
    device.id = id;
    hardware.brightness = id === 'A' ? 2 : 4;
    link.update(0.5);
    await link.connect();
    assert.equal(state().profile.base, hardware.brightness * 10);
    device.gatt.disconnect(); // New command did not reach the strip.
    await flush();
    await link.connect();
    assert.equal(state().profile.base, hardware.brightness * 10);
    await reply();
    link.disconnect();
    await reply();
    assert.equal(writes.at(-1).brightness, hardware.brightness * 10);
  }
});

test('a matching receipt arriving during a failed fallback read still confirms that write', async () => {
  let failRead, started, reads = 0;
  const waiting = new Promise(resolve => { started = resolve; });
  const {link, writes, reply, state} = fixture({state:shortStrip(), live:1}, undefined, () => {
    if (++reads === 1) return;
    started();
    return new Promise((_, reject) => { failRead = reject; });
  });
  link.update(0.25);
  await link.connect();
  link.update(0.75);
  await waiting;
  await reply();
  assert.equal(writes.length, 1, 'the outstanding GATT read must settle');
  failRead(new Error('Read failed'));
  await flush();
  assert.equal(state().phase, 'sending');
  assert.equal(state().applied, 5);
  assert.equal(writes[1].brightness, 15);
  link.disconnect();
  await reply();
  await reply();
});

test('a deferred slow sweep cannot delay a replacement scene past its own slot', async t => {
  const {examples, effectPatch, defaultMix} = await import('../vendor/lights/music/index.mjs');
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const {link, writes, reply} = fixture(layeredStrip());
  await link.connect({...examples[1], field:'mix'});
  await reply();
  now = 25;
  const sweep = effectPatch('sweepdual', {speed:0});
  link.configure(sweep, 'mix', defaultMix(sweep));
  await reply();
  now = 50;
  link.update(0.2, {highs:{flow:0.8}});
  now = 75;
  link.configure(examples[2].pattern, 'mix', examples[2].mix);
  assert.equal(writes.length, 2);
  now = 100;
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(writes[2]?.scene[1].length, 2, 'no more audio samples are required');
  link.disconnect();
  await reply();
  await reply();
});

test('a dry edit that rounds to the same output survives a dropout without a duplicate write', async () => {
  const hardware = {...shortStrip(), lightMode:'plasma', speed:40, intensity:0};
  const {link, writes, reply, device, state} = fixture({state:hardware, live:1});
  device.id = 'fader-test';
  link.update(0);
  await link.connect({field:'intensity'});
  await reply();
  link.configure({...state().profile.pattern, intensity:80}, 'intensity');
  assert.equal(writes.length, 1);
  device.gatt.disconnect();
  link.update(1);
  await link.connect();
  assert.equal(writes.at(-1).intensity, 80);
  await reply();
  link.disconnect();
});

test('disconnect keeps the latest fader position even with a previous blend write in flight', async t => {
  const {pairMix, effectPatch, dryPattern, sceneTuple} = await import('../vendor/lights/music/index.mjs');
  const side = colorOne => ({pattern:effectPatch('static', {colorOne})});
  const pair = pairMix(side(0xff0000), side(0x0000ff), 5);
  const position = value => ({...pair.mix, blend:{...pair.mix.blend, position:value}});
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  for (const live of [undefined, 1]) {
    now = 0;
    const {link, writes, reply, state} = fixture(layeredStrip(live));
    await link.connect({...pair, field:'mix'});
    await reply();
    now = 100;
    link.configure(pair.pattern, 'mix', position(45));
    now = 125;
    link.configure(pair.pattern, 'mix', position(82));
    link.disconnect();
    assert.equal(writes.length, 2);
    await reply();
    assert.deepEqual(writes.at(-1).scene, sceneTuple(dryPattern(pair.pattern, position(82)).scene));
    assert.equal(writes.at(-1).brightness, 20);
    assert.equal('blend' in writes.at(-1), false);
    await reply();
    assert.equal(state().phase, 'idle');
  }
});

test('disconnect does not install a different queued pair with matching IDs', async t => {
  const {pairMix, effectPatch, dryPattern, sceneTuple} = await import('../vendor/lights/music/index.mjs');
  const side = colorOne => ({pattern:effectPatch('static', {colorOne})});
  const original = pairMix(side(0xff0000), side(0x0000ff), 30);
  const replacement = pairMix(side(0x00ff00), side(0xff00ff), 80);
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const {link, writes, reply} = fixture(layeredStrip(1));
  await link.connect({...original, field:'mix'});
  await reply();
  now = 25;
  link.configure(replacement.pattern, 'mix', replacement.mix);
  link.disconnect();
  assert.deepEqual(writes.at(-1).scene, sceneTuple(dryPattern(original.pattern, original.mix).scene));
  await reply();
});
