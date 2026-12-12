// Author: Codex app agent — 2026-09-21
// Isolated, muted Chromium integration check. No personal browser/session is used.
// BUTTER_TEST_ASSETS must contain react.js / react-dom.js (17.0.2 UMD),
// butterchurn.js (2.6.7), and presets.js (butterchurn-presets 2.4.7 UMD).
// Optional ESBUILD_MODULE, PUPPETEER_MODULE and CHROME_BIN override local tools.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const esbuild = require(process.env.ESBUILD_MODULE || require.resolve('esbuild', {
  paths: [process.cwd(), path.join(homedir(), 'hermes'), '/usr/local/lib']
}));
const puppeteer = require(process.env.PUPPETEER_MODULE || '/usr/local/lib/node_modules/puppeteer');
const root = new URL('../', import.meta.url);
const assets = process.env.BUTTER_TEST_ASSETS;
assert.ok(assets, 'Set BUTTER_TEST_ASSETS to the directory containing the pinned browser libraries');
const built = await esbuild.build({
  entryPoints: [new URL('js/components/butter.jsx', root).pathname],
  bundle: true, write: false, format: 'cjs', external: ['react']
});
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 320, height: 240 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // Use the two real pinned libraries below. A missing optional extra
  // preset pack must leave WebGL and the standard presets functional.
  await page.setRequestInterception(true);
  page.on('request', request => request.url().startsWith('https:') ? request.abort() : request.continue());
  await page.setContent('<div id="root"></div>');
  for (const file of ['react.js', 'react-dom.js', 'butterchurn.js', 'presets.js']) {
    await page.addScriptTag({ path: path.join(assets, file) });
  }
  for (const file of ['js/utils/audio.js', 'js/audio/output-router.js']) {
    await page.addScriptTag({ content: await readFile(new URL(file, root), 'utf8') });
  }
  await page.addScriptTag({ content: `{
    const module = { exports: {} };
    ((require, module, exports) => { ${built.outputFiles[0].text}\n })(() => React, module, module.exports);
    window.ButterVisualizer = module.exports.default;
  }` });
  const result = await page.evaluate(async () => {
    const checks = [];
    const check = (condition, message) => {
      if (!condition) throw new Error(message);
      checks.push(message);
    };
    const wait = (ms = 300) => new Promise(resolve => setTimeout(resolve, ms));
    const ctx = window.dj.audio.getAudioContext();
    await ctx.resume();
    const output = ctx.createAnalyser();
    output.fftSize = 2048;
    const rms = analyser => {
      const data = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(data);
      return Math.sqrt(data.reduce((sum, x) => sum + x * x, 0) / data.length);
    };
    const edges = [];
    const nativeConnect = AudioNode.prototype.connect;
    const nativeDisconnect = AudioNode.prototype.disconnect;
    AudioNode.prototype.connect = function(destination, ...ports) {
      edges.push({ from: this, to: destination, ports });
      if (destination === ctx.destination) nativeConnect.call(this, output, ...ports);
      return nativeConnect.call(this, destination, ...ports);
    };
    AudioNode.prototype.disconnect = function(destination, ...ports) {
      for (let i = edges.length - 1; i >= 0; i--) {
        if (edges[i].from === this && (!destination || edges[i].to === destination)) edges.splice(i, 1);
      }
      return nativeDisconnect.call(this, ...arguments);
    };
    let oscillators = 0;
    const nativeOscillator = ctx.createOscillator.bind(ctx);
    ctx.createOscillator = () => { oscillators++; return nativeOscillator(); };
    const router = window.dj.getOutputRouter();
    // Same analyser -> channel/crossfade gain -> master and analyser -> PFL
    // topology used by deck.jsx; distinct stereo tones expose channel collapse.
    const deck = (side, cycles) => {
      // Use whole cycles in Butterchurn's 1024-frame window so the stereo
      // downmix has the same RMS regardless of when an analyser read starts.
      const buffer = ctx.createBuffer(2, 1024, ctx.sampleRate);
      for (let channel = 0; channel < 2; channel++) {
        const data = buffer.getChannelData(channel);
        for (let i = 0; i < data.length; i++) data[i] = 0.2 * Math.sin(2 * Math.PI * (cycles + channel * 2) * i / data.length);
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 4096;
      analyser.smoothingTimeConstant = 0; // Measure this block, without first-read smoothing.
      const gain = ctx.createGain();
      source.connect(analyser);
      analyser.connect(gain).connect(router.master);
      analyser.connect(router.pfl[side]);
      source.start();
      return { source, analyser, gain };
    };
    const left = deck('left', 5);
    const right = deck('right', 12);
    const baselineEdges = [...edges];
    const library = window.butterchurn.default || window.butterchurn;
    const createVisualizer = library.createVisualizer.bind(library);
    const visualizers = [];
    let renders = 0;
    let presets = 0;
    library.createVisualizer = (...args) => {
      const visualizer = createVisualizer(...args);
      visualizers.push(visualizer);
      const render = visualizer.render.bind(visualizer);
      const loadPreset = visualizer.loadPreset.bind(visualizer);
      visualizer.render = (...args) => { renders++; return render(...args); };
      visualizer.loadPreset = (...args) => { presets++; return loadPreset(...args); };
      return visualizer;
    };
    const mount = enabled => ReactDOM.render(React.createElement(window.ButterVisualizer, {
      settings: { background: enabled }, onSettingChange() {},
      leftAudioNode: left.analyser, rightAudioNode: right.analyser
    }), document.getElementById('root'));
    const fade = (position, leftVolume = 100, rightVolume = 100) =>
      window.dj.audio.updateCrossfader(left.gain, right.gain, position, leftVolume, rightVolume);
    fade(0);
    mount(true);
    await wait();
    const visualizer = visualizers[0];
    check(!!visualizer, 'actual Butterchurn renderer initializes');
    fade(0, 0, 0);
    await wait(500);
    const muted = rms(visualizer.audio.analyser);
    check(muted < 1e-6, `channel mute silences visualizer input (RMS ${muted})`);
    check(oscillators === 0, 'visualizer creates no artificial oscillator');
    check(visualizer.audioNode === router.master, 'Butterchurn taps the shared master directly');
    fade(0);
    await wait();
    const full = rms(visualizer.audio.analyser);
    check(full > 0.08, 'audience deck signal reaches Butterchurn');
    fade(0, 50);
    await wait();
    const halfChannel = rms(visualizer.audio.analyser) / full;
    check(Math.abs(halfChannel - 0.5) < 0.06, `channel gain scales visuals (${halfChannel.toFixed(3)})`);
    fade(100, 100, 0);
    await wait();
    check(rms(visualizer.audio.analyser) < 1e-6, 'crossfaded-out deck is absent from visuals');
    check(rms(left.analyser) > 0.08, 'pre-fader deck waveform feed remains active');
    const bins = new Float32Array(left.analyser.frequencyBinCount);
    left.analyser.getFloatFrequencyData(bins);
    check(Math.max(...bins) > -40, 'pre-fader deck spectrum feed remains active');
    router.update({ enabled: true, left: true, mix: 0 });
    await wait();
    check(rms(output) > 0.03 && rms(visualizer.audio.analyser) < 1e-6,
      'headphone-only cue reaches split output but is excluded from visuals');
    router.update({});
    fade(100);
    await wait();
    check(rms(visualizer.audio.analyser) > 0.08, 'right deck reaches master visuals');
    fade(0);
    router.update({ masterVolume: 0.5 });
    await wait();
    const halfMaster = rms(visualizer.audio.analyser) / full;
    check(Math.abs(halfMaster - 0.5) < 0.06, `master gain scales visuals (${halfMaster.toFixed(3)})`);
    router.update({ masterVolume: 0 });
    await wait();
    check(rms(visualizer.audio.analyser) < 1e-6, 'master mute silences visuals');
    // Real MediaElementAudioSource through routeSample, with a synthetic WAV.
    const wav = new ArrayBuffer(44 + 48000 * 2);
    const view = new DataView(wav);
    const str = (at, text) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    str(0, 'RIFF'); view.setUint32(4, wav.byteLength - 8, true); str(8, 'WAVE');
    str(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
    view.setUint16(22, 1, true); view.setUint32(24, 48000, true);
    view.setUint32(28, 96000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    str(36, 'data'); view.setUint32(40, 96000, true);
    for (let i = 0; i < 48000; i++) view.setInt16(44 + i * 2, 6000 * Math.sin(2 * Math.PI * 880 * i / 48000), true);
    const sample = new Audio(URL.createObjectURL(new Blob([wav], { type: 'audio/wav' })));
    sample.loop = true;
    window.dj.routeSample(sample);
    window.dj.routeSample(sample);
    fade(0, 0, 0);
    router.update({});
    await sample.play();
    await wait();
    check(rms(visualizer.audio.analyser) > 0.1, 'sample-only playback reaches visuals through routeSample');
    check(edges.filter(edge => edge.from instanceof MediaElementAudioSourceNode).length === 1,
      'routing a sample twice creates one source connection');
    router.update({ masterVolume: 0 });
    await wait();
    check(rms(visualizer.audio.analyser) < 1e-6, 'samples respect master mute in visuals');
    sample.pause();
    router.update({});
    fade(0);
    await wait();
    const stereoLeft = rms(visualizer.audio.analyserL);
    const stereoRight = rms(visualizer.audio.analyserR);
    check(stereoLeft > 0.12 && stereoRight > 0.12, 'master tap preserves both stereo channels');
    const continuity = [];
    const timer = setInterval(() => continuity.push(rms(output)), 10);
    const baselineOutput = rms(output);
    const masterConnections = () => edges.filter(edge => edge.from === router.master && edge.to === visualizer.audio.audible).length;
    const renderCount = renders;
    const presetCount = presets;
    for (let i = 0; i < 3; i++) {
      mount(false);
      await wait();
      check(masterConnections() === 0, `disable ${i + 1} removes only the visualizer tap`);
      const pausedRenders = renders;
      await wait(80);
      check(renders === pausedRenders, `disable ${i + 1} stops rendering`);
      mount(true);
      await wait();
      check(masterConnections() === 1, `enable ${i + 1} has exactly one visualizer connection`);
    }
    clearInterval(timer);
    check(visualizers.length === 1 && presets === presetCount && renders > renderCount,
      're-enable reuses renderer and preset and resumes rendering');
    check(Math.min(...continuity) > baselineOutput * 0.9 && Math.max(...continuity) < baselineOutput * 1.1,
      `output stays continuous without gain duplication (${continuity.length} samples)`);
    document.querySelector('[title="Next Visualization Preset"]').click();
    await wait();
    check(presets === presetCount + 1, 'preset switching still works');
    ReactDOM.unmountComponentAtNode(document.getElementById('root'));
    await wait();
    check(masterConnections() === 0, 'unmount removes the analysis connection');
    check(baselineEdges.every(edge => edges.includes(edge)), 'all original audible and deck feed connections survive teardown');
    check(rms(output) > baselineOutput * 0.9 && ctx.state === 'running', 'audio continues after unmount');
    mount(true);
    await wait();
    check(visualizers.length === 2 && edges.filter(edge => edge.from === router.master && visualizers.some(v => edge.to === v.audio.audible)).length === 1,
      'remount has one active tap and no stale connection');
    ReactDOM.unmountComponentAtNode(document.getElementById('root'));
    await wait();
    left.source.stop(); right.source.stop();
    await ctx.close();
    return { checks, muted, full, halfChannel, halfMaster, stereoLeft, stereoRight,
      continuityMin: Math.min(...continuity), continuityMax: Math.max(...continuity) };
  });
  assert.deepEqual(errors, [], 'no browser JavaScript errors');
  console.log(JSON.stringify({ browser: await browser.version(), ...result }, null, 2));
} finally {
  await browser.close();
}
