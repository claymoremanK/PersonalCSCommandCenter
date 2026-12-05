// app.js: connects the data (model.js + storage.js) to the page.
//
// The flow for every change is the same:
//   user action -> model function returns a NEW store -> update() saves it -> renderAll()

import * as model from "./model.js";
import {
    loadStore,
    saveStore,
    parseStore,
    backupText,
    keepCopyBeforeReplacing,
    STORE_KEY,
} from "./storage.js";

const ROUTES = {
    dashboard: "Dashboard",
    projects: "Projects",
    tasks: "Tasks",
    calendar: "Calendar",
    settings: "Settings",
};

// Tailwind only generates classes it can find as complete strings in the
// source, so every class name below is written out in full, never built
// from pieces like "text-" + color.
const NAV_ACTIVE = ["bg-card", "text-violet-300"];
const NAV_IDLE = ["text-slate-500"];

// The board columns are the project statuses, left to right.
const BOARD = [
    { status: "Planning", listId: "colPlanning", countId: "countPlanning" },
    { status: "In Progress", listId: "colInProgress", countId: "countInProgress" },
    { status: "Completed", listId: "colCompleted", countId: "countCompleted" },
];

// The dashboard lists this many unfinished tasks. The rest are on the Tasks page.
const FOCUS_LIMIT = 5;
// The nearest this many upcoming deadlines are highlighted.
const DEADLINE_HIGHLIGHT = 5;

// loadStore also returns a notice when saved data had to be set aside. It is
// shown once the page is ready, at the end of this file.
const loaded = loadStore();
let store = loaded.store;

// Which project the shared project form is editing. null means "creating".
let editingProjectId = null;

// If the form was opened from a workspace, the hash to return to when it
// closes. null means stay on the Projects page.
let formReturnHash = null;

// The task being renamed right now, or null. Rows are rebuilt on every render,
// so each row reads this to decide whether to draw itself as a form.
let editingTaskId = null;

// What has been typed in the rename box, so a redraw or a failed save keeps it.
let editingDraft = null;

// The project form's fields as they were when it opened.
let openedFields = null;

// The project that the workspace's "add task" box was last used for.
let workspaceFormProjectId = null;

// When the page was last drawn. Overdue marks, deadlines and the calendar all
// depend on today, and this page may stay open for days.
let shownDay = new Date();

const NO_PROJECT_MESSAGE = "Create a project before adding tasks.";

// Where keyboard focus should go after the next render. null means "back where
// it was". See renderAll.
let pendingFocusKey = null;

// --- Small helpers ---------------------------------------------------

const $ = (id) => document.getElementById(id);

// Creates an element with text. textContent (not innerHTML) means user
// input is shown as plain text, never run as HTML.
function el(tag, className, text = "") {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
}

// "2026-12-03" becomes a Date at local midnight. new Date("2026-12-03") would
// be read as UTC, which can show the wrong day in some time zones.
function parseDate(iso) {
    const [year, month, day] = iso.split("-").map(Number);
    return new Date(year, month - 1, day);
}

