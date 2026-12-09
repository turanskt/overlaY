import { Reorder, useDragControls } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import type { Layer, PageDoc, RecordingMeta } from "../db";
import type { Fps } from "./App";
import { Icon } from "./icons";
import { Panel, Tool } from "./Panel";

type Actions = {
	select: (id: string) => void; add: () => void; rename: (id: string, name: string) => void;
	annotate: (id: string) => void; toggle: (id: string) => void;
	move: (id: string, to: number) => void; reorder: (layers: Layer[]) => void;
	remove: (id: string) => void; play: (id: string) => void;
	dropRecording: (id: string) => void;
};
export const FPS: Fps[] = [10, 25, 60];
export function FpsChoice({ fps, setFps }: { fps: Fps; setFps: (fps: Fps) => void }) {
	return <div className="segmented" role="group" aria-label="Frames per second">{FPS.map((value) =>
		<button key={value} type="button" aria-pressed={fps === value} title={`${value} frames per second`} className={fps === value ? "on" : ""} onClick={() => setFps(value)}>{value}</button>)}</div>;
}
export const duration = (meta: RecordingMeta) => {
	const seconds = meta.frames / meta.fps;
	return seconds < 60 ? `${seconds.toFixed(1)} s` : `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
};
export function Rail(props: { doc: PageDoc; recordings: Record<string, RecordingMeta>; busy: boolean; actions: Actions; newLayerShortcut: string }) {
	const { doc, actions } = props;
	const [folded, setFolded] = useState(false);
	return <Panel className={`rail${folded ? " folded" : ""}`} label="Layers">
		<div inert={props.busy || undefined} className="rail-content">
			<header className="rail-head"><Tool icon="layers" label={folded ? "Expand layers" : "Fold layers"} active={!folded} onClick={() => setFolded(!folded)} /><span className="count">{doc.layers.length}</span><span className="spacer" /><Tool icon="plus" label="New layer" shortcut={props.newLayerShortcut} onClick={actions.add} /></header>
			{!folded && <>
				{!doc.layers.length ? <div className="empty"><p>Draw or annotate to start a layer.</p></div> : <Reorder.Group as="ol" axis="y" values={doc.layers} onReorder={actions.reorder} className="layers">
					{doc.layers.map((layer, index) => <Row key={layer.id} layer={layer} active={layer.id === doc.active} hasRecording={!!(layer.recording && props.recordings[layer.recording])} actions={actions} onMove={(step) => actions.move(layer.id, index + step)} />)}
				</Reorder.Group>}
			</>}
		</div>
	</Panel>;
}
function Row({ layer, active, hasRecording, actions, onMove }: { layer: Layer; active: boolean; hasRecording: boolean; actions: Actions; onMove: (step: number) => void }) {
	const [editing, setEditing] = useState(false);
	const input = useRef<HTMLInputElement>(null);
	const menu = useRef<HTMLDivElement>(null);
	const menuId = useId();
	const placeMenu = (x: number, y: number, fromEnd = false) => {
		if (!menu.current) return;
		const top = Math.max(8, Math.min(innerHeight - (hasRecording ? 242 : 178) - 8, y));
		menu.current.style.left = `${Math.max(8, Math.min(innerWidth - 184, x))}px`;
		menu.current.style.top = `${top}px`;
		menu.current.style.transformOrigin = `${top < y ? "bottom" : "top"} ${fromEnd ? "right" : "left"}`;
	};
	const controls = useDragControls();
	useEffect(() => { if (editing) input.current?.select(); }, [editing]);
	return <Reorder.Item as="li" value={layer} dragListener={false} dragControls={controls} className={`layer${active ? " active" : ""}${layer.hidden ? " hidden" : ""}`} onContextMenu={(event) => {
		event.preventDefault(); if (!menu.current) return;
		placeMenu(event.clientX, event.clientY);
		menu.current.showPopover();
		menu.current.querySelector<HTMLButtonElement>("button")?.focus();
	}}>
		<button type="button" className="grip" aria-label={`Reorder ${layer.name}. Alt and arrow keys move the layer.`} onPointerDown={(event) => controls.start(event)} onKeyDown={(event) => {
			if (event.altKey && ["ArrowUp", "ArrowDown"].includes(event.key)) { event.preventDefault(); onMove(event.key === "ArrowUp" ? -1 : 1); }
		}}><Icon name="grip" /></button>
		{editing ? <input ref={input} className="rename" defaultValue={layer.name} aria-label="Layer name" onBlur={(event) => { actions.rename(layer.id, event.currentTarget.value); setEditing(false); }} onKeyDown={(event) => {
			event.stopPropagation(); if (event.nativeEvent.isComposing) return; if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") setEditing(false);
		}} /> : <button type="button" className="layer-name" aria-current={active || undefined} title="Select · double-click to rename" onClick={() => actions.select(layer.id)} onDoubleClick={() => setEditing(true)} onKeyDown={(event) => {
			if (event.key === "F2") setEditing(true);
			if (event.altKey && ["ArrowUp", "ArrowDown"].includes(event.key)) { event.preventDefault(); onMove(event.key === "ArrowUp" ? -1 : 1); }
		}}><span className="name">{layer.name}</span><span className="meta">{hasRecording && <Icon name="film" size={12} />}{(layer.target || layer.comment) && <Icon name="note" size={12} />}{layer.elements.length || ""}</span></button>}
		<Tool icon={layer.hidden ? "eyeOff" : "eye"} label={`${layer.hidden ? "Show" : "Hide"} ${layer.name}`} onClick={() => actions.toggle(layer.id)} />
		<Tool icon="more" label={`Actions for ${layer.name}`} popoverTarget={menuId} onClick={(event) => { const r = event.currentTarget.getBoundingClientRect(); placeMenu(r.right - 176, r.bottom + 8, true); }} />
		<div id={menuId} ref={menu} popover="auto" role="group" className="context-menu" aria-label={`${layer.name} actions`}>
			<button type="button" onClick={() => { menu.current?.hidePopover(); setEditing(true); }}>Rename <kbd>F2</kbd></button>
			<button type="button" onClick={() => { menu.current?.hidePopover(); onMove(-1); }}>Move up</button>
			<button type="button" onClick={() => { menu.current?.hidePopover(); onMove(1); }}>Move down</button>
			<button type="button" onClick={() => { menu.current?.hidePopover(); actions.annotate(layer.id); }}>{layer.target || layer.comment ? "Edit annotation" : "Annotate component"}</button>
			{hasRecording && <><button type="button" onClick={() => { menu.current?.hidePopover(); actions.play(layer.id); }}>Review recording</button><button type="button" className="danger" onClick={() => { menu.current?.hidePopover(); actions.dropRecording(layer.id); }}>Delete recording</button></>}
			<button type="button" className="danger" onClick={() => { menu.current?.hidePopover(); actions.remove(layer.id); }}>Delete layer</button>
		</div>
	</Reorder.Item>;
}
