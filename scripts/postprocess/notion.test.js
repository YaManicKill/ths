const test = require("node:test");
const assert = require("node:assert/strict");
const {
  listNotionEpisodes,
  parseEpisodeCode,
  resolveNotion,
} = require("./notion");

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function page({
  code = "12.23",
  greenhouse = false,
  properties = {},
} = {}) {
  return {
    id: "page-id",
    url: "https://notion.example/page-id",
    properties: {
      "": {
        id: "FDb%7D",
        type: "rich_text",
        rich_text: [{ plain_text: code }],
      },
      Greenhouse: {
        id: "%60CKL",
        type: "checkbox",
        checkbox: greenhouse,
      },
      Subject: {
        id: "title",
        type: "title",
        title: [{ plain_text: "Episode subject" }],
      },
      Status: {
        id: "uLSU",
        type: "status",
        status: { name: "Planned" },
      },
      "Release Date": {
        id: "EPvD",
        type: "date",
        date: { start: "2026-12-23" },
      },
      Record: {
        id: "%5Ch%3Bq",
        type: "date",
        date: { start: "2026-12-20" },
      },
      Hosts: {
        id: "%3AOox",
        type: "multi_select",
        multi_select: [{ name: "Al" }, { name: "Chelsea" }],
      },
      "Google Drive": {
        id: "zNHk",
        type: "url",
        url: "https://drive.example/folder",
      },
      "Zoom Call": {
        id: "Q%3Fzj",
        type: "url",
        url: "https://zoom.example/meeting",
      },
      ...properties,
    },
  };
}

test("parseEpisodeCode normalizes unpadded codes and rejects invalid values", () => {
  assert.deepEqual(parseEpisodeCode("8.23"), {
    seasonNumber: 8,
    episodeNumber: 23,
    code: "08-23",
  });
  assert.equal(parseEpisodeCode("0.01"), null);
  assert.equal(parseEpisodeCode("Pre-Doomsday"), null);
});

test("resolveNotion prefers configured credentials and supports environment fallbacks", () => {
  const previousNotionToken = process.env.NOTION_TOKEN;
  const previousClaudeKey = process.env.CLAUDE_NOTION_KEY;
  try {
    delete process.env.NOTION_TOKEN;
    process.env.CLAUDE_NOTION_KEY = "from-env";
    assert.deepEqual(
      resolveNotion({ notion: { episodesDatabaseId: "db" } }),
      { apiKey: "from-env", episodesDatabaseId: "db" },
    );
    process.env.NOTION_TOKEN = "preferred-env";
    assert.equal(
      resolveNotion({ notion: { episodesDatabaseId: "db" } }).apiKey,
      "preferred-env",
    );
    assert.equal(
      resolveNotion({
        notion: { apiKey: "configured", episodesDatabaseId: "db" },
      }).apiKey,
      "configured",
    );
    delete process.env.NOTION_TOKEN;
    delete process.env.CLAUDE_NOTION_KEY;
    assert.equal(resolveNotion({ notion: { episodesDatabaseId: "db" } }), null);
    assert.throws(
      () => resolveNotion({ notion: { apiKey: "key" } }),
      /episodesDatabaseId/,
    );
  } finally {
    if (previousNotionToken === undefined) {
      delete process.env.NOTION_TOKEN;
    } else {
      process.env.NOTION_TOKEN = previousNotionToken;
    }
    if (previousClaudeKey === undefined) {
      delete process.env.CLAUDE_NOTION_KEY;
    } else {
      process.env.CLAUDE_NOTION_KEY = previousClaudeKey;
    }
  }
});

test("listNotionEpisodes resolves the data source and paginates results", async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith("/databases/episodes-db")) {
      return response({
        data_sources: [{ id: "source-id", name: "Episodes" }],
      });
    }

    const body = JSON.parse(options.body);
    if (!body.start_cursor) {
      return response({
        results: [page({ code: "8.23" }), page({ code: "12.24", greenhouse: true })],
        has_more: true,
        next_cursor: "cursor-2",
      });
    }
    return response({
      results: [page({ code: "invalid" }), page({ code: "13.01" })],
      has_more: false,
      next_cursor: null,
    });
  };

  const episodes = await listNotionEpisodes({
    apiKey: "test-key",
    episodesDatabaseId: "episodes-db",
    fetchImpl,
  });

  assert.equal(requests.length, 3);
  assert.equal(requests[0].options.headers.authorization, "Bearer test-key");
  assert.equal(requests[0].options.headers["notion-version"], "2025-09-03");
  assert.equal(
    requests[1].url,
    "https://api.notion.com/v1/data_sources/source-id/query",
  );
  assert.deepEqual(episodes, [
    {
      seasonNumber: 8,
      episodeNumber: 23,
      code: "08-23",
      greenhouse: false,
      subject: "Episode subject",
      status: "Planned",
      releaseDate: "2026-12-23",
      recordDate: "2026-12-20",
      hosts: ["Al", "Chelsea"],
      googleDriveUrl: "https://drive.example/folder",
      zoomUrl: "https://zoom.example/meeting",
      notionUrl: "https://notion.example/page-id",
      pageId: "page-id",
    },
    {
      seasonNumber: 13,
      episodeNumber: 1,
      code: "13-01",
      greenhouse: false,
      subject: "Episode subject",
      status: "Planned",
      releaseDate: "2026-12-23",
      recordDate: "2026-12-20",
      hosts: ["Al", "Chelsea"],
      googleDriveUrl: "https://drive.example/folder",
      zoomUrl: "https://zoom.example/meeting",
      notionUrl: "https://notion.example/page-id",
      pageId: "page-id",
    },
  ]);
});

test("missing optional properties are returned as empty values", async () => {
  const fetchImpl = async (url) =>
    url.endsWith("/databases/db")
      ? response({ data_sources: [{ id: "source", name: "Episodes" }] })
      : response({
          results: [
            page({
              properties: {
                Subject: undefined,
                Status: undefined,
                "Release Date": undefined,
                Record: undefined,
                Hosts: undefined,
                "Google Drive": undefined,
                "Zoom Call": undefined,
              },
            }),
          ],
          has_more: false,
        });

  const [episode] = await listNotionEpisodes({
    apiKey: "key",
    episodesDatabaseId: "db",
    fetchImpl,
  });
  assert.equal(episode.subject, null);
  assert.equal(episode.status, null);
  assert.equal(episode.releaseDate, null);
  assert.equal(episode.recordDate, null);
  assert.deepEqual(episode.hosts, []);
  assert.equal(episode.googleDriveUrl, null);
  assert.equal(episode.zoomUrl, null);
});

test("ambiguous data sources and Notion API errors fail explicitly", async () => {
  await assert.rejects(
    listNotionEpisodes({
      apiKey: "key",
      episodesDatabaseId: "db",
      fetchImpl: async () =>
        response({
          data_sources: [
            { id: "one", name: "Other" },
            { id: "two", name: "Also Other" },
          ],
        }),
    }),
    /multiple data sources/,
  );
  await assert.rejects(
    listNotionEpisodes({
      apiKey: "key",
      episodesDatabaseId: "db",
      fetchImpl: async () =>
        response({ code: "unauthorized", message: "Unauthorized" }, 401),
    }),
    /Notion API error \(401\) unauthorized/,
  );
});
