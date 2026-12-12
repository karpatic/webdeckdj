# Lights preview and music library

WebDeckDJ serves these assets itself. The controller does not need to be open.

- `music/` mirrors the native modules and editor stylesheet from the sibling Lights checkout. They cover all 31 effects, their starting routes, audio analysis, control mapping, side cues, A/B blends and portable mix files. Version 2 adds blend settings and Step. Other files remain version 1. Neither version includes strip hardware. [index.mjs](music/index.mjs) is the library entry point.
- `engine.mjs` loads the Lights C++ renderer in `renderer.wasm`. The [ArduinoJson license](ArduinoJson-LICENSE.txt) accompanies the embedded parser.
- `response.mjs` keeps existing single-band imports available. The DJ audio graph and BLE transport stay in [js/lights](../../js/lights/).

Edit the library in Lights. Run `npm run generate:effects` there if the effect metadata changed, followed by `npm run build` and `npm test`. In WebDeckDJ run `node scripts/sync-lights-music.mjs` to refresh the snapshot. The same command with `--check` compares each file byte for byte. Set `LIGHTS_DIR` if your repos are not siblings. Run the Lights tests described in the [DJ readme](../../readme.md) after refreshing.

The sync script leaves the renderer alone. For firmware changes rebuild it in Lights and copy the engine, WebAssembly file and license together. The source fingerprint at import was `769e695019e6f014b1934699cc8cd97a12a3aacebdd08c8d5906fb4b66e4648a`.
