# Claude Code Setup

Claude Code is Anthropic's AI coding assistant. You can use it with either an **API key** or by **logging in with your Anthropic account**.

## Install and Configure

::: tip Already use `claude`?
If Agent Console found a `claude` command but not its connector, an empty Claude Code tab shows **Add connector**, which runs step 1 for you. See [First Run](/getting-started/first-run).
:::

Open a terminal (Terminal on macOS/Linux, PowerShell on Windows) and run the following commands.

1. Install claude-agent-acp:

```bash
npm install -g @agentclientprotocol/claude-agent-acp
```

2. Find the installation path:

::: code-group

```bash [macOS/Linux]
which claude-agent-acp
# Example output: /usr/local/bin/claude-agent-acp
```

```cmd [Windows]
where.exe claude-agent-acp
# Example output: C:\Users\Username\AppData\Roaming\npm\claude-agent-acp.cmd
```

:::

3. Open **Settings → Agent Console**. The default command (`claude-agent-acp`) works in many cases. If the agent is not found automatically, set the **Claude Code path** to the path found above, or click **Auto-detect**.

<p align="center">
  <img src="/images/settings-agent-page.webp" alt="Claude Code settings sub-page with API key, path and Auto-detect, arguments, and environment variables" />
</p>

## Authentication

Choose one of the following methods:

### Option A: API Key

1. Get your API key from [Anthropic Console](https://console.anthropic.com/)
2. Enter the API key in **Settings → Agent Console → Claude Code → API key**

### Option B: Account Login

If you have a Claude subscription and prefer not to use an API key, you can log in with your Anthropic account.

::: warning Important
This requires installing **Claude Code CLI** separately. The CLI creates the login session that the plugin uses.
:::

1. Install Claude Code CLI by running the following command in your terminal:

::: code-group

```bash [macOS/Linux]
curl -fsSL https://claude.ai/install.sh | bash
```

```powershell [Windows]
irm https://claude.ai/install.ps1 | iex
```

:::

2. Login via CLI by running:

```bash
claude
```

Follow the prompts to authenticate with your Anthropic account.

3. In **Settings → Agent Console**, leave the **API key field empty**.

::: tip
The Claude Desktop app uses a different authentication system. Having Claude Desktop running does **not** authenticate the plugin — you must log in via the CLI.
:::

## Sub-agents

When Claude Code starts a sub-agent, it shows in the chat's Helpers list, with its state, **Stop** and its approval requests, and you can open it as a read-only tab. See [Claude Code and Codex sub-agents](../usage/helper-sessions.md#claude-code-and-codex-sub-agents).

## Permission prompts

Claude Code decides when it asks before running a tool with its own **Mode** menu in the composer, so its section has no Auto-allow toggle. Pick a mode that asks (the default) or one that doesn't. See [Auto-Allow Permissions](../usage/editing.md#auto-allow-permissions).

## Verify Setup

1. Click the robot icon in the ribbon or use the command palette: **"Open chat"**
2. You should see the chat panel open and connect to Claude Code
3. Try sending a message to verify the connection

Having issues? See [Troubleshooting](/help/troubleshooting).
