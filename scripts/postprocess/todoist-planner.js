const fs = require("node:fs");
const path = require("node:path");
const { readJson, writeJson } = require("./utils");
const { TodoistApiError } = require("./todoist");

const TODOIST_TEMPLATE_PATH = "scripts/postprocess/todoist-template.json";
const TODOIST_PROJECTS_PATH = "data/todoist-projects.json";

const episodeQueues = new Map();

function withStoreLock(fn) {
  const lockKey = "todoist-project-store";
  const previous = episodeQueues.get(lockKey) || Promise.resolve();
  const run = previous.catch(() => {}).then(fn);
  const settled = run.catch(() => {});
  episodeQueues.set(lockKey, settled);
  settled.then(() => {
    if (episodeQueues.get(lockKey) === settled) {
      episodeQueues.delete(lockKey);
    }
  });
  return run;
}

function validateTodoistTemplate(template) {
  if (!Array.isArray(template?.sections) || template.sections.length === 0) {
    throw new Error("Todoist template must contain at least one section");
  }

  const sectionIds = new Set();
  const taskIds = new Set();
  const taskSections = new Map();
  const tasks = [];
  for (const section of template.sections) {
    if (
      typeof section?.id !== "string" ||
      !section.id.trim() ||
      typeof section.name !== "string" ||
      !section.name.trim() ||
      sectionIds.has(section.id)
    ) {
      throw new Error("Todoist template has an invalid or duplicate section");
    }
    sectionIds.add(section.id);
    if (!Array.isArray(section.tasks)) {
      throw new Error(
        `Todoist template section "${section.id}" must contain a tasks array`,
      );
    }

    for (const task of section.tasks) {
      if (
        typeof task?.id !== "string" ||
        !task.id.trim() ||
        taskIds.has(task.id) ||
        typeof task.content !== "string" ||
        !task.content.trim()
      ) {
        throw new Error(
          `Todoist template section "${section.id}" has an invalid or duplicate task`,
        );
      }
      if (
        task.priority !== undefined &&
        (!Number.isInteger(task.priority) ||
          task.priority < 1 ||
          task.priority > 4)
      ) {
        throw new Error(
          `Todoist template task "${task.id}" priority must be omitted or an integer from 1 to 4`,
        );
      }
      if (task.parentId && !taskIds.has(task.parentId)) {
        throw new Error(
          `Todoist template task "${task.id}" has an unknown or later parent "${task.parentId}"`,
        );
      }
      if (
        task.parentId &&
        taskSections.get(task.parentId) !== section.id
      ) {
        throw new Error(
          `Todoist template task "${task.id}" must share its parent's section`,
        );
      }
      if (
        task.due !== undefined &&
        task.due !== null &&
        (!["record", "release"].includes(task.due.anchor) ||
          !Number.isInteger(task.due.offsetDays) ||
          (task.due.time !== undefined &&
            !/^([01]\d|2[0-3]):[0-5]\d$/.test(task.due.time)))
      ) {
        throw new Error(`Todoist template task "${task.id}" has an invalid due rule`);
      }
      taskIds.add(task.id);
      taskSections.set(task.id, section.id);
      tasks.push({ ...task, sectionId: section.id });
    }
  }

  return { sections: template.sections, tasks };
}

function loadTodoistTemplate(repoRoot) {
  const templatePath = path.join(repoRoot, TODOIST_TEMPLATE_PATH);
  return validateTodoistTemplate(readJson(templatePath));
}

function readTodoistProjectStore(repoRoot) {
  const storePath = path.join(repoRoot, TODOIST_PROJECTS_PATH);
  if (!fs.existsSync(storePath)) {
    return { version: 1, episodes: {} };
  }

  const store = readJson(storePath);
  if (
    store?.version !== 1 ||
    !store.episodes ||
    typeof store.episodes !== "object" ||
    Array.isArray(store.episodes)
  ) {
    throw new Error(`Invalid Todoist project state file: ${storePath}`);
  }
  return store;
}

function saveTodoistProjectStore(repoRoot, store) {
  writeJson(path.join(repoRoot, TODOIST_PROJECTS_PATH), store);
}

function getTodoistProject(repoRoot, code) {
  return readTodoistProjectStore(repoRoot).episodes[code] || null;
}

