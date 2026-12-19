const NOTION_API_BASE_URL = "https://api.notion.com/v1";
const NOTION_API_VERSION = "2025-09-03";
const REQUEST_TIMEOUT_MS = 30_000;
const EPISODE_CODE_PROPERTY_ID = "FDb%7D";

class NotionApiError extends Error {
  constructor(status, code, message) {
    super(`Notion API error (${status})${code ? ` ${code}` : ""}: ${message}`);
    this.name = "NotionApiError";
    this.status = status;
    this.code = code || null;
  }
}

class NotionTransportError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "NotionTransportError";
  }
}

function isNotionUnavailableError(error) {
  return (
    error instanceof NotionTransportError ||
    (error instanceof NotionApiError &&
      (error.status === 429 || error.status >= 500))
  );
}

function resolveNotion(config) {
  const notion = config?.notion || {};
  const apiKey =
    notion.apiKey ||
    process.env.NOTION_TOKEN ||
    process.env.CLAUDE_NOTION_KEY ||
    null;

  if (!apiKey) {
    return null;
  }
  if (
    typeof notion.episodesDatabaseId !== "string" ||
    notion.episodesDatabaseId.trim() === ""
  ) {
    throw new Error(
      'Notion credentials are set but "notion.episodesDatabaseId" is missing.',
    );
  }

  return {
    apiKey,
    episodesDatabaseId: notion.episodesDatabaseId,
  };
}

function parseEpisodeCode(value) {
  const match = /^(\d{1,2})\.(\d{1,2})$/.exec(String(value || "").trim());
  if (!match) {
    return null;
  }

  const seasonNumber = Number(match[1]);
  const episodeNumber = Number(match[2]);
  if (seasonNumber < 1 || episodeNumber < 1) {
    return null;
  }

  return {
    seasonNumber,
    episodeNumber,
    code: `${String(seasonNumber).padStart(2, "0")}-${String(episodeNumber).padStart(2, "0")}`,
  };
}

function findProperty(properties, { id, name, type }) {
  const entries = Object.entries(properties || {});
  const byId = entries.find(([, property]) => property?.id === id);
  if (byId) {
    return byId[1];
  }

  const byName = entries.find(
    ([propertyName, property]) =>
      propertyName === name && property?.type === type,
  );
  return byName?.[1] || null;
}

function readText(property, type) {
  const values = property?.[type];
  if (!Array.isArray(values)) {
    return "";
  }
  return values
    .map((item) => item?.plain_text ?? item?.text?.content ?? "")
    .join("")
    .trim();
}

function parseEpisode(page) {
  const properties = page?.properties || {};
  const codeProperty = findProperty(properties, {
    id: EPISODE_CODE_PROPERTY_ID,
    name: "",
    type: "rich_text",
  });
  const episode = parseEpisodeCode(readText(codeProperty, "rich_text"));
  if (!episode) {
    return null;
  }

  const greenhouseProperty = findProperty(properties, {
    id: "%60CKL",
    name: "Greenhouse",
    type: "checkbox",
  });
  if (greenhouseProperty?.checkbox === true) {
    return null;
  }

  const subjectProperty = findProperty(properties, {
    id: "title",
    name: "Subject",
    type: "title",
  });
  const statusProperty = findProperty(properties, {
    id: "uLSU",
    name: "Status",
    type: "status",
  });
  const releaseDateProperty = findProperty(properties, {
    id: "EPvD",
    name: "Release Date",
    type: "date",
  });
  const recordDateProperty = findProperty(properties, {
    id: "%5Ch%3Bq",
    name: "Record",
    type: "date",
  });
  const hostsProperty = findProperty(properties, {
    id: "%3AOox",
    name: "Hosts",
    type: "multi_select",
  });
  const googleDriveProperty = findProperty(properties, {
    id: "zNHk",
    name: "Google Drive",
    type: "url",
  });
  const zoomProperty = findProperty(properties, {
    id: "Q%3Fzj",
    name: "Zoom Call",
    type: "url",
  });

  return {
    ...episode,
    greenhouse: greenhouseProperty?.checkbox ?? null,
    subject: readText(subjectProperty, "title") || null,
    status:
      statusProperty?.status?.name ??
      statusProperty?.select?.name ??
      null,
    releaseDate: releaseDateProperty?.date?.start ?? null,
    recordDate: recordDateProperty?.date?.start ?? null,
    hosts: Array.isArray(hostsProperty?.multi_select)
      ? hostsProperty.multi_select
          .map((host) => host?.name)
          .filter((name) => typeof name === "string")
      : [],
    googleDriveUrl: googleDriveProperty?.url ?? null,
    zoomUrl: zoomProperty?.url ?? null,
    notionUrl: page.url ?? null,
    pageId: page.id ?? null,
  };
}

