// In-place review. The canvas and playhead run on the display clock, not React's render clock.
import { CaptureUpdateAction, Excalidraw } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI, NormalizedZoomValue } from "@excalidraw/excalidraw/types";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion as m, useReducedMotion } from "motion/react";
import type { Layer, Note, RecordingMeta } from "../db";
import { type El, uid } from "./App";
import { clock, FrameReader } from "./frames";
import { Icon } from "./icons";
import { Tool, Toolbar, timing } from "./Panel";

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));
export function Player({ layer, meta, onNotes, onTrim, onClose }: { layer: Layer; meta: RecordingMeta; onNotes: (notes: Note[]) => void; onTrim: (trim: [number, number] | undefined) => void; onClose: () => Promise<void> }) {
	const reduced = useReducedMotion();
	const last = meta.frames - 1;
	const trim = layer.trim ?? [0, last];
	const [index, setIndex] = useState(trim[0]);
	const indexRef = useRef(index); indexRef.current = index;
	const [playing, setPlaying] = useState(false);
	const [closing, setClosing] = useState(false);
	const closingRef = useRef(false);
	const playingRef = useRef(playing); playingRef.current = playing;
	const [scrubbing, setScrubbing] = useState(false);
	const [readyIndex, setReadyIndex] = useState(-1);
	const [speed, setSpeed] = useState(1);
	const [zoom, setZoom] = useState(1);
	const [selected, setSelected] = useState<string | null>(null);
	const [spanFrom, setSpanFrom] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [thumbnails, setThumbnails] = useState<string[]>([]);
	const [size, setSize] = useState({ width: innerWidth, height: innerHeight });
	const canvas = useRef<HTMLCanvasElement>(null);
	const track = useRef<HTMLDivElement>(null);
	const playhead = useRef<HTMLDivElement>(null);
	const time = useRef<HTMLSpanElement>(null);
	const reader = useRef<FrameReader | null>(null);
	const request = useRef(0);
	const busy = useRef(false);
	const desired = useRef(index);
	const shown = useRef(-1);
	const gesture = useRef<{ kind: "seek" | "span" | "in" | "out"; from: number } | null>(null);
	const spanPreview = useRef<HTMLSpanElement>(null);
	const trimDraft = useRef<[number, number]>([...trim]);
	const notes = layer.notes;
	const at = (n: number) => n / meta.fps;
	const frameOf = (s: number) => clamp(Math.round(s * meta.fps), 0, last);
	const position = (n: number) => `${n / Math.max(1, last) * 100}%`;
	const note = notes.find((one) => one.id === selected && one.end === undefined && frameOf(one.at) === index) ?? notes.find((one) => one.end === undefined && frameOf(one.at) === index);
	const focused = notes.find((one) => one.id === selected);
	const motion = meta.motion;
	const epochFrame = (epoch: number) => frameOf((epoch - meta.startedAt) / 1000);
	const animations = useMemo(() => (motion?.animations ?? []).map((one) => {
		const from = clamp(Math.round((one.start - meta.startedAt) * meta.fps / 1000), 0, last);
		const duration = one.duration * (one.iterations || 1);
		const end = one.end ?? (one.start + (Number.isFinite(duration) ? duration : meta.frames * 1000 / meta.fps));
		return { ...one, from, to: clamp(Math.round((end - meta.startedAt) * meta.fps / 1000), from, last) };
	}), [motion, meta, last]);
	const boundaries = animations.flatMap((one) => [one.from, one.to]);
	const snap = (n: number) => boundaries.find((edge) => Math.abs(edge - n) <= Math.max(1, Math.round(meta.fps / 10))) ?? n;
	const sourceRect = meta.crop ?? { x: 0, y: 0, width: meta.viewport.width, height: meta.viewport.height };
	const sx = size.width / meta.viewport.width, sy = size.height / meta.viewport.height;
	const scale = Math.min(sourceRect.width * sx / meta.width, sourceRect.height * sy / meta.height);

	const paint = useCallback((n: number) => {
		if (playhead.current && track.current) playhead.current.style.transform = `translateX(${n / Math.max(1, meta.frames - 1) * track.current.clientWidth}px)`;
		if (time.current) time.current.textContent = `${clock(n / meta.fps)} · ${n + 1}/${meta.frames}`;
	}, [meta]);
	// Coalesce fast scrubs. At most one read is in flight and its result cannot paint over a newer seek.
	const show = useCallback((n: number) => {
		desired.current = n; paint(n);
		if (shown.current === n) { if (!playingRef.current && !gesture.current) setReadyIndex(n); return; }
		if (busy.current || !reader.current) return;
		busy.current = true;
		const generation = request.current, currentReader = reader.current;
		void (async () => {
			try {
				while (generation === request.current) {
					const wanted = desired.current;
					const frame = await currentReader.get(wanted);
					try { if (generation === request.current && wanted === desired.current) { canvas.current?.getContext("2d")?.drawImage(frame, 0, 0); shown.current = wanted; if (!playingRef.current && !gesture.current) setReadyIndex(wanted); } }
					finally { frame.close(); }
					if (wanted === desired.current) break;
				}
			} catch (failure) { if (generation === request.current) setError((failure as Error).message); }
			finally { busy.current = false; }
		})();
	}, [paint]);
	useEffect(() => {
		reader.current = new FrameReader(meta); shown.current = -1;
		show(indexRef.current);
		return () => { request.current++; reader.current?.close(); reader.current = null; };
	}, [meta, show]);
	useEffect(() => { if (!playing) show(index); }, [index, playing, show]);
	useLayoutEffect(() => { paint(indexRef.current); }, [zoom, size, paint]);
	useEffect(() => {
		const resize = () => setSize({ width: innerWidth, height: innerHeight });
		addEventListener("resize", resize); return () => removeEventListener("resize", resize);
	}, []);
	useEffect(() => {
		if (!playing) return;
		const from = indexRef.current >= trim[1] ? trim[0] : clamp(indexRef.current, trim[0], trim[1]);
		const started = performance.now();
		let id = 0, lastUpdate = 0;
		const tick = (now: number) => {
			const n = Math.min(trim[1], from + Math.floor((now - started) * meta.fps * speed / 1000));
			indexRef.current = n; show(n);
			if (now - lastUpdate > 100 || n === trim[1]) { lastUpdate = now; setIndex(n); }
			if (n >= trim[1]) { setPlaying(false); return; }
			id = requestAnimationFrame(tick);
		};
		id = requestAnimationFrame(tick); return () => cancelAnimationFrame(id);
	}, [playing, speed, meta, trim[0], trim[1], show]);
	// The filmstrip contains real recorded pictures, with a separate bounded reader.
	useEffect(() => {
		let disposed = false;
		const urls: string[] = [], thumbnailsReader = new FrameReader(meta);
		void (async () => {
			try {
				for (let n = 0; n < 8 && !disposed; n++) {
					const frame = await thumbnailsReader.get(Math.round(last * n / 7));
					try {
						const c = new OffscreenCanvas(160, Math.max(1, Math.round(160 * meta.height / meta.width)));
						c.getContext("2d")!.drawImage(frame, 0, 0, c.width, c.height);
						const url = URL.createObjectURL(await c.convertToBlob({ type: "image/jpeg", quality: .65 }));
						urls.push(url); if (!disposed) setThumbnails([...urls]);
					} finally { frame.close(); }
				}
			} catch {} finally { thumbnailsReader.close(); if (disposed) urls.forEach(URL.revokeObjectURL); }
		})();
		return () => { disposed = true; thumbnailsReader.close(); urls.forEach(URL.revokeObjectURL); };
	}, [meta, last]);
	const seek = (n: number) => { setPlaying(false); const value = clamp(n, 0, last); indexRef.current = value; setIndex(value); show(value); };
	const addNote = () => {
		setPlaying(false);
		const existing = notes.find((one) => one.end === undefined && frameOf(one.at) === indexRef.current);
		if (existing) { setSelected(existing.id); return; }
		const fresh: Note = { id: uid(), at: at(indexRef.current), comment: "", elements: [] };
		onNotes([...notes, fresh].sort((a, b) => a.at - b.at)); setSelected(fresh.id);
	};
	const addSpan = (from: number, to: number, target?: string) => {
		const [start, end] = from <= to ? [from, to] : [to, from];
		const fresh: Note = { id: uid(), at: at(start), end: at(end), comment: "", elements: [], ...(target && { target }) };
		onNotes([...notes, fresh].sort((a, b) => a.at - b.at)); setSelected(fresh.id); setSpanFrom(null); seek(start);
	};
	const change = (id: string, value: Partial<Note>) => onNotes(notes.map((one) => one.id === id ? { ...one, ...value } : one));
	const finish = async () => {
		if (closingRef.current) return;
		closingRef.current = true; setClosing(true); setPlaying(false);
		try { await onClose(); }
		catch (cause) { closingRef.current = false; setClosing(false); setError(`Could not save edits: ${(cause as Error).message}`); }
	};
	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if (closingRef.current) return;
			if ((event.target as Element).closest("input, textarea, button, [contenteditable=true]")) return;
			const n = indexRef.current, step = event.shiftKey ? meta.fps : 1;
			if (event.code === "Space") setPlaying((v) => !v);
			else if (event.key === "ArrowLeft") seek(n - step);
			else if (event.key === "ArrowRight") seek(n + step);
			else if (event.key === "Home") seek(trim[0]);
			else if (event.key === "End") seek(trim[1]);
			else if (event.key.toLowerCase() === "n") addNote();
			else if (event.key.toLowerCase() === "i") { setPlaying(false); setSpanFrom(snap(n)); }
			else if (event.key.toLowerCase() === "o" && spanFrom !== null) addSpan(spanFrom, snap(n));
			else if (event.key.toLowerCase() === "j") { setPlaying(false); seek(n - meta.fps); }
			else if (event.key.toLowerCase() === "k") setPlaying(false);
			else if (event.key.toLowerCase() === "l") setPlaying(true);
			else if (event.key === "Escape") { if (spanFrom !== null) setSpanFrom(null); else void finish(); }
			else return;
			event.preventDefault(); event.stopPropagation();
		};
		addEventListener("keydown", key, true); return () => removeEventListener("keydown", key, true);
	});
	const pointerFrame = (event: React.PointerEvent) => { const r = track.current!.getBoundingClientRect(); return clamp(Math.round((event.clientX - r.left) / r.width * last), 0, last); };
	const repeats = useMemo(() => {
		const result: [number, number][] = [];
		const step = Math.max(1, Math.ceil(meta.frames / 1600));
		for (let n = 0; n < meta.frames; n += step) if (!meta.fresh[n]) {
			const start = n; while (n + step < meta.frames && !meta.fresh[n + step]) n += step;
			result.push([start, Math.min(last, n + step)]);
		}
		return result;
	}, [meta, last]);
	return <section className="review" aria-label={`Review ${layer.name}`}>
		<div className="review-frame" style={{ left: sourceRect.x * sx, top: sourceRect.y * sy, width: meta.width * scale, height: meta.height * scale }}>
			<canvas ref={canvas} width={meta.width} height={meta.height} style={{ width: "100%", height: "100%" }} aria-label="Recorded frame" />
			{!playing && !scrubbing && !closing && readyIndex === index && <FrameDrawing note={note} frameIndex={index} scale={scale} onChange={(elements) => {
				if (note) change(note.id, { elements });
				else if (elements.length) { const fresh: Note = { id: uid(), at: at(index), comment: "", elements }; onNotes([...notes, fresh].sort((a, b) => a.at - b.at)); setSelected(fresh.id); }
			}} />}
		</div>
		<m.div className="timeline-dock" inert={closing || undefined} initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduced ? 0 : 8, transition: { duration: reduced ? 0 : timing.close } }} transition={{ duration: reduced ? 0 : timing.open, ease: timing.ease }}>
			<Toolbar className="transport" aria-label="Playback tools">
				<Tool icon="left" label="Previous frame" shortcut="←" onClick={() => seek(indexRef.current - 1)} />
				<Tool icon={playing ? "pause" : "play"} label={playing ? "Pause" : "Play"} shortcut="Space" onClick={() => setPlaying(!playing)} />
				<Tool icon="right" label="Next frame" shortcut="→" onClick={() => seek(indexRef.current + 1)} />
				<span className="time" ref={time}>{clock(at(index))} · {index + 1}/{meta.frames}</span>
				<div className="segmented" role="group" aria-label="Playback speed">{[.25, .5, 1].map((value) => <button key={value} type="button" className={speed === value ? "on" : ""} aria-pressed={speed === value} onClick={() => setSpeed(value)}>{value}×</button>)}</div>
				<Tool icon="note" label="Add frame note" shortcut="N" onClick={addNote} />
				<Tool icon="span" label={spanFrom === null ? "Set span start" : "Set span end"} shortcut="I / O" active={spanFrom !== null} onClick={() => spanFrom === null ? setSpanFrom(snap(indexRef.current)) : addSpan(spanFrom, snap(indexRef.current))} />
				<Tool icon="crop" label="Reset trim" onClick={() => onTrim(undefined)} disabled={!layer.trim} />
				<label className="zoom"><Icon name="inspect" /><input type="range" min={1} max={8} step={.5} value={zoom} aria-label="Timeline zoom" onChange={(event) => setZoom(Number(event.currentTarget.value))} /></label>
				<span className="spacer" /><span className="dock-name" title={layer.name}>{layer.name}</span><span className="muted">{meta.fps} fps</span><button type="button" className="button primary" title="Save edits locally and return to drawing (Esc)" disabled={closing} onClick={() => void finish()}><Icon name="check" />{closing ? "Saving…" : "Done"}</button>
			</Toolbar>
			<div className="timeline-body">
				<div className="lane-labels" aria-hidden="true"><span /><Icon name="film" /><Icon name="eye" /><Icon name="record" /><Icon name="span" /><Icon name="select" /><Icon name="note" /></div>
				<div className="timeline-scroll">
					<div className="timeline-track" ref={track} style={{ width: `${zoom * 100}%` }} onPointerDown={(event) => {
						if ((event.target as Element).closest(".animation-bar, .note-bar")) return;
						const from = pointerFrame(event);
						const handle = (event.target as HTMLElement).dataset.trim;
						const kind = handle === "in" || handle === "out" ? handle : (event.target as Element).closest(".notes-lane") ? "span" : "seek";
						gesture.current = { kind, from }; trimDraft.current = [...trim]; event.currentTarget.setPointerCapture(event.pointerId); setPlaying(false);
						if (kind === "seek") { setScrubbing(true); seek(from); }
						if (kind === "span" && spanPreview.current) { spanPreview.current.hidden = false; spanPreview.current.style.left = position(from); spanPreview.current.style.width = "0%"; }
					}} onPointerMove={(event) => {
						const g = gesture.current; if (!g) return; const n = pointerFrame(event);
						if (g.kind === "seek") { indexRef.current = n; show(n); }
						else if (g.kind === "span" && spanPreview.current) { const to = snap(n); spanPreview.current.style.left = position(Math.min(g.from, to)); spanPreview.current.style.width = position(Math.abs(to - g.from)); }
						else if (g.kind === "in" || g.kind === "out") {
							trimDraft.current = g.kind === "in" ? [Math.min(n, trim[1]), trim[1]] : [trim[0], Math.max(n, trim[0])];
							for (const edge of ["in", "out"] as const) { const handle = track.current?.querySelector<HTMLElement>(`[data-trim="${edge}"]`); if (handle) handle.style.left = position(trimDraft.current[edge === "in" ? 0 : 1]); }
							const start = track.current?.querySelector<HTMLElement>(".trim-mask.start"), end = track.current?.querySelector<HTMLElement>(".trim-mask.end");
							if (start) start.style.width = position(trimDraft.current[0]); if (end) end.style.left = position(trimDraft.current[1]);
						}
					}} onPointerUp={(event) => {
						const g = gesture.current; gesture.current = null; setScrubbing(false); if (spanPreview.current) spanPreview.current.hidden = spanFrom === null;
						if (g?.kind === "seek") seek(pointerFrame(event));
						else if (g?.kind === "in" || g?.kind === "out") onTrim(trimDraft.current);
						else if (g?.kind === "span") { const to = snap(pointerFrame(event)); if (Math.abs(to - g.from) > 1) addSpan(snap(g.from), to); else { seek(to); addNote(); } }
						if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
					}} onPointerCancel={() => { const g = gesture.current; gesture.current = null; setScrubbing(false); if (g?.kind === "in" || g?.kind === "out") onTrim(trimDraft.current); if (spanPreview.current) spanPreview.current.hidden = true; seek(indexRef.current); }}> 
						<div className="ruler">{Array.from({ length: 11 }, (_, n) => <span key={n} style={{ left: `${n * 10}%` }}>{clock(at(Math.round(last * n / 10)))}</span>)}</div>
						<div className="filmstrip">{thumbnails.map((url, n) => <img key={url} src={url} alt="" style={{ left: `${n * 100 / 8}%`, width: "12.5%" }} />)}</div>
						<div className="lane fresh-lane" aria-label="Repeated recorded pictures">{repeats.map(([from, to]) => <span key={from} className="repeat-bar" title={`Repeated pictures: frames ${from + 1}–${to + 1}`} style={{ left: position(from), width: position(to - from) }} />)}</div>
						<div className="lane late-lane" aria-label="Late page frames">{motion?.late.map((late) => <span key={late.at} className="late-tick" title={`Page frame gap ${late.gap} ms at ${clock((late.at - meta.startedAt) / 1000)}`} style={{ left: position(epochFrame(late.at)) }} />)}</div>
						<div className="lane animation-lane" aria-label="Animations">{animations.map((one) => <button key={`${one.start}-${one.target}-${one.name}`} type="button" className="animation-bar" style={{ left: position(one.from), width: position(Math.max(1, one.to - one.from)) }} title={`${one.target} · ${Object.keys(one.properties).join(", ")} · ${one.duration} ms · ${one.easing}`} onClick={() => addSpan(one.from, one.to, one.target)}>{one.name || Object.keys(one.properties).join(", ") || one.kind}</button>)}</div>
						<div className="lane input-lane" aria-label="Page inputs">{motion?.inputs.filter((one) => one.kind !== "move").map((one, n) => <span key={n} className="input-tick" style={{ left: position(epochFrame(one.at)) }} title={`${one.kind} ${one.key ?? one.target ?? ""}`} />)}</div>
						<div className="lane notes-lane" aria-label="Notes. Drag to create a span.">
							{notes.map((one) => <button type="button" key={one.id} className={`note-bar${selected === one.id ? " selected" : ""}`} style={{ left: position(frameOf(one.at)), width: one.end === undefined ? 8 : position(Math.max(1, frameOf(one.end) - frameOf(one.at))) }} title={one.comment || (one.end === undefined ? "Frame note" : "Span note")} onClick={() => { setSelected(one.id); seek(frameOf(one.at)); }} />)}
							<span ref={spanPreview} className="span-preview" hidden={spanFrom === null} style={spanFrom === null ? undefined : { left: position(Math.min(spanFrom, index)), width: position(Math.abs(index - spanFrom)) }} />
						</div>
						<div className="trim-mask start" style={{ width: position(trim[0]) }} /><div className="trim-mask end" style={{ left: position(trim[1]), right: 0 }} />
						<button type="button" className="trim-handle" data-trim="in" style={{ left: position(trim[0]) }} aria-label={`Trim start at frame ${trim[0] + 1}`} onKeyDown={(event) => { if (event.key.startsWith("Arrow")) { event.preventDefault(); onTrim([clamp(trim[0] + (event.key === "ArrowRight" ? 1 : -1), 0, trim[1]), trim[1]]); } }} />
						<button type="button" className="trim-handle" data-trim="out" style={{ left: position(trim[1]) }} aria-label={`Trim end at frame ${trim[1] + 1}`} onKeyDown={(event) => { if (event.key.startsWith("Arrow")) { event.preventDefault(); onTrim([trim[0], clamp(trim[1] + (event.key === "ArrowRight" ? 1 : -1), trim[0], last)]); } }} />
						<div className="playhead" ref={playhead} aria-hidden="true"><span /></div>
					</div>
				</div>
				<aside className="note-inspector" aria-label="Recording notes">
					{focused ? <><div className="note-inspector-head"><span>{clock(focused.at)}{focused.end !== undefined && ` – ${clock(focused.end)}`}</span><Tool icon="trash" label="Delete note" onClick={() => { onNotes(notes.filter((one) => one.id !== focused.id)); setSelected(null); }} /></div>
						{focused.target && <code className="target" title={focused.target}>{focused.target}</code>}
						<label className="field"><span className="sr-only">Note comment</span><textarea key={focused.id} defaultValue={focused.comment} rows={3} placeholder="What should change?" onBlur={(event) => change(focused.id, { comment: event.currentTarget.value })} /></label>
					</> : <><span className="muted">Draw on the paused frame, or drag a span below.</span><div className="note-chip-list">{notes.map((one) => <button type="button" key={one.id} className="note-time" title={one.comment || "Note"} onClick={() => { setSelected(one.id); seek(frameOf(one.at)); }}>{clock(one.at)}</button>)}</div></>}
				</aside>
			</div>
			{error && <div className="review-error" role="alert">{error}</div>}
		</m.div>
	</section>;
}

