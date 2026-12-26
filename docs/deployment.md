# Deployment

## Supported targets

Any static file host that serves the `dist/` folder over HTTP or HTTPS: a web server, object storage with static hosting, or GitHub Pages. No server-side code, database or environment configuration is needed.

The page alone (`dist/index.html`) is a complete game. With `dist/assets/` beside it, served from the same origin, it adds the textures, models, recorded audio and voice.

## Build and release

```bash
npm ci
npm run build
```

The build writes:

- `dist/index.html`: one self-contained page (about 2.2 MiB) with scripts, styles and fonts inlined.
- `dist/assets/`: the asset files (226 files, about 75 MiB) and `manifest.json`, which lists every file with its size and load group.

Upload the whole `dist/` folder, keeping `index.html` and `assets/` side by side. To check a build locally first, run `npm run serve` and open http://localhost:8787/.

There is no automated release pipeline. Versions are not tagged.

## Configuration and hosting requirements

- Serve `.webp`, `.gltf`, `.json` and `.mp3` files with their standard content types. Compression (gzip or Brotli) helps the `.gltf` and `.json` files most.
- Host limits matter: the largest single asset is under 32 MiB (the build enforces this), and the folder is about 75 MiB.
- The page needs no special headers. It does not use cross-origin isolation, service workers or cookies.

## Rooms

To play with friends, the game has to be served by something that also has rooms; then *Play online* is on the title. Everywhere else the game is for one player, and nothing is missing from it. This is new: the [plan](multiplayer-plan.md) says what has been tried and what has not.

**On your own machine or server:** `npm run rooms` builds the game and serves it with rooms on http://localhost:8080 ([settings](configuration.md#the-server-for-rooms)). Others on the same network can play at your machine's address on it, such as http://192.168.1.20:8080: open the game there yourself too, so that the link and the square code in the line-up work for them. Browsers may keep controllers from a page that is neither HTTPS nor localhost (Firefox does), so for an evening with controllers use a web address with a certificate. Told to stop (Ctrl+C, or `SIGTERM`), it opens no more rooms and leaves when the last match is over, or after half an hour. Put a proxy with a certificate in front of it: a page served over HTTPS can only use secure WebSockets.

**On Cloudflare:** `npm run rooms:cloudflare` runs it in Cloudflare's own runtime on your machine and needs no account. `npm run deploy` puts it on an account: sign in first with `npx wrangler login`, or set `CLOUDFLARE_API_TOKEN`. `wrangler.jsonc` says what is deployed: the files in `dist/`, and one Durable Object for each room.

To see whether a server keeps up, have sixteen scripted players finish both modes on it:

```bash
npm run room-node
node out/room-live.cjs https://aisle-riot.example.workers.dev
```

The first command builds the scripted players, and tries them on this machine. The second, with the address of your own server, plays at the speed of life and takes about ten minutes. It reports whether every screen had the same result, how evenly the updates came in, and how long a message takes to get there and back.

## Rollback and recovery

A release is a set of static files. To roll back, upload the previous `dist/` folder. Players' saved settings and progress live in their own browsers and are not affected by a redeploy.
