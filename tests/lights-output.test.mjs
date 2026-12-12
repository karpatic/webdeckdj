import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { effects, effectPatch } from '../js/lights/effects.mjs';
import { changes, mapping, renderFrame } from '../js/lights/output.mjs';
import { createRenderer } from '../vendor/lights/engine.mjs';
import { decodeMixFile, sceneTuple } from '../vendor/lights/music/codec.mjs';
import { defaultMix } from '../vendor/lights/music/mapping.mjs';
import { examples } from '../vendor/lights/music/examples.mjs';

const bytes = await readFile(new URL('../vendor/lights/renderer.wasm', import.meta.url));
const profile = pattern => ({ pattern, base: 80, count: 15, maxCurrent: 3000, colorOrder: 'GRB' });
const route = (field, band, layer = 0) => ({ field, band, layer, shape: 'level', amount: 100 });
const mix = (...routes) => ({ depth: 100, sensitivity: 100, routes });
const envelope = value => ({ level: value, hit: value, flow: value });
const signals = (bass, mids, highs) => ({
  bass: envelope(bass), mids: envelope(mids), highs: envelope(highs), all: envelope((bass + mids + highs) / 3)
});
const restore = frame => renderFrame(frame, 1, null, true);

// Two independent firmware instances see the same timestamps. One receives
// only the diff from the last acknowledged frame, the other the entire state.
async function compareOutput() {
  const delta = await createRenderer(bytes);
  const full = await createRenderer(bytes);
  let previous = null, now = 0;
  return next => {
    const { pattern, profile, brightness } = next;
    const patch = changes(previous, next);
    const hardware = { ledCount: profile.count, maxCurrent: profile.maxCurrent, colorOrder: profile.colorOrder };
    const reference = pattern.scene
      ? { ...hardware, brightness, scene: sceneTuple(pattern.scene), transition: [0, 0] }
      : { ...hardware, brightness, ...pattern };
    const command = Object.keys(patch).length ? { ...patch, live: 1 } : null;
    now += 100;
    const pixels = delta(now, command);
    assert.deepEqual(pixels, full(now, { ...reference, live: 1 }), pattern.lightMode || 'scene');
    assert.equal(pixels.length, profile.count);
    previous = next;
    return { patch, pixels: pixels.slice() };
  };
}

test('all effect mixes start, switch, deduplicate and restore in the firmware renderer', async () => {
  const send = await compareOutput();
  for (const { name } of effects) {
    const pattern = effectPatch(name, name === 'sunrise' ? { speed: 120 } : {});
    const original = structuredClone(pattern);
    const settings = defaultMix(pattern);
    const control = mapping(profile(pattern), 'mix', settings);
    const dry = renderFrame(mapping(control.profile, 'mix', { ...settings, depth: 0 }), 1, signals(0, 0, 0));
    assert.deepEqual(dry.pattern, original);
    assert.equal(dry.brightness, 80);
    const initial = send(dry).patch;
    assert.equal(initial.lightMode, name);
    assert.equal(initial.speed, original.speed);
    assert.deepEqual(changes(null, dry), { ...original, ledCount: 15, brightness: 80 });
    const mixed = renderFrame(control, 1, signals(0.2, 0.6, 0.4));
    const edit = send(mixed).patch;
    assert.ok(Object.keys(edit).length, name);
    assert.ok(!('lightMode' in edit), name);
    assert.deepEqual(send(renderFrame(control, 1, signals(0.2, 0.6, 0.4))).patch, {});
    const restored = restore(mixed);
    assert.deepEqual(restored.pattern, original);
    assert.equal(restored.brightness, 80);
    send(restored);
    assert.deepEqual(send(restored).patch, {});
    assert.deepEqual(pattern, original);
  }
});

