// Builds the export: one zip with a readable index.md and, per layer, screenshots with and without the drawing, the
// page elements under it, and the recording as video, frames, motion and input.
import { convertToExcalidrawElements, exportToCanvas, getCommonBounds } from "@excalidraw/excalidraw";
import { strToU8, zipSync, type Zippable } from "fflate";
import { BufferTarget, EncodedPacket, EncodedVideoPacketSource, Mp4OutputFormat, Output, VideoSample, VideoSampleSource } from "mediabunny";
import { chunks, type Layer, type Note, type PageDoc, type RecordingMeta } from "../db";
import type { Rect, Target } from "../protocol";
import type { El } from "./App";
import type { Bridge } from "./bridge";
import { clock, decodeRange } from "./frames";

type Options = {
	doc: PageDoc;
	recordings: Record<string, RecordingMeta>;
	bridge: Bridge;
	viewport: () => { width: number; height: number; dpr: number };
	/** Shows one layer alone, at full strength and without controls; null puts everything back. */
	showOnly: (layer: string | null) => Promise<void>;
	progress: (label: string) => void;
};

type Found = { element: string; type: string; text?: string; from?: Target; to?: Target; covers?: Target[] };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const pad = (value: number, width = 2) => String(value).padStart(width, "0");
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "layer";
const dataUrlBytes = (url: string) => Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0));

export async function exportAll(options: Options): Promise<string> {
	const { doc, bridge } = options;
	const files: Zippable = {};
	const index: string[] = [];
	const now = new Date();
	const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
	const host = new URL(doc.url).host.replace(/[:]/g, "-");
	index.push(`# overlaY annotations`, "", `Page: ${doc.url}`, `Title: ${doc.title}`, `Exported: ${now.toISOString()}`, `Layers: ${doc.layers.length} (the first is drawn on top)`, "");
	let lastCapture = 0;
	const capture = async () => {
		const wait = 550 - (performance.now() - lastCapture);
		if (wait > 0) await sleep(wait);
		lastCapture = performance.now();
		const { url, error } = await bridge.ask<{ url?: string; error?: string }>({ type: "capture" });
		if (!url) throw new Error(error ?? "The screenshot failed.");
		return dataUrlBytes(url);
	};

	for (const [position, layer] of doc.layers.entries()) {
		const folder = `layers/${pad(position + 1)}-${slug(layer.name)}`;
		options.progress(`Exporting ${layer.name}`);
		index.push(`## ${position + 1}. ${layer.name}${layer.hidden ? " (hidden)" : ""}`, "");
		if (layer.comment.trim()) index.push(layer.comment.trim(), "");
		const elements = layer.elements as El[];
		const record: Record<string, unknown> = { name: layer.name, comment: layer.comment, page: doc.url, hidden: layer.hidden };
		if (layer.target) {
			record.target = layer.target;
			index.push(`Annotation target: \`${layer.target.selector}\`${layer.target.point ? ` · click at (${layer.target.point.x}, ${layer.target.point.y}) page CSS px` : ""}`, "");
		}

		if (elements.length) {
			const [minX, minY, maxX, maxY] = getCommonBounds(elements);
			const view = options.viewport();
			const scroll = await bridge.ask<{ x: number; y: number }>({
				type: "scrollTo",
				x: Math.max(0, Math.round((minX + maxX) / 2 - view.width / 2)),
				y: Math.max(0, Math.round((minY + maxY) / 2 - view.height / 2)),
			});
			await options.showOnly(layer.id);
			await sleep(150);
			files[`${folder}/annotated.png`] = [await capture(), { level: 0 }];
			await bridge.ask({ type: "chrome", hidden: true });
			await sleep(120);
			files[`${folder}/clean.png`] = [await capture(), { level: 0 }];
			await bridge.ask({ type: "chrome", hidden: false });
			await options.showOnly(null);

			const found = await lookup(bridge, elements);
			record.screenshot = {
				scroll,
				viewport: view,
				drawing_box_in_screenshot_px: {
					x: Math.round((minX - scroll.x) * view.dpr),
					y: Math.round((minY - scroll.y) * view.dpr),
					width: Math.round((maxX - minX) * view.dpr),
					height: Math.round((maxY - minY) * view.dpr),
				},
			};
			record.drawing_box_page = { x: Math.round(minX), y: Math.round(minY), width: Math.round(maxX - minX), height: Math.round(maxY - minY) };
			record.targets = found;
			record.elements = elements;
			index.push(`Screenshots: \`${folder}/annotated.png\` (with the drawing) and \`${folder}/clean.png\` (without).`, "");
			const lines = describeFound(found);
			if (lines.length) index.push("What the drawing points at:", "", ...lines, "");
		}

		const meta = layer.recording ? options.recordings[layer.recording] : undefined;
		if (meta) {
			options.progress(`Exporting the recording of ${layer.name}`);
			const summary = await exportRecording(meta, layer, `${folder}/recording`, files, options.progress);
			record.recording = summary.json;
			index.push(...summary.markdown, "");
		}
		files[`${folder}/layer.json`] = strToU8(JSON.stringify(record, null, 2));
	}

	files["index.md"] = strToU8(index.join("\n"));
	options.progress("Zipping");
	const zip = zipSync(files, { level: 6 });
	const name = `overlaY/${host}-${stamp}.zip`;
	const url = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
	const { error } = (await bridge.ask<{ error?: string }>({ type: "download", url, filename: name })) ?? {};
	setTimeout(() => URL.revokeObjectURL(url), 120_000);
	if (error) throw new Error(error);
	return name;
}

