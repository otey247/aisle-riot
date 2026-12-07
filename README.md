# Aisle Riot

A third-person action game set in a televised shopping spree in one oversized toy store. Sixteen shoppers; steal, fight, build.

- **Toy Run** — most sealed boxes in your tote, tagged cart and display bin at the buzzer. Knocked-out shoppers return.
- **Last Shopper Standing** — one life; departments close in pairs until a final shrinking red carpet.
- **Practice Aisle** — a guided run through every verb against one rival.

This build is offline: one player and fifteen bots. Keyboard and mouse, controller, or touch.

The camera sits over the shoulder. Number keys 1–5 pick hotbar slots (hands, the gadget in hand, kits within reach); the gear wheel still works. The compass at the top carries markers for your cart and bin.

## Build

```bash
npm install
```

```bash
npm run build
```

The output is a single self-contained file, `dist/index.html` (scripts, styles and fonts inlined). Open it in any browser with WebGL 2.

`npm run dev` writes `out/dev.html`, which also exposes `window.__game` for scripted testing. `npm run typecheck` runs the TypeScript compiler. `npm run soak` plays four bot-only Toy Run matches headlessly and prints balance figures.

## Layout

| Path | Contents |
| --- | --- |
| `src/sim` | Deterministic 60 Hz simulation: world, shoppers, carts, interactions, bots, navigation, map |
| `src/client/gfx` | Three.js rendering: store, characters (`charkit.ts`), carts, items, effects, camera, ambient occlusion and post-processing |
| `src/client/ui` | HUD, menus, gear wheel, minimap, results |
| `src/client/audio.ts` | Synthesized sound and music |
| `src/client/input.ts` | Keyboard, mouse, gamepad and touch |
| `tools` | Build script, bot soak, headless screenshot and play harnesses |

The simulation takes one command per shopper per tick and emits events; rendering, audio and UI only read from it. That separation is the intended base for networked play, which is not implemented.
