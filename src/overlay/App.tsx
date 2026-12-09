// The overlay: a transparent Excalidraw canvas laid over the page in page coordinates, the layer rail, recording,
// the player and export. Every drawing belongs to one layer; the layers of a page are kept per address.
import { CaptureUpdateAction, Excalidraw, Footer } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI, NormalizedZoomValue } from "@excalidraw/excalidraw/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { get, put, removeRecording, type Layer, type PageDoc, type RecordingMeta } from "../db";
import type { Page, Rect, RecordingOwner, Target } from "../protocol";
import { hudRect } from "../recording-ui";
import { emptyLayer, newLayer, readyPage, renumberLayers, uid } from "../layers";
import { DEFAULT_SUPER, shortcutFor, shortcutLabel, watchSuperKey, type ShortcutAction } from "../shortcuts";
import { AnimatePresence, MotionConfig } from "motion/react";
import { StylePanelHandle, Tools } from "./Tools";
import { Panel, Tool } from "./Panel";
import { AnnotationEditor, AnnotationPicker } from "./Annotation";
import { clock } from "./frames";
import type { Bridge } from "./bridge";
import { exportAll } from "./export";
import { Player } from "./Player";
import { Rail } from "./Rail";
import { RegionPicker } from "./RegionPicker";

export type El = ExcalidrawElement;
export type Fps = 10 | 25 | 60;
type Mode = { kind: "draw" } | { kind: "region"; layer: string } | { kind: "pin"; layer?: string } | { kind: "comment"; target: Target; layer?: string } | { kind: "starting" | "recording" | "stopping"; layer: string; id: string; page: string; region: Rect | null } | { kind: "player"; layer: string; doc?: PageDoc } | { kind: "busy"; label: string };
export type Toast = { text: string; action?: { label: string; run: () => void } };

export { uid } from "../layers";
const live = (elements: readonly El[]) => elements.filter((element) => !element.isDeleted);
const signature = (elements: readonly El[]) => elements.map((element) => `${element.id}:${element.version}`).join(",");

/** The scene shown for a page: every visible layer, bottom of the rail first; layers other than the active one are faded and locked. */
function sceneOf(doc: PageDoc, only?: string): El[] {
	const scene: El[] = [];
	for (const layer of [...doc.layers].reverse()) {
		if (only ? layer.id !== only : layer.hidden && layer.id !== doc.active) continue;
		const active = only || layer.id === doc.active;
		for (const element of layer.elements as El[])
			scene.push(active ? element : ({ ...element, locked: true, opacity: Math.max(10, Math.round(element.opacity * 0.3)) } as El));
	}
	return scene;
}