function validateCalendarDate(value, label) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new Error(`Invalid ${label}: expected a date in YYYY-MM-DD format`);
  }
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error(`Invalid ${label}: "${value}" is not a calendar date`);
  }
  return value;
}

function dateInTimezone(value, timezone, label) {
  const text = String(value || "").trim();
  if (!text) {
    throw new Error(`${label} is required`);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return validateCalendarDate(text, label);
  }

  const instant = new Date(text);
  if (Number.isNaN(instant.getTime())) {
    throw new Error(`Invalid ${label}: "${text}"`);
  }
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return validateCalendarDate(
    `${part("year")}-${part("month")}-${part("day")}`,
    label,
  );
}

function addCalendarDays(value, offsetDays) {
  const [year, month, day] = value.split("-").map(Number);
  const result = new Date(Date.UTC(year, month - 1, day + offsetDays));
  return result.toISOString().slice(0, 10);
}

function dateTimeInTimezone(value, time, timezone) {
  const [year, month, day] = value.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute);
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  let timestamp = targetUtc;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = formatter.formatToParts(new Date(timestamp));
    const part = (type) => Number(parts.find((item) => item.type === type)?.value);
    const representedUtc = Date.UTC(
      part("year"),
      part("month") - 1,
      part("day"),
      part("hour"),
      part("minute"),
    );
    const adjustment = targetUtc - representedUtc;
    if (adjustment === 0) {
      return new Date(timestamp).toISOString().replace(".000Z", "Z");
    }
    timestamp += adjustment;
  }

  throw new Error(
    `Todoist due time ${value} ${time} does not exist in timezone ${timezone}`,
  );
}

function getEpisodeDates(episode, timezone) {
  const releaseDate = dateInTimezone(
    episode.releaseDate,
    timezone,
    "Notion Release Date",
  );
  const recordDate = episode.recordDate
    ? dateInTimezone(episode.recordDate, timezone, "Notion Record date")
    : addCalendarDays(releaseDate, -4);
  return { releaseDate, recordDate };
}

function getDueFields(task, dates, timezone) {
  if (!task.due) {
    return null;
  }
  const anchorDate =
    task.due.anchor === "record" ? dates.recordDate : dates.releaseDate;
  const dueDate = addCalendarDays(anchorDate, task.due.offsetDays);
  if (task.due.time) {
    return { due_datetime: dateTimeInTimezone(dueDate, task.due.time, timezone) };
  }
  return { due_date: dueDate };
}

function assertEpisode(episode) {
  if (!episode || episode.status !== "Planned") {
    throw new Error("A currently Planned Notion episode is required");
  }
  if (!/^\d{2}-\d{2}$/.test(String(episode.code || ""))) {
    throw new Error("Episode code must use the SS-EE format");
  }
  if (typeof episode.subject !== "string" || !episode.subject.trim()) {
    throw new Error("Notion episode subject is required");
  }
  if (!episode.releaseDate) {
    throw new Error(
      "Add a Release Date in Notion before creating a Todoist project",
    );
  }
}

function requireRemoteId(resource, label) {
  if (!resource || (typeof resource.id !== "string" && typeof resource.id !== "number")) {
    throw new Error(`Todoist did not return an ID for the new ${label}`);
  }
  return String(resource.id);
}

