/**
 * Helper adapter architecture, A2 (repo check): agent differences live only
 * in adapters.
 *
 * Built on the TypeScript compiler API. In the scanned files and functions
 * it finds, outside the named adapter allowlist:
 *
 * - any reference to `isKiroV3` (a parameter declaration is not a read);
 * - any `kiroEngine` or `kiroCli…` read;
 * - an agent-ID read: an equality test or `switch` on `agentId` /
 *   `currentAgentId`, or a built-in agent key as a string literal (passing an
 *   agent ID along as data is not a read);
 * - a `source` read on a `TrackedSession`-typed value, except as an argument
 *   to a logger call.
 *
 * A named function is a function declaration, a class method or accessor,
 * or a `const` whose initializer is an arrow function or a `useCallback(...)`
 * call. A whole-file entry excludes that file's allowlisted functions.
 *
 * The scanner is driven red on synthetic source first, so a green run on the
 * repo means the repo is clean, not that the scanner sees nothing.
 *
 * Spec: [[Helper adapter architecture]] § Rule, A2.
 */
import * as path from "path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../../..");

/** Whole files scanned (minus their allowlisted functions). */
const SCANNED_FILES = [
	"src/acp/helper-sessions.ts",
	"src/acp/engine-turn.ts",
	"src/acp/acp-handler.ts",
	"src/resolvers/helper-tray.ts",
	"src/resolvers/helper-tab.ts",
	"src/ui/helper-link-ports.ts",
	"src/resolvers/notify-row.ts",
	// [[Claude Code Helpers]] U26: the mirror host is shared code too.
	"src/acp/child-history.ts",
	"src/resolvers/read-only-tab.ts",
	// runLiveHelperOpen moved here (sub-agent tabs §6).
	"src/ui/helper-open.ts",
];

/** Named functions scanned inside files that are not scanned whole. */
const SCANNED_FUNCTIONS: Record<string, readonly string[]> = {
	"src/acp/acp-client.ts": [
		"getHelperTraits",
		"getAttachedTraits",
		"cancelHelper",
		"attach",
		"beginAttached",
		"loadAttachedHelper",
		"getHelperRows",
	],
	"src/ui/ChatView.tsx": ["handleHelperLinked", "runHelperLinked", "openHelperTab", "planHelperLink"],
};

/**
 * The adapters: named functions that may read the agent. Whole adapter files
 * (`kiro-v3.ts`, `kiro-session-parsers.ts`, `subagent-sessions.ts`) are never
 * scanned.
 */
const ADAPTER_FUNCTIONS: Record<string, readonly string[]> = {
	"src/acp/acp-handler.ts": [
		"trackKiroUpdate",
		"sessionsChanged",
		"sessionNotify",
		"requestPermission",
		"answersAutomaticallyFor",
		"feedKiroMarker",
		"kiroOutputIdOf",
		"onSubagentUpdate",
	],
	"src/acp/helper-sessions.ts": ["recordMarker", "recordRosterRow", "recordHelperNotify"],
	"src/acp/acp-client.ts": ["holdsUnlinkedTraffic"],
};

const AGENT_KEYS = new Set([
	"claude-code",
	"codex",
	"gemini-cli",
	"kiro-cli",
	"opencode",
	"antigravity-cli",
]);
const AGENT_ID_NAMES = new Set(["agentId", "currentAgentId"]);
const LOGGER_METHODS = new Set(["log", "debug", "info", "warn", "error"]);
/** Type wrappers whose argument is still a session ({@link isTrackedSessionType}). */
const WRAPPER_ALIASES = new Set(["Readonly", "Partial", "Required", "Pick", "Omit"]);

interface Finding {
	file: string;
	fn: string;
	line: number;
	kind: "isKiroV3" | "kiroEngine" | "agentId" | "source";
	text: string;
}

function functionName(node: ts.Node): string | null {
	if (ts.isFunctionDeclaration(node) && node.name) return node.name.text;
	if ((ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node)) && ts.isIdentifier(node.name)) {
		return node.name.text;
	}
	if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
		const init = node.initializer;
		if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) return node.name.text;
		if (ts.isCallExpression(init) && ts.isIdentifier(init.expression) && init.expression.text === "useCallback") {
			return node.name.text;
		}
	}
	return null;
}

function nameOf(e: ts.Expression): string | null {
	if (ts.isIdentifier(e)) return e.text;
	if (ts.isPropertyAccessExpression(e)) return e.name.text;
	return null;
}

