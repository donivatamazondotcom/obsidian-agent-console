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

<p align="center">
  <img src="/images/kiro-ask-hint.webp" alt="Kiro approval card with Allow, Always allow and Deny, and a line saying why Kiro asks and how to stop it" />
</p>

### Auto-Allow Permissions

**Auto-allow permissions**, under **Permissions** in **Settings → Agent Console**, is one switch for Kiro CLI (V2 and V3), OpenCode and every custom agent, whatever it runs. It's off by default. When it's on, Agent Console answers their permission requests for you with a one-time allow. It never picks **Always allow**, so nothing is saved to the agent's own rules, and it never answers no. When a request offers no one-time allow, you're asked as usual. Approvals it answers don't show in the chat.

Some requests always wait for you, even with Auto-allow on:

- Kiro's end-of-turn **Review changes** (see below).
- On Kiro V3, asks your Kiro agent's config marks `ask` (for example an `ask` rule on sending a message), and Kiro's own file tools changing its config files. Their card says Auto-allow doesn't answer them.
- A request moved to this tab from another one, and a helper's request waiting for its tab to open.

Everything else is answered, including Kiro's helper starts and shell commands Kiro can't save a rule for, such as a command that writes a file with `>` or a heredoc, even into Kiro's own config. Kiro reports a `sessions` ask rule in your agent config, and an `ask` rule on the file such a command writes, as its own asks, so Auto-allow answers those too. Kiro V2 sends no reason with its requests, so on V2 every request with a one-time allow is answered.

While it's on, an **Auto-allow** chip shows in the composer of each agent it covers. Pick **Show permission requests** there to turn it off for all of them, or **Auto-allow settings…** to open Settings.

The built-in Claude Code, Codex, Gemini CLI and Antigravity CLI agents decide this with their own **Mode** menu in the composer (for example Claude's plan or bypass modes), so Auto-allow never answers for them, and their sections say so under **Permission prompts**. Kiro can also skip asks through its own config: list trusted tools in `allowedTools`, or pick **Always allow** on an approval where Kiro offers it (see [Kiro CLI › Permission prompts](../agent-setup/kiro-cli.md#permission-prompts)).

On Kiro's V3 engine, the end-of-turn **Review changes** follows Kiro's **Autopilot** chip: with that chip set to **Supervised**, you're asked to accept the changes at the end of each editing turn. The Review changes card lists each changed file, with its diff when the edit is in this chat. Changed lines in every diff start with − or +, so they don't depend on color, and the markers aren't copied.

If you turned on Auto-allow for OpenCode or a custom agent in 2.6.0, it's on after the update for every agent it covers, Kiro CLI included, and a notice says so. If you had the 2.5.x global toggle on, it stays on for Kiro CLI, OpenCode and your custom agents, and a notice says so. The setting is shared through Sync like other plugin settings; a device still on 2.6.0 follows the same choice for OpenCode and custom agents.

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
