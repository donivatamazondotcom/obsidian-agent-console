# Editing

Agent Console allows AI agents to edit files in your vault and working directory.

## How Editing Works

When you ask the agent to modify files:

1. The agent proposes changes
2. You see the proposed edits in the chat
3. The agent may request permission to apply changes
4. Changes are applied to your files

<p align="center">
  <img src="/images/editing.webp" alt="Editing files with agents" />
</p>

## Permission Controls

Some agents request permission before performing certain actions. When a permission request appears:

1. Review the proposed action
2. Select one of the available options provided by the agent

When several requests wait at once, for example from several helpers, each one shows its own buttons, and you can answer them in any order. Answering one leaves the others waiting. For a request to start a helper, or one with no file change to show, the buttons sit right under the request's title; for a file edit or a command's output, they sit under the change, so you read it first.

::: tip
Permission options vary by agent. Some agents may not request permission at all and edit files directly.
:::

On the Kiro CLI V3 engine, **Always allow** and **Always deny** usually ask one more question before they're sent:

- **Remember for:** **This vault** (the default) keeps the rule for new chats in this vault too. **This chat only** forgets it when the chat ends. Kiro saves vault rules in its own settings, not in your vault.
- **Applies to** (shell commands only): **this exact command** (the default), or every command that starts the same way, such as `npm run *`. On **Always allow**, a pattern also lets those commands write any file with `>`. Commands that run other commands, subcommands that install or run other code, loops, and commands that start with a variable or an assignment get no pattern.

<p align="center">
  <img src="/images/kiro-v3-permission-scope.webp" alt="Permission step with This vault and This chat only, and the exact command or a pattern such as npm run *" />
</p>

Click the button again to confirm, or **Back** to choose differently. When Kiro sends no vault to remember the rule for and the ask has no command pattern (for example some file reads, or a one-word shell command), the first click sends at once and the rule lasts for this chat and this exact command or file. To allow a command in every workspace, add a rule to Kiro's own permission settings.

Once you answer a permission request, the cursor goes back to the message box, so you can keep typing without clicking it.

A waiting Kiro approval also says why Kiro asks and how to stop it, with a **How to stop prompts** link to [Kiro CLI › Permission prompts](../agent-setup/kiro-cli.md#permission-prompts). **Got it** hides that line on this device.

### Auto-Allow Permissions

Agents that have no permission setting of their own (OpenCode and custom agents that don't run Kiro) get an **Auto-allow permissions** toggle in their own section of **Settings → Agent Console**. When it's on, Agent Console answers that agent's permission requests for you, once each, when the agent offers a one-time allow. Otherwise you're asked as usual. It never picks **Always allow** and never answers no. Approvals it answers don't show in the chat.

While it's on, an **Auto-allow** chip shows in that agent's composer. Pick **Show permission requests** there to turn it off, or **Auto-allow settings…** to open Settings.

Claude Code, Codex, Gemini CLI and Antigravity CLI decide this with their own **Mode** menu in the composer (for example Claude's plan or bypass modes), so they have no Auto-allow toggle. Kiro CLI, and custom agents that run Kiro, decide it with the agent's own config: list trusted tools in `allowedTools`, or pick **Always allow** on an approval where Kiro offers it (see [Kiro CLI › Permission prompts](../agent-setup/kiro-cli.md#permission-prompts)). Each of these agents' sections says so under **Permission prompts**.

On Kiro's V3 engine, the end-of-turn **Review changes** follows Kiro's **Autopilot** chip: with that chip set to **Supervised**, you're asked to accept the changes at the end of each editing turn. The Review changes card lists each changed file, with its diff when the edit is in this chat. Changed lines in every diff start with − or +, so they don't depend on color, and the markers aren't copied.

If you had the old global toggle on before 2.6.0, the first time you open the vault on each device after the update it stays on for OpenCode and your custom agents that don't run Kiro, and a notice names them. Kiro no longer uses it, so the notice also says where Kiro's own control is.

::: warning
Use with caution – the agent can run any tool without asking you.
:::

## Viewing Changes

The chat displays file changes with:

- **File path**: Which file was modified
- **Diff view**: What was added/removed (when available)
- **Status**: Success or failure of the operation

### Collapsed tool calls and diffs

Tool calls – including file diffs – render as a single collapsed row showing the tool name, status, and line count. Click the row to expand it and read the full detail. Failed calls stay collapsed but are flagged so you can spot them, and pending permission requests expand automatically. See [MCP Tools](/usage/mcp-tools) for more on how tool calls appear.

## Best Practices

1. **Use version control**: Keep your vault in Git before letting agents edit
2. **Review changes**: Check diffs before confirming major modifications
3. **Start small**: Test with minor edits before complex changes

## Undo Changes

If an agent makes unwanted changes:

- Use **Editor**: Cmd/Ctrl+Z in the affected file
- Use **Git**: `git checkout -- <file>` or `git restore <file>` (if your vault is version-controlled)
