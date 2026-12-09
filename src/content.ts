// Top-frame bridge. Recording controls live in the extension iframe, which contracts to the HUD bounds.
import type { FromOverlay, Page, Rect, Target, ToOverlay } from "./protocol";
import { Motion } from "./motion";
import { describe } from "./dom";
import { DEFAULT_SUPER, shortcutFor, watchSuperKey } from "./shortcuts";

declare global { interface Window { __overlai?: boolean } }
if (!window.__overlai && window.top === window) { window.__overlai = true; start(); }
function start() {
	const origin = new URL(chrome.runtime.getURL("/")).origin;
	let frame: HTMLIFrameElement | undefined;
	let port: MessagePort | undefined;
	let on = false;
	let interacting = false;
	let superKey = DEFAULT_SUPER;
	watchSuperKey((key) => { superKey = key; });
	let recording: { id: string; motion: Motion; timer: ReturnType<typeof setInterval>; markers: number } | undefined;
	let stopping = false;
	let hud: Rect | null | undefined;
	let lastHref = location.href;
	let commandPending = false;
	const post = (message: ToOverlay) => port?.postMessage(message);
	const page = (): Page => ({ key: location.origin + location.pathname, url: location.href, title: document.title });
	const viewport = () => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio });
	function fullSize() {
		if (!frame) return;
		Object.assign(frame.style, { left: "0", top: "0", width: "100vw", height: "100vh", opacity: "1" });
	}
	function show(visible: boolean, focus = true) {
		if (!frame) return;
		frame.style.visibility = visible ? "visible" : "hidden";
		frame.style.pointerEvents = visible ? "auto" : "none";
		if (visible && focus) frame.focus();
	}
	function interact(value: boolean) {
		interacting = value;
		show(on && !interacting, !interacting);
		post({ type: "interaction", on: interacting });
		void chrome.runtime.sendMessage({ type: "pageInteraction", on: interacting });
		if (interacting) window.focus();
	}
	function contract(rect: Rect | null) {
		if (!frame) return;
		if (!rect) { show(false, false); return; }
		Object.assign(frame.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px`, visibility: "visible", pointerEvents: "auto" });
		// Do not focus: the human is interacting with the page during capture.
	}
	function create() {
		frame = document.createElement("iframe");
		frame.src = chrome.runtime.getURL("overlay.html");
		frame.title = "overlaY annotation tools";
		Object.assign(frame.style, { position: "fixed", left: "0", top: "0", width: "100vw", height: "100vh", border: "0", margin: "0", padding: "0", zIndex: "2147483647", background: "transparent", colorScheme: "light", visibility: "hidden", pointerEvents: "none" });
		frame.addEventListener("load", () => {
			const channel = new MessageChannel();
			port = channel.port1;
			port.onmessage = (event) => void answer(event.data as FromOverlay);
			frame!.contentWindow!.postMessage({ type: "overlai:hello" }, origin, [channel.port2]);
			post({ type: "page", page: page(), scroll: { x: scrollX, y: scrollY }, viewport: viewport() });
			post({ type: "visible", on });
			show(on && !interacting);
			post({ type: "interaction", on: interacting });
			if (commandPending) { commandPending = false; post({ type: "recordCommand" }); }
		});
		document.documentElement.appendChild(frame);
	}
	function finishMotion() {
		if (!recording) return;
		clearInterval(recording.timer);
		const log = recording.motion.finish();
		recording = undefined;
		return log;
	}
	async function stop() {
		if (stopping) return;
		stopping = true;
		post({ type: "recordStopping" });
		const log = finishMotion();
		const result = await chrome.runtime.sendMessage({ type: "recordStop", log }).catch((error: Error) => ({ error: error.message }));
		if (result?.error && frame) { fullSize(); show(on); }
	}
	async function answer(message: FromOverlay) {
		const reply = (value?: unknown, error?: string) => post({ type: "reply", id: message.id, value, error });
		try {
			switch (message.type) {
				case "scrollTo": scrollTo({ left: message.x, top: message.y, behavior: "instant" }); return reply({ x: scrollX, y: scrollY });
				case "scrollBy": scrollBy({ left: message.x, top: message.y, behavior: "instant" }); return reply();
				case "pick": {
					const element = at(message.x, message.y);
					const target = describe(element);
					if (!target) return reply(null);
					const r = element!.getBoundingClientRect();
					return reply({ target: { ...target, point: { x: message.x + scrollX, y: message.y + scrollY } }, rect: { x: Math.max(0, r.x), y: Math.max(0, r.y), width: Math.min(innerWidth, r.right) - Math.max(0, r.x), height: Math.min(innerHeight, r.bottom) - Math.max(0, r.y) } });
				}
				case "lookup": return reply({ points: message.points.map((point) => describe(at(point.x - scrollX, point.y - scrollY))), boxes: message.boxes.map(inside) });
				case "chrome": if (frame) frame.style.opacity = message.hidden ? "0" : "1"; return reply();
				case "interact": interact(message.on); return reply();
				case "capture": return reply(await chrome.runtime.sendMessage({ type: "capture" }));
				case "download": return reply(await chrome.runtime.sendMessage({ type: "download", url: message.url, filename: message.filename }));
				case "recordHud": hud = message.rect; if (recording) contract(hud); return reply();
				case "recordStart": {
					if (recording || stopping) throw new Error("A recording is already starting or running.");
					show(false, false);
					await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
					const result = await chrome.runtime.sendMessage({ type: "recordStart", recording: message.recording, fps: message.fps, crop: message.region, viewport: viewport(), owner: message.owner });
					if (!result || result.error) { fullSize(); show(on); return reply(undefined, result?.error ?? "The recorder did not answer."); }
					const motion = new Motion(message.recording, frame);
					motion.start();
					const timer = setInterval(() => {
						const log = motion.snapshot();
						void chrome.runtime.sendMessage({ type: "recordLog", recording: message.recording, log });
						post({ type: "recordStats", elapsed: (Date.now() - result.startedAt) / 1000, late: log.late.length, markers: recording?.markers ?? 0 });
					}, 1000);
					recording = { id: message.recording, motion, timer, markers: 0 };
					contract(hud ?? null);
					return reply(result);
				}
				case "recordMarker": {
					const result = await chrome.runtime.sendMessage({ type: "recordMarker" });
					if (recording && result) recording.markers = result.count;
					return reply(result);
				}
				case "recordStop": await stop(); return reply();
			}
		} catch (error) { if (message.type === "recordStart") { fullSize(); show(on); } reply(undefined, (error as Error).message); }
	}
	chrome.runtime.onMessage.addListener((message, _sender, send) => {
		if (message?.type === "interactCommand") {
			if (on && !recording && !stopping) {
				if (interacting) interact(false);
				else post({ type: "shortcut", action: "interact" });
			}
			send({ ok: true });
		} else if (message?.type === "toggle" || message?.type === "recordCommand") {
			if (recording || stopping) { if (!stopping) void stop(); send({ on, stopped: true }); return; }
			if (!frame) { commandPending = message.type === "recordCommand"; create(); }
			on = message.type === "recordCommand" ? true : !on;
			interact(false); post({ type: "visible", on });
			if (message.type === "recordCommand" && port) post({ type: "recordCommand" });
			send({ on });
		} else if (message?.type === "recordMarked") { if (recording) recording.markers = message.count; send({ ok: true }); }
		else if (message?.type === "stopRecording") { void stop(); send({ ok: true }); }
		else if (message?.type === "recordStopping") {
			stopping = true;
			const log = finishMotion();
			if (log) void chrome.runtime.sendMessage({ type: "recordLog", recording: message.recording, log });
			post({ type: "recordStopping" }); send({ ok: true });
		} else if (message?.type === "recordFinished") {
			finishMotion(); stopping = false; hud = undefined; fullSize(); show(on);
			post({ type: "stopped", recording: message.recording, owner: message.owner, error: message.error }); send({ ok: true });
		} else if (message?.type === "ping") send({ ok: true });
	});
	// Explicit, persistent page mode. Releasing keys or changing window focus does not return to drawing.
	addEventListener("keydown", (event) => {
		if (!on || stopping) return;
		const action = shortcutFor(event, superKey);
		if (!action || (recording && !["record", "marker"].includes(action))) return;
		event.preventDefault(); event.stopImmediatePropagation();
		if (event.repeat) return;
		if (recording) {
			if (action === "record") void stop();
			else void chrome.runtime.sendMessage({ type: "recordMarker" });
			return;
		}
		if (interacting) { interact(false); if (action === "interact") return; }
		post({ type: "shortcut", action });
	}, true);
	let queued = false;
	addEventListener("scroll", () => {
		if (queued || !port) return; queued = true;
		requestAnimationFrame(() => { queued = false; post({ type: "scroll", x: scrollX, y: scrollY }); });
	}, { passive: true });
	addEventListener("resize", () => post({ type: "viewport", ...viewport() }));
	setInterval(() => {
		if (location.href === lastHref) return; lastHref = location.href;
		post({ type: "page", page: page(), scroll: { x: scrollX, y: scrollY }, viewport: viewport() });
	}, 400);
	function at(x: number, y: number): Element | null {
		if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return null;
		return document.elementsFromPoint(x, y).find((element) => element !== frame && element !== document.documentElement) ?? null;
	}
	function inside(box: Rect): Target[] {
		const left = box.x - scrollX, top = box.y - scrollY;
		const centre = at(left + box.width / 2, top + box.height / 2);
		const found: Element[] = centre ? [centre] : [];
		const contained: { element: Element; area: number }[] = [];
		for (const element of document.body.querySelectorAll("*")) {
			if (element === frame) continue;
			const r = element.getBoundingClientRect();
			if (r.width < 4 || r.height < 4) continue;
			if (r.left >= left - 2 && r.top >= top - 2 && r.right <= left + box.width + 2 && r.bottom <= top + box.height + 2) contained.push({ element, area: r.width * r.height });
		}
		contained.sort((a, b) => b.area - a.area);
		const kept: Element[] = [];
		for (const { element } of contained) if (!kept.some((one) => one.contains(element))) kept.push(element);
		for (const element of kept.slice(0, 6)) if (!found.includes(element)) found.push(element);
		return found.map(describe).filter((one): one is Target => !!one);
	}
}