/** One Excalidraw instance for every paused frame. Drawing creates the frame note on the first stroke. */
function FrameDrawing({ note, frameIndex, scale, onChange }: { note?: Note; frameIndex: number; scale: number; onChange: (elements: unknown[]) => void }) {
	const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
	const saved = useRef("");
	const loadedFrame = useRef<number | undefined>(undefined);
	const callback = useRef(onChange); callback.current = onChange;
	const signature = (elements: readonly El[]) => elements.map((one) => `${one.id}:${one.version}`).join(",");
	useEffect(() => {
		if (!api) return;
		const elements = (note?.elements ?? []) as El[];
		if (loadedFrame.current === frameIndex && saved.current === signature(elements)) return;
		loadedFrame.current = frameIndex; saved.current = signature(elements);
		api.updateScene({ elements, appState: { selectedElementIds: {}, zoom: { value: scale as NormalizedZoomValue }, scrollX: 0, scrollY: 0 }, captureUpdate: CaptureUpdateAction.NEVER });
		api.history.clear(); api.setActiveTool({ type: "freedraw" });
	}, [api, frameIndex, note?.id]);
	useEffect(() => { api?.updateScene({ appState: { zoom: { value: scale as NormalizedZoomValue }, scrollX: 0, scrollY: 0 }, captureUpdate: CaptureUpdateAction.NEVER }); }, [api, scale]);
	return <div className="frame-drawing editing"><Excalidraw excalidrawAPI={setApi} initialData={{ appState: { viewBackgroundColor: "transparent", currentItemStrokeColor: "#e03131", currentItemRoughness: 0, zoom: { value: scale as NormalizedZoomValue } } }}
		onChange={(elements) => { const live = elements.filter((one) => !one.isDeleted); const next = signature(live); if (saved.current === next) return; saved.current = next; callback.current(live); }}
		onScrollChange={(x, y, zoom) => { if (x || y || zoom.value !== scale) api?.updateScene({ appState: { scrollX: 0, scrollY: 0, zoom: { value: scale as NormalizedZoomValue } }, captureUpdate: CaptureUpdateAction.NEVER }); }}
		handleKeyboardGlobally={false} autoFocus={false} UIOptions={{ canvasActions: { changeViewBackgroundColor: false, clearCanvas: false, export: false, loadScene: false, saveToActiveFile: false, toggleTheme: false, saveAsImage: false }, tools: { image: false } }} />
	</div>;
}
