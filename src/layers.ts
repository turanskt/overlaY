import type { Layer, PageDoc } from "./db";
export const uid = () => crypto.randomUUID().replaceAll("-", "").slice(0, 10);
const defaultName = /^Layer ([1-9]\d*)$/;
/** Explicitly custom names are never inferred as automatic, even if a user types "Layer 4". */
export function renumberLayers(layers: Layer[]): Layer[] {
	const prepared = layers.map((layer, index) => ({ ...layer,
		autoName: layer.autoName ?? defaultName.test(layer.name),
		nameOrder: layer.nameOrder ?? (Number(defaultName.exec(layer.name)?.[1]) || layers.length - index),
	}));
	const automatic = prepared.filter((layer) => layer.autoName).sort((a, b) => a.nameOrder - b.nameOrder);
	const names = new Map(automatic.map((layer, index) => [layer.id, `Layer ${index + 1}`]));
	return prepared.map((layer) => ({ ...layer, name: names.get(layer.id) ?? layer.name }));
}
export function newLayer(layers: Layer[] = []): Layer {
	return { id: uid(), name: `Layer ${layers.filter((one) => one.autoName ?? defaultName.test(one.name)).length + 1}`,
		autoName: true, nameOrder: Math.max(0, ...layers.map((one) => one.nameOrder ?? (Number(defaultName.exec(one.name)?.[1]) || 0))) + 1,
		comment: "", hidden: false, elements: [], notes: [] };
}
export function readyPage(doc: PageDoc): PageDoc {
	const layers = renumberLayers(doc.layers.length ? doc.layers : [newLayer()]);
	const active = layers.some((one) => one.id === doc.active) ? doc.active : layers[0].id;
	return { ...doc, layers: layers.map((one) => one.id === active ? { ...one, hidden: false } : one), active };
}
export const emptyLayer = (layer: Layer) => !layer.elements.length && !layer.comment && !layer.target && !layer.recording && !layer.notes.length;
