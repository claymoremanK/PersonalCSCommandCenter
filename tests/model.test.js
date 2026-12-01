// Run with: npm test
// Uses Node's built-in test runner. No install needed.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as model from "../js/model.js";

// Fixed ids keep the tests predictable.
const fixedProject = (id, fields = { name: "Test project" }) =>
    model.createProject(fields, { id, now: "2026-01-01T00:00:00.000Z" });

const fixedTask = (id, projectId, fields = {}) =>
    model.createTask({ title: `Task ${id}`, projectId, ...fields }, { id });

// --- Constructors ----------------------------------------------------

test("createProject trims the name and defaults status to Planning", () => {
    const p = model.createProject({ name: "  Learn SQL  " }, { id: "p1" });
    assert.equal(p.name, "Learn SQL");
    assert.equal(p.status, "Planning");
    assert.equal(p.targetDate, null);
});

test("createProject rejects an empty name", () => {
    assert.throws(() => model.createProject({ name: "   " }), /name is required/);
});

test("createProject turns an empty date string into null", () => {
    const p = model.createProject({ name: "X", targetDate: "" }, { id: "p1" });
    assert.equal(p.targetDate, null);
});

test("createProject rejects a malformed date", () => {
    assert.throws(
        () => model.createProject({ name: "X", targetDate: "next week" }),
        /YYYY-MM-DD/
    );
});

test("createTask rejects a task with no project", () => {
    assert.throws(() => model.createTask({ title: "Orphan" }), /belong to a project/);
});

// --- Store operations ------------------------------------------------

test("addTask refuses a project that does not exist", () => {
    const store = model.emptyStore();
    assert.throws(
        () => model.addTask(store, fixedTask("t1", "missing")),
        /does not exist/
    );
});

test("setTaskCompleted does not mutate the original store", () => {
    const p = fixedProject("p1");
    const t = fixedTask("t1", "p1");
    const before = model.addTask(model.addProject(model.emptyStore(), p), t);

    const after = model.setTaskCompleted(before, "t1", true);

    assert.equal(before.tasks[0].completed, false); // original untouched
    assert.equal(after.tasks[0].completed, true);
    assert.notEqual(before, after);
});

test("deleteProject also deletes that project's tasks", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1"));
    store = model.addProject(store, fixedProject("p2"));
    store = model.addTask(store, fixedTask("t1", "p1"));
    store = model.addTask(store, fixedTask("t2", "p2"));

    const result = model.deleteProject(store, "p1");

    assert.deepEqual(result.projects.map((p) => p.id), ["p2"]);
    assert.deepEqual(result.tasks.map((t) => t.id), ["t2"]);
});

test("createProject keeps every field it is given", () => {
    const p = model.createProject(
        { name: " Ship it ", description: "  Demo day  ", status: "In Progress", targetDate: "2026-12-31" },
        { id: "p1", now: "2026-01-01T00:00:00.000Z" }
    );
    assert.deepEqual(p, {
        id: "p1",
        name: "Ship it",
        description: "Demo day",
        status: "In Progress",
        createdAt: "2026-01-01T00:00:00.000Z",
        targetDate: "2026-12-31",
    });
});

test("createProject rejects an unknown status", () => {
    assert.throws(
        () => model.createProject({ name: "X", status: "Someday" }),
        /Unknown status/
    );
});

test("updateProject changes only the fields it is given and keeps the id", () => {
    const store = model.addProject(model.emptyStore(), fixedProject("p1"));

    const updated = model.updateProject(store, "p1", {
        name: "  Renamed  ",
        status: "In Progress",
        targetDate: "2026-12-31",
    });

    const p = updated.projects[0];
    assert.equal(p.id, "p1");
    assert.equal(p.name, "Renamed");
    assert.equal(p.status, "In Progress");
    assert.equal(p.targetDate, "2026-12-31");
    assert.equal(p.description, ""); // not in the changes, so unchanged
});

