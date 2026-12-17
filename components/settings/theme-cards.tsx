"use client";
/**
 * THE THEME PICKER (theme wave, 2026-11-04): a grid of theme cards — the
 * presets, then the imported customs, then the dashed "Import JSON" card —
 * under a header that names the active theme and offers "Export JSON".
 * With Follow system on, the grid splits into a light and a dark group,
 * each with its own pick; an import lands in the group of its own mode,
 * whichever group's card was used.
 *
 * Each card previews its theme with literal colors (never the page's live
 * tokens): an "Aa ai" sample on the theme background (text + accent ink)
 * and four dots — surface, accent, error, success. Picking a card only
 * changes the setting its grid edits; overrides ride along untouched. Imports POST
 * the file's JSON to /api/themes (the server validates; its error shows in
 * the import card). Export downloads the ACTIVE theme with every override
 * applied — re-importing it reproduces what is on screen.
 */

import { useRef, useState } from "react";
import { CheckIcon, DownloadIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import {
	exportThemeFile,
	resolveSystemTheme,
	SYSTEM_THEME_KEY,
	type AppearanceSettings,
	type Theme,
	type ThemeMode,
} from "@/src/core";
import { SettingsRow, Toggle } from "./controls.tsx";

/** The selected card's frame: a 2px gap in the dialog surface, then a 1px
 *  ring in the theme accent (the check by the name does the rest). */
const SELECTED_FRAME = "shadow-[0_0_0_2px_var(--card),0_0_0_3px_var(--lh-accent)]";

function Dot({ color, edge }: { color: string; edge?: string }) {
	return (
		<span
			aria-hidden
			className="size-3 rounded-full"
			style={{ background: color, ...(edge ? { border: `1px solid ${edge}` } : {}) }}
		/>
	);
}

/** The literal-color miniature: never reads the page tokens. */
function Preview({ theme }: { theme: Theme }) {
	const c = theme.colors;
	return (
		<span
			aria-hidden
			className="flex h-11 items-center justify-between rounded-md border px-3"
			style={{ background: c.background, borderColor: c.border }}
		>
			<span className="font-prose text-xl font-semibold" style={{ color: c.text }}>
				Aa <i className="font-normal" style={{ color: c.accent }}>ai</i>
			</span>
			<span className="flex gap-1.5">
				<Dot color={c.surface} edge={c.border} />
				<Dot color={c.accent} />
				<Dot color={c.error} />
				<Dot color={c.success} />
			</span>
		</span>
	);
}

/** Save a JSON file through a transient object URL (browser + Electron). */
function downloadJson(filename: string, data: unknown) {
	const url = URL.createObjectURL(new Blob([`${JSON.stringify(data, null, "\t")}\n`], { type: "application/json" }));
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	a.click();
	URL.revokeObjectURL(url);
}

/** The dashed "Import JSON" card. Its error shows on the card used. */
function ImportCard({ testid, onImported }: { testid: string; onImported: (theme: Theme) => void }) {
	const fileRef = useRef<HTMLInputElement>(null);
	const [importError, setImportError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const importFile = async (file: File) => {
		setImportError(null);
		let body: unknown;
		try {
			body = JSON.parse(await file.text());
		} catch {
			setImportError(`${file.name} is not valid JSON`);
			return;
		}
		setBusy(true);
		try {
			const res = await fetch("/api/themes", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(body),
			});
			const out = (await res.json().catch(() => ({}))) as { theme?: Theme; error?: string };
			if (!res.ok || !out.theme) {
				setImportError(out.error ?? `import failed (${res.status})`);
				return;
			}
			onImported(out.theme);
		} catch {
			setImportError("import failed (network)");
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<button
				type="button"
				data-testid={testid}
				disabled={busy}
				onClick={() => fileRef.current?.click()}
				className="flex min-h-27 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-muted-foreground/50 p-3 text-center font-ui text-xs text-muted-foreground transition-colors hover:text-foreground"
			>
				<UploadIcon className="size-4" />
				<span>Import JSON</span>
				{importError ? (
					<span data-testid={`${testid}-error`} className="text-error">{importError}</span>
				) : (
					<span className="text-muted-foreground/70">name · mode · colors</span>
				)}
			</button>
			<input
				ref={fileRef}
				type="file"
				accept=".json,application/json"
				hidden
				data-testid={`${testid}-file`}
				onChange={(e) => {
					const file = e.target.files?.[0];
					e.target.value = ""; // the same file can be picked again
					if (file) void importFile(file);
				}}
			/>
		</>
	);
}

/** One grid of theme cards with one selection, ending in the import card. */
function ThemeGrid({
	themes,
	selectedId,
	importTestid,
	onSelect,
	onRemoved,
	onImported,
}: {
	themes: readonly Theme[];
	selectedId: string;
	importTestid: string;
	onSelect: (id: string) => void;
	onRemoved: (theme: Theme) => void;
	onImported: (theme: Theme) => void;
}) {
	const remove = async (theme: Theme) => {
		const res = await fetch(`/api/themes/${encodeURIComponent(theme.id)}`, { method: "DELETE" }).catch(() => null);
		if (res?.ok) onRemoved(theme);
	};

	return (
		<div className="grid grid-cols-3 gap-3">
			{themes.map((theme) => {
				const selected = theme.id === selectedId;
				return (
					<div key={theme.id} className="relative min-w-0">
						<button
							type="button"
							data-testid={`theme-card-${theme.id}`}
							aria-pressed={selected}
							onClick={() => onSelect(theme.id)}
							className={cn(
								"flex w-full flex-col gap-2.5 rounded-lg border border-border bg-background p-3 text-left transition-colors",
								selected ? SELECTED_FRAME : "hover:border-muted-foreground/50",
							)}
						>
							<Preview theme={theme} />
							<span className={cn("flex items-center justify-between gap-2", !theme.builtin && "pr-6")}>
								<span className="flex min-w-0 items-center gap-1.5 font-prose text-base">
									{selected && <CheckIcon className="size-3.5 shrink-0" strokeWidth={2.5} />}
									<span className="truncate">{theme.name}</span>
								</span>
								<span className="shrink-0 rounded-sm border border-border px-1.5 font-ui text-xs uppercase tracking-wider text-muted-foreground">
									{theme.builtin ? theme.mode : "custom"}
								</span>
							</span>
						</button>
						{!theme.builtin && (
							<button
								type="button"
								aria-label={`Remove ${theme.name}`}
								data-testid={`theme-remove-${theme.id}`}
								onClick={() => void remove(theme)}
								className="absolute right-3 bottom-3 flex size-5 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-error"
							>
								<Trash2Icon className="size-3.5" />
							</button>
						)}
					</div>
				);
			})}
			<ImportCard testid={importTestid} onImported={onImported} />
		</div>
	);
}

const SYSTEM_GROUPS: readonly { mode: ThemeMode; label: string }[] = [
	{ mode: "light", label: "Light theme" },
	{ mode: "dark", label: "Dark theme" },
];

/** The Theme row of Settings → Appearance (see the file header). */
export function ThemeCards({
	themes,
	active,
	appearance,
	onFollowSystem,
	onSelect,
	onRemoved,
	onImported,
}: {
	/** Presets, then customs (the provider's catalog). */
	themes: readonly Theme[];
	/** The theme on screen — what the header names and the export writes. */
	active: Theme;
	/** The record delta — the picks, and the overrides the export applies. */
	appearance: AppearanceSettings | undefined;
	onFollowSystem: (on: boolean) => void;
	/** A card was picked in the grid that edits `key`. */
	onSelect: (key: "theme" | "lightTheme" | "darkTheme", id: string) => void;
	/** After a successful DELETE (the catalog must be re-read). */
	onRemoved: (theme: Theme) => void;
	/** After a successful import (the catalog must be re-read). */
	onImported: (theme: Theme) => void;
}) {
	const follow = appearance?.followSystem === true;
	const customs = themes.filter((t) => !t.builtin);

	return (
		<div data-testid="row-theme" className="flex flex-col gap-3 py-1">
			<div className="flex items-end justify-between gap-4">
				<span className="min-w-0">
					<span className="block font-prose text-(length:--lh-prose-size)">Theme</span>
					<span data-testid="theme-hint" className="block text-xs text-muted-foreground/70">
						{active.name} · {active.mode}{follow && " · following system"} · sets every color below
					</span>
				</span>
				<button
					type="button"
					data-testid="theme-export"
					onClick={() => downloadJson(`${active.id}.json`, exportThemeFile(active, appearance))}
					className="flex h-7 shrink-0 items-center gap-2 rounded-sm border border-border bg-background px-2 font-ui text-xs text-foreground transition-colors hover:border-muted-foreground/50"
				>
					<DownloadIcon className="size-3.5" />
					Export JSON
				</button>
			</div>
			<SettingsRow
				label="Follow system"
				hint="Automatically apply your system's theme preference"
				testid="row-follow-system"
			>
				<Toggle checked={follow} label="Follow system" onChange={onFollowSystem} />
			</SettingsRow>
			{follow ? (
				SYSTEM_GROUPS.map(({ mode, label }) => (
					<div key={mode} role="group" aria-label={label} data-testid={`theme-group-${mode}`} className="flex flex-col gap-3">
						<p className="mt-1 text-xs uppercase tracking-widest text-muted-foreground">{label}</p>
						<ThemeGrid
							themes={themes.filter((t) => t.mode === mode)}
							selectedId={resolveSystemTheme(appearance, mode, customs).id}
							importTestid={`theme-import-${mode}`}
							onSelect={(id) => onSelect(SYSTEM_THEME_KEY[mode], id)}
							onRemoved={onRemoved}
							onImported={onImported}
						/>
					</div>
				))
			) : (
				<ThemeGrid
					themes={themes}
					selectedId={active.id}
					importTestid="theme-import"
					onSelect={(id) => onSelect("theme", id)}
					onRemoved={onRemoved}
					onImported={onImported}
				/>
			)}
		</div>
	);
}
