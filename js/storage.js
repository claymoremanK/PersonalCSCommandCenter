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

const BACKUP_PREFIX = `${STORE_KEY}.backup-`;

// The keys of every backup copy kept so far. Reads the storage's own index,
// so it works with any Storage object.
function backupKeys() {
    const keys = [];
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && key.startsWith(BACKUP_PREFIX)) keys.push(key);
        }
    } catch {
        // Storage can't be read, so there are no backups we can see.
    }
    return keys;
}

// Keeps a copy of text under a new backup key. If an identical copy is already
// kept, nothing is written, so reloading a damaged page doesn't pile up copies.
// Returns true if the text is safely kept.
function backUp(raw) {
    try {
        if (backupKeys().some((key) => localStorage.getItem(key) === raw)) return true;
        const key = `${BACKUP_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        localStorage.setItem(key, raw);
        return true;
    } catch {
        return false;
    }
}

// The text of a backup file: the store as readable JSON. parseStore reads it back.
export function backupText(store) {
    return JSON.stringify(store, null, 2);
}

// Keeps a copy of the data now stored, before something replaces it. Returns
// false only if a copy was needed and couldn't be written, so the caller can
// stop before losing anything. Nothing stored means nothing to keep.
export function keepCopyBeforeReplacing() {
    const raw = readRaw(STORE_KEY);
    if (raw === null) return true;
    return backUp(raw);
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
