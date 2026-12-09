import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { Rect, Target } from "../protocol";
import type { Bridge } from "./bridge";
import { Icon } from "./icons";
import { Tool } from "./Panel";

type Pick = { target: Target; rect: Rect };

/** Pick the real host component, not an element of the transparent overlay. */
export function AnnotationPicker({ bridge, onPick, onCancel }: { bridge: Bridge; onPick: (pick: Pick) => void; onCancel: () => void }) {
	const [hover, setHover] = useState<Pick | null>(null), [error, setError] = useState("");
	const latest = useRef<{ x: number; y: number } | null>(null), pending = useRef(false), clicking = useRef(false);
	const epoch = useRef(0), raf = useRef(0), alive = useRef(true);
	const schedule = () => { if (!raf.current && !pending.current) raf.current = requestAnimationFrame(() => void query()); };
	const query = async () => {
		raf.current = 0; const point = latest.current, id = epoch.current;
		if (!point || pending.current || !alive.current) return;
		pending.current = true;
		try {
			const pick = await bridge.ask<Pick | null>({ type: "pick", ...point });
			if (alive.current && epoch.current === id && latest.current === point) setHover(pick);
		} catch { if (alive.current) setHover(null); }
		finally { pending.current = false; if (alive.current && latest.current !== point) schedule(); }
	};
	useEffect(() => {
		alive.current = true;
		const off = bridge.on((event) => {
			if (event.type !== "scroll" && event.type !== "viewport") return;
			epoch.current++; setHover(null);
			if (latest.current) { latest.current = { ...latest.current }; schedule(); }
		});
		return () => { alive.current = false; epoch.current++; cancelAnimationFrame(raf.current); off(); };
	}, [bridge]);
	return <div className="annotation-picker" onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); onCancel(); } }} onPointerMove={(event) => {
		if ((event.target as Element).closest("button")) { latest.current = null; epoch.current++; setHover(null); return; }
		latest.current = { x: event.clientX, y: event.clientY }; schedule();
	}} onPointerLeave={() => { latest.current = null; epoch.current++; setHover(null); }} onWheel={(event) => {
		epoch.current++; setHover(null); void bridge.ask({ type: "scrollBy", x: event.deltaX, y: event.deltaY }).catch(() => {});
	}} onClick={async (event) => {
		if ((event.target as Element).closest("button") || clicking.current) return;
		clicking.current = true;
		try {
			const pick = await bridge.ask<Pick | null>({ type: "pick", x: event.clientX, y: event.clientY });
			if (alive.current && pick) onPick(pick);
		} catch (cause) { if (alive.current) setError((cause as Error).message); }
		finally { clicking.current = false; }
	}}>
		{hover && <div className="element-highlight" style={{ left: hover.rect.x, top: hover.rect.y, width: hover.rect.width, height: hover.rect.height }}><span>{hover.target.tag}</span></div>}
		<div className="annotation-help"><Icon name="note" /><span>Click a component to annotate</span><Tool icon="close" label="Cancel annotation" shortcut="Esc" onClick={onCancel} /></div>
		{error && <div className="toast" role="alert">{error}</div>}
	</div>;
}

