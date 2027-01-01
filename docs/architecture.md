# Architecture

## System context

Aisle Riot is a single-player browser game. The build produces one static HTML page with scripts, styles and fonts inlined, plus an optional `assets/` folder of textures, models, audio and voice. The game as it ships has no server-side code, no account system and no network traffic beyond fetching the page's own asset files from the same origin.

## Runtime overview

![Architecture of Aisle Riot: input feeds commands to the match shell, which steps the deterministic simulation; the renderer, HUD and audio engine read the world and its events; an asset loader fetches optional files for the renderer and audio.](readme/assets/architecture.svg)

The editable source of this diagram is [readme/diagrams/architecture.mmd](readme/diagrams/architecture.mmd).

| Path | Responsibility |
| --- | --- |
| `src/sim` | Deterministic 60 Hz simulation: world state, shoppers, carts, interactions, hazards, bots, navigation, the store map and the mode rules |
| `src/client/main.ts` | Match shell: boot, frame loop, starting and finishing matches, pause, the title and results flow |
| `src/client/session.ts` | The match being played, and the only thing that makes a `World` or steps it |
| `src/net`, `src/client/net`, `src/server` | A match told over a network: the messages and the browser's copy of the match, the session that plays one, and one match as a server runs it. Not in the shipped game yet |
| `src/client/api.ts` | Contracts between the shell, renderer, interface and audio |
| `src/client/input.ts` | Keyboard, mouse, gamepad and touch, mapped to one command per tick |
| `src/client/gfx` | three.js rendering: store and studio set, lighting, skinned kids (`gfx/kids`), the procedural fallback cast (`charkit.ts`), carts, items, effects, camera, ambient occlusion and the post chain, with four quality tiers (`quality.ts`) |
| `src/client/ui` | DOM interface: HUD, menus, coach cards, gear wheel, minimap, captions, results |
| `src/client/audio.ts`, `music.ts`, `mixer.ts`, `audiobank.ts` | Recorded effects and studio audience, produced music in stems, and the broadcast mix; every sound has a synthesized fallback |
| `src/client/commentary.ts`, `src/client/vo` | The host's lines from match events, and the voice director that plays recorded host and PA clips with word-timed captions |
| `src/client/assets.ts` | Asset loader: manifest, load groups, typed getters that resolve to `null` when a file is missing |
| `src/client/settings.ts` | Settings, key bindings, progression and unlocks, saved in `localStorage` |
| `src/client/replay.ts` | Keeps the last seconds of the match on tape, scores each blow, and plays the best one back on a stand-in for the world |
| `src/client/finale.ts` | Directs the staged ending: replay, podium, gunk, the player's own shot; set in `gfx/podium.ts`, graphics in `ui/finale.ts` |
| `src/client/credits.ts` | Bundled credits and the reader for `assets/credits.json` |
| `tools` | Build script, static server, bot soak, self-tests, headless capture, parity and play harnesses, and the character pack tools |

### Primary runtime path

1. Input is sampled each frame and turned into one command for the local shopper. Bots produce commands for the other fifteen.
2. The match shell hands the command and the time that has passed to the session, which steps the simulation at a fixed 60 Hz. The simulation emits events (hits, scores, knockouts, closures).
3. The renderer interpolates between simulation states and draws the frame. The interface updates the HUD. The audio engine and voice director react to events.

The renderer, interface and audio never write to the simulation. That keeps matches reproducible from a seed and a command stream on the same browser engine (engines round trigonometry differently, and over a few minutes that adds up to a different match), which the soak test and the parity captures depend on. Networked play is built on the same rule: a server runs the match and each browser shows a copy of it. The game cannot be played online yet; see the [multiplayer plan](multiplayer-plan.md).

### Sessions

A `Session` (`src/client/session.ts`) is a match being played: its `World`, which contestant is played from here, and how far the clock is between two steps. The shell calls `advance` once a frame with the time that has passed and the player's command, and gets told about each step before and after it happens. Everything else reads `session.w`.

There are two kinds. `LocalSession` is the match this page plays by itself, and the only one the shipped game has so far. `RemoteSession` (`src/client/net/remote.ts`) shows a match that is played somewhere else, with a `World` that copies the server's.

`alone` says whether anybody else is in the match. The pause menu, the hold on a blow, the slow motion after a knockout and the fast-forward to the buzzer stop or bend time, so they only touch the match when it is `alone`. Otherwise the match goes by the clock, and the contestant stands still while their player is in the menu.

