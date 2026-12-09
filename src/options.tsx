import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { DEFAULT_SUPER, isMac, shortcutDefinitions, shortcutLabel, superLabel, validSuperKey, watchSuperKey } from "./shortcuts";
import { Icon } from "./overlay/icons";
import "./overlay/style.css";
import "./options.css";

const globalNames: Record<string, string> = { _execute_action: "Toggle overlay / stop recording", record: "Recording setup / stop", marker: "Mark recording moment", interact: "Page interaction / return to drawing" };
function Options() {
	const [key, setKey] = useState(DEFAULT_SUPER);
	const [loaded, setLoaded] = useState(false);
	const [saving, setSaving] = useState(false);
	const [status, setStatus] = useState("");
	const [error, setError] = useState("");
	const [commands, setCommands] = useState<chrome.commands.Command[]>([]);
	const mac = isMac();
	useEffect(() => watchSuperKey((value) => { setKey(value); setLoaded(true); }), []);
	useEffect(() => {
		const refresh = async () => {
			try { setCommands(await chrome.commands.getAll()); }
			catch (cause) { setError(`Could not read browser shortcuts: ${(cause as Error).message}`); }
		};
		void refresh(); addEventListener("focus", refresh);
		return () => removeEventListener("focus", refresh);
	}, []);
	const save = async (event: React.FormEvent) => {
		event.preventDefault(); if (saving) return;
		setError(""); setStatus("");
		if (!validSuperKey(key)) { setError("Choose at least two modifier keys."); return; }
		setSaving(true);
		try { await chrome.storage.local.set({ superKey: key }); setStatus("Superkey saved. Open overlays use it immediately."); }
		catch (cause) { setError(`Could not save: ${(cause as Error).message}`); }
		finally { setSaving(false); }
	};
	return <main className="keyboard-settings">
		<header><span className="muted">overlaY</span><h1>Keyboard settings</h1></header>
		<form onSubmit={save}>
			<fieldset disabled={!loaded || saving} aria-describedby="super-help">
				<legend>Superkey</legend>
				<p id="super-help" className="muted">Hold these modifiers, then press an action key. Choose at least two. {mac ? "Option + Shift" : "Alt + Shift"} is the default.</p>
				<div className="modifier-keys">{([
					["alt", mac ? "Option ⌥" : "Alt"], ["shift", mac ? "Shift ⇧" : "Shift"],
					["ctrl", mac ? "Control ⌃" : "Control"], ["meta", mac ? "Command ⌘" : "Meta"],
				] as const).map(([name, label]) => <label key={name} htmlFor={`modifier-${name}`}><input id={`modifier-${name}`} type="checkbox" checked={key[name]} onChange={(event) => { setKey({ ...key, [name]: event.target.checked }); setStatus(""); setError(""); }} />{label}</label>)}</div>
			</fieldset>
			<p className="muted">Reserved browser and system shortcuts take priority. Avoid combinations already used by your browser.</p>
			<div className="settings-actions"><button className="button primary" type="submit" disabled={!loaded || saving}>{saving ? "Saving…" : "Save superkey"}</button><button className="button quiet" type="button" disabled={!loaded || saving} onClick={() => { setKey(DEFAULT_SUPER); setStatus(""); setError(""); }}>Use default</button><kbd className="super-preview" aria-label="Selected superkey">{superLabel(key) || "No modifiers"}</kbd></div>
			<div role="status">{status}</div>{error && <p role="alert">{error}</p>}
		</form>
		<section aria-labelledby="local-title"><h2 id="local-title">Drawing workflow</h2>
			<p className="muted">New pages start with Layer 1 and the pen selected. Draw, annotate or record, then create the next layer. New layers keep your chosen tool.</p>
			<dl className="shortcut-list">{shortcutDefinitions.map(([action, , label]) => <div key={action}><dt>{label}</dt><dd><kbd>{shortcutLabel(key, action)}</kbd></dd></div>)}</dl>
			<p className="muted">Drawing shortcuts also work with dock buttons focused. Text inputs keep normal editing. Review keeps Space, arrows, N and I/O. Holding Space no longer releases the canvas.</p>
		</section>
		<section aria-labelledby="browser-title"><h2 id="browser-title">Browser shortcuts</h2>
			<p className="muted">These work with the overlay hidden or while using the page. Chromium controls these bindings separately. If you change the superkey above, update them here to match.</p>
			<dl className="shortcut-list">{commands.filter((command) => command.name && globalNames[command.name]).map((command) => <div key={command.name}><dt>{globalNames[command.name!]}</dt><dd><kbd>{command.shortcut || "Not assigned"}</kbd></dd></div>)}</dl>
			<button className="button" type="button" onClick={async () => { try { await chrome.tabs.create({ url: "chrome://extensions/shortcuts" }); } catch (cause) { setError(`Could not open browser shortcuts: ${(cause as Error).message}`); } }}><Icon name="keyboard" />Open browser shortcut editor</button>
			<p className="muted">Toggle defaults to {mac ? "⌥⇧X" : "Alt+Shift+X"}, leaving A for Arrow. A real toolbar click or browser shortcut grants tab-capture access.</p>
		</section>
	</main>;
}
createRoot(document.getElementById("root")!).render(<Options />);
