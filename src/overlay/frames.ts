// Decodes recorded frames. Every frame is one chunk and every fps-th chunk is a key frame, so frame n is reached by
// decoding from the key frame before it.
import { chunks, type RecordingMeta } from "../db";

/** Calls onFrame for each frame from `from` to `to` in order; the frame is closed after onFrame resolves. */
export async function decodeRange(meta: RecordingMeta, from: number, to: number, onFrame: (index: number, frame: VideoFrame) => unknown, signal?: AbortSignal) {
	to = Math.min(to, meta.frames - 1);
	const queue: VideoFrame[] = [];
	let wake: (() => void) | null = null;
	let failure: Error | undefined;
	const nudge = () => {
		const resolve = wake;
		wake = null;
		resolve?.();
	};
	const decoder = new VideoDecoder({
		output: (frame) => {
			queue.push(frame);
			nudge();
		},
		error: (error) => {
			failure = error;
			nudge();
		},
	});
	decoder.addEventListener("dequeue", nudge);
	signal?.addEventListener("abort", nudge);
	decoder.configure({
		codec: meta.codec,
		codedWidth: meta.width,
		codedHeight: meta.height,
		...(meta.description && { description: meta.description }),
		optimizeForLatency: true,
	});
	const key = Math.floor(from / meta.fps) * meta.fps;
	let next = key;
	const drain = async () => {
		while (queue.length) {
			const frame = queue.shift()!;
			const index = next++;
			try {
				if (index >= from && index <= to && !signal?.aborted) await onFrame(index, frame);
			} finally {
				frame.close();
			}
		}
	};
	try {
		let fed = key;
		while (fed <= to && !signal?.aborted) {
			const batch = await chunks(meta.id, fed, Math.min(to, fed + 29));
			if (!batch.length) break;
			for (const chunk of batch) {
				if (signal?.aborted) break;
				decoder.decode(new EncodedVideoChunk({ type: chunk.key ? "key" : "delta", timestamp: chunk.timestamp, data: chunk.data }));
				fed = chunk.index + 1;
				await drain();
				while (decoder.decodeQueueSize > 4 && !failure && !signal?.aborted) {
					await new Promise<void>((resolve) => (wake = resolve));
					await drain();
				}
				if (failure) throw failure;
			}
		}
		if (!signal?.aborted) {
			await decoder.flush();
			await drain();
		}
	} finally {
		signal?.removeEventListener("abort", nudge);
		for (const frame of queue) frame.close();
		if (decoder.state !== "closed") decoder.close();
	}
}

/** One decoder and a bounded LRU, shared by seeks and playback. Callers own returned clones. */
export class FrameReader {
	private cache = new Map<number, VideoFrame>();
	private decoder: VideoDecoder;
	private lane = Promise.resolve();
	private failure?: Error;
	private disposed = false;
	private limit: number;
	private wanted = -1;
	private result?: VideoFrame;
	constructor(private meta: RecordingMeta) {
		// At most 64 MiB of decoded surfaces, or two seconds, whichever is smaller.
		this.limit = Math.max(2, Math.min(meta.fps * 2, Math.floor(64 * 1024 * 1024 / (meta.width * meta.height * 4))));
		this.decoder = new VideoDecoder({ output: (frame) => {
			const index = Math.round(frame.timestamp * meta.fps / 1_000_000);
			if (this.disposed) { frame.close(); return; }
			if (index === this.wanted) { this.result?.close(); this.result = frame.clone(); }
			this.cache.get(index)?.close(); this.cache.delete(index); this.cache.set(index, frame);
			while (this.cache.size > this.limit) { const first = this.cache.keys().next().value!; this.cache.get(first)!.close(); this.cache.delete(first); }
		}, error: (error) => { this.failure = error; } });
		this.configure();
	}
	private configure() {
		this.decoder.configure({ codec: this.meta.codec, codedWidth: this.meta.width, codedHeight: this.meta.height, ...(this.meta.description && { description: this.meta.description }) });
	}
	get(index: number): Promise<VideoFrame> {
		const read = async () => {
			if (this.disposed) throw new Error("Frame reader is closed.");
			const cached = this.cache.get(index);
			if (cached) { this.cache.delete(index); this.cache.set(index, cached); return cached.clone(); }
			this.failure = undefined; this.wanted = index; this.result?.close(); this.result = undefined;
			this.decoder.reset(); this.configure();
			const key = Math.floor(index / this.meta.fps) * this.meta.fps;
			const to = Math.min(this.meta.frames - 1, index + Math.min(this.limit - 1, this.meta.fps));
			for (let from = key; from <= to; from += 30) {
				for (const chunk of await chunks(this.meta.id, from, Math.min(to, from + 29))) {
					if (this.disposed) throw new Error("Frame reader is closed.");
					this.decoder.decode(new EncodedVideoChunk({ type: chunk.key ? "key" : "delta", timestamp: chunk.timestamp, data: chunk.data }));
				}
			}
			await this.decoder.flush();
			if (this.failure) throw this.failure;
			const result = this.result; this.result = undefined;
			if (!result) throw new Error(`Frame ${index} is missing from the recording.`);
			return result;
		};
		const job = this.lane.then(read); this.lane = job.then(() => {}, () => {}); return job;
	}
	close() {
		this.disposed = true; this.result?.close(); this.result = undefined;
		for (const frame of this.cache.values()) frame.close(); this.cache.clear();
		if (this.decoder.state !== "closed") this.decoder.close();
	}
}

/** The time of frame n as m:ss.t */
export function clock(seconds: number) {
	const minutes = Math.floor(seconds / 60);
	return `${minutes}:${(seconds - minutes * 60).toFixed(2).padStart(5, "0")}`;
}
