# Rivals, season, store and costumes plan

Status: steps 0 to 9 are built, one pull request each. Step 10, tuning with people, is not. The rest is the plan as it was written in December 2026; [Gameplay](gameplay.md) and [Architecture](architecture.md) describe the game as it is.

## The plan in short

A single match has plenty in it. What is missing is a reason to play the next one: rivals are strangers every time, the store never changes, and everything in the locker is open after about nine matches. This plan adds four things that lean on each other.

- **Rivals you get to know.** Each contestant always plays their own way, with one move that is theirs. One of them becomes your rival, and remembers what you did last time.
- **A season.** Eight episodes, each with its own twist. Seven are for points, and the points buy a head start in a finale that decides who wins.
- **A store that changes.** Departments swap places between episodes, and some nights have more than that: pallets in the aisles, or a room boarded up.
- **Costumes worth earning.** Settle things with a rival and you take their hat. Cart parts and back pieces come with levels.

The work is eleven steps, one pull request each. The season can be played after step 3, and all of it as described here after step 6.

## What was measured

These come from this repository's code, changed in a scratch copy. Bots stood in for players.

| Question | Result |
| --- | --- |
| If everybody always plays the same way, does the same contestant always win? | No. Over 40 Toy Runs 13 of the 16 won at least once, the best of them 8 times, with average places between 6.6 and 10.4. With today's random personalities, 13 won in 20 matches. In 24 rounds of Last Shopper Standing 14 won. |
| Is a fixed personality enough to tell somebody by? | No. They steal and knock out in different amounts (2 to 7 knockouts a match), but none does anything the others do not. Each needs a move of their own. |
| What does a grudge brought from the last match do? | The rival lands 25 hits on you in a match instead of 8. All hits on you go up from 99 to 107, so it gets personal without getting much harder. (14 matches each) |
| Is a season decided by adding up points a race? | Not for a good player. Somebody who wins half their episodes is champion 99% of the time, and nearly half of those seasons are settled before the last episode, even with double points for it. |
| And if the finale decides, with a head start of up to 5 boxes? | The same player wins 69% of seasons, and one who finishes anywhere in the top ten wins 17%. Among bots, whoever leads the table wins the finale 23% of the time. |
| Can an episode be left and finished later? | Yes. The match saver that servers use makes 136 to 177 KB of it, which a browser can keep. |
| Can departments change places? | Yes, all 576 ways. In every one of them each shelf, stand and ride-on can be reached and nothing overlaps. |
| Does the game play the same there? | Yes. In two rearranged stores the winner had 29 and 30 boxes against 31 today, with 71 and 67 knockouts against 73. Last Shopper Standing took 563 and 566 seconds against 567. The longest anybody stood stuck was 27 seconds in a Toy Run, against 50 today, but 11 and 18 seconds in Last Shopper Standing, against 8. (6 matches each) |
| With 18 pallets on the floor? | 31 boxes and 73 knockouts, as today. One TRY ME stand was blocked by a pallet, so stands have to be kept clear. |
| With a room boarded up? | Toy Run is fine, with 28 boxes. Last Shopper Standing mostly ended at 457 seconds, right after the last closures: with that room boarded up, its neighbor has no way out. Boarding up a room that closes early puts it right: 566 seconds. (4 matches each) |
| What draws itself, and what does not? | Shelves, stock and the toys on them move by themselves. Hanging signs, the race track on the floor, ceiling displays and wall pieces stay where they were. |
| Can a hat be taken off one character and put on another? | Yes. All 16 can be cut out of the finished models. Six were tried on Ace. Five sit right, though a little hair comes through the crown and the wizard hat. |
| What is under a hat? | Nothing: the hair was left out where the hat covers it. A small hat, or no hat, shows a bald crown. |

![Six pictures of Ace in the yellow hoodie: in the usual cap, then wearing a pirate hat, a gold crown, a purple wizard hat, a green dinosaur helmet and a cardboard robot head](readme/assets/plan-hats.jpg)

![Four views of the store. Left: the Wheels and Building departments today. Right: the same two rooms with doll houses and tubs of plush toys in them, but still with the old signs overhead and the race track on the floor](readme/assets/plan-store.jpg)

Three limits on those results:

