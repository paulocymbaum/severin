import { basename, dirname, join, posix } from "node:path";
import { homedir } from "node:os";
import { execFile, spawn } from "node:child_process";
import { realpathSync, readdirSync, statSync } from "node:fs";
import { promisify } from "node:util";
import { RemoteEnvironmentService } from "@severin/core";
import { formatSessionSearchPreview, formatSessionSearchTitle } from "@severin/shared";
import { getRuntimeBinding } from "./context";
import { searchWorkspaceFiles } from "./session-data/search";
import type { JsonRecord, SidecarContext } from "./types";

const execFileAsync = promisify(execFile);
const REMOTE_FILE_SEARCH_SCRIPT =
	"if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then " +
	"git -c core.quotePath=false ls-files --cached --others --exclude-standard; " +
	"else find . -type d '(' -name .git -o -name node_modules ')' -prune -o -type f -print; fi | " +
	`head -c 262144`;

export async function withSearchDeadline<T>(
	promise: Promise<T>,
	timeoutMs: number,
): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<never>((_, reject) => {
				timer = setTimeout(
					() => reject(new Error("Session search timed out")),
					timeoutMs,
				);
			}),
		]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}

export function metadataSessionSearchHits(
	value: unknown,
	query: string,
): JsonRecord[] {
	if (!Array.isArray(value)) return [];
	const normalizedQuery = query.toLocaleLowerCase();
	return value.flatMap((item) => {
		if (!item || typeof item !== "object") return [];
		const session = item as JsonRecord;
		const metadata =
			session.metadata && typeof session.metadata === "object"
				? (session.metadata as JsonRecord)
				: {};
		const sessionId = String(session.sessionId ?? "").trim();
		if (!sessionId) return [];
		const rawTitle = String(
			metadata.title ?? session.title ?? session.prompt ?? sessionId,
		).trim();
		const prompt = String(session.prompt ?? metadata.prompt ?? "");
		const title = formatSessionSearchTitle(rawTitle) || sessionId;
		const workspaceRoot = String(session.workspaceRoot ?? session.cwd ?? "");
		const searchable = [rawTitle, prompt, workspaceRoot, session.model]
			.join("\n")
			.toLocaleLowerCase();
		if (!searchable.includes(normalizedQuery)) return [];
		return [
			{
				sessionId,
				documentId: `${sessionId}:metadata`,
				ordinal: -1,
				role: "session",
				startedAt: String(session.startedAt ?? session.createdAt ?? ""),
				workspaceRoot,
				title,
				snippet: formatSessionSearchPreview("session", prompt || title),
				score: 0,
			},
		];
	});
}

// ---------------------------------------------------------------------------
// Git helpers
// ---------------------------------------------------------------------------

