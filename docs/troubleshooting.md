# Troubleshooting

## The game looks plain and plays synthesized sound

**Symptoms:** boxes and characters look simpler than in the screenshots, and the host's lines are not voiced.

**Check:** the address bar. A page opened from `file://` cannot read the asset files beside it.

**Resolution:** serve the folder over HTTP. Run `npm run serve` and open http://localhost:8787/, or upload `dist/` to a static host with `assets/` next to `index.html`.

## The store is empty on the title screen, or a match waits at its opening shot

**Symptoms:** nobody is on the floor behind the menu, or a match shows "The contestants are on their way", with a percentage, and does not start.

**Check:** the connection. The contestants' models are a 24 MB download on the first visit.

**Resolution:** wait. A match starts by itself when the models arrive, or with simpler characters after 75 seconds, or 20 seconds without any progress. Those are replaced when the models are ready.

## The picture is low detail or the frame rate is poor

**Symptoms:** the game starts on the low tier, or drops a tier during play.

**Check:** Settings, Graphics. Quality `auto` starts on low when the browser reports a software renderer, and steps down when frames run long.

**Resolution:** enable hardware acceleration in the browser and restart it. Then choose a tier by hand in Settings if you want to override `auto`.

## The controller does nothing

**Symptoms:** keyboard and mouse work, but a gamepad is ignored, and Settings says controllers are blocked.

**Check:** whether the game is running inside an embedded viewer or frame. Some block the browser Gamepad API.

**Check too:** the address. Some browsers give controllers only to pages on HTTPS or localhost, so not to a game on http://192.168.1.20:8080.

**Resolution:** open the game in its own browser tab. Press a button on the controller after the page has focus: browsers report a gamepad only after its first input.

## A room will not let me in

**Symptoms:** the right code, and a message instead of the line-up.

- **Too many guesses:** a dozen wrong codes have come from your internet connection, which you may share with others. Wait a minute or two.
- **A lot of rooms:** the same for opening them. Go back into one you have.
- **A newer version:** the page is older than the server. *Reload* gets the new one, and takes you back to the same room.
- **That room is a version behind:** it was opened before the server was updated. Open a new one.

## *Play now* does not find a match

- **The stores are full:** the server has as many rooms as it may have (`ROOMS`, on Node). Try again in a minute.
- **Catch your breath:** a lot of matches have been asked for from your internet connection, which you may share with others. Wait a few seconds.
- **A bot has your cart:** you had not touched the controls for 45 seconds. *Play again* puts you back into the same show if there is room.
- **Only bots:** nobody else is playing in your part of the world just now. Whoever comes takes over from one of them.

## There is no sound

**Symptoms:** silence on the title screen.

**Check:** browsers allow audio only after a user gesture.

**Resolution:** click or press a key on the page. Then check the volume sliders in Settings.

## `npm run selftest` fails with "Cannot find module 'playwright'"

**Symptoms:** the self-test stops before running.

**Check:** Playwright is not listed in `package.json`; the test scripts expect it to be installed separately.

**Resolution:** install Playwright and its Chromium build (`npm install --no-save playwright`, then `npx playwright install chromium`), then rerun the self-test.

## The build fails on an asset

**Symptoms:** `npm run build` stops with a message about a file format, size or licence.

**Check:** the message names the file. Only the formats listed in [Architecture](architecture.md#asset-pipeline) ship, each file must be at most 32 MiB, and every third-party file needs a credits entry with an allowed licence.

**Resolution:** convert the file to a shipping format, or add or correct its entry in `assets/_meta/credits.<area>.json`.

## Getting support

Open an issue at https://github.com/otey247/aisle-riot/issues. For security problems, follow [SECURITY.md](../SECURITY.md) instead.
