import React, { act } from "react";
import assert from "node:assert/strict";
import { it } from "node:test";
import { parseHTML } from "linkedom";
import { BUILTIN_THEMES, DEFAULT_THEME, themeVars, type AppearanceSettings, type GraphSnapshot } from "../src/core/index.ts";
import { AppearanceProvider, useAppearance } from "../components/settings/appearance.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { ServerEventsProvider } from "../components/server-events.tsx";
import { GraphView } from "../components/graph-view.tsx";
import { GraphCanvasRenderer, type CanvasData } from "../components/graph-canvas.ts";

(globalThis as Record<string, unknown>).React = React;

it("same-mode theme/override changes feed new paint to the mounted graph without refetching data or rebuilding its renderer", async t => {
	const dom = parseHTML("<html><body><div id='root'></div></body></html>");
	const snapshot = {
		nodes: [{ id: "n1", name: "Synthetic node", statement: "A fixture", depth: 0 }],
		edges: [], logicalEdges: [], impLinks: [], clusters: [], nodeSessions: {},
		positions: { n1: { x: 10, y: 20 } },
	} as unknown as GraphSnapshot;
	let graphReads = 0;
	let failGraphRead = false;
	const globals = {
		window: dom.window, document: dom.document, HTMLElement: dom.window.HTMLElement,
		Element: dom.window.Element, Node: dom.window.Node, SVGElement: dom.window.SVGElement,
		navigator: { maxTouchPoints: 0, userAgent: "fixture" }, IS_REACT_ACT_ENVIRONMENT: true,
		ResizeObserver: class { observe() {} disconnect() {} },
		Path2D: class {}, localStorage: { getItem: () => null, setItem() {} },
		requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
		getComputedStyle: (element: Element) => ({
			fontFamily: "fixture-mono",
			getPropertyValue: (name: string) => (element as HTMLElement).style.getPropertyValue(name),
		}),
		fetch: async (input: unknown) => {
			switch (String(input)) {
				case "/api/themes": return Response.json({ themes: BUILTIN_THEMES });
				case "/api/graph": graphReads++; return failGraphRead ? Response.json({ error: "Unavailable" }, { status: 503 }) : Response.json(snapshot);
				case "/api/graph/render-settings": return Response.json({});
				case "/api/graph/status": return Response.json({ runs: [] });
				case "/api/graph/costs": return Response.json(null);
				default: throw new Error(`Unexpected fixture fetch: ${input}`);
			}
		},
	};
	const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	const canvasProto = Object.getPrototypeOf(dom.document.createElement("canvas"));
	const previousContext = Object.getOwnPropertyDescriptor(canvasProto, "getContext");
	Object.defineProperty(canvasProto, "getContext", { configurable: true, value() {
		return {
			fillStyle: "#000000", setTransform() {}, fillRect() {},
			getImageData(this: { fillStyle: string }) {
				const hex = this.fillStyle.slice(1);
				return { data: [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)).concat(255) };
			},
		};
	} });
	const feeds: CanvasData[] = [], renderers: GraphCanvasRenderer[] = [];
	t.mock.method(GraphCanvasRenderer.prototype, "setData", function (this: GraphCanvasRenderer, data: CanvasData) { feeds.push(data); renderers.push(this); });
	for (const method of ["setSettings", "setVisible", "setRegionTuning", "setPhysicsTuning"] as const) t.mock.method(GraphCanvasRenderer.prototype, method, () => {});
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(document.getElementById("root")!);
	let live!: ReturnType<typeof useAppearance>;
	function Probe() { live = useAppearance(); return <GraphView />; }
	const mocha = BUILTIN_THEMES.find(theme => theme.id === "catppuccin-mocha")!;
	const gruvbox = BUILTIN_THEMES.find(theme => theme.id === "gruvbox-dark")!;
	try {
		await act(async () => root.render(
			<InteractionLayersProvider><ServerEventsProvider connect={() => ({ close() {}, onOpen() {}, onEvent() {} })}>
				<AppearanceProvider initialAppearance={{ theme: mocha.id }} initialTheme={mocha}><Probe /></AppearanceProvider>
			</ServerEventsProvider></InteractionLayersProvider>,
		));
		assert.ok(feeds.length > 0, "real GraphView reaches its canvas feed");
		assert.equal(feeds.at(-1)!.colors.label, mocha.colors.textMuted);
		const count = feeds.length;
		await act(async () => live.onAppearanceChange({ theme: gruvbox.id }));
		assert.equal(live.resolvedMode, "dark");
		assert.ok(feeds.length > count, "dark→dark palette switching refreshes captured canvas paint");
		assert.equal(feeds.at(-1)!.colors.node, gruvbox.colors.text);
		assert.equal(feeds.at(-1)!.colors.edge, gruvbox.colors.textMuted);
		await act(async () => live.onAppearanceChange({ theme: gruvbox.id, colors: { text: "#123456", textMuted: "#654321" } }));
		assert.equal(feeds.at(-1)!.colors.hoverText, "#123456");
		assert.equal(feeds.at(-1)!.colors.label, "#654321");
		assert.equal(new Set(renderers).size, 1, "palette changes preserve the renderer/camera instance");
		assert.equal(graphReads, 1, "no snapshot event is needed to refresh the palette");
		const canvas = document.querySelector("canvas");
		assert.ok(canvas);
		failGraphRead = true;
		t.mock.method(console, "error", () => {});
		await act(async () => window.dispatchEvent(new dom.window.Event("lh:graph-revision")));
		assert.equal(graphReads, 2, "revision triggers a refresh");
		assert.equal(document.querySelector("canvas"), canvas, "failed refresh preserves the populated canvas");
		assert.ok(!document.body.textContent?.includes("Unable to load knowledge graph."));
	} finally {
		await act(async () => root.unmount());
		t.mock.restoreAll();
		if (previousContext) Object.defineProperty(canvasProto, "getContext", previousContext); else Reflect.deleteProperty(canvasProto, "getContext");
		for (const [key, descriptor] of saved) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
		}
	}
});

