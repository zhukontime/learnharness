"use client";
/**
 * THE APPEARANCE APPLICATION (thin settings wave, 2026-09-19; theme wave,
 * 2026-11-04): the settings record's appearance section — the active
 * theme, the color overrides, the type knobs — applied as RUNTIME CSS
 * variables on <html>, plus the `dark`/`light` class the theme declares.
 *
 * Why variables and not className swaps: every seam the settings touch was
 * built token-first (--background, --font-prose, --lh-ink-strong, …), so
 * application is setProperty and nothing re-renders. First paint is the
 * layout's job: app/layout.tsx server-renders the theme's class and color
 * variables on <html> from the record, so no frame ever shows the wrong
 * theme; this provider owns every live switch after that.
 *
 * The provider is mounted at the ROOT LAYOUT level (like ActivityProvider):
 * every page picks appearance up on load. The settings page writes a
 * section, hands the new appearance here, and the vars move immediately.
 *
 * (The open-settings keyboard chord lives in components/keyboard-shortcuts.tsx
 * with the other navigations — mod+, pushes /settings from anywhere.)
 */

import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useInsertionEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import {
	BUILTIN_THEMES,
	DISCLOSURE_KINDS,
	effectiveColors,
	FACTORY_SETTINGS,
	resolveActiveTheme,
	resolveExpandByDefault,
	resolveTheme,
	themeVars,
	type AppearanceSettings,
	type RenderedMode,
	type Theme,
	type ThemeColors,
} from "@/src/core";
import { applyExpandByDefault } from "@/components/disclosure-store";

/** The resolved, fully-concrete appearance view (delta + factory merged). */
export function resolveAppearance(delta: AppearanceSettings | undefined) {
	const f = FACTORY_SETTINGS.appearance;
	return {
		theme: delta?.theme ?? f.theme,
		followSystem: delta?.followSystem ?? f.followSystem,
		lightTheme: delta?.lightTheme ?? f.lightTheme,
		darkTheme: delta?.darkTheme ?? f.darkTheme,
		background: delta?.background ?? f.background,
		colors: delta?.colors ?? f.colors,
		fontFamily: delta?.fontFamily ?? f.fontFamily,
		proseFontSize: delta?.proseFontSize ?? f.proseFontSize,
		codeLigatures: delta?.codeLigatures ?? f.codeLigatures,
		sessionNameSerif: delta?.sessionNameSerif ?? f.sessionNameSerif,
		compactSessionList: delta?.compactSessionList ?? f.compactSessionList,
		transcriptMaxWidth: delta?.transcriptMaxWidth ?? f.transcriptMaxWidth,
		adaptiveQuestions: delta?.adaptiveQuestions ?? f.adaptiveQuestions,
		mdRendering: {
			headingWeight: delta?.mdRendering?.headingWeight ?? f.mdRendering.headingWeight,
			boldColor: delta?.mdRendering?.boldColor ?? f.mdRendering.boldColor,
			italicColor: delta?.mdRendering?.italicColor ?? f.mdRendering.italicColor,
		},
		expandByDefault: resolveExpandByDefault(delta?.expandByDefault),
	};
}

/** Reading fonts the app ships itself (next/font in app/layout.tsx), by
 *  family name → the CSS variable carrying the bundled face. They work
 *  without being installed: an installed copy wins by name, the bundled
 *  one fills in otherwise. Exported for the font menu and tests. */
export const BUNDLED_READING_FONTS: Readonly<Record<string, string>> = {
	"JetBrains Mono": "var(--font-jetbrains)",
};

/** THE mapping: resolved appearance + active theme → the CSS variables to
 *  set on <html>. Colors: the theme with every override applied
 *  (core/themes.ts effectiveColors → themeVars). Type knobs: absent
 *  entries leave the stylesheet value in place. Pure — exported for tests. */
export function appearanceVars(
	a: ReturnType<typeof resolveAppearance>,
	theme: Theme,
): Record<string, string> {
	const vars: Record<string, string> = themeVars(effectiveColors(theme, a), theme.mode);
	if (a.fontFamily !== null) {
		const bundled = BUNDLED_READING_FONTS[a.fontFamily];
		vars["--font-prose"] = `"${a.fontFamily}", ${bundled ? `${bundled}, ` : ""}var(--font-sans3), ui-sans-serif, system-ui, sans-serif`;
	}
	// The ONE documented reading-size variable (typography round 4): prose,
	// inputs, and session titles all read it, so one setProperty moves them.
	vars["--lh-prose-size"] = `${a.proseFontSize}px`;
	// Code surfaces opt in to this token; never change prose or UI shaping.
	// "normal" permits the font's behavior rather than forcing glyph joining.
	vars["--lh-code-ligatures"] = a.codeLigatures ? "normal" : "none";
	// Session names: CMU Serif by default; the toggle swaps the title font
	// to the prose family — covers chat.tsx + new-session.tsx titles with
	// zero component edits (they use the .font-title utility).
	if (!a.sessionNameSerif) vars["--font-title"] = "var(--font-prose)";
	// The session transcript's maximum width (rem). Absent = Full: the
	// stylesheet's `none` returns, exactly today's full-width column.
	if (a.transcriptMaxWidth !== null) vars["--lh-transcript-max"] = `${a.transcriptMaxWidth}rem`;
	// Markdown heading weight (the emphasis inks ride the theme colors).
	vars["--lh-heading-weight"] = String(a.mdRendering.headingWeight);
	return vars;
}