async function lookup(bridge: Bridge, elements: El[]): Promise<Found[]> {
	const points: { x: number; y: number }[] = [];
	const boxes: Rect[] = [];
	const plan: { element: El; kind: "line" | "box"; at: number }[] = [];
	for (const element of elements) {
		if ((element.type === "arrow" || element.type === "line") && "points" in element && element.points.length > 1) {
			const first = element.points[0];
			const last = element.points[element.points.length - 1];
			plan.push({ element, kind: "line", at: points.length });
			points.push({ x: element.x + first[0], y: element.y + first[1] }, { x: element.x + last[0], y: element.y + last[1] });
		} else {
			plan.push({ element, kind: "box", at: boxes.length });
			boxes.push({ x: element.x, y: element.y, width: Math.abs(element.width), height: Math.abs(element.height) });
		}
	}
	const result = await bridge.ask<{ points: (Target | null)[]; boxes: Target[][] }>({ type: "lookup", points, boxes });
	return plan.map(({ element, kind, at }) => {
		const text = element.type === "text" && "text" in element ? element.text : undefined;
		if (kind === "line") return { element: element.id, type: element.type, text, from: result.points[at] ?? undefined, to: result.points[at + 1] ?? undefined };
		return { element: element.id, type: element.type, text, covers: result.boxes[at] };
	});
}

function describeFound(found: Found[]): string[] {
	const name = (target?: Target) => (target ? `\`${target.selector}\`${target.text ? ` ("${target.text.slice(0, 50)}")` : ""}` : "nothing on screen");
	const lines: string[] = [];
	for (const one of found) {
		const label = one.type === "freedraw" ? "drawing" : one.type;
		if (one.type === "text" && one.text) lines.push(`- text "${one.text.replace(/\s+/g, " ")}" over ${name(one.covers?.[0])}`);
		else if (one.from || one.to) lines.push(`- ${label} from ${name(one.from)} to ${name(one.to)}`);
		else if (one.covers?.length) lines.push(`- ${label} around ${one.covers.slice(0, 3).map(name).join(", ")}`);
	}
	return lines;
}

