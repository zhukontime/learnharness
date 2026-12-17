/** Settings → Appearance → Follow system, driven by clicks: what each
 *  control shows and what it asks the settings dialog to save. */
import React, { act, useState } from "react";
import assert from "node:assert/strict";
import { it } from "node:test";
import { parseHTML } from "linkedom";
import { BUILTIN_THEMES, type AppearanceSettings, type Theme } from "../src/core/index.ts";
import { AppearanceProvider, useAppearance } from "../components/settings/appearance.tsx";
import { AppearanceSection } from "../components/settings/appearance-section.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";

(globalThis as Record<string, unknown>).React = React;

const preset = (id: string) => BUILTIN_THEMES.find(theme => theme.id === id)!;
const custom = (base: string, id: string): Theme => ({ ...preset(base), id, name: id, builtin: false });

interface Page {
	saves: AppearanceSettings[];
	click: (testid: string) => Promise<void>;
	/** The theme cards under a testid, in order; the pressed one has a "*". */
	cards: (group: string) => string[];
	get: (testid: string) => Element | null;
	importFile: (testid: string, file: unknown) => Promise<void>;
}

/** The section with a working save, on a light or dark OS. */
async function withSection(
	{ appearance, os = "dark", customs = [] }: { appearance?: AppearanceSettings; os?: "light" | "dark"; customs?: Theme[] },
	run: (page: Page) => Promise<void>,
) {
	const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
	Object.assign(window, { matchMedia: (query: string) => ({
		matches: query === `(prefers-color-scheme: ${os})`, addEventListener() {}, removeEventListener() {},
	}) });
	let catalog = [...BUILTIN_THEMES, ...customs];
	const globals = {
		window, document, IS_REACT_ACT_ENVIRONMENT: true, navigator: { userAgent: "fixture" },
		HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node,
		fetch: async (url: string, init?: RequestInit) => {
			if (init?.method === "DELETE") {
				catalog = catalog.filter(theme => url !== `/api/themes/${theme.id}`);
				return Response.json({});
			}
			if (init?.method === "POST") {
				const body = JSON.parse(String(init.body)) as Theme;
				if (!body.mode) return Response.json({ error: "mode must be dark or light" }, { status: 400 });
				const theme = { ...body, id: body.name, builtin: false };
				catalog = [...catalog, theme];
				return Response.json({ theme }, { status: 201 });
			}
			return Response.json({ themes: catalog });
		},
	};
	const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	const saves: AppearanceSettings[] = [];
	function Section() {
		const { onAppearanceChange } = useAppearance();
		const [record, setRecord] = useState(appearance);
		return <AppearanceSection appearance={record} onSectionChange={next => {
			saves.push(next); setRecord(next); onAppearanceChange(next); return true;
		}} />;
	}
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(document.getElementById("root")!);
	const get = (testid: string) => document.querySelector(`[data-testid="${testid}"]`);
	try {
		await act(async () => root.render(
			<InteractionLayersProvider><AppearanceProvider initialAppearance={appearance} initialTheme={preset("default")}><Section /></AppearanceProvider></InteractionLayersProvider>,
		));
		await run({
			saves, get,
			click: async testid => {
				const target = get(testid);
				assert.ok(target, `missing ${testid}`);
				await act(async () => { target.dispatchEvent(new window.Event("click", { bubbles: true })); });
			},
			cards: group => [...get(group)!.querySelectorAll("[data-testid^='theme-card-']")].map(card =>
				card.getAttribute("data-testid")!.replace("theme-card-", "") + (card.getAttribute("aria-pressed") === "true" ? "*" : "")),
			importFile: async (testid, file) => {
				const input = get(testid)!;
				Object.defineProperty(input, "files", { configurable: true, value: [{ name: "file.json", text: async () => JSON.stringify(file) }] });
				await act(async () => { input.dispatchEvent(new window.Event("change", { bubbles: true })); });
			},
		});
	} finally {
		await act(async () => root.unmount());
		for (const [key, descriptor] of saved) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
		}
	}
}

const LIGHT = BUILTIN_THEMES.filter(theme => theme.mode === "light").map(theme => theme.id);
const DARK = BUILTIN_THEMES.filter(theme => theme.mode === "dark").map(theme => theme.id);
const pressed = (ids: string[], id: string) => ids.map(other => other === id ? `${other}*` : other);

