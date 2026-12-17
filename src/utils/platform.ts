import { execSync } from "child_process";
import { Platform } from "obsidian";

/**
 * Shell escaping utilities for different platforms.
 */

/**
 * Escape a shell argument for Windows cmd.exe.
 * Only wraps in double quotes if the argument contains spaces or special characters.
 *
 * In cmd.exe:
 * - Double quotes are escaped by doubling them: " → ""
 * - Percent signs are escaped by doubling them: % → %% (to prevent environment variable expansion)
 */
export function escapeShellArgWindows(arg: string): string {
	// Escape percent signs and double quotes
	const escaped = arg.replace(/%/g, "%%").replace(/"/g, '""');

	// Only wrap in quotes if contains spaces or special characters that need quoting
	if (/[\s&()<>|^]/.test(arg)) {
		return `"${escaped}"`;
	}
	return escaped;
}

/**
 * How to spawn a command that is a `.cmd` shim on Windows (`npm`). Node can't
 * start one without a shell there: a bare `npm` is ENOENT (no `npm.exe`), and
 * `npm.cmd` is EINVAL since Node's 2024 `.cmd` hardening. So on Windows it
 * runs through cmd, each argument passed through `escapeShellArgWindows`;
 * elsewhere it spawns directly. Only for plugin-constant arguments: cmd
 * still expands `%VAR%` and `!` under that escaping, so never pass user text.
 */
export function prepareShimSpawn(
	command: string,
	args: string[],
): { command: string; args: string[]; shell: boolean } {
	if (Platform.isWin) {
		return { command, args: args.map(escapeShellArgWindows), shell: true };
	}
	return { command, args, shell: false };
}

/**
 * Resolve the login shell for the current platform.
 * Uses $SHELL environment variable when available (covers NixOS, etc.),
 * falls back to platform defaults (/bin/zsh on macOS, /bin/sh on Linux).
 */
export function getLoginShell(): string {
	if (process.env.SHELL) {
		return process.env.SHELL;
	}
	return Platform.isMacOS ? "/bin/zsh" : "/bin/sh";
}

/**
 * Escape a shell argument for Bash/Zsh/POSIX shells.
 * Wraps the argument in single quotes and escapes internal single quotes
 * using the '\'' idiom (end quote, escaped quote, start quote).
 *
 * Example: hello'world → 'hello'\''world'
 */
export function escapeShellArgBash(arg: string): string {
	return `'${arg.replace(/'/g, "'\\''")}'`;
}

/**
 * Cache for the full Windows PATH to avoid repeated registry queries.
 * `undefined` = not read yet; `null` = the read failed (remembered for the
 * session so a blocked `reg.exe` isn't retried on every lookup).
 */
let cachedFullPath: string | null | undefined = undefined;

export interface WindowsPathOptions {
	/**
	 * Re-read the registry instead of using the cached copy. Pass it for agent
	 * launch, in-plugin install and user-started lookups, so an agent installed
	 * after the last read is found (I390). Terminals keep the cached copy.
	 */
	fresh?: boolean;
}

/**
 * Get the full Windows PATH environment variable from the registry.
 *
 * Electron apps launched from shortcuts don't inherit the full user PATH, and
 * a process PATH never sees folders an installer adds after launch. This reads
 * the system and user PATH from the registry and joins them the way Windows
 * builds a new process's PATH: system first, then user.
 *
 * Synchronous (`reg query`): callers on the renderer pay two short blocking
 * reads per fresh call.
 *
 * @returns The full PATH string, or null if unable to retrieve
 */
export function getFullWindowsPath(
	options: WindowsPathOptions = {},
): string | null {
	if (!Platform.isWin) {
		return null;
	}

	if (!options.fresh && cachedFullPath !== undefined) {
		return cachedFullPath;
	}

	try {
		const systemPath = execSync(
			'reg query "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment" /v Path',
			{ encoding: "utf8", windowsHide: true },
		);

		// A user with no user-level PATH is normal; don't fail the whole read.
		let userPath = "";
		try {
			userPath = execSync('reg query "HKCU\\Environment" /v Path', {
				encoding: "utf8",
				windowsHide: true,
			});
		} catch {
			userPath = "";
		}

		const paths: string[] = [];
		const systemPathValue = parseRegQueryOutput(systemPath);
		const userPathValue = parseRegQueryOutput(userPath);
		if (systemPathValue) {
			paths.push(systemPathValue);
		}
		if (userPathValue) {
			paths.push(userPathValue);
		}

		cachedFullPath = paths.length > 0 ? paths.join(";") : null;
	} catch {
		// Keep a good earlier read; remember the failure only if there is none.
		if (typeof cachedFullPath !== "string") cachedFullPath = null;
	}
	return cachedFullPath;
}

/**
 * Expand `%VAR%` references the way Windows does for REG_EXPAND_SZ values
 * (I390). Names resolve against Obsidian's own environment, case-insensitive
 * as Windows names are. Unknown names stay as written, so a variable an
 * installer creates after Obsidian started is not expanded until restart.
 */
function expandWindowsEnvVars(value: string): string {
	return value.replace(/%([^%;]+)%/g, (whole, name: string) => {
		const key = Object.keys(process.env).find(
			(k) => k.toLowerCase() === name.toLowerCase(),
		);
		const v = key ? process.env[key] : undefined;
		return v ?? whole;
	});
}

/**
 * Parse the output of `reg query` command to extract the PATH value.
 * Only REG_EXPAND_SZ values get `%VAR%` expansion, matching Windows.
 */
function parseRegQueryOutput(output: string): string | null {
	// Registry output format:
	// HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Control\Session Manager\Environment
	//     Path    REG_EXPAND_SZ    C:\Windows\system32;C:\Windows;...
	const lines = output.split("\n");
	for (const line of lines) {
		const trimmed = line.trim();
		if (trimmed.toLowerCase().startsWith("path")) {
			const match = trimmed.match(/Path\s+REG_(EXPAND_)?SZ\s+(.+)/i);
			if (match) {
				const value = match[2].trim();
				return match[1] ? expandWindowsEnvVars(value) : value;
			}
		}
	}
	return null;
}

/**
 * Get enhanced environment variables for Windows.
 *
 * Merges the registry PATH into the base env's PATH: the base entries keep
 * their order and come first, and registry folders not already present are
 * appended. Windows env names are case-insensitive and the inherited key is
 * usually `Path`, so the base PATH is found whatever its case, and the result
 * carries exactly one `PATH` key (two keys that differ only in case make the
 * child's PATH depend on which one Node picks).
 *
 * @param baseEnv - The base environment variables to enhance
 * @param options - `fresh: true` re-reads the registry (see WindowsPathOptions)
 * @returns Enhanced environment variables with full PATH
 */
export function getEnhancedWindowsEnv(
	baseEnv: NodeJS.ProcessEnv,
	options: WindowsPathOptions = {},
): NodeJS.ProcessEnv {
	if (!Platform.isWin) {
		return baseEnv;
	}

	// One PATH key, even when the registry read fails, so later
	// `env.PATH = …` writes (Node folder, overrides) can't shadow `Path`.
	const env: NodeJS.ProcessEnv = { ...baseEnv };
	const pathKeys = Object.keys(env).filter((k) => k.toLowerCase() === "path");
	// The last key wins: launch spreads process.env (`Path`) before the
	// agent's Environment variables, so a user's `PATH=` override comes last.
	const existingPath =
		pathKeys
			.map((k) => env[k])
			.filter((v): v is string => v !== undefined && v !== "")
			.pop() ?? "";
	for (const k of pathKeys) {
		delete env[k];
	}

	const fullPath = getFullWindowsPath(options);
	if (!fullPath) {
		if (existingPath) env.PATH = existingPath;
		return env;
	}

	const combinedPaths = existingPath.split(";").filter((p) => p.length > 0);
	for (const p of fullPath.split(";").filter((p) => p.length > 0)) {
		if (!combinedPaths.some((ep) => ep.toLowerCase() === p.toLowerCase())) {
			combinedPaths.push(p);
		}
	}

	env.PATH = combinedPaths.join(";");
	return env;
}

/**
 * Set an env variable, matching an existing name case-insensitively on
 * Windows (where `Path` and `PATH` are the same variable), so the new value
 * replaces the old instead of sitting beside it under a second key.
 */
export function setEnvVar(
	env: NodeJS.ProcessEnv,
	name: string,
	value: string,
): void {
	if (Platform.isWin) {
		for (const k of Object.keys(env)) {
			if (k !== name && k.toLowerCase() === name.toLowerCase()) {
				delete env[k];
			}
		}
	}
	env[name] = value;
}

/**
 * Clear the cached PATH (useful for testing or when PATH might have changed).
 */
export function clearWindowsPathCache(): void {
	cachedFullPath = undefined;
}

/**
 * Convert Windows path to WSL path format.
 * Example: C:\Users\name\vault → /mnt/c/Users/name/vault
 *
 * Note: This function is only called in WSL mode on Windows.
 */
export function convertWindowsPathToWsl(windowsPath: string): string {
	// Normalize backslashes to forward slashes
	const normalized = windowsPath.replace(/\\/g, "/");

	// Match drive letter pattern: C:/... or C:\...
	const match = normalized.match(/^([A-Za-z]):(\/.*)/);

	if (match) {
		const driveLetter = match[1].toLowerCase();
		const pathPart = match[2];
		return `/mnt/${driveLetter}${pathPart}`;
	}

	return windowsPath;
}

/**
 * Convert WSL path to Windows path format.
 * Example: /mnt/c/Users/name/vault → C:\Users\name\vault
 *
 * Note: This function is only called in WSL mode on Windows.
 */
export function convertWslPathToWindows(wslPath: string): string {
	const match = wslPath.match(/^\/mnt\/([a-zA-Z])\/(.*)/);

	if (match) {
		const driveLetter = match[1].toUpperCase();
		const pathPart = match[2].replace(/\//g, "\\");
		return `${driveLetter}:\\${pathPart}`;
	}

	return wslPath;
}

/**
 * Compare two directory paths accounting for Windows ↔ WSL format differences.
 */
export function isSameDirectory(pathA: string, pathB: string): boolean {
	if (pathA === pathB) return true;

	const normalize = (p: string): string => {
		const win = convertWslPathToWindows(p);
		return win.replace(/\\/g, "/").replace(/\/+$/, "");
	};

	const a = normalize(pathA);
	const b = normalize(pathB);

	return Platform.isWin ? a.toLowerCase() === b.toLowerCase() : a === b;
}

// Source ~/.profile only when it is a readable regular file. The wrapper runs
// under `sh -c` (dash on Ubuntu), where a failed `.` is a special-builtin
// error that exits the shell, so a missing profile would stop the agent
// command from running (I453, upstream Agent Client #462 / f7a1c01).
const WSL_SOURCE_PROFILE =
	"if [ -f ~/.profile ] && [ -r ~/.profile ]; then " +
	". ~/.profile 2>/dev/null; fi; ";

/**
 * Build a WSL shell wrapper that sources ~/.profile when it is readable,
 * detects the user's $SHELL, and falls back to /bin/sh for non-POSIX shells
 * (fish, elvish, nushell, xonsh).
 *
 * IMPORTANT: wsl.exe pre-expands $VAR references using WSL environment
 * variables before passing them to the Linux shell. Intermediate variables
 * (e.g., s=$SHELL; exec $s) will NOT work because wsl.exe expands $s to
 * empty. Always reference $SHELL or ${SHELL:-/bin/sh} directly.
 *
 * @param innerCommand - The POSIX command to execute inside the login shell
 * @returns The full wrapper command string to pass as argument to `sh -c`
 */
export function buildWslShellWrapper(innerCommand: string): string {
	const innerEscaped = innerCommand.replace(/'/g, "'\\''");
	return (
		WSL_SOURCE_PROFILE +
		`case \${SHELL:-/bin/sh} in ` +
		`*/fish|*/elvish|*/nushell|*/xonsh) exec /bin/sh -l -c '${innerEscaped}';; ` +
		`*) exec \${SHELL:-/bin/sh} -l -c '${innerEscaped}';; ` +
		`esac`
	);
}

/**
 * Wrap a command to run inside WSL using wsl.exe.
 * Generates wsl.exe command with proper arguments for executing commands in WSL environment.
 */
export function wrapCommandForWsl(
	command: string,
	args: string[],
	cwd: string,
	distribution?: string,
	additionalPath?: string,
): { command: string; args: string[] } {
	// Validate working directory path
	// Check for UNC paths (\\server\share) which are not supported by WSL
	if (/^\\\\/.test(cwd)) {
		throw new Error(
			`UNC paths are not supported in WSL mode: ${cwd}. Please use a local drive path.`,
		);
	}

	const wslCwd = convertWindowsPathToWsl(cwd);

	// Verify path conversion succeeded (if it was a Windows path with drive letter)
	// If conversion failed, wslCwd will be the same as cwd but still match Windows path pattern
	if (wslCwd === cwd && /^[A-Za-z]:[\\/]/.test(cwd)) {
		throw new Error(`Failed to convert Windows path to WSL format: ${cwd}`);
	}

	// Build wsl.exe arguments
	const wslArgs: string[] = [];

	// Specify WSL distribution if provided
	if (distribution) {
		// Validate distribution name (alphanumeric, dot, dash, underscore only)
		if (!/^[a-zA-Z0-9._-]+$/.test(distribution)) {
			throw new Error(`Invalid WSL distribution name: ${distribution}`);
		}
		wslArgs.push("-d", distribution);
	}

	// Build command to execute inside WSL
	// Use login shell (-l) to inherit PATH from user's shell profile
	const escapedArgs = args.map(escapeShellArgBash).join(" ");
	const argsString = escapedArgs.length > 0 ? ` ${escapedArgs}` : "";

	// Add additional PATH if provided (e.g., for Node.js)
	let pathPrefix = "";
	if (additionalPath) {
		const wslPath = convertWindowsPathToWsl(additionalPath);
		// Quote PATH value to handle paths with spaces
		pathPrefix = `export PATH="${escapePathForShell(wslPath)}:$PATH"; `;
	}

	const innerCommand = `${pathPrefix}cd ${escapeShellArgBash(wslCwd)} && ${command}${argsString}`;
	wslArgs.push("sh", "-c", buildWslShellWrapper(innerCommand));

	return {
		command: "C:\\Windows\\System32\\wsl.exe",
		args: wslArgs,
	};
}

/**
 * Escape a path value for use in shell PATH variable (double-quoted context).
 * Escapes double quotes and backslashes for use within double quotes.
 */
function escapePathForShell(path: string): string {
	return path.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * Result of platform-specific command preparation.
 */
export interface PreparedCommand {
	/** The command to pass to spawn() */
	command: string;
	/** The arguments to pass to spawn() */
	args: string[];
	/** Whether spawn() should use shell: true (Windows non-WSL only) */
	needsShell: boolean;
}

/**
 * Prepare a command for execution by wrapping it in the appropriate
 * platform-specific shell.
 *
 * - **WSL**: Wraps via wrapCommandForWsl (wsl.exe → sh -c → login shell)
 * - **macOS/Linux**: Wraps in login shell (-l -c) with optional PATH injection
 * - **Windows non-WSL**: Escapes for cmd.exe (shell: true)
 *
 * @param command - The command to execute
 * @param args - Command arguments
 * @param cwd - Working directory
 * @param options - Platform and configuration options
 * @returns Prepared command ready for spawn()
 */
export function prepareShellCommand(
	command: string,
	args: string[],
	cwd: string,
	options: {
		/** Whether WSL mode is enabled (Windows only) */
		wslMode: boolean;
		/** WSL distribution name */
		wslDistribution?: string;
		/** Node.js directory to inject into PATH (absolute path only) */
		nodeDir?: string;
		/**
		 * When true, always escape command and args with single quotes.
		 * When false, pass command as-is if args is empty (allows shell
		 * to parse pipes, &&, etc. in tool_call commands).
		 * Default: true
		 */
		alwaysEscape?: boolean;
	},
): PreparedCommand {
	const alwaysEscape = options.alwaysEscape ?? true;

	// WSL mode (Windows only)
	if (Platform.isWin && options.wslMode) {
		const wrapped = wrapCommandForWsl(
			command,
			args,
			cwd,
			options.wslDistribution,
			options.nodeDir,
		);
		return {
			command: wrapped.command,
			args: wrapped.args,
			needsShell: false,
		};
	}

	// macOS / Linux — login shell
	if (Platform.isMacOS || Platform.isLinux) {
		const shell = getLoginShell();
		let commandString: string;
		if (args.length > 0 || alwaysEscape) {
			commandString = [command, ...args]
				.map(escapeShellArgBash)
				.join(" ");
		} else {
			commandString = command;
		}

		// Prepend PATH export if nodeDir is provided
		if (options.nodeDir) {
			const escapedNodeDir = options.nodeDir.replace(/'/g, "'\\''");
			commandString = `export PATH='${escapedNodeDir}':"$PATH"; ${commandString}`;
		}

		return {
			command: shell,
			args: ["-l", "-c", commandString],
			needsShell: false,
		};
	}

	// Windows (non-WSL) — cmd.exe
	if (args.length > 0 || alwaysEscape) {
		return {
			command: escapeShellArgWindows(command),
			args: args.map(escapeShellArgWindows),
			needsShell: true,
		};
	}
	return { command, args, needsShell: true };
}

/**
 * Platform-aware modifier-key labels for user-facing hint text.
 *
 * The gesture *behavior* is already platform-adaptive — it routes through
 * Obsidian's `Keymap.isModEvent` and the `Mod` scope token, so the platform
 * Mod key (⌘ on macOS, Ctrl on Windows/Linux) works without branching. These
 * labels only fix the *displayed* hints so non-macOS users see the keys their
 * keyboard actually has instead of Mac glyphs. The branch is macOS-vs-not, so
 * Linux gets the same Ctrl/Alt/Shift form as Windows (matching what Obsidian's
 * own `Mod` maps to on Linux).
 *
 * This is the "normalize variance once at the edge" pattern: the platform
 * choice lives here only; consumers read these labels and never branch on
 * `Platform.isMacOS` inline.
 */

/** Platform "Mod" key: ⌘ on macOS, Ctrl on Windows/Linux. */
export const MOD_KEY = Platform.isMacOS ? "⌘" : "Ctrl";
/** Alt/Option key: ⌥ on macOS, Alt on Windows/Linux. */
export const ALT_KEY = Platform.isMacOS ? "⌥" : "Alt";
/** Shift key: ⇧ on macOS, Shift on Windows/Linux. */
export const SHIFT_KEY = Platform.isMacOS ? "⇧" : "Shift";
/** Enter/Return key: ↵ on macOS, Enter on Windows/Linux. */
export const ENTER_KEY = Platform.isMacOS ? "↵" : "Enter";

/**
 * Join modifier/key labels into a combo for hint text. macOS concatenates
 * glyphs (`⌘↵`, `⌘⇧↵`); other platforms join with `+` (`Ctrl+Enter`,
 * `Ctrl+Shift+Enter`).
 */
export function modCombo(...keys: string[]): string {
	return keys.join(Platform.isMacOS ? "" : "+");
}
