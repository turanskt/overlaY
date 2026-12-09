// Records a tab at exactly the chosen frame rate. The tab's video arrives only when the page repaints; a clock
// takes the latest picture fps times a second (repeating it when nothing changed, and marking it so), crops it to
// the chosen box, and encodes it. Chunks go to IndexedDB as they come, so a recording has no length limit.
import { type Chunk, get, putChunks, put, removeRecording, type PageDoc, type RecordingMeta } from "./db";
import type { MotionLog } from "./motion";
import type { RecordingOwner, Rect } from "./protocol";

type Start = { type: "start"; streamId: string; recording: string; fps: number; crop: Rect | null; viewport: { width: number; height: number; dpr: number }; owner: RecordingOwner };

declare class MediaStreamTrackProcessor {
	constructor(init: { track: MediaStreamTrack });
	readable: ReadableStream<VideoFrame>;
}

let session: Session | undefined;

chrome.runtime.onMessage.addListener((message: { target?: string; type: string; log?: MotionLog; error?: string } & Partial<Start>, _sender, send) => {
	if (message.target !== "offscreen") return;
	(async () => {
		try {
			if (message.type === "start") {
				session = new Session(message as Start);
				send(await session.start());
			} else if (message.type === "stop") {
				if (message.log) session?.log(message.log);
				const result = await session?.stop(message.error);
				session = undefined;
				send(result ?? { frames: 0 });
			} else if (message.type === "log") {
				session?.log(message.log!);
				send({ ok: true });
			} else if (message.type === "marker") send(session?.marker());
		} catch (error) {
			session?.abort();
			session = undefined;
			send({ error: (error as Error).message });
		}
	})();
	return true;
});

const CODECS = ["avc1.640034", "avc1.4d0034", "avc1.42003e", "vp09.00.10.08"];
const now = () => performance.timeOrigin + performance.now();
const even = (value: number) => Math.max(2, Math.floor(value / 2) * 2);

class Session {
	private stream?: MediaStream;
	private latest?: VideoFrame;
	private sequence = 0;
	private emittedSequence = -1;
	private frames = 0;
	private startedAt = 0;
	private clock?: Worker;
	private encoder?: VideoEncoder;
	private pending: Chunk[] = [];
	private chunkIndex = 0;
	private stored = 0;
	private storageFailed = false;
	private fresh: number[] = [];
	private flushing = Promise.resolve();
	private meta?: RecordingMeta;
	private failure?: string;
	private reading = true;
	private markers: number[] = [];
	private ended = false;
	private visible!: { x: number; y: number; width: number; height: number };

	constructor(private readonly options: Start) {}

	async start() {
		const { viewport, fps } = this.options;
		this.stream = await navigator.mediaDevices.getUserMedia({
			audio: false,
			video: {
				// @ts-expect-error Chrome's tab capture constraints.
				mandatory: {
					chromeMediaSource: "tab",
					chromeMediaSourceId: this.options.streamId,
					maxWidth: Math.round(viewport.width * viewport.dpr),
					maxHeight: Math.round(viewport.height * viewport.dpr),
					maxFrameRate: 60,
				},
			},
		});
		const track = this.stream.getVideoTracks()[0];
		track.addEventListener("ended", () => this.end("The tab capture stream ended."));
		const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
		const first = await reader.read();
		if (!first.value) throw new Error("The tab gave no picture.");
		this.latest = first.value;
		void (async () => {
			try {
				while (this.reading) {
					const { value, done } = await reader.read();
					if (done || !value) { if (this.reading) this.end("The tab capture stream ended."); break; }
					if (!this.reading) { value.close(); break; }
					this.latest?.close();
					this.latest = value;
					this.sequence++;
				}
			} catch (error) { if (this.reading) this.end((error as Error).message); }
			finally { reader.releaseLock(); }
		})();

		// The box in video pixels: the video is the viewport scaled.
		const frame = this.latest;
		const scale = frame.displayWidth / viewport.width;
		const crop = this.options.crop ?? { x: 0, y: 0, width: viewport.width, height: viewport.height };
		// Offsets and sizes even: the encoder's pictures are made of 2 by 2 blocks.
		const x = Math.max(0, Math.floor((crop.x * scale) / 2) * 2);
		const y = Math.max(0, Math.floor((crop.y * scale) / 2) * 2);
		this.visible = {
			x,
			y,
			width: Math.min(even(crop.width * scale), even(frame.displayWidth - x)),
			height: Math.min(even(crop.height * scale), even(frame.displayHeight - y)),
		};
		const { width, height } = this.visible;
		const config = await this.configure(width, height, fps);
		this.meta = {
			id: this.options.recording,
			fps,
			width,
			height,
			codec: config.codec,
			startedAt: 0,
			frames: 0,
			fresh: new Uint8Array(),
			crop: this.options.crop,
			viewport,
			owner: this.options.owner,
		};

		this.startedAt = now();
		this.meta.startedAt = this.startedAt;
		this.clock = new Worker(chrome.runtime.getURL("tick.js"));
		this.clock.onmessage = () => this.tick();
		this.clock.postMessage({ every: Math.max(4, Math.floor(1000 / fps / 2)) });
		this.tick();
		return { startedAt: this.startedAt, width, height, codec: config.codec };
	}

