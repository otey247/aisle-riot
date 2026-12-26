# Configuration reference

The game reads no environment variables, configuration files or secrets at runtime. (The server for rooms does: see below.) Everything a player can change is in the in-game Settings screen, saved in the browser.

## In-game settings

Saved as JSON in `localStorage` under `aisle-riot.settings`. Defaults come from `defaultSettings()` in `src/client/settings.ts`.

| Setting | Default | Meaning |
| --- | --- | --- |
| Quality | Auto | Graphics tier: low, medium, high or ultra. Auto picks a starting tier from a GPU probe, never starts on ultra, and steps down when frames run long. |
| Field of view | 64 | Camera field of view in degrees. |
| Mouse / pad sensitivity, invert Y | 1, 1, off | Camera control. |
| Camera shake | 1 | Scales hit and impact shake. |
| Master, effects, music, voice volume | 0.9, 0.9, 0.55, 0.9 | Bus levels in the broadcast mix. |
| Announcer | On | Host commentary. |
| Captions, caption size | On, 1 | Word-timed captions for the host and the store PA. |
| HUD scale, minimap | 1, on | Interface size and the corner map. |
| Attack warnings | On | A badge over any rival about to hit the player: guard or dodge. |
| Hold and sprint toggles | Off | Toggle instead of hold. |
| Reduce motion | Off | No shake, speed blur, screen flashes or animated numerals. |
| Colour assist | Off | Patterns and outlines identify shoppers and ownership, not hue alone. |
| Cart steering | Camera | Camera: the cart turns toward where you look. Keys: left and right steer directly. |
| Rumble, aim assist | 1, 1 | Controller feedback and assistance. |
| Tube picture | Off | A 1994 tube-television look. |
| Key and button bindings | See [How to play](gameplay.md#controls) | Every action can be rebound. |
| Rivals, Toy Run length | Regular, 10 minutes | Bot skill (Rookie, Regular or Ruthless) and match clock. |

## Saved progress

Saved as JSON in `localStorage` under `aisle-riot.profile`: experience points (which set the level and unlocks), matches played and won, best Toy Run score and best placing, stamps, the chosen outfit and cart decal, whether the Practice Aisle is done, and the coaching hints already seen. A profile saved by an incompatible version is replaced by defaults. Clearing the site's data in the browser resets both settings and progress.

## Rooms

Kept by the page when somebody plays online, so that a page that is reloaded, or closed by mistake, gets its place back:

| Key | Where | What |
| --- | --- | --- |
| `aisle-riot.kid` | `localStorage` | The contestant last picked in a line-up, offered again in the next |
| `aisle-riot.seat` | `sessionStorage` | The room this window is in, and a random token that is its place there |
| `aisle-riot.seats` | `localStorage` | The same, for the next window if this one goes; ignored after ten minutes |

Leaving a room forgets its token.

## The server for rooms

Read by `npm run rooms` (`src/server/node.ts`), all optional:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | 8080 | Where it listens |
| `ROOMS` | 40 | The most rooms at once, private ones and matches between strangers together |
| `FILES` | `dist` | The folder with the game in it |
| `SAVES` | `out/saved-rooms` | The folder where rooms are kept, so that they outlast the program. `off` keeps none. It holds the tokens that give people their places back: keep it private to the server |
| `PROXY` | off | `1` takes callers' addresses, for the [limits](multiplayer-plan.md#privacy-safety-and-cheating), from the last entry of `X-Forwarded-For`. Only for a server that can be reached through your own proxy and no other way |
| `SPEED` | 1 | For the checks only: matches play this many times as fast as life |

It prints one line of JSON about each match played. On Cloudflare the settings are in `wrangler.jsonc`.

## Build and test tooling

Otherwise only the scripts in `tools/` read environment variables, all optional and all for testing:

| Variable | Read by | Meaning |
| --- | --- | --- |
| `CAPTURE_SETTINGS` | `tools/capture.cjs` | JSON seeded into saved settings before the page loads, for example `{"version":5,"quality":"ultra"}` |
| `CAPTURE_GL` | `tools/capture.cjs` | `swiftshader` renders on the CPU rasterizer instead of the GPU |
| `FUN_PROFILE`, `FUN_SETTINGS` | `tools/fun-play.cjs` | JSON seeded into the saved profile or settings |
| `FUN_MINUTES`, `FUN_HAND`, `FUN_FF` | `tools/fun-play.cjs` | Toy Run length, seconds of hand play before the autopilot takes over, and fast-forward of quiet stretches |

None of them hold secrets.

## Environment differences

- `npm run build` writes the release page `dist/index.html`. It has no test hooks.
- `npm run dev` writes `out/dev.html`, which also exposes `window.__game` (the world, view, audio, an autopilot and match controls) for the scripted harnesses in `tools/`.
