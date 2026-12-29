import {
	type ClineAccountUser,
	clearAccountTelemetryIdentity,
	identifyAccount,
	ProviderSettingsManager,
	persistClineAccountTelemetryIdentity,
	resolveClineAccountTelemetryIdentity,
	SqliteSessionStore,
} from "@severin/core";
import { identifyDesktopFeatureFlagsAccount } from "./feature-flags";
import { LOCAL_ENVIRONMENT_ID } from "./types";
import { findSessionRuntimeBinding, getRuntimeBinding } from "./context";
import { resolveDesktopTelemetryUser } from "./client-context";
import { mergePersistedSessionRecord } from "./commands";
import type { JsonRecord, SidecarContext } from "./types";

export function syncAccountContextFromResult(
	ctx: SidecarContext,
	manager: ProviderSettingsManager,
	operation: string,
	result: unknown,
): void {
	if (operation === "fetchMe") {
		const user = result as ClineAccountUser | undefined;
		if (user?.id) {
			const identity = resolveClineAccountTelemetryIdentity(user);
			ctx.telemetryUser = resolveDesktopTelemetryUser({
				accountId: identity.id,
				email: identity.email,
				organizationId: identity.organizationId,
			});
			identifyAccount(ctx.telemetry, identity);
			persistClineAccountTelemetryIdentity(manager, identity);
			void identifyDesktopFeatureFlagsAccount(
				{ id: user.id, email: user.email },
				{ logger: ctx.logger, telemetry: ctx.telemetry },
			);
		}
		return;
	}
}

export function syncAccountContextFromSettings(
	ctx: SidecarContext,
	manager: ProviderSettingsManager,
): void {
	const auth = manager.getProviderSettings("cline")?.auth;
	const accountId = auth?.accountId?.trim();
	if (!auth || !accountId) {
		syncSignedOutAccountContext(ctx);
		return;
	}
	ctx.telemetryUser = resolveDesktopTelemetryUser({
		accountId,
		organizationId: auth.organizationId,
	});
	identifyAccount(ctx.telemetry, {
		id: accountId,
		provider: "cline",
		organizationId: auth.organizationId,
		organizationName: auth.organizationName,
		memberId: auth.memberId,
	});
	void identifyDesktopFeatureFlagsAccount(
		{ id: accountId },
		{ logger: ctx.logger, telemetry: ctx.telemetry },
	);
}

export function syncSignedOutAccountContext(ctx: SidecarContext): void {
	const telemetryUser = resolveDesktopTelemetryUser();
	ctx.telemetryUser = telemetryUser;
	clearAccountTelemetryIdentity(ctx.telemetry, telemetryUser.distinctId);
	void identifyDesktopFeatureFlagsAccount(
		{},
		{ logger: ctx.logger, telemetry: ctx.telemetry },
	);
}

export async function getSessionFromSidecarManager(
	ctx: SidecarContext,
	sessionId: string,
	environmentId?: string,
): Promise<JsonRecord | undefined> {
	const store = new SqliteSessionStore();
	const binding = environmentId
		? getRuntimeBinding(ctx, environmentId)
		: await findSessionRuntimeBinding(ctx, sessionId);
	if (binding) {
		const session = await binding.sessionManager.get(sessionId);
		if (session) {
			const merged = mergePersistedSessionRecord(
				sessionId,
				session as unknown as JsonRecord,
				binding.kind === "local"
					? (store.get(sessionId) as unknown as JsonRecord | undefined)
					: undefined,
			);
			return {
				...merged,
				environmentId: binding.environmentId,
				remoteEnvironment:
					binding.kind === "ssh"
						? {
								id: binding.environmentId,
								name: binding.remote?.profile.name,
								host: binding.remote?.profile.host,
							}
						: undefined,
			};
		}
	}

	const persisted =
		!environmentId || environmentId === LOCAL_ENVIRONMENT_ID
			? (store.get(sessionId) as unknown as JsonRecord | undefined)
			: undefined;
	return persisted
		? {
				...mergePersistedSessionRecord(sessionId, persisted, persisted),
				environmentId: LOCAL_ENVIRONMENT_ID,
			}
		: undefined;
}

export function isSidebarSessionWithPrompt(session: JsonRecord): boolean {
	return typeof session.prompt === "string" && Boolean(session.prompt.trim());
}