test("updateProject keeps the original createdAt", () => {
    const store = model.addProject(model.emptyStore(), fixedProject("p1"));
    const updated = model.updateProject(store, "p1", { name: "New name" });
    assert.equal(updated.projects[0].createdAt, "2026-01-01T00:00:00.000Z");
});

test("updateProject does not change the project's tasks", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1"));
    store = model.addTask(store, fixedTask("t1", "p1", { completed: true }));

    const updated = model.updateProject(store, "p1", { name: "Renamed" });

    assert.deepEqual(updated.tasks, store.tasks);
});

test("updateProject does not mutate the original store", () => {
    const store = model.addProject(model.emptyStore(), fixedProject("p1"));
    model.updateProject(store, "p1", { name: "Renamed" });
    assert.equal(store.projects[0].name, "Test project");
});

test("updateProject rejects an empty name and leaves the project as it was", () => {
    const store = model.addProject(model.emptyStore(), fixedProject("p1"));

    assert.throws(
        () => model.updateProject(store, "p1", { name: "   " }),
        /name is required/
    );
    assert.equal(store.projects[0].name, "Test project");
});

test("updateProject rejects an invalid date and leaves the project as it was", () => {
    const store = model.addProject(model.emptyStore(), fixedProject("p1"));

    assert.throws(
        () => model.updateProject(store, "p1", { targetDate: "soon" }),
        /YYYY-MM-DD/
    );
    assert.equal(store.projects[0].targetDate, null);
});

test("updateProject refuses a project that does not exist", () => {
    const store = model.addProject(model.emptyStore(), fixedProject("p1"));
    assert.throws(
        () => model.updateProject(store, "missing", { name: "Ghost" }),
        /does not exist/
    );
});

test("updateProject leaves unrelated projects unchanged", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1"));
    store = model.addProject(store, fixedProject("p2", { name: "Other" }));

    const updated = model.updateProject(store, "p1", { name: "Renamed" });

    assert.deepEqual(updated.projects[1], store.projects[1]);
});

test("deleteProject leaves unrelated projects and their tasks exactly as they were", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1"));
    store = model.addProject(store, fixedProject("p2", { name: "Keep me" }));
    store = model.addTask(store, fixedTask("t1", "p1"));
    store = model.addTask(store, fixedTask("t2", "p2", { completed: true }));

    const result = model.deleteProject(store, "p1");

    assert.deepEqual(result.projects, [store.projects[1]]);
    assert.deepEqual(result.tasks, [store.tasks[1]]);
});

// --- Derived numbers -------------------------------------------------

test("projectStats returns 0% for a project with no tasks, not NaN", () => {
    const store = model.addProject(model.emptyStore(), fixedProject("p1"));
    assert.deepEqual(model.projectStats(store, "p1"), {
        total: 0,
        completed: 0,
        remaining: 0,
        percent: 0,
    });
});

test("projectStats updates as tasks are completed and deleted", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1"));
    store = model.addTask(store, fixedTask("t1", "p1"));
    store = model.addTask(store, fixedTask("t2", "p1"));
    store = model.addTask(store, fixedTask("t3", "p1"));

    store = model.setTaskCompleted(store, "t1", true);
    assert.deepEqual(model.projectStats(store, "p1"), {
        total: 3,
        completed: 1,
        remaining: 2,
        percent: 33,
    });

    store = model.deleteTask(store, "t1");
    assert.deepEqual(model.projectStats(store, "p1"), {
        total: 2,
        completed: 0,
        remaining: 2,
        percent: 0,
    });
});

test("projectStats only counts tasks belonging to that project", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1"));
    store = model.addProject(store, fixedProject("p2"));
    store = model.addTask(store, fixedTask("t1", "p1", { completed: true }));
    store = model.addTask(store, fixedTask("t2", "p2"));

    assert.equal(model.projectStats(store, "p1").total, 1);
    assert.equal(model.projectStats(store, "p2").total, 1);
});

// --- Workspace lookups -----------------------------------------------

