import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const json = (path) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const manifest = json("static/manifest.json");

test("product and package branding agree", () => {
    assert.equal(manifest.name, "overlaY");
    assert.equal(manifest.manifest_version, 3);
    assert.match(manifest.action.default_title, /^overlaY:/);
    assert.equal(json("package.json").name, "overlay");
    const lock = json("package-lock.json");
    assert.equal(lock.name, "overlay");
    assert.equal(lock.packages[""].name, "overlay");
});

test("all extension icon references are genuine PNGs of the declared size", () => {
    assert.deepEqual(Object.keys(manifest.icons), ["16", "32", "48", "128"]);
    assert.deepEqual(manifest.action.default_icon, manifest.icons);
    for (const [size, path] of Object.entries(manifest.icons)) {
        const png = readFileSync(new URL(`static/${path}`, root));
        assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
        assert.equal(png.subarray(12, 16).toString("ascii"), "IHDR");
        assert.equal(png.readUInt32BE(16), Number(size));
        assert.equal(png.readUInt32BE(20), Number(size));
    }
});

test("extension pages carry the new name and a real favicon", () => {
    for (const page of ["overlay", "options"]) {
        const html = readFileSync(new URL(`static/${page}.html`, root), "utf8");
        assert.match(html, /<title>overlaY(?: keyboard settings)?<\/title>/);
        assert.match(html, /<link rel="icon" type="image\/png" sizes="32x32" href="icons\/icon-32\.png">/);
        assert.doesNotMatch(html, /overlAI/);
    }
});
