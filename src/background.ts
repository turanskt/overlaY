// Recording ownership lives in storage.session, not the ephemeral service worker.
import type { RecordingState, ToWorker } from "./protocol";

// Serialize resource transitions within this worker. The durable lock is storage.session.
let lane = Promise.resolve<unknown>(undefined);
const serial = <T>(run: () => Promise<T>): Promise<T> => {
	const next = lane.then(run, run);
	lane = next.catch(() => {});
	return next;
};
const state = async () => (await chrome.storage.session.get("recording")).recording as RecordingState | undefined;
const tell = async (tab: number, message: unknown) => { await chrome.tabs.sendMessage(tab, message).catch(() => {}); };

async function toggle(tab: chrome.tabs.Tab, record = false) {
	if (!tab.id) return;
	const current = await state();
	if (current?.tab === tab.id) {
		if (current.state === "recording") {
			// Ask for the final log first. If the page is gone, stop from the worker instead.
			const reply = await chrome.tabs.sendMessage(tab.id, { type: "stopRecording" }).catch(() => undefined);
			if (!reply?.ok) await serial(() => stopRecording());
		}
		return;
	}
	try { await chrome.tabs.sendMessage(tab.id, { type: record ? "recordCommand" : "toggle" }); }
	catch {
		await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
		await chrome.tabs.sendMessage(tab.id, { type: record ? "recordCommand" : "toggle" });
	}
}
chrome.action.onClicked.addListener((tab) => void toggle(tab));
chrome.commands.onCommand.addListener(async (command, tab) => {
	if (command === "record") {
		const active = tab ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
		if (active) await toggle(active, true);
	} else if (command === "interact") {
		const active = tab ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
		if (active?.id) await tell(active.id, { type: "interactCommand" });
	} else if (command === "marker") {
		const current = await state();
		if (current?.state === "recording") await handle({ type: "recordMarker" }, {});
	}
});
// Full navigation safely finalizes the recording. SPA navigation keeps recording normally.
chrome.tabs.onUpdated.addListener((tab, change) => {
	if (change.status === "loading") void serial(async () => {
		const current = await state();
		if (current?.tab === tab) await stopRecording(undefined, "Page navigated. The recording was saved up to this point.");
	});
});
chrome.tabs.onRemoved.addListener((tab) => void serial(async () => {
	if ((await state())?.tab === tab) await stopRecording(undefined, "The recorded tab was closed.");
}));

chrome.runtime.onMessage.addListener((message: ToWorker & { target?: string }, sender, send) => {
	if (message.target === "offscreen") return;
	const run = () => handle(message, sender);
	const result = ["recordStart", "recordStop", "recordEnded"].includes(message.type) ? serial(run) : run();
	void result.then(send, (error: Error) => send({ error: error.message }));
	return true;
});

async function handle(message: ToWorker, sender: chrome.runtime.MessageSender): Promise<unknown> {
	const tab = sender.tab;
	switch (message.type) {
		case "pageInteraction":
			if (tab?.id && (await state())?.tab !== tab.id) {
				await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#6965db" });
				await chrome.action.setBadgeText({ tabId: tab.id, text: message.on ? "PAGE" : "" });
			}
			return;
		case "capture":
			if (!tab) throw new Error("No tab to capture.");
			return { url: await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" }) };
		case "download":
			return { id: await chrome.downloads.download({ url: message.url, filename: message.filename, saveAs: false, conflictAction: "uniquify" }) };
		case "recordStatus": {
			const current = await state();
			const contexts = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] });
			if (current && !contexts.length) {
				await chrome.storage.session.remove("recording");
				await chrome.action.setBadgeText({ tabId: current.tab, text: "" });
			}
			const lastRecording = (await chrome.storage.session.get("lastRecording")).lastRecording as { tab: number; recording: string; owner: RecordingState["owner"]; error?: string } | undefined;
			return { recording: contexts.length ? current : undefined, last: lastRecording?.tab === tab?.id ? lastRecording : undefined };
		}
		case "recordStart": {
			if (!tab?.id) throw new Error("No tab to record.");
			if (await state()) throw new Error("Another recording is running. Stop it with the overlaY shortcut.");
			if (![10, 25, 60].includes(message.fps)) throw new Error("Invalid frame rate.");
			const lock: RecordingState = { state: "starting", tab: tab.id, id: message.recording, owner: message.owner };
			await chrome.storage.session.set({ recording: lock });
			try {
				const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }).catch((error: Error) => {
					if (/not been invoked/.test(error.message)) throw new Error("Use the overlaY toolbar button or browser recording shortcut on this tab to grant capture access, then press Record.");
					throw error;
				});
				await offscreen();
				const started = await chrome.runtime.sendMessage({ ...message, target: "offscreen", type: "start", streamId });
				if (!started || started.error) throw new Error(started?.error ?? "The recorder did not answer.");
				await chrome.storage.session.set({ recording: { ...lock, state: "recording", startedAt: started.startedAt } });
				await chrome.action.setBadgeBackgroundColor({ color: "#d92d20" });
				await chrome.action.setBadgeText({ tabId: tab.id, text: "REC" });
				return started;
			} catch (error) {
				await chrome.storage.session.remove("recording");
				await chrome.offscreen.closeDocument().catch(() => {});
				throw error;
			}
		}
		case "recordLog":
			if ((await state())?.id === message.recording) return chrome.runtime.sendMessage({ target: "offscreen", type: "log", log: message.log });
			return;
		case "recordMarker": {
			const current = await state();
			if (current?.state !== "recording") return;
			const result = await chrome.runtime.sendMessage({ target: "offscreen", type: "marker" });
			if (result) await tell(current.tab, { type: "recordMarked", count: result.count });
			return result;
		}
		case "recordStop":
			return stopRecording(message.log, message.error);
		case "recordEnded":
			if ((await state())?.id === message.recording) return stopRecording(undefined, message.error);
	}
}
async function stopRecording(log?: Extract<ToWorker, { type: "recordStop" }>["log"], error?: string) {
	const current = await state();
	if (!current || current.state === "stopping") return;
	await chrome.storage.session.set({ recording: { ...current, state: "stopping" } });
	await tell(current.tab, { type: "recordStopping", recording: current.id });
	let result: { error?: string; frames?: number } = {};
	try {
		result = await chrome.runtime.sendMessage({ target: "offscreen", type: "stop", log, error });
		if (!result) result = { error: "The recorder stopped without a reply." };
		await chrome.storage.session.set({ lastRecording: { tab: current.tab, recording: current.id, owner: current.owner, error: result.error ?? error } });
	} catch (failure) { result = { error: (failure as Error).message }; }
	finally {
		await chrome.storage.session.remove("recording");
		await chrome.action.setBadgeText({ tabId: current.tab, text: "" }).catch(() => {});
		await chrome.offscreen.closeDocument().catch(() => {});
	}
	await tell(current.tab, { type: "recordFinished", recording: current.id, owner: current.owner, error: result.error ?? error });
	return result;
}
async function offscreen() {
	if ((await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] })).length) return;
	await chrome.offscreen.createDocument({ url: "offscreen.html", reasons: [chrome.offscreen.Reason.USER_MEDIA], justification: "Records the tab the human chose to record." });
}