function formatDate(iso) {
    return parseDate(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function isOverdue(project) {
    return model.isOverdue(project, model.localIsoDate(new Date()));
}

// --- State -----------------------------------------------------------

// Saves first, then changes the page. If the save fails, the page is redrawn
// from the saved data and a banner explains why. Returns true if the save worked.
function update(nextStore) {
    try {
        saveStore(nextStore);
    } catch (err) {
        showBanner(err.message);
        // Redraw from the saved data, so controls such as checkboxes show what is really stored.
        renderAll();
        return false;
    }
    store = nextStore;
    hideBanner();
    renderAll();
    return true;
}

// One banner at the top of the page, for save failures and recovery notices.
function showBanner(message) {
    const banner = $("statusBanner");
    banner.textContent = message;
    banner.hidden = false;
}

function hideBanner() {
    const banner = $("statusBanner");
    banner.textContent = "";
    banner.hidden = true;
}

// --- Routing: #/dashboard, #/tasks, ..., and #/projects/<id> for a workspace

// Reads the hash into a route name and, for a workspace, a project id.
function parseRoute() {
    const [name = "", rawId] = location.hash.replace("#/", "").split("/");

    if (name === "projects" && rawId) {
        return { route: "workspace", projectId: safeDecode(rawId) };
    }

    // Object.hasOwn avoids matching built-ins like "constructor".
    const route = Object.hasOwn(ROUTES, name) ? name : "dashboard";
    return { route, projectId: null };
}

// A hand-edited hash can hold bad percent-encoding, which would throw.
// An empty id is treated as not found, so the workspace redirects.
function safeDecode(text) {
    try {
        return decodeURIComponent(text);
    } catch {
        return "";
    }
}

function showRoute() {
    const { route, projectId } = parseRoute();

    // A half-typed task belongs to the project it was typed in.
    if (route === "workspace" && projectId !== workspaceFormProjectId) {
        workspaceTaskForm.reset();
        workspaceTaskError.textContent = "";
        workspaceFormProjectId = projectId;
    }

    // The project form lives on the Projects page. Leaving that page abandons
    // it, so a later Cancel can't jump back to a workspace from long ago.
    if (route !== "projects" && !$("projectForm").hidden) discardProjectForm();

    // A half-typed task rename doesn't survive leaving the page. Redraw, so the
    // row isn't still an editor when you come back.
    if (editingTaskId !== null) {
        editingTaskId = null;
        editingDraft = null;
        renderAll();
    }
    setSettingsStatus("");

    // A workspace is part of Projects, so the nav and title treat it that way.
    const navRoute = route === "workspace" ? "projects" : route;
    $("pageTitle").textContent = ROUTES[navRoute];

    for (const section of document.querySelectorAll("[data-view]")) {
        section.hidden = section.dataset.view !== route;
    }

    for (const link of document.querySelectorAll("[data-route]")) {
        const active = link.dataset.route === navRoute;
        link.classList.remove(...(active ? NAV_IDLE : NAV_ACTIVE));
        link.classList.add(...(active ? NAV_ACTIVE : NAV_IDLE));
        if (active) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
    }

    if (route === "tasks") taskInput.focus();
    if (route === "projects" && !$("projectForm").hidden) $("projectName").focus();

    renderWorkspace();
}

// --- Rendering -------------------------------------------------------

// Rebuilding the page destroys whichever control had keyboard focus, which
// sends a keyboard user back to the top after every checkbox. So: note which
// control had focus, rebuild, then focus its twin in the new page.
//
// Controls opt in with data-focus-key. The Tasks page and a workspace can both
// hold a row for the same task, so only the visible control with that key
// is focused.
function renderAll() {
    const active = document.activeElement;
    const focusKey = pendingFocusKey ?? (active instanceof HTMLElement ? active.dataset.focusKey : undefined);
    pendingFocusKey = null;

    // The task being renamed may have been deleted in another tab.
    if (editingTaskId !== null && !store.tasks.some((t) => t.id === editingTaskId)) {
        editingTaskId = null;
        editingDraft = null;
    }

    renderDashboard();
    renderProjects();
    renderTaskForm();
    renderTasks();
    renderWorkspace();
    renderCalendar();
    renderSettings();

    if (focusKey) findVisible(focusKey)?.focus();
}

function findVisible(focusKey) {
    for (const node of document.querySelectorAll("[data-focus-key]")) {
        // offsetParent is null for anything inside a hidden section.
        if (node.dataset.focusKey === focusKey && node.offsetParent !== null) return node;
    }
    return null;
}

// Every number here is computed from the data. Nothing is stored on a project.
function createProjectCard(project, { showStatus = false } = {}) {
    const stats = model.projectStats(store, project.id);

    const card = el(
        "article",
        "flex flex-col gap-4 rounded-2xl border border-line bg-card p-5 transition-colors hover:border-violet-500/40"
    );

    const header = el("div", "flex items-start justify-between gap-3");
    header.append(el("h3", "min-w-0 break-words font-semibold text-white", project.name));
    if (showStatus) {
        header.append(
            el("span", "shrink-0 rounded-full bg-panel px-2.5 py-1 text-xs font-medium text-slate-300", project.status)
        );
    }

    const bar = el("div", "h-1.5 w-full overflow-hidden rounded-full bg-panel");
    const fill = el("div", "h-full rounded-full bg-violet-500 transition-all");
    // A dynamic percentage can't be a Tailwind class, so it goes in the
    // inline style. This is the one place where we set style directly.
    fill.style.width = `${stats.percent}%`;
    bar.append(fill);

    const footer = el("div", "flex items-center justify-between gap-3 text-xs");
    footer.append(
        el(
            "span",
            "text-slate-400",
            stats.total === 0 ? "No tasks yet" : `${stats.completed} of ${stats.total} tasks done`
        )
    );
    if (project.targetDate) {
        footer.append(
            el(
                "span",
                isOverdue(project) ? "shrink-0 text-red-400" : "shrink-0 text-slate-500",
                `Due ${formatDate(project.targetDate)}`
            )
        );
    }

    // View, Edit and Delete are separate controls. The card itself has no click
    // action, so clicking one of them can't trigger any of the others.
    const actions = el("div", "flex items-center gap-1 border-t border-line pt-3");

    // A link, not a button: it navigates, so it works with middle-click too.
    const viewLink = el(
        "a",
        "rounded-md px-2.5 py-1 text-sm font-medium text-violet-300 transition-colors hover:bg-panel",
        "View"
    );
    viewLink.href = `#/projects/${encodeURIComponent(project.id)}`;

    const editButton = el(
        "button",
        "rounded-md px-2.5 py-1 text-sm text-slate-400 transition-colors hover:bg-panel hover:text-slate-100",
        "Edit"
    );
    editButton.type = "button";
    editButton.addEventListener("click", () => openProjectForm(project));

    const deleteButton = el(
        "button",
        "ml-auto rounded-md px-2.5 py-1 text-sm text-slate-500 transition-colors hover:text-red-400",
        "Delete"
    );
    deleteButton.type = "button";
    deleteButton.addEventListener("click", () => confirmDeleteProject(project));

    actions.append(viewLink, editButton, deleteButton);

    card.append(
        header,
        el("p", "line-clamp-2 text-sm text-slate-400", project.description || "No description yet"),
        bar,
        footer,
        actions
    );

    return card;
}

function renderDashboard() {
    const s = model.overallStats(store);

    $("statProjects").textContent = s.projects;
    $("statActive").textContent = s.activeProjects;
    $("statTotalTasks").textContent = s.total;
    $("statCompletedTasks").textContent = s.completed;

    renderProgress(s);
    renderAttention();
    renderDeadlines();
    renderFocusTasks();
    renderOverview();
    renderBoard();
}

// --- Dashboard sections: each one reads from the store, never stores anything

// The track is the ARIA progressbar. The visible fill is only a picture of it.
function renderProgress(s) {
    const hasTasks = s.total > 0;

    $("progressPercent").textContent = `${s.percent}%`;
    $("progressBar").style.width = `${s.percent}%`;
    $("progressDone").textContent = s.completed;
    $("progressRemaining").textContent = s.remaining;
    $("progressEmpty").hidden = hasTasks;

    const track = $("progressTrack");
    track.setAttribute("aria-valuenow", String(s.percent));
    track.setAttribute(
        "aria-valuetext",
        hasTasks ? `${s.completed} of ${s.total} tasks done` : "No tasks yet"
    );
}

// Links go to a project's workspace. The hash is built in one place.
function projectHash(projectId) {
    return `#/projects/${encodeURIComponent(projectId)}`;
}

function renderAttention() {
    const items = model.projectsNeedingAttention(store, model.localIsoDate(new Date()));

    $("attentionList").replaceChildren(...items.map(attentionRow));
    $("attentionEmpty").hidden = items.length > 0;
}

// Each row links to the project's workspace and says why it's listed.
function attentionRow({ project, overdue, noTasks }) {
    const row = el(
        "a",
        "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-card px-4 py-3 transition-colors hover:bg-panel"
    );
    row.href = projectHash(project.id);

    const reasons = el("span", "flex flex-wrap gap-2");
    if (overdue) {
        reasons.append(el("span", "rounded-md bg-panel px-2 py-0.5 text-xs font-medium text-red-400", "Overdue"));
    }
    if (noTasks) {
        reasons.append(el("span", "rounded-md bg-panel px-2 py-0.5 text-xs text-slate-300", "In progress, no tasks"));
    }

    row.append(el("span", "min-w-0 break-words text-sm font-medium text-slate-100", project.name), reasons);
    return row;
}

function renderDeadlines() {
    const deadlines = model.upcomingDeadlines(store, model.localIsoDate(new Date()));
    const rows = deadlines.map((project, index) => deadlineRow(project, index < DEADLINE_HIGHLIGHT));

    $("deadlineList").replaceChildren(...rows);
    $("deadlineEmpty").hidden = deadlines.length > 0;
}

function deadlineRow(project, highlighted) {
    const row = el(
        "a",
        highlighted
            ? "flex items-center justify-between gap-3 rounded-xl bg-violet-500/15 px-4 py-3 transition-colors hover:bg-panel"
            : "flex items-center justify-between gap-3 rounded-xl border border-line bg-card px-4 py-3 transition-colors hover:bg-panel"
    );
    row.href = projectHash(project.id);
    row.append(
        el("span", "min-w-0 break-words text-sm font-medium text-slate-100", project.name),
        el(
            "span",
            highlighted ? "shrink-0 text-xs font-semibold text-violet-300" : "shrink-0 text-xs text-slate-400",
            formatDate(project.targetDate)
        )
    );
    return row;
}

function renderFocusTasks() {
    const tasks = model.tasksToFocusOn(store);
    const shown = tasks.slice(0, FOCUS_LIMIT);
    const extra = tasks.length - shown.length;

    $("focusList").replaceChildren(...shown.map(focusRow));
    $("focusEmpty").hidden = tasks.length > 0;
    $("focusMore").hidden = extra <= 0;
    $("focusMore").textContent = `${extra} more unfinished in Tasks`;
}

// A task with no project (possible only from damaged data) isn't a link.
function focusRow(task) {
    const hasProject = task.projectName !== null;
    const row = el(
        hasProject ? "a" : "div",
        "flex flex-wrap items-center gap-3 rounded-xl border border-line bg-card px-4 py-3 transition-colors hover:bg-panel"
    );
    if (hasProject) row.href = projectHash(task.projectId);

    // The project tag may wrap on a narrow screen, so a long name can't push the row wider than the page.
    row.append(
        el("span", "min-w-0 flex-1 break-words text-sm font-medium text-slate-100", task.title),
        el("span", "max-w-full break-words rounded-md bg-panel px-2 py-0.5 text-xs text-slate-400", task.projectName ?? "Unknown project"),
        el("span", "shrink-0 text-xs text-slate-500", "To do")
    );
    return row;
}

function renderOverview() {
    $("overviewList").replaceChildren(...store.projects.map(overviewRow));
    $("overviewEmpty").hidden = store.projects.length > 0;
}

// The whole row is a link to the project's workspace.
function overviewRow(project) {
    const stats = model.projectStats(store, project.id);
    const row = el(
        "a",
        "flex flex-col gap-3 rounded-xl border border-line bg-card p-4 transition-colors hover:bg-panel"
    );
    row.href = projectHash(project.id);

    const top = el("div", "flex items-start justify-between gap-3");
    top.append(
        el("span", "min-w-0 break-words font-semibold text-white", project.name),
        el("span", "shrink-0 rounded-full bg-panel px-2.5 py-1 text-xs font-medium text-slate-300", project.status)
    );

    const bar = el("div", "h-1.5 w-full overflow-hidden rounded-full bg-panel");
    const fill = el("div", "h-full rounded-full bg-violet-500 transition-all");
    fill.style.width = `${stats.percent}%`;
    bar.append(fill);

    const footer = el("div", "flex items-center justify-between gap-3 text-xs");
    footer.append(
        el(
            "span",
            "text-slate-400",
            stats.total === 0 ? "No tasks yet" : `${stats.completed} of ${stats.total} tasks done · ${stats.percent}%`
        )
    );
    if (project.targetDate) {
        footer.append(
            el(
                "span",
                isOverdue(project) ? "shrink-0 text-red-400" : "shrink-0 text-slate-500",
                `Due ${formatDate(project.targetDate)}`
            )
        );
    }

    row.append(top, bar, footer);
    return row;
}

function renderBoard() {
    for (const column of BOARD) {
        const projects = store.projects.filter((p) => p.status === column.status);

        const cards = projects.map((p) => createProjectCard(p));
        if (cards.length === 0) {
            cards.push(
                el(
                    "p",
                    "rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-slate-600",
                    "Nothing here yet"
                )
            );
        }

        $(column.listId).replaceChildren(...cards);
        $(column.countId).textContent = projects.length;
    }
}

function renderProjects() {
    $("projectsGrid").replaceChildren(
        ...store.projects.map((p) => createProjectCard(p, { showStatus: true }))
    );
    $("projectsEmpty").hidden = store.projects.length > 0;
}

// Both task forms (the header quick add and the Tasks page) list the same projects.
function renderTaskForm() {
    for (const select of [projectSelect, quickAddProject]) {
        // Keep the user's selection if that project still exists.
        const previous = select.value;

        const options = store.projects.map((p) => {
            const option = document.createElement("option");
            option.value = p.id;
            option.textContent = p.name;
            return option;
        });
        select.replaceChildren(...options);

        if (store.projects.some((p) => p.id === previous)) {
            select.value = previous;
        }
    }

    // "Create a project first" stops being true as soon as one exists.
    if (store.projects.length > 0) {
        for (const error of [taskError, quickAddError]) {
            if (error.textContent === NO_PROJECT_MESSAGE) error.textContent = "";
        }
    }
}

// projectName is shown as a tag. The workspace passes null, because every
// task there already belongs to the project on screen.
function createTaskItem(task, projectName = null) {
    if (task.id === editingTaskId) return createTaskEditor(task);

    const item = el(
        "li",
        "flex items-center gap-3 rounded-xl border border-line bg-card px-4 py-3 transition-colors hover:border-violet-500/40"
    );

    const label = el("label", "flex min-w-0 flex-1 cursor-pointer items-center gap-3");

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = task.completed;
    checkbox.className = "size-4 shrink-0 cursor-pointer accent-violet-500";
    checkbox.dataset.focusKey = `task-${task.id}-check`;
    checkbox.addEventListener("change", () => {
        update(model.setTaskCompleted(store, task.id, checkbox.checked));
    });

    const title = el(
        "span",
        task.completed
            ? "min-w-0 flex-1 break-words text-sm font-medium text-slate-500 line-through"
            : "min-w-0 flex-1 break-words text-sm font-medium text-slate-100",
        task.title
    );

    label.append(checkbox, title);
    if (projectName !== null) {
        label.append(
            el("span", "shrink-0 rounded-md bg-panel px-2 py-0.5 text-xs text-slate-400", projectName)
        );
    }

    const editButton = el(
        "button",
        "rounded-md px-2 py-1 text-sm text-slate-400 transition-colors hover:text-slate-100",
        "Edit"
    );
    editButton.type = "button";
    editButton.dataset.focusKey = `task-${task.id}-edit`;
    editButton.setAttribute("aria-label", `Rename task: ${task.title}`);
    editButton.addEventListener("click", () => startEditingTask(task));

    const deleteButton = el(
        "button",
        "rounded-md px-2 py-1 text-sm text-slate-500 transition-colors hover:text-red-400",
        "Delete"
    );
    deleteButton.type = "button";
    deleteButton.setAttribute("aria-label", `Delete task: ${task.title}`);
    deleteButton.addEventListener("click", () => {
        update(model.deleteTask(store, task.id));
    });

    const actions = el("div", "flex shrink-0 items-center gap-1");
    actions.append(editButton, deleteButton);

    item.append(label, actions);
    return item;
}

// --- Renaming a task: the row turns into a one-field form ------------

// `draft` is text to put back in the box (after a failed save). Without it the
// box starts with the current title, fully selected.
function startEditingTask(task, draft = null) {
    editingTaskId = task.id;
    editingDraft = draft;
    renderAll();

    const input = findVisible(`task-${task.id}-input`);
    if (!input) return;
    input.focus();
    if (draft === null) input.select();
    else input.setSelectionRange(input.value.length, input.value.length);
}

// Leave edit mode. Focus goes back to the row's Edit button on the next render.
function finishEditingTask(taskId) {
    editingTaskId = null;
    editingDraft = null;
    pendingFocusKey = `task-${taskId}-edit`;
}

function cancelEditingTask(taskId) {
    finishEditingTask(taskId);
    renderAll();
}

// Enter saves and Escape cancels, the same as in any form.
function createTaskEditor(task) {
    const item = el(
        "li",
        "flex flex-col gap-2 rounded-xl border border-line bg-card px-4 py-3"
    );
    const form = el("form", "flex flex-col gap-3 sm:flex-row");

    const input = document.createElement("input");
    input.type = "text";
    input.value = editingDraft ?? task.title;
    input.autocomplete = "off";
    input.setAttribute("aria-label", "Task title");
    input.dataset.focusKey = `task-${task.id}-input`;
    input.className =
        "min-w-0 flex-1 rounded-xl border border-line bg-panel px-4 py-2 text-sm text-slate-100 focus:border-violet-500 focus:outline-none focus:ring-1 focus:ring-violet-500";

    const saveButton = el(
        "button",
        "rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-hover",
        "Save"
    );
    saveButton.type = "submit";

    const cancelButton = el(
        "button",
        "rounded-xl px-4 py-2 text-sm font-semibold text-slate-400 transition-colors hover:bg-panel hover:text-slate-100",
        "Cancel"
    );
    cancelButton.type = "button";

    const error = el("p", "min-h-5 text-sm text-red-400");
    error.setAttribute("role", "alert");

    form.addEventListener("submit", (event) => {
        event.preventDefault();
        try {
            // Validation lives in model.js. A throw keeps the editor open with the message.
            const next = model.updateTask(store, task.id, { title: input.value });
            const typed = input.value;

            // update() redraws the rows, so leave edit mode first. If the save fails it
            // shows the banner and redraws from the saved data, so open the editor
            // again with what was typed.
            finishEditingTask(task.id);
            if (!update(next)) startEditingTask(task, typed);
        } catch (err) {
            error.textContent = err.message;
        }
    });

    input.addEventListener("input", () => {
        editingDraft = input.value;
    });
    cancelButton.addEventListener("click", () => cancelEditingTask(task.id));
    input.addEventListener("keydown", (event) => {
        if (event.key === "Escape") cancelEditingTask(task.id);
    });

    form.append(input, saveButton, cancelButton);
    item.append(form, error);
    return item;
}

// What the Tasks page shows. Kept in memory only, so a reload starts with All tasks.
const taskFilter = { status: "all", projectId: null, sort: "added" };

// The project list in the filter. If the chosen project was deleted, go back to All projects.
function renderTaskFilterOptions() {
    if (taskFilter.projectId !== null && !store.projects.some((p) => p.id === taskFilter.projectId)) {
        taskFilter.projectId = null;
    }

    const allOption = new Option("All projects", "");
    const projectOptions = store.projects.map((p) => new Option(p.name, p.id));
    taskProjectFilter.replaceChildren(allOption, ...projectOptions);
    taskProjectFilter.value = taskFilter.projectId ?? "";
}

function renderTasks() {
    renderTaskFilterOptions();

    const rows = model.filteredTasks(store, taskFilter);
    const items = rows.map((row) => createTaskItem(row, row.projectName ?? "Unknown project"));

    taskList.replaceChildren(...items);
    // "No tasks yet" only when there are none at all. Otherwise the filters are hiding them.
    $("taskEmpty").hidden = store.tasks.length > 0;
    $("taskNoMatch").hidden = store.tasks.length === 0 || rows.length > 0;
}

// --- Project workspace: one project's progress and tasks -------------

// The project shown in the workspace right now, or null if the page isn't a
// workspace or the project no longer exists.
function currentWorkspaceProject() {
    const { route, projectId } = parseRoute();
    return route === "workspace" ? model.findProject(store, projectId) : null;
}

// Fills the workspace from the store. Does nothing unless the workspace is
// the current route, so it's safe to call from renderAll on every change.
function renderWorkspace() {
    const { route, projectId } = parseRoute();
    if (route !== "workspace") return;

    const project = model.findProject(store, projectId);
    if (!project) {
        // Unknown or deleted id: go back to the list rather than show an empty page.
        location.hash = "#/projects";
        return;
    }

    const stats = model.projectStats(store, project.id);
    const overdue = isOverdue(project);

    $("pageTitle").textContent = project.name;
    $("workspaceStatus").textContent = project.status;
    $("workspaceTargetDate").textContent = project.targetDate
        ? `Due ${formatDate(project.targetDate)}`
        : "No target date";
    $("workspaceTargetDate").classList.toggle("text-red-400", overdue);
    $("workspaceTargetDate").classList.toggle("text-slate-500", !overdue);
    $("workspaceDescription").textContent = project.description || "No description yet";

    $("workspacePercent").textContent = `${stats.percent}%`;
    $("workspaceBar").style.width = `${stats.percent}%`;
    $("workspaceTotal").textContent = stats.total;
    $("workspaceCompleted").textContent = stats.completed;
    $("workspaceRemaining").textContent = stats.remaining;

    const tasks = model.tasksForProject(store, project.id);
    $("workspaceTaskList").replaceChildren(...tasks.map((task) => createTaskItem(task)));
    $("workspaceTaskEmpty").hidden = tasks.length > 0;
}

// --- Project form: one form for both creating and editing ------------

// A project as the form's fields hold it. No project gives the starting values.
function projectFields(project) {
    return {
        name: project?.name ?? "",
        description: project?.description ?? "",
        status: project?.status ?? "Planning",
        targetDate: project?.targetDate ?? "",
    };
}

const FIELD_LABELS = { name: "name", description: "description", status: "status", targetDate: "target date" };

// Turns the form into changes for the project being edited, leaving out fields
// that weren't touched here. Returns null, after warning once, if a field was
// also changed in another tab. Saving again then keeps this form's version.
function changesToSave(fields) {
    const current = model.findProject(store, editingProjectId);
    // Deleted meanwhile: updateProject throws and says so.
    if (!current) return fields;

    const now = projectFields(current);
    const { changes, conflicts } = model.mergeFormEdits(openedFields, fields, now);
    if (conflicts.length === 0) return changes;

    for (const key of conflicts) openedFields[key] = now[key];
    const names = conflicts.map((key) => FIELD_LABELS[key]).join(", ");
    $("projectError").textContent =
        `Also changed in another tab: ${names}. Save again to keep your version, or Cancel to drop your edits.`;
    return null;
}

function openProjectForm(project = null) {
    editingProjectId = project ? project.id : null;
    $("projectFormTitle").textContent = project ? "Edit project" : "New project";
    $("projectSubmit").textContent = project ? "Save changes" : "Create project";
    openedFields = projectFields(project);
    $("projectName").value = openedFields.name;
    $("projectDescription").value = openedFields.description;
    $("projectStatus").value = openedFields.status;
    $("projectTargetDate").value = openedFields.targetDate;
    $("projectError").textContent = "";
    $("projectForm").hidden = false;

    // Opened from a workspace: remember it, so saving or cancelling returns there.
    const { route } = parseRoute();
    formReturnHash = route === "workspace" ? location.hash : null;

    // The form lives on the Projects page, so open that page too.
    // showRoute() moves focus into the form once the page is visible.
    if (route !== "projects") location.hash = "#/projects";
    else $("projectName").focus();
}

// Closes the form and forgets everything about it, without going anywhere.
// showRoute() uses this when you leave the Projects page with the form open.
function discardProjectForm() {
    formReturnHash = null;
    editingProjectId = null;
    $("projectForm").hidden = true;
    $("projectForm").reset();
    $("projectError").textContent = "";
}

// Save and Cancel use this one: it also returns to the workspace the form came from.
function closeProjectForm() {
    const returnHash = formReturnHash;
    discardProjectForm();

    // If the project was deleted meanwhile, the workspace redirects to the list.
    if (returnHash) location.hash = returnHash;
}

function confirmDeleteProject(project) {
    const taskCount = model.projectStats(store, project.id).total;
    const taskNote =
        taskCount === 0
            ? "It has no tasks."
            : `Its ${taskCount} ${taskCount === 1 ? "task" : "tasks"} will be deleted too.`;

    const confirmed = window.confirm(`Delete "${project.name}"? ${taskNote} This can't be undone.`);
    if (!confirmed) return;

    if (editingProjectId === project.id) closeProjectForm();
    update(model.deleteProject(store, project.id));
}

// --- Calendar: one month at a time; each project shows on its target date ---

// Chips shown per day before "+N more". Keeps a day cell readable on a phone.
const CALENDAR_CHIP_LIMIT = 3;

// The month on screen. Starts on the current month. It isn't stored, so a reload resets it.
const calendarView = (() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
})();

function shiftCalendarMonth(delta) {
    const index = calendarView.year * 12 + (calendarView.month - 1) + delta;
    calendarView.year = Math.floor(index / 12);
    calendarView.month = (index % 12) + 1;
    renderCalendar();
}

function goToTodayMonth() {
    const now = new Date();
    calendarView.year = now.getFullYear();
    calendarView.month = now.getMonth() + 1;
    renderCalendar();
}

// Weekday names for the header row. Uses fixed UTC dates, so the names don't depend on today.
function renderCalendarWeekdays() {
    const names = Array.from({ length: 7 }, (_, i) =>
        el(
            "span",
            "bg-panel py-2 text-center text-xs font-semibold text-slate-500",
            new Date(Date.UTC(2026, 0, 4 + i)).toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" })
        )
    );
    $("calendarWeekdays").replaceChildren(...names);
}

function renderCalendar() {
    const { year, month } = calendarView;
    const weeks = model.monthGrid(year, month, model.localIsoDate(new Date()));
    const byDate = model.projectsByDate(store);

    $("calendarTitle").textContent = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(undefined, {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
    });

    const days = weeks.flat();
    const cells = days.map((day) => calendarCell(day, byDate.get(day.iso) ?? []));
    $("calendarGrid").replaceChildren(...cells);

    const hasProjectThisMonth = days.some((day) => day.inMonth && byDate.has(day.iso));
    $("calendarEmpty").hidden = hasProjectThisMonth;
}

// One day. Days outside the month are dimmed, so the grid still looks complete.
function calendarCell(day, projects) {
    const cell = el(
        "div",
        day.inMonth ? "flex min-h-24 min-w-0 flex-col gap-1 bg-card p-1.5" : "flex min-h-24 min-w-0 flex-col gap-1 bg-panel p-1.5"
    );

    const number = day.isToday
        ? el("span", "grid size-6 place-items-center rounded-full bg-accent text-xs font-semibold text-white", String(day.day))
        : el(
              "span",
              day.inMonth ? "px-1 text-xs font-medium text-slate-300" : "px-1 text-xs text-slate-600",
              String(day.day)
          );
    cell.append(number);

    const shown = projects.slice(0, CALENDAR_CHIP_LIMIT);
    for (const project of shown) cell.append(calendarChip(project));

    const extra = projects.length - shown.length;
    if (extra > 0) cell.append(el("span", "px-1 text-[11px] text-slate-500", `+${extra} more`));

    return cell;
}

// A project's name on its target date. Overdue is red, finished is muted. Both link to the workspace.
function calendarChip(project) {
    let tone = "bg-violet-500/15 text-violet-200 hover:bg-violet-500/25";
    if (isOverdue(project)) tone = "bg-red-500/15 text-red-300 hover:bg-red-500/25";
    if (project.status === "Completed") tone = "bg-panel text-slate-500 line-through hover:bg-card";

    const chip = el("a", `truncate rounded-md px-1.5 py-0.5 text-[11px] transition-colors ${tone}`, project.name);
    chip.href = projectHash(project.id);
    chip.title = `${project.name}: ${project.status}`;
    return chip;
}

// --- Settings: a summary, backup download, restore, and clear all data ---

function setSettingsStatus(message) {
    $("settingsStatus").textContent = message;
}

function plural(count, word) {
    return count === 1 ? word : `${word}s`;
}

function renderSettings() {
    const s = model.overallStats(store);
    $("settingsCounts").textContent =
        `${s.projects} ${plural(s.projects, "project")} and ${s.total} ${plural(s.total, "task")} saved in this browser.`;
}

// Downloads the current data as a JSON file named with today's date.
function exportBackup() {
    const blob = new Blob([backupText(store)], { type: "application/json" });
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = `command-center-backup-${model.localIsoDate(new Date())}.json`;
    document.body.append(link);
    link.click();
    link.remove();

    // Some browsers need the download to start before the link is released.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSettingsStatus("Backup downloaded.");
}

// Reads a backup file and, once confirmed, replaces the data with it. The file
// is checked first, so a wrong file changes nothing.
async function restoreFromFile(file) {
    setSettingsStatus("");

    let text;
    try {
        text = await file.text();
    } catch {
        setSettingsStatus("Couldn't read that file. Nothing was changed.");
        return;
    }

    const restored = parseStore(text);
    if (restored === null) {
        setSettingsStatus("That isn't a Command Center backup file. Nothing was changed.");
        return;
    }

    const s = model.overallStats(restored);
    const confirmed = window.confirm(
        `Replace everything with this backup (${s.projects} ${plural(s.projects, "project")}, ` +
            `${s.total} ${plural(s.total, "task")})? A copy of your current data is kept in this browser first.`
    );
    if (!confirmed) return;

    if (!keepCopyBeforeReplacing()) {
        setSettingsStatus("Couldn't keep a copy of your current data, so nothing was replaced.");
        return;
    }
    if (update(restored)) setSettingsStatus("Backup restored.");
}

// Deletes everything after confirming, but keeps a copy of the old data first.
function clearAllData() {
    const confirmed = window.confirm(
        "Delete all projects and tasks? Download a backup first if you may need them. " +
            "The app keeps one hidden copy of your data in this browser, but it can't restore that copy."
    );
    if (!confirmed) return;

    if (!keepCopyBeforeReplacing()) {
        setSettingsStatus("Couldn't keep a copy of your current data, so nothing was deleted.");
        return;
    }

    if (editingProjectId !== null) closeProjectForm();
    if (update(model.emptyStore())) setSettingsStatus("All data deleted.");
}

// --- Elements we use often -------------------------------------------

const taskForm = $("addTaskForm");
const taskInput = $("taskName");
const projectSelect = $("projectSelect");
const taskList = $("taskList");
const taskError = $("taskError");

const workspaceTaskForm = $("workspaceTaskForm");
const workspaceTaskInput = $("workspaceTaskName");
const workspaceTaskError = $("workspaceTaskError");

const quickAddForm = $("quickAddForm");
const quickAddName = $("quickAddName");
const quickAddProject = $("quickAddProject");
const quickAddError = $("quickAddError");

const taskStatusFilter = $("taskStatusFilter");
const taskProjectFilter = $("taskProjectFilter");
const taskSort = $("taskSort");

// --- Adding tasks: shared by the Tasks page and the workspace --------

// Returns true if the task was added. On failure, the message goes into
// errorEl and the store is unchanged.
function addTaskToProject(title, projectId, errorEl) {
    errorEl.textContent = "";
    try {
        // createTask validates the title; addTask checks the project exists.
        const task = model.createTask({ title, projectId });
        // update() shows its own banner if the save fails, so the input is kept.
        return update(model.addTask(store, task));
    } catch (err) {
        errorEl.textContent = err.message;
        return false;
    }
}

// --- Events ----------------------------------------------------------

taskForm.addEventListener("submit", (event) => {
    event.preventDefault();

    if (store.projects.length === 0) {
        taskError.textContent = NO_PROJECT_MESSAGE;
        return;
    }

    if (addTaskToProject(taskInput.value, projectSelect.value, taskError)) {
        taskInput.value = "";
    }
});

workspaceTaskForm.addEventListener("submit", (event) => {
    event.preventDefault();

    // Null only if the project was just deleted; the page is already redirecting.
    const project = currentWorkspaceProject();
    if (!project) return;

    if (addTaskToProject(workspaceTaskInput.value, project.id, workspaceTaskError)) {
        workspaceTaskInput.value = "";
    }
});

$("workspaceEdit").addEventListener("click", () => {
    const project = currentWorkspaceProject();
    if (project) openProjectForm(project);
});

$("workspaceDelete").addEventListener("click", () => {
    const project = currentWorkspaceProject();
    if (project) confirmDeleteProject(project);
});

$("newProjectButton").addEventListener("click", () => openProjectForm());
$("projectCancel").addEventListener("click", closeProjectForm);

$("projectForm").addEventListener("submit", (event) => {
    event.preventDefault();
    $("projectError").textContent = "";

    const fields = {
        name: $("projectName").value,
        description: $("projectDescription").value,
        status: $("projectStatus").value,
        targetDate: $("projectTargetDate").value,
    };

    try {
        // Validation lives in model.js. A throw keeps the form open with the
        // message shown, and the stored project is never half-changed.
        let next;
        if (editingProjectId) {
            const changes = changesToSave(fields);
            if (changes === null) return;
            next = model.updateProject(store, editingProjectId, changes);
        } else {
            next = model.addProject(store, model.createProject(fields));
        }
        // If the save failed, the form stays open with the banner showing.
        // Closing it also means a double-click can't submit twice.
        if (update(next)) closeProjectForm();
    } catch (err) {
        $("projectError").textContent = err.message;
    }
});

quickAddForm.addEventListener("submit", (event) => {
    event.preventDefault();

    if (store.projects.length === 0) {
        quickAddError.textContent = NO_PROJECT_MESSAGE;
        return;
    }

    if (addTaskToProject(quickAddName.value, quickAddProject.value, quickAddError)) {
        quickAddName.value = "";
    }
});

taskStatusFilter.addEventListener("change", () => {
    taskFilter.status = taskStatusFilter.value;
    renderTasks();
});
taskProjectFilter.addEventListener("change", () => {
    taskFilter.projectId = taskProjectFilter.value || null;
    renderTasks();
});
taskSort.addEventListener("change", () => {
    taskFilter.sort = taskSort.value;
    renderTasks();
});

$("calendarPrev").addEventListener("click", () => shiftCalendarMonth(-1));
$("calendarNext").addEventListener("click", () => shiftCalendarMonth(1));
$("calendarToday").addEventListener("click", goToTodayMonth);

$("exportButton").addEventListener("click", exportBackup);
$("clearButton").addEventListener("click", clearAllData);
$("importFile").addEventListener("change", (event) => {
    const input = event.target;
    const file = input.files[0];
    // Clear the picker so choosing the same file again still fires "change".
    input.value = "";
    if (file) restoreFromFile(file);
});

window.addEventListener("hashchange", showRoute);

// Another tab saved changes. Take them, so this tab never saves an older copy
// over them. The browser fires this only in the other tabs, not the one that saved.
window.addEventListener("storage", (event) => {
    if (event.key !== STORE_KEY) return;
    const latest = parseStore(event.newValue);
    // Deleted or unreadable: keep what this tab has.
    if (latest === null) return;
    store = latest;
    renderAll();
});

// --- Today's date ----------------------------------------------------

function renderPageDate() {
    $("pageDate").textContent = shownDay.toLocaleDateString(undefined, {
        weekday: "long",
        month: "long",
        day: "numeric",
    });
}

// Redraws everything once the date has changed.
function refreshIfNewDay() {
    const now = new Date();
    if (model.localIsoDate(now) === model.localIsoDate(shownDay)) return;

    // Move the calendar along only if it was showing the month we were in.
    const onCurrentMonth =
        calendarView.year === shownDay.getFullYear() && calendarView.month === shownDay.getMonth() + 1;
    shownDay = now;
    if (onCurrentMonth) goToTodayMonth();
    renderPageDate();
    renderAll();
}

// Check once a minute, and when the tab is shown again (browsers slow down hidden tabs).
setInterval(refreshIfNewDay, 60_000);
document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshIfNewDay();
});

// --- Start -----------------------------------------------------------

// No project is created automatically. Deleting your last project stays
// deleted after a refresh. The task form asks you to create a project first.

renderPageDate();

if (loaded.notice) showBanner(loaded.notice);
renderCalendarWeekdays();
renderAll();
showRoute();
