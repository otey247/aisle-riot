# Multiplayer plan

Status: agreed, December 2026. Steps 1 to 9 are built, but for step 0: friends can open a room, get into it by a code, a link or a square to scan, and play matches together; whoever has nobody to play with presses *Play now* and is in a match with strangers and bots; and a match outlasts the server it is on. That has been checked with scripted players and with several copies of the real game on one machine. People have not played it against each other yet, on real phones and real connections, and only they can say whether the fights feel fair. The game shows *Play online* where it is served together with rooms, which needs [a server](deployment.md#rooms).

## The plan in short

Up to sixteen people play in one store over the internet. Bots take every empty place, so a match never waits for a full house.

- **One server runs the match.** It runs the same simulation the game already has (`src/sim`) and has the final say on every hit, box and buzzer. Each player's browser sends only what its player pressed.
- **Your own contestant responds at once.** The browser works out your own movement ahead of the server and corrects it quietly when the server disagrees.
- **Friends first, strangers later.** The first release is private rooms joined with a code or a link. Public matches follow once private rooms have been played by real people on real connections.
- **Rooms run on Cloudflare**, one small server object per match. Nothing runs while nobody is playing, so a quiet month costs only the $5 plan. The room code does not depend on Cloudflare, so an ordinary server is a working fallback.
- **The offline game stays.** Toy Run, Last Shopper Standing and Practice Aisle against bots keep working with no connection.

The work is eleven steps, one pull request each. Friends can play together after step 7.

## Decisions

| Decision | Chosen | Why | The alternative |
| --- | --- | --- | --- |
| Who can play first | Private rooms, then public matches | Rooms prove the networking with a small group. Public play adds matchmaking, idle players and cheating. | Public from the start, which delays the first playable version |
| Where matches run | Cloudflare Durable Objects | About $8 a month for 1,000 full matches; no servers to run; a room opens near whoever creates it | A Node server on a rented machine: roughly $33 a month per region whether or not anyone plays |
| What players are called | Everyone picks one of the sixteen contestants | The hosts already have recordings of the names, so the show can call players by name. No typed names means nothing to moderate. | Typed names, which the hosts could never say and somebody has to police |
| Talking to each other | Taunts only, no chat | Same reason. Friends already have their own voice chat. | Quick phrases from a fixed list, which can be added later |

Contestant 01, the yellow jersey, used to be called "You" and is now Ace, the name the title screen already used. A room with an empty place at contestant 01 has a bot called Ace in it.

## What was measured

These numbers come from this repository's code, on a 2.1 GHz server processor, with bots or scripts standing in for players.

| Question | Result |
| --- | --- |
| What does a match cost a server? | 0.35 ms per step with 16 bots and 0.14 ms with 16 players, because bots do the thinking. At 60 steps a second that is about 2% and 1% of one processor core. |
| Is any step slow enough to be noticed? | Rarely. A step has 16.7 ms. The slowest of 14,400 took 8.6 ms with the machine to itself, and 31 ms with three matches competing for it. A late step is caught up on the next one. |
| Do matches in one process disturb each other? | No. A match stepped alternately with two others ended exactly as it did alone. |
| How much memory? | About 1 MB per match. |
| How long does a match take to set up? | About 0.5 s for the first in a process, which builds a table that is then kept; 6 to 13 ms after that. |
| How much data does a player receive? | 1.1 to 1.6 KB a second over whole matches in both modes, and 3.0 KB in the busiest second of any of them. That is every step, not every other one. The same state as plain JSON would be 3 MB a second. |
| How much does a player send? | 0.1 to 0.2 KB a second. |
| How big is the state a player joins with? | 1 KB at the start of a match, up to about 6 KB late in one. |
| What does sending it cost the server? | A step with sixteen players took 0.6 to 0.75 ms, messages to all of them included, with four matches sharing the machine. |
| How old is what a player is looking at when a punch of theirs is used? | About 170 ms with a 20 ms round trip and 300 ms with 150 ms. The picture is 50 to 130 ms behind the match, and the rest is the way back and the commands kept in line at the server so that they can be used evenly. |
| How far behind the match is the picture? | About 50 ms on a perfect line, 75 to 110 ms where messages take 30 to 45 ms, and about 200 ms where they take 100 to 140 ms and one in 200 is lost. |
| Can a browser predict its own player? | Yes, while nobody is hitting them or up against them. With a 100 ms round trip, 97% of commands on a cart or a ride-on ended within 1 cm of the server and 99% on foot. At 200 ms it was 94% and 97%. (`npm run ahead`: eighteen stretches of play, 50 seconds each.) |
| When does prediction miss? | When somebody else has a hand in it. While being hit, about 80% of commands land within 1 cm at 100 ms, and up against another contestant or their cart, about a third. |
| Is that seen? | Hardly. Of 38,261 frames with nobody hitting the player, none put the picture right by more than 10 cm at once, and 1.7% by more than 3 cm. |
| Does distance decide a fight? | Not between scripted fighters. The same one, 20 ms and 150 ms away, won 53% and 47% of 184 fights, which is within luck, and did 50.5% and 49.5% of the harm. Without the rules in "Fighting across a delay", the near one won 18 of 20. (`npm run duels`) |
| What does prediction cost? | 0.1 ms for each command and 0.4 ms for each step heard of, in Chromium on the test machine. With the processor slowed to a quarter, and another browser busy beside it, 1.0 and 2.8 ms. A step has 16.7 ms. |
| Does the simulation run in Cloudflare's runtime? | Yes, unchanged, as a 200 KB bundle. With 16 connections it held 60.0 steps a second, and four rooms at once did too. The longest gap between updates was 63 ms, against an ideal 50. |

Three limits on those results:

- **Data size** does not count what a WebSocket and the network add around each message, which at 30 messages a second is more than the messages themselves. The plan budgets 12 KB a second.
- **The Cloudflare test ran on one machine**, not on Cloudflare's network. Their documentation says a deployed room's clock only moves between events, which a local test does not reproduce. Step 0 settles this before anything depends on it.
- **Nothing has been tried over a real connection**, with real delay and lost data.

## How it works

```mermaid
flowchart TB
  subgraph Browser["Each player's browser"]
    direction LR
    I[Controller, keyboard or touch] --> C[Commands]
    C --> P[Predict my contestant]
    P --> M[Mirror of the match]
    M --> V[Picture, HUD, sound, hosts]
  end
  subgraph Room["The room, on the server"]
    direction LR
    Q[Check commands] --> W[Step the match]
    B[Bots] --> W
    W --> D[What changed, and events]
  end
  Browser -- "commands, 30 messages a second" --> Room
  Room -- "updates, 30 a second" --> Browser
```

**The server.** A room owns one `World` and steps it 60 times a second. Players are ids in `MatchOpts.humans`; the constructor already accepts any number of them. Bots think only on the server.

**The mirror.** The browser keeps a `World` of its own and overwrites its fields with what the server sends (`src/net/mirror.ts`). The renderer, HUD, audio and hosts go on reading a `World` as they do now, so most of the 26,900 lines of client code do not change. This is safe because the client never writes to the live match except through the player's command. The replay system already draws from a stand-in `World` in the same way.

**Your own contestant.** The browser takes your own step straight away, with the simulation's own code and for you alone (`src/client/net/ahead.ts`). When an update arrives it returns to the server's state and replays the commands the server had not used yet. Differences are blended away over about 100 ms, and no faster than a run however large they are. When somebody knocks you down or throws you off your cart, you are drawn where the server has you, along with everybody else, until you have your feet again; otherwise the blow would be seen to land on nobody.

**Everybody else** is drawn about 50 ms in the past, so there are always two updates to move between. With a 60 ms round trip, a rival is seen roughly 100 ms late: 0.7 m behind at a sprint, 1 m behind for a dashing cart. "Fighting across a delay" deals with that.

**What is predicted and what waits.** Movement, driving, jumps, dodges, guards and the start of a swing are immediate, with their sounds. Damage, knockdowns, boxes changing hands, tags, pieces and scores wait for the server. Picking a box up already takes half a second, so the wait is hidden in the action.

Sending only button presses and letting each browser run its own match would use less data, but it is ruled out: browser engines round trigonometry differently, and the matches would drift apart.

## Messages

Binary over a WebSocket, which works in every browser the game supports. The transport sits behind a small interface so it can be replaced.

The match itself is numbers, packed tight. What is said about the room, before and after a match, is a line of JSON now and then on the same connection (`src/net/talk.ts`).

| From the player | Contents |
| --- | --- |
| `join` | Build version, contestant wanted, what they have on (jersey, flag, hat, back and cart parts), and a private token for coming back. The room's code is in the address. |
| `seat`, `look`, `ready` | Another contestant for the next match, or none, to look on; other clothes; ready or not |
| `settings`, `start` | From the host: mode, clock and how hard the bots are; the horn, on a new floor or on the last one again |
| `leave`, `pong` | Going for good; still here |
| input (numbers) | Two steps of commands, numbered, with the number of the match they are for; the last step on the screen; and whom a player who is out is watching |

| From the server | Contents |
| --- | --- |
| `room` | Who is here, in which seat, who is ready, who is host, the settings, and how the last match came out. Sent to everybody when any of it changes. |
| `bye`, `ping` | Why you were disconnected, in words the game can show; are you there? |
| welcome (numbers) | Which contestant you are, or that you are looking on; the match settings and seed, and the full state |
| update (numbers) | Two steps. For each: what changed, the hits, scores and announcements that happened in it, the last command of yours it used, and what only you may know |

One table lists each field with its precision and who may receive it (`src/net/table.ts`), and both ends are that table: a single function, given a pen, writes a step and, given a message, reads it (`src/net/sheet.ts`). `npm run typecheck` compares the table with what the client actually reads and fails if a field is missing.

Three things keep it small:

- **Both ends guess.** A clock will have run down by a step, somebody running will have moved on by their speed, whoever is pushing a cart is behind it. Only a wrong guess is put right. The guesses use nothing but plain arithmetic, because browsers round sines differently and the two ends have to agree exactly.
- **Every yes or no is coded by how likely it has been so far**, so a field that hardly ever changes costs next to nothing.
- **What everybody is told is written once**, however many are playing. Each player gets that and a few bytes of their own: what they are pointing at, what they are waiting for, and announcements worded for them.

Places are right to 2 mm, angles to a quarter of a degree, and clocks, scores and who has what exactly. The price is that messages have to be read in order, all of them, which a WebSocket promises. Somebody who joins late, or loses the thread, is sent the full state, and both ends start guessing afresh from there.

Both ends carry the same build version, worked out from the files in `src/sim` and `src/net`; a player on an old version is asked to reload.

## Changes to the game code

| Area | Change |
| --- | --- |
| `src/sim/world.ts`, `defs.ts` | Contestant 01 gets a name. The word "You" leaves the simulation. |
| `src/sim/segments.ts`, `modes.ts` | About a dozen announcements have a "you" version chosen by checking for the name "You". An announcement will carry the neutral line plus a personal line for each contestant it is about, and each browser picks its own. All 653 recorded host lines still apply. |
| `src/sim` (new `commands.ts`) | One function cleans every command: numbers finite and in range, at most four menu actions. (The match already brings a build spot within reach.) It clears `target`, which today lets a command name any object within reach without aiming at it. That is meant for bots. |
| `src/sim` (new `leaving.ts`) | The design document's disconnect rules. Drops, returns and departures are noted between steps and take effect at the start of the next one. |
| `src/client/main.ts` | The match loop is behind a `Session` (`src/client/session.ts`), the only thing in the client that calls `new World` or `w.step()`. The online version is `src/client/net/remote.ts`. |
| `src/client/main.ts`, `gfx/impact.ts`, `gfx/held.ts` | Hit-stop and knockout slow motion hold the local simulation still, which one player cannot do to fifteen others. Online they are only drawn, on the two people in the blow, while the match runs on, and those two then catch up (built, step 6). |
| `src/client/ui/skip.ts` | Knocked-out players cannot fast-forward a shared match. They can watch others or leave. |
| Pause | Online, the menu opens over a match that carries on. Your contestant stands where you left them. |
| `src/client/finale.ts`, `replay.ts` | The replay is recorded from the mirror. The server names the hit of the night so everyone sees the same one. |
| New folders | `src/net` (messages, mirror), `src/client/net` (the online session, the connection and prediction), `src/server` (one match with its players, the room, and a Cloudflare and a Node wrapper) |

## Rules for a messy match

The design document's section "Multiplayer rules that must survive a messy match" is the specification.

| Situation | What happens |
| --- | --- |
| Two people finish taking the same box | The first the server accepted gets it. The code already works this way (`stepInteractions`). |
| A command arrives twice | Commands are numbered; a repeat is ignored. |
| A knockout and a theft land on the same step | Knockouts and forced releases first, then finished actions, then the score. Already the order in `World.step`. |
| An action arrives at the buzzer | It counts only if the server used it before the buzzer. |
| Somebody drops out of Toy Run | They let go of the cart and can be hit for 20 seconds. If they return in time they are the same contestant with the same boxes. After that they leave the standings, the cart becomes neutral, their boxes drop and their builds go. |
| Somebody drops out of Last Shopper Standing | The document does not say. They get the same 20 seconds, then they are out. |
| The host leaves | The player who has been there longest becomes host. |
| Somebody joins a match in progress | They watch, and take a seat in the next one. Between strangers they take over from a bot at once: see "Matches between strangers". |
| Somebody is not ready | The host may start all the same. Whoever has a seat plays it. Whoever is not connected just then has 20 seconds from the horn. |
| The same person comes in twice | The new page has their place, and the old one is told so. |
| Everybody drops out | The match runs on without them for 20 seconds and is then over. The room stays open for ten minutes. |
| A page is put away for a while | The connection stays up and the match goes on. When the page is looked at again it goes straight to what is happening now. |
| A page can only draw a few frames a second | It misses some of the match out rather than showing all of it late: never more than about two seconds behind. |
| Commands stop for a moment | The server repeats the last movement for up to 0.1 s, then the contestant stops. Presses are never repeated. When the commands come in a heap afterwards they are gone through two at a time, and any more than a second old are dropped. A command or two to spare is only caught up with after some seconds, because each step the server makes up or leaves out is one the player's own screen did not expect. |
| The server restarts mid-match | The room saves itself every five seconds, players reconnect by themselves, and the match resumes from the last save, with every box where it was then. It waits up to six seconds for everybody who was in it, and says how many are missing. Whoever is not back by then has the usual 20 seconds. |
| The server stays away | The pages go on trying for two and a half minutes. A room that nobody comes back to is forgotten ten minutes after it was last saved. |
| The server comes back with another version of the match | The room and its people are there, and the match is over: only the same build can go on with it. A page that is older than the server is asked to reload, and comes back to the same room. |

## Matches between strangers

*Play now* asks the server for a match (`POST /play`), and gets the code of a room. Nobody is shown the code, because it is nobody's room: there is no host, and nothing about it to set.

| Situation | What happens |
| --- | --- |
| Somebody presses *Play now* | They are sent to the fullest line-up there is of the show they want, or of either; if there is none, to a Toy Run that is on; and if there is none of those, a room is opened. |
| Nobody else is there | The line-up goes in after 15 seconds, or two and a half when everybody in it is ready. With the opening and the count that is 26 seconds from *Play now* to the horn. |
| Somebody comes with a moment to go | Everybody has at least six seconds more, but the line never stands there for more than 30. |
| There are places left | Bots have them, at the regular setting. Toy Run is ten minutes. |
| Somebody comes to a Toy Run that is on | They take over from a bot in the middle of the standings, with its boxes and its cart, and cannot be hit for a moment. Not in the last three minutes, and not in Last Shopper Standing. |
| Somebody leaves, or has been gone for 20 seconds | A bot goes on in their place, with what they had. Nobody else loses a rival or a grudge by it. |
| Somebody has let go of the controls | After 25 seconds they are asked whether they are still there. After 45 a bot has their place, and they are told so. |
| The match is over | There is the ending, and a receipt with a clock on it. The next show starts by itself on another floor, 50 seconds after the last, or as soon as everybody is ready. |
| The last person leaves | The match is over, and the room closes after 30 seconds. |

**Who plays with whom** goes by region: North America, South America, Europe with Africa and the Middle East, Asia, and Oceania. Each has a lobby of its own, and a room runs near whoever it was opened for. A server for Node is one region. Rooms tell their lobby how many places they have; a place that somebody has been sent to is kept for them for eight seconds, so that ten people who press at once are not all sent to the last one.

**Nobody is told where somebody is whom they could not see.** An altered page could draw whatever it has been sent, so the server does not send it. For each player it works out who could be on their screen (`src/net/sight.ts`): anybody within 16 m, and anybody with a clear line past the walls and shelves from about where their camera can be, with some to spare for a corner somebody is about to come round. Of the others it says which department they are in, and their score. The same goes for their carts, what they build and what they drop. When the match is over everybody is told everything, for the ending. In a private room nothing is hidden: friends can look on.

In whole matches between bots 27% to 44% of rivals were hidden at any moment, and one look in 157,000 found somebody who should have been on the screen a moment earlier, more than 30 m away. It costs the server about 2 ms a step with sixteen players, four times what it did, and each player gets 0.7 to 1.3 KB a second. (`npm run veil`)

## Fighting across a delay

This is the part most likely to need several tries, and it can only be judged by people playing. What is built (`src/sim/distance.ts`):

- **Punches, tackles and foam weapons:** when you swing, the server checks the hit against where your rivals were on your screen, up to 300 ms back. Without this, a jab with a 1.5 m reach would miss a sprinting rival it plainly touched.
- **Guards and dodges:** a guard raised before the blow arrived on your screen counts, even if the server hears of it late, up to 200 ms. A bat takes 0.42 s to swing and a haymaker 0.2 s, so without this the delay alone would use up most of the time to react. The blow waits for the answer, 0.2 s at the most, and nothing comes of it until then.
- **Everybody sees and hears contact at once.** Whoever has been hit hard doubles over. Whether they go down, or had a guard up, follows when the server has said.
- **Blows stop nobody else.** The short freeze on a big hit, and the slow motion on a knock-out, are only drawn, and only on the two people in it. They then catch up within about a third of a second. (In a match on one machine the whole match still stops.)
- **Thrown things, carts and ramps are never rewound.** They travel, so you lead your target; rewinding a cart would hit people who had already got out of its way. A guard or a dodge that has reached the server and is only waiting its turn does count against them.

The first plan had 200 ms and 150 ms. That left out the time a picture and a command wait to be shown and used evenly, and with 200 ms the far fighter lost about two fights in three.

What it costs: one blow in twenty lands on somebody who, by the server's clock, was more than 0.8 m out of its reach. On their own screen they had just got away. That is the trade every game of this kind makes, and the one to watch in playtests: shorten `REWIND` if being hit from too far away is the complaint, and lengthen it if clean hits are lost. About one blow in seven that lands on the far player's screen still comes to nothing, and one in twelve on the near one's.

- **Bots show players what is coming before they swing. People do not.** If playtests feel unreadable, the first change to try is a slightly longer wind-up for heavy attacks online.

Above a 250 ms round trip the game says the connection is slow. Between strangers the lobby is the one for their part of the world.

## Screens

Everything works from a controller, as the rest of the game does.

- **Play online** joins the title menu, with *Play now* first, and which show; below it, for friends, *Open a room* and a grid to enter a code on. A room also has a link that joins directly, and a square code to scan with a phone.
- **The line-up is the lobby.** The sixteen contestants stand at the store doors under the studio lights, in two rows so that they are big enough to tell apart on a phone. Move along the line to choose one, and the camera frames them. A player who is ready raises a hand; a place with no name over it is a bot, already warming up. The room code is the largest thing on the screen. Everybody wears their contestant's own colours, because that is how sixteen people are told apart; outfits are for playing alone, and your cart keeps its flag.
- **The host's settings** are one row: mode, clock, how hard the bots are, start. (Playing without bots is not built: it needs matches with fewer than sixteen in them.) A room can start with one person or sixteen, ready or not.
- **Codes** are five characters without look-alikes or vowels, entered on a grid with the stick or typed.
- **During a match** the HUD gains one item, shown only when needed: a plain connection icon with a few words. Losing the connection dims the picture and counts down the seconds left to return.
- **Between strangers** the largest thing in the line-up is the seconds until the doors open. There is nothing to set and nothing to share.
- **Whoever comes in during a match** between friends looks on, at anybody they like, and is in the line for the next.
- **After the match** everyone sees the same ending, then *Rematch* on the same floor, *Change the line-up*, or *Leave*.

The look follows the game's own: neutral surfaces, strong type, solid buttons, and state shown by the contestants themselves, by words and by icons. No tinted panels, coloured edges or status chips.

## Hosting and cost

The game page and its files are served by Cloudflare too; requests for static files are free, and the largest file (5.3 MB) is well under the 25 MiB limit. The copy published as a Claude artifact cannot open network connections, so it stays offline only and hides *Play online*. The online game needs an address of its own.

A full match (sixteen people, twelve minutes including the lobby and ending) uses about 17,300 billed requests and 92 GB-seconds.

| Full matches a month | Cloudflare, per month |
| --- | --- |
| Up to 5 a day | Free plan |
| 1,000 | about $8 |
| 10,000 | about $43 |
| 50,000 | about $197 |

Most real matches will have fewer people and cost less. The figures use list prices from December 2026 and assume nothing else runs on the account.

Releasing a new version would interrupt matches, so rooms are given up to 30 minutes to finish first (`code_update_strategy` in `wrangler.jsonc`). Cloudflare can still restart a room for its own updates, which is why rooms save themselves.

**The fallback** is the same room code on a rented machine, such as Fly.io at about $33 a month for one dedicated core. One core should carry at least 20 matches with half of it to spare. A machine is also the simpler route to WebTransport, which copes better with lost data and has worked in every major browser since Safari 26.4. Cloudflare has no documented support for it in rooms yet.

## Privacy, safety and cheating

- **Collected:** a random token in the browser so you can come back to your seat, and one line of statistics per match with no person attached: how long it was, how many played, how evenly the updates came, connections lost, and for each page its round trip, pictures a second and how often its guesses were wrong. No accounts, email addresses, chat or typed names. The host necessarily sees each player's internet address; the room server uses it to count rooms opened and wrong codes, and forgets it within minutes.
- **Progress** stays in the player's browser as it does now. Outfits are cosmetic, so a player who edits their save gains nothing over anyone.
- **What a cheater can do:** very little, because the browser only sends button presses. Speed, damage, reach and ownership are decided by the server, and commands beyond 60 a second are dropped.
- **What they see is taken on trust.** The server has only the browser's word for which step was on its screen. An altered one could always claim the oldest that counts, and so hit people where they were 0.3 s ago, or have a guard accepted 0.2 s late: the advantage of a bad connection without the drawbacks. Between strangers the claim is believed only as far as the measured round trip accounts for it, and how much that varies. On a 20 ms line that leaves an altered page 0.06 s to gain, and an honest one loses a hundredth of a second at the most, on average. A page that also answers late on purpose looks like one far away, and there is no telling them apart.
- **What remains:** aim helpers, and a page that shows more than the game does of the rivals who are near. Where the others are it is not told.
- **Abuse:** an address can open six rooms, then one every 30 seconds, and try twelve codes that nobody has, then one every 15 seconds. After that a right code looks the same as a wrong one, except to somebody who has a place in that room already. At that rate it takes about two years to try every code. It can ask for a match twenty times, then once every five seconds, and four people from one address can be in the same match between strangers, so that a gang cannot fill one. A room closes ten minutes after the last person leaves.
- **Nobody can say anything to a stranger.** There are no names but the sixteen contestants', and no chat.

Have the privacy wording and age rating looked at before public matches open. The game is for adults but its characters are children, and children will try to play it.

## Steps

Each step is one pull request that leaves the offline game working and is merged only when its test passes.

| Step | What it delivers | Done when |
| --- | --- | --- |
| **0. Prove the host** | A small test room (one match, no screens) on a real Cloudflare account | 60 steps a second for 15 minutes with 16 connections, and updates no more than 100 ms apart 99% of the time. If not, use the fallback host. |
| **1. No special player** (built) | Names, personal announcements, command cleaning and disconnect rules | Offline matches with the same seed give the same results as before; every host line still matches; 16 outside players survive the soak test |
| **2. Sessions** (built) | The match loop behind one interface | Same picture and same results as before, frame for frame |
| **3. Messages and mirror** (built) | The game played through the network format inside one page, with fake delay and loss | The mirror equals the match on every field the client reads, for full matches in both modes; at most 12 KB a second |
| **4. The room** (built) | Join, seats, start, play, finish, on Cloudflare and Node | 16 scripted players finish both modes, with the same result on every screen |
| **5. Prediction** (built) | Your own movement, driving and swings, immediate | At 100 ms, when nobody is hitting you: within 1 cm 95% of the time on a cart and 88% on foot. No visible jumps in recorded clips. |
| **6. Fair fights** (built, not yet playtested) | Rewound hits, late guards, effects that do not stop the match | Scripted duels come out even between a 20 ms and a 150 ms player, then people playtest it |
| **7. Private rooms** (built, not yet played by people) | Title menu, line-up, codes, links, rematch, shared ending. **First version to play with friends.** | Eight people on a mix of controllers, keyboards and phones finish three matches in a row |
| **8. Staying up** (built, tested on one machine) | Reconnecting, saved rooms, version checks, limits, match statistics | A player and a server are cut off mid-match, and both come back with the right boxes |
| **9. Public matches** (built, tested on one machine) | Matchmaking by region, bots for empty places, idle players, hidden positions | From *Play* to the horn in 30 seconds with nobody else online |
| **10. Tuning from real matches** | Fight timing, how far back to draw rivals, and WebTransport if lost data proves a problem | Decided by what steps 8 and 9 record |

Steps 1, 2 and 3 go in order. Steps 0 and 4 can run beside 2 and 3, and the screens in step 7 beside 5 and 6. Two steps do not go faster by writing code faster: step 0 needs a Cloudflare account, and steps 6 and 7 need people.

## Testing

- **On every pull request:** the existing checks and the mirror comparison (`npm run mirror`): whole matches in both modes over good, distant and bad lines, with every field held against the match after every step. `npm run veil` does it for matches between strangers: nobody is told where somebody is whom they could not see, and everybody is told of those they could. `npm run ahead` holds a player's own contestant, as their browser had them, against where the match put them. `npm run duels` has the same scripted fighter at 20 ms and at 150 ms fight itself, with fists, bats and noodles, and fails if either end does better, or if hits and guards that counted on a screen do not count in the match. `npm run room` adds 16 scripted players in a room at 50, 100 and 200 ms, with dropped connections, and `npm run room-node` and `npm run room-cloudflare` have them play over real sockets on both kinds of server, which are killed in the middle of the matches and started again; they also check that strangers who press play find each other. `npm run public` takes three real pages from *Play now* to a second show, with a latecomer, somebody who falls asleep and somebody who walks out. `npm run keep` puts whole matches away and takes them out again every few seconds, and holds them against the same match left alone, to the last bit.
- **The design document's own test:** two thieves reach a handle as its owner returns, at the buzzer, with one of them delayed. Every screen must show the same tag, box count and result.
- **Before each release:** 20 rooms of scripted players for an hour on the test site.
- **In use:** gaps between updates, time the server could not keep up with, round trip, corrections over 10 cm, blows that came to nothing, dropped connections and restarts, recorded per match with nothing that identifies a player. `npm run stats` adds up a server's log.

## Main risks

| Risk | What the plan does about it |
| --- | --- |
| Fights feel unfair or soft | Step 6 is on its own and is playtested before public matches; every limit is a tuning value |
| Cloudflare cannot keep a steady 60 steps a second | Step 0 finds out first; the room also runs on Node |
| One lost packet holds up everything behind it, a limit of WebSockets | Updates are small and movement is predicted; WebTransport is step 10 if the numbers call for it |
| Offline and online drift into two games | One simulation, one client and one `Session` interface; offline checks run on every pull request |
| Slow phones cannot predict and draw | Prediction costs about half a millisecond a step on the test machine, and under 4 ms with its processor slowed to a quarter. No real phone has been tried yet: do that with the first private rooms |

## What is needed to begin

- Steps 1 to 3 need nothing.
- Step 0 needs a Cloudflare account and a deploy token. The free plan is enough for the test; the $5 plan is needed before regular play. With the account signed in, `npm run deploy` puts the rooms on it, and `node out/room-live.cjs https://<its address>` plays both modes there with 16 scripted players and reports the gaps between updates. See [Deployment](deployment.md#rooms).
- To open public matches: the privacy wording and the age rating looked at, and step 7 played by people first.
- To finish step 7: a web address for the game, and eight people with controllers, keyboards and phones to play three matches in a row on it.

## Sources

- Cloudflare: [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [limits](https://developers.cloudflare.com/durable-objects/platform/limits/), [code updates](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/), [locations](https://developers.cloudflare.com/durable-objects/reference/data-location/), [clocks and timers](https://developers.cloudflare.com/workers/runtime-apis/performance/), [static files](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [WebTransport request](https://github.com/cloudflare/workerd/issues/6451)
- [Fly.io pricing](https://fly.io/pricing/)
- [WebKit features for Safari 26.4](https://webkit.org/blog/17862/webkit-features-for-safari-26-4/)
