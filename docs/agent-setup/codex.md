# Codex Setup

Codex is OpenAI's AI coding assistant. You can use it with either an **API key** or by **logging in with your OpenAI account**.

## Install and Configure

::: tip Already use `codex`?
If Agent Console found a `codex` command but not its connector, an empty Codex tab shows **Add connector**, which runs step 1 for you. See [First Run](/getting-started/first-run).
:::

Open a terminal (Terminal on macOS/Linux, PowerShell on Windows) and run the following commands.

1. Install codex-acp:

```bash
npm install -g @agentclientprotocol/codex-acp
```

2. Find the installation path:

::: code-group

```bash [macOS/Linux]
which codex-acp
# Example output: /usr/local/bin/codex-acp
```

```cmd [Windows]
where.exe codex-acp
# Example output: C:\Users\Username\AppData\Roaming\npm\codex-acp.cmd
```

:::

3. Open **Settings → Agent Console**. The default command (`codex-acp`) works in many cases. If the agent is not found automatically, set the **Codex path** to the path found above, or click **Auto-detect**.

## Authentication

Choose one of the following methods:

### Option A: API Key

1. Get your API key from [OpenAI Platform](https://platform.openai.com/api-keys)
2. Enter the API key in **Settings → Agent Console → Codex → API key**

### Option B: Account Login

If you have a ChatGPT subscription and prefer not to use an API key, you can log in with your OpenAI account.

::: warning Important
This requires installing **Codex CLI** separately. The CLI creates the login session that the plugin uses.
:::

1. Install Codex CLI by running the following command in your terminal:

```bash
npm install -g @openai/codex
```

2. Login via CLI by running:

```bash
codex
```

Follow the prompts to authenticate with your OpenAI account.

3. In **Settings → Agent Console**, leave the **API key field empty**.

::: tip
The ChatGPT app and Codex app use a different authentication system. Having ChatGPT running does **not** authenticate the plugin — you must log in via the CLI.
:::

## Sub-agents

With `codex-acp` 2.16.1 or later, Codex's sub-agents show in the chat's Helpers list and open as read-only tabs. See [Claude Code and Codex sub-agents](../usage/helper-sessions.md#claude-code-and-codex-sub-agents).

## Permission prompts

Codex decides when it asks before running a tool with its own **Mode** menu in the composer, so its section has no Auto-allow toggle. Pick a mode that asks (the default) or one that doesn't. See [Auto-Allow Permissions](../usage/editing.md#auto-allow-permissions).

## Verify Setup

1. Click the robot icon in the ribbon or use the command palette: **"Open chat"**
2. Switch to Codex from the agent dropdown in the chat header
3. Try sending a message to verify the connection

Having issues? See [Troubleshooting](/help/troubleshooting).
