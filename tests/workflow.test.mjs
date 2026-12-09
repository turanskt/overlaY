import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

// Exercise production helpers in memory. No page/recording fixtures are written to the user database.
async function moduleAt(entry) {
	const result = await build({ entryPoints: [entry], bundle: true, write: false, format: "esm", platform: "node" });
	return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
}
const { newLayer, readyPage, renumberLayers, emptyLayer } = await moduleAt("src/layers.ts");
const { DEFAULT_SUPER, shortcutDefinitions, shortcutFor, shortcutLabel, superKeyOf, validSuperKey } = await moduleAt("src/shortcuts.ts");
const addFour = () => { let layers = []; for (let i = 0; i < 4; i++) layers = [newLayer(layers), ...layers]; return layers; };

test("an empty page immediately has one active visible Layer 1", () => {
	const ready = readyPage({ layers: [], updated: 0 });
	assert.equal(ready.layers.length, 1); assert.equal(ready.layers[0].name, "Layer 1");
	assert.equal(ready.active, ready.layers[0].id); assert.equal(ready.layers[0].hidden, false);
	assert.ok(emptyLayer(ready.layers[0]));
});
test("deleting Layer 1 of four renumbers the three survivors without changing their identities", () => {
	const before = addFour(), removed = before.find((one) => one.name === "Layer 1");
	const remaining = before.filter((one) => one.id !== removed.id), after = renumberLayers(remaining);
	assert.deepEqual(after.map((one) => one.name), ["Layer 3", "Layer 2", "Layer 1"]);
	assert.deepEqual(after.map((one) => one.id), remaining.map((one) => one.id));
	assert.deepEqual(after.map((one) => one.elements), remaining.map((one) => one.elements));
});
test("explicitly renamed names are untouched, including names that look automatic", () => {
	const layers = addFour();
	const renamed = { ...layers[1], name: "Layer 4", autoName: false };
	const remaining = [layers[0], renamed, layers[2]];
	const after = renumberLayers(remaining);
	assert.equal(after[1].name, renamed.name); assert.equal(after[1].autoName, false);
	assert.deepEqual(after.filter((one) => one.autoName).map((one) => one.name), ["Layer 2", "Layer 1"]);
});
test("automatic numbering follows creation order, not drag order", () => {
	const before = addFour(), ordered = [before[2], before[0], before[3], before[1]];
	assert.deepEqual(renumberLayers(ordered).map((one) => one.name), ordered.map((one) => one.name));
});
test("deleting the last layer yields a fresh active Layer 1", () => {
	const before = readyPage({ layers: [], updated: 0 });
	const after = readyPage({ ...before, layers: [] });
	assert.equal(after.layers.length, 1); assert.equal(after.layers[0].name, "Layer 1");
	assert.notEqual(after.active, before.active);
});
test("restoring a removed layer restores automatic numbering", () => {
	const before = addFour(), removed = before.at(-1);
	const after = renumberLayers(before.slice(0, -1));
	assert.deepEqual(renumberLayers([...after, removed]).map((one) => one.name), before.map((one) => one.name));
});
test("each local shortcut has a distinct action code and the shared superkey", () => {
	assert.equal(new Set(shortcutDefinitions.map((one) => one[1])).size, shortcutDefinitions.length);
	for (const [action, code] of shortcutDefinitions) {
		const event = { code, altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, isComposing: false };
		assert.equal(shortcutFor(event, DEFAULT_SUPER), action);
		assert.equal(shortcutFor({ ...event, altKey: false }, DEFAULT_SUPER), undefined);
		assert.equal(shortcutFor({ ...event, ctrlKey: true }, DEFAULT_SUPER), undefined);
		assert.equal(shortcutFor({ ...event, isComposing: true }, DEFAULT_SUPER), undefined);
	}
});
test("Mac Option chords use physical codes rather than modified character values", () => {
	assert.equal(shortcutFor({ code: "KeyP", key: "∏", altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, isComposing: false }, DEFAULT_SUPER), "pen");
	assert.equal(shortcutLabel(DEFAULT_SUPER, "pen", true), "⌥⇧P");
	assert.equal(shortcutLabel(DEFAULT_SUPER, "rectangle", true), "⌥⇧B");
	assert.equal(shortcutLabel(DEFAULT_SUPER, "record", false), "Alt+Shift+R");
});
test("saved combinations are validated and custom combinations match exactly", () => {
	const key = { alt: true, ctrl: true, meta: false, shift: false };
	assert.ok(validSuperKey(key)); assert.equal(superKeyOf(key), key);
	assert.equal(superKeyOf({ alt: true }), DEFAULT_SUPER);
	assert.equal(shortcutFor({ code: "KeyN", altKey: true, ctrlKey: true, shiftKey: false, metaKey: false, isComposing: false }, key), "newLayer");
});
