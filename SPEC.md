# overlaY

A Chromium extension that lays a drawing canvas over any web app, so a human can mark what should change, layer by
layer, and hand an agent an export it can act on precisely. It never touches the app's code.

## Behaviour

- **Toggle**: the toolbar icon or `Alt+Shift+X` turns the overlay on or off for the tab. Off: the app is used as
  usual and layers are hidden. On: the canvas takes the mouse; the app shows through it.
- **Superkey**: held modifiers, default Option+Shift on Mac and Alt+Shift elsewhere. Configure it in the
  extension Keyboard settings (`Super+K`, dock button or browser extension options). Require at least two
  modifiers. Shared local bindings update immediately in open overlays and host scripts. Browser activation,
  record, marker and interaction bindings are separately controlled by Chromium through its shortcut editor;
  settings shows their actual assignments and links to that editor. Browser/system reserved keys take priority.
- **Page interaction**: `Super+I` or the hand tool explicitly hides the overlay and releases the page. It stays in
  page mode after keyup, blur or focus changes. Press the same shortcut to return to the current drawing tool.
  The extension badge says PAGE while interacting. Holding Space no longer releases the canvas.
- **Canvas**: Excalidraw (the library), transparent, at zoom 1, in page coordinates: a drawing stays on its spot of
  the page when the page scrolls (window scroll; inner scroll areas are not followed). Scrolling the wheel over the
  canvas scrolls the page.
- **Layers**: new/empty pages already have one visible, active Layer 1 saved locally. Pen is initially selected.
  Draw, annotate or record, then `Super+N` or New layer makes the next layer active without changing the chosen
  drawing tool. Each layer is one thing to change, with a name, comment, drawings and at most one recording.
  Other visible layers show faded and cannot be edited. Automatic names renumber consecutively after deletion,
  following creation order rather than rail order. Explicitly renamed names are untouched, including names like
  Layer 4. Deleting the last layer leaves a fresh active Layer 1. Undo restores the removed layer and numbering.
  Older layers infer automatic names from `Layer N`, since they lack explicit naming metadata.
- **Layer rail** (top right corner, like Photoshop): only the ordered layer list, with names, drawing counts and
  annotation/recording icons. Click: make active. Double click on the name: rename. Eye: hide or show. Drag: reorder.
  "New layer" adds one and makes it active. The row's actions menu provides rename, movement, annotation editing,
  recording review/deletion when present, and layer deletion with undo. No comment input or recording toolbar.
- **Dock and panels**: drawing tools, Excalidraw's native undo/redo, annotation, Record, Layers, Export and Collapse
  share one dock. The dock, style panel and layer rail are draggable. Collapse hides all drawing panels, leaving
  one draggable launcher without changing the canvas or current tool. Expand restores their session positions.
  Drag handles support arrow-key movement, Shift for larger steps and double click to reset. Panels stay on screen.
  Drawing shortcuts use the shared superkey: P Pen, V Select, B Rectangle, O Ellipse, A Arrow, T Text, E Erase,
  C Annotate, R Record/stop, M Marker, N New layer, I Page interaction, L Layers, H Collapse, D Export,
  K Keyboard settings, Z Undo and Y Redo. They work with dock buttons focused. Ordinary text editing is excluded
  and native review keys stay unchanged. Undo/redo activates Excalidraw's actual controls, not a separate history.
- **Component annotation**: the message tool highlights real host components on hover. Clicking opens a focused
  annotation editor beside the click, clamped to the viewport. Save or Ctrl/Command+Enter writes the comment,
  component selector/text/styles/page rectangle and the actual click in page CSS pixels. The editor's own position
  is not annotation data. Cancel/Escape creates no annotation. A second annotation gets a new layer rather than
  replacing an existing annotation. Existing annotations are edited from the layer's actions menu.
- **Saved per page**: layers are kept per origin and path, survive reloads, and follow in-app navigation (the
  layers of the new path appear).
