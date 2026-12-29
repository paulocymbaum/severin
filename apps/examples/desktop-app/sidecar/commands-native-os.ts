import { join } from "node:path";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";
import { execFile as execFileCb } from "node:child_process";

const execFileAsync = promisify(execFileCb);

export function openUrlInDefaultBrowser(url: string): Promise<void> {
	const platform = process.platform;
	// On Windows the URL must not pass through cmd.exe: `cmd /c start <url>`
	// re-parses metacharacters (&, ^, |) that are valid inside http(s) URLs,
	// turning a crafted URL into command execution. rundll32 hands the URL
	// straight to the protocol handler with no shell parsing.
	const spawned =
		platform === "darwin"
			? spawn("open", [url], { stdio: "ignore", detached: true })
			: platform === "win32"
				? spawn("rundll32", ["url.dll,FileProtocolHandler", url], {
						stdio: "ignore",
						detached: true,
					})
				: spawn("xdg-open", [url], {
						stdio: "ignore",
						detached: true,
					});
	// A missing opener binary emits an async "error" event; without a listener
	// it becomes an uncaught exception that kills the sidecar. Launchers hand
	// off to the browser and exit quickly, so a fast non-zero exit means the
	// handoff failed (xdg-open exits 3 when no handler is available; rundll32
	// exits 0 even on failure, so Windows stays best-effort). If the launcher
	// is still running after the grace window, assume the handoff worked
	// rather than blocking on a launcher that lingers.
	return new Promise((resolve, reject) => {
		const graceTimer = setTimeout(resolve, 2_000);
		spawned.once("spawn", () => {
			spawned.unref();
		});
		spawned.once("error", (error) => {
			clearTimeout(graceTimer);
			reject(new Error(`could not open browser: ${error.message}`));
		});
		spawned.once("exit", (code) => {
			clearTimeout(graceTimer);
			if (code === 0 || code === null) {
				resolve();
			} else {
				reject(new Error(`browser opener exited with code ${code}`));
			}
		});
	});
}

export function openFileInEditor(filePath: string): void {
	const platform = process.platform;
	const cmd =
		platform === "darwin" ? "open" : platform === "win32" ? "cmd" : "xdg-open";
	const cmdArgs =
		platform === "win32" ? ["/c", "start", "", filePath] : [filePath];
	const child = spawn(cmd, cmdArgs, { stdio: "ignore", detached: true });
	// An unhandled child error event would crash the sidecar process.
	child.once("error", () => {});
	child.unref();
}

// The macOS app shell launches the sidecar with a minimal GUI PATH
// (/usr/bin:/bin:...), so editor CLIs installed under /usr/local/bin or
// /opt/homebrew/bin are often not resolvable. `macApps` lets `open -a`
// find the app bundle regardless of PATH.
interface CodeEditorDefinition {
	id: string;
	label: string;
	cli: string;
	macApps: string[];
}

// Order doubles as the auto-open preference when no editor is requested.
const CODE_EDITOR_CATALOG: readonly CodeEditorDefinition[] = [
	{
		id: "vscode",
		label: "VS Code",
		cli: "code",
		macApps: ["Visual Studio Code"],
	},
	{ id: "cursor", label: "Cursor", cli: "cursor", macApps: ["Cursor"] },
	{ id: "windsurf", label: "Windsurf", cli: "windsurf", macApps: ["Windsurf"] },
	{ id: "zed", label: "Zed", cli: "zed", macApps: ["Zed"] },
	{
		id: "vscode-insiders",
		label: "VS Code Insiders",
		cli: "code-insiders",
		macApps: ["Visual Studio Code - Insiders"],
	},
	{
		id: "sublime",
		label: "Sublime Text",
		cli: "subl",
		macApps: ["Sublime Text"],
	},
	{
		id: "intellijidea",
		label: "IntelliJ IDEA",
		cli: "idea",
		macApps: ["IntelliJ IDEA", "IntelliJ IDEA CE"],
	},
	{ id: "xcode", label: "Xcode", cli: "xed", macApps: ["Xcode"] },
];

export async function findExecutableOnPath(name: string): Promise<string | null> {
	try {
		const locator = process.platform === "win32" ? "where" : "which";
		const { stdout } = await execFileAsync(locator, [name], {
			encoding: "utf8",
		});
		return stdout.split("\n")[0]?.trim() || null;
	} catch {
		return null;
	}
}