/** Pure: the previously-applied names ABSENT from the next var set —
 *  these get removeProperty so the factory stylesheet value returns.
 *  (Owner repro, fix wave: resets and toggle-backs never reverted because
 *  application only ever SET properties — the removal half was missing.)
 *  Exported for tests. */
export function staleVarNames(
	prevNames: readonly string[],
	nextVars: Record<string, string>,
): string[] {
	return prevNames.filter((n) => !(n in nextVars));
}

/** The OS preference. Anything but an explicit light counts as dark. */
const PREFERS_LIGHT = "(prefers-color-scheme: light)";
const osPrefersDark = () => !window.matchMedia?.(PREFERS_LIGHT).matches;
function subscribeOsPreference(onChange: () => void) {
	const query = window.matchMedia?.(PREFERS_LIGHT);
	query?.addEventListener("change", onChange);
	return () => query?.removeEventListener("change", onChange);
}
const noSubscribe = () => () => {};

interface AppearanceContextValue {
	/** Resolved appearance (the record's delta over the factory). */
	appearance: ReturnType<typeof resolveAppearance>;
	/** The raw record delta — what a section write composes onto. */
	delta: AppearanceSettings | undefined;
	/** The active theme's variant (the class on <html>). */
	resolvedMode: RenderedMode;
	/** The active theme (Default when the record's id is gone). */
	activeTheme: Theme;
	/** The active theme with every override applied — what is on screen. */
	colors: ThemeColors;
	/** Presets, then imported customs. */
	themes: Theme[];
	/** Re-read the catalog after an import or a removal. */
	refreshThemes: () => Promise<void>;
	/** Called by the settings page after a successful section PUT. */
	onAppearanceChange: (delta: AppearanceSettings | undefined) => void;
}

const DEFAULT_CONTEXT_THEME = resolveTheme(undefined);

const AppearanceContext = createContext<AppearanceContextValue>({
	appearance: resolveAppearance(undefined),
	delta: undefined,
	resolvedMode: DEFAULT_CONTEXT_THEME.mode,
	activeTheme: DEFAULT_CONTEXT_THEME,
	colors: DEFAULT_CONTEXT_THEME.colors,
	themes: [...BUILTIN_THEMES],
	refreshThemes: async () => {},
	onAppearanceChange: () => {},
});

export function useAppearance() {
	return useContext(AppearanceContext);
}

