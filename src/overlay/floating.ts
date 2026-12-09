import { animate, useMotionValue, useReducedMotion } from "motion/react";
import { useEffect, useRef, type HTMLAttributes, type RefObject } from "react";

// Keep positions through panel unmounts, including collapse/expand, for this overlay session.
const positions = new Map<string, { x: number; y: number }>();

/** Shared direct-pointer positioning for our panels and Excalidraw's native chrome. */
export function useFloating(ref: RefObject<HTMLElement | null>, key: string, native = false) {
	const x = useMotionValue(positions.get(key)?.x ?? 0), y = useMotionValue(positions.get(key)?.y ?? 0);
	const reduce = useReducedMotion();
	const gesture = useRef<{ pointer: number; capture: HTMLElement; px: number; py: number; x: number; y: number } | null>(null);
	const moved = useRef(false);
	const settle = (snap = false, smooth = false) => {
		const node = ref.current;
		if (!node?.offsetWidth) return;
		const r = node.getBoundingClientRect();
		const maxX = Math.max(8, innerWidth - r.width - 8), maxY = Math.max(8, innerHeight - r.height - 8);
		const left = snap && r.left < 32 ? 8 : snap && innerWidth - r.right < 32 ? maxX : Math.max(8, Math.min(maxX, r.left));
		const top = snap && r.top < 32 ? 8 : snap && innerHeight - r.bottom < 32 ? maxY : Math.max(8, Math.min(maxY, r.top));
		const next = { x: x.get() + left - r.left, y: y.get() + top - r.top };
		positions.set(key, next);
		x.stop(); y.stop();
		if (smooth && !reduce) {
			animate(x, next.x, { type: "spring", stiffness: 520, damping: 40 });
			animate(y, next.y, { type: "spring", stiffness: 520, damping: 40 });
		} else { x.set(next.x); y.set(next.y); }
	};
	useEffect(() => {
		const node = ref.current;
		if (!node) return;
		const paint = () => { node.style.translate = `${x.get()}px ${y.get()}px`; };
		const offX = native ? x.on("change", paint) : () => {}, offY = native ? y.on("change", paint) : () => {};
		if (native) paint();
		const clamp = () => { if (!gesture.current) settle(); };
		const observer = new ResizeObserver(clamp); observer.observe(node);
		addEventListener("resize", clamp);
		return () => { observer.disconnect(); removeEventListener("resize", clamp); offX(); offY(); x.stop(); y.stop(); };
	}, [ref, key, native]);
	const finish: HTMLAttributes<HTMLElement>["onPointerUp"] = (event) => {
		if (gesture.current?.pointer !== event.pointerId) return;
		const capture = gesture.current.capture; gesture.current = null;
		if (capture.hasPointerCapture(event.pointerId)) capture.releasePointerCapture(event.pointerId);
		settle(true, true);
	};
	const handle: Pick<HTMLAttributes<HTMLElement>, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onLostPointerCapture" | "onClickCapture" | "onKeyDown" | "onDoubleClick"> = {
		onPointerDown: (event) => {
			if (!event.isPrimary || event.button !== 0) return;
			x.stop(); y.stop(); moved.current = false;
			const capture = (event.target as Element).closest<HTMLElement>("button") ?? event.currentTarget;
			gesture.current = { pointer: event.pointerId, capture, px: event.clientX, py: event.clientY, x: x.get(), y: y.get() };
			capture.setPointerCapture(event.pointerId); event.stopPropagation();
		},
		onPointerMove: (event) => {
			const g = gesture.current; if (!g || g.pointer !== event.pointerId) return;
			const dx = event.clientX - g.px, dy = event.clientY - g.py;
			if (Math.abs(dx) + Math.abs(dy) > 3) moved.current = true;
			x.set(g.x + dx); y.set(g.y + dy); event.stopPropagation();
		},
		onPointerUp: finish, onPointerCancel: finish,
		onLostPointerCapture: () => { if (gesture.current) { gesture.current = null; settle(true); } },
		onClickCapture: (event) => { if (moved.current && event.detail > 0) { event.preventDefault(); event.stopPropagation(); } },
		onKeyDown: (event) => {
			if (!event.key.startsWith("Arrow")) return;
			const step = event.shiftKey ? 32 : 8;
			x.stop(); y.stop();
			x.set(x.get() + (event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0));
			y.set(y.get() + (event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0));
			settle(); event.preventDefault(); event.stopPropagation();
		},
		onDoubleClick: () => { x.stop(); y.stop(); x.set(0); y.set(0); settle(); },
	};
	return { x, y, handle };
}

export const moveHint = "Drag to move. Arrow keys move 8 px; Shift moves 32 px. Double-click to reset.";