// cmd.exe re-parses metacharacters inside arguments even when quoted (the
// reason Node refuses to spawn .cmd files without a shell), so strings that
// could smuggle a second command must never reach it.
const WINDOWS_CMD_UNSAFE_PATTERN = /[&|^<>%!"\r\n]/;

export function isMacAppInstalled(app: string): boolean {
	return (
		existsSync(`/Applications/${app}.app`) ||
		existsSync(join(homedir(), "Applications", `${app}.app`))
	);
}

// Installed editors change rarely; cache briefly so composer UI refreshes do
// not re-run a batch of `which` lookups on every open.
const EDITOR_CATALOG_CACHE_TTL_MS = 60_000;
let editorCatalogCache: {
	fetchedAt: number;
	editors: Array<{ id: string; label: string }>;
} | null = null;

/** Editors the current machine can actually launch, in catalog order. */
export async function listAvailableCodeEditors(): Promise<
	Array<{ id: string; label: string }>
> {
	const now = Date.now();
	if (
		editorCatalogCache &&
		now - editorCatalogCache.fetchedAt < EDITOR_CATALOG_CACHE_TTL_MS
	) {
		return editorCatalogCache.editors;
	}
	const availability = await Promise.all(
		CODE_EDITOR_CATALOG.map(
			async (editor) =>
				(await findExecutableOnPath(editor.cli)) !== null ||
				(process.platform === "darwin" &&
					editor.macApps.some(isMacAppInstalled)),
		),
	);
	const editors = CODE_EDITOR_CATALOG.filter(
		(_, index) => availability[index],
	).map(({ id, label }) => ({ id, label }));
	editorCatalogCache = { fetchedAt: now, editors };
	return editors;
}

/** Launches `executable filePath` detached; false if the CLI is unusable. */
export function launchEditorCli(executable: string, filePath: string): boolean {
	// Windows `where` resolves editor CLIs to .cmd/.bat shims, which
	// spawn() cannot launch directly — route those through cmd.exe.
	const isWindowsShim =
		process.platform === "win32" && /\.(cmd|bat)$/i.test(executable);
	if (isWindowsShim && WINDOWS_CMD_UNSAFE_PATTERN.test(executable)) {
		return false;
	}
	const child = isWindowsShim
		? spawn("cmd", ["/c", executable, filePath], {
				stdio: "ignore",
				detached: true,
			})
		: spawn(executable, [filePath], {
				stdio: "ignore",
				detached: true,
			});
	// Spawn failures surface as async error events; without a listener
	// they crash the sidecar. Fall back to the OS default opener so the
	// click still opens the file.
	child.once("error", () => {
		openFileInEditor(filePath);
	});
	child.unref();
	return true;
}

export async function launchMacApp(app: string, filePath: string): Promise<boolean> {
	try {
		await execFileAsync("open", ["-a", app, filePath]);
		return true;
	} catch {
		return false;
	}
}

/** Returns the launcher that handled the file, for logging/UI feedback. */
export async function openFileInCodeEditor(
	filePath: string,
	editorId?: string,
): Promise<string> {
	if (
		process.platform === "win32" &&
		WINDOWS_CMD_UNSAFE_PATTERN.test(filePath)
	) {
		throw new Error(
			"File path contains characters that cannot be passed safely to the Windows shell",
		);
	}
	if (editorId && editorId !== "default") {
		const editor = CODE_EDITOR_CATALOG.find((entry) => entry.id === editorId);
		if (!editor) {
			throw new Error(`Unknown editor: ${editorId}`);
		}
		const executable = await findExecutableOnPath(editor.cli);
		if (executable && launchEditorCli(executable, filePath)) {
			return editor.label;
		}
		if (process.platform === "darwin") {
			for (const app of editor.macApps) {
				if (await launchMacApp(app, filePath)) {
					return editor.label;
				}
			}
		}
		throw new Error(`${editor.label} is not available on this machine`);
	}
	if (!editorId) {
		for (const editor of CODE_EDITOR_CATALOG) {
			const executable = await findExecutableOnPath(editor.cli);
			if (executable && launchEditorCli(executable, filePath)) {
				return editor.cli;
			}
		}
		if (process.platform === "darwin") {
			for (const editor of CODE_EDITOR_CATALOG) {
				for (const candidate of editor.macApps) {
					if (await launchMacApp(candidate, filePath)) {
						return candidate;
					}
				}
			}
		}
	}
	openFileInEditor(filePath);
	return "system default";
}

// ---------------------------------------------------------------------------
// Main command router
// ---------------------------------------------------------------------------

