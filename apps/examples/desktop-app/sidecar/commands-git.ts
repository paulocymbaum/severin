import { execFile } from "node:child_process";
import { basename, dirname, join } from "node:path";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { resolveClineDir } from "@severin/shared/storage";
import { getRuntimeBinding } from "./context";
import { removePathIfExists } from "./commands";
import type { SidecarContext } from "./types";

const execFileAsync = promisify(execFile);

export async function runGit(
	ctx: SidecarContext,
	binding: ReturnType<typeof getRuntimeBinding>,
	cwd: string,
	args: string[],
): Promise<string | undefined> {
	if (binding.kind === "ssh") {
		const remote = ctx.remoteEnvironments;
		if (!remote) throw new Error("Remote environment service is unavailable");
		const result = await remote
			.run(binding.environmentId, { command: "git", args, cwd })
			.catch(() => undefined);
		return result?.stdout;
	}
	const result = await execFileAsync("git", args, {
		cwd,
		encoding: "utf8",
	}).catch(() => undefined);
	return result?.stdout;
}

export async function currentGitBranch(
	ctx: SidecarContext,
	binding: ReturnType<typeof getRuntimeBinding>,
	cwd?: string,
): Promise<string | undefined> {
	const targetCwd = cwd?.trim() || binding.workspaceRoot;
	const current = await runGit(ctx, binding, targetCwd, [
		"branch",
		"--show-current",
	]);
	return current?.trim() || undefined;
}

export async function listGitBranches(
	ctx: SidecarContext,
	binding: ReturnType<typeof getRuntimeBinding>,
	cwd?: string,
): Promise<{ current?: string; branches?: string[] }> {
	const targetCwd = cwd?.trim() || binding.workspaceRoot;
	const [current, branchesOutput] = await Promise.all([
		currentGitBranch(ctx, binding, targetCwd),
		runGit(ctx, binding, targetCwd, [
			"for-each-ref",
			"--format=%(refname:short)",
			"refs/heads",
		]),
	]);
	const branches = (branchesOutput ?? "")
		.split("\n")
		.map((value) => value.trim())
		.filter(Boolean);
	return { current, branches };
}

/** Where task worktrees live; honors `CLINE_DIR` like the rest of the Cline dir. */
export function taskWorktreesRoot(): string {
	return join(resolveClineDir(), "worktrees");
}

/**
 * Creates a git worktree for the repo containing `cwd` and checks out a fresh
 * branch in it, so a task can run isolated from the user's working tree.
 * Mirrors the CLI's `--worktree` layout: `~/.cline/worktrees/<id>/<repo>`.
 */
export async function createGitWorktree(
	cwd: string,
): Promise<{ path: string; branch: string }> {
	const { stdout } = await execFileAsync(
		"git",
		["rev-parse", "--show-toplevel"],
		{ cwd, encoding: "utf8" },
	).catch(() => {
		throw new Error(`Not a git repository: ${cwd}`);
	});
	const repoRoot = stdout.trim();
	const id = randomUUID().replaceAll("-", "").slice(0, 5);
	const branch = `cline/${id}`;
	const worktreePath = join(
		taskWorktreesRoot(),
		id,
		basename(repoRoot) || "workspace",
	);
	mkdirSync(dirname(worktreePath), { recursive: true });
	await execFileAsync(
		"git",
		["-C", repoRoot, "worktree", "add", "-b", branch, worktreePath, "HEAD"],
		{ encoding: "utf8" },
	);
	return { path: worktreePath, branch };
}

/** True for paths of the exact `~/.cline/worktrees/<id>/<repo>` shape. */
export function isTaskWorktreePath(path: string): boolean {
	return path.length > 0 && dirname(dirname(path)) === taskWorktreesRoot();
}

/**
 * Removes a worktree created by `createGitWorktree`, discarding any
 * uncommitted work in it, and deletes its `cline/<id>` branch. Only that
 * generated branch is deleted: if the task switched the worktree to another
 * branch, that branch (and its commits) is kept. Paths outside
 * `~/.cline/worktrees` are left alone. Best-effort: failures are logged.
 */
export async function removeTaskWorktree(
	ctx: SidecarContext,
	worktreePath: string,
): Promise<{ path: string; repoRoot?: string }> {
	const git = (args: string[]) =>
		execFileAsync("git", ["-C", worktreePath, ...args], {
			encoding: "utf8",
		}).then((result) => result.stdout.trim());
	const branch = `cline/${basename(dirname(worktreePath))}`;
	let repoRoot: string | undefined;
	try {
		const commonDir = await git([
			"rev-parse",
			"--path-format=absolute",
			"--git-common-dir",
		]);
		repoRoot = dirname(commonDir);
		await git(["worktree", "remove", "--force", worktreePath]);
		await execFileAsync("git", ["-C", repoRoot, "branch", "-D", branch], {
			encoding: "utf8",
		}).catch(() => undefined);
	} catch (error) {
		ctx.logger?.error?.("Failed to remove task worktree", {
			worktreePath,
			error,
		});
	}
	// The `<id>` directory that held the worktree.
	removePathIfExists(dirname(worktreePath), { recursive: true });
	return { path: worktreePath, repoRoot };
}