- **Record** (on the dock, for the active layer):
  1. Choose the frame rate first: 10 (default), 25 or 60 frames per second. Recording runs at exactly that rate.
  2. Whole viewport is selected by default. Choose Region to pick a component or drag and adjust a capture box.
  3. Record. The canvas lets the mouse through; the human uses the app. No time limit.
  4. Stop with `Alt+Shift+R`, or the stop HUD when it fits entirely outside a regional crop. Whole-viewport
     recording has no on-page HUD. `Alt+Shift+M` marks a moment. Overlay controls must not enter the capture.
  While recording, the page's motion is measured: every CSS/Web animation and transition that runs (element,
  property, keyframes, duration, delay, easing, start), every frame the page painted late (long animation frames,
  gaps between animation frames), and every click, key and scroll with the element it hit.
- **Recording player**: the layer's recording plays with a timeline. Pause on a moment to draw on that frame and
  comment on it; mark a span (start and end) with a comment ("0.8s to 1.4s: choppy"). Done waits for local edits
  to persist before returning to drawing. Save failure keeps review open with an error. Source footage stays intact.
- **Export** (dock button): one zip in Downloads, `overlaY/<host>-<date-time>.zip`:
  - `index.md`: the page, then each layer in order: name, comment, its shapes and what each points at (the
    element under each arrow end, inside each box or stroke: selector, text, size and position, key styles), the
    explicit component annotation target and actual page-space click, the recording's notes and spans with times and frame numbers, and a summary of its motion and late frames.
  - `layers/NN-<name>/annotated.png` (the app with that layer drawn), `clean.png` (the app alone), `layer.json`.
  - `layers/NN-<name>/recording/`: `video.mp4`, `frames/` (every kept frame and annotated note frames),
    `motion.json`, `input.json`, `frames.json` (per frame: time and whether the page painted a new picture).
    Nondestructive inclusive trim re-encodes only kept frames. Video, frame images and note times start at zero;
    `source_frames` preserves the original range. Overlapping animations retain their actual timing.

## Branding and compatibility

Product name: **overlaY**. Package name: `overlay` (lowercase npm convention). Use the supplied
“Monochrome Shape Puzzle Icon.png” artwork for the extension and action icons at 16/32/48/128px, plus extension-page favicons. Preserve the
original artwork, including its alpha transparency. Export headings and download directory use `overlaY`.
Keep the `overlai` v1 database and internal bridge identifiers stable. Relocating an unpacked extension
to a new path changes its identity: back up all pages, recording metadata, binary chunks, settings and
command assignments first, restore to an empty new identity, and verify the copied content. Never remove
the old extension or delete original feedback without explicit permission. Browser bindings require manual
assignment. No compatibility symlink is requested.

## Build

- MV3. `background.js` (service worker): toggle, tab capture id, offscreen document, visible-tab screenshots,
  downloads. `content.js` (every page, idle until toggled): the overlay iframe, scroll sync, element lookup,
  motion and input measuring, the recording frame and stop button. `overlay.html` (extension page in a
  full-viewport transparent iframe): React, Excalidraw, the rail, the player. `offscreen.html`: capture and
  encoding. `options.html` is the browser-accessible keyboard settings page, sharing shortcut definitions with
  the host and overlay. `layers.ts` owns first-layer creation and automatic naming metadata.
- Recording: tab capture stream, frames read with `MediaStreamTrackProcessor`, sampled on a fixed clock at the
  chosen rate (the latest picture is repeated when the page did not repaint, and marked so), cropped to the box,
  encoded with WebCodecs (H.264, a key frame each second), chunks stored in IndexedDB as they come (no memory cap).
  The player and export decode from the nearest key frame; export muxes `video.mp4` with mediabunny.
- Storage: IndexedDB of the extension (layers per page key, recordings in chunks); the zip is built with fflate.
- esbuild bundles each entry; Excalidraw's fonts are shipped in the extension (no network).