test("findProject returns the project with that id, or null", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1", { name: "One" }));
    store = model.addProject(store, fixedProject("p2", { name: "Two" }));

    assert.equal(model.findProject(store, "p2").name, "Two");
    assert.equal(model.findProject(store, "missing"), null);
    assert.equal(model.findProject(store, undefined), null);
});

test("findProject returns null for a project that was deleted", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1"));
    store = model.deleteProject(store, "p1");
    assert.equal(model.findProject(store, "p1"), null);
});

test("tasksForProject returns only that project's tasks, in store order", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1"));
    store = model.addProject(store, fixedProject("p2"));
    store = model.addTask(store, fixedTask("t1", "p1"));
    store = model.addTask(store, fixedTask("t2", "p2"));
    store = model.addTask(store, fixedTask("t3", "p1", { completed: true }));

    assert.deepEqual(
        model.tasksForProject(store, "p1").map((t) => t.id),
        ["t1", "t3"]
    );
    assert.deepEqual(model.tasksForProject(store, "p2").map((t) => t.id), ["t2"]);
});

test("tasksForProject returns an empty list for a project with no tasks", () => {
    const store = model.addProject(model.emptyStore(), fixedProject("p1"));
    assert.deepEqual(model.tasksForProject(store, "p1"), []);
});

test("tasks added to a project keep that projectId", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1"));
    store = model.addProject(store, fixedProject("p2"));

    store = model.addTask(store, model.createTask({ title: "New", projectId: "p2" }, { id: "t1" }));

    assert.equal(store.tasks[0].projectId, "p2");
    assert.equal(model.tasksForProject(store, "p1").length, 0);
});

test("completing or deleting a task leaves its projectId unchanged", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1"));
    store = model.addProject(store, fixedProject("p2"));
    store = model.addTask(store, fixedTask("t1", "p1"));
    store = model.addTask(store, fixedTask("t2", "p2"));

    store = model.setTaskCompleted(store, "t1", true);
    assert.equal(store.tasks.find((t) => t.id === "t1").projectId, "p1");

    store = model.deleteTask(store, "t2");
    assert.deepEqual(model.tasksForProject(store, "p1").map((t) => t.id), ["t1"]);
    assert.equal(model.tasksForProject(store, "p2").length, 0);
});

test("projectStats for a project with only completed tasks shows 100%", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1"));
    store = model.addTask(store, fixedTask("t1", "p1", { completed: true }));
    store = model.addTask(store, fixedTask("t2", "p1", { completed: true }));

    assert.deepEqual(model.projectStats(store, "p1"), {
        total: 2,
        completed: 2,
        remaining: 0,
        percent: 100,
    });
});

test("overallStats counts only In Progress projects as active", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1")); // Planning
    store = model.addProject(store, fixedProject("p2", { name: "Working", status: "In Progress" }));
    store = model.addProject(store, fixedProject("p3", { name: "Done", status: "Completed" }));

    assert.equal(model.overallStats(store).projects, 3);
    assert.equal(model.overallStats(store).activeProjects, 1);
});

test("overallStats gives task totals, remaining count and percent", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1"));
    store = model.addTask(store, fixedTask("t1", "p1", { completed: true }));
    store = model.addTask(store, fixedTask("t2", "p1"));
    store = model.addTask(store, fixedTask("t3", "p1"));
    store = model.addTask(store, fixedTask("t4", "p1", { completed: true }));

    assert.deepEqual(model.overallStats(store), {
        projects: 1,
        activeProjects: 0,
        total: 4,
        completed: 2,
        remaining: 2,
        percent: 50,
    });
});

test("overallStats with zero tasks reports 0% and never NaN", () => {
    const store = model.addProject(model.emptyStore(), fixedProject("p1"));
    assert.deepEqual(model.overallStats(store), {
        projects: 1,
        activeProjects: 0,
        total: 0,
        completed: 0,
        remaining: 0,
        percent: 0,
    });
});

test("overallStats on an empty store is all zeros", () => {
    assert.deepEqual(model.overallStats(model.emptyStore()), {
        projects: 0,
        activeProjects: 0,
        total: 0,
        completed: 0,
        remaining: 0,
        percent: 0,
    });
});

