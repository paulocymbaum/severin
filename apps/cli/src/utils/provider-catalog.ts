import {
	listLocalProviders as internalListLocalProviders,
	type ProviderSettingsManager,
} from "@severin/core";

export async function listLocalProviders(
	manager: ProviderSettingsManager,
): ReturnType<typeof internalListLocalProviders> {
	return await internalListLocalProviders(manager, {
		isClinePassEnabled: true,
	});
}