export function App({ bridge }: { bridge: Bridge }) {
	const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
	const [doc, setDoc] = useState<PageDoc | null>(null);
	const [mode, setMode] = useState<Mode>({ kind: "draw" });
	const [fps, setFpsState] = useState<Fps>(10);
	const [superKey, setSuperKey] = useState(DEFAULT_SUPER);
	const shortcutRef = useRef<(action: ShortcutAction) => void>(() => {});
	const [toast, setToast] = useState<Toast | null>(null);
	const [capturing, setCapturing] = useState(false);
	const [railOpen, setRailOpen] = useState(true);
	const [collapsed, setCollapsed] = useState(false);
	const [launcherAt, setLauncherAt] = useState<{ x: number; y: number }>();
	const [stats, setStats] = useState({ elapsed: 0, late: 0, markers: 0 });
	const [recordings, setRecordings] = useState<Record<string, RecordingMeta>>({});
	const docRef = useRef<PageDoc | null>(null);
	const owner = useRef(new Map<string, string>());
	const pageScroll = useRef({ x: 0, y: 0 });
	const viewport = useRef({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio });
	const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const loadSequence = useRef(0);
	const loadingPage = useRef<string | null>(null);
	const recordPending = useRef(false);
	const modeRef = useRef(mode);
	modeRef.current = mode;

	const save = useCallback((next: PageDoc) => {
		docRef.current = next;
		setDoc(next);
		clearTimeout(saveTimer.current);
		saveTimer.current = setTimeout(() => void put("pages", { ...next, updated: Date.now() }), 250);
	}, []);

	const show = useCallback(
		(next: PageDoc, only?: string) => {
			if (!api) return;
			api.updateScene({ elements: sceneOf(next, only), appState: { selectedElementIds: {} }, captureUpdate: CaptureUpdateAction.NEVER });
			api.history.clear();
		},
		[api],
	);

	const scrollScene = useCallback(
		(x: number, y: number) => api?.updateScene({ appState: { scrollX: -x, scrollY: -y }, captureUpdate: CaptureUpdateAction.NEVER }),
		[api],
	);

	const load = useCallback(
		async (page: Page) => {
			const sequence = ++loadSequence.current;
			loadingPage.current = page.key;
			const previous = docRef.current;
			clearTimeout(saveTimer.current);
			docRef.current = null; setDoc(null);
			if (previous) await put("pages", { ...previous, updated: Date.now() });
			if (sequence !== loadSequence.current) return;
			const stored = await get<PageDoc>("pages", page.key);
			if (sequence !== loadSequence.current) return;
			const next = readyPage(stored ?? { key: page.key, url: page.url, title: page.title, layers: [], updated: Date.now() });
			// Persist the ready-to-use first layer and migrate naming metadata without changing layer IDs or content.
			await put("pages", next);
			if (sequence !== loadSequence.current) return;
			owner.current = new Map(next.layers.flatMap((layer) => (layer.elements as El[]).map((element) => [element.id, layer.id] as const)));
			docRef.current = next;
			setDoc(next);
			show(next);
			loadingPage.current = null;
			if (recordPending.current) { recordPending.current = false; arm(); }
			const metas: Record<string, RecordingMeta> = {};
			for (const layer of next.layers) {
				if (!layer.recording) continue;
				const meta = await get<RecordingMeta>("recordings", layer.recording);
				if (meta) metas[layer.recording] = meta;
			}
			if (sequence !== loadSequence.current) return;
			setRecordings(metas);
			const status = await chrome.runtime.sendMessage({ type: "recordStatus" });
			if (status?.last && modeRef.current.kind === "draw") {
				await chrome.storage.session.remove("lastRecording");
				void stopped(status.last.recording, status.last.owner, status.last.error);
			}
		},
		[show],
	);

	useEffect(() => {
		chrome.storage.local.get("fps").then(({ fps }) => [10, 25, 60].includes(fps as number) && setFpsState(fps as Fps));
	}, []);
	useEffect(() => watchSuperKey(setSuperKey), []);
	useEffect(() => { api?.setActiveTool({ type: "freedraw" }); }, [api]);
	const setFps = (value: Fps) => {
		setFpsState(value);
		void chrome.storage.local.set({ fps: value });
	};

	useEffect(() => {
		if (!api) return;
		return bridge.on((event) => {
			switch (event.type) {
				case "page":
					viewport.current = event.viewport;
					pageScroll.current = event.scroll;
					scrollScene(event.scroll.x, event.scroll.y);
					if (event.page.key !== docRef.current?.key) {
						if (["player", "region", "pin", "comment"].includes(modeRef.current.kind)) setMode({ kind: "draw" });
						void load(event.page).catch((cause: Error) => setToast({ text: `Could not load page layers: ${cause.message}` }));
					}
					break;
				case "scroll":
					pageScroll.current = { x: event.x, y: event.y };
					scrollScene(event.x, event.y);
					break;
				case "viewport":
					viewport.current = event;
					break;
				case "visible":
					if (!event.on) recordPending.current = false;
					if (event.on) api.refresh();
					break;
				case "shortcut": shortcutRef.current(event.action); break;
				case "interaction": if (!event.on) api.refresh(); break;
				case "recordCommand": arm(); break;
				case "recordStats": setStats(event); break;
				case "recordStopping": {
					const current = modeRef.current;
					if (current.kind === "recording" || current.kind === "starting") setMode({ ...current, kind: "stopping" });
					break;
				}
				case "stopped": void stopped(event.recording, event.owner, event.error); break;
			}
		});
	}, [api, bridge, load, scrollScene]);

	const onChange = useCallback(
		(elements: readonly El[]) => {
			const current = docRef.current;
			if (!current || modeRef.current.kind !== "draw") return;
			let next = current;
			const fresh = live(elements).filter((element) => !owner.current.has(element.id));
			let active = next.layers.find((layer) => layer.id === next.active);
			if (fresh.length && !active) {
				// Drawing with no layer starts one.
				active = newLayer(next.layers);
				next = { ...next, layers: [active, ...next.layers], active: active.id };
			}
			if (!active) return;
			for (const element of fresh) owner.current.set(element.id, active.id);
			const mine = live(elements).filter((element) => owner.current.get(element.id) === active.id);
			if (next === current && signature(mine) === signature(active.elements as El[])) return;
			const id = active.id;
			save({ ...next, layers: next.layers.map((layer) => (layer.id === id ? { ...layer, hidden: false, elements: mine } : layer)) });
		},
		[save],
	);

	const onScrollChange = useCallback(
		(scrollX: number, scrollY: number, zoom: { value: number }) => {
			if (!api) return;
			if (zoom.value !== 1) {
				// Drawings sit on the page at its own size: the canvas never zooms.
				api.updateScene({ appState: { zoom: { value: 1 as NormalizedZoomValue } }, captureUpdate: CaptureUpdateAction.NEVER });
				return;
			}
			const x = -scrollX;
			const y = -scrollY;
			if (Math.abs(x - pageScroll.current.x) < 1 && Math.abs(y - pageScroll.current.y) < 1) return;
			pageScroll.current = { x, y };
			void bridge.ask<{ x: number; y: number }>({ type: "scrollTo", x, y }).then((actual) => {
				pageScroll.current = actual;
				if (Math.abs(actual.x - x) >= 1 || Math.abs(actual.y - y) >= 1) scrollScene(actual.x, actual.y);
			});
		},
		[api, bridge, scrollScene],
	);

	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if (event.isComposing || (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])"))) return;
			if (modeRef.current.kind === "pin" && event.key === "Escape") { resumeDrawing(); event.preventDefault(); event.stopImmediatePropagation(); return; }
			const action = shortcutFor(event, superKey);
			if (action) {
				event.preventDefault(); event.stopImmediatePropagation();
				if (!event.repeat) shortcutRef.current(action);
				return;
			}
			if (modeRef.current.kind !== "draw") return;
			// Keep standard native history usable even when a dock button has focus.
			if ((event.metaKey || event.ctrlKey) && !event.altKey && event.code === "KeyZ") {
				event.preventDefault(); event.stopImmediatePropagation();
				if (!event.repeat) shortcutRef.current(event.shiftKey ? "redo" : "undo");
				return;
			}
			// Bare native tool letters/numbers are replaced by Super chords. Text editing is excluded above.
			if (!event.ctrlKey && !event.metaKey && !event.altKey && /^(Key[VPBROATELDFHQXK]|Digit[0-9])$/.test(event.code)) {
				event.preventDefault(); event.stopImmediatePropagation();
			}
		};
		addEventListener("keydown", key, true); return () => removeEventListener("keydown", key, true);
	}, [superKey]);

	// Layer actions from the rail.
	const update = (id: string, change: Partial<Layer>) => {
		const current = docRef.current!;
		const next = { ...current, layers: current.layers.map((layer) => (layer.id === id ? { ...layer, ...change } : layer)) };
		save(next);
		if ("hidden" in change || "elements" in change) show(next);
	};
	const actions = {
		select: (id: string) => {
			const next = { ...docRef.current!, active: id, layers: docRef.current!.layers.map((layer) => (layer.id === id ? { ...layer, hidden: false } : layer)) };
			save(next);
			show(next);
		},
		add: () => {
			const current = docRef.current;
			if (!current || modeRef.current.kind !== "draw") return;
			const layer = newLayer(current.layers);
			const next = { ...current, layers: [layer, ...current.layers], active: layer.id };
			save(next); show(next); setRailOpen(true);
			// Keep the chosen tool so drawing → new layer → drawing stays uninterrupted.
		},
		rename: (id: string, name: string) => {
			const current = docRef.current!, value = name.trim() || "Untitled layer";
			if (current.layers.find((one) => one.id === id)?.name === value) return;
			const layers = renumberLayers(current.layers.map((one) => one.id === id ? { ...one, name: value, autoName: false } : one));
			save({ ...current, layers });
		},
		annotate: (id: string) => {
			const layer = docRef.current!.layers.find((one) => one.id === id)!;
			setMode(layer.target ? { kind: "comment", target: layer.target, layer: id } : { kind: "pin", layer: id });
		},
		toggle: (id: string) => update(id, { hidden: !docRef.current!.layers.find((layer) => layer.id === id)!.hidden }),
		move: (id: string, to: number) => {
			const current = docRef.current!;
			const layers = current.layers.filter((layer) => layer.id !== id);
			layers.splice(Math.max(0, Math.min(to, layers.length)), 0, current.layers.find((layer) => layer.id === id)!);
			const next = { ...current, layers };
			save(next);
			show(next);
		},
		reorder: (layers: Layer[]) => { const next = { ...docRef.current!, layers }; save(next); show(next); },
		remove: (id: string) => {
			const current = docRef.current!;
			const index = current.layers.findIndex((layer) => layer.id === id);
			if (index < 0) return;
			const removed = current.layers[index];
			const layers = current.layers.filter((layer) => layer.id !== id);
			const next = readyPage({ ...current, layers, active: current.active === id ? layers[Math.min(index, layers.length - 1)]?.id : current.active });
			const replacement = !layers.length ? next.active : undefined;
			save(next);
			show(next);
			let undone = false;
			setToast({
				text: `Deleted ${removed.name}`,
				action: {
					label: "Undo",
					run: () => {
						const now = docRef.current;
						if (!now || now.key !== current.key) { setToast({ text: "Cannot undo layer deletion after leaving the page." }); return; }
						undone = true;
						const layers = now.layers.filter((one) => one.id !== replacement || !emptyLayer(one));
						layers.splice(Math.min(index, layers.length), 0, removed);
						const back = readyPage({ ...now, layers, active: removed.id });
						save(back);
						show(back);
						setToast(null);
					},
				},
			});
			// The recording goes once the chance to undo has passed.
			setTimeout(() => {
				if (!undone && removed.recording) void removeRecording(removed.recording);
			}, 8000);
		},
		play: (id: string) => setMode({ kind: "player", layer: id }),
		dropRecording: (id: string) => {
			const layer = docRef.current!.layers.find((one) => one.id === id)!;
			if (layer.recording) void removeRecording(layer.recording);
			update(id, { recording: undefined, notes: [] });
		},
	};

	function runShortcut(action: ShortcutAction) {
		if (action === "settings") { void chrome.runtime.openOptionsPage(); return; }
		const current = modeRef.current.kind;
		if (current === "recording") {
			if (action === "record") void bridge.ask({ type: "recordStop" });
			if (action === "marker") void bridge.ask<{ count: number }>({ type: "recordMarker" }).then((value) => value && setStats((stats) => ({ ...stats, markers: value.count })));
			return;
		}
		if (current === "draw" && action === "record") { arm(); return; }
		if (current !== "draw" || !api || !docRef.current) return;
		const tools = { pen: "freedraw", select: "selection", rectangle: "rectangle", ellipse: "ellipse", arrow: "arrow", text: "text", eraser: "eraser" } as const;
		if (action in tools) {
			api.setActiveTool({ type: tools[action as keyof typeof tools] });
			document.querySelector<HTMLElement>(".page-drawing .excalidraw")?.focus();
			return;
		}
		switch (action) {
			case "newLayer": actions.add(); break;
			case "annotate": setMode({ kind: "pin" }); break;
			case "interact": void bridge.ask({ type: "interact", on: true }); break;
			case "layers": setRailOpen((value) => !value); break;
			case "collapse": {
				const rect = document.querySelector(".dock-content .dock-grip")?.getBoundingClientRect();
				if (!collapsed && rect) setLauncherAt((at) => at ?? { x: rect.left - 6, y: rect.top - 6 });
				setCollapsed((value) => !value); break;
			}
			case "export": void runExport(); break;
			case "undo": case "redo":
				// Activate Excalidraw's actual controls, preserving its history rather than duplicating it.
				document.querySelector<HTMLButtonElement>(`.page-drawing .undo-redo-buttons button:nth-child(${action === "undo" ? 1 : 2})`)?.click(); break;
		}
	}
	shortcutRef.current = runShortcut;

	function resumeDrawing() {
		setMode({ kind: "draw" });
		requestAnimationFrame(() => document.querySelector<HTMLElement>(collapsed ? ".launcher button" : ".page-drawing .excalidraw")?.focus());
	}

	async function saveAnnotation(comment: string) {
		const editing = modeRef.current, current = docRef.current;
		if (editing.kind !== "comment" || !current) throw new Error("The page changed. Pick the component again.");
		const selected = current.layers.find((one) => one.id === (editing.layer ?? current.active));
		// A second component annotation gets its own layer instead of overwriting the first.
		const reuse = selected && (editing.layer || (!selected.comment && !selected.target));
		const layer: Layer = reuse ? { ...selected, comment, target: editing.target, hidden: false } : { ...newLayer(current.layers), comment, target: editing.target };
		const next = { ...current, layers: reuse ? current.layers.map((one) => one.id === layer.id ? layer : one) : [layer, ...current.layers], active: layer.id, updated: Date.now() };
		clearTimeout(saveTimer.current);
		try { await put("pages", next); }
		catch (cause) { if (docRef.current === current) save(current); throw cause; }
		if (modeRef.current !== editing || docRef.current?.key !== current.key) return;
		docRef.current = next; setDoc(next); show(next); resumeDrawing(); setToast({ text: "Annotation saved locally" });
	}

	async function finishReview() {
		const reviewing = modeRef.current;
		if (reviewing.kind !== "player") return;
		clearTimeout(saveTimer.current);
		const current = reviewing.doc ?? docRef.current;
		if (current) await put("pages", { ...current, updated: Date.now() });
		if (modeRef.current.kind !== "player" || modeRef.current.layer !== reviewing.layer) return;
		resumeDrawing(); setToast({ text: "Recording edits saved locally" });
	}

	function arm() {
		if (!["draw", "region"].includes(modeRef.current.kind)) return;
		if (loadingPage.current || !docRef.current) { recordPending.current = true; return; }
		if (!docRef.current.active) actions.add();
		setMode({ kind: "region", layer: docRef.current!.active! });
	}

	async function startRecording(layer: string, region: Rect | null) {
		const id = uid(), page = docRef.current!.key;
		const next = { kind: "starting" as const, layer, id, page, region };
		setStats({ elapsed: 0, late: 0, markers: 0 });
		setMode(next); modeRef.current = next;
		clearTimeout(saveTimer.current);
		try {
			await put("pages", { ...docRef.current!, updated: Date.now() });
			await bridge.ask({ type: "recordHud", rect: hudRect(region, viewport.current) });
			await bridge.ask({ type: "recordStart", region, fps, recording: id, owner: { page, layer } });
			if (modeRef.current.kind === "starting") setMode({ ...next, kind: "recording" });
		} catch (error) {
			setMode({ kind: "draw" });
			setToast({ text: `Could not record: ${(error as Error).message}` });
		}
	}

	async function stopped(id: string, owner: RecordingOwner, error?: string) {
		await chrome.storage.session.remove("lastRecording");
		const layerId = owner.layer;
		const meta = await get<RecordingMeta>("recordings", id);
		// The page may have changed in the app while recording: the recording still belongs to the layer it started on.
		const here = docRef.current;
		const origin = await get<PageDoc>("pages", owner.page);
		const layer = origin?.layers.find((one) => one.id === layerId);
		if (!meta || !layerId || !origin || !layer) {
			setMode({ kind: "draw" });
			setToast({ text: `The recording was not saved${error ? `: ${error}` : "."}` });
			return;
		}
		if (!meta.frames) { setMode({ kind: "draw" }); setToast({ text: error ?? "No frames were captured." }); return; }
		setRecordings((all) => ({ ...all, [id]: meta }));
		if (origin.key === here?.key) {
			clearTimeout(saveTimer.current); docRef.current = origin; setDoc(origin); show(origin);
			setMode({ kind: "player", layer: layerId });
		} else setMode({ kind: "player", layer: layerId, doc: origin });
		if (error) setToast({ text: `The recording ended early: ${error}` });
	}

	async function runExport() {
		const current = docRef.current;
		if (!current || !api) return;
		if (!current.layers.length) return setToast({ text: "Nothing to export on this page yet." });
		setMode({ kind: "busy", label: "Exporting" });
		const before = { ...pageScroll.current };
		try {
			const file = await exportAll({
				doc: current,
				recordings,
				bridge,
				viewport: () => viewport.current,
				showOnly: async (layer) => {
					setCapturing(layer !== null);
					show(current, layer ?? undefined);
					await frames(2);
				},
				progress: (label) => setMode({ kind: "busy", label }),
			});
			setToast({ text: `Saved ${file} to Downloads` });
		} catch (error) {
			setToast({ text: `Export failed: ${(error as Error).message}` });
		} finally {
			setCapturing(false);
			show(current);
			await bridge.ask({ type: "scrollTo", ...before }).catch(() => {});
			setMode({ kind: "draw" });
		}
	}

	useEffect(() => {
		if (!toast) return;
		const timer = setTimeout(() => setToast(null), toast.action ? 8000 : 5000);
		return () => clearTimeout(timer);
	}, [toast]);

	const initialData = useMemo(
		() => ({
			appState: {
				viewBackgroundColor: "transparent",
				currentItemStrokeColor: "#e03131",
				currentItemRoughness: 0,
				currentItemFontFamily: 5,
				zoom: { value: 1 as NormalizedZoomValue },
			} satisfies Partial<AppState>,
		}),
		[],
	);

	const playing = mode.kind === "player" ? (mode.doc ?? doc)?.layers.find((layer) => layer.id === mode.layer) : undefined;
	const setPlayingLayer = (change: Partial<Layer>) => {
		if (mode.kind !== "player" || !mode.doc) return update(playing!.id, change);
		const away = { ...mode.doc, layers: mode.doc.layers.map((one) => (one.id === mode.layer ? { ...one, ...change } : one)), updated: Date.now() };
		void put("pages", away);
		setMode({ ...mode, doc: away });
	};
	const playingMeta = playing?.recording ? recordings[playing.recording] : undefined;

	const recordingMode = mode.kind === "starting" || mode.kind === "recording" || mode.kind === "stopping";
	return (
		<MotionConfig reducedMotion="user"><div className={`root${capturing ? " capturing" : ""}${mode.kind === "region" ? " picking" : ""}${recordingMode ? " recording" : ""}${collapsed ? " collapsed" : ""}`}>
			<div className="page-drawing" inert={mode.kind !== "draw" || !doc || undefined}><Excalidraw
				excalidrawAPI={setApi}
				initialData={initialData}
				onChange={onChange}
				onScrollChange={onScrollChange}
				handleKeyboardGlobally={false}
				detectScroll={false}
				autoFocus
				UIOptions={{
					canvasActions: {
						changeViewBackgroundColor: false,
						clearCanvas: false,
						export: false,
						loadScene: false,
						saveToActiveFile: false,
						toggleTheme: false,
						saveAsImage: false,
					},
					tools: { image: false },
				}}
			>{api && doc && mode.kind === "draw" && <Footer><Tools api={api} superKey={superKey} newLayer={actions.add} interact={() => runShortcut("interact")} settings={() => runShortcut("settings")} record={arm} annotate={() => setMode({ kind: "pin" })} layers={() => setRailOpen((v) => !v)} railOpen={railOpen} collapse={(rect) => { setLauncherAt((at) => at ?? { x: rect.left - 6, y: rect.top - 6 }); setCollapsed(true); }} exportPage={() => void runExport()} /></Footer>}</Excalidraw></div>
			<StylePanelHandle />
			<AnimatePresence>{collapsed && mode.kind === "draw" && <Panel className="launcher" label="Annotation launcher" origin={launcherAt} wholeHandle><Tool icon="expand" label="Expand annotation panels. Drag to move." shortcut={shortcutLabel(superKey, "collapse")} onClick={() => setCollapsed(false)} /></Panel>}</AnimatePresence>
			<AnimatePresence>{doc && railOpen && !collapsed && !recordingMode && !["pin", "comment"].includes(mode.kind) && (
				<Rail
					doc={doc}
					recordings={recordings}
					busy={mode.kind !== "draw"}
					actions={actions}
					newLayerShortcut={shortcutLabel(superKey, "newLayer")}
				/>
			)}</AnimatePresence>
			{mode.kind === "region" && doc && (
				<RegionPicker bridge={bridge} page={doc.key} fps={fps} setFps={setFps} onCancel={() => setMode({ kind: "draw" })} onRecord={(region) => void startRecording(mode.layer, region)} />
			)}
			<AnimatePresence>{playing && playingMeta && (
				<Player
					key={playingMeta.id}
					layer={playing}
					meta={playingMeta}
					onNotes={(notes) => setPlayingLayer({ notes })}
					onTrim={(trim) => setPlayingLayer({ trim })}
					onClose={finishReview}
				/>
			)}</AnimatePresence>
			{recordingMode && <div className="record-hud" aria-label="Recording controls">
				<span className="rec-dot" /><span className="hud-time">{clock(stats.elapsed)}</span><span className="muted">{fps} fps</span>
				<span className="hud-stats" title="Late page frames">{stats.late || ""}</span>
				<Tool icon="marker" label={`Mark moment (${stats.markers})`} shortcut={shortcutLabel(superKey, "marker")} disabled={mode.kind !== "recording"} onClick={() => void bridge.ask<{ count: number }>({ type: "recordMarker" }).then((v) => v && setStats((s) => ({ ...s, markers: v.count })))} />
				<Tool icon="stop" label="Stop and review" shortcut={shortcutLabel(superKey, "record")} disabled={mode.kind !== "recording"} onClick={() => void bridge.ask({ type: "recordStop" })} />
				{mode.kind !== "recording" && <span role="status">{mode.kind === "starting" ? "Starting…" : "Saving…"}</span>}
			</div>}
			{mode.kind === "pin" && <AnnotationPicker bridge={bridge} onCancel={resumeDrawing} onPick={(pick) => setMode({ kind: "comment", target: pick.target, layer: mode.layer })} />}
			{mode.kind === "comment" && <AnnotationEditor bridge={bridge} target={mode.target} scroll={pageScroll.current} comment={mode.layer ? doc?.layers.find((one) => one.id === mode.layer)?.comment : undefined} onSave={saveAnnotation} onCancel={resumeDrawing} />}
			{mode.kind === "busy" && (
				<div className="busy" role="status">
					{mode.label}…
				</div>
			)}
			{toast && (
				<div className="toast" role="status">
					<span>{toast.text}</span>
					{toast.action && (
						<button type="button" className="button quiet" onClick={toast.action.run}>
							{toast.action.label}
						</button>
					)}
				</div>
			)}
		</div></MotionConfig>
	);
}

export const frames = (count: number) =>
	new Promise<void>((resolve) => {
		const step = (left: number) => (left ? requestAnimationFrame(() => step(left - 1)) : resolve());
		step(count);
	});
