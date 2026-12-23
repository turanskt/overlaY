# overlaY for agents

## TL;DR

overlaY is a Chromium-based browser extension for giving a coding agent visual feedback. A human draws on a webpage, annotates components, or records an interaction. You read the exported feedback and use it to make the requested changes. The extension itself does not change the application's code.

**Compatible with any agent harness that can read local files.** Nothing needs to be installed in the harness: no plugin, MCP server, skill, or special integration. Install the extension in the browser, export the feedback, and give the agent the extracted folder's path.

**Chromium-based browsers only.** This is not a Firefox or Safari extension. That browser restriction does not apply to the agent harness.

## Using an export

1. **A1 — Export:** The extension downloads a ZIP under `Downloads/overlaY/`. It does not automatically create a folder in your project or send anything to an agent.
2. **A2 — Extract:** Unzip it into a folder accessible to your harness and give the agent that folder's path.
3. **A3 — Read:** Start with `index.md`. Follow its references to layer JSON, screenshots, recordings, and frame or span notes when present.

## Optional pi skill

The repository ships an optional `overlay` skill in `skills/overlay/`. pi users can install it with `pi install git:github.com/turanskt/overlaY`; `pi update --extensions` keeps it current. Other harnesses can copy that `SKILL.md` or skip it.

The export uses ordinary Markdown, JSON, and media files, not a harness-specific format. Reading the text requires only file access; inspecting images or video depends on the tools available in your harness.