`npm run selftest` checks the loop without a browser. `node tools/shared-match.cjs <url>` checks the rules for `alone` on the dev build. `node tools/frames.cjs <url> <other url>` plays the same scripted show on two dev builds and compares every frame.

### Players

The simulation treats all sixteen contestants alike. `MatchOpts.humans` lists the ones played by people, in any number and any place; bots fill the rest. The offline game plays contestant 01, Ace.

- **Commands** come in through `giveCommand` (`src/sim/commands.ts`), which turns whatever was sent into something a controller could have sent: numbers finite and in range, at most four menu actions, no naming an object without aiming at it. Bots think inside the match and do not use it.
- **Announcements** about people carry two wordings (`src/sim/announce.ts`): the line by name, and the same line said to each contestant it is about ("You take the Toy Run"). The match shell picks the one its player should hear.
- **Leaving** is in `src/sim/leaving.ts`. A player whose connection drops lets go of their cart and can be hit for 20 seconds. Back in time, they carry on with what they still have. In Toy Run they then leave the standings, their cart becomes neutral, their boxes drop and their builds come down; in Last Shopper Standing they are knocked out. Only a room calls it (below).

- **Who somebody is** is in `src/sim/temper.ts`: how each contestant shops and fights, what they reach for, and their move. `initBot` reads it, and `src/sim/moves.ts` holds the fifteen moves, each asked before anything a bot would do otherwise. None of it changes what a contestant can do. `npm run temper` plays 64 matches and counts wins, places and moves.
- **What was not settled last time** comes in with `MatchOpts.grudges`. The accounts themselves are the page's (`src/client/rivals.ts`): a `Ledger` listens to the events of one match, and `remember` puts it on the accounts afterwards.
- **A season** is plain logic in `src/client/season.ts`: the episodes, the points, the table, and `episodeOpts`, which gives the same match for the same season however often it is asked. An episode in progress is put away with `src/sim/keep.ts`, as a room does it, packed by `src/client/pack.ts` (about 175 KB) and written to the browser's storage every half minute and whenever the page is hidden. The season itself is saved apart from it, with the one before kept beside it. `npm run season` plays seasons through without a browser.
- **Who has what on** is in `src/client/looks.ts`: what each hat is called, how it is won, and `DRESS`, what is on each head just now, which the actors read every frame. The hats are parts of the contestants' own models. `src/client/gfx/kids/wear.ts` takes one off the model it came with and fits it to another head: it measures the skull and the hair from the inside in 1,344 directions, moves the hat to where it sits, presses the hair under it flat, and grows hair where the head's own hat had none. The result is skinned to one bone and drawn with programs that are there already. `npm run looks` checks the rules, and `npm run hats` puts all 17 on all 16 heads in a real page and looks from every side for bald spots and for hair coming through. The pictures in the locker are taken from the models by `tools/look-sheet.cjs`; the contestant beside them is `src/client/gfx/turntable.ts`, who stands in the store behind the menu on a layer of their own.
- **Carts and backs:** `src/client/gfx/cart.ts` is the cart, for the floor and for the turntable. `src/client/gfx/gear.ts` is what is bolted onto one and what hangs on a bag, built in code. All the parts on a cart are one mesh, made when its owner or their parts change and kept for the next cart like it, so a dressed cart is one draw more than a plain one. What somebody has on goes to a room as `Look` in `src/net/talk.ts`: a hat, a back piece and a bit for each part, checked for being one there is and never for being earned, since it changes nothing but how they look.
- **What the host makes of a season:** the shell tells `Commentary` what tonight is right after `reset` (`season`): the episode, whose hat is still to be won, the table, and what is on whose head. He opens with the episode and whoever has it in for the player. The rest waits on a short agenda for a moment when nobody has spoken for five seconds, because a match leaves hardly any longer than that; only the player flooring their rival goes ahead of other lines. Who has won the season, a hat or the paper crown is said on the steps (`signOff`), and the picture is held until he has finished. `npm run host` plays every episode and reads his lines as text.
- **What is different about an episode** is in `MatchOpts.rules` (`src/sim/rules.ts`): the running order of the segments, restocks, red tags, ramps that stand there from the start, a kit or a toy weapon for everybody, how bright the house is. A match without rules is the usual one. The tuning tables in `defs.ts` are shared by every match on a server, so rules never change those. `npm run twists` plays every episode on two seeds and two different ones side by side.
- **Where the departments are** is one number, `MatchOpts.floor` (`src/sim/floor.ts`), and floor 0 is the usual store. Rooms keep their numbers, so `dept` everywhere in a match is the number of a *room*; `StoreMap.plan` says which department is in it, and only names, colors and stock go by that. `buildMap` puts the usual store together and then carries each department to its room, mirrored or turned so that aisles stay on aisles. The picture does the same with everything that is drawn by hand: `placed` in `src/client/gfx/batch.ts` draws a thing where it was designed and puts it where it is tonight. When a match has another floor than the one on screen, `View.furnish` builds the store again and holds the picture until it is ready. `npm run floors` checks all 576: nothing stands in anything else, every shelf can be reached, and from every open room there is a way to the Demo Court. The same number says what else is in the store: 576 and up has a room boarded up (`StoreMap.shut`, a room that has closed before the match starts), and 1152 and up has pallets. `npm run sets` holds those to the same rules.

