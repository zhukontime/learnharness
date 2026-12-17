/**
 * DELETE /api/themes/[id] (theme wave, 2026-11-04) — remove an imported
 * theme. Presets cannot be removed (400); an unknown id is a 404. Every
 * setting that names the removed theme (the single theme and both Follow
 * system picks) returns to its fallback, and every color override stays
 * exactly as it was.
 */

import { isBuiltinThemeId, THEME_SETTINGS } from "@/src/core";
import { readSettingsRecord, themeStore, writeSettingsRecord } from "@/src/server";

export const dynamic = "force-dynamic";

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
	const { id } = await ctx.params;
	if (isBuiltinThemeId(id)) return Response.json({ error: `"${id}" is a built-in theme` }, { status: 400 });
	const theme = themeStore.readTheme(id);
	if (!theme) return Response.json({ error: `unknown theme "${id}"` }, { status: 404 });
	themeStore.deleteTheme(id);
	const record = readSettingsRecord();
	const appearance = { ...record?.appearance };
	const named = THEME_SETTINGS.filter(({ key }) => appearance[key] === id);
	for (const { key, fallback } of named) appearance[key] = fallback;
	if (record && named.length > 0) writeSettingsRecord({ ...record, appearance });
	return Response.json({ theme });
}
