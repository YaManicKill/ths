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

## Completed Tickets

- **Ticket 1 — Notion Client & Configuration (Read-Only) [Complete]:** Added
  the read-only Notion client, configuration and credential fallbacks,
  data-source querying, episode parsing, and focused tests.
- **Ticket 2 — Source the Episode Picker from Notion [Complete]:** Made Notion
  authoritative for planned THS episodes, combined Notion records with local
  Drive/repository state, retained fallback behavior and cache handling, and
  updated picker status.
- **Ticket 3 — Add the Prep Tab & Select Unrecorded Episodes [Complete]:** Added
  the Prep tab, decoupled episode selection from source audio/transcripts,
  and added Notion episode context with lifecycle-aware tab behavior.
- **Ticket 4 — Create a Local Drive-Synced Episode Folder [Complete]:** Added
  the local folder creation API and Prep UI action, including validation,
  sanitization, duplicate protection, and tests.

## Later Tickets [Not Started]

- **Ticket 5 — Todoist project & relative-date tasks [Not Started - Needs Requirements]:**
  Create a Todoist project and tasks with due dates computed relative to the
  `Record` and `Release Date`.
- **Ticket 6 — Share Drive folder & write its link to Notion [Not Started]:** Use
  Drive API to share the folder with co-hosts and write its URL to Notion's
  `Google Drive` property. Requires Drive OAuth/permissions and read/write
  Notion access.
- **Ticket 7 — Add existing news items to Notion shownotes [Not Started]:**
  Populate the episode page's Game News / shownotes template. Requires
  read/write Notion access.
- **Ticket 8 — Planning Board integration [Not Started]:** View/promote
  `Suggestion` and `Unplanned` records to `Planned`, with inferred `SS.EE`
  codes and Wednesday dates. Requires read/write Notion access.

Tickets 6–8 are separate write integrations and should be scoped and reviewed
before implementation. Ticket 5 also needs its task names and relative-date
rules specified before it is implemented.