function isLoggerArg(node: ts.Node): boolean {
	for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
		if (ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression)) {
			const method = p.expression.name.text;
			const target = p.expression.expression.getText();
			if (LOGGER_METHODS.has(method) && /logger|getLogger\(\)|console/i.test(target)) return true;
		}
		if (ts.isBlock(p) || ts.isSourceFile(p)) return false;
	}
	return false;
}

function isTrackedSessionType(t: ts.Type): boolean {
	if (t.isUnion()) return t.types.some(isTrackedSessionType);
	if (t.aliasSymbol?.getName() === "TrackedSession" || t.getSymbol()?.getName() === "TrackedSession") {
		return true;
	}
	// Readonly<TrackedSession>, Partial<…>, Pick<…>: a wrapped alias. Only
	// these wrappers: a `Record<string, TrackedSession>` is a map, and its
	// `source` property is not a session's.
	const wrapper = t.aliasSymbol?.getName();
	if (!wrapper || !WRAPPER_ALIASES.has(wrapper)) return false;
	return (t.aliasTypeArguments ?? []).some(isTrackedSessionType);
}

/**
 * Scan one source file. `include(fnStack)` says whether a node inside the
 * given named-function stack is in scope.
 */
function scanFile(
	sf: ts.SourceFile,
	checker: ts.TypeChecker | null,
	file: string,
	inScope: (fnStack: readonly string[]) => boolean,
): Finding[] {
	const out: Finding[] = [];
	const stack: string[] = [];
	const add = (node: ts.Node, kind: Finding["kind"]) => {
		if (!inScope(stack)) return;
		out.push({
			file,
			fn: stack[stack.length - 1] ?? "(top level)",
			line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
			kind,
			text: node.getText(sf).slice(0, 80),
		});
	};
	const visit = (node: ts.Node) => {
		const fn = functionName(node);
		if (fn) stack.push(fn);
		if (ts.isIdentifier(node)) {
			const parent = node.parent;
			const isDecl =
				(ts.isParameter(parent) && parent.name === node) ||
				((ts.isPropertyDeclaration(parent) ||
					ts.isPropertySignature(parent) ||
					ts.isMethodDeclaration(parent)) &&
					parent.name === node);
			if (!isDecl) {
				if (node.text === "isKiroV3") add(node, "isKiroV3");
				else if (node.text === "kiroEngine" || node.text.startsWith("kiroCli")) add(node, "kiroEngine");
			}
		}
		if (ts.isStringLiteral(node) && AGENT_KEYS.has(node.text) && !ts.isImportDeclaration(node.parent)) {
			add(node, "agentId");
		}
		if (ts.isBinaryExpression(node)) {
			const op = node.operatorToken.kind;
			const eq =
				op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
				op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
				op === ts.SyntaxKind.EqualsEqualsToken ||
				op === ts.SyntaxKind.ExclamationEqualsToken;
			const l = nameOf(node.left);
			const r = nameOf(node.right);
			if (eq && ((l && AGENT_ID_NAMES.has(l)) || (r && AGENT_ID_NAMES.has(r)))) add(node, "agentId");
		}
		if (ts.isSwitchStatement(node)) {
			const n = nameOf(node.expression);
			if (n && AGENT_ID_NAMES.has(n)) add(node, "agentId");
		}
		if (checker && ts.isPropertyAccessExpression(node) && node.name.text === "source") {
			const t = checker.getTypeAtLocation(node.expression);
			if (isTrackedSessionType(checker.getNonNullableType(t)) && !isLoggerArg(node)) add(node, "source");
		}
		if (
			checker &&
			ts.isElementAccessExpression(node) &&
			ts.isStringLiteralLike(node.argumentExpression) &&
			node.argumentExpression.text === "source"
		) {
			const t = checker.getTypeAtLocation(node.expression);
			if (isTrackedSessionType(checker.getNonNullableType(t)) && !isLoggerArg(node)) add(node, "source");
		}
		if (checker && ts.isObjectBindingPattern(node)) {
			const decl = node.parent;
			const init = ts.isVariableDeclaration(decl) ? decl.initializer : undefined;
			const t = init ? checker.getTypeAtLocation(init) : checker.getTypeAtLocation(node);
			if (isTrackedSessionType(checker.getNonNullableType(t))) {
				for (const el of node.elements) {
					const key = el.propertyName ?? el.name;
					if (ts.isIdentifier(key) && key.text === "source") add(el, "source");
				}
			}
		}
		ts.forEachChild(node, visit);
		if (fn) stack.pop();
	};
	visit(sf);
	return out;
}

