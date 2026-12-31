# Contributing

## Before you contribute

Bug reports, playtest notes and pull requests are welcome. For anything larger than a fix, open an issue first so the change can be discussed. Keep the show original: no real brands, products, people or shows.

## Local setup

Follow the root [README quick start](README.md#quick-start). The self-test and the scripts in `tools/` also need Playwright with Chromium; see [Troubleshooting](docs/troubleshooting.md#npm-run-selftest-fails-with-cannot-find-module-playwright).

## Changes and review

1. Create a focused branch and keep unrelated changes out of the pull request.
2. Write TypeScript that passes `npm run typecheck` with the strict settings in `tsconfig.json`. Match the style of the file you are editing; source files use LF line endings.
3. Keep `src/sim` deterministic and free of rendering, audio and DOM code. Presentation reads the simulation; it never writes to it.
4. Run the checks before opening the pull request:

   ```bash
   npm run typecheck
   npm run selftest
   npm run soak
   npm run temper
   npm run rivals
   npm run looks
   npm run host
   npm run season
   npm run twists
   npm run floors
   npm run sets
   npm run ramps
   npm run players
   npm run mirror
   npm run ahead
   npm run duels
   npm run room
   npm run room-node
   npm run room-cloudflare
   npm run keep
   npm run veil
   npm run voices
   npm run build
   python3 scripts/validate_readme.py README.md --check-linked-docs
   ```

   GitHub runs the same checks on every pull request.

5. For a change to `src/sim` that should not alter how matches play, prove it: `node tools/parity.mjs <checkout of main>` plays a fixed set of matches in both versions and compares every event and position. For a change to the client that should not alter the game either, `node tools/frames.cjs <url of a dev build of main> <url of yours>` plays the same show in both and compares every frame.
   For a change to the messages of a networked match (`src/net`), to prediction (`src/client/net/ahead.ts`), or to what the screen reads, also run `node tools/net-match.cjs <url of a dev build> toyrun`, and again with `lss` and `practice`. For a change to how a hit is shown, or to fights between people who are not in the same place (`src/sim/distance.ts`), run `node tools/blow-check.cjs <url of a dev build>` too. For a change to rooms (`src/server`, `src/client/net/online.ts` and `party.ts`, `src/client/lineup.ts`, `src/client/ui/room.ts`), run `node tools/room-match.cjs`, which plays two real pages against a real server, `npm run party`, which takes several through a whole evening, and `npm run public`, which does it for strangers. For a change to the season (`src/client/season.ts`, `src/client/pack.ts`, `src/client/ui/season.ts`), run `node tools/season-page.cjs`: three episodes with a controller, and again with the page closed in the middle of each. For anything new that is put on the screen during a match, run `node tools/notices-page.cjs`: there are never more than two notices up at once (`src/client/ui/notices.ts`). (With a prefix, `node tools/public-match.cjs shots/a` takes pictures too, once the modelled contestants have loaded.)
6. For rendering changes, compare frames before and after with `node tools/capture.cjs <url> <dir> parity` and `node tools/capture.cjs compare <dirA> <dirB>`.
   For a change to how the contestants are loaded or drawn, also run `npm run cast` and `npm run hats`.
7. Include screenshots for visual or interface changes, and update the README media in `docs/readme/assets/` when what they show changes. `node tools/clips.cjs` films a stretch of an autopilot match frame by frame, so the clip is smooth however slow the machine; join the frames with ffmpeg.
8. Describe the reason for the change, the checks you ran with their results, and anything you could not verify.

## Assets

New asset files must be in a shipping format, at most 32 MiB each, and credited in `assets/_meta/credits.<area>.json` with an allowed licence (CC0, MIT, Apache-2.0 or CC-BY). See [Architecture](docs/architecture.md#asset-pipeline). Changes to the kid characters must pass `node tools/chars-sync.mjs`, which runs the character safety checks.

## Security issues

Follow [SECURITY.md](SECURITY.md) instead of publishing details about suspected vulnerabilities in a public issue.
