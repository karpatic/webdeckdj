// Real app, deterministic substitutes for the three optional visualizer scripts.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.TEST_URL || 'http://127.0.0.1:8879/';
const libraries = {
  butterchurn: `window.butterchurn = { createVisualizer() {
    ++window.renderers;
    return {
      render() {}, setRendererSize() {}, loadPreset() {},
      connectAudio() { ++window.taps; }, disconnectAudio() { --window.taps; }
    };
  } };`,
  butterchurnPresets: 'window.butterchurnPresets = { getPresets: () => ({ Standard: {} }) };',
  butterchurnPresetsExtra: 'window.butterchurnPresetsExtra = { getPresets: () => ({ Extra: {} }) };'
};
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
  headless: true, args: ['--no-sandbox', '--mute-audio']
});
try {
  for (const entry of ['index.html', 'dj.html']) {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
    const errors = [], requests = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { window.renderers = window.taps = 0; });
    let resume;
    const delayed = new Promise(resolve => { resume = resolve; });
    await page.route('https://cdn.jsdelivr.net/npm/butterchurn*/lib/*', async route => {
      const name = route.request().url().split('/').pop().split('.')[0];
      requests.push(name);
      if (name === 'butterchurn') {
        const attempt = requests.filter(n => n === name).length;
        if (attempt === 1) return route.abort();
        if (attempt === 2) await delayed;
      }
      await route.fulfill({ contentType: 'application/javascript', body: libraries[name] });
    });
    const settings = page.locator('#dj-settings-button');
    const enable = page.locator('#dj-setting-background');
    const next = page.locator('[title="Next Visualization Preset"]');
    await page.goto(new URL(entry, base).href);
    await settings.tap();
    assert.deepEqual(requests, [], 'the DJ and Settings open without requesting visualizer code');
    await enable.check();
    await page.locator('#dj-settings-panel [role=status]').filter({hasText:'unavailable'}).waitFor();
    await page.waitForFunction(() => window.butterchurnPresets && window.butterchurnPresetsExtra);
    assert.ok(await next.isDisabled());
    assert.ok(await page.locator('#mixer-crossfader').isEnabled());
    await enable.uncheck();
    await enable.check();
    await page.waitForFunction(() => document.querySelector('script[src*="butterchurn@"]'));
    await enable.uncheck();
    resume();
    await page.waitForFunction(() => window.butterchurn && !document.querySelector('script[src*="butterchurn@"]'));
    assert.equal(await page.evaluate(() => window.renderers), 0, 'no renderer after disabling during load');
    await enable.check();
    await page.waitForFunction(() => window.taps === 1);
    await next.tap();
    assert.equal(await page.locator('#dj-settings-panel small').textContent(), 'Extra');
    await enable.uncheck();
    await page.waitForFunction(() => !window.taps);
    await enable.check();
    await page.waitForFunction(() => window.taps === 1);
    assert.equal(await page.evaluate(() => window.renderers), 1);
    assert.deepEqual(requests.sort(), [...Object.keys(libraries), 'butterchurn'].sort(), 'only failed script retried');
    await page.reload();
    await page.waitForFunction(() => window.taps === 1);
    assert.equal(requests.length, 7, 'saved enabled setting loads all three scripts on return');
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS', entry, 'no visualizer startup downloads, retry, late completion, extra preset and saved preference');
  }
} finally { await browser.close(); }
