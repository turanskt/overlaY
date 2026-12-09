// Describes page elements so an agent can find and change them.
import type { Target } from "./protocol";

const STYLES = [
	"display", "position", "flex-direction", "align-items", "justify-content", "gap", "margin", "padding",
	"font-family", "font-size", "font-weight", "line-height", "letter-spacing", "color", "background-color",
	"border", "border-radius", "box-shadow", "opacity", "transform", "transition", "animation",
];
const QUIET = new Set(["none", "normal", "0px", "auto", "rgba(0, 0, 0, 0)", "static", "0s", "all 0s ease 0s", "1"]);

export function describe(element: Element | null): Target | undefined {
	if (!element) return undefined;
	const r = element.getBoundingClientRect();
	const style = getComputedStyle(element);
	const styles: Record<string, string> = {};
	for (const name of STYLES) {
		const value = style.getPropertyValue(name);
		if (value && !QUIET.has(value) && !value.startsWith("0px none") && value !== "none 0s ease 0s 1 normal none running") styles[name] = value;
	}
	if (styles["font-family"]) styles["font-family"] = styles["font-family"].split(",")[0];
	const text = (element as HTMLElement).innerText?.replace(/\s+/g, " ").trim();
	return {
		selector: selectorOf(element),
		tag: element.tagName.toLowerCase(),
		role: element.getAttribute("role") ?? element.getAttribute("aria-label") ?? undefined,
		text: text ? (text.length > 80 ? `${text.slice(0, 80)}…` : text) : undefined,
		rect: { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), width: Math.round(r.width), height: Math.round(r.height) },
		styles,
	};
}

/** A short selector that finds this element alone, built from ids, test ids, readable classes and positions. */
export function selectorOf(element: Element): string {
	const unique = (selector: string) => {
		try {
			return document.querySelectorAll(selector).length === 1;
		} catch {
			return false;
		}
	};
	const part = (one: Element) => {
		if (one.id && !/\d{3,}|^:/.test(one.id)) return `#${CSS.escape(one.id)}`;
		const test = one.getAttribute("data-testid");
		if (test) return `${one.tagName.toLowerCase()}[data-testid="${test}"]`;
		let text = one.tagName.toLowerCase();
		const classes = [...one.classList].filter((name) => !/\d{3,}|^css-|^_|__[a-z0-9]{5,}$/.test(name)).slice(0, 2);
		if (classes.length) text += classes.map((name) => `.${CSS.escape(name)}`).join("");
		const parent = one.parentElement;
		if (parent) {
			const same = [...parent.children].filter((child) => child.tagName === one.tagName);
			if (same.length > 1) text += `:nth-of-type(${same.indexOf(one) + 1})`;
		}
		return text;
	};
	const parts: string[] = [];
	for (let one: Element | null = element; one && one !== document.documentElement; one = one.parentElement) {
		parts.unshift(part(one));
		const selector = parts.join(" > ");
		if (parts[0].startsWith("#") || unique(selector)) return selector;
		if (parts.length >= 6) break;
	}
	return parts.join(" > ");
}
