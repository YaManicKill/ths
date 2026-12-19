const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startServer } = require("./server");
const { TODOIST_PROJECTS_PATH } = require("../todoist-planner");

async function main() {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ths-todoist-server-"));
  fs.mkdirSync(path.join(repoRoot, "scripts", "postprocess"), {
    recursive: true,
  });
  fs.copyFileSync(
    path.join(__dirname, "..", "todoist-template.json"),
    path.join(repoRoot, "scripts", "postprocess", "todoist-template.json"),
  );
  fs.writeFileSync(
    path.join(repoRoot, "postprocess.config.json"),
    JSON.stringify({
      outputRoot: "content/episode",
      episodesRoot: path.join(repoRoot, "Drive", "Episodes"),
      timezone: "Europe/London",
      notion: { episodesDatabaseId: "test-database" },
    }),
  );
  fs.writeFileSync(
    path.join(repoRoot, "postprocess.config.local.json"),
    JSON.stringify({
      notion: { apiKey: "notion-test-key" },
      todoist: { apiKey: "todoist-test-key" },
    }),
  );

  let notionEpisodes = [
    {
      code: "13-03",
      subject: "A useful conversation",
      status: "Planned",
      releaseDate: "2026-12-18",
      recordDate: null,
    },
  ];
  const apiCalls = {
    projects: [],
    sections: [],
    tasks: [],
    updates: [],
    clears: [],
    deletes: [],
  };
  const server = startServer({
    port: 0,
    lockPath: path.join(repoRoot, "test-server.lock"),
    repoRoot,
    listNotionEpisodesImpl: async () => notionEpisodes,
    createTodoistClientImpl: () => ({
      async createProject(name, parentProjectId) {
        apiCalls.projects.push({ name, parentProjectId });
        return { id: "project-1", url: "https://todoist.com/p/project-1" };
      },
      async createSection(projectId, name) {
        apiCalls.sections.push({ projectId, name });
        return { id: `section-${apiCalls.sections.length + 1}` };
      },
      async createTask(task) {
        apiCalls.tasks.push(task);
        return { id: `task-${apiCalls.tasks.length + 1}` };
      },
      async updateTask(taskId, patch) {
        apiCalls.updates.push({ taskId, patch });
      },
      async clearTaskDueDate(taskId) {
        apiCalls.clears.push(taskId);
      },
      async deleteProject(projectId) {
        apiCalls.deletes.push(projectId);
      },
    }),
  });

  try {
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });

    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    async function request(route, { method = "GET", payload } = {}) {
      const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: payload ? { "content-type": "application/json" } : {},
        body: payload ? JSON.stringify(payload) : undefined,
      });
      return { status: response.status, body: await response.json() };
    }

    const status = await request("/api/prep/todoist?code=13-03");
    assert.equal(status.status, 200);
    assert.equal(status.body.configured, true);
    assert.equal(status.body.project, null);

    notionEpisodes = [{ ...notionEpisodes[0], releaseDate: null }];
    const missingRelease = await request("/api/prep/todoist/create", {
      method: "POST",
      payload: { code: "13-03" },
    });
    assert.equal(missingRelease.status, 400);
    assert.match(missingRelease.body.error, /Release Date/);
    assert.equal(apiCalls.projects.length, 0);

    notionEpisodes = [
      { ...notionEpisodes[0], releaseDate: "2026-12-18", recordDate: null },
    ];
    const created = await request("/api/prep/todoist/create", {
      method: "POST",
      payload: { code: "13-03" },
    });
    assert.equal(created.status, 201);
    assert.deepEqual(created.body.project, {
      name: "THS 13-03 - A useful conversation",
      url: "https://todoist.com/p/project-1",
      status: "ready",
    });
    assert.equal(apiCalls.projects.length, 1);
    assert.deepEqual(apiCalls.projects[0], {
      name: "THS 13-03 - A useful conversation",
      parentProjectId: "6CrfwXmjv5WhFGrw",
    });
    assert.ok(
      fs.existsSync(path.join(repoRoot, TODOIST_PROJECTS_PATH)),
      "Todoist IDs should be stored in the repository's gitignored data file",
    );
    const persisted = JSON.parse(
      fs.readFileSync(path.join(repoRoot, TODOIST_PROJECTS_PATH), "utf8"),
    );
    assert.equal(persisted.episodes["13-03"].projectId, "project-1");

    notionEpisodes = [
      {
        ...notionEpisodes[0],
        releaseDate: "2026-12-20",
        recordDate: "2026-12-13",
      },
    ];
    const reset = await request("/api/prep/todoist/reset-dates", {
      method: "POST",
      payload: { code: "13-03" },
    });
    assert.equal(reset.status, 200);
    assert.equal(reset.body.updated, apiCalls.tasks.length);
    assert.ok(apiCalls.updates.length > 0);
    assert.ok(
      apiCalls.updates.every(
        ({ patch }) => !("is_completed" in patch) && !("checked" in patch),
      ),
    );

    const unconfirmedDelete = await request("/api/prep/todoist/delete", {
      method: "POST",
      payload: { code: "13-03" },
    });
    assert.equal(unconfirmedDelete.status, 400);
    assert.match(unconfirmedDelete.body.error, /confirmation/i);
    assert.equal(apiCalls.deletes.length, 0);

    const removed = await request("/api/prep/todoist/delete", {
      method: "POST",
      payload: { code: "13-03", confirm: true },
    });
    assert.equal(removed.status, 200);
    assert.deepEqual(apiCalls.deletes, ["project-1"]);
    assert.equal(
      JSON.parse(
        fs.readFileSync(path.join(repoRoot, TODOIST_PROJECTS_PATH), "utf8"),
      ).episodes["13-03"],
      undefined,
    );
    console.log("Todoist server tests passed");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error("Todoist server tests failed:", error.message);
  process.exitCode = 1;
});
