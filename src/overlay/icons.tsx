// 16 px line icons, drawn on one grid with one stroke width.
const paths = {
	plus: "M8 3.5v9M3.5 8h9",
	keyboard: "M2 4h12v8H2Z M4 6h.01 M6.5 6h.01 M9 6h.01 M11.5 6h.01 M4 8h.01 M6.5 8h.01 M9 8h.01 M11.5 8h.01 M5.5 10h5",
	hand: "M5 8V4a1 1 0 0 1 2 0v3-4a1 1 0 0 1 2 0v4-3a1 1 0 0 1 2 0v4-2a1 1 0 0 1 2 0v4c0 3-2 4-4 4H7l-4-4a1 1 0 0 1 1-1l1 1Z",
	select: "M3 2.5l9 5-4 1-2 4-3-10Z",
	pen: "M3 12.5l1-4 7-7 3 3-7 7-4 1Z M9 3.5l3 3",
	box: "M3 3h10v10H3Z",
	ellipse: "M13 8a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z",
	arrow: "M3 13 13 3 M7 3h6v6",
	text: "M3 3h10 M8 3v10 M6 13h4",
	eraser: "M2 9l6-6 5 5-5 5H6L2 9Z M5 6l5 5 M8 13h6",
	crop: "M3 1v12h12 M1 3h12v12",
	viewport: "M2 6V2h4 M10 2h4v4 M14 10v4h-4 M6 14H2v-4",
	stop: "M4 4h8v8H4Z",
	marker: "M4 13V3h8l-2 3 2 3H4",
	layers: "M8 2 14 5 8 8 2 5 8 2Z M2 8l6 3 6-3 M2 11l6 3 6-3",
	fold: "M3 6l5 5 5-5",
	collapse: "M2 5h3V2 M5 5 2 2 M11 2v3h3 M11 5l3-3 M2 11h3v3 M5 11l-3 3 M11 14v-3h3 M11 11l3 3",
	expand: "M2 6V2h4 M2 2l4 4 M10 2h4v4 M14 2l-4 4 M2 10v4h4 M2 14l4-4 M10 14h4v-4 M14 14l-4-4",
	check: "M3 8.5 6.5 12 13 4",
	undo: "M6 3 2 7l4 4 M2 7h6a4 4 0 0 1 4 4",
	redo: "M10 3l4 4-4 4 M14 7H8a4 4 0 0 0-4 4",
	pin: "M8 14V8 M4 8h8L10 5V2H6v3L4 8Z",
	inspect: "M3 3h10v10H3Z M8 5v6 M5 8h6",
	record: "M12.5 8a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Z",
	eye: "M1.75 8S4 3.75 8 3.75 14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8Z M8 9.75a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z",
	eyeOff: "M2.5 2.5l11 11 M6.4 4.05A6.6 6.6 0 0 1 8 3.75C12 3.75 14.25 8 14.25 8a11.7 11.7 0 0 1-1.6 2.2 M10.6 11.65A6 6 0 0 1 8 12.25C4 12.25 1.75 8 1.75 8a11.6 11.6 0 0 1 2.4-2.85",
	trash: "M2.75 4.25h10.5 M6.25 4.25V2.75h3.5v1.5 M4 4.25l.6 9h6.8l.6-9",
	play: "M5 3.25v9.5L12.5 8 5 3.25Z",
	pause: "M5.25 3.5v9 M10.75 3.5v9",
	download: "M8 2.5v8 M4.75 7.5 8 10.75 11.25 7.5 M3 13.25h10",
	close: "M4 4l8 8 M12 4l-8 8",
	more: "M3.5 8h.01 M8 8h.01 M12.5 8h.01",
	film: "M2.75 3.25h10.5v9.5H2.75z M5.25 3.25v9.5 M10.75 3.25v9.5",
	left: "M10 3.5 5.5 8l4.5 4.5",
	right: "M6 3.5l4.5 4.5L6 12.5",
	grip: "M6 4h.01 M10 4h.01 M6 8h.01 M10 8h.01 M6 12h.01 M10 12h.01",
	span: "M2.75 4v8 M13.25 4v8 M2.75 8h10.5",
	note: "M3 2.75h10v7.5H8.5L5.5 13v-2.75H3z",
};

export type IconName = keyof typeof paths;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
	return (
		<svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={name === "grip" ? 2.5 : 1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			<path d={paths[name]} />
		</svg>
	);
}

export function Dot() {
	return (
		<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
			<circle cx="8" cy="8" r="4.5" fill="currentColor" />
		</svg>
	);
}
