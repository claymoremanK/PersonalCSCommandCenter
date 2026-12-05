// Tests for Phase 6: saving an edit form must not undo changes made elsewhere
// (for example, in another tab) while the form was open.

import test from "node:test";
import assert from "node:assert/strict";
import { mergeFormEdits } from "../js/model.js";

// What the form held when it opened.
const opened = { name: "Learn SQL", description: "", status: "Planning", targetDate: "" };

test("mergeFormEdits keeps only the fields the user changed", () => {
    const form = { ...opened, name: "Learn SQL well" };
    const current = { ...opened, description: "written in tab 2" };

    assert.deepEqual(mergeFormEdits(opened, form, current), {
        changes: { name: "Learn SQL well" },
        conflicts: [],
    });
});

test("mergeFormEdits reports a field that both sides changed differently", () => {
    const form = { ...opened, description: "mine" };
    const current = { ...opened, description: "theirs" };

    assert.deepEqual(mergeFormEdits(opened, form, current).conflicts, ["description"]);
});

test("mergeFormEdits sees no conflict when both sides made the same change", () => {
    const form = { ...opened, status: "Completed" };
    const current = { ...opened, status: "Completed" };

    assert.deepEqual(mergeFormEdits(opened, form, current).conflicts, []);
});

test("mergeFormEdits returns no changes for an untouched form", () => {
    const current = { ...opened, name: "Renamed elsewhere" };

    assert.deepEqual(mergeFormEdits(opened, { ...opened }, current), { changes: {}, conflicts: [] });
});