// --- Dashboard: local dates -----------------------------------------

test("localIsoDate formats the local calendar date with zero padding", () => {
    assert.equal(model.localIsoDate(new Date(2026, 0, 5, 23, 30)), "2026-01-05");
    assert.equal(model.localIsoDate(new Date(2026, 11, 31)), "2026-12-31");
});

// --- Dashboard: upcoming deadlines ----------------------------------

// Shared setup. Today is "2026-11-30" in these tests.
const deadlineStore = () => {
    let store = model.emptyStore();
    store = model.addProject(store, fixedProject("nodate", { name: "No date" }));
    store = model.addProject(store, fixedProject("past", { name: "Past", targetDate: "2026-11-01" }));
    store = model.addProject(store, fixedProject("today", { name: "Today", targetDate: "2026-11-30" }));
    store = model.addProject(store, fixedProject("later", { name: "Later", targetDate: "2027-02-01" }));
    store = model.addProject(store, fixedProject("soon", { name: "Soon", targetDate: "2026-12-05" }));
    store = model.addProject(
        store,
        fixedProject("done", { name: "Done", targetDate: "2026-12-10", status: "Completed" })
    );
    return store;
};

test("upcomingDeadlines skips projects with no date, past dates and completed projects", () => {
    const ids = model.upcomingDeadlines(deadlineStore(), "2026-11-30").map((p) => p.id);
    assert.deepEqual(ids, ["today", "soon", "later"]);
});

test("upcomingDeadlines includes a project due today", () => {
    const ids = model.upcomingDeadlines(deadlineStore(), "2026-11-30").map((p) => p.id);
    assert.ok(ids.includes("today"));
});

test("upcomingDeadlines sorts the nearest deadline first", () => {
    const names = model.upcomingDeadlines(deadlineStore(), "2026-11-30").map((p) => p.name);
    assert.deepEqual(names, ["Today", "Soon", "Later"]);
});

test("upcomingDeadlines keeps store order for projects due the same day", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("a", { name: "A", targetDate: "2026-12-01" }));
    store = model.addProject(store, fixedProject("b", { name: "B", targetDate: "2026-12-01" }));

    const ids = model.upcomingDeadlines(store, "2026-11-30").map((p) => p.id);
    assert.deepEqual(ids, ["a", "b"]);
});

test("upcomingDeadlines returns an empty list when nothing is upcoming", () => {
    const store = model.addProject(model.emptyStore(), fixedProject("p1")); // no date
    assert.deepEqual(model.upcomingDeadlines(store, "2026-11-30"), []);
    assert.deepEqual(model.upcomingDeadlines(model.emptyStore(), "2026-11-30"), []);
});

test("upcomingDeadlines does not reorder the store's projects", () => {
    const store = deadlineStore();
    model.upcomingDeadlines(store, "2026-11-30");
    assert.deepEqual(
        store.projects.map((p) => p.id),
        ["nodate", "past", "today", "later", "soon", "done"]
    );
});

// --- Dashboard: tasks to focus on -----------------------------------

// Tasks in order of creation: t1 and t5 are in the late project, t4 is in the
// early one, t2 is in a project with no date, t3 is done, and t6 belongs to a
// project that no longer exists.
const focusStore = () => {
    let store = model.emptyStore();
    store = model.addProject(store, fixedProject("late", { name: "Late", targetDate: "2027-03-01" }));
    store = model.addProject(store, fixedProject("early", { name: "Early", targetDate: "2026-12-05" }));
    store = model.addProject(store, fixedProject("none", { name: "None" }));

    store = model.addTask(store, fixedTask("t1", "late"));
    store = model.addTask(store, fixedTask("t2", "none"));
    store = model.addTask(store, fixedTask("t3", "early", { completed: true }));
    store = model.addTask(store, fixedTask("t4", "early"));
    store = model.addTask(store, fixedTask("t5", "late"));

    // addTask refuses a missing project, so add the orphan directly. This is the
    // kind of data that could only come from a damaged save.
    store = { ...store, tasks: [...store.tasks, { id: "t6", projectId: "ghost", title: "Orphan", completed: false }] };
    return store;
};