export function AppearanceProvider({
	children,
	initialAppearance,
	initialTheme,
	initialLightTheme,
}: {
	children: React.ReactNode;
	/** The record's appearance delta, read server-side by the layout. */
	initialAppearance: AppearanceSettings | undefined;
	/** The theme the layout rendered (a custom one included). While
	 *  following the system it is the dark pick. */
	initialTheme: Theme;
	/** The light pick, while following the system: the catalog that would
	 *  resolve a custom one loads only after mount. */
	initialLightTheme?: Theme;
}) {
	const [delta, setDelta] = useState<AppearanceSettings | undefined>(initialAppearance);
	const [themes, setThemes] = useState<Theme[]>(() => [
		...BUILTIN_THEMES,
		...[initialTheme, initialLightTheme].filter((t) => t !== undefined && !t.builtin) as Theme[],
	]);
	const appliedRef = useRef<string>("");
	const appearance = useMemo(() => resolveAppearance(delta), [delta]);
	const followSystem = appearance.followSystem;
	// The OS preference matters only while following: off, no listener and a fixed value.
	const prefersDark = useSyncExternalStore(
		followSystem ? subscribeOsPreference : noSubscribe,
		followSystem ? osPrefersDark : () => true,
		() => true,
	);
	const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
	const activeTheme = useMemo(
		() => resolveActiveTheme(delta, prefersDark, themes.filter((t) => !t.builtin)),
		[delta, prefersDark, themes],
	);
	const mode = activeTheme.mode;
	const colors = useMemo(() => effectiveColors(activeTheme, appearance), [activeTheme, appearance]);

	// <html> changes hands at hydration:
	// 1. The server renders the saved theme. Following the system, it can't
	//    know the OS, so it renders the dark pick.
	// 2. Before first paint, the head script swaps in the light pick on a
	//    light OS, so the first frame is already right.
	// 3. While hydrating, this render must match the server's, so
	//    `prefersDark` is the server's dark guess and may be wrong. The
	//    effects below skip it (`hydrated` is false).
	// 4. Right after, React re-renders with `hydrated` true and the real OS
	//    preference. From then on the effects write what rendered.

	// The mode lives on <html> as a class, for every `.dark`/`.light` rule
	// and variant. A LAYOUT effect (the vars below apply earlier): descendants'
	// passive effects run after it, so anything reading computed tokens
	// (the graph canvas) sees the new mode, and the swap lands before paint.
	useLayoutEffect(() => {
		if (!hydrated) return;
		const root = document.documentElement;
		root.classList.toggle("dark", mode === "dark");
		root.classList.toggle("light", mode === "light");
	}, [hydrated, mode, initialTheme.mode]);

	// REMOVAL is half the job (owner repro, fix wave): a later write that
	// OMITS a var (empty font = factory, serif toggle back on) must clear
	// the previously-set inline value or the stale one wins forever. Every
	// var this effect has set is tracked; names absent from the new set are
	// removed so the stylesheet value returns.
	// An INSERTION effect: it runs before every layout effect of the
	// commit, descendants' included, so a descendant measuring text in a
	// layout effect (the adaptive question layout) already sees the new
	// font and sizes rather than the previous ones.
	const appliedVarsRef = useRef<Record<string, string>>({});
	useInsertionEffect(() => {
		if (!hydrated) return;
		const vars = appearanceVars(appearance, activeTheme);
		// The vars apply on every change — stringified as the change signal.
		const key = JSON.stringify(vars);
		if (appliedRef.current === key) return;
		appliedRef.current = key;
		const root = document.documentElement;
		for (const name of staleVarNames(Object.keys(appliedVarsRef.current), vars)) root.style.removeProperty(name);
		for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
		appliedVarsRef.current = vars;
	}, [hydrated, appearance, activeTheme]);

	// A refreshed server layout can rewrite <html>'s class/style while the
	// mounted provider holds a newer local save or, following the system,
	// shows the light pick over the server's dark one. Reapply the live vars
	// when the server-rendered palette changes, even within the same mode.
	// A LAYOUT effect: React writes <html> after this commit's insertion
	// effects, so reapplying there would lose to the server's colors.
	const serverKey = JSON.stringify(themeVars(effectiveColors(initialTheme, initialAppearance), initialTheme.mode));
	useLayoutEffect(() => {
		const root = document.documentElement;
		for (const [name, value] of Object.entries(appliedVarsRef.current)) root.style.setProperty(name, value);
	}, [serverKey]);

	// A changed Start expanded switch becomes the state of every block of
	// its kind, replacing any keyboard toggle of that kind.
	const expandByDefault = appearance.expandByDefault;
	const appliedExpandRef = useRef(expandByDefault);
	useEffect(() => {
		for (const kind of DISCLOSURE_KINDS) {
			if (expandByDefault[kind] !== appliedExpandRef.current[kind]) applyExpandByDefault(kind, expandByDefault[kind]);
		}
		appliedExpandRef.current = expandByDefault;
	}, [expandByDefault]);

	// The desktop shell's native chrome (window background, Windows/Linux
	// control overlay) follows the theme — absent in a browser.
	useEffect(() => {
		if (!hydrated) return;
		window.lh?.setAppearance?.({
			mode,
			background: colors.background,
			...(followSystem && { followSystem: true }),
		});
	}, [hydrated, mode, colors.background, followSystem]);

	const refreshThemes = useCallback(async () => {
		try {
			const res = await fetch("/api/themes");
			if (!res.ok) return;
			const body = (await res.json()) as { themes?: Theme[] };
			if (Array.isArray(body.themes)) setThemes(body.themes);
		} catch {
			/* the presets stay — not worth a crash */
		}
	}, []);

	// One catalog read per app load (the imported customs).
	useEffect(() => {
		void refreshThemes();
	}, [refreshThemes]);

	const onAppearanceChange = useCallback((next: AppearanceSettings | undefined) => {
		// There is no startup settings GET to race this save: the layout
		// seeds the record synchronously into the provider's initial state.
		setDelta(next);
	}, []);

	const value = useMemo(
		() => ({ appearance, delta, resolvedMode: mode, activeTheme, colors, themes, refreshThemes, onAppearanceChange }),
		[appearance, delta, mode, activeTheme, colors, themes, refreshThemes, onAppearanceChange],
	);
	return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}
