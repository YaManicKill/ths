# Pre-Record & Notion Integration Plan

This plan brings upcoming episode preparation into the post-processing app using
Notion as the episode list, while keeping existing post-processing behavior for
episodes with source files.

## Confirmed Design Decisions

- **Notion API:** Pin requests to API version `2025-09-03`. Resolve the Episodes
  data source ID from the configured database's metadata, then query that data
  source. Do not rely on the deprecated database query endpoint.
- **Credentials and configuration:** Keep `notion.apiKey` in
  `postprocess.config.local.json` or read it from `NOTION_TOKEN` /
  `CLAUDE_NOTION_KEY`. Never commit a token. Deep-merge the `notion` config
  section so local credentials do not replace the committed database ID.
- **Episode identity:** Use normalized `SS-EE` codes, not local file paths, as
  the identity shared between Notion, the picker, and local episode assets.
- **Release dates:** Interpret date-only Notion release dates using the
  configured `timezone` (currently `Europe/London`). Treat dates before today
  as released; a date-only episode dated today remains upcoming because Notion
  does not specify a release time. Include the latest past release date, all
  dates today or later, and all episodes tied on that latest past date. Keep
  records with no release date visible at the end of the picker; they do not
  determine the latest released episode.
- **Fallback behavior:** Missing credentials or a transient Notion/network
  outage may fall back to the existing Drive-folder listing, with a visible
  warning. Authentication/permission errors, invalid configuration, and
  unexpected Notion schemas must be reported rather than silently treated as
  outages.
- **Folder creation:** Tickets 2–4 create a directory inside the configured,
  locally synced Google Drive root only. They do not create or share a remote
  Drive folder and do not write a URL to Notion. The UI must describe this
  accurately; remote Drive and Notion writes are deferred to Ticket 6.

## Findings from the Notion Episodes Database

The Episodes database (`1f42ea66d5db43e6acbbfa69285a6888`) has these properties:

- `Subject` (`title`): Working topic / episode name.
- Unnamed `rich_text` property (id `FDb%7D`): Episode code in `SS.EE` format.
  Older seasons may be unpadded (for example `8.23`).
- `Status` (`status`): `Suggestion`, `Unplanned`, `Planned`, or `Done`.
  Released THS episodes may remain `Planned`.
- `Greenhouse` (`checkbox`): `true` for Patreon bonus episodes; `false` for THS.
- `Release Date` (`date`): Scheduled or actual publish date.
- `Record` (`date`): Optional recording date.
- `Hosts` (`multi_select`), `Google Drive` (`url`), and `Zoom Call` (`url`).

An episode page can contain a pre-record checklist and sections such as Intro,
What have we been up to, Game News, Main Topic, and Outro. Page-body integration
is not part of the initial read-only client.

## Ticket 1: Notion Client & Configuration (Read-Only)

**Goal:** Add a clean, tested Notion client without changing existing UI behavior.

- Add `notion.episodesDatabaseId` to `postprocess.config.json`.
- Support `notion.apiKey` in the local config, with `NOTION_TOKEN` and
  `CLAUDE_NOTION_KEY` environment fallbacks.
- Deep-merge `notion` in `scripts/postprocess/config.js`; preserve both the
  committed database ID and the local/environment credential.
- Add `scripts/postprocess/notion.js` using built-in `fetch`, following the
  existing `spaces.js` / `buffer.js` conventions:
  - Send the pinned Notion API version.
  - Resolve the data source from database metadata and query that data source.
  - Handle pagination.
  - Exclude `Greenhouse === true` and records without a valid `SS.EE` code.
  - Parse the code into normalized `SS-EE`, `seasonNumber`, and
    `episodeNumber`; also return `subject`, `status`, `releaseDate`,
    `recordDate`, `hosts`, `googleDriveUrl`, `zoomUrl`, `notionUrl`, and
    `pageId`.
- Add focused tests in `scripts/postprocess/notion.test.js` for data-source
  resolution, pagination, Greenhouse filtering, unpadded codes (`8.23` becomes
  `08-23`), missing properties, and API errors.

