# Security policy

## Supported versions

Only the latest commit on `main` is supported. There are no tagged releases or backported fixes.

## Reporting vulnerabilities

Contact the maintainer privately through their GitHub profile, [@otey247](https://github.com/otey247), and ask for a private channel before sharing details. Describe the affected file or behaviour and how to reproduce it.

Do not put exploit details, personal information or secrets in a public issue.

## Security model

- **No server, no accounts.** The game is a static page. It has no login, no backend and no online play. `src/server` is the start of a multiplayer server that the game does not connect to yet. Whoever runs it should know that it takes connections from anybody who has a room's code and has no limit yet on how many rooms one person opens.
- **No outbound data.** The page fetches only its own asset files from the same origin. It sends no analytics, telemetry or personal data anywhere.
- **Local storage only.** Settings and progress are saved as JSON in the browser's `localStorage` (`aisle-riot.settings`, `aisle-riot.profile`). They hold no personal data, and malformed entries are replaced by defaults.
- **Bundled code.** Third-party code is limited to three.js, bundled at build time. Fonts come from Fontsource. Dependency versions are pinned in `package-lock.json`.
- **Asset provenance.** Every third-party asset file is credited with an allowed licence, and the build fails on unknown licences.

See [Configuration](docs/configuration.md) for settings and saved data.