test("tasksToFocusOn returns only unfinished tasks", () => {
    const ids = model.tasksToFocusOn(focusStore()).map((t) => t.id);
    assert.ok(!ids.includes("t3"));
    assert.equal(ids.length, 5);
});

test("tasksToFocusOn orders by project deadline, then store order, with undated and orphaned tasks last", () => {
    const ids = model.tasksToFocusOn(focusStore()).map((t) => t.id);
    assert.deepEqual(ids, ["t4", "t1", "t5", "t2", "t6"]);
});

test("tasksToFocusOn gives each task its project name and id", () => {
    const [first] = model.tasksToFocusOn(focusStore());
    assert.equal(first.title, "Task t4");
    assert.equal(first.projectId, "early");
    assert.equal(first.projectName, "Early");
});

test("tasksToFocusOn marks an orphaned task with a null project name", () => {
    const orphan = model.tasksToFocusOn(focusStore()).find((t) => t.id === "t6");
    assert.equal(orphan.projectName, null);
    assert.equal(orphan.projectId, "ghost");
});

test("tasksToFocusOn returns an empty list when every task is done", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1"));
    store = model.addTask(store, fixedTask("t1", "p1", { completed: true }));
    assert.deepEqual(model.tasksToFocusOn(store), []);
    assert.deepEqual(model.tasksToFocusOn(model.emptyStore()), []);
});

// --- Migration -------------------------------------------------------

test("tasksToFocusOn leaves out tasks in Completed projects but keeps orphaned tasks", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("done", { name: "Done", status: "Completed" }));
    store = model.addProject(store, fixedProject("open", { name: "Open" }));
    store = model.addTask(store, fixedTask("t1", "done"));
    store = model.addTask(store, fixedTask("t2", "open"));
    store = { ...store, tasks: [...store.tasks, { id: "t3", projectId: "ghost", title: "Orphan", completed: false }] };

    assert.deepEqual(model.tasksToFocusOn(store).map((t) => t.id), ["t2", "t3"]);
});

// --- Attention: overdue and idle projects ---------------------------

test("isOverdue is true only for an unfinished project whose date has passed", () => {
    const late = fixedProject("a", { name: "A", targetDate: "2026-11-01" });
    const lateDone = fixedProject("b", { name: "B", targetDate: "2026-11-01", status: "Completed" });
    const today = fixedProject("c", { name: "C", targetDate: "2026-11-30" });
    const future = fixedProject("d", { name: "D", targetDate: "2027-01-01" });
    const undated = fixedProject("e", { name: "E" });

    assert.equal(model.isOverdue(late, "2026-11-30"), true);
    assert.equal(model.isOverdue(lateDone, "2026-11-30"), false);
    assert.equal(model.isOverdue(today, "2026-11-30"), false); // due today is not overdue yet
    assert.equal(model.isOverdue(future, "2026-11-30"), false);
    assert.equal(model.isOverdue(undated, "2026-11-30"), false);
});

test("projectsNeedingAttention lists overdue projects and In Progress projects with no tasks", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("idle", { name: "Idle", status: "In Progress" }));
    store = model.addProject(store, fixedProject("late", { name: "Late", targetDate: "2026-11-01" }));
    store = model.addProject(
        store,
        fixedProject("both", { name: "Both", status: "In Progress", targetDate: "2026-11-01" })
    );
    store = model.addProject(store, fixedProject("busy", { name: "Busy", status: "In Progress" }));
    store = model.addProject(store, fixedProject("done", { name: "Done", status: "Completed", targetDate: "2026-11-01" }));
    store = model.addProject(store, fixedProject("plan", { name: "Plan" })); // Planning, no tasks: fine
    store = model.addTask(store, fixedTask("t1", "busy"));

    const items = model.projectsNeedingAttention(store, "2026-11-30");

    assert.deepEqual(
        items.map((i) => [i.project.id, i.overdue, i.noTasks]),
        [
            ["late", true, false],
            ["both", true, true],
            ["idle", false, true],
        ]
    );
});

