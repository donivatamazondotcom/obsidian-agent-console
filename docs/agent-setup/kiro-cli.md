# Kiro CLI Setup

[Kiro CLI](https://kiro.dev) is Amazon's AI coding CLI with built-in ACP support — no adapter needed.

## Install and Configure

1. Install Kiro CLI by following the instructions at [kiro.dev](https://kiro.dev). Once installed, the binary is named `kiro-cli`.

2. Find the installation path:

::: code-group

```bash [macOS/Linux]
which kiro-cli
# Example output: /usr/local/bin/kiro-cli
```

```cmd [Windows]
where.exe kiro-cli
# Example output: C:\Users\Username\.kiro\bin\kiro-cli.exe
```

:::

3. Open **Settings → Agent Console**. Switch to the **Kiro CLI** section.

4. Configure:
   - **Path**: `kiro-cli` (works in many cases via login shell PATH; or set the full path from step 2, or click **Auto-detect**)
   - **Arguments**: `acp` (set by default)

## Authentication

Run Kiro CLI in your terminal to trigger its sign-in flow:

```bash
kiro-cli
```

Follow the browser-based login. That's all — the Kiro CLI section has **no API key field**; Agent Console reuses the cached credential from your local Kiro config.

::: tip
Kiro CLI natively supports ACP, so no additional adapter is required. Just point Agent Console at the `kiro-cli` binary and you're set.
:::

## Choose the engine

Kiro CLI has two engines. Agent Console uses the newer one, V3, unless you pick otherwise. Some Kiro agent configs only load on V3.

1. In the **Kiro CLI** section, **Kiro CLI engine** has three choices: **Default (V3)**, **V3** and **V2 (legacy)**. Leave it on **Default (V3)** to follow Agent Console's default. **V2 (legacy)** is the older engine: pick it if a chat won't start on V3. The engine you pick here is the one that runs, even if Kiro CLI's own engine setting says otherwise. If you run Kiro through a custom agent instead (for example one per Kiro profile), the same setting appears on that custom agent whenever its path is `kiro-cli` or you picked an engine for it, and it starts on **Default (V3)** too. A custom agent with **V3** picked still starts as Kiro even if its path isn't `kiro-cli`; set it back to **Default (V3)** to make it a plain custom agent. **V2 (legacy)** applies only while the path is `kiro-cli`.
2. Keep your arguments as they are, for example `acp --agent my-agent`. V3 doesn't accept `--agent`, `--model` or `--effort` on launch, so Agent Console passes them to each new chat instead. `--trust-all-tools` and `--trust-tools` are dropped; V3 uses its own permission rules (trust tools in your agent config, or use the scope choices on each approval; see [Permission prompts](#permission-prompts)). In a V3 chat, **Always allow** usually asks whether to remember the choice for this vault or this chat (see [Permission Controls](../usage/editing.md#permission-controls)).
3. A change applies to chats you start after it. Open chats keep the engine they started on. To see which engine a chat runs on, hover over the chat header.

Older versions of Kiro CLI don't have V3. You don't have to update to keep working: on **Default (V3)**, Agent Console starts the chat on V2 instead, and a tip at the top of the chat lists what V3 adds once you run `kiro-cli update`. Select **Got it** to hide the tip; hovering the chat header still says why the chat runs on V2. If you picked **V3** by name, the chat shows **Kiro CLI needs an update** instead of connecting. Run `kiro-cli update`, or set **Kiro CLI engine** to **V2 (legacy)** or **Default (V3)**, then send your message again.

Each saved chat remembers the engine it ran on. A V2 chat opens fine on V3. V2 can't open a chat that ran on V3, so if you reopen one after switching to V2, Agent Console starts a new session, says why at the top of the chat, and continues from your saved messages. If your Kiro CLI is too old for V3, the note at the top of the chat says so, and running `kiro-cli update` brings back V3 for new chats. Before Agent Console 2.5.0, a chat set to **V2 (legacy)** could quietly run on V3 if Kiro CLI's own engine setting was V3. Reopening one of those on V2 works the same way: a new session that continues from your saved messages.

With V3 you can also let a chat find your other Kiro sessions: set **Session awareness** to **On** in the chat's composer (see [Finding Other Kiro Sessions](../usage/session-tools.md)). The session tools appear in the composer only on Kiro CLI builds that send them as session options (seen on 3.12.1); on older builds new chats use the last picks made on a build that has them, or the defaults (Local sessions on, the others off). Update Kiro CLI to change them. To keep Agent Console's helper guidance out meanwhile, turn off **Guide helper sessions**.

With V3, your agent's hooks (start, prompt and stop) run in Agent Console chats too. MCP servers that need sign-in prompt you as soon as Kiro reports them, and servers that fail to start are listed at the top of the chat (see [MCP Tools](../usage/mcp-tools.md#on-the-kiro-cli-v3-engine)).

On V2, starting a new chat in the same tab restarts Kiro, so it takes a few seconds longer. That keeps each tab to one copy of your MCP servers. **Rename with AI** isn't available on V2 for the same reason. V3 has neither limit.

Pick the model, the [effort level](../usage/thought-level-selection.md) and other Kiro options (such as Autopilot or Supervised) from the dropdowns below the message box. The effort dropdown only shows for models that support it. Agent Console remembers your model and effort picks for the next chat. If a model you saved is no longer offered, the chat switches to the first model on the list and tells you. When you reopen an earlier chat from history or after a restart, it keeps the model, effort and mode it was using.

## Arguments and the composer

The model, agent and effort you last picked in the composer are what Agent Console asks for when a new chat starts, so they replace `--model`, `--agent` and `--effort` in **Arguments** once you've picked. On V2 the flag still applies if your pick isn't offered; a quick prompt's mode or a reopened tab's own mode wins over both. When a flag doesn't apply, a line under **Arguments** says what Agent Console asks for instead, and which flags Kiro V3 ignores. If the agent a chat asked for doesn't load, the chat header says so.

## Permission prompts

Kiro decides when it asks before running a tool. **Permission prompts** in the Kiro CLI section says where to set it:

- **Your agent config:** list the tools Kiro may run without asking in `allowedTools`, and narrow them with `toolsSettings` (for example which paths a write tool may touch). This works on V2 and V3.
- **Always allow:** pick it on an approval, where Kiro offers it. On V3 it asks whether to remember the choice for this vault or this chat, and, for a shell command, whether it covers only this exact command (the default) or every command that starts the same way, such as `echo *` or `npm run *`, unless there's nothing to choose (see [Permission Controls](../usage/editing.md#permission-controls)). Kiro doesn't check where a command writes with `>`, so a pattern also lets those commands write any file; pick it only for commands you trust. No pattern is offered for commands that run other commands (such as `bash`, `xargs` or `find`), subcommands that install or run other code (such as `npm install` or `npm exec`), loops, or commands that start with a variable or an assignment, because the pattern would allow more than you meant. Kiro checks each part of a command joined with `&&`, `;` or `|` on its own.
- **V2 trust flags:** `--trust-all-tools` and `--trust-tools` in **Arguments** still work on V2. V3 ignores them, and a line under **Arguments** says so.
- **Auto-allow:** turn on **Auto-allow permissions** under **Permissions** to have Agent Console answer Kiro's requests with a one-time allow, on V2 and V3. On V3, asks your agent config marks `ask`, Kiro's own file tools changing its config files, and Review changes still wait for you; everything else is answered, helper starts and shell commands that write files included. See [Auto-Allow Permissions](../usage/editing.md#auto-allow-permissions).

A waiting Kiro approval (other than Review changes) shows a short line under its buttons that says why Kiro asks, from the reason Kiro sends: your agent config's `ask` rule, its own config files, a helper start, a command it can't save a rule for, or no rule allowing the tool. It links here. **Got it** hides that line on every card on this device; while Auto-allow is on, the lines for asks it doesn't answer stay.

### Files outside the vault

For a file outside the vault, such as one under `/tmp`, Kiro sends no vault with the request, so **Always allow** lasts only for this chat and only for that one file. To stop these asks, add a path rule to your Kiro agent config:

```json
"permissions": {
  "rules": [
    { "capability": "filesystem", "effect": "allow", "match": ["/tmp/**", "~/.kiro/tmp/**"] }
  ]
}
```

`filesystem` covers reading and writing; use `fs_read` to allow reads only. On macOS `/tmp` is `/private/tmp`, and a rule for `/tmp/**` covers both spellings. A `toolsSettings` allowed-paths entry also stops write asks, but on Kiro CLI 3.14.1 it didn't stop read asks, so prefer `permissions.rules`.

### Helper sessions

A helper started with Kiro's `create_session` runs Kiro's default agent unless the call names an agent. That agent has no `allowedTools` and can't be edited, so it asks before every tool. When helper sessions are on, Agent Console asks the chat's agent to pass the chat's own agent when it starts a helper, and to tell its helpers to do the same. Agent Console can't ask this in a helper's own tab, in chats where Kiro offers its Conductor skill, or when you use **Edit full prompt…** for the Obsidian system prompt, or when its **Guide helper sessions** block is off; there, ask the agent yourself to pass `agent` when it starts helpers.

### Review changes

On V3, the end-of-turn **Review changes** follows Kiro's **Autopilot** chip: with that chip set to **Supervised**, you're asked to accept the changes at the end of each editing turn. The Review changes card lists each changed file, with its diff when the edit is in this chat. Custom agents that run Kiro work the same way. See [Permission Controls](../usage/editing.md#permission-controls).

## Content collection

Kiro can use your chat content to improve its service, and that's on unless you opt out. The **Content Collection** dropdown below the message box changes only the current chat. To opt out for every new chat, in Agent Console and in your terminal, run this once:

```bash
kiro-cli settings codeWhisperer.shareCodeWhispererContentWithAWS false
```

## Verify Setup

1. Click the robot icon in the ribbon or use the command palette: **"Open chat"**
2. Switch to Kiro CLI from the agent dropdown in the chat header
3. Try sending a message to verify the connection

Having issues? See [Troubleshooting](/help/troubleshooting).