it("a server palette refresh cannot overwrite newer live colors or mode; typography resets still clear inline overrides", async () => {
	const dom = parseHTML("<html><body><div id='root'></div></body></html>");
	const globals = { window: dom.window, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true,
		fetch: async () => Response.json({ themes: BUILTIN_THEMES }) };
	const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(document.getElementById("root")!);
	let live!: ReturnType<typeof useAppearance>;
	function Probe() { live = useAppearance(); return null; }
	const dawn = BUILTIN_THEMES.find(theme => theme.id === "rose-pine-dawn")!;
	const render = (initialAppearance: AppearanceSettings, initialTheme = DEFAULT_THEME) => root.render(
		<AppearanceProvider initialAppearance={initialAppearance} initialTheme={initialTheme}><Probe /></AppearanceProvider>,
	);
	try {
		await act(async () => render({}));
		await act(async () => live.onAppearanceChange({ theme: dawn.id, colors: { text: "#123456" }, fontFamily: "Georgia", sessionNameSerif: false }));
		assert.equal(document.documentElement.style.getPropertyValue("--foreground"), "#123456");
		// Simulate <html> rewritten by a refreshed layout before provider effects.
		document.documentElement.className = "dark";
		document.documentElement.style.setProperty("--foreground", "#111111");
		await act(async () => render({ colors: { text: "#111111" } }, { ...DEFAULT_THEME, mode: "light" }));
		assert.equal(document.documentElement.classList.contains("light"), true);
		assert.equal(document.documentElement.style.getPropertyValue("--foreground"), "#123456");
		assert.match(document.documentElement.style.getPropertyValue("--font-prose"), /Georgia/);
		await act(async () => live.onAppearanceChange({ theme: dawn.id }));
		assert.equal(document.documentElement.style.getPropertyValue("--foreground"), dawn.colors.text);
		assert.equal(document.documentElement.style.getPropertyValue("--font-prose"), "");
		assert.equal(document.documentElement.style.getPropertyValue("--font-title"), "");
	} finally {
		await act(async () => root.unmount());
		for (const [key, descriptor] of saved) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
		}
	}
});

/** A linkedom page with a switchable OS light/dark preference. */
async function withOsPreference(
	initial: "light" | "dark",
	html: string,
	run: (page: { document: Document; setOs: (next: "light" | "dark") => void; listening: () => number }) => Promise<void>,
) {
	const dom = parseHTML(html);
	let os = initial;
	const listeners = new Set<() => void>();
	const matchMedia = (query: string) => ({
		get matches() { return query === `(prefers-color-scheme: ${os})`; },
		addEventListener: (_type: string, fn: () => void) => listeners.add(fn),
		removeEventListener: (_type: string, fn: () => void) => listeners.delete(fn),
	});
	Object.assign(dom.window, { matchMedia });
	const globals = { window: dom.window, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true,
		fetch: async () => Response.json({ themes: BUILTIN_THEMES }) };
	const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	try {
		await run({ document: dom.document, setOs: next => { os = next; for (const fn of [...listeners]) fn(); }, listening: () => listeners.size });
		assert.equal(listeners.size, 0, "unmounting stops listening to the OS");
	} finally {
		for (const [key, descriptor] of saved) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
		}
	}
}
const preset = (id: string) => BUILTIN_THEMES.find(theme => theme.id === id)!;
const following: AppearanceSettings = { theme: "rose-pine", followSystem: true, lightTheme: "pastel", darkTheme: "gruvbox-dark" };
const background = (document: Document) => document.documentElement.style.getPropertyValue("--background");