function repoFindings(): Finding[] {
	const files = [...SCANNED_FILES, ...Object.keys(SCANNED_FUNCTIONS)].map((f) => path.join(ROOT, f));
	const program = ts.createProgram(files, {
		target: ts.ScriptTarget.ES2020,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		jsx: ts.JsxEmit.ReactJSX,
		strictNullChecks: true,
		esModuleInterop: true,
		allowImportingTsExtensions: true,
		noEmit: true,
		skipLibCheck: true,
		types: ["node"],
	});
	const checker = program.getTypeChecker();
	const out: Finding[] = [];
	for (const rel of SCANNED_FILES) {
		const sf = program.getSourceFile(path.join(ROOT, rel));
		if (!sf) throw new Error(`repo check: ${rel} is missing`);
		const allow = new Set(ADAPTER_FUNCTIONS[rel] ?? []);
		out.push(...scanFile(sf, checker, rel, (st) => !st.some((n) => allow.has(n))));
	}
	for (const [rel, fns] of Object.entries(SCANNED_FUNCTIONS)) {
		const sf = program.getSourceFile(path.join(ROOT, rel));
		if (!sf) throw new Error(`repo check: ${rel} is missing`);
		const scanned = new Set(fns);
		const allow = new Set(ADAPTER_FUNCTIONS[rel] ?? []);
		// Every scanned function must exist, or the check passes vacuously.
		const seen = new Set<string>();
		const walk = (n: ts.Node) => {
			const name = functionName(n);
			if (name) seen.add(name);
			ts.forEachChild(n, walk);
		};
		walk(sf);
		for (const fn of fns) {
			if (!seen.has(fn)) throw new Error(`repo check: ${rel} has no function ${fn}`);
		}
		out.push(
			...scanFile(sf, checker, rel, (st) => st.some((n) => scanned.has(n)) && !st.some((n) => allow.has(n))),
		);
	}
	return out;
}

function syntheticFindings(source: string, scope: (st: readonly string[]) => boolean): Finding[] {
	const name = "/virtual/sample.ts";
	const host = ts.createCompilerHost({ noEmit: true, strictNullChecks: true });
	const orig = host.getSourceFile.bind(host);
	host.getSourceFile = (f, lang) =>
		f === name ? ts.createSourceFile(f, source, lang, true) : orig(f, lang);
	const program = ts.createProgram([name], { noEmit: true, strictNullChecks: true, types: [] }, host);
	const sf = program.getSourceFile(name);
	if (!sf) throw new Error("synthetic source missing");
	return scanFile(sf, program.getTypeChecker(), "sample.ts", scope);
}

describe("repo check: the scanner detects each kind (red probe of the guard)", () => {
	const SAMPLE = `
		interface TrackedSession { source?: string; title?: string }
		declare const logger: { log: (...a: unknown[]) => void };
		class H {
			constructor(private isKiroV3: () => boolean) {}
			shared(s: TrackedSession, agentId: string, cfg: { kiroEngine?: string }) {
				if (this.isKiroV3()) return 1;
				if (cfg.kiroEngine === "v3") return 2;
				if (agentId === "x") return 3;
				if (s.source === "acp") return 4;
				const k = "claude-code";
				switch (agentId) { default: break; }
				logger.log("src", s.source);
				const pass = { agentId };
				const { source } = s;
				void source;
				if (s["source"] === "acp") return 5;
				const r: Readonly<TrackedSession> = s;
				if (r.source) return 6;
				for (const { source: src } of [s]) void src;
				const m: Record<string, TrackedSession> = {};
				void m.source;
				return [k, pass];
			}
			param({ source }: TrackedSession) { return source; }
			adapter() { return this.isKiroV3(); }
		}
		const useCallback = <T,>(f: T) => f;
		const viaCallback = useCallback(() => (globalThis as unknown as { kiroCliPath?: string }).kiroCliPath);
	`;

	it("finds isKiroV3, kiroEngine, agent-ID and TrackedSession.source reads, and nothing in an allowlisted function", () => {
		const f = syntheticFindings(SAMPLE, (st) => !st.includes("adapter"));
		const kinds = f.map((x) => `${x.fn}:${x.kind}`);
		expect(kinds).toEqual([
			"shared:isKiroV3",
			"shared:kiroEngine",
			"shared:agentId",
			"shared:source",
			"shared:agentId",
			"shared:agentId",
			"shared:source",
			"shared:source",
			"shared:source",
			"shared:source",
			"param:source",
			"viaCallback:kiroEngine",
		]);
		expect(f.some((x) => x.fn === "adapter")).toBe(false);
	});
});

describe("repo check: no agent reads outside the adapters", () => {
	it("finds none in the scanned files and functions", () => {
		const findings = repoFindings();
		expect(findings.map((f) => `${f.file}:${f.line} ${f.fn} ${f.kind} ${f.text}`)).toEqual([]);
	}, 60_000);
});
