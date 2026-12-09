# Chrome Web Store Listing — overlaY

Last updated: 2026-12-09. Draft only. No store submission or publication has been performed.

## Store listing

Extension name: overlaY

Short description: Draw, comment and record over any web app, layer by layer, and export it for an agent.

Detailed description:

Draw on a web page, annotate the component that needs changing, and record motion problems for a coding agent.

Keep each requested change in its own layer. Add comments, hide or reorder layers, and review recordings with frame notes, time-span comments and nondestructive trimming.

Turn on the extension, draw or annotate the page, create the next layer, and repeat. Export the page’s layers and recordings as a ZIP for your agent to read.

Feedback and recordings are stored locally. The extension does not automatically send them to an agent or an external service. Exported files can include page content and private information, so review them before sharing.

Support/contact details must be supplied before publication.

Category: Developer Tools

Single purpose: Capture precise visual feedback on web pages for a coding agent.

Primary language: English

## Graphics and assets

| Asset | Dimensions | Status | Filename |
| --- | --- | --- | --- |
| Store icon | 128×128 PNG | Generated from supplied artwork; licensing confirmation pending | `static/icons/icon-128.png` |
| Toolbar icons | 16×16, 32×32, 48×48, 128×128 PNG | Regenerated from replacement artwork; browser reload/visual check pending | `static/icons/icon-*.png` |
| Store screenshot | 1280×800 or 640×400 | Not prepared at required dimensions | Pending |
| Small promo tile | 440×280 | Not prepared | Pending |
| Marquee promo tile | 1400×560 | Not prepared | Pending |

Original artwork: `assets/overlaY.png`, an unchanged copy of the supplied “Monochrome Shape Puzzle Icon.png”. Icons use a centered square crop and preserve alpha transparency. Regenerate with `python3 scripts/generate-icons.py` (Pillow required only for regeneration).

Refresh store-facing screenshots to show the overlaY branding and replacement monochrome puzzle icon. Existing developer screenshots are not a substitute for required store screenshots or licensing review.

## Permissions justification

| Permission | Type | User-facing reason |
| --- | --- | --- |
| `storage` | permissions | Save the chosen keyboard combination and coordinate recording status. |
| `unlimitedStorage` | permissions | Keep locally recorded video and annotations without a small extension-storage quota. |
| `tabs` | permissions | Associate feedback and recording state with the correct browser tab and page. |
| `scripting` | permissions | Activate the annotation tools in the selected tab when its page script is not already available. |
| `tabCapture` | permissions | Record the selected tab after the user authorizes capture using the extension action or browser shortcut. |
| `offscreen` | permissions | Keep recording and encoding running in the background while the user interacts with the page. |
| `downloads` | permissions | Save the requested ZIP of annotations and recordings locally. |
| `<all_urls>` | host_permissions | Let the user annotate different web apps and resolve the clicked component’s page details. Browser-protected pages remain unavailable. |

No permissions changed as part of the rename.

## Privacy and data use

The extension processes and stores website content, page URL/title, component selectors/text/styles, drawings, comments, recordings, animation/input measurements and keyboard preferences locally. There are no extension-source analytics, WebSocket, beacon or external fetch calls. Bundled dependencies and final store disclosures still require a pre-publication privacy audit.

Page content and recorded input can incidentally contain personal or sensitive information. Do not claim that the extension handles no user data. ZIP export and local migration backups contain that feedback. Sharing an export is the user’s separate action, not automatic transmission by the extension.

Data-use certifications and the complete store disclosure categories must be reviewed by the publisher before submission. A publicly accessible privacy policy is required and has not been provided.

## Privacy policy

Privacy policy URL: Pending publisher input.

## Distribution and developer information

Visibility, regions, publisher name, public contact email, support address and homepage: Pending publisher input. No values have been invented.

## Version history

| Version | Date | Changes | Status |
| --- | --- | --- | --- |
| 0.1.0 | 2026-12-09 | Rename to overlaY, replacement monochrome puzzle icons, extension-page favicons, concise user-supplied README and verified unpacked-identity data migration | Draft, local development only |

## Review notes

R1. Real browser-to-iframe keyboard behavior, capture/export end-to-end, narrow layouts and motion feel remain human-pending. Helper tests do not prove them.

R2. Icon licensing, correctly sized screenshots, public privacy policy, publisher details and final data-use disclosures remain incomplete. This project is not store-ready.

R3. The path-only unpacked identity changed during relocation. Existing local data was backed up and byte-verified after restoration to the new identity. This local migration is not a store update or published release.

No rejection history or store review correspondence exists in this project.
