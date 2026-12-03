// Tests for Phase 5: real dates, stricter validation, renaming tasks, and
// projects saved before target dates existed.

import test from "node:test";
import assert from "node:assert/strict";
import * as model from "../js/model.js";

// --- Small builders, so each test says only what matters -------------

const NOW = "2026-01-01T00:00:00.000Z";

const project = (id, fields = {}) => model.createProject({ name: `Project ${id}`, ...fields }, { id, now: NOW });
const task = (id, projectId, fields = {}) => model.createTask({ title: `Task ${id}`, projectId, ...fields }, { id });

// Raw records, written by hand, the way localStorage or a backup file would hold them.
const rawProject = (fields = {}) => ({
    id: "p1",
    name: "X",
    description: "",
    status: "Planning",
    createdAt: NOW,
    targetDate: null,
    ...fields,
});
const rawTask = (id, fields = {}) => ({ id, projectId: "p1", title: "x", completed: false, ...fields });
const rawStore = (projects, tasks = []) => ({ version: 2, projects, tasks });

// A store saved before target dates existed: the project has no targetDate field at all.
const legacyStore = () =>
    rawStore(
        [
            { id: "old", name: "Old", status: "In Progress" },
            rawProject({ id: "dated", name: "Dated", status: "In Progress", targetDate: "2026-12-05" }),
        ],
        [
            { id: "t1", projectId: "old", title: "in the old project", completed: false },
            { id: "t2", projectId: "dated", title: "in the dated project", completed: false },
        ]
    );

// --- Real calendar dates ---------------------------------------------

test("isRealDate accepts real dates, including a leap day", () => {
    assert.equal(model.isRealDate("2026-12-02"), true);
    assert.equal(model.isRealDate("2028-02-29"), true);
});

test("isRealDate rejects impossible and badly shaped dates", () => {
    const bad = ["2026-13-45", "2026-02-29", "2026-04-31", "2026-00-10", "2026-1-5", "next week", "", null, undefined, 20261202];
    for (const value of bad) {
        assert.equal(model.isRealDate(value), false, `should reject ${String(value)}`);
    }
});

test("createProject rejects a date with the right shape that does not exist", () => {
    assert.throws(() => model.createProject({ name: "X", targetDate: "2026-02-30" }), /YYYY-MM-DD/);
    assert.throws(() => model.createProject({ name: "X", targetDate: "2026-13-45" }), /YYYY-MM-DD/);
    assert.equal(model.createProject({ name: "X", targetDate: "2028-02-29" }).targetDate, "2028-02-29");
});

test("updateProject rejects an impossible date and leaves the project as it was", () => {
    const store = model.addProject(model.emptyStore(), project("p1"));

    assert.throws(() => model.updateProject(store, "p1", { targetDate: "2026-02-30" }), /YYYY-MM-DD/);
    assert.equal(store.projects[0].targetDate, null);
});

// --- isStore: field types, older saves, unique ids -------------------

test("isStore rejects a bad target date and wrong-typed project fields", () => {
    assert.equal(model.isStore(rawStore([rawProject()])), true);
    assert.equal(model.isStore(rawStore([rawProject({ targetDate: "2026-12-05" })])), true);

    assert.equal(model.isStore(rawStore([rawProject({ targetDate: "2026-13-45" })])), false);
    assert.equal(model.isStore(rawStore([rawProject({ targetDate: "soon" })])), false);
    assert.equal(model.isStore(rawStore([rawProject({ targetDate: 5 })])), false);
    assert.equal(model.isStore(rawStore([rawProject({ description: 5 })])), false);
    assert.equal(model.isStore(rawStore([rawProject({ createdAt: 5 })])), false);
});

test("isStore accepts projects saved before the optional fields existed", () => {
    const old = { id: "p1", name: "Old project", status: "In Progress" };
    assert.equal(model.isStore(rawStore([old])), true);
});

test("isStore rejects duplicate project ids and duplicate task ids", () => {
    assert.equal(model.isStore(rawStore([rawProject(), rawProject({ name: "Y" })])), false);
    assert.equal(model.isStore(rawStore([rawProject()], [rawTask("t1"), rawTask("t1")])), false);
    assert.equal(model.isStore(rawStore([rawProject()], [rawTask("t1"), rawTask("t2")])), true);
});

// --- Projects with no targetDate field must not crash the dashboard --

test("tasksToFocusOn puts a task from a project with no targetDate field last, without crashing", () => {
    const result = model.tasksToFocusOn(legacyStore());

    assert.deepEqual(result.map((t) => t.id), ["t2", "t1"]);
    assert.equal(result[1].targetDate, null);
});

test("filteredTasks sorted by deadline copes with a project that has no targetDate field", () => {
    const rows = model.filteredTasks(legacyStore(), { sort: "deadline" });

    assert.deepEqual(rows.map((t) => t.id), ["t2", "t1"]);
    assert.equal(rows[1].targetDate, null);
});

test("upcomingDeadlines and projectsByDate skip a project with no targetDate field", () => {
    const store = legacyStore();

    assert.deepEqual(model.upcomingDeadlines(store, "2026-12-01").map((p) => p.id), ["dated"]);
    assert.deepEqual([...model.projectsByDate(store).keys()], ["2026-12-05"]);
});

// --- Renaming tasks --------------------------------------------------

const renameStore = () => {
    let store = model.addProject(model.emptyStore(), project("p1"));
    store = model.addProject(store, project("p2", { name: "Other" }));
    store = model.addTask(store, task("t1", "p1", { completed: true }));
    store = model.addTask(store, task("t2", "p1"));
    return store;
};

test("updateTask trims the title and keeps the id, project and completed flag", () => {
    const updated = model.updateTask(renameStore(), "t1", { title: "  New title  " });

    assert.deepEqual(updated.tasks[0], {
        id: "t1",
        projectId: "p1",
        title: "New title",
        completed: true,
    });
});

test("updateTask leaves every other task exactly as it was", () => {
    const store = renameStore();
    const updated = model.updateTask(store, "t1", { title: "Renamed" });

    assert.deepEqual(updated.tasks[1], store.tasks[1]);
    assert.deepEqual(updated.projects, store.projects);
});

test("updateTask does not mutate the original store", () => {
    const store = renameStore();
    model.updateTask(store, "t1", { title: "Renamed" });
    assert.equal(store.tasks[0].title, "Task t1");
});

test("updateTask rejects an empty title and leaves the task as it was", () => {
    const store = renameStore();

    assert.throws(() => model.updateTask(store, "t1", { title: "   " }), /title is required/);
    assert.equal(store.tasks[0].title, "Task t1");
});

test("updateTask refuses a task that does not exist", () => {
    assert.throws(() => model.updateTask(renameStore(), "missing", { title: "Ghost" }), /does not exist/);
});

test("updateTask can move a task to another project, but not to a missing one", () => {
    const moved = model.updateTask(renameStore(), "t2", { projectId: "p2" });
    assert.equal(moved.tasks[1].projectId, "p2");

    assert.throws(() => model.updateTask(renameStore(), "t2", { projectId: "ghost" }), /does not exist/);
});

test("updateTask can rename an orphaned task without needing its project", () => {
    const store = {
        ...model.emptyStore(),
        tasks: [{ id: "t1", projectId: "ghost", title: "Orphan", completed: false }],
    };

    const updated = model.updateTask(store, "t1", { title: "Still here" });

    assert.equal(updated.tasks[0].title, "Still here");
    assert.equal(updated.tasks[0].projectId, "ghost");
});
