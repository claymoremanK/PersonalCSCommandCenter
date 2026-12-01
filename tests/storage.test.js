// Run with: npm test
// Tests the save and load rules in storage.js with a fake localStorage,
// so no browser is needed.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as model from "../js/model.js";
import * as storage from "../js/storage.js";

const {
    STORE_KEY,
    SAVE_FAILED_MESSAGE,
    loadStore,
    saveStore,
    parseStore,
    backupText,
    keepCopyBeforeReplacing,
} = storage;
const LEGACY_KEY = "myTasks";

// A stand-in for the browser's localStorage. Set state.failWrites to make
// every write throw, like a full or blocked storage.
function fakeLocalStorage() {
    const data = new Map();
    const state = { failWrites: false };
    return {
        data,
        state,
        get length() {
            return data.size;
        },
        key: (i) => [...data.keys()][i] ?? null,
        getItem: (key) => (data.has(key) ? data.get(key) : null),
        setItem: (key, value) => {
            if (state.failWrites) throw new Error("QuotaExceededError");
            data.set(key, String(value));
        },
        removeItem: (key) => data.delete(key),
    };
}

let fake;

beforeEach(() => {
    fake = fakeLocalStorage();
    // defineProperty works even where Node already defines localStorage.
    Object.defineProperty(globalThis, "localStorage", { value: fake, configurable: true, writable: true });
});

const oneProjectStore = () =>
    model.addProject(model.emptyStore(), model.createProject({ name: "Kept" }, { id: "p1" }));

const backupKeys = () => [...fake.data.keys()].filter((k) => k.startsWith(`${STORE_KEY}.backup-`));

// --- parseStore ------------------------------------------------------

test("parseStore returns the store for valid text", () => {
    const store = oneProjectStore();
    assert.deepEqual(parseStore(JSON.stringify(store)), store);
});

test("parseStore returns null for missing, broken or wrong-shaped text", () => {
    assert.equal(parseStore(null), null);
    assert.equal(parseStore(""), null);
    assert.equal(parseStore("{bad"), null);
    assert.equal(parseStore("[]"), null);
    assert.equal(parseStore(JSON.stringify({ version: 2, projects: [null], tasks: [] })), null);
});

// --- saveStore -------------------------------------------------------

test("saveStore writes the store under the store key", () => {
    const store = oneProjectStore();
    saveStore(store);
    assert.deepEqual(parseStore(fake.data.get(STORE_KEY)), store);
});

test("saveStore throws the readable message when the browser refuses the write", () => {
    fake.state.failWrites = true;
    assert.throws(() => saveStore(oneProjectStore()), { message: SAVE_FAILED_MESSAGE });
});

// --- loadStore -------------------------------------------------------

test("loadStore returns the saved store with no notice", () => {
    const store = oneProjectStore();
    fake.setItem(STORE_KEY, JSON.stringify(store));

    const result = loadStore();

    assert.deepEqual(result.store, store);
    assert.equal(result.notice, null);
});

test("loadStore on an empty browser returns an empty store with no notice", () => {
    const result = loadStore();
    assert.deepEqual(result.store, model.emptyStore());
    assert.equal(result.notice, null);
    assert.deepEqual(backupKeys(), []);
});

test("loadStore copies unreadable JSON aside before starting empty", () => {
    fake.setItem(STORE_KEY, "{not json");

    const result = loadStore();

    assert.deepEqual(result.store, model.emptyStore());
    assert.match(result.notice, /a copy was kept/);
    assert.equal(backupKeys().length, 1);
    assert.equal(fake.data.get(backupKeys()[0]), "{not json");
});

test("loadStore copies data aside when it parses but fails validation", () => {
    const damaged = JSON.stringify({ version: 2, projects: [null], tasks: [] });
    fake.setItem(STORE_KEY, damaged);

    loadStore();

    assert.equal(backupKeys().length, 1);
    assert.equal(fake.data.get(backupKeys()[0]), damaged);
});

test("loadStore says so when the backup copy cannot be written", () => {
    fake.setItem(STORE_KEY, "{not json");
    fake.state.failWrites = true;

    const result = loadStore();

    assert.deepEqual(result.store, model.emptyStore());
    assert.match(result.notice, /backup copy couldn't be made/);
});

test("loadStore migrates the old flat task list and saves it", () => {
    fake.setItem(LEGACY_KEY, JSON.stringify([{ id: 1, title: "Old task", completed: false }]));

    const { store, notice } = loadStore();

    assert.equal(notice, null);
    assert.equal(store.projects[0].name, "General");
    assert.equal(store.tasks[0].title, "Old task");
    assert.deepEqual(parseStore(fake.data.get(STORE_KEY)), store);
});

test("loadStore prefers the new store over the old list when both exist", () => {
    const store = oneProjectStore();
    fake.setItem(STORE_KEY, JSON.stringify(store));
    fake.setItem(LEGACY_KEY, JSON.stringify([{ id: 1, title: "Old task", completed: false }]));

    assert.deepEqual(loadStore().store, store);
});

test("loading the same damaged data again does not add another backup", () => {
    fake.setItem(STORE_KEY, "{not json");

    loadStore();
    loadStore();
    loadStore();

    assert.equal(backupKeys().length, 1);
});

test("two different damaged values each get their own backup", () => {
    fake.setItem(STORE_KEY, "{first");
    loadStore();
    fake.setItem(STORE_KEY, "{second");
    loadStore();

    assert.equal(backupKeys().length, 2);
});

// --- backupText ------------------------------------------------------

test("a backup file reads back as the same store", () => {
    const store = oneProjectStore();
    assert.deepEqual(parseStore(backupText(store)), store);
});

test("an empty store also makes a valid backup", () => {
    assert.deepEqual(parseStore(backupText(model.emptyStore())), model.emptyStore());
});

test("a backup file that isn't a store is rejected", () => {
    assert.equal(parseStore(backupText({ hello: "world" })), null);
    assert.equal(parseStore("not a file at all"), null);
});

// --- keepCopyBeforeReplacing ----------------------------------------

test("keepCopyBeforeReplacing copies the stored data exactly", () => {
    const store = oneProjectStore();
    fake.setItem(STORE_KEY, JSON.stringify(store));

    assert.equal(keepCopyBeforeReplacing(), true);

    assert.equal(backupKeys().length, 1);
    assert.equal(fake.data.get(backupKeys()[0]), JSON.stringify(store));
});

test("keepCopyBeforeReplacing does nothing when nothing is stored", () => {
    assert.equal(keepCopyBeforeReplacing(), true);
    assert.deepEqual(backupKeys(), []);
});

test("keepCopyBeforeReplacing does not repeat an identical copy", () => {
    fake.setItem(STORE_KEY, JSON.stringify(oneProjectStore()));

    keepCopyBeforeReplacing();
    keepCopyBeforeReplacing();

    assert.equal(backupKeys().length, 1);
});

test("keepCopyBeforeReplacing reports failure when the copy can't be written", () => {
    fake.setItem(STORE_KEY, JSON.stringify(oneProjectStore()));
    fake.state.failWrites = true;

    assert.equal(keepCopyBeforeReplacing(), false);
});