async function notionRequest({
  apiKey,
  route,
  method = "GET",
  body,
  fetchImpl,
  baseUrl,
  timeoutMs,
}) {
  let response;
  try {
    response = await fetchImpl(`${baseUrl}${route}`, {
      method,
      headers: {
        authorization: `Bearer ${apiKey}`,
        "notion-version": NOTION_API_VERSION,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error.name === "AbortError" || error.name === "TimeoutError") {
      throw new NotionTransportError(
        `Notion API timed out after ${timeoutMs}ms`,
        {
          cause: error,
        },
      );
    }
    throw new NotionTransportError(
      `Notion API request failed: ${error.message}`,
      { cause: error },
    );
  }

  let responseBody;
  try {
    responseBody = await response.json();
  } catch (error) {
    throw new Error("Notion API returned invalid JSON", { cause: error });
  }

  if (!response.ok) {
    throw new NotionApiError(
      response.status,
      responseBody?.code,
      responseBody?.message || "request rejected",
    );
  }
  if (!responseBody || typeof responseBody !== "object") {
    throw new Error("Notion API returned an invalid response");
  }
  return responseBody;
}

function selectDataSource(database) {
  const sources = database?.data_sources;
  if (!Array.isArray(sources) || sources.length === 0) {
    throw new Error("Notion Episodes database has no data sources");
  }
  if (sources.length === 1) {
    return sources[0];
  }

  const namedSources = sources.filter((source) => source?.name === "Episodes");
  if (namedSources.length === 1) {
    return namedSources[0];
  }
  throw new Error(
    'Notion Episodes database has multiple data sources and no unique source named "Episodes".',
  );
}

async function listNotionEpisodes({
  apiKey,
  episodesDatabaseId,
  fetchImpl = fetch,
  baseUrl = NOTION_API_BASE_URL,
  timeoutMs = REQUEST_TIMEOUT_MS,
}) {
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error("Notion API key is required");
  }
  if (
    typeof episodesDatabaseId !== "string" ||
    !episodesDatabaseId.trim()
  ) {
    throw new Error("Notion Episodes database ID is required");
  }

  const normalizedBaseUrl = baseUrl.replace(/\/+$/, "");
  const database = await notionRequest({
    apiKey,
    route: `/databases/${encodeURIComponent(episodesDatabaseId)}`,
    fetchImpl,
    baseUrl: normalizedBaseUrl,
    timeoutMs,
  });
  const dataSource = selectDataSource(database);
  if (typeof dataSource.id !== "string" || !dataSource.id) {
    throw new Error("Notion Episodes data source has no ID");
  }

  const episodes = [];
  const seenCursors = new Set();
  let startCursor;
  do {
    const result = await notionRequest({
      apiKey,
      route: `/data_sources/${encodeURIComponent(dataSource.id)}/query`,
      method: "POST",
      body: { page_size: 100, ...(startCursor ? { start_cursor: startCursor } : {}) },
      fetchImpl,
      baseUrl: normalizedBaseUrl,
      timeoutMs,
    });
    if (!Array.isArray(result.results)) {
      throw new Error("Notion data source query returned no results array");
    }
    episodes.push(...result.results.map(parseEpisode).filter(Boolean));

    if (!result.has_more) {
      break;
    }
    if (
      typeof result.next_cursor !== "string" ||
      !result.next_cursor ||
      seenCursors.has(result.next_cursor)
    ) {
      throw new Error("Notion data source pagination returned an invalid cursor");
    }
    seenCursors.add(result.next_cursor);
    startCursor = result.next_cursor;
  } while (true);

  return episodes;
}

module.exports = {
  NOTION_API_BASE_URL,
  NOTION_API_VERSION,
  NotionApiError,
  NotionTransportError,
  isNotionUnavailableError,
  listNotionEpisodes,
  parseEpisodeCode,
  resolveNotion,
};