test("projectsNeedingAttention is empty when every project is on track", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1", { name: "Planning only" }));
    store = model.addProject(store, fixedProject("p2", { name: "Working", status: "In Progress" }));
    store = model.addTask(store, fixedTask("t1", "p2"));

    assert.deepEqual(model.projectsNeedingAttention(store, "2026-11-30"), []);
    assert.deepEqual(model.projectsNeedingAttention(model.emptyStore(), "2026-11-30"), []);
});

test("migrateLegacyTasks moves old tasks into a General project", () => {
    const legacy = [
        { id: 1, title: "Make one interaction work.", completed: true },
        { id: 2, title: "Add project/task date.", completed: false },
    ];

    const store = model.migrateLegacyTasks(legacy, { now: "2026-01-01T00:00:00.000Z" });

    assert.equal(store.projects.length, 1);
    assert.equal(store.projects[0].name, "General");
    assert.equal(store.tasks.length, 2);
    assert.ok(store.tasks.every((t) => t.projectId === store.projects[0].id));
    assert.equal(store.tasks[0].completed, true);
    assert.equal(store.tasks[1].completed, false);
});

test("migrateLegacyTasks skips entries with no usable title", () => {
    const legacy = [null, { id: 9, completed: true }, { id: 10, title: "Keep me" }];
    const store = model.migrateLegacyTasks(legacy);
    assert.deepEqual(store.tasks.map((t) => t.title), ["Keep me"]);
});

// --- Validation ------------------------------------------------------

test("isStore accepts a valid store", () => {
    let store = model.addProject(model.emptyStore(), fixedProject("p1"));
    store = model.addTask(store, fixedTask("t1", "p1"));
    assert.equal(model.isStore(store), true);
});

test("isStore rejects corrupted data instead of letting it crash the UI", () => {
    assert.equal(model.isStore(null), false);
    assert.equal(model.isStore([]), false);
    assert.equal(model.isStore({ version: 1, projects: [], tasks: [] }), false);
    assert.equal(
        model.isStore({
            version: 2,
            projects: [],
            tasks: [{ id: "t1", projectId: "p1", title: "x", completed: "yes" }],
        }),
        false
    );
    assert.equal(model.isStore({ version: 2, projects: [null], tasks: [] }), false);
});

// --- Tasks page: filters and sorting ----------------------------------

function filterStore() {
    let store = model.emptyStore();
    store = model.addProject(store, fixedProject("p1", { name: "Late", targetDate: "2027-03-01" }));
    store = model.addProject(store, fixedProject("p2", { name: "Soon", targetDate: "2026-12-10" }));
    store = model.addProject(store, fixedProject("p3", { name: "Undated" }));
    // Tasks: t1 open in Late, t2 done in Soon, t3 open in Undated, t5 open in Soon.
    // t4 belongs to a project that doesn't exist (damaged data).
    store.tasks = [
        fixedTask("t1", "p1"),
        fixedTask("t2", "p2", { completed: true }),
        fixedTask("t3", "p3"),
        fixedTask("t4", "ghost"),
        fixedTask("t5", "p2"),
    ];
    return store;
}

const ids = (rows) => rows.map((r) => r.id);

test("filteredTasks with no options returns every task in store order", () => {
    assert.deepEqual(ids(model.filteredTasks(filterStore())), ["t1", "t2", "t3", "t4", "t5"]);
});

test("filteredTasks filters by open and done", () => {
    const store = filterStore();
    assert.deepEqual(ids(model.filteredTasks(store, { status: "open" })), ["t1", "t3", "t4", "t5"]);
    assert.deepEqual(ids(model.filteredTasks(store, { status: "done" })), ["t2"]);
});

test("filteredTasks filters by one project", () => {
    assert.deepEqual(ids(model.filteredTasks(filterStore(), { projectId: "p2" })), ["t2", "t5"]);
});

