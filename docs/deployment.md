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

## Rollback and recovery

A release is a set of static files. To roll back, upload the previous `dist/` folder. Players' saved settings and progress live in their own browsers and are not affected by a redeploy.
