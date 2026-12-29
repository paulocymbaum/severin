import type { ProviderConfig } from "@severin/core";
import { broadcastEvent } from "./context";
import type { SidecarContext } from "./types";

type DesktopDebugLogLevel = "debug" | "info" | "error";

export function sanitizeDiagnosticUrl(value: string | undefined): string | undefined {
	if (!value) return undefined;
	try {
		const url = new URL(value);
		url.username = "";
		url.password = "";
		url.search = "";
		url.hash = "";
		return url.toString();
	} catch {
		return "[invalid URL]";
	}
}

export function sanitizeDiagnosticFailure(
	error: unknown,
	providerConfig: ProviderConfig | undefined,
): string {
	let message = error instanceof Error ? error.message : String(error);
	const sanitizedBaseUrl = sanitizeDiagnosticUrl(providerConfig?.baseUrl);
	if (providerConfig?.baseUrl && sanitizedBaseUrl) {
		message = message.replaceAll(providerConfig.baseUrl, sanitizedBaseUrl);
	}
	const secrets = [
		providerConfig?.apiKey,
		providerConfig?.accessToken,
		...Object.values(providerConfig?.headers ?? {}),
	];
	for (const secret of secrets) {
		const value = secret?.trim();
		if (value) {
			message = message.replaceAll(value, "[redacted]");
		}
	}
	return message;
}

export function emitDesktopDebugLog(
	ctx: SidecarContext,
	level: DesktopDebugLogLevel,
	message: string,
	metadata?: Record<string, unknown>,
): void {
	if (level === "error") {
		ctx.logger?.error?.(message, metadata);
	} else if (level === "info") {
		ctx.logger?.log(message, metadata);
	} else {
		ctx.logger?.debug(message, metadata);
	}
	broadcastEvent(ctx, "desktop_debug_log", {
		scope: "voice-input",
		level,
		message,
		timestamp: new Date().toISOString(),
		metadata,
	});
}
