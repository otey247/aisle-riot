# Aisle Riot

A third-person slapstick brawler dressed as an early-1990s kids' TV game show, made for the adults who grew up watching them. Sixteen kid contestants are let loose in one oversized toy store, taped before a live studio audience: grab boxes, steal carts, jab, tackle and ram each other, arm up from the toy aisle, and try not to end up under the gunk tank. A dry, slightly weary host calls the action, the sponsors are all invented, and every prize is period-accurate and useless. The show, its host, its sponsors and its products are original to this game.

- **Toy Run** — most sealed boxes in your tote, tagged cart and display bin at the buzzer. Knocked-out shoppers return.
- **Last Shopper Standing** — one life; departments close in pairs until a final shrinking red carpet.
- **Practice Aisle** — a guided run through every verb against one rival.

Every minute or so the host calls a show segment that pulls the store to one place:

- **Golden Box** — be the one holding it at the bell. It takes both hands, slows you down, and any fall drops it. You can still swing it at people.
- **Bounty** — prize boxes on the front-runner's head; every knockdown takes one.
- **Lights Out** — one department goes dark. Bank the glow boxes you are still carrying when the power comes back.
- **Pull the Cord** — last hand on it wins, and the gunk tank lands on whoever is in front.

Prizes count toward your Toy Run total and cannot be stolen; in Last Shopper Standing they pay composure instead. Shoppers also hold grudges: hit or rob somebody enough and they come looking for you, and flooring somebody you owe one gives composure back.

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
| `tools` | Build script, bot soak, headless screenshot and play harnesses, controller tests (`pad-test.cjs`, `segments-pad.cjs`), segment staging (`segments.cjs`) |

The simulation takes one command per shopper per tick and emits events; rendering, audio and UI only read from it. That separation is the intended base for networked play, which is not implemented.
