const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TodoistApiError } = require("./todoist");
const {
  TODOIST_PROJECTS_PATH,
  addCalendarDays,
  createEpisodeTodoistProject,
  dateTimeInTimezone,
  getEpisodeDates,
  getTodoistProject,
  loadTodoistTemplate,
  resetEpisodeTodoistDates,
  validateTodoistTemplate,
  deleteEpisodeTodoistProject,
} = require("./todoist-planner");

function tempRepo() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "ths-todoist-plan-"));
}

const timezone = "Europe/London";
const episode = {
  code: "13-03",
  subject: "A useful conversation",
  status: "Planned",
  releaseDate: "2026-12-18",
  recordDate: null,
};

assert.deepEqual(getEpisodeDates(episode, timezone), {
  releaseDate: "2026-12-18",
  recordDate: "2026-12-14",
});
assert.deepEqual(
  getEpisodeDates(
    { ...episode, recordDate: "2026-12-10T23:30:00Z" },
    timezone,
  ),
  { releaseDate: "2026-12-18", recordDate: "2026-12-10" },
);
assert.equal(addCalendarDays("2024-02-28", 1), "2024-02-29");
assert.equal(
  dateTimeInTimezone("2026-12-18", "19:00", timezone),
  "2026-12-18T19:00:00Z",
);
assert.equal(
  dateTimeInTimezone("2026-07-18", "19:00", timezone),
  "2026-07-18T18:00:00Z",
);
assert.throws(
  () => getEpisodeDates({ ...episode, releaseDate: null }, timezone),
  /Notion Release Date is required/,
);
assert.throws(
  () => validateTodoistTemplate({ sections: [] }),
  /at least one section/,
);

async function main() {
  const repoRoot = tempRepo();
  try {
    const templateDir = path.join(repoRoot, "scripts", "postprocess");
    fs.mkdirSync(templateDir, { recursive: true });
    fs.copyFileSync(
      path.join(__dirname, "todoist-template.json"),
      path.join(templateDir, "todoist-template.json"),
    );
    const template = loadTodoistTemplate(repoRoot);
    const calls = {
      sections: [],
      tasks: [],
      updates: [],
      clears: [],
      deletes: [],
    };
    const client = {
      async createProject(name, parentProjectId) {
        calls.projectName = name;
        calls.parentProjectId = parentProjectId;
        return {
          id: "project-1",
          url: "https://todoist.com/app/project/project-1",
        };
      },
      async createSection(projectId, name) {
        const section = { id: `section-${calls.sections.length + 1}` };
        calls.sections.push({ projectId, name, section });
        return section;
      },
      async createTask(task) {
        const created = { id: `task-${calls.tasks.length + 1}` };
        calls.tasks.push({ ...task, created });
        return created;
      },
      async updateTask(taskId, patch) {
        if (taskId === "missing-task") {
          throw new TodoistApiError(404, "NOT_FOUND", "task not found");
        }
        calls.updates.push({ taskId, patch });
      },
      async clearTaskDueDate(taskId) {
        calls.clears.push(taskId);
      },
      async deleteProject(projectId) {
        calls.deletes.push(projectId);
      },
    };

    const created = await createEpisodeTodoistProject({
      repoRoot,
      episode,
      timezone,
      parentProjectId: "6CrfwXmjv5WhFGrw",
      client,
    });
    assert.equal(created.status, "ready");
    assert.equal(calls.projectName, "THS 13-03 - A useful conversation");
    assert.equal(calls.parentProjectId, "6CrfwXmjv5WhFGrw");
    assert.equal(calls.sections.length, template.sections.length);
    assert.equal(calls.tasks.length, template.tasks.length);

    const taskPayloads = new Map(
      calls.tasks.map((item) => [item.content, item]),
    );
    assert.equal(
      taskPayloads.get("Decide on Episode topic").due_date,
      "2026-12-06",
    );
    assert.equal(taskPayloads.get("Record episode").due_date, "2026-12-14");
    assert.equal(
      taskPayloads.get("Make mp3 public").due_datetime,
      "2026-12-18T19:00:00Z",
    );
    assert.equal(
      "priority" in taskPayloads.get("Decide on Episode topic"),
      false,
      "tasks without a configured priority should use Todoist's no-priority default",
    );
    assert.equal(
      taskPayloads.get("Import and Sync tracks").parent_id,
      taskPayloads.get("Edit episode").created.id,
    );
    assert.equal("due_date" in taskPayloads.get("Import and Sync tracks"), false);
    const prioritizedTask = validateTodoistTemplate({
      sections: [
        {
          id: "section",
          name: "Section",
          tasks: [
            { id: "task", content: "Task", priority: 3 },
          ],
        },
      ],
    });
    assert.equal(prioritizedTask.tasks[0].priority, 3);
    assert.throws(
      () =>
        validateTodoistTemplate({
          sections: [
            {
              id: "section",
              name: "Section",
              tasks: [
                { id: "task", content: "Task", priority: 0 },
              ],
            },
          ],
        }),
      /priority must be omitted or an integer from 1 to 4/,
    );

    const statePath = path.join(repoRoot, TODOIST_PROJECTS_PATH);
    assert.ok(fs.existsSync(statePath));
    assert.equal(getTodoistProject(repoRoot, episode.code).projectId, "project-1");

    await assert.rejects(
      createEpisodeTodoistProject({
        repoRoot,
        episode,
        timezone,
        client,
      }),
      /already recorded/,
    );

    const reset = await resetEpisodeTodoistDates({
      repoRoot,
      episode: {
        ...episode,
        releaseDate: "2026-12-20",
        recordDate: "2026-12-13",
      },
      timezone,
      client,
    });
    assert.equal(reset.updated, template.tasks.length);
    assert.equal(
      calls.updates.find(({ patch }) => patch.due_datetime)?.patch.due_datetime,
      "2026-12-20T19:00:00Z",
    );
    assert.ok(calls.clears.length > 0, "reset should clear subtask due dates");
    assert.ok(
      calls.updates.every(
        ({ patch }) => !("is_completed" in patch) && !("checked" in patch),
      ),
      "reset must not change completion state",
    );

    const deleted = await deleteEpisodeTodoistProject({
      repoRoot,
      code: episode.code,
      client,
    });
    assert.equal(deleted.projectName, created.projectName);
    assert.deepEqual(calls.deletes, ["project-1"]);
    assert.equal(getTodoistProject(repoRoot, episode.code), null);
    console.log("Todoist planner tests passed");
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error("Todoist planner tests failed:", error.message);
  process.exitCode = 1;
});