/** A native top-layer popover anchored to the picked component's viewport rectangle. */
export function AnnotationEditor({ bridge, target, comment = "", scroll, onSave, onCancel }: { bridge: Bridge; target: Target; comment?: string; scroll: { x: number; y: number }; onSave: (comment: string) => Promise<void>; onCancel: () => void }) {
	const id = useId().replaceAll(":", ""), anchorName = `--annotation-${id}`;
	const anchor = useRef<HTMLDivElement>(null), highlight = useRef<HTMLDivElement>(null), form = useRef<HTMLFormElement>(null);
	const offset = useRef(scroll), saving = useRef(false);
	const [pending, setPending] = useState(false), [error, setError] = useState("");
	useLayoutEffect(() => {
		const node = form.current!, zone = anchor.current!;
		zone.style.setProperty("anchor-name", anchorName); node.style.setProperty("position-anchor", anchorName);
		const place = () => {
			const r = target.rect, x = r.x - offset.current.x, y = r.y - offset.current.y;
			Object.assign(highlight.current!.style, { left: `${x}px`, top: `${y}px`, width: `${r.width}px`, height: `${r.height}px` });
			const px = target.point ? target.point.x - offset.current.x : Math.max(8, Math.min(innerWidth - 8, x + r.width / 2));
			const py = target.point ? target.point.y - offset.current.y : Math.max(8, Math.min(innerHeight - 8, y + r.height / 2));
			Object.assign(zone.style, { left: `${px}px`, top: `${py}px`, width: "1px", height: "1px" });
			const width = node.offsetWidth || Math.min(320, innerWidth - 16), height = node.offsetHeight || 224;
			const right = px + 9, left = right + width <= innerWidth - 8 ? right : px - width - 8 >= 8 ? px - width - 8 : px + 8;
			const top = Math.max(8, Math.min(innerHeight - height - 8, py));
			node.style.setProperty("--editor-x", `${Math.max(8, Math.min(innerWidth - width - 8, left))}px`);
			node.style.setProperty("--editor-anchor-x", left < px ? "calc(anchor(left) - var(--editor-width) - 8px)" : "calc(anchor(right) + 8px)");
			node.style.setProperty("--editor-y", `${top}px`);
			node.style.setProperty("--editor-height", `${height}px`);
			node.style.transformOrigin = `${left < px ? "right" : "left"} ${top < py ? "bottom" : "top"}`;
		};
		node.showPopover(); place(); node.querySelector<HTMLTextAreaElement>("textarea")?.focus();
		const observer = new ResizeObserver(place); observer.observe(node);
		const off = bridge.on((event) => {
			if (event.type === "scroll") { offset.current = { x: event.x, y: event.y }; place(); }
			if (event.type === "viewport") place();
		});
		addEventListener("resize", place);
		return () => { observer.disconnect(); off(); removeEventListener("resize", place); node.hidePopover(); };
	}, [bridge, target, anchorName]);
	return <div className="annotation-stage" onWheel={(event) => {
		if (!(event.target as Element).closest(".annotation-editor")) void bridge.ask({ type: "scrollBy", x: event.deltaX, y: event.deltaY }).catch(() => {});
	}}>
		<div ref={highlight} className="element-highlight" aria-hidden="true" />
		<div ref={anchor} className="annotation-anchor" style={{ position: "absolute", pointerEvents: "none" }} aria-hidden="true" />
		<form ref={form} popover="manual" className="annotation-editor" aria-label="Component annotation" onSubmit={async (event) => {
			event.preventDefault(); if (saving.current) return;
			const text = String(new FormData(event.currentTarget).get("annotation") ?? "").trim(); if (!text) return;
			saving.current = true; setPending(true); setError("");
			try { await onSave(text); }
			catch (cause) { saving.current = false; setPending(false); setError(`Could not save: ${(cause as Error).message}`); }
		}} onKeyDown={(event) => {
			event.stopPropagation();
			if (event.nativeEvent.isComposing) return;
			if (event.key === "Escape" && !saving.current) { event.preventDefault(); onCancel(); }
			if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); form.current?.requestSubmit(); }
		}}>
			<header><Icon name="note" /><span>Annotation</span><span className="spacer" /><Tool icon="close" label="Cancel annotation" disabled={pending} onClick={onCancel} /></header>
			<code className="target" title={target.selector}>{target.selector}</code>
			<label className="field"><span className="sr-only">What should change?</span><textarea name="annotation" required rows={4} defaultValue={comment} placeholder="What should change?" disabled={pending} /></label>
			<footer><span className="muted">Ctrl / ⌘ + Enter to save</span><span className="spacer" /><button type="submit" className="button primary" disabled={pending}><Icon name="check" />{pending ? "Saving…" : "Save"}</button></footer>
			{error && <div role="alert">{error}</div>}
		</form>
	</div>;
}
