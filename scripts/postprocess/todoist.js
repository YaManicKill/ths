const crypto = require("node:crypto");

const TODOIST_API_BASE_URL = "https://api.todoist.com/api/v1";
const REQUEST_TIMEOUT_MS = 30_000;

class TodoistApiError extends Error {
  constructor(status, code, message) {
    super(`Todoist API error (${status})${code ? ` ${code}` : ""}: ${message}`);
    this.name = "TodoistApiError";
    this.status = status;
    this.code = code || null;
  }
}

class TodoistTransportError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "TodoistTransportError";
  }
}

function resolveTodoist(config) {
  const configuredKey =
    typeof config?.todoist?.apiKey === "string"
      ? config.todoist.apiKey.trim()
      : "";
  const environmentKey = String(process.env.TODOIST_API_TOKEN || "").trim();
  const apiKey = configuredKey || environmentKey || null;
  return apiKey ? { apiKey } : null;
}

async function todoistRequest({
  apiKey,
  route,
  method = "GET",
  body,
  rawBody,
  contentType = "application/json",
  fetchImpl = fetch,
  baseUrl = TODOIST_API_BASE_URL,
  timeoutMs = REQUEST_TIMEOUT_MS,
}) {
  let response;
  try {
    response = await fetchImpl(`${baseUrl}${route}`, {
      method,
      headers: {
        authorization: `Bearer ${apiKey}`,
        ...(body || rawBody ? { "content-type": contentType } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      ...(rawBody ? { body: rawBody } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error.name === "AbortError" || error.name === "TimeoutError") {
      throw new TodoistTransportError(
        `Todoist API timed out after ${timeoutMs}ms`,
        { cause: error },
      );
    }
    throw new TodoistTransportError(
      `Todoist API request failed: ${error.message}`,
      { cause: error },
    );
  }

  if (response.status === 204) {
    if (!response.ok) {
      throw new TodoistApiError(response.status, null, "request rejected");
    }
    return null;
  }

  let responseBody;
  try {
    responseBody = await response.json();
  } catch (error) {
    throw new Error("Todoist API returned invalid JSON", { cause: error });
  }

  if (!response.ok) {
    throw new TodoistApiError(
      response.status,
      responseBody?.error_code || responseBody?.error_tag,
      responseBody?.error || responseBody?.message || "request rejected",
    );
  }
  if (!responseBody || typeof responseBody !== "object") {
    throw new Error("Todoist API returned an invalid response");
  }
  return responseBody;
}

function createTodoistClient({ apiKey, fetchImpl, baseUrl, timeoutMs }) {
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error("Todoist API token is required");
  }
  const request = (options) =>
    todoistRequest({
      apiKey,
      fetchImpl,
      baseUrl,
      timeoutMs,
      ...options,
    });

  return {
    createProject(name, parentProjectId) {
      return request({
        route: "/projects",
        method: "POST",
        body: {
          name,
          ...(parentProjectId ? { parent_id: parentProjectId } : {}),
        },
      });
    },
    createSection(projectId, name) {
      return request({
        route: "/sections",
        method: "POST",
        body: { project_id: projectId, name },
      });
    },
    createTask(task) {
      return request({
        route: "/tasks",
        method: "POST",
        body: task,
      });
    },
    updateTask(taskId, patch) {
      return request({
        route: `/tasks/${encodeURIComponent(taskId)}`,
        method: "POST",
        body: patch,
      });
    },
    async clearTaskDueDate(taskId) {
      const uuid = crypto.randomUUID();
      const commands = [
        {
          type: "item_update",
          uuid,
          args: { id: taskId, due: null },
        },
      ];
      const response = await request({
        route: "/sync",
        method: "POST",
        rawBody: new URLSearchParams({
          commands: JSON.stringify(commands),
        }).toString(),
        contentType: "application/x-www-form-urlencoded",
      });
      if (response.sync_status?.[uuid] !== "ok") {
        const status = response.sync_status?.[uuid];
        throw new Error(
          `Todoist could not clear the due date for task ${taskId}: ${JSON.stringify(status ?? "no sync status")}`,
        );
      }
      return response;
    },
    deleteProject(projectId) {
      return request({
        route: `/projects/${encodeURIComponent(projectId)}`,
        method: "DELETE",
      });
    },
  };
}

module.exports = {
  REQUEST_TIMEOUT_MS,
  TODOIST_API_BASE_URL,
  TodoistApiError,
  TodoistTransportError,
  createTodoistClient,
  resolveTodoist,
  todoistRequest,
};
