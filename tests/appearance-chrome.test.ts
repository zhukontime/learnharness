import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { after, beforeEach, it } from "node:test";
import { BUILTIN_THEMES, DEFAULT_THEME, effectiveColors, resolveActiveTheme, resolveTheme, sanitizeThemeFile, THEME_COLOR_KEYS } from "../src/core/themes.ts";

const require = createRequire(import.meta.url);
const { PRESET_APPEARANCE, COLOR_KEYS, normalizeAppearance, themeSourceFor, serverDataDir, readAppearance, chromeColors } = require("../electron/appearance-chrome.cjs");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "lh-appearance-chrome-"));
after(() => fs.rmSync(data, { recursive: true, force: true }));
beforeEach(() => { fs.rmSync(data, { recursive: true, force: true }); fs.mkdirSync(path.join(data, "themes"), { recursive: true }); });
const record = (appearance: unknown) => fs.writeFileSync(path.join(data, "settings.json"), JSON.stringify({ version: 1, appearance }));

it("native boot projection stays identical to every core preset and its color vocabulary", () => {
	assert.deepEqual(Object.keys(PRESET_APPEARANCE).sort(), BUILTIN_THEMES.map(t => t.id).sort());
	assert.deepEqual([...COLOR_KEYS].sort(), [...THEME_COLOR_KEYS].sort());
	for (const theme of BUILTIN_THEMES) {
		assert.deepEqual(PRESET_APPEARANCE[theme.id], { mode: theme.mode, background: theme.colors.background });
		for (const background of [undefined, "#101010", "#fff"]) {
			record({ theme: theme.id, background });
			assert.deepEqual(readAppearance(data), { mode: theme.mode, background: effectiveColors(theme, { background }).background });
		}
	}
});

it("selected custom files resolve before a renderer; missing or malformed files match core fallback", () => {
	const custom = { ...BUILTIN_THEMES.find(t => t.id === "rose-pine-dawn")!, name: "Custom Paper" };
	for (const raw of [custom, { ...custom, colors: { ...custom.colors, error: "bad" } }, { ...custom, mode: "system" }, { ...custom, name: "!!!" }, null]) {
		fs.writeFileSync(path.join(data, "themes", "custom-paper.json"), JSON.stringify(raw));
		record({ theme: "custom-paper" });
		const parsed = sanitizeThemeFile(raw);
		const resolved = resolveTheme("custom-paper", parsed ? [{ ...parsed, id: "custom-paper", builtin: false }] : []);
		assert.deepEqual(readAppearance(data), { mode: resolved.mode, background: resolved.colors.background });
	}
	fs.unlinkSync(path.join(data, "themes", "custom-paper.json"));
	record({ theme: "custom-paper", background: "#abc" });
	assert.deepEqual(readAppearance(data), { mode: "dark", background: "#abc" });
	for (const theme of ["../outside", "__proto__", "constructor", "unknown"]) {
		record({ theme });
		assert.deepEqual(readAppearance(data), { mode: "dark", background: DEFAULT_THEME.colors.background });
	}
});

it("absent and corrupt records fall back; renderer reports are normalized", () => {
	assert.deepEqual(readAppearance(data), { mode: "dark", background: "#141414" });
	fs.writeFileSync(path.join(data, "settings.json"), "{");
	assert.deepEqual(readAppearance(data), { mode: "dark", background: "#141414" });
	for (const theme of [null, [], {}, { toString: null }, 123, true]) {
		record({ theme });
		assert.deepEqual(readAppearance(data), { mode: "dark", background: "#141414" });
	}
	assert.deepEqual(normalizeAppearance({ mode: "light", background: "#fff" }), { mode: "light", background: "#fff" });
	assert.deepEqual(normalizeAppearance({ mode: "system", background: "white" }), { mode: "dark", background: null });
});

it("following the system, startup paints the same pick as core for either OS preference", () => {
	const paper = { ...BUILTIN_THEMES.find(t => t.id === "ivory")!, name: "My Paper", colors: { ...DEFAULT_THEME.colors, background: "#fefefe" } };
	fs.writeFileSync(path.join(data, "themes", "my-paper.json"), JSON.stringify(paper));
	const customs = [{ ...sanitizeThemeFile(paper)!, id: "my-paper", builtin: false }];
	for (const appearance of [
		{ lightTheme: "pastel", darkTheme: "gruvbox-dark" },
		{ lightTheme: "my-paper", darkTheme: "gruvbox-dark", background: "#abc" },
		{ lightTheme: "gone", darkTheme: "gone" },
		{ lightTheme: "gruvbox-dark", darkTheme: "my-paper" }, // each of the other mode
		{},
	].map(picks => ({ theme: "rose-pine", followSystem: true, ...picks }))) {
		record(appearance);
		for (const prefersDark of [true, false]) {
			const theme = resolveActiveTheme(appearance, prefersDark, customs);
			assert.deepEqual(readAppearance(data, prefersDark), {
				mode: theme.mode, background: effectiveColors(theme, appearance).background, followSystem: true,
			});
		}
	}
	record({ theme: "rose-pine", followSystem: false, lightTheme: "pastel" });
	assert.deepEqual(readAppearance(data, false), { mode: "dark", background: "#191724" });
});

it("following the system never pins a native theme: that would hide the OS preference from the app", () => {
	assert.equal(themeSourceFor("light", true), "system");
	assert.equal(themeSourceFor("dark", true), "system");
	assert.deepEqual(normalizeAppearance({ mode: "light", background: "#fff", followSystem: true }), { mode: "light", background: "#fff", followSystem: true });
	assert.deepEqual(normalizeAppearance({ mode: "light", background: "#fff", followSystem: "yes" }), { mode: "light", background: "#fff" });
});

it("native glyphs contrast against final paint, not the theme's mode label", () => {
	for (const mode of ["dark", "light"]) {
		assert.deepEqual(chromeColors({ mode, background: "#101010" }), { color: "#101010", symbolColor: "#e5e5e5" });
		assert.deepEqual(chromeColors({ mode, background: "#fff" }), { color: "#fff", symbolColor: "#1a1a1a" });
	}
	assert.equal(themeSourceFor("dark"), "system", "retain main's OS-following native menus/dialogs");
	assert.equal(themeSourceFor("light"), "light");
});

it("external desktop development reads the server's directory rather than the shell's -dev profile", () => {
	const base = { packagedDataDir: "/fixture/packaged/data", repoRoot: "/fixture/repo", env: {} };
	assert.equal(serverDataDir(base), base.packagedDataDir);
	assert.equal(serverDataDir({ ...base, devUrl: "http://127.0.0.1:9000" }), "/fixture/repo/data");
	assert.equal(serverDataDir({ ...base, devUrl: "http://127.0.0.1:9000", env: { LH_DATA_DIR: data } }), data);
});