test('one write restores the abandoned controls when switching from a mix to manual targets', async () => {
  const send = await compareOutput();
  const strip = profile(effectPatch('plasma', { speed: 84, intensity: 80 }));
  const control = mapping(strip, 'mix', mix(
    route('speed', 'bass'), route('intensity', 'mids'), route('brightness', 'highs')
  ));
  const mixed = renderFrame(control, 1, signals(0.5, 0.25, 0.75));
  assert.deepEqual(send(mixed).patch, {
    ledCount: 15, lightMode: 'plasma', speed: 42, intensity: 20, brightness: 60
  });
  assert.deepEqual(changes(mixed, restore(mixed)), { speed: 84, intensity: 80, brightness: 80 });
  const speed = renderFrame(mapping(strip, 'speed'), 0.25);
  assert.deepEqual(send(speed).patch, { brightness: 80, intensity: 80, speed: 21 });
  const intensity = renderFrame(mapping(strip, 'intensity'), 0.5);
  assert.deepEqual(send(intensity).patch, { speed: 84, intensity: 40 });
  assert.deepEqual(send(restore(intensity)).patch, { intensity: 80 });
});

test('changing color routes restores all three sections in the same frame', async () => {
  const send = await compareOutput();
  const strip = profile(effectPatch('statictri'));
  const audio = signals(0.5, 0.25, 0);
  const split = mapping(strip, 'mix', mix(
    route('colorOne', 'bass'), route('colorTwo', 'mids'), route('colorThree', 'highs')
  ));
  const first = renderFrame(split, 1, audio);
  const { pixels } = send(first);
  assert.deepEqual([pixels[0], pixels[5], pixels[10]], [0x660000, 0x003300, 0]);
  const blue = mapping(strip, 'mix', mix(route('colorThree', 'bass')));
  assert.deepEqual(send(renderFrame(blue, 1, audio)).patch, {
    colorOne: 0xff0000, colorTwo: 0x00ff00, colorThree: 0x000080
  });
  const manual = renderFrame(mapping(strip, 'brightness'), 0.5);
  assert.deepEqual(send(manual).patch, { colorThree: 0x0000ff, brightness: 40 });
  const solid = profile(effectPatch('static', { colorOne: 0x00ff00 }));
  const fallback = mapping(solid, 'speed');
  assert.equal(fallback.field, 'brightness');
  const green = send(renderFrame(fallback, 0.25));
  assert.equal(green.patch.lightMode, 'static');
  assert.ok(green.pixels.every(pixel => pixel === 0x003300));
});

function layeredStrip() {
  const red = {
    id: 7, mode: 'static', role: 'base', parent: 0, seed: 7, blend: 'over', gain: 100, opacity: 100,
    colorOne: 0xff0000, colorTwo: 0, colorThree: 0, speed: 50, intensity: 100, direction: 0, count: 2
  };
  const blue = { ...red, id: 12, seed: 12, colorOne: 0x0000ff, blend: 'add' };
  const mask = { ...red, id: 23, seed: 23, role: 'modifier', mode: 'percent', parent: 12, colorOne: 0xffffff };
  const strip = profile({ scene: { version: 2, layers: [red, blue, mask] } });
  return { ...strip, colorOrder: 'BGR', maxCurrent: 1800 };
}

test('scene edits carry exactly the receiver envelope, then brightness can travel alone', async () => {
  const send = await compareOutput();
  const strip = layeredStrip();
  const control = mapping(strip, 'mix', mix(
    route('gain', 'bass', 12), route('intensity', 'mids', 23), route('brightness', 'highs')
  ));
  const mixed = renderFrame(control, 1, signals(0.5, 0.4, 0.5));
  const envelope = {
    scene: sceneTuple(mixed.pattern.scene), ledCount: 15, maxCurrent: 1800,
    colorOrder: 'BGR', brightness: 40, transition: [0, 0]
  };
  assert.deepEqual(changes(null, mixed), envelope);
  const tri = profile(effectPatch('statictri'));
  send(renderFrame(mapping(tri, 'mix', defaultMix(tri.pattern)), 1, signals(0, 0.5, 0)));
  const first = send(mixed);
  assert.deepEqual(first.patch, envelope);
  assert.ok(first.pixels.slice(0, 6).every(pixel => pixel === 0x660032));
  assert.ok(first.pixels.slice(6).every(pixel => pixel === 0x660000));
  const louder = renderFrame(control, 1, signals(0.5, 0.4, 0.75));
  assert.deepEqual(send(louder).patch, { brightness: 60 });
  assert.deepEqual(send(renderFrame(control, 1, signals(0.5, 0.4, 0.75))).patch, {});
  const gainOnly = renderFrame(control, 1, signals(0.75, 0.4, 0.75));
  assert.deepEqual(send(gainOnly).patch, {
    ...envelope, brightness: 60, scene: sceneTuple(gainOnly.pattern.scene)
  });
  const dry = restore(gainOnly);
  assert.deepEqual(send(dry).patch, { ...envelope, brightness: 80, scene: sceneTuple(strip.pattern.scene) });
  const solid = effectPatch('static', { colorOne: 0x00ff00 });
  const single = send(renderFrame(mapping({ ...strip, pattern: solid }, 'brightness'), 1));
  assert.deepEqual(single.patch, { ...solid, brightness: 80 });
  assert.ok(single.pixels.every(pixel => pixel === 0x00cc00));
});

