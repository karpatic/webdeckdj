import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { effects, effectPatch, limits, targets } from '../js/lights/effects.mjs';
import { createRenderer } from '../vendor/lights/engine.mjs';
import { audioFraction } from '../js/lights/preview.mjs';

test('all standalone effect patches and their range endpoints run in the firmware renderer', async () => {
  const frame = await createRenderer(await readFile(new URL('../vendor/lights/renderer.wasm', import.meta.url)));
  assert.equal(effects.length, 31);
  assert.equal(new Set(effects.map(e => e.name)).size, 31);
  let now = 0;
  frame(now, { ledCount: 48, brightness: 20, maxCurrent: 3000, live: 1 });
  for (const effect of effects) {
    const { name, fields, defaults } = effect;
    assert.ok(effect.label);
    assert.deepEqual(Object.keys(defaults), fields);
    const variants = [defaults, ...[0, 1].map(end =>
      Object.fromEntries(fields.map(field => [field, limits(name, field)[end]])))];
    for (const values of variants) {
      const patch = effectPatch(name, values);
      const command = { ...patch, id: ++now, live: 1 };
      assert.ok(JSON.stringify(command).length <= 512);
      assert.equal(frame(now * 100, command).length, 48, name);
      for (const target of targets(name)) {
        const level = target === 'brightness' ? 10 : Math.floor(patch[target] / 2);
        assert.equal(frame(++now * 100, { [target]: level, live: 1 }).length, 48, target);
      }
    }
  }
  frame(++now * 100, effectPatch('sunrise', { speed: 120 }));
  assert.equal(frame(++now * 100, effectPatch('static')).length, 48);
});

test('effect patches whitelist controls and leave hardware and transport properties alone', () => {
  const input = Object.freeze({
    id: 9, colorOne: 0, colorTwo: 99, speed: 120, brightness: 100, ledCount: 999,
    pixelPin: 5, maxCurrent: 50000, transition: [1, 200], live: 1, scene: [], lightMode: 'scene'
  });
  assert.deepEqual(effectPatch('static', input), { lightMode: 'static', speed: 50, colorOne: 0 });
  assert.deepEqual(targets('scene'), ['brightness']);
  assert.deepEqual(targets('sunrise'), ['brightness', 'intensity']);
  assert.deepEqual(targets('palette'), ['brightness', 'intensity', 'speed']);
  assert.throws(() => effectPatch('unknown'), RangeError);
  for (const [name, field, value] of [
    ['washingmachine', 'count', 1], ['bouncingballs', 'count', 9], ['candle', 'count', 17],
    ['aurora', 'direction', 2], ['stream', 'speed', 101], ['sunrise', 'speed', 121],
    ['static', 'colorOne', 0x1000000], ['static', 'colorOne', -1], ['static', 'colorOne', '#00ffff'],
    ['plasma', 'intensity', NaN], ['percent', 'intensity', 0.6]
  ]) {
    assert.throws(() => effectPatch(name, { [field]: value }), RangeError);
  }
});

test('depth sets the quiet floor and sensitivity changes the hit without exceeding the ceiling', () => {
  assert.equal(Math.round(audioFraction(0, 90, 100) * 80), 8);
  assert.equal(audioFraction(0, 100, 100), 0);
  assert.equal(audioFraction(0, 0, 100), 1);
  assert.equal(audioFraction(0.25, 100, 200), 0.4);
  assert.ok(audioFraction(0.8, 100, 200) > 0.8);
  assert.ok(audioFraction(0.8, 100, 200) < audioFraction(0.9, 100, 200), 'loud passages retain contrast');
  assert.equal(audioFraction(1, 100, 200), 1);
  assert.equal(audioFraction(0.5, 50, 100), 0.75);
});

test('the master meter preserves level differences and drops quickly between beats', async () => {
  const { bandLevel, envelope } = await import('../vendor/lights/response.mjs');
  const bins = new Float32Array(1024).fill(-Infinity);
  const hz = 48000 / 2048;
  assert.equal(bandLevel(bins, hz, 'all'), 0);
  bins[3] = -20;
  const loud = bandLevel(bins, hz, 'bass');
  assert.equal(bandLevel(bins, hz, 'mids'), 0);
  assert.equal(bandLevel(bins, hz, 'highs'), 0);
  bins[3] = -40;
  const quiet = bandLevel(bins, hz, 'bass');
  assert.ok(Math.abs(loud / quiet - 10) < 0.001, '20 dB of contrast survives analysis');
  const follow = envelope();
  let peak, trough;
  for (let i = 0; i < 4; i++) peak = follow(loud, 0.025);
  for (let i = 0; i < 12; i++) trough = follow(quiet, 0.025);
  assert.ok(peak > 0.95 && trough < 0.20);
  assert.ok(audioFraction(peak, 54, 99) - audioFraction(trough, 54, 99) > 0.4);
  assert.ok(audioFraction(trough, 90, 150) < 0.4, 'sensitivity still leaves space between hits');
});