`npm run players` checks all three, then plays whole matches with sixteen outside players, bad commands and dropped connections.

### A match over a network

A server runs the match and tells each browser what has happened, two steps to a message, 30 messages a second. The browser keeps a `World` that nobody steps and makes it say what the messages say, so the renderer, interface, audio and hosts read it like any other. How the format works and what it costs is in the [multiplayer plan](multiplayer-plan.md#messages).

| File | Responsibility |
| --- | --- |
| `src/net/table.ts` | Every field a player is told, how exactly, who may know it, and what both ends guess it will be next |
| `src/net/sheet.ts` | One step, written and read by the same function; boxes, events and lists; reading a match and showing one |
| `src/net/bits.ts`, `turn.ts` | Putting values into as few bits as they are worth; angles that come out the same on every machine |
| `src/net/cast.ts`, `mirror.ts` | The two ends: a match goes into one and comes out of the other |
| `src/net/input.ts` | A player's commands on their way to the match, numbered, and handed to it one a step |
| `src/net/wire.ts` | What carries messages, and a stand-in with delay, jitter and loss |
| `src/server/game.ts` | One match with its players: commands in, a step, messages out |
| `src/client/net/remote.ts` | The session: shows steps evenly however unevenly they come in, as close behind the match as the line allows |
| `src/client/net/ahead.ts` | Prediction: this player's own contestant, ahead of what the server has said |
| `src/client/net/felt.ts` | Which of a match's events tell the outcome of a blow that has been shown to land already |
| `src/client/net/pretend.ts` | A server inside the page, in the development build only: `__game.startMatch(req, await __game.netMatch(req, { delay, jitter, loss }))` |

**A new field that the screen reads has to be sent.** `npm run typecheck` fails and names the place that reads it until the field is in `src/net/table.ts` (or, for a list or record that seldom changes, in `PARTS` in `sheet.ts`). Put it with what only the player concerned is told (`OWN`) if rivals should not know it.

**A player's own contestant does not wait for the server.** `Ahead` keeps copies of whatever they could run into and takes their step the moment a command is given, with the same `stepShopper`, `stepCart` and `stepRide` the match uses. Each time the server says how things stood after one of those commands, it starts again from there and replays the ones since. The result is written over that contestant (and their wheels) in the session's `World`, so everything that reads the `World` sees it; where they are drawn between steps comes from `session.led`.

- **Predicted:** moving, driving, jumps, dodging, guarding, what is being pointed at, and the start of a swing, with its sound. A sound or effect that has been played already is taken out of the server's step when it arrives.
- **Not predicted:** anything that happens to somebody else, anything that changes hands or breaks, and being hit. In the copies, those functions do nothing. A blow that lands in the copies is shown to land, and no more than that (below).
- **What a step depends on has to be sent**, or the replay starts from the wrong place. If a new field on a contestant, cart or ride-on changes how its owner moves, add it to `OWN`, `CART` or `RIDE` in `src/net/table.ts`. `WHY=1 node out/ahead-check.cjs match toyrun 1 100 trouble 30` names the fields that came out different.

`npm run ahead` plays parts of matches at 100 and 200 ms, plainly, looking for trouble, over every ramp, and on and off the cart. It measures how far out each command was, what was put right in view, whether anybody was drawn leaping, what was seen twice or too late, and the cost.

`npm run mirror` plays whole matches through all of this and compares every field with the match after every step. `node tools/net-match.cjs <url> toyrun` (or `lss`, or `practice`) plays the real game through it in a browser, and reports anything the screen reads that its player was not sent.

**Fights between people who are not in the same place** follow two rules, in `src/sim/distance.ts`: a blow is checked against where its target was on the attacker's screen, and a guard or dodge counts if it was up before the blow got to the defender's. `World.far` holds, for each player on a connection, the step that was on their screen and the commands that have come in and not been used. `Game` fills it. With nobody in it, as in every match on one machine, the simulation takes the same steps as it did before there were such rules.

- A blow on somebody far away is a `contact` first. It goes into `World.owed` until their answer has come in, 200 ms at the most; `settle` then lands it, blocks it or lets it miss. Only `strike` and the tackle do this. Thrown things and carts look at the commands in line (`inLine`) and do not wait.
- The page shows a `contact` in full: flash, sound, rumble, and the target doubled over. When the match says what came of it, `src/client/net/felt.ts` marks those events `felt`, and whatever shows them leaves out what has been shown already. **A new effect for a hit has to do the same**, or it will be seen twice.
- A session that is not `alone` cannot be stopped, so hit-stop and slow motion are done by `src/client/gfx/held.ts`: it draws the two people in the blow where they were, and then hurries them after the match. It writes where they are drawn into `Interp`, with their own pace and lag for the animation.

`npm run duels` measures whether this is fair, and `node tools/blow-check.cjs <url>` checks frame by frame, in a browser, how a blow is shown. Both limits are constants at the top of `distance.ts`.

### Rooms

A room is some people, the line-up they make and the match they are playing. `src/server/room.ts` decides everything that happens in one, and knows nothing about sockets, timers or where it is running, so the same code runs on both kinds of server and, in the checks, on a clock that only moves when it is told to.

| File | Responsibility |
| --- | --- |
| `src/net/talk.ts` | What a player and a room say to each other in words, room codes, and how a match came out |
| `src/net/version.ts` | The build number both ends have to share |
| `src/server/room.ts` | Seats, host, start, the clock of a match, coming back, looking on, and what one connection may send |
| `src/server/keeper.ts` | One room on real sockets and a real timer, and when it is written down |
| `src/sim/keep.ts` | A match put away in the middle, and taken out again exactly as it was |
| `src/server/shelf.ts` | Rooms in a folder, for the server for Node |
| `src/server/lobby.ts` | Which room somebody is sent to who only wants to play, and which part of the world they are in |
| `src/server/limits.ts` | How many rooms one address may open, how many wrong codes it may try, and how often it may ask for a match |
| `src/server/tally.ts` | How a match went, in one line, with nothing about who played it |
| `src/server/node.ts` | A server for Node: opens rooms, finds them by code, and serves the game's files |
| `src/server/cloudflare.ts` | The same on Cloudflare: one Durable Object to a room, which leaves the memory when nobody is in it, and one to each region's lobby |
| `src/client/net/online.ts` | The page's end of one connection: joins, says what its player wants, and hands over a `RemoteSession` for each match |
| `src/client/net/party.ts` | A visit to a room, which outlasts a connection: tries again for as long as the place is kept, and knows a match it was already in |
| `src/client/lineup.ts`, `src/client/gfx/doors.ts` | The line-up behind the words: who stands where, what they are doing, and the cameras |
| `src/client/ui/room.ts` | Opening a room and entering a code, the line-up's words, looking on, and what is said about the connection |
| `src/client/ui/qr.ts` | The square code, made in the page, so that no other website is told the way into a private room |

Three rules hold a room together:

- **A place belongs to a token, not to a connection.** The token is made by the page and told to nobody but the room. Whoever comes back with it within 20 seconds is the same person, in the same seat, and the same contestant if a match is on.
- **Matches are numbered.** The last few commands for one match may come in after the next has started; they carry its number, and are ignored.
- **The room believes nothing it is told.** Anything that is not one of the things a player can say ends the connection, and so does sending far more than a player would.

**A match between strangers** is played in the same `Room`, made with a show and no host (`anybody`). It starts by itself, and `MatchOpts.cover` tells the simulation that bots stand in: `quit` turns a contestant into a bot where they stand, and `takeOver` gives one to somebody who has just come. Rooms tell their `Lobby` how many places they have whenever that changes and every so often, and one that has not been heard from is forgotten. `POST /play` asks the lobby for a code. It may have gone stale by the time the page gets there, so a page that is turned away asks again, and says which rooms it has tried.

What each player of such a match is told goes through a `Veil` (`src/net/veil.ts`), which stands between the sheet of the whole match and the message for one player. `Sight` (`src/net/sight.ts`) says who could be on whose screen. Somebody who could not be is parked at a place far outside the store (`NOWHERE` in `src/net/table.ts`), with only their department and their score to go by; the renderer, the hosts, the replay and the tags leave out whoever is there. **A new event has to be let through by name** (`NEWS` in `src/net/veil.ts`) if everybody is to hear of it; any other is told only to those who could see whoever is in it. `npm run veil` plays whole matches and fails if anybody is told of somebody they could not see, or not told of somebody they could.

**A room outlasts its server.** It is written down half a second after anything in it changes, and every five seconds of a match: to a file on Node, to the Durable Object's own storage on Cloudflare. A server that starts again opens a room when somebody comes looking for it. To the room, everybody has then lost their connection, as they have. The match stands still until whoever was playing it is back, or for six seconds, and then goes on from where it was last written down. Only the same build can go on with a match; another one keeps the room and the people. A page that gets no answer at all goes on trying for two and a half minutes, because it may be the server that is down. After two failures it asks with an ordinary request whether anybody is there before it opens a WebSocket again: Chrome holds back a page whose WebSockets keep failing, by up to five seconds each, and the show does not wait that long.

What is kept of a match is everything in the `World` but what can be worked out again from its options (the map, the ways through it). It is copied by structured clone (Cloudflare) or `v8.serialize` (Node), which keep things that are shared shared, so nothing has to be listed field by field: a new field is kept without anybody remembering to.

If something nobody thought of goes wrong in a room, that room closes and tells the people in it. The others on the same server carry on.

The title asks the address it came from whether there are rooms (`GET /rooms`), and offers to play online only if there are. A page can be opened at a room directly (`https://the.address/#K7FQX`). `src/client/main.ts` has two states for it besides playing: `lineup`, the wait for the next match, and `watch`, looking on at one. Both draw a scene through the same renderer as everything else; the line-up, like the ending, is played by copies on a floor of its own (`src/client/stage.ts`).

`npm run rooms` builds the game and serves it with rooms on this machine.

`npm run room` checks the rules, then plays whole matches with sixteen scripted players at 50, 100 and 200 ms, some of whom lose their connection, on a server that falls over halfway, and compares every screen with the server at the end. `npm run room-node` and `npm run room-cloudflare` do the same over real sockets, and kill the real server. `npm run keep` checks that a match that has been put away goes on as if it had not been. `node tools/room-match.cjs` puts two real pages in one room and compares what they show, and `npm run party` takes several through a whole evening: every way in, three matches, a rematch, a lost line, a server that is gone for half a minute, looking on and going home. `npm run public` does it for strangers: from *Play now* to the start of a second show.

## Data and integration paths

### Asset pipeline

The game builds everything it shows and plays in code. Files under `assets/` upgrade parts of it when they are present. `npm run build` copies them next to the page as `dist/assets/` with a `manifest.json`. They must already be in a shipping format:

| Kind | Formats |
| --- | --- |
| Images and textures | `.webp`, `.png`, `.jpg` |
| Sound | `.mp3`, `.wav`; sprite banks add a `.json` map |
| Models | `.gltf` with base64-embedded buffers and external `.webp`, `.png` or `.jpg` textures |
| Data | `.json`, `.txt` |

Each file can be at most 32 MiB. Anything else fails the build: no `.glb`, `.bin`, `.ktx2`, `.hdr`, `.exr`, `.ogg`, `.m4a` or `.avif`, and nothing that needs a WebAssembly decoder (Draco, meshopt, KTX2). Dotfiles and `*.md` notes are skipped.

Load groups decide when files load, for example `{ "boot": ["ui/**"], "title": ["audio/music/*.mp3"] }`. They are written as per-area fragments in `assets/_meta/groups.<area>.json` and merged at build time. Boot files load behind the splash screen, which shows their progress and gives up after 8 s without progress or 30 s in all. Title files load once the title screen is up. Everything else loads on first use, or in the background afterwards unless the browser asks to save data.

Code reads the files through `assets` in `src/client/assets.ts` (`texture`, `gltf`, `audio`, `sprite`, `json` and others). Every getter resolves to `null` when a file is missing or broken, so each system keeps its procedural version as the fallback.

### Credits and licences

Asset files made by other people are credited in `assets/_meta/credits.<area>.json`, merged at build time into `assets/credits.json`, one entry per work:

```json
[{ "file": "textures/wood/", "title": "Wood 049", "author": "ambientCG", "source_url": "https://ambientcg.com/view?id=Wood049", "license": "CC0-1.0" }]
```

`file` is the path under `assets/`, or a folder ending in `/`. `title`, `author` and `license` are required; use SPDX licence ids. Only CC0, MIT, Apache-2.0 and CC-BY material ships. The build fails on NC, ND, SA, GPL and unknown licences, and warns about licence names it does not recognise and entries whose file is missing. The in-game Credits panel (title screen, and the Credits tab in Settings) lists the bundled software, the fonts and every credited file.

### Character packs

The sixteen skinned contestants live in `assets/characters/`: one glTF and textures per kid under `kids/<name>/`, a shared clip library under `anims/`, and shared skin, eye, hair and cloth textures under `shared/`. `node tools/chars-sync.mjs` mirrors packs from the art pipeline, applies the costume trims and seat panel, and runs `tools/chars-safety.mjs`, which must pass for every pack before it ships. A kid without a pack falls back to the procedural cast in `gfx/charkit.ts`.

The packs are 24 MB, so on a first visit the game is running before they have arrived. A procedural body keeps each contestant's place until theirs is loaded and compiled, and it is not shown while it does (`offstage` in `gfx/actors.ts`): the title shows the empty store, the line-up fills as people arrive, and a single-player match holds its clock at the opening shot. The wait lasts as long as more of them keeps arriving: it ends when nothing has for 20 seconds, or after 75 seconds in a match, and there is none for a pack that failed to load. After that, and in an online match, which cannot stop for one player's download, the procedural bodies play until the models are ready. `npm run cast` checks this in a browser with the models slow, missing and never answering.

### Recorded voice

The host and the store PA are synthetic voices designed for the game. Their clips sit end to end in the MP3 banks of `assets/voice/`; `vo-index.json` holds each clip's byte range, its word times for the captions, the lines built from clips and the table that matches the simulation's announcements to a line. A line can leave a space for a contestant's name, a box count, a number of contestants, a place or a distance, and the bank fills it with that clip. A line or value without a recording is shown as a caption only. An announcement normally follows the store chime; a line with a `cue` ("Look up!") skips it, because it is said while the thing happens.

`tools/voice-record.py` records new host lines, and contestants' names for the store PA, from a sheet in `tools/voice-sheets/` (one per set of lines, each with a bank of its own): it renders several takes with an open voice model on an ordinary CPU, cloning that voice's own earlier clips, drops every take that does not read back word for word or does not match the voice, and writes the bank, the index and the credits. `npm run voices` then lists what is voiced and what is not, and fails if anything is missing.

## Identity and trust boundaries

There are no accounts or privileged operations. The page loads code only from itself and data only from its own origin. Saved settings and progress are plain JSON in `localStorage` under `aisle-riot.settings` and `aisle-riot.profile`; a corrupt or older entry is replaced by defaults.

## Operational concerns

- **Performance:** quality `auto` picks a starting tier from a GPU probe (software renderers start on low; auto never starts on ultra) and steps down when frames run long. The post chain (ambient occlusion, bloom, grading, anti-aliasing) scales with the tier.
- **Failure behaviour:** a missing or broken asset resolves to `null` and the procedural or synthesized version is used. A page opened from `file://` cannot fetch the asset folder and runs fully procedural.
- **Memory:** a finished match frees its own meshes and name tags; the soak and leak checks cover repeated matches.

## Decisions

- **Deterministic simulation separate from presentation**, so matches are reproducible and the game can later be networked.
- **One self-contained page with an optional asset folder**, so the game runs from any static host and degrades to procedural content rather than failing.
- **No WebAssembly decoders or exotic formats**, to keep the page dependency-free and loadable everywhere WebGL 2 runs.
