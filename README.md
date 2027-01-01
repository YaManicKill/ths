# The Harvest Season

Hugo builds [The Harvest Season](https://harvestseason.club/) and its
[podcast feed](https://harvestseason.club/index.xml) from the episode files in
`content/episode/`.

## Local development

Use Node.js 24 or newer. The preferred version is in `.node-version`.

1. Run `npm ci` to install dependencies and set up the Git hooks.
2. Run `npm run dev` and open http://localhost:1313/.
3. Edit the episode Markdown and any accompanying transcript or chapter files.

The dev server and production build regenerate episode statistics on startup.
Restart the dev server to refresh statistics after changing episode metadata.

## Before publishing an episode

1. Upload the final MP3 to DigitalOcean Spaces.
2. Check the episode front matter. Keep the GUID stable across edits. Set
   `podcast` to the object path, `podcast_bytes` to the exact file size in bytes
   and `podcast_duration` to `HH:MM:SS` or `MM:SS`.
3. Run `npm run check:publish -- ths-12-26`, replacing the example with the
   episode GUID. Without a GUID the command checks the first item in the feed.
   Drafts and future episodes excluded by Hugo cannot be checked this way.

The command builds the site, validates the feed and sends a HEAD request
directly to storage. It checks for HTTP 200, an audio/mpeg content type and
the expected byte count. It skips analytics redirects and does not download
or decode the audio.

## Build and test

- `npm run build` replaces `public/` and validates the generated RSS XML,
  episode titles, GUIDs, dates, episode numbers, durations and MP3 enclosures.
  The pre-commit hook runs this build without contacting audio storage.
- `npm test` runs statistics and feed tests, including simulated upload checks.
- `npm run host-counts` and `npm run top-durations` report archive statistics.

See [project ideas](docs/ideas.md) for proposed improvements.

### Player regression tests

Run `npm run test:player` with Google Chrome installed. This builds the site
and uses Playwright to exercise the episode controls with a simulated clock and a
short silent audio fixture for testing failure and retry. The tests block
external downloads. Run `npm test` for the browser-independent tests.
