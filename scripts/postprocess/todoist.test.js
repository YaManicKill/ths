const assert = require("node:assert/strict");
const {
  TodoistApiError,
  createTodoistClient,
  resolveTodoist,
  todoistRequest,
} = require("./todoist");

assert.deepEqual(resolveTodoist({ todoist: { apiKey: "local-key" } }), {
  apiKey: "local-key",
});
assert.equal(resolveTodoist({ todoist: {} }), null);

const originalToken = process.env.TODOIST_API_TOKEN;
process.env.TODOIST_API_TOKEN = "environment-key";
assert.deepEqual(resolveTodoist({ todoist: {} }), {
  apiKey: "environment-key",
});
if (originalToken === undefined) {
  delete process.env.TODOIST_API_TOKEN;
} else {
  process.env.TODOIST_API_TOKEN = originalToken;
}

async function main() {
  const requests = [];
  const client = createTodoistClient({
    apiKey: "test-token",
    baseUrl: "https://todoist.test/api/v1",
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: "created-id", url: "https://todoist.com/p" }),
      };
    },
  });

  await client.createProject(
    "THS 13-03 - Topic",
    "6CrfwXmjv5WhFGrw",
  );
  await client.createSection("project/id", "Pre-production");
  await client.createTask({
    content: "Record episode",
    project_id: "project/id",
    due_date: "2026-12-19",
  });
  await client.updateTask("task/id", { due_date: null });
  await client.deleteProject("project/id");

  assert.deepEqual(
    requests.map(({ url, options }) => [url, options.method]),
    [
      ["https://todoist.test/api/v1/projects", "POST"],
      ["https://todoist.test/api/v1/sections", "POST"],
      ["https://todoist.test/api/v1/tasks", "POST"],
      ["https://todoist.test/api/v1/tasks/task%2Fid", "POST"],
      ["https://todoist.test/api/v1/projects/project%2Fid", "DELETE"],
    ],
  );
  assert.equal(
    requests[0].options.headers.authorization,
    "Bearer test-token",
  );
  assert.deepEqual(JSON.parse(requests[0].options.body), {
    name: "THS 13-03 - Topic",
    parent_id: "6CrfwXmjv5WhFGrw",
  });
  assert.deepEqual(JSON.parse(requests[2].options.body), {
    content: "Record episode",
    project_id: "project/id",
    due_date: "2026-12-19",
  });

  let syncCommand;
  const syncClient = createTodoistClient({
    apiKey: "test-token",
    baseUrl: "https://todoist.test/api/v1",
    fetchImpl: async (url, options) => {
      assert.equal(url, "https://todoist.test/api/v1/sync");
      assert.equal(
        options.headers["content-type"],
        "application/x-www-form-urlencoded",
      );
      syncCommand = JSON.parse(new URLSearchParams(options.body).get("commands"))[0];
      return {
        ok: true,
        status: 200,
        json: async () => ({ sync_status: { [syncCommand.uuid]: "ok" } }),
      };
    },
  });
  await syncClient.clearTaskDueDate("task-1");
  assert.equal(syncCommand.type, "item_update");
  assert.deepEqual(syncCommand.args, { id: "task-1", due: null });

  await assert.rejects(
    todoistRequest({
      apiKey: "test-token",
      route: "/projects",
      baseUrl: "https://todoist.test/api/v1",
      fetchImpl: async () => ({
        ok: false,
        status: 401,
        json: async () => ({ error: "unauthorized", error_code: 3 }),
      }),
    }),
    (error) =>
      error instanceof TodoistApiError &&
      error.status === 401 &&
      error.message.includes("unauthorized"),
  );

  await client.deleteProject("empty");
  const noContentClient = createTodoistClient({
    apiKey: "test-token",
    fetchImpl: async () => ({ ok: true, status: 204 }),
  });
  assert.equal(await noContentClient.deleteProject("empty"), null);

  console.log("Todoist API client tests passed");
}

main().catch((error) => {
  console.error("Todoist API client tests failed:", error.message);
  process.exitCode = 1;
});
