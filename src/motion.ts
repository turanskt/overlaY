// Measures what moves on the page while a recording runs: every animation and transition, every frame the page
// painted late, and every input with the element it hit. Times are wall-clock milliseconds (epoch), the clock the
// recorder uses too, so the two line up.
import { selectorOf } from "./dom";

export type Animated = {
	kind: "transition" | "css-animation" | "web-animation";
	name: string;
	target: string;
	/** Each animated property with its first and last keyframe values. */
	properties: Record<string, [string, string]>;
	duration: number;
	delay: number;
	easing: string;
	iterations: number;
	start: number;
	end?: number;
	cancelled?: boolean;
};
export type LateFrame = { at: number; gap: number };
export type LongFrame = { at: number; duration: number; blocking: number; scripts: string[] };
export type Input = { at: number; kind: string; target?: string; key?: string; x?: number; y?: number; scrollY?: number };
export type MotionLog = {
	startedAt: number;
	endedAt: number;
	frames: number;
	late: LateFrame[];
	long: LongFrame[];
	animations: Animated[];
	inputs: Input[];
};

const now = () => performance.timeOrigin + performance.now();

export class Motion {
	private seen = new WeakMap<Animation, Animated>();
	private log: MotionLog;
	private running = false;
	private observer?: PerformanceObserver;
	private last = 0;
	private lastWheel = 0;
	private lastScroll = 0;
	private intervals: number[] = [];
	private listeners: [string, EventListener][] = [];

	constructor(
		readonly recording: string,
		private readonly ignore?: Element,
	) {
		this.log = { startedAt: 0, endedAt: 0, frames: 0, late: [], long: [], animations: [], inputs: [] };
	}

	start() {
		this.running = true;
		this.log.startedAt = now();
		const frame = (time: number) => {
			if (!this.running) return;
			const at = performance.timeOrigin + time;
			if (this.last) {
				const gap = at - this.last;
				// Estimate the display cadence instead of treating 120 Hz as 60 Hz.
				if (gap < 25) { this.intervals.push(gap); if (this.intervals.length > 60) this.intervals.shift(); }
				const sorted = [...this.intervals].sort((a, b) => a - b);
				const cadence = sorted[Math.floor(sorted.length / 2)] ?? 1000 / 60;
				if (gap > cadence * 1.5) this.log.late.push({ at: Math.round(this.last), gap: Math.round(gap) });
			}
			this.last = at;
			this.log.frames++;
			this.sample();
			requestAnimationFrame(frame);
		};
		requestAnimationFrame(frame);
		try {
			this.observer = new PerformanceObserver((list) => {
				for (const entry of list.getEntries() as (PerformanceEntry & { blockingDuration?: number; scripts?: { sourceURL?: string; invoker?: string; duration: number }[] })[]) {
					this.log.long.push({
						at: Math.round(performance.timeOrigin + entry.startTime),
						duration: Math.round(entry.duration),
						blocking: Math.round(entry.blockingDuration ?? 0),
						scripts: (entry.scripts ?? [])
							.sort((a, b) => b.duration - a.duration)
							.slice(0, 3)
							.map((script) => `${script.invoker ?? "?"} ${Math.round(script.duration)}ms ${script.sourceURL ?? ""}`.trim()),
					});
				}
			});
			this.observer.observe({ type: "long-animation-frame" });
		} catch {
			// Older browsers have no long animation frames; the late frames above still tell.
		}
		const on = (kind: string, handler: (event: Event) => void) => {
			const listener: EventListener = (event) => {
				if (this.ignore && event.composedPath().includes(this.ignore)) return;
				handler(event);
			};
			addEventListener(kind, listener, { capture: true, passive: true });
			this.listeners.push([kind, listener]);
		};
		const target = (event: Event) => (event.target instanceof Element ? selectorOf(event.target) : undefined);
		for (const kind of ["pointerdown", "pointerup", "click", "dblclick"]) {
			on(kind, (event) => {
				const pointer = event as PointerEvent;
				this.log.inputs.push({ at: Math.round(now()), kind, target: target(event), x: Math.round(pointer.clientX), y: Math.round(pointer.clientY) });
			});
		}
		on("keydown", (event) => {
			const key = (event as KeyboardEvent).key;
			this.log.inputs.push({ at: Math.round(now()), kind: "keydown", key: key.length === 1 ? "character" : key, target: target(event) });
		});
		on("wheel", (event) => {
			if (now() - this.lastWheel < 150) return;
			this.lastWheel = now();
			this.log.inputs.push({ at: Math.round(now()), kind: "wheel", target: target(event) });
		});
		on("scroll", (event) => {
			if (now() - this.lastScroll < 150) return;
			this.lastScroll = now();
			const element = event.target instanceof Element ? event.target : document.scrollingElement;
			this.log.inputs.push({ at: Math.round(now()), kind: "scroll", target: target(event) ?? "window", scrollY: Math.round(element?.scrollTop ?? scrollY) });
		});
	}

	/** Each frame, picks up the animations that started since the previous one. */
	private sample() {
		for (const animation of document.getAnimations()) {
			if (this.seen.has(animation)) continue;
			const effect = animation.effect as KeyframeEffect | null;
			const element = effect?.target ?? null;
			if (!effect || !element || element === this.ignore) continue;
			const timing = effect.getComputedTiming();
			const keyframes = effect.getKeyframes();
			const properties: Record<string, [string, string]> = {};
			const first = keyframes[0] ?? {};
			const last = keyframes[keyframes.length - 1] ?? {};
			for (const name of Object.keys(first)) {
				if (["offset", "computedOffset", "easing", "composite"].includes(name)) continue;
				properties[name] = [String(first[name] ?? ""), String(last[name] ?? "")];
			}
			const kind = "transitionProperty" in animation ? "transition" : "animationName" in animation ? "css-animation" : "web-animation";
			const name =
				(animation as Animation & { transitionProperty?: string }).transitionProperty ??
				(animation as Animation & { animationName?: string }).animationName ??
				(animation.id || "animation");
			const entry: Animated = {
				kind,
				name,
				target: selectorOf(element),
				properties,
				duration: Math.round(Number(timing.duration) || 0),
				delay: Math.round(timing.delay ?? 0),
				easing: effect.getTiming().easing ?? "linear",
				iterations: Number(timing.iterations) || 1,
				start: Math.round(now()),
			};
			this.seen.set(animation, entry);
			this.log.animations.push(entry);
			animation.finished.then(
				() => (entry.end = Math.round(now())),
				() => {
					entry.end = Math.round(now());
					entry.cancelled = true;
				},
			);
		}
	}

	snapshot(): MotionLog { return structuredClone({ ...this.log, endedAt: now() }); }

	finish(): MotionLog {
		this.running = false;
		this.observer?.disconnect();
		for (const [kind, listener] of this.listeners) removeEventListener(kind, listener, { capture: true });
		this.log.endedAt = now();
		return this.log;
	}
}