async function createEpisodeTodoistProject({
  repoRoot,
  episode,
  timezone,
  parentProjectId,
  client,
}) {
  assertEpisode(episode);
  const dates = getEpisodeDates(episode, timezone);
  const template = loadTodoistTemplate(repoRoot);

  return withStoreLock(async () => {
    const store = readTodoistProjectStore(repoRoot);
    if (store.episodes[episode.code]) {
      throw new Error(
        `A Todoist project is already recorded for ${episode.code}; reset its dates or remove it first`,
      );
    }

    const projectName = `THS ${episode.code} - ${episode.subject.trim()}`;
    const project = await client.createProject(projectName, parentProjectId);
    const projectId = requireRemoteId(project, "project");
    const entry = {
      status: "creating",
      projectId,
      projectName,
      projectUrl: typeof project.url === "string" ? project.url : null,
      createdAt: new Date().toISOString(),
      sections: {},
      tasks: {},
    };
    store.episodes[episode.code] = entry;

    try {
      saveTodoistProjectStore(repoRoot, store);
      for (const section of template.sections) {
        const remoteSection = await client.createSection(projectId, section.name);
        entry.sections[section.id] = requireRemoteId(
          remoteSection,
          `section "${section.name}"`,
        );
        saveTodoistProjectStore(repoRoot, store);
      }

      for (const task of template.tasks) {
        const payload = {
          content: task.content,
          project_id: projectId,
        };
        if (task.priority !== undefined) {
          payload.priority = task.priority;
        }
        if (task.parentId) {
          payload.parent_id = entry.tasks[task.parentId];
        } else {
          payload.section_id = entry.sections[task.sectionId];
        }
        Object.assign(payload, getDueFields(task, dates, timezone) || {});
        let remoteTask;
        try {
          remoteTask = await client.createTask(payload);
        } catch (error) {
          throw new Error(
            `Could not create Todoist task "${task.content}": ${error.message}`,
            { cause: error },
          );
        }
        entry.tasks[task.id] = requireRemoteId(remoteTask, `task "${task.content}"`);
        saveTodoistProjectStore(repoRoot, store);
      }

      entry.status = "ready";
      entry.recordDate = dates.recordDate;
      entry.releaseDate = dates.releaseDate;
      saveTodoistProjectStore(repoRoot, store);
      return entry;
    } catch (error) {
      try {
        await client.deleteProject(projectId);
        delete store.episodes[episode.code];
        saveTodoistProjectStore(repoRoot, store);
      } catch (cleanupError) {
        entry.status = "partial";
        entry.error = error.message;
        saveTodoistProjectStore(repoRoot, store);
        throw new Error(
          `${error.message}; Todoist project ${projectId} could not be rolled back: ${cleanupError.message}`,
          { cause: error },
        );
      }
      throw error;
    }
  });
}

async function resetEpisodeTodoistDates({
  repoRoot,
  episode,
  timezone,
  client,
}) {
  assertEpisode(episode);
  const dates = getEpisodeDates(episode, timezone);
  const template = loadTodoistTemplate(repoRoot);

  return withStoreLock(async () => {
    const store = readTodoistProjectStore(repoRoot);
    const entry = store.episodes[episode.code];
    if (!entry || entry.status !== "ready") {
      throw new Error(`No complete Todoist project is recorded for ${episode.code}`);
    }

    let updated = 0;
    let skipped = 0;
    for (const task of template.tasks) {
      const taskId = entry.tasks[task.id];
      if (!taskId) {
        skipped += 1;
        continue;
      }
      try {
        const dueFields = getDueFields(task, dates, timezone);
        if (dueFields) {
          await client.updateTask(taskId, dueFields);
        } else {
          await client.clearTaskDueDate(taskId);
        }
        updated += 1;
      } catch (error) {
        if (error instanceof TodoistApiError && error.status === 404) {
          skipped += 1;
          continue;
        }
        throw new Error(
          `Updated due dates for ${updated} tasks before failing on "${task.content}": ${error.message}`,
          { cause: error },
        );
      }
    }

    entry.recordDate = dates.recordDate;
    entry.releaseDate = dates.releaseDate;
    entry.lastDatesResetAt = new Date().toISOString();
    saveTodoistProjectStore(repoRoot, store);
    return { updated, skipped, projectName: entry.projectName };
  });
}

async function deleteEpisodeTodoistProject({ repoRoot, code, client }) {
  return withStoreLock(async () => {
    const store = readTodoistProjectStore(repoRoot);
    const entry = store.episodes[code];
    if (!entry) {
      throw new Error(`No Todoist project is recorded for ${code}`);
    }
    try {
      await client.deleteProject(entry.projectId);
    } catch (error) {
      if (!(error instanceof TodoistApiError && error.status === 404)) {
        throw error;
      }
    }
    delete store.episodes[code];
    saveTodoistProjectStore(repoRoot, store);
    return { projectName: entry.projectName };
  });
}

module.exports = {
  TODOIST_PROJECTS_PATH,
  TODOIST_TEMPLATE_PATH,
  addCalendarDays,
  createEpisodeTodoistProject,
  dateTimeInTimezone,
  dateInTimezone,
  deleteEpisodeTodoistProject,
  getDueFields,
  getEpisodeDates,
  getTodoistProject,
  loadTodoistTemplate,
  readTodoistProjectStore,
  resetEpisodeTodoistDates,
  saveTodoistProjectStore,
  validateTodoistTemplate,
};