test('an unknown on-device scene stays intact when the DJ can only follow brightness', async () => {
  const render = await createRenderer(bytes);
  const known = renderFrame(mapping(layeredStrip(), 'brightness'), 1);
  render(100, changes(null, known));
  const unknown = { ...known.profile, mode: 'scene', pattern: null };
  const control = mapping(unknown, 'mix', defaultMix(known.pattern));
  assert.equal(control.field, 'brightness');
  const start = renderFrame(control, 1);
  assert.deepEqual(changes(start, start, true), { brightness: 80 });
  const quiet = renderFrame(control, 0.25);
  const patch = changes(start, quiet);
  assert.deepEqual(patch, { brightness: 20 });
  assert.ok(render(200, patch).every(pixel => pixel === 0x330033));
  const back = changes(quiet, restore(quiet));
  assert.deepEqual(back, { brightness: 80 });
  assert.ok(render(300, back).every(pixel => pixel === 0xcc00cc));
});

test('Solid Color retains dynamics under the firmware limiter and leaves 15 LEDs unchanged', async () => {
  const base = profile(effectPatch('static', {colorOne: 0xffffff}));
  for (const count of [15, 300]) {
    const run = await createRenderer(bytes);
    const output = mapping({...base, count, currentCeiling: 3000, maxCurrent: 5000}, 'brightness');
    const steps = new Set();
    let previous = null;
    for (let i = 0; i <= 80; i++) {
      const next = renderFrame(output, i / 80);
      if (count === 15) assert.equal(next.brightness, i);
      const patch = changes(previous, next);
      if (previous === null) patch.maxCurrent = 3000;
      const pixels = run(i*25, Object.keys(patch).length ? {...patch, live:1} : null);
      steps.add(pixels[0] & 255);
      previous = next;
    }
    assert.equal(previous.brightness, base.base);
    assert.ok(steps.size >= 10);
    if (count === 300) assert.equal(Math.max(...steps), 24);
  }
});

test('Relay swaps the two ends with one color update and holds between hits', async () => {
  const file = new URL('../examples/lights-practice/relay.lights.json', import.meta.url);
  const { name, pattern, mix } = decodeMixFile(await readFile(file, 'utf8'));
  const menu = examples.find(item => item.name === name);
  assert.deepEqual(menu.pattern, pattern);
  assert.deepEqual(menu.mix, mix);
  const output = mapping(profile(pattern), 'mix', mix);
  const play = step => renderFrame(output, 1, { bass: { step } });
  const first = play(0), second = play(1);
  const delta = changes(first, second);
  assert.deepEqual(delta, {colorOne: first.pattern.colorThree, colorThree: first.pattern.colorOne});
  assert.deepEqual(changes(second, play(1)), {});
  const render = await createRenderer(bytes);
  const start = [...render(0, {...changes(null, first), live: 1})];
  const end = [...render(500, {...delta, live: 1})];
  assert.equal(start.length, 15);
  assert.notEqual(start[0], start[14]);
  assert.deepEqual(end, start.reverse());
  assert.deepEqual(changes(second, restore(second)), {colorOne: pattern.colorOne});
});
