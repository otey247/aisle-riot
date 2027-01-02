# Aisle Riot

**A third-person slapstick brawler set in a toy superstore, staged as an early-1990s kids' TV game show.**

Sixteen kid contestants are let loose in one oversized toy store, taped before a live studio audience. You grab boxes, steal carts, jab, tackle and ram the other kids, arm up from the toy aisle, and try to finish with the most loot or be the last shopper standing. A dry, slightly weary host and the store PA call the action. The show, its host, its sponsors and its products are original to this game.

**Built for:** adults who grew up on kids' game shows and want a quick, silly party brawler in the browser. One player against fifteen bots, on keyboard and mouse, controller or touch.

[Report an issue](https://github.com/otey247/aisle-riot/issues) · [How to play](docs/gameplay.md) · [Architecture](docs/architecture.md)

## Play the season prerelease

[Download the playable ZIP](https://github.com/otey247/aisle-riot/releases/download/v1.0.0-season-playtest.1/Aisle-Riot-Season-Playtest-f88b986.zip). It includes the eight-episode single-player season, the facilitator guide, the player feedback form, and the results tracker.

1. Extract the ZIP.
2. With Python 3 installed, open a terminal in the extracted folder. Run `python3 serve-playtest.py` on macOS or Linux, or `py serve-playtest.py` on Windows.
3. Keep the terminal open. In a desktop browser, go to [http://127.0.0.1:8787/](http://127.0.0.1:8787/), choose **The Season**, and start a season. Use the same browser profile and URL when resuming.

After playing, [share your season playtest feedback](https://github.com/otey247/aisle-riot/issues/new?template=season-playtest.yml).

The build commit and ZIP checksum are listed on the [prerelease page](https://github.com/otey247/aisle-riot/releases/tag/v1.0.0-season-playtest.1).

## See it in action

![A Toy Run in progress: the player, in a yellow jersey numbered 01, leaves the lip of a yellow and black launch ramp with a loaded cart, over the plush bins of Plush Parade. Rivals Mika, Nell and Odette stand where the cart is about to land, Wren runs through a puddle of green gunk, and a giant teddy bear watches from its shelf. The HUD shows the clock at 6:22 and the player in 5th place with 18 boxes.](docs/readme/assets/hero.webp)

![Six seconds of a Toy Run: the player unfolds a launch ramp beside the shelves of Sports and Foam, backs off with a cart, runs it up the ramp and barrel-rolls through the air. The landing is called as 11.0 metres with a trick, and pays two prize boxes.](docs/readme/assets/gameplay.gif)

[Watch 26 seconds of highlights from four matches at 1280 × 720 (MP4, no sound)](docs/readme/assets/gameplay.mp4)

![The staged ending: the player stands on the top step of a podium in the middle of the store, second and third either side, a giant teddy bear and other prizes behind them and confetti in the air. The caption reads "That is the buzzer! You take the Toy Run with 20 boxes."](docs/readme/assets/feature-ending.webp)

All of these are from the current build at the high quality tier, with the game's own autopilot playing the local contestant. The clips were filmed frame by frame with `tools/clips.cjs`, so they show how the game looks, not how fast it runs on a given machine.

## Key capabilities

- **Three modes:** Toy Run (most sealed boxes in your tote, tagged cart and display bin at the buzzer), Last Shopper Standing (one life while departments close around you), and Practice Aisle (a guided run through every move against one rival).
- **Physical brawling:** jabs, charged haymakers, flying tackles, guards and lock-on, cart rides and rams, and six toy weapons, from foam bats to gunk balloons and marbles, off the shelves or straight from the TRY ME stands around the store.
- **Fifteen rivals with a way of their own:** each always plays the same way and has one move nobody else does. Bram backs up for a long run at you, Wren comes from behind, Koji keeps score. You learn who to watch, and what to do about them.
- **A season to win:** eight episodes, each with a rule of its own, from Clearance Night to the finale, with the same fifteen rivals, points for places, a table, and a finale that anybody can still take. Whoever you robbed last time opens the next episode by looking for you. Stop in the middle of an episode, and it goes on from there.
- **A locker worth filling:** win a rival's hat off their head, bolt a bull bar, a sail and a rubber duck to your cart, and wear a jet pack made of bottles. Your contestant and your cart turn on a stand while you choose, and in a match with friends everybody sees it.
- **Launch ramps:** unfold a track kit into a ramp and drive a cart up it to clear the shelves, throw a trick, land on somebody and stamp a Frequent Flyer card for prize boxes. The landing spot is drawn on the floor before you build. Rivals build and jump them too.
- **Show segments:** every minute or so the host calls the whole store to one spot: a golden box to carry and defend, a bounty on the leader, a department with its lights out, a cord that dumps the gunk tank, or the Big Jump, where the longest flight off one very large ramp wins. Contestants also hold grudges and come back for whoever hit or robbed them.
- **A staged ending:** the hit of the night in slow motion from two cameras, a podium called third to first, confetti for the winner and the gunk tank for everybody else.
- **A store that moves:** the departments change places between episodes, with their signs, landmarks and stock. There are 576 ways to put them, and a match is as fair in one as in another.
- **A store worth raiding:** toys out of their boxes on every aisle, from bins of plush to giants hung from the roof and a railway overhead, all of them invented brands.
- **A produced show:** a recorded host who knows who has it in for you, where you are in the season and whose hat that is, a store PA, live captions for both, produced music in stems that rises with the match, recorded effects and a studio audience, and invented sponsors on the set.
- **Realistic contestants:** sixteen skinned, animated kid characters with two detail levels, plus a procedural cast that stands in whenever the model files are absent.
- **Runs anywhere WebGL 2 does:** one self-contained page with four quality tiers chosen automatically from the GPU, full rebinding, controller aim assist and rumble, and accessibility options such as caption size, reduced motion and colour assist.

**Playing online** is new and has not had its first evening with real people yet. Up to sixteen can share a private room, or press *Play now* and be in a show with whoever else is out there, 26 seconds later, with bots in the empty places. It needs a server: `npm run rooms` runs one on your own machine or network, and [Deployment](docs/deployment.md#rooms) has the way to a web address. Served without one, the game is for one player and fifteen bots, and does not mention it. What comes next is in the [multiplayer plan](docs/multiplayer-plan.md).

![The line-up before a match with friends: sixteen contestants stand in two rows at the store doors under a sign that reads Tonight's Contestants. Those who are ready have a hand up and a tick by their name. On the left, the room's code in very large letters, a square code to scan, the show and the clock to be played, and a yellow button that says Start the show.](docs/readme/assets/line-up.webp)

## Quick start

To build from source, use the commands below. Serve the build over HTTP so it can load its assets.

```bash
git clone https://github.com/otey247/aisle-riot.git
cd aisle-riot
npm ci
npm run build
npm run serve
```

**Expected result:** the build prints `dist/index.html` and an asset summary (232 files, about 92 MiB). Open http://localhost:8787/ in a desktop browser. The title screen shows the store behind a menu with the season, single matches, playing online and the Practice Aisle. Press Enter to start the highlighted mode.

For controls and rules, see [How to play](docs/gameplay.md).

## Prerequisites and compatibility

| Requirement | Supported version or configuration |
| --- | --- |
| Node.js | 24 (the version the build is developed and verified on; older versions are untested) |
| Package manager | npm (a `package-lock.json` is checked in; use `npm ci`) |
| Browser | Any desktop or mobile browser with WebGL 2. Verified in Chromium; Safari and Firefox are untested. |
| Graphics | Hardware acceleration recommended. Software rendering falls back to the low tier. |
| Required services | None. The page makes no network requests beyond its own asset files. |
| Optional, for tests | Playwright with Chromium, used by `npm run selftest` and the scripts in `tools/` |

`dist/index.html` also runs without `dist/assets/`: every texture, model, sound and voice line has a procedural or synthesized fallback.

## Architecture

![Architecture of Aisle Riot: input feeds commands to the match shell, which steps the deterministic simulation; the renderer, HUD and audio engine read the world and its events; an asset loader fetches optional files for the renderer and audio.](docs/readme/assets/architecture.svg)

The game is a single static page. A deterministic 60 Hz simulation in `src/sim` takes one command per shopper per tick and emits events. Rendering (three.js), the DOM interface and the audio engine only read from it, so presentation never changes the outcome of a match. Optional files under `assets/` upgrade the procedural visuals and synthesized sound when they are present.

For component responsibilities, the asset pipeline and design decisions, see [Architecture](docs/architecture.md).

## Development and testing

```bash
# Install dependencies
npm ci

# Type-check the TypeScript sources
npm run typecheck

# Shader-patch composer and asset pipeline self-tests (needs Playwright with Chromium)
npm run selftest

# Four bot-only Toy Run matches, headless, with balance figures
npm run soak

# Fifteen rivals: everybody's own move turns up, and nobody wins more than their share
npm run temper

# The accounts with each contestant, and how much a rival who remembers changes a match
npm run rivals

# What there is to wear, how it is won and lost, and what an old save becomes
npm run looks

# What the host says in each episode of a season, about each rival, and on the steps at the end
npm run host

# All 17 hats on all 16 heads, in a real page: nobody bald, nothing coming through
npm run hats

# Whole seasons with a strong, a middling and a weak player, put away and taken out again
npm run season

# Every episode's own rules, from end to end, and two different ones at the same time
npm run twists

# All 576 floor plans can be played, and matches on them come out like the usual ones
npm run floors

# The same with a room boarded up, and with pallets on the floor
npm run sets

# Matches played from outside: bad commands, lost connections, sixteen players
npm run players

# The same matches through the network format, over good and bad lines, compared field by field
npm run mirror

# A player's own contestant, ahead of the server, held against where the match put them
npm run ahead

# The same scripted fighter near the server and far from it, against themselves: neither should come out better
npm run duels

# Rooms: the rules, sixteen scripted players at 50 to 200 ms, and the same over real sockets on both kinds of server
npm run room
npm run room-node
npm run room-cloudflare
# Matches between strangers: nobody is told where somebody is whom they could not see
npm run veil

# A match put away every few seconds, and taken out again, is the same match
npm run keep

# An evening with friends: real pages with a keyboard, a controller and a phone, and three matches in a row
npm run party

# Every line the hosts can be asked for has a recording
npm run voices

# Development build with test hooks (writes out/dev.html)
npm run dev

# Production build (writes dist/index.html and dist/assets/)
npm run build
```

**Tests:** `npm run selftest` checks the match loop, what a page does when its connection to a room goes, the shader-patch composer and, in Chromium, the asset build, manifest and loader. `npm run soak` plays whole matches with bots to catch simulation faults and balance drift, `npm run temper` that sixteen personalities stay fair and can be told apart, and `npm run players` does the same with sixteen outside players. `npm run mirror` plays matches through the network format and compares every field a player is sent with the match itself. `npm run ahead` checks that a player's own moves, shown before the server has answered, come out where the server puts them, and `npm run duels` that a slow connection does not lose fights. `npm run room` fills a room with scripted players and checks that every screen ends with the same result, `npm run veil` that strangers are not told where somebody is whom they could not see, and `npm run party` and `npm run public` take real pages through an evening with friends and one with strangers (they need Chromium, and GitHub does not run them). GitHub runs these on every pull request. The development build exposes `window.__game` for the scripted harnesses in `tools/`, including `tools/capture.cjs` for deterministic screenshots and pixel comparisons between builds. There is no unit test runner or linter configured.

**Development conventions:** Read [Contributing](CONTRIBUTING.md) before submitting a change.

## Configuration and security

The game reads no environment variables and needs no secrets. Players change everything in the in-game Settings screen (graphics quality, audio levels, captions, controls, accessibility), and the game saves settings and progress in the browser's `localStorage`. Some scripts in `tools/` read optional environment variables for testing.

**Authentication and authorization:** none. There are no accounts. Whoever has the code of a private room can come into it; a code is one of about four million picked at random, and an address that gets a dozen wrong has to wait, but treat a room as unlisted rather than locked. Anybody can come into a match between strangers.

**Sensitive data and secrets:** played alone, the game sends nothing over the network but a question to the address it came from: whether there are rooms there. In a room it sends the player's button presses, which contestant they picked, a random token that is theirs only in that room, and at the end of a match how smoothly it ran; there are no names, chat or email addresses. Whoever runs the server sees the players' internet addresses, as with any website. Saved settings and progress stay in the player's browser.

See [Configuration](docs/configuration.md) for the full reference and [Security policy](SECURITY.md) for reporting vulnerabilities.

## Documentation and support

- [How to play: modes, controls and weapons](docs/gameplay.md)
- [Architecture and asset pipeline](docs/architecture.md)
- [Multiplayer plan](docs/multiplayer-plan.md)
- [Rivals, season, store and costumes plan](docs/season-plan.md)
- [Configuration reference](docs/configuration.md)
- [Deployment](docs/deployment.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Issue tracker](https://github.com/otey247/aisle-riot/issues)

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, the checks to run and how changes are reviewed.

## License

The game code is released under the [MIT License](LICENSE). Third-party works bundled with the game keep their own licenses: three.js under MIT, the Anton, Barlow Condensed and Inter Tight fonts under the SIL Open Font License 1.1, and the asset files listed with their licenses in `assets/credits.json` (CC0, MIT, Apache-2.0 and CC-BY only). The in-game Credits panel shows the same list.
