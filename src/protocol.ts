import type { MotionLog } from "./motion";
import type { ShortcutAction } from "./shortcuts";
export type Rect = { x: number; y: number; width: number; height: number };
export type Target = { selector: string; tag: string; role?: string; text?: string; rect: Rect; styles: Record<string, string>; /** Actual click, in page CSS pixels. Not the composer position. */ point?: { x: number; y: number } };
export type Page = { key: string; url: string; title: string };
export type RecordingOwner = { page: string; layer: string };
export type RecordingState = {
	state: "starting" | "recording" | "stopping";
	tab: number;
	id: string;
	owner: RecordingOwner;
	startedAt?: number;
};
export type ToOverlay =
	| { type: "page"; page: Page; scroll: { x: number; y: number }; viewport: { width: number; height: number; dpr: number } }
	| { type: "scroll"; x: number; y: number }
	| { type: "viewport"; width: number; height: number; dpr: number }
	| { type: "visible"; on: boolean }
	| { type: "shortcut"; action: ShortcutAction }
	| { type: "interaction"; on: boolean }
	| { type: "recordCommand" }
	| { type: "recordStopping" }
	| { type: "recordStats"; elapsed: number; late: number; markers: number }
	| { type: "stopped"; recording: string; owner: RecordingOwner; error?: string }
	| { type: "reply"; id: number; value?: unknown; error?: string };
export type Ask =
	| { type: "scrollTo"; x: number; y: number }
	| { type: "scrollBy"; x: number; y: number }
	| { type: "pick"; x: number; y: number }
	| { type: "lookup"; points: { x: number; y: number }[]; boxes: Rect[] }
	| { type: "chrome"; hidden: boolean; layersHidden?: boolean }
	| { type: "interact"; on: boolean }
	| { type: "capture" }
	| { type: "recordStart"; region: Rect | null; fps: 10 | 25 | 60; recording: string; owner: RecordingOwner }
	| { type: "recordHud"; rect: Rect | null }
	| { type: "recordMarker" }
	| { type: "recordStop" }
	| { type: "download"; url: string; filename: string };
export type FromOverlay = Ask & { id: number };
export type ToWorker =
	| { type: "pageInteraction"; on: boolean }
	| { type: "capture" }
	| { type: "download"; url: string; filename: string }
	| { type: "recordStart"; recording: string; fps: number; crop: Rect | null; viewport: { width: number; height: number; dpr: number }; owner: RecordingOwner }
	| { type: "recordStatus" }
	| { type: "recordLog"; recording: string; log: MotionLog }
	| { type: "recordMarker" }
	| { type: "recordStop"; log?: MotionLog; error?: string }
	| { type: "recordEnded"; recording: string; error?: string };