## Ticket 2: Source the Episode Picker from Notion

**Goal:** Make Notion authoritative for the picker and enrich its records with
local Google Drive / repository state.

- Update `GET /api/episode-list` in `scripts/postprocess/web/server.js`:
  - Use THS records with `Greenhouse === false`, a valid episode code, and
    `Status === "Planned"`.
  - Apply the release-date rule above using the configured timezone; do not
    include older past archive rows.
  - Match by `SS-EE` against local `episodesRoot` folders and their MP3,
    `.md`, and `.vtt` files, plus `content/episode/.../index.md` and
    `postprocess-state.json`.
  - If credentials are absent or Notion is temporarily unavailable, use
    `listEpisodeSourceFolders` and include a user-visible warning/note.
  - Do not hide authentication, configuration, or schema errors behind fallback.
- Compute picker status across the lifecycle:
  - Future/unrecorded, no folder: `Not prepped` / `No folder yet`.
  - Folder exists but source files are absent: `No files yet` / `Missing: ...`.
  - Source files ready: preserve existing `Not started`, `In progress`,
    `Generated`, `Done`, and `Live - missing: ...` behavior.
- Update `renderEpisodePicker()` in `scripts/postprocess/web/public/app.js` to
  display Notion entries even when no Drive folder exists.
- Cache the last successful Notion list in browser storage, render it immediately,
  and refresh it in the background. If there is no cached list, show the currently
  preselected episode while Notion loads; do not replace a full cache with a
  Drive-only fallback.

## Ticket 3: Add the Prep Tab & Select Unrecorded Episodes

**Goal:** Let a user select any listed Notion episode and see its preparation
context before local audio exists.

- Add a `Prep` tab (`Prep` | `Generation` | `Clips` | `Social` | `Publish`) in
  `scripts/postprocess/web/public/index.html` and wire tab switching in `app.js`.
- Decouple selection from `mp3Path`:
  - Store the Notion episode code, subject, release date, record date, hosts,
    Notion URL, and Drive-folder status in `currentEpisode`.
  - Allow selection without MP3 or transcript paths.
  - Enable `Generation`, `Clips`, `Social`, and `Publish` only when the audio
    and both transcripts exist.
  - Default to `Prep` for unrecorded episodes and `Generation` when source
    files are ready.
- Render the episode details and a link to its Notion page in `Prep`.

## Ticket 4: Create a Local Drive-Synced Episode Folder

**Goal:** Create `<episodesRoot>/<SS-EE> - <Subject>/Recordings/` from `Prep`.

- Add `POST /api/prep/create-drive-folder` in
  `scripts/postprocess/web/server.js`:
  - Validate the `SS-EE` code and subject.
  - Sanitize filesystem-unsafe characters and reject names that become empty
    or unsafe.
  - Check for an existing folder with that episode code before creating
    anything; do not create a duplicate.
  - Create the episode folder and `Recordings/`, then return the local path.
- Add a clearly labeled **Create Google Drive Sync Folder** button and show the
  path in `Prep`; refresh the picker after creation.
- Add tests for creation, sanitization, invalid/empty names, and duplicate-code
  protection.

## Later Tickets

- **Ticket 5 — Todoist project & relative-date tasks:** Create a Todoist project
  and tasks with due dates computed relative to the `Record` and `Release Date`.
- **Ticket 6 — Share Drive folder & write its link to Notion:** Use Drive API to
  share the folder with co-hosts and write its URL to Notion's `Google Drive`
  property. Requires Drive OAuth/permissions and read/write Notion access.
- **Ticket 7 — Add existing news items to Notion shownotes:** Populate the
  episode page's Game News / shownotes template. Requires read/write Notion
  access.
- **Ticket 8 — Planning Board integration:** View/promote `Suggestion` and
  `Unplanned` records to `Planned`, with inferred `SS.EE` codes and Wednesday
  dates. Requires read/write Notion access.

Tickets 6–8 are separate write integrations and should be scoped and reviewed
before implementation. Ticket 5 also needs its task names and relative-date
rules specified before it is implemented.