- **No person was in them.** The seasons were dealt from the results of the matches above, with a made-up player whose places were drawn at random. How a rival feels has to be played.
- **Six matches per store** show that nothing breaks. They do not show small differences.
- **The hats were tried on one character.** The other fifteen heads have to be checked.

## Decisions

| Decision | Chosen | Why | The alternative |
| --- | --- | --- | --- |
| How a season is won | Points give a head start, the finale decides | It is how a game show ends, and it keeps the last episode worth playing | Adding up points, which a good player has won before the end |
| Who remembers you | One rival in full, two others a little | It stays personal, and the player is not swarmed | All fifteen, which makes the game harder and nobody special |
| Losing an episode | It counts. One *Rerun* a season tapes an episode again | Losing has to mean something, and one bad night should not end it | Free retries, which make every episode a win |
| Leaving in the middle | The episode is kept and goes on from there | It takes ten minutes, and people get called to dinner | Counting it as a loss, which also punishes a crash |
| How the store changes | Departments swap places. Outer walls, doorways, entrances and the Demo Court stay | 576 stores from the art there is, and every recorded line that names a department is still right | A second store built by hand: one more floor for much more work |
| What costumes are | Hats won from rivals first, then parts made in code | It needs no new character art, and it gives a reason to go after somebody | Whole outfits, which need a 3D artist: the sources of the character models are not in this repository |
| How things are earned | By playing. Nothing is for sale | As it is today | |
| Where the season is played | Against bots, on one device | Rivals who remember only work when they are always there | A season with friends, which can follow (see [Later](#later)) |

## Rivals

### Who they are

Every move below is made of things contestants can already do. The new part is when and how one of them does it. The personalities come from the contestant cards, which until now had nothing to do with how anybody played.

| Contestant | Plays as | Reaches for | Their move | How to beat it |
| --- | --- | --- | --- | --- |
| Jules | The closer | Bare hands | **Last orders:** in the last minute, goes for the fullest cart in the store | Be at your cart at the end |
| Ren | The statue | Nothing | **Freeze:** stands dead still when chased, slips the first swing and answers it | Wait, or charge through |
| Mika | The engineer | Kits | **By the book:** builds a pen and parks the cart in it | Smash a wall |
| Odette | The grudge | Foam bat | **The list:** whoever floored Odette last is next, however far away | Stand your ground: they come straight at you |
| Bram | The battering ram | A cart | **Full send:** backs up for a long run and rams at top speed | Step aside, and the cart spills |
| Sunny | The show-off | Whatever is on the stand | **First in line:** first to every segment, and takes a bow for it | Wait for the bow |
| Dex | The rewinder | Noodle | **Rewind:** goes straight back for whatever was just taken | Keep moving, or bin it |
| Pilar | The trader | Bare hands | **Trade up:** leaves a light cart and takes a fuller one | Empty yours into the bin |
| Koji | The high score | Blaster | **Three initials:** keeps their distance and goes for three darts in a row | Guard, and close in |
| Wren | The shadow | Bare hands | **Behind you:** comes from where you are not looking and helps themselves | Look round when it goes quiet |
| Tavi | The landlord | Kits | **Zoning:** walls off a doorway and charges people for using it | Go round, or through |
| Lux | The night shift | Marbles | **Torch time:** does nothing much until the lights go out, then everything | Watch your bin in the dark |
| Nell | The postal service | Dodgeballs, gunk | **Return to sender:** whatever hits Nell comes back by air | Catch it |
| Gus | The mower | Ride-on car | **Mowing the lawn:** drives up and down one aisle until it is clear | Gunk on the driver |
| Faye | The collector | Noodle | **Mint condition:** from ten boxes on, never leaves them | Draw them off, or go for the bin |

Ace has no move. Ace is the player, and a plain all-rounder when a bot has the place.

Last Shopper Standing has little use for carts and boxes, so there the moves built on them become the same idea in a fight. Bram runs up for a tackle, Jules waits until two others are worn out, Pilar swaps an empty weapon for a full one, Gus still drives, and Mika and Faye hold a corner.

### Keeping it fair

- Personalities change how somebody plays, not what they can do. Speed, reach, damage and composure stay the same for all sixteen.
- Every move can be seen coming. It uses the badges and tells there are now, and it has an answer that a new player can manage.
- They hold for every match with bots in it, quick play and online too. The practice aisle keeps its own opponent.
- A little of today's randomness stays, so that Bram is always Bram but not always the same Bram.

### What they remember

The game keeps an account with each contestant: carts taken, knockouts, falls and boxes snatched, both ways. After the first episode, whoever has the largest account with you is your **rival**.

- Your rival starts the next episode with a grudge that does not cool down. Two more start with one that does.
- The show says so: the camera finds them before the horn, and the card says why. "You took their cart in episode 2."
- In play, the GRUDGE tag there is now marks them. The host already has recorded lines about grudges and payback, and those are used as they are.
- **Settling it:** finish above your rival in an episode in which you also put them on the floor. You take their hat, and the next-largest account takes over. They turn up to the next episode in a paper crown. It earns a stamp as well, and whoever had settled it with somebody before there were hats has theirs.
- Quick play has the same rival, but only the season gives away hats.
- Nothing about it is sent anywhere, and it is not used online.

## The season

Six Toy Runs and two rounds of Last Shopper Standing: about 80 minutes, or 50 with five-minute Toy Runs. The rivals' skill and the length are picked at the start and hold for the season.

| | Episode | Show | Store | Twist |
| --- | --- | --- | --- | --- |
| 1 | Pilot | Toy Run | Usual | None. It is where you make an enemy. |
| 2 | Clearance Night | Toy Run | Rearranged | Twenty boxes with a red tag count as two |
| 3 | Lights Out Special | Last Shopper Standing | Rearranged | Every segment is Lights Out, and the store is dim throughout |
| 4 | Stunt Night | Toy Run | Usual | Four show ramps are up from the start, and the Big Jump comes twice |
| 5 | Holiday Rush | Toy Run | Rearranged, pallets | Four restocks instead of two, and big boxes in the aisles |
| 6 | Grudge Match | Last Shopper Standing | Rearranged | There is a bounty on your rival, and one on you |
| 7 | Under Construction | Toy Run | One room boarded up | Everybody starts with a kit |
| 8 | The Finale | Toy Run | Usual, dressed up | Head starts, and all five segments, the Golden Box last |

- **Points** for first to sixteenth: 25, 20, 16, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0.
- **Head start** for the first eight in the table, in boxes: 5, 4, 3, 2, 2, 1, 1, 1. They are prize boxes, which count at the buzzer and cannot be stolen.
- **The champion** is whoever wins the finale. The champion's trophy stands on the title screen until the next season is won by somebody else.
- **A player who is never near the top** still has things to win: a hat needs one rival beaten, not a match won, and levels come from playing.
- **The next season** starts by itself when one is over. The first and last episode stay. The six in between are drawn from a list that grows to ten, with new floors, and the rivals can be set a step harder.

### Leaving and coming back

An episode is put away when the page is hidden or closed and every 30 seconds while it is played, and it goes on from the last of those. If a new version of the game cannot read it, the episode starts again and nothing is lost but the time. *Leave the taping* in the pause menu puts it away too; *Give up on this episode* scores it as last place.

### Screens

*Season* becomes the first button on the title, and quick play stays one press below it. There is one new screen, and results lead into it: the points go on, the table reorders, and the next episode is announced.

```
SEASON 1                                          EPISODE 3 OF 8

LIGHTS OUT SPECIAL
Last Shopper Standing. Every segment is Lights Out.

RIVAL  ODETTE                         1  TAVI        45
You took their cart in episode 2.     2  YOU         41
Finish above them and floor them      3  SUNNY       38
once, and the cat ears are yours.     4  KOJI        36
                                      5  ODETTE      33
[ ROLL TAPE ]   LOCKER   STANDINGS    RERUN  1 LEFT
```

- It looks like the rest of the game: large type, plain surfaces, one solid button that matters. No tinted boxes, and no colored edges to say what something means.
- All of it works with a controller, a keyboard and touch, in both directions of a phone.
- **Nothing is added to the screen in play.** It is busy enough already, with up to four notices at the top at once. A twist is explained before the horn. During the match a segment card, the coach and the host's caption take turns, and step 4 includes making them.

## The store

**Rooms and departments become two things.** Today, department 0 is both the north-west room and Games & Gadgets. A room will keep its number, its doorways and its entrances, and the floor plan will say which department is in it. The four corner rooms can trade with each other, and so can the four side rooms. Contents are mirrored or turned to fit.

- **The closing times** of Last Shopper Standing go by rooms, so they stay fair. The host names whatever department is there.
- **A rule for every floor:** from any open room there is always an open way to the Demo Court. That is what went wrong with the boarded room, and the check in step 5 holds every floor to it.
- **Pallets** keep 1.9 m clear on all sides, and stay off the main aisles, doorways, entrances, ramps and TRY ME stands.
- **What is kept between matches** has to go by floor. The table of places for ramps is worked out once and kept. On a changed floor, 961 of its 2,828 places would be blocked. Worked out again, there are 2,760 and none is.
- **The picture:** signs, floor paint, ceiling displays, landmarks and the light of each room follow the department. The store is built again behind the title card of the next episode.
- **The practice aisle** always uses the usual floor.

## Costumes

| | How it is made | How it is earned |
| --- | --- | --- |
| **15 rivals' hats** | Cut out of the finished models by a build tool | Settling it with that rival, in a season |
| **Paper crown** | In code | Worn by a rival who has lost their hat, and by you after a last place |
| **Hair** | A plain cap of hair for each style, fitted to the head, for hats that do not cover the crown | |
| **8 cart parts** | In code: bull bar, spoiler, streamers, horn, lamps, mud flaps, a rubber duck, a sail | Levels |
| **6 back pieces** | In code, on the backpack's place: cape, wings, wind-up key, jet pack, balloon, traffic cone | Levels and stamps |
| **Jersey colors and flags** | As they are | As they are; nobody loses anything they have |
| **Season trophies** | In code | Winning a season |

- **Looks only.** A hat or a bull bar changes nothing about being hit, seen or fast.
- **Levels** 1 to 12 cost what they cost now. They go on to 40, each 50 points dearer than the one before: about 55 average Toy Runs in all, instead of nine.
- **The locker** shows the contestant on a turntable, wearing what is picked. Pictures of things to win say who has them or what level they take.
- **Online**, hats, back pieces and cart parts are sent the way the jersey color and the flag are now, and everybody sees them on whichever contestant the player picked.

## Steps

Each step is one pull request that leaves every mode working and is merged only when its test passes.

| Step | What it delivers | Done when |
| --- | --- | --- |
| **0. The flame flag** | "Hot Wheels" is a real toy brand, and [Contributing](../CONTRIBUTING.md) rules those out. The flag becomes *Flame Job*; whoever has it keeps it. | No real brand is left in the words of the game |
| **1. Personalities** | A fixed way of playing for each contestant, and fifteen moves | Over 40 Toy Runs and 24 rounds of Last Shopper Standing nobody wins more than a fifth, and average places are between 5.5 and 11. Each move is seen three times or more in a Toy Run, and mostly from its owner. (Jules's comes once, at the end, and Lux's when the lights go out.) |
| **2. Rivals remember** | The account with each contestant, your rival, the shot before the horn, results that say who will remember this | The rival lands at least twice as many hits on you as without, and all hits together go up by less than 15% |
| **3. The season** | Eight episodes in the usual store, points, table, finale with head starts, Rerun, leaving and coming back. **First version with a season in it.** | A scripted player gets through a season with a controller, and again with the page closed in the middle of every episode, with the same result |
| **4. Twists** | The eight sets of rules, and notices that take turns | Every twist runs whole matches cleanly, two different ones can run on one server at the same time, and there are never more than two notices up |
| **5. Departments change places** | Floor plans, the picture that goes with them, and a check for floors | All 576 are sound, matches in 12 of them stay within 10% of today's, and pictures of every department in every room it can be in are right |
| **6. Set changes** | Pallets, the boarded room, a light for each episode. **The season as described here.** | The same tests as step 5 with pallets and boards, and Last Shopper Standing lasts as long as it does now |
| **7. Hats** | The cutting tool, hair, paper crown, winning a hat, the turntable | All 16 hats on all 16 heads: pictures of the 256 pairs, with no bald crown, and no hair or face coming through |
| **8. Carts, backs and levels** | Cart parts, back pieces, levels to 40, trophies, all of it online too | Sixteen contestants wearing everything cost less than 1 ms more a frame; two pages in one room see each other's |
| **9. The host's new lines** | About 130 lines: episodes, twists, rivals by name, their moves, the table, hats | `npm run voices` finds nothing unspoken |
| **10. Tuning from play** | How hard a rival leans on you, what a head start is worth, how fast levels go | Decided by people playing whole seasons |

Steps 1 to 4 go in order. Steps 5 and 6 can run beside 2 and 3, and steps 7 and 8 beside 3 to 6. Step 9 comes last because the words have to be settled first. Until then the new things are said in writing: the voice check fails on any host line without a recording, so no step adds one. Step 10 needs people.

## How it fits the code

| Where | What changes |
| --- | --- |
| `src/sim/world.ts` | A match can be given a floor, a set of rules and grudges to start with. Without them it is the match it is today. |
| `src/sim/temper.ts` (new), `bots.ts` | Who plays how. `initBot` reads it instead of rolling for it; the moves are new goals beside the ones there are. |
| `src/sim/floor.ts` (new), `map.ts`, `ramps.ts`, `stands.ts`, `bigjump.ts` | The floor plan, and everything that goes by it |
| `src/sim/segments.ts`, `modes.ts` | Read the match's rules. The tuning table in `defs.ts` is shared by every match on a server, so a twist never changes it. |
| `src/client/season.ts`, `rivals.ts` (new) | Episodes, points, accounts and what is saved. Plain logic with no screen in it, so it can be tested without a browser. |
| `src/client/settings.ts` | The profile's second version. The first is read and carried over; levels, stamps and picks stay. |
| `src/client/ui/season.ts` (new), `results.ts`, `menus.ts` | The season screen, the way from results to it, the locker |
| `src/client/gfx/store.ts`, `textures.ts`, `props.ts`, `toybox.ts`, `studio.ts` | Signs, paint and displays by department instead of by place |
| `src/client/gfx/kids/wear.ts` (new), `tools/wear.mjs` (new) | Hats and back pieces on the characters, and the tool that cuts them |
| `src/net/talk.ts`, `mirror.ts`, `src/server/room.ts` | The floor and what people wear, in the messages. The version check there is now keeps old pages out. |

**Online:** bots play to type from step 1. From step 5, whoever opens a private room can pick the usual store or a rearranged one, and matches between strangers get a new floor every round. The doorways do not move, so the rules about who can be seen still hold. The boarded room is for the season only.

## Testing

- **On every pull request:** the checks there are, and four new ones. `npm run temper` plays the matches of step 1 and counts moves, wins and places. `npm run season` plays seasons through with strong, middling and weak scripted players, puts episodes away and takes them out again, and reads saves of the first version. `npm run floors` tests all 576 floors and plays in some. `npm run looks` and `npm run hats` are for step 7: the rules, and every hat on every head.
- **A match without a floor, rules or grudges** must be the same as before, event for event, in every step after the first (`tools/parity.mjs`).
- **By people:** the first three episodes after step 3, and a whole season after step 6. The questions are who their rival was, what that rival does, and whether they wanted to play on.

## Main risks

| Risk | What the plan does about it |
| --- | --- |
| Fifteen moves turn into noise, and nobody can tell them apart | Step 1 is on its own. Its test counts them, and people are asked to name a rival by what they do. Better eight good ones than fifteen thin ones: a move that does not read is left out. |
| A rival who will not let go is no fun | One at a time, with a limit on hits in a row. Settling it is always possible, and how hard they lean is a tuning value. |
| Bots cope with a floor and people get lost | The aisles, doorways and Demo Court never move. The map and the signs show the change, and the first and last episode are in the usual store. |
| A save goes wrong and a season is lost | The season is saved apart from the episode, after every episode, with the one before kept beside it |
| Some hats do not fit some heads | All 256 pairs are looked at. A pair that cannot be made to fit is not offered. |
| Rebuilding the store between episodes takes too long on a phone | It takes 0.7 s on the test machine, without the shaders and textures. It happens behind a title card, and what does not change is kept. |

## Later

- **A season with friends:** the same episodes in a private room, with the table kept by the server.
- **Whole outfits:** these need the character sources or a 3D artist.
- **A second building,** once 576 versions of this one are not enough.

## What is needed to begin

Nothing. Three choices are easy to change now and harder later, so look at these first:

1. The finale decides the season, and points only give a head start.
2. The prize for settling it with a rival is their hat.
3. The personalities and moves in the table under [Rivals](#rivals).
