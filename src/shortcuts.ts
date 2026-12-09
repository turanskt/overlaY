// Shared by the host bridge, overlay and browser options page. Codes keep Option-modified letters usable on Mac.
export type SuperKey = { alt: boolean; ctrl: boolean; meta: boolean; shift: boolean };
export const DEFAULT_SUPER: SuperKey = { alt: true, ctrl: false, meta: false, shift: true };
export const shortcutDefinitions = [
	["pen", "KeyP", "Pen"], ["select", "KeyV", "Select"], ["rectangle", "KeyB", "Rectangle"],
	["ellipse", "KeyO", "Ellipse"], ["arrow", "KeyA", "Arrow"], ["text", "KeyT", "Text"], ["eraser", "KeyE", "Erase"],
	["annotate", "KeyC", "Annotate component"], ["record", "KeyR", "Record / stop"], ["marker", "KeyM", "Mark moment"],
	["newLayer", "KeyN", "New layer"], ["interact", "KeyI", "Page interaction / return to drawing"],
	["layers", "KeyL", "Show / hide layers"], ["collapse", "KeyH", "Collapse / expand panels"],
	["export", "KeyD", "Export page"], ["settings", "KeyK", "Keyboard settings"],
	["undo", "KeyZ", "Undo"], ["redo", "KeyY", "Redo"],
] as const;
export type ShortcutAction = typeof shortcutDefinitions[number][0];
export function validSuperKey(value: unknown): value is SuperKey {
	if (!value || typeof value !== "object") return false;
	const key = value as SuperKey;
	return [key.alt, key.ctrl, key.meta, key.shift].every((one) => typeof one === "boolean") &&
		[key.alt, key.ctrl, key.meta, key.shift].filter(Boolean).length >= 2;
}
export function superKeyOf(value: unknown): SuperKey { return validSuperKey(value) ? value : DEFAULT_SUPER; }
export function shortcutFor(event: Pick<KeyboardEvent, "code" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "isComposing">, key: SuperKey): ShortcutAction | undefined {
	if (event.isComposing || event.altKey !== key.alt || event.ctrlKey !== key.ctrl || event.metaKey !== key.meta || event.shiftKey !== key.shift) return;
	return shortcutDefinitions.find((one) => one[1] === event.code)?.[0];
}
export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export function superLabel(key: SuperKey, mac = isMac()): string {
	return [key.ctrl && (mac ? "⌃" : "Ctrl"), key.alt && (mac ? "⌥" : "Alt"), key.shift && (mac ? "⇧" : "Shift"), key.meta && (mac ? "⌘" : "Meta")].filter(Boolean).join(mac ? "" : "+");
}
export function shortcutLabel(key: SuperKey, action: ShortcutAction, mac = isMac()): string {
	return superLabel(key, mac) + (mac ? "" : "+") + shortcutDefinitions.find((one) => one[0] === action)![1].slice(3);
}
export function shortcutAria(key: SuperKey, action: ShortcutAction): string {
	return [key.ctrl && "Control", key.alt && "Alt", key.shift && "Shift", key.meta && "Meta", shortcutDefinitions.find((one) => one[0] === action)![1].slice(3)].filter(Boolean).join("+");
}
export function watchSuperKey(update: (key: SuperKey) => void): () => void {
	let changed = false, disposed = false;
	const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
		if (area === "local" && changes.superKey) { changed = true; update(superKeyOf(changes.superKey.newValue)); }
	};
	chrome.storage.onChanged.addListener(listener);
	void (async () => {
		try { const { superKey } = await chrome.storage.local.get("superKey"); if (!disposed && !changed) update(superKeyOf(superKey)); }
		catch (error) { console.warn("Could not load overlaY keyboard settings", error); }
	})();
	return () => { disposed = true; chrome.storage.onChanged.removeListener(listener); };
}