it("off shows one grid; on splits it into a light and a dark group, each with its pick and an Import box", async () => {
	await withSection({ appearance: { theme: "pastel" } }, async ({ get, cards }) => {
		assert.equal(get("toggle-follow-system")!.getAttribute("aria-checked"), "false");
		assert.match(get("row-follow-system")!.textContent!, /Automatically apply your system's theme preference/);
		assert.deepEqual(cards("row-theme"), pressed(BUILTIN_THEMES.map(theme => theme.id), "pastel"));
		assert.ok(get("theme-import"));
		assert.equal(get("theme-group-light"), null);
	});
	const appearance = { theme: "rose-pine", followSystem: true, lightTheme: "pastel", darkTheme: "gruvbox-dark" };
	await withSection({ appearance, customs: [custom("ivory", "my-paper"), custom("default", "my-night")] }, async ({ get, cards }) => {
		assert.equal(get("toggle-follow-system")!.getAttribute("aria-checked"), "true");
		assert.deepEqual(cards("theme-group-light"), pressed([...LIGHT, "my-paper"], "pastel"));
		assert.deepEqual(cards("theme-group-dark"), pressed([...DARK, "my-night"], "gruvbox-dark"));
		assert.ok(get("theme-import-light"));
		assert.ok(get("theme-import-dark"));
		assert.match(get("theme-hint")!.textContent!, /Gruvbox Dark · dark · following system/);
	});
});

it("picking a card changes only its group's pick", async () => {
	const appearance = { theme: "rose-pine", followSystem: true, lightTheme: "pastel", darkTheme: "gruvbox-dark" };
	await withSection({ appearance }, async ({ click, saves }) => {
		await click("theme-card-rose-pine-dawn");
		assert.deepEqual(saves.at(-1), { ...appearance, lightTheme: "rose-pine-dawn" });
		await click("theme-card-catppuccin-mocha");
		assert.deepEqual(saves.at(-1), { ...appearance, lightTheme: "rose-pine-dawn", darkTheme: "catppuccin-mocha" });
	});
});

it("turning it on first keeps the current theme in its group and starts the other from Ivory or Default", async () => {
	for (const [theme, picks] of [
		["gruvbox-dark", { lightTheme: "ivory", darkTheme: "gruvbox-dark" }],
		["pastel", { lightTheme: "pastel", darkTheme: "default" }],
		[undefined, { lightTheme: "ivory", darkTheme: "default" }],
	] as const) {
		await withSection({ appearance: { theme, background: "#101010" } }, async ({ click, saves }) => {
			await click("toggle-follow-system");
			assert.deepEqual(saves, [{ theme, background: "#101010", followSystem: true, ...picks }]);
		});
	}
});

it("turning it on again reuses the saved picks", async () => {
	const appearance = { theme: "rose-pine", followSystem: false, lightTheme: "pastel", darkTheme: "gruvbox-dark" };
	await withSection({ appearance }, async ({ click, saves }) => {
		await click("toggle-follow-system");
		assert.deepEqual(saves, [{ ...appearance, followSystem: true }]);
	});
});

it("turning it off keeps the theme on screen and remembers both picks", async () => {
	const appearance = { theme: "rose-pine", followSystem: true, lightTheme: "pastel", darkTheme: "gruvbox-dark" };
	for (const [os, theme] of [["light", "pastel"], ["dark", "gruvbox-dark"]] as const) {
		await withSection({ appearance, os }, async ({ click, saves, cards }) => {
			await click("toggle-follow-system");
			assert.deepEqual(saves, [{ ...appearance, followSystem: false, theme }]);
			assert.ok(cards("row-theme").includes(`${theme}*`));
		});
	}
});

it("removing a theme clears it from every setting, including a pick that is not on screen", async () => {
	const appearance = { theme: "my-paper", followSystem: true, lightTheme: "my-paper", darkTheme: "gruvbox-dark" };
	await withSection({ appearance, os: "dark", customs: [custom("ivory", "my-paper"), custom("ivory", "unused")] }, async ({ click, saves, cards }) => {
		await click("theme-remove-unused");
		assert.deepEqual(saves, [], "an unpicked theme needs no settings change");
		await click("theme-remove-my-paper");
		assert.deepEqual(saves, [{ theme: "default", followSystem: true, lightTheme: "ivory", darkTheme: "gruvbox-dark" }]);
		assert.deepEqual(cards("theme-group-light"), pressed(LIGHT, "ivory"));
	});
});

it("an import lands in the group of its own mode, unselected; an error shows on the box that was used", async () => {
	const appearance = { followSystem: true, lightTheme: "pastel", darkTheme: "gruvbox-dark" };
	await withSection({ appearance }, async ({ importFile, saves, cards, get }) => {
		await importFile("theme-import-light-file", { ...preset("default"), name: "my-night" });
		assert.deepEqual(cards("theme-group-dark"), pressed([...DARK, "my-night"], "gruvbox-dark"));
		assert.deepEqual(cards("theme-group-light"), pressed(LIGHT, "pastel"));
		assert.deepEqual(saves, []);
		await importFile("theme-import-light-file", { name: "broken" });
		assert.match(get("theme-import-light-error")!.textContent!, /mode must be/);
		assert.equal(get("theme-import-dark-error"), null);
	});
});
