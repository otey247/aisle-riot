# Security policy

## Supported versions

Only the latest commit on `main` is supported. There are no tagged releases or backported fixes.

## Reporting vulnerabilities

Contact the maintainer privately through their GitHub profile, [@otey247](https://github.com/otey247), and ask for a private channel before sharing details. Describe the affected file or behaviour and how to reproduce it.

Do not put exploit details, personal information or secrets in a public issue.

## Security model

- **No accounts.** Alone, the game is a static page: no login, no backend. Playing online needs a server (`src/server`), which somebody has to run ([Deployment](docs/deployment.md#rooms)).
- **A room is unlisted, not locked.** Whoever has its code can come in. A code is one of about four million, picked at random. The server believes nothing a player sends: only the commands a player can give, no more than 60 a second, and anything else ends the connection. One address can open six rooms at once and try twelve wrong codes, and then one more every 30 and 15 seconds. It can ask for a match twenty times, then one every five seconds, and no more than four people from one address are in the same match between strangers.
- **Strangers are told no more than their screen could show.** In a match between strangers the server leaves out where somebody is who could not be seen, and believes what a page says of its own screen only as far as its connection accounts for it.
- **Little outbound data.** The page fetches its own asset files from the same origin, and asks the same origin whether there are rooms. In a room it sends button presses, the contestant picked, how the cart and outfit look, and a random token for that room, to that server and nobody else. When a match ends it also says how it ran: pictures a second, pauses, and how often what it showed had to be put right. The server writes one line per match with that in it, and nothing about who played. There is no other analytics or telemetry, and no personal data. The square code is made in the page, so the link to a private room is not given to another website.
- **Local storage only.** Settings and progress are saved as JSON in the browser's `localStorage` (`aisle-riot.settings`, `aisle-riot.profile`), and so is a random token for the last room, so that a closed page can get its place back. They hold no personal data, and malformed entries are replaced by defaults.
- **Saved rooms.** A server keeps its open rooms on disk (`SAVES`) or in Cloudflare's storage until they close. They hold the tokens that give people their places back, so the files are readable only by the user the server runs as. Addresses are never written to them or to the log.
- **Bundled code.** Third-party code is limited to three.js, bundled at build time. Fonts come from Fontsource. Dependency versions are pinned in `package-lock.json`.
- **Asset provenance.** Every third-party asset file is credited with an allowed licence, and the build fails on unknown licences.

See [Configuration](docs/configuration.md) for settings and saved data.