// Resolves to git's stdout, or undefined when the command fails (e.g. the
// workspace is not a repository). Over SSH each call is its own ssh session.
export async function searchRemoteWorkspaceFiles(
	ctx: SidecarContext,
	binding: ReturnType<typeof getRuntimeBinding>,
	args?: Record<string, unknown>,
): Promise<string[]> {
	if (binding.kind !== "ssh" || !ctx.remoteEnvironments) {
		return await searchWorkspaceFiles(
			{ localWorkspaceRoot: binding.workspaceRoot },
			args,
		);
	}
	const root =
		typeof args?.workspaceRoot === "string" && args.workspaceRoot.trim()
			? args.workspaceRoot.trim()
			: binding.workspaceRoot;
	const query =
		typeof args?.query === "string" ? args.query.trim().toLowerCase() : "";
	const limit =
		typeof args?.limit === "number" && Number.isFinite(args.limit)
			? Math.max(1, Math.min(50, Math.trunc(args.limit)))
			: 10;
	const result = await ctx.remoteEnvironments.run(binding.environmentId, {
		command: "sh",
		args: ["-c", REMOTE_FILE_SEARCH_SCRIPT],
		cwd: root,
	});
	// A byte cap can split a path. Discard the incomplete final record.
	const output = result.stdout.slice(0, result.stdout.lastIndexOf("\n") + 1);
	const rank = (path: string): number => {
		if (!query) return 3;
		const lower = path.toLowerCase();
		if (lower.startsWith(query)) return 0;
		if (lower.includes(`/${query}`)) return 1;
		if (lower.includes(query)) return 2;
		return Number.POSITIVE_INFINITY;
	};
	return output
		.split("\n")
		.map((path) => path.trim().replace(/^\.\//, ""))
		.filter(Boolean)
		.map((path) => ({ path, rank: rank(path) }))
		.filter((entry) => Number.isFinite(entry.rank))
		.sort((left, right) =>
			left.rank === right.rank
				? left.path.localeCompare(right.path)
				: left.rank - right.rank,
		)
		.slice(0, limit)
		.map((entry) => entry.path);
}

// Directory browsing is intentionally bounded at both the entry and transport
// levels. Remote directory names are NUL-delimited so whitespace and shell
// metacharacters remain data, and the selected path is passed as a positional
// argument through RemoteEnvironmentService.run rather than interpolated into
// the static shell program.
const WORKSPACE_DIRECTORY_ENTRY_LIMIT = 200;
const REMOTE_DIRECTORY_OUTPUT_LIMIT_BYTES = 256 * 1024;
const REMOTE_DIRECTORY_LIST_SCRIPT =
	`find -L "$1" -mindepth 1 -maxdepth 1 -type d -print0 | ` +
	`head -c ${REMOTE_DIRECTORY_OUTPUT_LIMIT_BYTES}`;

type WorkspaceDirectoryListResult = {
	environmentId: string;
	currentPath: string;
	parentPath: string | null;
	entries: Array<{ name: string; path: string }>;
	truncated: boolean;
};

export function parentLocalPath(path: string): string | null {
	const parent = dirname(path);
	return parent === path ? null : parent;
}

export function parentRemotePath(path: string): string | null {
	const parent = posix.dirname(path);
	return parent === path ? null : parent;
}

export async function listWorkspaceDirectories(
	ctx: SidecarContext,
	environmentId: string,
	path?: string,
): Promise<WorkspaceDirectoryListResult> {
	const binding = getRuntimeBinding(ctx, environmentId);
	const requestedPath = path && path.trim().length > 0 ? path : undefined;
	if (binding.kind === "local") {
		const currentPath = realpathSync(requestedPath || homedir());
		if (!statSync(currentPath).isDirectory()) {
			throw new Error(`Workspace path is not a directory: ${currentPath}`);
		}
		const directories = readdirSync(currentPath, { withFileTypes: true })
			.filter((entry) => {
				if (entry.isDirectory()) return true;
				if (!entry.isSymbolicLink()) return false;
				try {
					return statSync(join(currentPath, entry.name)).isDirectory();
				} catch {
					return false;
				}
			})
			.map((entry) => ({
				name: entry.name,
				path: join(currentPath, entry.name),
			}))
			.sort(
				(left, right) =>
					left.name.localeCompare(right.name) ||
					left.path.localeCompare(right.path),
			);
		return {
			environmentId: binding.environmentId,
			currentPath,
			parentPath: parentLocalPath(currentPath),
			entries: directories.slice(0, WORKSPACE_DIRECTORY_ENTRY_LIMIT),
			truncated: directories.length > WORKSPACE_DIRECTORY_ENTRY_LIMIT,
		};
	}

	const remote = ctx.remoteEnvironments;
	if (!remote) throw new Error("Remote environment service is unavailable");
	const home = binding.remote?.homeDir ?? binding.workspaceRoot;
	const canonicalResult = await remote.run(binding.environmentId, {
		command: "pwd",
		args: ["-P"],
		cwd: requestedPath || home,
	});
	const currentPath = canonicalResult.stdout.replace(/\r?\n$/, "");
	if (!currentPath.startsWith("/") || /[\0\r\n]/.test(currentPath)) {
		throw new Error("SSH host returned an invalid canonical directory path");
	}
	const listResult = await remote.run(binding.environmentId, {
		command: "sh",
		args: [
			"-c",
			REMOTE_DIRECTORY_LIST_SCRIPT,
			"cline-list-workspace-directories",
			currentPath,
		],
	});
	const outputEndedAtBoundary =
		listResult.stdout.length === 0 || listResult.stdout.endsWith("\0");
	const encodedPaths = listResult.stdout.split("\0");
	if (encodedPaths.at(-1) === "" || !outputEndedAtBoundary) {
		encodedPaths.pop();
	}
	const paths = Array.from(new Set(encodedPaths.filter(Boolean))).sort((a, b) =>
		a.localeCompare(b),
	);
	return {
		environmentId: binding.environmentId,
		currentPath,
		parentPath: parentRemotePath(currentPath),
		entries: paths
			.slice(0, WORKSPACE_DIRECTORY_ENTRY_LIMIT)
			.map((entryPath) => ({
				name: posix.basename(entryPath),
				path: entryPath,
			})),
		truncated:
			paths.length > WORKSPACE_DIRECTORY_ENTRY_LIMIT ||
			!outputEndedAtBoundary ||
			Buffer.byteLength(listResult.stdout) >=
				REMOTE_DIRECTORY_OUTPUT_LIMIT_BYTES,
	};
}

// ---------------------------------------------------------------------------
// Routine schedule helpers (in-process via shared hub server)
// ---------------------------------------------------------------------------

