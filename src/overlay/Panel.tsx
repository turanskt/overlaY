import { motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, type ReactNode, type ButtonHTMLAttributes, type HTMLAttributes } from "react";
import { Icon, type IconName } from "./icons";
import { moveHint, useFloating } from "./floating";

export const timing = { open: .2, close: .12, ease: [.2, .8, .2, 1] as const };
const probe = document.createElement("span"); probe.popover = "hint";
const nativeHints = "interestForElement" in HTMLButtonElement.prototype && probe.popover === "hint" && CSS.supports("position-area", "block-end");

export function Tool({ icon, label, shortcut, active, disabled, onClick, ...props }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & { icon: IconName; label: string; shortcut?: string; active?: boolean }) {
	const id = useId();
	const hint = nativeHints;
	const text = `${label}${shortcut ? ` (${shortcut})` : ""}`;
	return <><button type="button" className={`icon-button${active ? " armed" : ""}`} aria-label={label} title={hint ? undefined : text} aria-pressed={active} aria-disabled={disabled || undefined}
		{...(hint ? { interestfor: id, "aria-describedby": shortcut ? id : undefined } : {})} {...props} onClick={(event) => { if (!disabled) onClick?.(event); }}><Icon name={icon} /></button>
		{hint && <span id={id} popover="hint" role="tooltip" className="tool-hint">{text}</span>}</>;
}

/** One tab stop. Native focusgroup when available, roving focus on Chrome 120+. */
export function Toolbar({ children, ...props }: HTMLAttributes<HTMLDivElement>) {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const bar = ref.current;
		if (!bar || "focusGroup" in HTMLElement.prototype) return;
		const items = () => Array.from(bar.querySelectorAll<HTMLElement>("button, input, select")).filter((item) => !item.closest("[popover]"));
		let current: HTMLElement | undefined;
		const sync = () => { const all = items(); if (!current || !all.includes(current)) current = all[0]; for (const item of all) item.tabIndex = item === current ? 0 : -1; };
		const focus = (event: FocusEvent) => { if (items().includes(event.target as HTMLElement)) { current = event.target as HTMLElement; sync(); } };
		const key = (event: KeyboardEvent) => {
			if ((event.target as Element).matches("input, select")) return;
			const rtl = getComputedStyle(bar).direction === "rtl";
			const step = event.key === "ArrowRight" ? (rtl ? -1 : 1) : event.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
			if (!step && event.key !== "Home" && event.key !== "End") return;
			const all = items(); if (!all.length) return;
			const at = event.key === "Home" ? 0 : event.key === "End" ? all.length - 1 : (all.indexOf(event.target as HTMLElement) + step + all.length) % all.length;
			event.preventDefault(); all[at].focus();
		};
		const observer = new MutationObserver(sync); observer.observe(bar, { childList: true, subtree: true });
		sync(); bar.addEventListener("focusin", focus); bar.addEventListener("keydown", key);
		return () => { observer.disconnect(); bar.removeEventListener("focusin", focus); bar.removeEventListener("keydown", key); };
	}, []);
	return <div {...props} ref={ref} role="toolbar" {...{ focusgroup: "toolbar wrap" }}>{children}</div>;
}

/** Pointer drag tracks 1:1. Release clamps and snaps; arrow keys also reposition panels. */
export function Panel({ children, className = "", label, toolbar = false, wholeHandle = false, origin }: { children: ReactNode; className?: string; label: string; toolbar?: boolean; wholeHandle?: boolean; origin?: { x: number; y: number } }) {
	const ref = useRef<HTMLDivElement>(null);
	const { x, y, handle } = useFloating(ref, className.split(" ")[0] || label);
	const reduce = useReducedMotion();
	return <motion.div ref={ref} className={`panel ${className}`} aria-label={label} style={{ x, y, ...(origin ? { left: origin.x, top: origin.y, right: "auto", bottom: "auto" } : {}) }} {...(wholeHandle ? handle : {})}
		initial={reduce ? false : { opacity: 0, scale: .98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: .98, transition: { duration: reduce ? 0 : timing.close, ease: timing.ease } }}
		transition={{ duration: reduce ? 0 : timing.open, ease: timing.ease }}>
		{!wholeHandle && <button type="button" className="panel-handle" aria-label={`Move ${label}`} title={moveHint} {...handle}><Icon name="grip" /></button>}
		{toolbar ? <Toolbar className="panel-tools" aria-label={label}>{children}</Toolbar> : children}
	</motion.div>;
}
