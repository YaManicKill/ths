# Podcast project ideas

These are proposals for future work.

## Host credits from Notion

McPostProcess already reads the Hosts multi-select. When generating episode
front matter, write the selected display names as a YAML list, for example
`hosts: ["Al", "Codey", "Kev"]`. Keep the author field independent.

Have the statistics generator prefer a non-empty hosts list, then fall back
to the existing description and author inference for older episodes. Keep
the site build independent of Notion. For a historical backfill, match on
season and episode number and review ambiguous matches and differences
from inferred credits before writing changes.

## Publishing workflow

After uploading the final MP3, have McPostProcess verify the object in
Spaces before marking the episode ready. Reuse the content type and byte
count checks from this repository. For scheduled episodes, use the upload
metadata directly because the public feed excludes future releases.

## Game release research

If McPostProcess expands into production planning, move the release date
checker there as a separate utility. Reuse its Notion connection and show
upcoming releases, changed dates, early access exits and potentially
abandoned games alongside links to their Notion records. Keep suggested
changes read-only until someone explicitly accepts them.

If McPostProcess stays focused on recorded episodes, consider a separate
tools repository once more production utilities need a home.

## Finding episodes

Keep the existing search and game tag URLs. Start by distinguishing main
topics from passing mentions on a few busy tag pages. A chronological
view could show how coverage changed from first mention to latest review.
Add artwork and official links where useful. The search index currently
includes only the first 500 characters of page text alongside metadata.
Evaluate full transcript search separately, including its download cost.

## Yearly statistics

Group episodes by publication calendar year, keeping that distinct from
the show's year and season numbering. Reuse the existing statistics
functions for host appearances, host pairings, durations and release gaps.
Check that yearly episode counts sum to the overall count and label the
current year as incomplete while it is in progress.
