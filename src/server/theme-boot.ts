/**
 * THE FIRST-PAINT THEME (theme wave, 2026-11-04): what app/layout.tsx puts
 * on <html> before any client code runs — the record's appearance, the
 * active theme (a preset or an imported file; Default when the id is gone)
 * and its color variables with every override applied. Following the
 * system, that is the dark pick plus a script that swaps in the light one
 * before paint. Read the record and only the selected custom files (the
 * layout calls connection() first, so this never bakes into a prerender).
 */

import {
	effectiveColors,
	followSystemScript,
	isBuiltinThemeId,
	resolveActiveTheme,
	themeVars,
	type AppearanceSettings,
	type Theme,
} from "../core";
import { themeStore } from "../store/themes.ts";
import { readSettings } from "../store/settings.ts";

/** Everything the layout needs for a flash-free first paint. */
export interface ThemeBoot {
	appearance: AppearanceSettings | undefined;
	/** The rendered theme; while following the system, the dark pick. */
	theme: Theme;
	/** The CSS variables for <html style>. */
	vars: Record<string, string>;
	/** Following the system only: the light pick, and the inline <head>
	 *  script that applies it before paint on a light OS. */
	lightTheme?: Theme;
	script?: string;
}

/** Read the record and selected custom files; resolve the themes and their vars. */
export function readThemeBoot(): ThemeBoot {
	const appearance = readSettings()?.appearance;
	const follow = appearance?.followSystem === true;
	const ids = follow ? [appearance.lightTheme, appearance.darkTheme] : [appearance?.theme];
	const customs = ids.flatMap((id) => {
		const custom = id && !isBuiltinThemeId(id) ? themeStore.readTheme(id) : null;
		return custom ? [custom] : [];
	});
	const varsOf = (t: Theme) => themeVars(effectiveColors(t, appearance), t.mode);
	const theme = resolveActiveTheme(appearance, true, customs);
	const boot = { appearance, theme, vars: varsOf(theme) };
	if (!follow) return boot;
	const lightTheme = resolveActiveTheme(appearance, false, customs);
	return { ...boot, lightTheme, script: followSystemScript(varsOf(lightTheme)) };
}
