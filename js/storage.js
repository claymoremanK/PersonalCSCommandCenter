// storage.js: the only file that touches localStorage.
//
// Everything else works with plain store objects. If we ever switch to a
// server or a different storage method, only this file changes.

import { emptyStore, isStore, migrateLegacyTasks } from "./model.js";

export const STORE_KEY = "commandCenter.v2";
const LEGACY_KEY = "myTasks"; // the flat task list from Phase 0

// The message the page shows when a save fails.
export const SAVE_FAILED_MESSAGE =
    "Couldn't save your changes. Your browser storage may be full or turned off.";

// Parses text as JSON. Returns null for missing or broken text, so a bad
// value never crashes the page.
function parseJSON(raw) {
    if (typeof raw !== "string") return null;
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

// Returns the raw text stored under a key, or null if there is none or storage
// can't be read at all (for example, when the browser blocks it).
function readRaw(key) {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

// Turns text from storage into a store, or null if it isn't a valid store.
// Used for the first load and for changes that other tabs saved.
export function parseStore(raw) {
    const value = parseJSON(raw);
    return isStore(value) ? value : null;
}

// Throws SAVE_FAILED_MESSAGE if the browser refuses the write, so the caller
// can show it and keep the page unchanged.
export function saveStore(store) {
    try {
        localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch {
        throw new Error(SAVE_FAILED_MESSAGE);
    }
}

// Copies unreadable data under a new key before anything replaces it.
// Returns true if the copy was written.
function backUp(raw) {
    const key = `${STORE_KEY}.backup-${Date.now()}`;
    try {
        localStorage.setItem(key, raw);
        return true;
    } catch {
        return false;
    }
}

// Order of checks:
//   1. A valid new-format store wins.
//   2. If new-format data exists but can't be read, copy it aside first, so the
//      next save can't destroy it without a copy.
//   3. If old tasks exist, migrate them once and save.
//   4. Otherwise, start empty.
//
// Returns { store, notice }. notice is a message for the page when something
// needs the user's attention, or null when everything is fine.
export function loadStore() {
    const raw = readRaw(STORE_KEY);
    const saved = parseStore(raw);
    if (saved) return { store: saved, notice: null };

    let notice = null;
    if (raw !== null) {
        notice = backUp(raw)
            ? "Your saved data couldn't be read, so a copy was kept and the page started empty."
            : "Your saved data couldn't be read, and a backup copy couldn't be made. Your next change will replace it.";
    }

    const legacy = parseJSON(readRaw(LEGACY_KEY));
    if (Array.isArray(legacy)) {
        const migrated = migrateLegacyTasks(legacy);
        try {
            saveStore(migrated);
        } catch {
            // Keep the migrated data in memory. The next save reports the failure.
        }
        return { store: migrated, notice };
    }

    return { store: emptyStore(), notice };
}