async function exportRecording(original: RecordingMeta, originalLayer: Layer, folder: string, files: Zippable, progress: (label: string) => void) {
	const first = Math.max(0, Math.min(original.frames - 1, Math.round(originalLayer.trim?.[0] ?? 0)));
	const last = Math.max(first, Math.min(original.frames - 1, Math.round(originalLayer.trim?.[1] ?? original.frames - 1)));
	const trimmed = first !== 0 || last !== original.frames - 1;
	const offset = first / original.fps, end = last / original.fps;
	const fromEpoch = original.startedAt + offset * 1000, toEpoch = original.startedAt + (last + 1) / original.fps * 1000;
	const inRange = (epoch: number) => epoch >= fromEpoch && epoch < toEpoch;
	const layer: Layer = { ...originalLayer, notes: originalLayer.notes.flatMap((note) => {
		if (note.end === undefined) {
			const frame = Math.round(note.at * original.fps);
			return frame >= first && frame <= last ? [{ ...note, at: (frame - first) / original.fps }] : [];
		}
		if (note.end < offset || note.at > end) return [];
		return [{ ...note, at: Math.max(offset, note.at) - offset, end: Math.min(end, note.end) - offset }];
	}) };
	const motion = original.motion && { ...original.motion,
		late: original.motion.late.filter((one) => inRange(one.at)),
		long: original.motion.long.filter((one) => one.at < toEpoch && one.at + one.duration > fromEpoch),
		inputs: original.motion.inputs.filter((one) => inRange(one.at)),
		animations: original.motion.animations.filter((one) => one.start < toEpoch && (one.end ?? original.motion!.endedAt) >= fromEpoch),
	};
	const meta: RecordingMeta = { ...original, frames: last - first + 1, fresh: original.fresh.slice(first, last + 1), startedAt: fromEpoch, motion };
	const fps = meta.fps;
	const frameOf = (seconds: number) => Math.min(meta.frames - 1, Math.max(0, Math.round(seconds * fps)));
	const seconds = (epoch: number) => Math.round(epoch - meta.startedAt) / 1000;

	// Which frames go in: every frame inside a span, each noted frame, and two a second elsewhere.
	const every = Math.max(1, Math.round(fps / 2));
	const notes = new Map<number, Note>();
	const spans: [number, number, Note][] = [];
	for (const note of layer.notes) {
		if (note.end === undefined) notes.set(frameOf(note.at), note);
		else spans.push([frameOf(note.at), frameOf(note.end), note]);
	}
	const wanted = (n: number) => n % every === 0 || notes.has(n) || spans.some(([from, to]) => n >= from && n <= to);

	// Video.
	progress(`Writing the video of ${layer.name}`);
	files[`${folder}/video.mp4`] = [await mp4(original, trimmed ? [first, last] : undefined), { level: 0 }];

	// Frames.
	const canvas = new OffscreenCanvas(meta.width, meta.height);
	const context = canvas.getContext("2d")!;
	const list: { frame: number; time: number; file: string; new_picture: boolean; note?: string; annotated?: string; in_span?: string }[] = [];
	await decodeRange(original, first, last, async (sourceFrame, frame) => {
		const n = sourceFrame - first;
		if (!wanted(n)) return;
		if (n % (fps * 5) === 0) progress(`Exporting frames of ${layer.name}: ${clock(n / fps)}`);
		context.drawImage(frame, 0, 0);
		const file = `frames/${pad(n, 6)}.jpg`;
		files[`${folder}/${file}`] = [new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 })).arrayBuffer()), { level: 0 }];
		const entry: (typeof list)[number] = { frame: n, time: n / fps, file, new_picture: meta.fresh[n] === 1 };
		const note = notes.get(n);
		const span = spans.find(([from, to]) => n >= from && n <= to);
		if (span) entry.in_span = span[2].id;
		if (note) {
			entry.note = note.id;
			if (note.elements.length) {
				const drawn = await drawOn(frame, note.elements as El[], meta.width, meta.height);
				entry.annotated = `frames/${pad(n, 6)}-note.png`;
				files[`${folder}/${entry.annotated}`] = [drawn, { level: 0 }];
			}
		}
		list.push(entry);
	});

	// Runs where the page painted nothing new: during motion, these are what looks choppy.
	const frozen: { from: number; to: number; frames: number; from_time: number }[] = [];
	for (let n = 1; n < meta.frames; n++) {
		if (meta.fresh[n] === 1) continue;
		const from = n;
		while (n + 1 < meta.frames && meta.fresh[n + 1] === 0) n++;
		if (n - from + 1 >= 2) frozen.push({ from, to: n, frames: n - from + 1, from_time: from / fps });
	}

	const animations = (motion?.animations ?? []).map((one) => ({
		...one,
		start: seconds(one.start),
		end: one.end === undefined ? undefined : seconds(one.end),
		start_frame: frameOf(seconds(one.start)),
	}));
	files[`${folder}/frames.json`] = strToU8(
		JSON.stringify({ fps, frames: meta.frames, source_frames: [first, last], width: meta.width, height: meta.height, note: "Zero-based frames and times are relative to the kept range. Source frame = frame + source_frames[0]. new_picture is false when the source repeated its previous picture.", exported: list, same_picture_runs: frozen }, null, 2),
	);
	files[`${folder}/motion.json`] = strToU8(
		JSON.stringify(
			{
				note: "Times are seconds from the first kept frame; frame = round(time × fps). An animation or long frame overlapping the kept range can start before zero or end after the video.",
				page_frames: trimmed ? undefined : motion?.frames,
				source_page_frames: motion?.frames,
				late_frames: (motion?.late ?? []).map((late) => ({ time: seconds(late.at), frame: frameOf(seconds(late.at)), gap_ms: late.gap })),
				long_animation_frames: (motion?.long ?? []).map((long) => ({ time: seconds(long.at), frame: frameOf(seconds(long.at)), duration_ms: long.duration, blocking_ms: long.blocking, scripts: long.scripts })),
				animations,
			},
			null,
			2,
		),
	);
	files[`${folder}/input.json`] = strToU8(
		JSON.stringify((motion?.inputs ?? []).map((input) => ({ ...input, at: undefined, time: seconds(input.at), frame: frameOf(seconds(input.at)) })), null, 2),
	);

	const duration = meta.frames / fps;
	const late = (motion?.late ?? []).filter((one) => one.gap >= 50);
	const markdown = [
		`Recording: \`${folder}/video.mp4\`, ${clock(duration)} at ${fps} fps, ${meta.frames} frames, ${meta.width} × ${meta.height} px, ${meta.crop ? `the box ${Math.round(meta.crop.width)} × ${Math.round(meta.crop.height)} at (${Math.round(meta.crop.x)}, ${Math.round(meta.crop.y)}) of the viewport` : "the whole viewport"}.`,
		`Frames in \`${folder}/frames/\`: two a second, every frame inside a span, and each noted frame. \`frames.json\` lists them; \`motion.json\` has the page's animations and late frames; \`input.json\` has clicks, keys and scrolls.`,
		`Measured: ${motion?.animations.length ?? 0} animations or transitions, ${late.length} frames the page painted 50 ms or more late, ${frozen.length} runs of identical frames.`,
	];
	if (trimmed) markdown.push(`Kept source frames ${first}–${last} of ${original.frames}. Exported frame numbers and note times start at zero; the original recording is unchanged.`);
	if (meta.error) markdown.push(`The recording ended with an error: ${meta.error}`);
	if (layer.notes.length) {
		markdown.push("", "Notes:", "");
		for (const note of layer.notes) {
			const when = note.end === undefined ? `${clock(note.at)} (frame ${frameOf(note.at)})` : `${clock(note.at)} to ${clock(note.end)} (frames ${frameOf(note.at)}–${frameOf(note.end)})`;
			const drawn = note.end === undefined && note.elements.length ? `, drawing in \`frames/${pad(frameOf(note.at), 6)}-note.png\`` : "";
			markdown.push(`- ${when}${drawn}: ${note.comment.trim() || "(no comment)"}`);
		}
	}
	return {
		json: { video: "recording/video.mp4", fps, frames: meta.frames, source_frames: [first, last], width: meta.width, height: meta.height, crop: meta.crop, viewport: meta.viewport, notes: layer.notes },
		markdown,
	};
}

