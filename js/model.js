// model.js: pure data logic for projects and tasks.
//
// Nothing in this file touches the DOM or localStorage. Every function takes
// data in and returns data out. That's what lets us test it in Node.
//
// Rule used throughout: never mutate. Store operations return a NEW store
// object instead of changing the one they were given.

export const STORE_VERSION = 2;
export const STATUSES = Object.freeze(["Planning", "In Progress", "Completed"]);

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// --- Helpers ---------------------------------------------------------

export function createId() {
    return crypto.randomUUID();
}

function isObject(value) {
    return typeof value === "object" && value !== null;
}

function percentOf(done, total) {
    return total === 0 ? 0 : Math.round((done / total) * 100);
}

// True only for a real calendar date written as YYYY-MM-DD. The pattern alone
// accepts "2026-13-45", so we also build the date and check that it didn't
// roll over (February 30th would become March 2nd, and fail the comparison).
export function isRealDate(text) {
    if (typeof text !== "string" || !DATE_PATTERN.test(text)) return false;

    const [year, month, day] = text.split("-").map(Number);
    const date = new Date(year, month - 1, day);

    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

// --- Constructors: validate input, return a clean record -------------

export function emptyStore() {
    return { version: STORE_VERSION, projects: [], tasks: [] };
}

// `options` lets tests pass a fixed id and timestamp. Production code
// uses the defaults.
export function createProject(fields, options = {}) {
    const { id = createId(), now = new Date().toISOString() } = options;

    const name = (fields.name ?? "").trim();
    if (name === "") throw new Error("Project name is required.");

    const status = fields.status ?? "Planning";
    if (!STATUSES.includes(status)) throw new Error(`Unknown status: ${status}`);

    // An empty <input type="date"> gives "", so "" becomes null here.
    const targetDate = fields.targetDate || null;
    if (targetDate !== null && !isRealDate(targetDate)) {
        throw new Error("Target date must look like YYYY-MM-DD and be a real date.");
    }

    return {
        id,
        name,
        description: (fields.description ?? "").trim(),
        status,
        createdAt: now,
        targetDate,
    };
}

export function createTask(fields, options = {}) {
    const { id = createId() } = options;

    const title = (fields.title ?? "").trim();
    if (title === "") throw new Error("Task title is required.");
    if (!fields.projectId) throw new Error("A task must belong to a project.");

    return {
        id,
        projectId: fields.projectId,
        title,
        completed: Boolean(fields.completed),
    };
}

// --- Store operations: each returns a new store ----------------------

export function addProject(store, project) {
    return { ...store, projects: [...store.projects, project] };
}

// Deleting a project also deletes its tasks. Otherwise they'd be orphans
// pointing at a project that no longer exists.
export function deleteProject(store, projectId) {
    return {
        ...store,
        projects: store.projects.filter((p) => p.id !== projectId),
        tasks: store.tasks.filter((t) => t.projectId !== projectId),
    };
}

// Only the fields in `changes` are replaced. The id and createdAt never change,
// and the merged result goes through createProject's validation, so bad input
// throws and the old project stays as it was.
export function updateProject(store, projectId, changes) {
    const existing = store.projects.find((p) => p.id === projectId);
    if (!existing) throw new Error("That project does not exist.");

    const updated = createProject(
        { ...existing, ...changes },
        { id: existing.id, now: existing.createdAt }
    );

    return {
        ...store,
        projects: store.projects.map((p) => (p.id === projectId ? updated : p)),
    };
}

export function addTask(store, task) {
    const projectExists = store.projects.some((p) => p.id === task.projectId);
    if (!projectExists) throw new Error("That project does not exist.");

    return { ...store, tasks: [...store.tasks, task] };
}

// Same idea as updateProject: merge, validate through createTask, keep the id.
// Only a NEW projectId is checked against the store, so an orphaned task (from
// a damaged save) can still be renamed.
export function updateTask(store, taskId, changes) {
    const existing = store.tasks.find((t) => t.id === taskId);
    if (!existing) throw new Error("That task does not exist.");

    if (changes.projectId !== undefined && !store.projects.some((p) => p.id === changes.projectId)) {
        throw new Error("That project does not exist.");
    }

    const updated = createTask({ ...existing, ...changes }, { id: existing.id });

    return {
        ...store,
        tasks: store.tasks.map((t) => (t.id === taskId ? updated : t)),
    };
}

export function setTaskCompleted(store, taskId, completed) {
    return {
        ...store,
        tasks: store.tasks.map((t) => (t.id === taskId ? { ...t, completed } : t)),
    };
}

export function deleteTask(store, taskId) {
    return { ...store, tasks: store.tasks.filter((t) => t.id !== taskId) };
}

// --- Lookups: read-only views into the store -------------------------

// Returns the project with this id, or null if it doesn't exist (for
// example, it was deleted in another tab).
export function findProject(store, projectId) {
    return store.projects.find((p) => p.id === projectId) ?? null;
}

// The only place that decides which tasks belong to a project. Views and
// stats both use this, so they can't disagree about a project's tasks.
export function tasksForProject(store, projectId) {
    return store.tasks.filter((t) => t.projectId === projectId);
}

// --- Derived numbers: always computed, never stored ------------------

export function projectStats(store, projectId) {
    const tasks = tasksForProject(store, projectId);
    const total = tasks.length;
    const completed = tasks.filter((t) => t.completed).length;

    return {
        total,
        completed,
        remaining: total - completed,
        percent: percentOf(completed, total),
    };
}

export function overallStats(store) {
    const total = store.tasks.length;
    const completed = store.tasks.filter((t) => t.completed).length;

    return {
        projects: store.projects.length,
        // "Active" means In Progress only. Planning and Completed are not active.
        activeProjects: store.projects.filter((p) => p.status === "In Progress").length,
        total,
        completed,
        remaining: total - completed,
        percent: percentOf(completed, total),
    };
}

// --- Dashboard views: derived lists, never stored ---------------------

// Today's date as YYYY-MM-DD in local time. toISOString() uses UTC, which
// gives yesterday's date before 8 a.m. in Manila (UTC+8).
export function localIsoDate(date) {
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day}`;
}

// Projects due today or later, nearest first. Completed projects are left out,
// since their deadline no longer needs attention. Dates are YYYY-MM-DD strings,
// so plain string comparison puts them in calendar order. The sort is stable,
// so projects due the same day keep their store order.
export function upcomingDeadlines(store, todayIso) {
    return store.projects
        // != null (not !== null): a project saved before dates existed has no targetDate at all.
        .filter((p) => p.targetDate != null && p.targetDate >= todayIso && p.status !== "Completed")
        .sort((a, b) => a.targetDate.localeCompare(b.targetDate));
}

// True if a project's target date has passed and it isn't finished yet.
// todayIso is YYYY-MM-DD, so plain string comparison is enough.
export function isOverdue(project, todayIso) {
    return project.targetDate !== null && project.status !== "Completed" && project.targetDate < todayIso;
}

// Projects that need a look: overdue, or In Progress with no tasks yet. A project
// can have both reasons. Overdue projects come first. Ties keep store order.
export function projectsNeedingAttention(store, todayIso) {
    return store.projects
        .map((project) => ({
            project,
            overdue: isOverdue(project, todayIso),
            noTasks: project.status === "In Progress" && tasksForProject(store, project.id).length === 0,
        }))
        .filter((item) => item.overdue || item.noTasks)
        .sort((a, b) => Number(b.overdue) - Number(a.overdue));
}


// Orders two YYYY-MM-DD dates, nearest first. A null date (no deadline) comes last.
function byDeadline(a, b) {
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return a.localeCompare(b);
}

// Unfinished tasks across all projects, ordered by their project's deadline.
// Tasks in projects with no deadline come last. Tasks that tie keep their store
// order. Tasks in Completed projects are left out, because that work is done.
// A task whose project is missing still appears, with projectName null.
export function tasksToFocusOn(store) {
    const projectsById = new Map(store.projects.map((p) => [p.id, p]));

    return store.tasks
        .filter((t) => !t.completed)
        .filter((t) => {
            const project = projectsById.get(t.projectId);
            return !project || project.status !== "Completed";
        })
        .map((t) => {
            const project = projectsById.get(t.projectId) ?? null;
            return {
                id: t.id,
                title: t.title,
                projectId: t.projectId,
                projectName: project ? project.name : null,
                // ?? null: a project saved before dates existed has no targetDate at all,
                // and byDeadline would crash comparing undefined with a date.
                targetDate: project ? (project.targetDate ?? null) : null,
            };
        })
        .sort((a, b) => byDeadline(a.targetDate, b.targetDate));
}

// --- Tasks page: filters and sorting, derived only --------------------

const TASK_STATUS_FILTERS = {
    all: () => true,
    open: (task) => !task.completed,
    done: (task) => task.completed,
};

// Tasks for the Tasks page, with the project name and deadline on each row.
//   status:    "all", "open" or "done"
//   projectId: null for every project, or one project's id
//   sort:      "added" keeps store order; "deadline" puts the nearest project deadline first
// Tasks with no deadline come last. A task whose project is missing still
// appears (projectName null), but only when no single project is chosen.
export function filteredTasks(store, { status = "all", projectId = null, sort = "added" } = {}) {
    if (!Object.hasOwn(TASK_STATUS_FILTERS, status)) throw new Error(`Unknown task filter: ${status}`);
    if (sort !== "added" && sort !== "deadline") throw new Error(`Unknown sort: ${sort}`);

    const projectsById = new Map(store.projects.map((p) => [p.id, p]));

    const rows = store.tasks
        .filter(TASK_STATUS_FILTERS[status])
        .filter((t) => projectId === null || t.projectId === projectId)
        .map((t) => {
            const project = projectsById.get(t.projectId) ?? null;
            return {
                id: t.id,
                title: t.title,
                completed: t.completed,
                projectId: t.projectId,
                projectName: project ? project.name : null,
                targetDate: project ? (project.targetDate ?? null) : null,
            };
        });

    if (sort === "deadline") rows.sort((a, b) => byDeadline(a.targetDate, b.targetDate));
    return rows;
}

// --- Calendar: one month as weeks of seven days, derived only ---------

// month is 1 to 12. Weeks start on Sunday. Days before and after the month are
// included so the first and last weeks are complete; inMonth tells them apart.
// Dates are built in UTC, so daylight saving time can't move a day.
export function monthGrid(year, month, todayIso) {
    const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const weekCount = Math.ceil((firstWeekday + daysInMonth) / 7);

    const weeks = [];
    for (let week = 0; week < weekCount; week++) {
        const days = [];
        for (let column = 0; column < 7; column++) {
            // offset 0 is the 1st of the month; negative offsets are the days before it.
            const offset = week * 7 + column - firstWeekday;
            const date = new Date(Date.UTC(year, month - 1, offset + 1));
            const iso = isoFromUtc(date);
            days.push({
                iso,
                day: date.getUTCDate(),
                inMonth: offset >= 0 && offset < daysInMonth,
                isToday: iso === todayIso,
            });
        }
        weeks.push(days);
    }
    return weeks;
}

function isoFromUtc(date) {
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const day = String(date.getUTCDate()).padStart(2, "0");
    return `${date.getUTCFullYear()}-${month}-${day}`;
}

// Projects grouped by target date: a Map from YYYY-MM-DD to projects, in store order.
// Projects with no target date are left out.
export function projectsByDate(store) {
    const byDate = new Map();
    for (const project of store.projects) {
        if (project.targetDate == null) continue;
        const list = byDate.get(project.targetDate) ?? [];
        list.push(project);
        byDate.set(project.targetDate, list);
    }
    return byDate;
}

// --- Edit forms: keep changes that were saved elsewhere ---------------

// Compares three versions of a form's fields: as it was opened, as the user
// left it, and as the data is now (another tab may have saved since).
//   changes:   only the fields the user edited, so the rest keep their current value
//   conflicts: edited fields that were also changed elsewhere, to something different
export function mergeFormEdits(opened, form, current) {
    const changes = {};
    const conflicts = [];

    for (const key of Object.keys(form)) {
        if (form[key] === opened[key]) continue;
        changes[key] = form[key];
        if (current[key] !== opened[key] && current[key] !== form[key]) conflicts.push(key);
    }

    return { changes, conflicts };
}

// --- Migration from the old flat `myTasks` format --------------------

// Old format: [{ id: 1, title: "...", completed: true }, ...]
// New format: a store with one "General" project that owns those tasks.
export function migrateLegacyTasks(legacyTasks, options = {}) {
    const { now = new Date().toISOString() } = options;

    const general = createProject({ name: "General", status: "In Progress" }, { now });

    const tasks = legacyTasks
        .filter((old) => isObject(old) && typeof old.title === "string" && old.title.trim() !== "")
        .map((old) =>
            createTask({
                title: old.title,
                completed: old.completed,
                projectId: general.id,
            })
        );

    return { ...emptyStore(), projects: [general], tasks };
}

// --- Validation: is this loaded data safe to use? --------------------

function hasUniqueIds(records) {
    return new Set(records.map((r) => r.id)).size === records.length;
}

// A field that may be missing (older saves) but must have the right shape if present.
function isOptional(value, check) {
    return value === undefined || check(value);
}

const isString = (value) => typeof value === "string";
const isNullOrRealDate = (value) => value === null || isRealDate(value);

// Run this on whatever localStorage returns, and on every restored backup.
// If it fails, the data is not used.
//
// Required: id, name, status (projects) and id, projectId, title, completed
// (tasks). Optional fields from older saves may be missing, but if they are
// there they must be well-formed. Ids must be unique, because every lookup
// in this file assumes one record per id.
export function isStore(value) {
    if (!isObject(value) || value.version !== STORE_VERSION) return false;
    if (!Array.isArray(value.projects) || !Array.isArray(value.tasks)) return false;

    const projectsOk = value.projects.every(
        (p) =>
            isObject(p) &&
            typeof p.id === "string" &&
            typeof p.name === "string" &&
            STATUSES.includes(p.status) &&
            isOptional(p.description, isString) &&
            isOptional(p.createdAt, isString) &&
            isOptional(p.targetDate, isNullOrRealDate)
    );

    const tasksOk = value.tasks.every(
        (t) =>
            isObject(t) &&
            typeof t.id === "string" &&
            typeof t.projectId === "string" &&
            typeof t.title === "string" &&
            typeof t.completed === "boolean"
    );

    return projectsOk && tasksOk && hasUniqueIds(value.projects) && hasUniqueIds(value.tasks);
}
