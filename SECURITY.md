# Security policy

## Supported versions

Only the latest commit on `main` is supported. There are no tagged releases or backported fixes.

## Reporting vulnerabilities

Contact the maintainer privately through their GitHub profile, [@otey247](https://github.com/otey247), and ask for a private channel before sharing details. Describe the affected file or behaviour and how to reproduce it.

Do not put exploit details, personal information or secrets in a public issue.

## Security model

- **No accounts.** Alone, the game is a static page: no login, no backend. Playing with friends needs a server (`src/server`), which somebody has to run ([Deployment](docs/deployment.md#rooms)).
- **A room is unlisted, not locked.** Whoever has its code can come in. A code is one of about four million, picked at random. The server believes nothing a player sends: only the commands a player can give, no more than 60 a second, and anything else ends the connection. It has no limit yet on how many rooms one person opens or how many codes they try; that is step 8 of the [multiplayer plan](docs/multiplayer-plan.md).
- **Little outbound data.** The page fetches its own asset files from the same origin, and asks the same origin whether there are rooms. In a room it sends button presses, the contestant picked, how the cart and outfit look, and a random token for that room, to that server and nobody else. It sends no analytics, telemetry or personal data anywhere. The square code is made in the page, so the link to a private room is not given to another website.
- **Local storage only.** Settings and progress are saved as JSON in the browser's `localStorage` (`aisle-riot.settings`, `aisle-riot.profile`), and so is a random token for the last room, so that a closed page can get its place back. They hold no personal data, and malformed entries are replaced by defaults.
- **Bundled code.** Third-party code is limited to three.js, bundled at build time. Fonts come from Fontsource. Dependency versions are pinned in `package-lock.json`.
- **Asset provenance.** Every third-party asset file is credited with an allowed licence, and the build fails on unknown licences.

See [Configuration](docs/configuration.md) for settings and saved data.
