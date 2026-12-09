// The overlay's line to the content script in the page, over a private MessageChannel the page cannot read.
import type { Ask, ToOverlay } from "../protocol";

type Event = Exclude<ToOverlay, { type: "reply" }>;

export class Bridge {
	private next = 1;
	private waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
	private listeners = new Set<(event: Event) => void>();
	private backlog: Event[] = [];

	constructor(private readonly port: MessagePort) {
		port.onmessage = (message) => {
			const data = message.data as ToOverlay;
			if (data.type === "reply") {
				const waiter = this.waiting.get(data.id);
				this.waiting.delete(data.id);
				if (data.error) waiter?.reject(new Error(data.error));
				else waiter?.resolve(data.value);
				return;
			}
			if (!this.listeners.size) this.backlog.push(data);
			for (const listener of this.listeners) listener(data);
		};
	}

	ask<T = unknown>(message: Ask): Promise<T> {
		const id = this.next++;
		return new Promise<T>((resolve, reject) => {
			const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error("The page bridge did not answer.")); }, message.type === "recordStop" ? 120_000 : 30_000);
			this.waiting.set(id, { resolve: (value) => { clearTimeout(timer); resolve(value as T); }, reject: (error) => { clearTimeout(timer); reject(error); } });
			this.port.postMessage({ ...message, id });
		});
	}

	/** Listens to the page; events that came before the first listener are replayed to it. */
	on(listener: (event: Event) => void): () => void {
		this.listeners.add(listener);
		const backlog = this.backlog;
		this.backlog = [];
		for (const event of backlog) listener(event);
		return () => this.listeners.delete(listener);
	}
}

export function connect(): Promise<Bridge> {
	return new Promise((resolve) => {
		const hello = (event: MessageEvent) => {
			if (event.source !== window.parent || event.data?.type !== "overlai:hello" || !event.ports[0]) return;
			removeEventListener("message", hello);
			resolve(new Bridge(event.ports[0]));
		};
		addEventListener("message", hello);
	});
}