async function drawOn(frame: VideoFrame, elements: El[], width: number, height: number): Promise<Uint8Array> {
	const canvas = new OffscreenCanvas(width, height);
	const context = canvas.getContext("2d")!;
	context.drawImage(frame, 0, 0);
	// A frame-sized invisible box makes the drawing's export line up with the frame.
	const box = convertToExcalidrawElements([{ type: "rectangle", x: 0, y: 0, width, height, strokeColor: "transparent", backgroundColor: "transparent" }]);
	const all = [...box, ...elements];
	const [minX, minY] = getCommonBounds(all);
	const drawing = await exportToCanvas({ elements: all, appState: { exportBackground: false, viewBackgroundColor: "transparent" }, files: null, exportPadding: 0 });
	context.drawImage(drawing, minX, minY);
	return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
}

async function mp4(meta: RecordingMeta, range?: [number, number]): Promise<Uint8Array> {
	const target = new BufferTarget();
	const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
	if (range) {
		// A trim can begin between keyframes. Re-encode only the kept frames, so frame zero is independently decodable.
		const source = new VideoSampleSource({ codec: meta.codec.startsWith("avc") ? "avc" : "vp9", fullCodecString: meta.codec, bitrate: Math.max(2_000_000, meta.width * meta.height * meta.fps * .18), keyFrameInterval: 1, latencyMode: "quality" });
		output.addVideoTrack(source, { frameRate: meta.fps });
		try {
			await output.start();
			await decodeRange(meta, range[0], range[1], async (n, frame) => {
				const sample = new VideoSample(frame.clone(), { timestamp: (n - range[0]) / meta.fps, duration: 1 / meta.fps });
				try { await source.add(sample); } finally { sample.close(); }
			});
			await output.finalize();
			return new Uint8Array(target.buffer!);
		} catch (error) { await output.cancel().catch(() => {}); throw error; }
	}
	const source = new EncodedVideoPacketSource(meta.codec.startsWith("avc") ? "avc" : "vp9");
	output.addVideoTrack(source, { frameRate: meta.fps });
	await output.start();
	let first = true;
	for (let from = 0; from < meta.frames; from += 300) {
		for (const chunk of await chunks(meta.id, from, from + 299)) {
			const packet = new EncodedPacket(new Uint8Array(chunk.data), chunk.key ? "key" : "delta", chunk.timestamp / 1_000_000, 1 / meta.fps);
			await source.add(
				packet,
				first ? { decoderConfig: { codec: meta.codec, codedWidth: meta.width, codedHeight: meta.height, ...(meta.description && { description: meta.description }) } } : undefined,
			);
			first = false;
		}
	}
	await output.finalize();
	return new Uint8Array((output.target as BufferTarget).buffer!);
}

