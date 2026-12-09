// A HUD must fit entirely outside the crop. Whole-viewport capture is shortcut-only.
import type { Rect } from "./protocol";
export function hudRect(region: Rect | null, viewport: { width: number; height: number }): Rect | null {
	if (!region) return null;
	const width = 400, height = 56, gap = 8;
	if (viewport.width < width + gap * 2) return null;
	const x = Math.max(gap, Math.min(viewport.width - width - gap, region.x + region.width / 2 - width / 2));
	if (region.y >= height + gap * 2) return { x, y: region.y - height - gap, width, height };
	if (viewport.height - region.y - region.height >= height + gap * 2) return { x, y: region.y + region.height + gap, width, height };
	if (region.x >= width + gap * 2) return { x: region.x - width - gap, y: Math.max(gap, Math.min(viewport.height - height - gap, region.y)), width, height };
	if (viewport.width - region.x - region.width >= width + gap * 2) return { x: region.x + region.width + gap, y: Math.max(gap, Math.min(viewport.height - height - gap, region.y)), width, height };
	return null;
}
