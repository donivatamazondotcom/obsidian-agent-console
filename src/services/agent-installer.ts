/**
 * In-plugin agent installer (first-run activation, mechanism (i)).
 *
 * Runs the one-line global npm install for an npm-backed built-in agent, using
 * the same login-shell PATH the agent spawn uses (so `npm` resolves the same
 * way the CLIs do — the I-FRO1 fix). Streams output to a callback and resolves
 * with a structured result.
 *
 * Feasibility note (2026-06-28 probe): a global install succeeds on Homebrew /
 * version-manager prefixes but fails with EACCES on system-node prefixes
 * (`/usr/local`, `/usr`) where the plugin cannot sudo. So a failure is NOT
 * exceptional — `summarizeInstallFailure` turns it into plain guidance and the
 * caller keeps the Copy-command fallback visible.
 *
 * The spawn is injectable (`spawnFn`) and the env can be supplied directly, so
 * the pure decision logic is unit-testable without spawning a real process.
 */
import { spawn } from "child_process";
import {
	buildAgentSearchPath,
	getShellPath,
	withSearchPath,
	type AgentSearchInputs,
} from "../utils/paths";
import { t } from "../i18n";
import { prepareShimSpawn } from "../utils/platform";

export interface InstallResult {
	/** True only on a clean exit (code 0). */
	ok: boolean;
	/** Process exit code, or null when the spawn itself failed. */
	exitCode: number | null;
	/** Plain-language guidance when !ok (no raw stack). */
	message?: string;
}

/** Minimal child-process shape we depend on — keeps spawnFn easy to fake. */
export interface InstallProcess {
	stdout: { on(ev: "data", cb: (chunk: Buffer | string) => void): void } | null;
	stderr: { on(ev: "data", cb: (chunk: Buffer | string) => void): void } | null;
	on(ev: "close", cb: (code: number | null) => void): void;
	on(ev: "error", cb: (err: Error) => void): void;
}

export type InstallSpawn = (
	command: string,
	args: string[],
	options: { env: NodeJS.ProcessEnv; shell?: boolean; windowsHide?: boolean },
) => InstallProcess;

/** The command + args for a global npm install of `npmPackage@latest`. */
export function buildInstallArgs(npmPackage: string): {
	command: string;
	args: string[];
} {
	return { command: "npm", args: ["install", "-g", `${npmPackage}@latest`] };
}

/**
 * Turn a non-zero exit / spawn error into plain-language guidance. Always
 * steers the user to the Copy-command fallback, since the common failures
 * (missing npm, EACCES) are resolved in their own terminal.
 */
export function summarizeInstallFailure(
	exitCode: number | null,
	output: string,
): string {
	const text = output.toLowerCase();
	if (
		exitCode === 127 ||
		// cmd.exe's documented not-recognized errorlevel. Through Node's shell
		// spawn it exited 1 in the Windows 11 probe, so the text check decides.
		exitCode === 9009 ||
		text.includes("command not found") ||
		text.includes("npm: not found") ||
		text.includes("'npm' is not recognized") ||
		text.includes("enoent")
	) {
		return t("chat.installer.noNpm");
	}
	if (text.includes("eacces") || text.includes("permission denied")) {
		return t("chat.installer.needsPermission");
	}
	if (
		text.includes("etimedout") ||
		text.includes("enotfound") ||
		text.includes("network")
	) {
		return t("chat.installer.noNetwork");
	}
	return t("chat.installer.didntFinish");
}

/** Global search inputs when the caller passes none (no agent env PATH). */
const NO_SEARCH_INPUTS: AgentSearchInputs = {
	envPath: undefined,
	nodePath: "",
	wslMode: false,
};

/**
 * Build the install env from the shared search PATH (`buildAgentSearchPath`
 * with the login-shell PATH), so `npm` resolves exactly as the agent spawn
 * and the first-run `npm` probe do. The store passes its global search
 * inputs; an agent's own env PATH never routes `npm`.
 */
export async function buildInstallEnv(
	searchInputs: AgentSearchInputs = NO_SEARCH_INPUTS,
): Promise<NodeJS.ProcessEnv> {
	const path = await buildAgentSearchPath(searchInputs, {
		includeShellPath: true,
		shellPath: getShellPath,
		// An npm or Node installed while Obsidian runs must be found (I390).
		freshRegistry: true,
	});
	return withSearchPath(process.env, path);
}

/**
 * Run `npm install -g <npmPackage>@latest`, streaming output to `onOutput`.
 * Never throws — a spawn failure or non-zero exit resolves to `{ ok: false }`
 * with plain-language `message`.
 */
export async function installAgent(
	npmPackage: string,
	opts: {
		onOutput?: (chunk: string) => void;
		/** Injectable spawn for tests; defaults to child_process.spawn. */
		spawnFn?: InstallSpawn;
		/** Pre-built env for tests; defaults to buildInstallEnv(searchInputs). */
		env?: NodeJS.ProcessEnv;
		/** The store's global search inputs (nodePath, WSL). */
		searchInputs?: AgentSearchInputs;
	} = {},
): Promise<InstallResult> {
	// npm is a `.cmd` shim on Windows, which only a shell can start (I405).
	const install = buildInstallArgs(npmPackage);
	const { command, args, shell } = prepareShimSpawn(install.command, install.args);
	const env = opts.env ?? (await buildInstallEnv(opts.searchInputs));
	const doSpawn =
		opts.spawnFn ?? (spawn);

	return new Promise<InstallResult>((resolve) => {
		let output = "";
		let proc: InstallProcess;
		try {
			// windowsHide: no console window flashes for the install's cmd.
			proc = doSpawn(command, args, { env, shell, windowsHide: true });
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			resolve({
				ok: false,
				exitCode: null,
				message: summarizeInstallFailure(null, msg),
			});
			return;
		}
		const onData = (chunk: Buffer | string) => {
			const s = typeof chunk === "string" ? chunk : chunk.toString();
			output += s;
			opts.onOutput?.(s);
		};
		proc.stdout?.on("data", onData);
		proc.stderr?.on("data", onData);
		proc.on("error", (err) => {
			resolve({
				ok: false,
				exitCode: null,
				message: summarizeInstallFailure(null, err.message),
			});
		});
		proc.on("close", (code) => {
			resolve(
				code === 0
					? { ok: true, exitCode: 0 }
					: {
							ok: false,
							exitCode: code,
							message: summarizeInstallFailure(code, output),
						},
			);
		});
	});
}
