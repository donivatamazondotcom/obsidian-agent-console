/**
 * I498: how the settings-import preview labels an agent's API key, and which
 * statuses count toward the re-link warning. Pure; used by
 * ui/ImportSettingsModal.
 */
import type { TranslationKey } from "../i18n";

/**
 * What happens to an agent's API key on import:
 * - "none": source has no key for this agent.
 * - "by-reference": source apiKeySecretId resolves in this vault's shared
 *   secret store; ports with no re-link.
 * - "needs-relink": source references a secret id absent from this vault;
 *   the user must re-link the key after import.
 * - "will-migrate-plaintext": source has a legacy plaintext apiKey; it is
 *   migrated into secretStorage on apply().
 * - "kept": the source's key isn't in this vault's keychain and the agent's
 *   current key, which is, stays.
 */
export type ImportKeyStatus =
	| "none"
	| "by-reference"
	| "needs-relink"
	| "will-migrate-plaintext"
	| "kept";

type KeyStatus = ImportKeyStatus;

/** The label shown after an agent's command, or null for none. */
export function importKeyStatusLabelKey(status: KeyStatus): TranslationKey | null {
	switch (status) {
		case "by-reference":
			return "modals.importSettings.keyPorted";
		case "will-migrate-plaintext":
			return "modals.importSettings.keyMigrated";
		case "needs-relink":
			return "modals.importSettings.needsRelink";
		case "kept":
			return "modals.importSettings.keyKept";
		case "none":
			return null;
	}
}

/** Whether the status asks the user to re-link a key after importing. */
export function countsAsRelink(status: KeyStatus): boolean {
	return status === "needs-relink";
}
