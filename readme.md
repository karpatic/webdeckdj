# WebDeckDJ

Both `index.html` and `dj.html` open the two-deck mixer. To run locally from this directory, use `python3 -m http.server 8879 --bind 127.0.0.1` and open [WebDeckDJ](http://127.0.0.1:8879/).

The decks start empty. Select a track in the crate, choose **Load A** or **Load B**, then press **Play** on that deck. Loading a replacement while a deck is playing asks for confirmation. Crate search filters the current folder. **Manage** opens remote audio and library removal controls.

The three tutorial tracks and two Lights practice recordings have precomputed waveform thumbnails, durations and BPM estimates in the crate. Loading a track runs the deck's own local analysis. **Help**, **MIDI** and **Settings** follow the crate. Background visuals and the extra waveform and spectrum displays start off for new users. Existing saved settings still apply.

## Lights and Bluetooth

Press **Load A**, then **Play A**. The lights below the mixer follow bass in the audience mix. Choose **Mids**, **Highs** or **All** to change bands. The [bundled Lights renderer](vendor/lights/README.md) listens to the master after the faders and master gain, including samples. Headphone cues stay private. No tab sharing or microphone is needed.

Open **Audio FX** and choose a **Strip effect**. All 31 effects have their own starting routes. **Music controls → Effect mix** combines frequency bands and controls. Choosing a single control instead keeps it selected across compatible effect changes. For a meter, use **Percentage Tri-Color** with **Fill** and raise **Max fill** and **Depth** to 100%.

### Try a mix

In the crate, open **Lights practice** and load **Window Seat** on A and **Paper Lanterns** on B. These two original 24-second recordings share a 120 BPM grid. Opening the folder does not download or play them. Window Seat is also **Test beat** in the standalone Lights controller.

Open **Audio FX → Try a mix → Shoreline**, turn on **Link DJ fader** and slide the audio crossfader to A. Start both tracks at their original speed. Try bringing B in at four seconds, crossing the middle at ten and reaching B at sixteen. Hear how the plucked melody carries the drum break. The [practice guide](examples/lights-practice/README.md) also has a one-deck exercise.

| Mix | What to watch |
| --- | --- |
| Three bands | Bass, mids and highs each drive one third of the strip. With 15 LEDs that gives five per band. |
| Tidal sparks | Bass moves Pacifica, high hits reveal a Meteor, mids extend its trail and an attached Breath modifier fades back on high notes. |
| Aurora fade | Bass fades from Plasma to Aurora. High hits briefly reveal Plasma underneath. |
| Relay | Strong bass hits alternate the amber ends while the middle stays blue. Only two colors change. |
| Shoreline | Fade between Three bands and Tidal sparks while both listen to the master. |
| Kick flip | Each bass attack brings in warm colors over blue waves, then fades out. |
| Side step | Strong bass attacks exchange the two end colors. The middle stays violet. |

[Relay](examples/lights-practice/relay.lights.json) uses two opposing Bass Step routes on Static Tri-Color. Choose it under **Try a mix** in either app, or use the file to test **Open mix**.

Each row connects a band to one effect or layer control. **Level** follows loudness, **Hit** picks out attacks, **Flow** follows slower swells and **Step** switches between two values on strong attacks. Step rests at zero after a period of quiet. It responds to the music independently of BPM analysis. A positive amount follows the input. A negative amount dips on loud notes. Use **+ Route** for another input, including a second input on the same control. The colored value shows the combined preview result. The main meter shows the strongest routed input.

**Depth** blends the original pattern with the routed version. At 0% you see the original. At 100% the routes have their full effect. When you close the editor use **Audio mix** for the same adjustment. **Sensitivity** lifts or lowers the response without flattening loud passages. A zero limit or a black swatch stays at zero. Color Shift needs a lit starting frame. Sunrise runs in real minutes.

### Blend two patterns

Choose the first pattern and select **Blend with** to add a second. Pick a strip effect, an earlier mix from this session, a starting point, or **Open file as B**. The new pair starts on A. The two sides share A's Depth and Sensitivity. Each retains its own pattern and routes.

- **Cue A** and **Cue B** audition a single light pattern privately. The small preview has its own animation clock and hears the master. It leaves the main preview, strip, mixer and audio cue untouched.
- **Light blend** sets the position. **Link DJ fader** follows the mixer, including touch, keyboard and MIDI. It works with Audio FX closed. Unlink to move just the lights. The link and cues stay local to the panel.
- **Load A** and **Load B** replace the hidden pattern. Fade to A to load B, then fade to B to load A. **Keep A** and **Keep B** retain one pattern as an editable scene.
- **All**, **A**, **B** and **Shared** filter the routes. Choose **A** or **B** to edit its color swatches. A1 is layer 1 in A, and B3 is layer 3 in B. The numbers on the filter buttons count routes. The layer stack itself is editable in Lights.
- **Shared → + Route** starts a new route targeting the blend if it has no route yet. Choose **Bass → Step**, turn up Amount and move toward B. The slider now sets maximum B. Watch the marker for the result. With Audio FX closed, the current balance appears beside the mix name. At full B the music can still expose A. Temporarily set Depth to zero to safely load A.
- A blend is one scene, with a six-node limit including helpers for modifiers or sparse effects. A mix supports up to 18 routes. The editor declines a pair that would exceed either limit. Pairing a single running effect can restart its motion. The playing side of an existing blend keeps its layers and seeds when the hidden side changes.

### Take a mix to the strip

1. In Lights configure your wiring, color order and current limits. To use a custom layered preset, open **Music response → Save file**. Disconnect the other controller, then use **Audio FX → Open mix** here.
2. In a Web Bluetooth browser on localhost or HTTPS, choose **Connect Bluetooth** and select **Music Strip**. It immediately follows the master, even if the offline preview was paused. **Live** confirms the connection. **Offline** and **Preview only** leave changes on screen.
3. **Keep current effect** follows brightness on the running effect. A strip with a layered scene reports only a summary. The preview uses sample colors and the strip keeps its layers until you explicitly replace the scene. Import a complete scene file to drive its individual layers. This requires scene schema 2 and registry 1.
4. Changes are live. Switching controls restores abandoned controls in the same frame. In single-control mode the percentage shows the confirmed device value while connected. **Try a mix** recalls up to six recent mixes during this panel session. Numbers distinguish different drafts with the same name. **Save file** keeps a portable copy. Importing it into Lights creates a separate local preset.
5. **Disconnect** before leaving. It restores the configured controls and keeps the active effect or scene. A blend keeps its current fader position without the audio modulation. Changing tabs leaves the music connection running while the browser allows audio and timers to run. Closing the page abruptly or losing Bluetooth can leave a strip at its last level.

### LED count

Enter the physical strip length in **LED count** and press Enter or tap outside the field. The input appears next to the connected strip's status. Before connecting, open **Audio FX** to set the length for the next strip. The offline preview starts at 15 LEDs. Leaving the field on **Auto** uses the saved length for that Bluetooth device, or the length the ESP32 reports if there is no saved value.

WebDeckDJ sends a resize once and updates the preview after the strip confirms it. This keeps the effect and any layers, though the animation can restart. The length must be a whole number from 1 to 1000 within the device's limits. **FX count** is a separate control for elements of an effect.

WebDeckDJ remembers a confirmed length in this browser for the selected Bluetooth device and reapplies it on reconnect. In **Audio FX**, **Forget count** clears that preference for future connections and leaves the running strip unchanged. The standalone Lights app stores its own LED count with each preset under **Settings**.

### Bluetooth behavior

WebDeckDJ controls one protocol 2 board directly. The ESP32 holds the current configuration in RAM. The standalone Lights app manages saved presets in its own browser storage. WebDeckDJ's audio mapping lasts for the current panel session. WebDeckDJ leaves pin, color order and current limits unchanged.

Audio sampling targets 40 Hz. The writer keeps one command in flight and sends the newest values when the Bluetooth write and firmware acknowledgment complete. Flat effects use changed absolute parameters. Layered updates are capped at 10 Hz. The first scene includes the board's own hardware settings. A board advertising `edits: 1` can then take just the changed layers. Other boards keep receiving full scenes. Brightness-only changes do not spend that scene budget. The board runs the animations locally.

If a write is still pending, each frequency band remembers its strongest unsent attack for up to 150 ms. Level, Flow and Step keep their newest values. Loading the hidden side preserves pending attacks on the playing side. A new foreground pattern clears old hits.

A missing notification can be recovered by reading the rendered settings only if the affected fields are visible. A summary cannot confirm layer contents. When the board reports a scene with matching length, brightness, wire order and power limit, WebDeckDJ can send that scene once more with a new command ID. It must receive confirmation for that ID or go offline. A busy response on an ordinary write triggers up to three retries with fresh values. Other errors stop delivery.

After a dropout, reconnecting to the same device in this panel can recover the previous dry settings if a complete single-effect snapshot matches the interrupted frame. Unrelated zero-brightness presets must be enabled in Lights.

New firmware advertises live edits. On older protocol 2 boards, moving effects use instant transitions to avoid restarting fades. Dual Color Sweep is paced separately because its older kernel moves on every edit. Restore a previous transition in Lights if needed. Both versions enforce the strip's current budget. For Solid Color, music automatically uses the range below the modeled limiter.

Run `node --test tests/*.test.mjs` and the six `tests/lights-*.browser.mjs` scripts with the Playwright configuration below. The Bluetooth tests use simulated devices. See the [snapshot guide](vendor/lights/README.md) for library maintenance.

ln -s /path/to/GitHub/bundless/dist/bundless.acorn.dev.js /path/to/GitHub/www/music/js/bundless.acorn.dev.js


https://carlos-a-diez.com/music/

http://localhost:3000/



Frequency Analysis: The core visualization is based on FFT (Fast Fourier Transform) data from the Web Audio API's

ln -s /path/to/GitHub/bundless/dist/bundless.acorn.min.js /path/to/GitHub/www/music/bundless.acorn.min.js
ln -s /path/to/GitHub/bundless/dist/bundless.acorn.dev.js /path/to/GitHub/www/music/bundless.acorn.dev.js


import from '' -> does not work..

## Install and navigate

Author: Codex app agent — 2026-09-14

Open https://karpatic.github.io/webdeckdj/ and use your browser's Install app or
Add to Home Screen action. Launch the installed icon for a standalone window
without the browser address/navigation bar. Ordinary tabs keep their browser
chrome. Installation options depend on browser support; the manifest uses
[standalone display](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/display).
An internet connection is still needed; no offline service worker is installed.

Successful track selection for either deck returns to the top. Directory returns
to the crate browser. GUI, mobile load actions, and Numark MIDI use the same
handlers; reduced-motion preferences disable animated scrolling. Phone safe-area
insets protect controls without increasing ordinary compact-layout spacing.

Run unit tests with `node --test tests/*.test.mjs`. Set `ESBUILD_MODULE` if esbuild is installed outside the usual module paths. Run the browser navigation checks with
`PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node tests/install-navigation.browser.mjs`
with a local server on port 8879, or set `TEST_URL` to the deployed page. These
checks use an isolated browser, synthetic MIDI and muted playback of bundled examples.
