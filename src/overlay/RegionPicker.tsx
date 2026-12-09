import { useEffect, useRef, useState } from "react";
import type { Rect, Target } from "../protocol";
import { hudRect } from "../recording-ui";
import type { Fps } from "./App";
import type { Bridge } from "./bridge";
import { Panel, Tool } from "./Panel";
import { FpsChoice } from "./Rail";

type Pick = { target: Target; rect: Rect };
type Gesture = { kind: "new" | "move" | string; x: number; y: number; box: Rect; moved: boolean };
const handles = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));
export function RegionPicker(props: { bridge: Bridge; page: string; fps: Fps; setFps: (fps: Fps) => void; onCancel: () => void; onRecord: (region: Rect | null) => void }) {
	const [box, setBox] = useState<Rect | null>(null);
	const [hover, setHover] = useState<Pick | null>(null);
	const [whole, setWhole] = useState(true);
	const gesture = useRef<Gesture | null>(null);
	const hoverId = useRef(0);
	const pending = useRef(false);
	const outline = useRef<HTMLDivElement>(null);
	const currentBox = useRef(box);
	if (!gesture.current) currentBox.current = box;
	const paint = (next: Rect) => {
		currentBox.current = next;
		const node = outline.current;
		if (!node) return;
		Object.assign(node.style, { left: `${next.x}px`, top: `${next.y}px`, width: `${next.width}px`, height: `${next.height}px` });
		const label = node.querySelector(".region-size");
		if (label) label.textContent = `${Math.round(next.width)} × ${Math.round(next.height)}`;
	};
	const resize = (rect: Rect, handle: string, dx: number, dy: number) => {
		let l = rect.x, t = rect.y, r = l + rect.width, b = t + rect.height;
		if (handle.includes("w")) l = clamp(l + dx, r - 16);
		if (handle.includes("e")) r = Math.max(l + 16, clamp(r + dx, innerWidth));
		if (handle.includes("n")) t = clamp(t + dy, b - 16);
		if (handle.includes("s")) b = Math.max(t + 16, clamp(b + dy, innerHeight));
		return { x: l, y: t, width: r - l, height: b - t };
	};
	useEffect(() => { void chrome.storage.local.get("regions").then(({ regions }) => {
		const saved = (regions as Record<string, Rect> | undefined)?.[props.page];
		if (saved && saved.width >= 16 && saved.height >= 16) setBox({ x: clamp(saved.x, innerWidth - 16), y: clamp(saved.y, innerHeight - 16), width: Math.min(saved.width, innerWidth - clamp(saved.x, innerWidth - 16)), height: Math.min(saved.height, innerHeight - clamp(saved.y, innerHeight - 16)) });
	}); }, [props.page]);
	const record = () => {
		if (!whole && (!box || box.width < 16 || box.height < 16)) return;
		if (box) void chrome.storage.local.get("regions").then(({ regions }) => chrome.storage.local.set({ regions: { ...(regions as Record<string, Rect> | undefined), [props.page]: box } }));
		props.onRecord(whole ? null : box);
	};
	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if ((event.target as Element).closest("input, textarea, button")) return;
			if (event.key === "Escape") props.onCancel();
			else if (event.key === "Enter") record();
			else if (event.key.toLowerCase() === "f") setWhole((v) => !v);
			else if (box && event.key.startsWith("Arrow")) {
				const n = event.shiftKey ? 10 : 1;
				setBox({ ...box, x: clamp(box.x + (event.key === "ArrowRight" ? n : event.key === "ArrowLeft" ? -n : 0), innerWidth - box.width), y: clamp(box.y + (event.key === "ArrowDown" ? n : event.key === "ArrowUp" ? -n : 0), innerHeight - box.height) });
			} else return;
			event.preventDefault(); event.stopPropagation();
		};
		addEventListener("keydown", key, true); return () => removeEventListener("keydown", key, true);
	});
	const snap = (n: number, edges: number[]) => edges.find((edge) => Math.abs(edge - n) < 6) ?? n;
	const big = whole || (box && box.width >= 16 && box.height >= 16);
	const noHud = !hudRect(whole ? null : box, { width: innerWidth, height: innerHeight });
	return <div className="picker" onWheel={(event) => { if (!(event.target as Element).closest(".panel")) { hoverId.current++; setHover(null); void props.bridge.ask({ type: "scrollBy", x: event.deltaX, y: event.deltaY }); } }}
		onPointerDown={(event) => {
			if ((event.target as Element).closest(".panel") || whole) return;
			const handle = (event.target as HTMLElement).dataset.handle;
			const move = (event.target as Element).closest(".picked");
			const initial = { x: event.clientX, y: event.clientY, width: 0, height: 0 };
			gesture.current = { kind: handle ?? (move ? "move" : "new"), x: event.clientX, y: event.clientY, box: currentBox.current ?? initial, moved: false };
			if (gesture.current.kind === "new") { currentBox.current = initial; setBox(initial); }
			event.currentTarget.setPointerCapture(event.pointerId);
		}}
		onPointerMove={(event) => {
			const g = gesture.current;
			if (!g) {
				if (pending.current || (event.target as Element).closest(".panel")) return;
				pending.current = true;
				const id = ++hoverId.current;
				void props.bridge.ask<Pick | null>({ type: "pick", x: event.clientX, y: event.clientY }).then((pick) => { if (id === hoverId.current) setHover(pick); }).catch(() => {}).finally(() => { pending.current = false; });
				return;
			}
			const dx = event.clientX - g.x, dy = event.clientY - g.y;
			if (Math.abs(dx) + Math.abs(dy) < 4 && !g.moved) return;
			g.moved = true;
			const r = hover?.rect;
			const xs = r ? [r.x, r.x + r.width] : [], ys = r ? [r.y, r.y + r.height] : [];
			if (g.kind === "new") {
				const x = clamp(snap(event.clientX, xs), innerWidth), y = clamp(snap(event.clientY, ys), innerHeight);
				paint({ x: Math.min(g.x, x), y: Math.min(g.y, y), width: Math.abs(g.x - x), height: Math.abs(g.y - y) });
			} else if (g.kind === "move") paint({ ...g.box, x: clamp(snap(g.box.x + dx, xs), innerWidth - g.box.width), y: clamp(snap(g.box.y + dy, ys), innerHeight - g.box.height) });
			else {
				const edgeX = g.box.x + (g.kind.includes("e") ? g.box.width : 0), edgeY = g.box.y + (g.kind.includes("s") ? g.box.height : 0);
				paint(resize(g.box, g.kind, snap(edgeX + dx, xs) - edgeX, snap(edgeY + dy, ys) - edgeY));
			}
		}}
		onPointerUp={(event) => {
			const g = gesture.current; gesture.current = null; hoverId.current++; setHover(null);
			if (g?.moved) setBox(currentBox.current);
			if (g && !g.moved && g.kind === "new") void props.bridge.ask<Pick | null>({ type: "pick", x: event.clientX, y: event.clientY }).then((pick) => setBox(pick?.rect ?? null));
			if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
		}}
		onPointerCancel={() => { gesture.current = null; setBox(currentBox.current); setHover(null); }}>
		{hover && !whole && !gesture.current && <div className="element-highlight" style={{ left: hover.rect.x, top: hover.rect.y, width: hover.rect.width, height: hover.rect.height }}><span>{hover.target.tag}</span></div>}
		{box && !whole && <div ref={outline} className="picked" style={{ left: box.x, top: box.y, width: box.width, height: box.height }} tabIndex={0} aria-label="Capture region. Arrow keys move, Shift moves ten pixels.">
			<span className="region-size">{Math.round(box.width)} × {Math.round(box.height)}</span>
			{handles.map((handle) => <button key={handle} type="button" className={`region-handle ${handle}`} data-handle={handle} aria-label={`Resize ${handle}`} onKeyDown={(event) => {
				const n = event.shiftKey ? 10 : 1;
				if (!event.key.startsWith("Arrow")) return;
				setBox(resize(box, handle, event.key === "ArrowRight" ? n : event.key === "ArrowLeft" ? -n : 0, event.key === "ArrowDown" ? n : event.key === "ArrowUp" ? -n : 0));
				event.preventDefault(); event.stopPropagation();
			}} />)}
		</div>}
		<Panel className="picker-panel" label="Capture tools" toolbar>
			<Tool icon="crop" label="Region" active={!whole} onClick={() => setWhole(false)} />
			<Tool icon="viewport" label="Whole viewport" shortcut="F" active={whole} onClick={() => setWhole(true)} />
			<FpsChoice fps={props.fps} setFps={props.setFps} />
			<Tool icon="close" label="Cancel" shortcut="Esc" onClick={props.onCancel} />
			<Tool icon="record" label="Record" shortcut="Enter" disabled={!big} onClick={record} />
		</Panel>
		<div className="picker-help">{noHud && big ? "Whole viewport · controls hidden · Alt+Shift+R stops · Alt+Shift+M marks" : !box ? "Click an element or drag a region" : "Drag to move · arrows to nudge · Enter to record"}</div>
	</div>;
}
