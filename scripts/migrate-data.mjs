// Relocate genuine local feedback between unpacked extension identities through Ardia.
// Never reads the host site's database, overwrites existing feedback, or deletes the source.
import { spawn } from "node:child_process";
import { readFile, access, rm, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deepStrictEqual } from "node:assert/strict";

const [mode, filename, id] = process.argv.slice(2);
if (!["backup", "restore"].includes(mode) || !filename || !/^[a-p]{32}$/.test(id ?? "")) {
    throw new Error("Usage: node scripts/migrate-data.mjs backup|restore <backup.json> <extension-id>");
}
const file = resolve(filename);

async function ardia(args, input = "") {
    await new Promise((resolve, reject) => {
        const child = spawn("ardia", ["browse", ...args], { stdio: ["pipe", "pipe", "pipe"] });
        let output = "";
        child.stdout.on("data", (data) => { output += data; });
        child.stderr.on("data", (data) => { output += data; });
        child.on("error", reject);
        child.on("close", (code) => code === 0 ? resolve() : reject(new Error(output)));
        // A command may close stdin early. Report its full diagnostic on exit instead of masking it with EPIPE.
        child.stdin.on("error", (error) => { if (error.code !== "EPIPE") reject(error); });
        child.stdin.end(input);
    });
}

async function capture(expectedId) {
    if (location.protocol !== "chrome-extension:" || chrome.runtime.id !== expectedId) throw new Error("Wrong extension origin.");
    if ((await chrome.storage.session.get("recording")).recording) throw new Error("Stop recording before migration.");
    if (!(await indexedDB.databases()).some((base) => base.name === "overlai" && base.version === 1)) throw new Error("Existing overlai v1 database not found.");
    const base = await new Promise((resolve, reject) => {
        const request = indexedDB.open("overlai", 1);
        request.onupgradeneeded = () => { request.transaction.abort(); reject(new Error("Refusing to create a backup database.")); };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    try {
        const tx = base.transaction(["pages", "recordings", "chunks"], "readonly");
        const complete = new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("Backup transaction failed."));
        });
        const rows = ["pages", "recordings", "chunks"].map((name) => new Promise((resolve, reject) => {
            const request = tx.objectStore(name).getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        }));
        const [[pages, recordings, chunks]] = await Promise.all([Promise.all(rows), complete]);
        const encode = (buffer) => {
            const bytes = new Uint8Array(buffer);
            let text = "";
            for (let start = 0; start < bytes.length; start += 32768) text += String.fromCharCode(...bytes.subarray(start, start + 32768));
            return btoa(text);
        };
        return {
            format: "overlaY-local-data", version: 1, database: "overlai", extensionId: expectedId,
            exportedAt: new Date().toISOString(), pages,
            recordings: recordings.map((row) => ({ ...row, description: row.description ? encode(row.description) : null, fresh: Array.from(row.fresh) })),
            chunks: chunks.map((row) => ({ ...row, data: encode(row.data) })),
            settings: await chrome.storage.local.get(null), commands: await chrome.commands.getAll(),
        };
    } finally { base.close(); }
}