it("Follow system swaps class and colors with the OS, keeps shared overrides, and stops when turned off", async () => {
	await withOsPreference("dark", "<html class='dark'><body><div id='root'></div></body></html>", async ({ document, setOs, listening }) => {
		const { createRoot } = await import("react-dom/client");
		const root = createRoot(document.getElementById("root")!);
		let live!: ReturnType<typeof useAppearance>;
		function Probe() { live = useAppearance(); return null; }
		await act(async () => root.render(
			<AppearanceProvider initialAppearance={{ ...following, colors: { text: "#123456" } }} initialTheme={preset("gruvbox-dark")}><Probe /></AppearanceProvider>,
		));
		assert.equal(live.activeTheme.id, "gruvbox-dark");
		assert.equal(listening(), 1, "following: listening to the OS");
		await act(async () => setOs("light"));
		assert.equal(live.activeTheme.id, "pastel");
		assert.equal(live.resolvedMode, "light");
		assert.deepEqual([...document.documentElement.classList], ["light"]);
		assert.equal(background(document), "#f2f0e8");
		assert.equal(document.documentElement.style.getPropertyValue("--foreground"), "#123456");
		await act(async () => setOs("dark"));
		assert.deepEqual([...document.documentElement.classList], ["dark"]);
		assert.equal(background(document), "#282828");

		await act(async () => live.onAppearanceChange({ ...following, followSystem: false }));
		assert.equal(listening(), 0, "Follow system off: not listening to the OS");
		assert.equal(live.activeTheme.id, "rose-pine");
		await act(async () => setOs("light"));
		assert.equal(live.activeTheme.id, "rose-pine");
		assert.equal(background(document), "#191724");
		await act(async () => root.unmount());
	});
});

it("hydrating on a light OS never writes the server's dark guess, even for a custom light pick", async t => {
	const paper = { ...preset("ivory"), id: "my-paper", name: "My Paper", builtin: false, colors: { ...preset("ivory").colors, background: "#fefefe" } };
	const appearance = { ...following, lightTheme: "my-paper" };
	const app = <AppearanceProvider initialAppearance={appearance} initialTheme={preset("gruvbox-dark")} initialLightTheme={paper}><p>page</p></AppearanceProvider>;
	const { renderToString } = await import("react-dom/server");
	// <html> as the pre-paint script leaves it.
	const html = `<html class="light" style="--background: #fefefe"><body><div id="root">${renderToString(app)}</div></body></html>`;
	await withOsPreference("light", html, async ({ document }) => {
		const { hydrateRoot } = await import("react-dom/client");
		globalThis.fetch = async () => Response.json({ themes: [...BUILTIN_THEMES, paper] });
		const painted: string[] = [], sent: unknown[] = [];
		Object.assign(window, { lh: { setAppearance: (a: unknown) => sent.push(a) } });
		const { style, classList } = document.documentElement;
		const styles = Object.getPrototypeOf(style) as CSSStyleDeclaration, setProperty = styles.setProperty;
		t.mock.method(styles, "setProperty", function (this: CSSStyleDeclaration, name: string, value: string | null) {
			if (name === "--background") painted.push(value!);
			setProperty.call(this, name, value);
		});
		const toggle = classList.toggle.bind(classList);
		classList.toggle = (name: string, on?: boolean) => { if (on) painted.push(name); return toggle(name, on); };
		let root!: ReturnType<typeof hydrateRoot>;
		await act(async () => { root = hydrateRoot(document.getElementById("root")!, app); });
		assert.deepEqual([...new Set(painted)].sort(), ["#fefefe", "light"]);
		assert.ok(sent.length > 0);
		for (const report of sent) assert.deepEqual(report, { mode: "light", background: "#fefefe", followSystem: true });
		await act(async () => root.unmount());
	});
});

it("a server refresh that changes the hidden dark pick cannot repaint a light page", async () => {
	// React renders <html> itself here, as app/layout.tsx does: a refresh
	// makes React write the new server colors in the provider's own commit.
	const layout = (darkTheme: string, mounted = true) => (
		<html className="dark" style={themeVars(preset(darkTheme).colors, "dark") as React.CSSProperties} suppressHydrationWarning>
			<body>{mounted && <AppearanceProvider initialAppearance={{ ...following, darkTheme }} initialTheme={preset(darkTheme)}><p>page</p></AppearanceProvider>}</body>
		</html>
	);
	const { renderToString } = await import("react-dom/server");
	await withOsPreference("light", renderToString(layout("gruvbox-dark")), async ({ document }) => {
		const { hydrateRoot } = await import("react-dom/client");
		let root!: ReturnType<typeof hydrateRoot>;
		await act(async () => { root = hydrateRoot(document, layout("gruvbox-dark")); });
		assert.equal(background(document), "#f2f0e8");
		await act(async () => root.render(layout("catppuccin-mocha")));
		assert.equal(background(document), "#f2f0e8");
		assert.equal(document.documentElement.classList.contains("light"), true);
		// Not root.unmount(): React empties <html>'s attributes in a loop that
		// never ends on linkedom's non-live attribute list.
		await act(async () => root.render(layout("catppuccin-mocha", false)));
	});
});