	private async configure(width: number, height: number, fps: number) {
		const bitrate = Math.min(40_000_000, Math.max(2_000_000, Math.round(width * height * fps * 0.12)));
		for (const codec of CODECS) {
			const config: VideoEncoderConfig = {
				codec,
				width,
				height,
				framerate: fps,
				bitrate,
				latencyMode: "quality",
				...(codec.startsWith("avc") && { avc: { format: "avc" } }),
			};
			const { supported } = await VideoEncoder.isConfigSupported(config);
			if (!supported) continue;
			this.encoder = new VideoEncoder({
				output: (chunk, metadata) => {
					if (metadata?.decoderConfig?.description && this.meta && !this.meta.description) {
						const description = metadata.decoderConfig.description;
						this.meta.description = description instanceof ArrayBuffer ? description.slice(0) : new Uint8Array(description as ArrayBufferView as Uint8Array).slice().buffer;
					}
					const data = new ArrayBuffer(chunk.byteLength);
					chunk.copyTo(data);
					this.pending.push({ recording: this.options.recording, index: this.chunkIndex++, timestamp: chunk.timestamp, key: chunk.type === "key", data });
					if (this.pending.length >= 30) this.flush();
				},
				error: (error) => this.end(error.message),
			});
			this.encoder.configure(config);
			return config;
		}
		throw new Error("This browser cannot encode video at this size.");
	}

	/** Emits every frame that is due by now, so the count always matches the elapsed time. */
	private tick() {
		if (!this.encoder || !this.latest || this.failure) return;
		const due = Math.floor(((now() - this.startedAt) * this.options.fps) / 1000) + 1;
		if (this.encoder.encodeQueueSize > this.options.fps * 5 || due - this.frames > this.options.fps * 5) {
			this.end("The encoder could not keep up. Try a smaller region or lower frame rate.");
			return;
		}
		try { while (this.frames < due) this.emit(); }
		catch (error) { this.end((error as Error).message); }
	}

	private emit() {
		const { fps } = this.options;
		const frame = new VideoFrame(this.latest!, {
			visibleRect: this.visible,
			timestamp: Math.round((this.frames * 1_000_000) / fps),
			duration: Math.round(1_000_000 / fps),
		});
		this.fresh.push(this.sequence !== this.emittedSequence ? 1 : 0);
		this.emittedSequence = this.sequence;
		this.encoder!.encode(frame, { keyFrame: this.frames % fps === 0 });
		frame.close();
		this.frames++;
	}

	private flush() {
		const batch = this.pending;
		this.pending = [];
		this.flushing = this.flushing.then(async () => {
			if (this.storageFailed || !batch.length) return;
			await putChunks(batch); this.stored += batch.length;
		}).catch((error) => {
			this.storageFailed = true; this.end((error as Error).message);
		});
	}

	log(log: MotionLog) { if (this.meta) this.meta.motion = log; }
	marker() {
		const at = Math.max(0, (now() - this.startedAt) / 1000);
		this.markers.push(at);
		return { at, count: this.markers.length };
	}
	private end(error: string) {
		this.failure = error;
		if (this.ended || !this.reading) return;
		this.ended = true;
		void chrome.runtime.sendMessage({ type: "recordEnded", recording: this.options.recording, error });
	}

	async stop(error?: string) {
		this.tick();
		this.clock?.terminate();
		this.reading = false;
		await this.encoder?.flush().catch((error) => (this.failure = (error as Error).message));
		if (this.encoder?.state !== "closed") this.encoder?.close();
		this.flush();
		await this.flushing;
		this.latest?.close();
		for (const track of this.stream?.getTracks() ?? []) track.stop();
		const failure = this.failure ?? error;
		const meta: RecordingMeta = { ...this.meta!, frames: this.stored, fresh: Uint8Array.from(this.fresh.slice(0, this.stored)), markers: this.markers, ...(failure && { error: failure }) };
		await put("recordings", meta);
		// Durable ownership survives navigation and iframe destruction.
		const page = await get<PageDoc>("pages", this.options.owner.page);
		const layer = page?.layers.find((one) => one.id === this.options.owner.layer);
		if (page && layer && meta.frames) {
			const previous = layer.recording;
			const notes = this.markers.filter((at) => at < meta.frames / meta.fps).map((at) => ({ id: crypto.randomUUID(), at: Math.min(meta.frames - 1, Math.round(at * meta.fps)) / meta.fps, comment: "", elements: [] }));
			await put("pages", { ...page, layers: page.layers.map((one) => one.id === layer.id ? { ...one, recording: meta.id, trim: undefined, notes } : one), updated: Date.now() });
			if (previous && previous !== meta.id) await removeRecording(previous);
		}
		return { frames: meta.frames, startedAt: this.startedAt, ...(failure && { error: failure }) };
	}

	abort() {
		this.clock?.terminate();
		this.reading = false;
		try {
			this.encoder?.close();
		} catch {}
		this.latest?.close();
		for (const track of this.stream?.getTracks() ?? []) track.stop();
	}
}