async function restore(snapshot, expectedId) {
    if (location.protocol !== "chrome-extension:" || chrome.runtime.id !== expectedId || chrome.runtime.getManifest().name !== "overlaY") throw new Error("Open the new overlaY extension, not the old identity.");
    if ((await chrome.storage.session.get("recording")).recording) throw new Error("Stop recording before migration.");
    if (Object.keys(await chrome.storage.local.get(null)).length) throw new Error("Destination settings must be empty. Nothing was overwritten.");
    const decode = (text) => Uint8Array.from(atob(text), (character) => character.charCodeAt(0)).buffer;
    // Decode everything before touching the destination database.
    const recordings = snapshot.recordings.map((row) => {
        const { description, ...rest } = row;
        return { ...rest, ...(description !== null ? { description: decode(description) } : {}), fresh: Uint8Array.from(row.fresh) };
    });
    const chunks = snapshot.chunks.map((row) => ({ ...row, data: decode(row.data) }));
    const base = await new Promise((resolve, reject) => {
        const request = indexedDB.open("overlai", 1);
        request.onupgradeneeded = () => {
            request.result.createObjectStore("pages", { keyPath: "key" });
            request.result.createObjectStore("recordings", { keyPath: "id" });
            request.result.createObjectStore("chunks", { keyPath: ["recording", "index"] });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    try {
        // Check emptiness and add feedback in one atomic transaction. Never clear or put.
        await new Promise((resolve, reject) => {
            const names = ["pages", "recordings", "chunks"];
            const tx = base.transaction(names, "readwrite");
            let remaining = names.length;
            let occupied = false;
            tx.oncomplete = resolve;
            tx.onerror = tx.onabort = () => reject(new Error(occupied ? "Destination database is not empty. Nothing was overwritten." : "Migration transaction failed."));
            for (const name of names) {
                const request = tx.objectStore(name).count();
                request.onsuccess = () => {
                    occupied ||= request.result > 0;
                    if (--remaining !== 0) return;
                    if (occupied) { tx.abort(); return; }
                    for (const row of snapshot.pages) tx.objectStore("pages").add(row);
                    for (const row of recordings) tx.objectStore("recordings").add(row);
                    for (const row of chunks) tx.objectStore("chunks").add(row);
                };
            }
        });
        await chrome.storage.local.set(snapshot.settings);
    } finally { base.close(); }
}

if (mode === "backup") {
    let exists = false;
    try { await access(file); exists = true; } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (exists) throw new Error("Backup already exists. Choose another filename.");
    await ardia(["open", `chrome-extension://${id}/options.html`]);
    await ardia(["script", "--out", file], `return await page.evaluate(${capture.toString()}, ${JSON.stringify(id)});`);
} else {
    const snapshot = JSON.parse(await readFile(file, "utf8"));
    if (snapshot.format !== "overlaY-local-data" || snapshot.version !== 1 || snapshot.database !== "overlai" || !Array.isArray(snapshot.pages) || !Array.isArray(snapshot.recordings) || !Array.isArray(snapshot.chunks) || !snapshot.settings || !Array.isArray(snapshot.commands)) throw new Error("Unrecognized local-data backup.");
    if (snapshot.extensionId === id) throw new Error("Source and destination identities must differ.");
    const directory = await mkdtemp(join(tmpdir(), "overlay-verify-"));
    const verification = join(directory, "snapshot.json");
    try {
        await ardia(["open", `chrome-extension://${id}/options.html`]);
        // Ardia caps script source at 256 KB. Transfer the genuine snapshot through its supported
        // session state in bounded pieces, then pass it as an evaluate argument, not script source.
        await ardia(["script"], 'state.overlaYMigration = "";');
        const serialized = JSON.stringify(snapshot);
        for (let start = 0; start < serialized.length;) {
            let length = Math.min(100000, serialized.length - start);
            let script;
            do {
                script = `state.overlaYMigration += ${JSON.stringify(serialized.slice(start, start + length))};`;
                if (Buffer.byteLength(script) <= 200 * 1024) break;
                length = Math.floor(length / 2);
            } while (length > 0);
            await ardia(["script"], script);
            start += length;
        }
        await ardia(["script", "--out", verification], `const snapshot = JSON.parse(state.overlaYMigration); await page.evaluate(${restore.toString()}, snapshot, ${JSON.stringify(id)}); delete state.overlaYMigration; return await page.evaluate(${capture.toString()}, ${JSON.stringify(id)});`);
        const actual = JSON.parse(await readFile(verification, "utf8"));
        for (const field of ["pages", "recordings", "chunks", "settings"]) deepStrictEqual(actual[field], snapshot[field], `Migration verification failed for ${field}`);
        console.log("Verified all pages, recording metadata, encoded video bytes and local settings against the backup.");
        console.log("Browser command assignments cannot be imported. Set them in chrome://extensions/shortcuts.");
    } finally {
        try { await ardia(["script"], "delete state.overlaYMigration;"); }
        finally { await rm(directory, { recursive: true, force: true }); }
    }
}
const saved = JSON.parse(await readFile(file, "utf8"));
console.log(JSON.stringify({ file, pages: saved.pages.length, recordings: saved.recordings.length, chunks: saved.chunks.length, frames: saved.recordings.map((row) => ({ id: row.id, frames: row.frames, fps: row.fps })), commands: saved.commands }));
