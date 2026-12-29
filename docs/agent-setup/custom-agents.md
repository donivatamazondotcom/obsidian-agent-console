# Custom Agents Setup

You can use any agent that implements the [Agent Client Protocol (ACP)](https://agentclientprotocol.com/get-started/agents).

## Install and Configure

1. Install your ACP-compatible agent (e.g., [Qwen Code](https://github.com/QwenLM/qwen-code)).

::: tip
[OpenCode](./opencode) is now a **built-in** agent — you don't need to add it as a custom agent. See its setup page.
:::

2. Open **Settings → Agent Console** and scroll to the **Custom Agents** section. On Obsidian 1.13+, each custom agent opens as its own page; on older versions it expands in place.

3. Click **Add custom agent**.

4. Configure the agent:
   - **Agent ID**: Unique identifier (e.g., `my-agent`). Must be unique — if you enter an ID already used by another agent (including a built-in like `kiro-cli`), it's automatically given a numbered suffix (e.g., `kiro-cli-2`) when you leave the field, and a notice tells you it was changed.
   - **Display name**: Name shown in menus (e.g., `My Agent`)
   - **Path**: Command name or absolute path to the agent executable. The command name alone (e.g., `qwen`) works in many cases. If the agent is not found automatically, set the full path, or click **Auto-detect**.
   - **Arguments**: Command-line arguments, separated by spaces or new lines — quote any argument that contains a space (if required)
   - **Environment variables**: `KEY=VALUE` pairs, one per line (if required)

<p align="center">
  <img src="/images/custom-agents-form.webp" alt="Agent Console settings showing the Add custom agent form with Agent ID, Display name, and Path fields" />
</p>

## Configuration Examples

### Qwen Code

| Field | Value |
|-------|-------|
| **Agent ID** | `qwen-code` |
| **Display name** | `Qwen Code` |
| **Path** | `qwen` |
| **Arguments** | `--experimental-acp` |
| **Environment variables** | (optional) |

## Authentication

Authentication depends on the specific agent. Common patterns:

- **API Key**: Add to **Environment variables** (e.g., `MY_API_KEY=xxx`)
- **Account Login**: Run the agent's CLI to authenticate, then leave environment variables empty

Refer to your agent's documentation for specific authentication instructions.

## Auto-allow

Every custom agent follows **Auto-allow permissions** under **Permissions** in Settings, the one switch for Kiro CLI, OpenCode and custom agents, whatever the custom agent runs (a custom agent that runs Claude Code's adapter too): Agent Console then answers each permission request with a one-time allow, and asks you when the agent offers none. While it's on, an **Auto-allow** chip shows in the composer. See [Auto-Allow Permissions](../usage/editing.md#auto-allow-permissions).

A custom agent that runs Kiro (its path is `kiro-cli`, or you picked **V3** as its Kiro CLI engine) also has a **Permission prompts** row that points to its Kiro agent config (see [Kiro CLI › Permission prompts](./kiro-cli.md#permission-prompts)).

## Verify Setup

1. Click the robot icon in the ribbon or use the command palette: **"Open chat"**
2. Select your custom agent from the agent dropdown in the chat header
3. Try sending a message to verify the connection

Having issues? See [Troubleshooting](/help/troubleshooting).
