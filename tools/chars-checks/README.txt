Checks for the cast of sixteen, run in the game itself. Repeat them after every tools/chars-sync.mjs.

  node tools/chars-sync.mjs            mirror the packs, write credits and load groups, run the safety gate
  node tools/chars-sync.mjs --check    exit 1 if assets/characters differs from the ship folder
  node tools/chars-safety.mjs          the mechanical child-safety gate on the shipped packs
  node tools/chars-seat.mjs DIR --check   seat and rise panel of every leg garment: thigh weight, cleft, gusset, ridge
  node tools/chars-trim.mjs DIR --check   costume trims: ruffle-skirt rings left, a tail's length, angle and clearance
The sync changes the packs on the way in (seat panel rigid on the pelvis, rise re-cut as a gusset, ruffle skirts cut,
Mika's tail shortened and turned up, hidden skin texels blanked). So the gate passes on assets/characters and FAILS
on the raw ship folder, by design: never copy packs in by hand.
  npx tsc -p . && npm run build && npm run selftest

Build the two pages into a folder SITE and serve it (node tools/serve.mjs SITE 8806):
  node tools/build.mjs src/client/main.ts    SITE/dev.html   --dev     the game, with window.__game
  node tools/build.mjs tools/chars-harness.ts SITE/chars.html --dev     the harness

Each script runs with  node tools/chars-capture.cjs <url> <outDir> tools/chars-checks/<script>.js
Harness scripts (s_*) take  http://localhost:8806/chars.html?q=high  (or q=low):
  s_cast      all sixteen at 3 m, front and back        s_contract  clip substitution, springs, propeller, faces
  s_safety    sit, lie, slide, KO from a low camera     s_safety2   orbit sheets, dive, fall and roll from below
  s_final     match start, chase, cart, fights, knockback, KO, gunk, 3 m look at eight kids
  s_perf3     CPU for the cast, texture memory          s_gpu       GPU ms per frame, whole frame and the kids' share
  s_seat      the seat and rise of all sixteen in every pose that shows them, from behind and in front, low at 3 m
              (SEAT_POSES=prone,sprint limits the list; SEAT_LOD=1 looks at the far mesh)
  s_fix       the poses the final review changed: guard, charge, build, shelf sweep, marbles, the scramble up, out
              cold (four views each at 3 m), then a cart at speed and a shelf sweep found in a bot match
  s_trim      Lux and Faye without the ruffle skirt, Mika with the short tail: stand, sit, face down, sprint, and
              Mika's fall from a camera on the floor in front
In play only the six nearest kids show the full mesh (actors.ts LOD0_MAX); the title orbit and the results are
exempt. s_safety, s_safety2 and s_seat force the full mesh on every staged kid (CHECK_LOD=1 or SEAT_LOD=1: the far one).
Game scripts (g_*) take  http://localhost:8806/dev.html  and need
  CAPTURE_READY="window.__game && window.__game.state === 'title'"
  g_title     title, locker, line-up sheet              g_intro     intro and countdown
  g_frame     title orbit, ending, results              g_ready     how soon the sixteen are live (START_NOW=1: start at once)
  g_perf      three matches: pacing, counts             g_leak      six title-match-title cycles: renderer counts
  g_titlecam  how often the title camera is lifted      g_weigh     MiB downloaded at the title, kids live, first match
  g_fb        packs missing from the server (serve a copy of SITE without assets/characters), or dev.html?kids=off
Read every image a script writes. A look cannot be judged from the log.
