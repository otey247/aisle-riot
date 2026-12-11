# Aisle Riot

A third-person slapstick brawler dressed as an early-1990s kids' TV game show, made for the adults who grew up watching them. Sixteen kid contestants are let loose in one oversized toy store, taped before a live studio audience: grab boxes, steal carts, jab, tackle and ram each other, arm up from the toy aisle, and try not to end up under the gunk tank. A dry, slightly weary host calls the action, the sponsors are all invented, and every prize is period-accurate and useless. The show, its host, its sponsors and its products are original to this game.

- **Toy Run** — most sealed boxes in your tote, tagged cart and display bin at the buzzer. Knocked-out shoppers return.
- **Last Shopper Standing** — one life; departments close in pairs until a final shrinking red carpet.
- **Practice Aisle** — a guided run through every verb against one rival.

This build is offline: one player and fifteen bots. Keyboard and mouse, controller, or touch.

The camera sits over the shoulder. Number keys 1–5 pick hotbar slots (hands, the gadget in hand, kits within reach); the gear wheel still works. The compass at the top carries markers for your cart and bin.

## Controls

| Action | Controller | Keyboard and mouse |
| --- | --- | --- |
| Move / camera | Left stick / right stick | WASD / mouse |
| Sprint | Click left stick (latches) | Shift |
| Jab: tap for jab, jab, haymaker; hold to charge through a guard | RT | Left mouse |
| Flying tackle | RT while sprinting | Left mouse while sprinting |
| Guard; lock on to a rival; aim a ranged gadget | LT | Right mouse (no lock-on) |
| Dodge; brake in a cart | A | Space |
| Kick-off boost in a cart | RT | Left mouse |
| Grab, sweep, load, tag | X | E |
| Let go of the handle / exit a ride | B | F |
| Reload | Y | R |
| Gear wheel (hold) / rotate a build piece | LB / RB | Q / R |
| Bare hands / dismantle / cycle hotbar / taunt | D-pad up / down / left / right | H / X / 1–5 / T |
| Map with standings / pause | View / Menu | M (Tab for totals) / Esc |

Weapons come out of boxes on the shelves: Foam Bat (hold for a home-run swing), Mega Noodle, Foam Blaster, Dodgeballs, Gunk Balloons (leave a slippery puddle) and a Bag of Marbles (trips runners, spins carts). The bat and noodle wear out. Finish a taunt without getting hit and the audience gives you composure back. Controller aim assist, rumble strength and a 1994 tube picture are in Settings. Everything can be rebound.

Controllers use the browser Gamepad API. Some embedded viewers block it; if the settings screen says controllers are blocked, open `dist/index.html` in its own tab.

## Build

```bash
npm install
```

```bash
npm run build
```

The output is `dist/index.html`, one self-contained page (scripts, styles and fonts inlined). Files under `assets/` are copied next to it as `dist/assets/`, with a manifest; without them the page is the whole game. Open it in any browser with WebGL 2. To use the asset files, serve the folder over http (`npm run serve`, then http://localhost:8787/): a page opened from `file://` cannot read the files beside it and runs without them.

`npm run dev` writes `out/dev.html` (and `out/assets/`), which also exposes `window.__game` for scripted testing. `npm run typecheck` runs the TypeScript compiler. `npm run soak` plays four bot-only Toy Run matches headlessly and prints balance figures. `npm run selftest` checks the shader-patch composer and, in Chromium, the asset pipeline and loader. `node tools/capture.cjs <url> <dir> parity` renders fixed frames with seeded randomness and a virtual clock; `node tools/capture.cjs compare <dirA> <dirB>` diffs two such runs, so rendering changes can be shown to be pixel-identical.

## Assets

The game builds everything it shows and plays in code; files under `assets/` upgrade parts of it when they are there. The build ships them as they are, so they must already be in a shipping format:

| Kind | Formats |
| --- | --- |
| Images and textures | `.webp`, `.png`, `.jpg` |
| Sound | `.mp3`, `.wav`; sprite banks add a `.json` map |
| Models | `.gltf` with base64-embedded buffers and external `.webp`, `.png` or `.jpg` textures |
| Data | `.json`, `.txt` |

Each file can be at most 32 MiB. Anything else fails the build: no `.glb`, `.bin`, `.ktx2`, `.hdr`, `.exr`, `.ogg`, `.m4a` or `.avif`, and nothing that needs a WebAssembly decoder (Draco, meshopt, KTX2). Dotfiles and `*.md` notes are skipped.

`assets/groups.json` decides when files load, for example `{ "boot": ["ui/**"], "title": ["audio/music/*.mp3"] }`. Boot files load behind the splash screen, which shows their progress and gives up after 8 s without progress or 30 s in all. Title files load once the title screen is up. Everything else loads on first use, or in the background afterwards unless the browser asks to save data.

Code reads the files through `assets` in `src/client/assets.ts` (`texture`, `gltf`, `audio`, `sprite`, `json` and others). Every getter resolves to `null` when a file is missing or broken, so each system keeps its procedural version as the fallback.

## Credits and licenses

The Credits panel lists the bundled software and type and every third-party asset file. It opens from the title screen, and from the Credits tab in Settings, which the pause menu also reaches.

Bundled in the page:

| Work | Copyright | License |
| --- | --- | --- |
| [three.js](https://threejs.org/) r187 | 2010–2026 three.js authors | MIT |
| [Anton](https://github.com/googlefonts/AntonFont) | 2020 The Anton Project Authors | SIL Open Font License 1.1 |
| [Barlow Condensed](https://github.com/jpt/barlow) | 2017 The Barlow Project Authors | SIL Open Font License 1.1 |
| [Inter Tight](https://github.com/rsms/inter-tight) | 2022 The Inter Project Authors | SIL Open Font License 1.1 |

The fonts come unmodified from Fontsource. The three.js license header is kept at the end of the bundled script.

Asset files made by other people are listed in `assets/credits.json`, one entry per work:

```json
[{ "file": "textures/wood/", "title": "Wood 049", "author": "ambientCG", "source_url": "https://ambientcg.com/view?id=Wood049", "license": "CC0-1.0" }]
```

`file` is the path under `assets/`, or a folder ending in `/`. `title`, `author` and `license` are required; use SPDX license ids. Only CC0, MIT, Apache-2.0 and CC-BY material ships. The build fails on NC, ND, SA, GPL and unknown licenses, and warns about license names it does not recognise and entries whose file is missing. Credit CC-BY works in the form their authors ask for.

## Layout

| Path | Contents |
| --- | --- |
| `src/sim` | Deterministic 60 Hz simulation: world, shoppers, carts, interactions, bots, navigation, map |
| `src/client/gfx` | Three.js rendering: store, characters (`charkit.ts`), carts, items, effects, camera, ambient occlusion and post-processing |
| `src/client/ui` | HUD, menus, gear wheel, minimap, results |
| `src/client/audio.ts` | Synthesized sound and music |
| `src/client/input.ts` | Keyboard, mouse, gamepad and touch |
| `src/client/assets.ts` | Asset loader: manifest, load groups, typed getters that fall back to `null` |
| `src/client/credits.ts` | Bundled credits and the reader for `assets/credits.json` |
| `assets` | Optional shipped files, with `groups.json` and `credits.json` |
| `tools` | Build script, static server, bot soak, self-tests, headless screenshot, parity and play harnesses |

The simulation takes one command per shopper per tick and emits events; rendering, audio and UI only read from it. That separation is the intended base for networked play, which is not implemented.
