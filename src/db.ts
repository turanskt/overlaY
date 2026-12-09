// The extension's IndexedDB: layers per page, and recordings (their description and their encoded chunks).
import type { MotionLog } from "./motion";

export type Note = {
	id: string;
	/** Seconds from the start of the recording. */
	at: number;
	/** Set for a span. */
	end?: number;
	comment: string;
	/** Excalidraw elements drawn on the frame at `at`, in frame pixels. */
	elements: unknown[];
	/** Animation target captured when the span was made. */
	target?: string;
};

export type Layer = {
	id: string;
	name: string;
	/** False after an explicit rename, even when the name looks like a default. */
	autoName?: boolean;
	/** Creation order for automatic numbering, independent of rail reordering. */
	nameOrder?: number;
	comment: string;
	hidden: boolean;
	/** Excalidraw elements in page coordinates. */
	elements: unknown[];
	recording?: string;
	notes: Note[];
	/** Inclusive source-frame range. Non-destructive until export. */
	trim?: [number, number];
	target?: import("./protocol").Target;
};

export type PageDoc = { key: string; url: string; title: string; layers: Layer[]; active?: string; updated: number };

export type RecordingMeta = {
	id: string;
	fps: number;
	width: number;
	height: number;
	codec: string;
	description?: ArrayBuffer;
	/** Wall-clock time of frame 0. */
	startedAt: number;
	frames: number;
	/** One per frame: 1 when the page had painted a new picture since the previous frame. */
	fresh: Uint8Array;
	/** The recorded part of the viewport, CSS pixels; null for the whole page. */
	crop: { x: number; y: number; width: number; height: number } | null;
	viewport: { width: number; height: number; dpr: number };
	motion?: MotionLog;
	owner?: { page: string; layer: string };
	markers?: number[];
	error?: string;
};

export type Chunk = { recording: string; index: number; timestamp: number; key: boolean; data: ArrayBuffer };

let opened: Promise<IDBDatabase> | undefined;

export function db(): Promise<IDBDatabase> {
	opened ??= new Promise((resolve, reject) => {
		const request = indexedDB.open("overlai", 1);
		request.onupgradeneeded = () => {
			const base = request.result;
			base.createObjectStore("pages", { keyPath: "key" });
			base.createObjectStore("recordings", { keyPath: "id" });
			base.createObjectStore("chunks", { keyPath: ["recording", "index"] });
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
	return opened;
}

const done = (request: IDBRequest | IDBTransaction) =>
	new Promise<unknown>((resolve, reject) => {
		if (request instanceof IDBTransaction) {
			request.oncomplete = () => resolve(undefined);
			request.onerror = () => reject(request.error);
			request.onabort = () => reject(request.error);
		} else {
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		}
	});

export async function get<T>(store: "pages" | "recordings", key: string): Promise<T | undefined> {
	return (await done((await db()).transaction(store).objectStore(store).get(key))) as T | undefined;
}

export async function put(store: "pages" | "recordings", value: unknown): Promise<void> {
	const tx = (await db()).transaction(store, "readwrite");
	tx.objectStore(store).put(value);
	await done(tx);
}

export async function putChunks(chunks: Chunk[]): Promise<void> {
	if (!chunks.length) return;
	const tx = (await db()).transaction("chunks", "readwrite");
	for (const chunk of chunks) tx.objectStore("chunks").put(chunk);
	await done(tx);
}

/** Chunks `from` to `to` (inclusive) of a recording, in order. */
export async function chunks(recording: string, from = 0, to = Number.MAX_SAFE_INTEGER): Promise<Chunk[]> {
	const range = IDBKeyRange.bound([recording, from], [recording, to]);
	return (await done((await db()).transaction("chunks").objectStore("chunks").getAll(range))) as Chunk[];
}

export async function removeRecording(recording: string): Promise<void> {
	const tx = (await db()).transaction(["recordings", "chunks"], "readwrite");
	tx.objectStore("recordings").delete(recording);
	tx.objectStore("chunks").delete(IDBKeyRange.bound([recording, 0], [recording, Number.MAX_SAFE_INTEGER]));
	await done(tx);
}
