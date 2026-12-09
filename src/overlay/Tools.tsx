import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Tool, Toolbar } from "./Panel";
import { moveHint, useFloating } from "./floating";
import { Icon, type IconName } from "./icons";
import { shortcutAria, shortcutLabel, type SuperKey } from "../shortcuts";
const tools = [
	["selection", "select", "Select", "select"], ["freedraw", "pen", "Pen", "pen"], ["rectangle", "box", "Rectangle", "rectangle"],
	["ellipse", "ellipse", "Ellipse", "ellipse"], ["arrow", "arrow", "Arrow", "arrow"], ["text", "text", "Text", "text"], ["eraser", "eraser", "Erase", "eraser"],
] as const;

/** Inside Excalidraw's public Footer slot. Its real undo/redo buttons share this floating dock. */
export function Tools({ api, superKey, newLayer, interact, settings, record, annotate, layers, railOpen, collapse, exportPage }: { api: ExcalidrawImperativeAPI; superKey: SuperKey; newLayer: () => void; interact: () => void; settings: () => void; record: () => void; annotate: () => void; layers: () => void; railOpen: boolean; collapse: (rect: DOMRect) => void; exportPage: () => void }) {
	const [active, setActive] = useState<string>(() => api.getAppState().activeTool.type);
	const ref = useRef<HTMLDivElement>(null), dock = useRef<HTMLElement | null>(null);
	useLayoutEffect(() => { dock.current = ref.current?.closest<HTMLElement>(".layer-ui__wrapper__footer") ?? null; }, []);
	const { handle } = useFloating(dock, "dock", true);
	useEffect(() => api.onChange((_, state) => setActive(state.activeTool.type)), [api]);
	useEffect(() => {
		const buttons = dock.current?.querySelectorAll<HTMLButtonElement>(".undo-redo-buttons button");
		buttons?.forEach((button, index) => {
			const action = index === 0 ? "undo" : "redo";
			button.title = `${index === 0 ? "Undo" : "Redo"} (${shortcutLabel(superKey, action)})`;
			button.setAttribute("aria-keyshortcuts", shortcutAria(superKey, action));
		});
	}, [superKey]);
	return <div ref={ref} className="dock-content">
		<button type="button" className="panel-handle dock-grip" aria-label="Move annotation dock" title={moveHint} {...handle}><Icon name="grip" /></button>
		<Toolbar className="tools" aria-label="Annotation tools">
			{tools.map(([type, icon, label, action]) => <Tool key={type} icon={icon as IconName} label={label} shortcut={shortcutLabel(superKey, action)} aria-keyshortcuts={shortcutAria(superKey, action)} active={active === type} onClick={() => api.setActiveTool({ type })} />)}
			<span className="tool-divider" />
			<Tool icon="note" label="Annotate a component" shortcut={shortcutLabel(superKey, "annotate")} onClick={annotate} />
			<Tool icon="record" label="Record" shortcut={shortcutLabel(superKey, "record")} onClick={record} />
			<Tool icon="plus" label="New layer" shortcut={shortcutLabel(superKey, "newLayer")} onClick={newLayer} />
			<span className="tool-divider" />
			<Tool icon="hand" label="Interact with page. Use the same shortcut to return." shortcut={shortcutLabel(superKey, "interact")} onClick={interact} />
			<Tool icon="layers" label="Layers" shortcut={shortcutLabel(superKey, "layers")} active={railOpen} onClick={layers} />
			<Tool icon="download" label="Export page" shortcut={shortcutLabel(superKey, "export")} onClick={exportPage} />
			<Tool icon="keyboard" label="Keyboard settings" shortcut={shortcutLabel(superKey, "settings")} onClick={settings} />
			<Tool icon="collapse" label="Collapse all panels" shortcut={shortcutLabel(superKey, "collapse")} onClick={(event) => collapse(event.currentTarget.getBoundingClientRect())} />
		</Toolbar>
	</div>;
}

/** Add a drag handle without replacing, cloning or reparenting Excalidraw's style controls. */
export function StylePanelHandle() {
	const [element, setElement] = useState<HTMLElement | null>(null);
	const ref = useMemo(() => ({ current: element }), [element]);
	const { handle } = useFloating(ref, "styles", true);
	useEffect(() => {
		const scope = document.querySelector(".page-drawing"); if (!scope) return;
		const find = () => setElement(scope.querySelector<HTMLElement>(".App-menu__left"));
		const observer = new MutationObserver(find); observer.observe(scope, { childList: true, subtree: true }); find();
		return () => observer.disconnect();
	}, []);
	return element && createPortal(<button type="button" className="panel-handle style-grip" aria-label="Move style panel" title={moveHint} {...handle}><Icon name="grip" /></button>, element);
}
