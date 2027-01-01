# Drive Lab — local simulator

This is the source of the deployed Drive Lab simulator (version 6). It is a static web application. The four road environments, vehicle physics, camera recording, dataset export, and browser linear-regression baseline run locally in your browser.

## Run locally

1. Extract this ZIP file and open a terminal in the `drive-lab` directory.
2. Start a local HTTP server (Python 3 is sufficient):

   ```bash
   python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
   ```

3. Open http://localhost:8000 in Chrome, Chromium, or Firefox.

Do not open `dist/index.html` directly with `file://`: the JavaScript modules require HTTP. Stop the server with Ctrl+C. No Python package installation, GPU, Node.js, or cloud account is needed for the simulator itself. The optional web fonts may load from Google; built-in font fallbacks work offline.

## Controls

- W / Up: accelerate forward. Hold it with A / Left or D / Right to accelerate through a turn. The touch controls also offer Accelerate + left and Accelerate + right.
- S / Down: brake, then reverse
- A / D or Left / Right: steer
- B: brake
- Space: pause or resume
- R: start or stop recording
- Fullscreen: expand the driving panel. Use Exit fullscreen or Esc to return to the workspace.

Choose Urban loop, Forked road, Highway, or Crossroads. The green S marker on the minimap identifies the original spawn position. Reset returns the car to that same position. Hitting a tree or another car also returns you to the start and pauses the simulator. Press a driving key again to try another run.

## Collect data and test a policy

Select a road and instruction, choose a capture rate, and record your driving. Stop recording and export the ZIP containing PNG frames, image/action labels, episode metadata, and exact 60 Hz controls. Combined turns record throttle and steering together in the same action. Export before closing or refreshing the tab, as recordings are held in browser memory.

On Forked road, click Reset to return to **S** before recording. Take either branch around the loop, then turn onto the shared exit road on the far side. Follow that road to the checkered finish line at **F**. Crossing it automatically ends the active episode and sets `end_reason` to `finish_line` in the exported `episode.json`.

If a tree or traffic collision ends a recording, the ZIP includes `end_reason: "collision"` in `episode.json` and the impact in `controls.jsonl`.

In Train & test, train the included browser baseline on at least 50 recorded frames, optionally save the model JSON, and run the policy. The baseline predicts steering, throttle, brake, and reverse from a 12x6 grayscale image grid and normalized speed. It does not use the language instruction. The HTTP endpoint option supports custom externally hosted models; the existing endpoint validation requires HTTPS and the server must allow CORS from your local simulator origin.

## Source files

- `dist/index.html`: UI
- `dist/style.css`: appearance and layout
- `dist/app.js`: input handling, recording, data export, training and policy evaluation
- `dist/engine.js`: physics, collisions, camera rendering, model features, ridge regression
- `dist/maps.js`: road environments and traffic
- `dist/jszip.min.js` and `dist/JSZIP-LICENSE.md`: bundled ZIP library and license
- `dist/favicon.svg`: icon
- `tests/`: original simulator regression tests
- `.openai/hosting.json`: original hosting configuration (not needed locally)

## Optional developer tests

Use Node.js 22 or newer. The physics tests have no package dependencies:

```bash
node --test tests/physics.test.mjs
```

The remaining tests require `@napi-rs/canvas` and `jszip`. To run the full suite on Linux or macOS, from the project directory:

```bash
npm install --no-save --no-package-lock @napi-rs/canvas jszip
CODEX_PRIMARY_RUNTIME_NODE_MODULES="$PWD/node_modules" node --test tests/*.test.mjs
```

The tests use the browser simulator directly; the local HTTP server is not necessary for them.
