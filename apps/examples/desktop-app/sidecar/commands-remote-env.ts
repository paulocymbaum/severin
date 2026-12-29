import { RemoteEnvironmentService } from "@severin/core";
import {
	broadcastEvent,
	disconnectRemoteSessionRuntime,
	findSessionRuntimeBinding,
	getRuntimeBinding,
} from "./context";
import { resolveDesktopRemoteHelper } from "./remote-helper";
import { LOCAL_ENVIRONMENT_ID } from "./types";
import type { SidecarContext } from "./types";

const remoteEnvironmentTransitionTails = new WeakMap<
	SidecarContext,
	Promise<void>
>();

export function withRemoteEnvironmentTransition<T>(
	ctx: SidecarContext,
	operation: () => Promise<T>,
): Promise<T> {
	const previous =
		remoteEnvironmentTransitionTails.get(ctx) ?? Promise.resolve();
	const result = previous.then(operation, operation);
	const tail = result.then(
		() => undefined,
		() => undefined,
	);
	remoteEnvironmentTransitionTails.set(ctx, tail);
	void tail.finally(() => {
		if (remoteEnvironmentTransitionTails.get(ctx) === tail) {
			remoteEnvironmentTransitionTails.delete(ctx);
		}
	});
	return result;
}

export function activeRemoteEnvironmentState(ctx: SidecarContext): {
	activeEnvironmentId: string;
	activeProfileId: string | null;
} {
	const binding = ctx.runtimeBindings.get(ctx.activeEnvironmentId);
	if (binding?.kind === "ssh") {
		return {
			activeEnvironmentId: binding.environmentId,
			activeProfileId: binding.environmentId,
		};
	}
	return {
		activeEnvironmentId: LOCAL_ENVIRONMENT_ID,
		activeProfileId: null,
	};
}

export function broadcastLocalEnvironment(
	ctx: SidecarContext,
	details: { reason?: string; message?: string } = {},
): void {
	broadcastEvent(ctx, "remote_environment_changed", {
		status: "disconnected",
		activeProfileId: null,
		activeEnvironmentId: LOCAL_ENVIRONMENT_ID,
		environmentId: LOCAL_ENVIRONMENT_ID,
		workspaceRoot: ctx.localWorkspaceRoot,
		...details,
	});
}

export function getRemoteEnvironmentService(
	ctx: SidecarContext,
): RemoteEnvironmentService {
	if (!ctx.remoteEnvironments) {
		ctx.remoteEnvironments = new RemoteEnvironmentService({
			dependencies: {
				resolveHelperBinary: async (target) =>
					resolveDesktopRemoteHelper(target),
			},
			onStatusChange: (status) => {
				broadcastEvent(ctx, "remote_environment_status", status);
			},
			onConnectionLost: (status) => {
				const binding = ctx.runtimeBindings.get(status.profileId);
				if (binding?.kind !== "ssh") return;
				const wasActive = ctx.activeEnvironmentId === status.profileId;
				void disconnectRemoteSessionRuntime(ctx, status.profileId)
					.catch((error) => {
						ctx.logger?.log("Failed to dispose dead SSH runtime", {
							error,
							environmentId: status.profileId,
							severity: "warn",
						});
					})
					.finally(() => {
						if (
							!wasActive ||
							ctx.activeEnvironmentId !== LOCAL_ENVIRONMENT_ID
						) {
							return;
						}
						broadcastLocalEnvironment(ctx, {
							reason: "tunnel_error",
							message: status.message,
						});
					});
			},
		});
	}
	return ctx.remoteEnvironments;
}

export function requestedEnvironmentId(
	args: Record<string, unknown> | undefined,
): string | undefined {
	if (typeof args?.environmentId !== "string") return undefined;
	const environmentId = args.environmentId.trim();
	return environmentId || undefined;
}

export function getCommandRuntimeBinding(
	ctx: SidecarContext,
	args: Record<string, unknown> | undefined,
) {
	const environmentId = requestedEnvironmentId(args) ?? ctx.activeEnvironmentId;
	return getRuntimeBinding(ctx, environmentId);
}

export async function getCommandSessionBinding(
	ctx: SidecarContext,
	sessionId: string,
	args: Record<string, unknown> | undefined,
) {
	const environmentId = requestedEnvironmentId(args);
	return environmentId
		? getRuntimeBinding(ctx, environmentId)
		: await findSessionRuntimeBinding(ctx, sessionId);
}