test("filteredTasks combines status and project", () => {
    const rows = model.filteredTasks(filterStore(), { status: "open", projectId: "p2" });
    assert.deepEqual(ids(rows), ["t5"]);
});

test("filteredTasks sorted by deadline puts the nearest first and undated last", () => {
    const rows = model.filteredTasks(filterStore(), { status: "open", sort: "deadline" });
    // t5 is due 2026-12-10, t1 on 2027-03-01. t3 and t4 have no deadline and keep store order.
    assert.deepEqual(ids(rows), ["t5", "t1", "t3", "t4"]);
});

test("filteredTasks shows a missing project as null, and only when no project is chosen", () => {
    const store = filterStore();
    const orphan = model.filteredTasks(store, { status: "open" }).find((r) => r.id === "t4");
    assert.equal(orphan.projectName, null);
    assert.deepEqual(model.filteredTasks(store, { projectId: "ghost" }).map((r) => r.id), ["t4"]);
});

test("filteredTasks returns nothing for a project that doesn't exist", () => {
    assert.deepEqual(model.filteredTasks(filterStore(), { projectId: "nope" }), []);
});

test("filteredTasks rejects unknown filters and sorts", () => {
    assert.throws(() => model.filteredTasks(filterStore(), { status: "later" }), /Unknown task filter/);
    assert.throws(() => model.filteredTasks(filterStore(), { status: "constructor" }), /Unknown task filter/);
    assert.throws(() => model.filteredTasks(filterStore(), { sort: "random" }), /Unknown sort/);
});

// --- Calendar: month grid and projects by date -------------------------

test("monthGrid: December 2026 starts on Tuesday and fills whole weeks", () => {
    const weeks = model.monthGrid(2026, 12, "2000-01-01");
    assert.equal(weeks.length, 5);
    assert.ok(weeks.every((w) => w.length === 7));

    const first = weeks[0][0];
    assert.equal(first.iso, "2026-11-29");
    assert.equal(first.inMonth, false);

    const dec1 = weeks[0][2];
    assert.equal(dec1.iso, "2026-12-01");
    assert.equal(dec1.day, 1);
    assert.equal(dec1.inMonth, true);

    const last = weeks[4][6];
    assert.equal(last.iso, "2027-01-02");
    assert.equal(last.inMonth, false);
});

test("monthGrid: a month that starts on Sunday has no leading days", () => {
    // February 2026 starts on a Sunday and has 28 days, so it fills exactly 4 weeks.
    const weeks = model.monthGrid(2026, 2, "2000-01-01");
    assert.equal(weeks.length, 4);
    assert.equal(weeks[0][0].iso, "2026-02-01");
    assert.equal(weeks[0][0].inMonth, true);
});

test("monthGrid: a leap February has 29 days in the month", () => {
    const weeks = model.monthGrid(2028, 2, "2000-01-01");
    const inMonth = weeks.flat().filter((d) => d.inMonth);
    assert.equal(inMonth.length, 29);
    assert.equal(inMonth.at(-1).iso, "2028-02-29");
});

test("monthGrid marks only today's cell, and none if today is outside the grid", () => {
    const marked = model.monthGrid(2026, 12, "2026-12-15").flat().filter((d) => d.isToday);
    assert.deepEqual(marked.map((d) => d.iso), ["2026-12-15"]);

    const none = model.monthGrid(2026, 12, "2025-01-01").flat().filter((d) => d.isToday);
    assert.deepEqual(none, []);
});

test("projectsByDate groups projects by target date, skipping undated ones", () => {
    let store = model.emptyStore();
    store = model.addProject(store, fixedProject("a", { name: "A", targetDate: "2026-12-10" }));
    store = model.addProject(store, fixedProject("b", { name: "B" }));
    store = model.addProject(store, fixedProject("c", { name: "C", targetDate: "2026-12-10" }));

    const byDate = model.projectsByDate(store);
    assert.deepEqual(byDate.get("2026-12-10").map((p) => p.id), ["a", "c"]);
    assert.equal(byDate.size, 1);
});
