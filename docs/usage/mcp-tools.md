# MCP Tools

AI agents can use Model Context Protocol (MCP) tools to interact with external services and perform specialized tasks.

## What is MCP?

The [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) is an open standard that allows AI agents to connect to external tools and data sources.

::: tip
MCP support and configuration depend on the agent. Refer to your agent's documentation for details.
:::

## How MCP Works

When an agent uses an MCP tool:

1. The agent decides which tool to use
2. The tool call appears in the chat
3. The tool executes and returns results
4. The agent uses the results to continue

## Viewing Tool Calls

Tool calls are displayed in the chat as a single collapsed row with:

- **Tool name**: What tool was used
- **Status**: Running, completed, or failed
- **Line count**: How many lines the call contains

Click the row to expand it and see the full detail — a file diff, terminal
output, the tool's result (text, images, audio and links), and, for other
tools (such as MCP tools and subagent calls), the tool's raw input and output.
The line count always matches what the expanded view
shows. A failed call stays collapsed but is flagged with a circled ✕ icon,
the same one the tab bar uses for an errored session, so you can spot it at a glance and expand it when you want to read
the error. Pending permission requests expand automatically so you can act on
them.

## Permissions

Some MCP tool calls may require your permission before executing. When a permission request appears, select one of the available options provided by the agent.

See [Editing](/usage/editing#permission-controls) for permission settings.

## Remote servers and sign-in

Some MCP servers run as remote services and need you to sign in with an
account before their tools work — for example, Google's official Workspace
MCP servers use your Google account.

::: tip
Sign-in prompts currently work with Kiro CLI, which sends the sign-in
request over the wire. Other agents handle server sign-in themselves.
:::

When a server needs sign-in, a prompt appears in the corner with the server's
name and where the sign-in page leads (for example, `accounts.google.com`).
Nothing opens on its own — click **Sign in** to open the page in your
browser, or **Copy link** to open it elsewhere. Once you finish signing in,
the prompt goes away by itself and the server's tools start working.

<p align="center">
  <img src="/images/mcp-oauth-signin-notice.webp" alt="Corner prompt saying an MCP server needs sign-in, showing the sign-in page's address with Sign in and Copy link buttons" />
</p>

If several servers need sign-in, they take turns: finish one and the next
prompt appears. The prompt shows how many are still waiting.

A few things to know:

- **Sign-in links expire after a while.** If the page shows an error, restart
  the session to get a fresh link.
- **Dismissed the prompt?** Run **Re-authenticate MCP servers** from the
  command palette — it lists every server still waiting, and can copy the
  link too.
- **Sign-in expired days later?** Tool calls from that server start failing
  with a sign-in error. A **Sign in** button appears right under the failed
  call — or run **Re-authenticate MCP servers**, which offers to restart the
  session so a fresh prompt can appear.

### On the Kiro CLI V3 engine

With the [V3 engine](/agent-setup/kiro-cli#choose-the-engine), the
prompt appears as soon as Kiro reports that a server needs sign-in, before
any tool call fails. Click **Sign in**: Kiro prepares a fresh sign-in page,
and it opens in your browser a moment later. If a sign-in page arrives
without you clicking (for example, a sign-in that expired mid-chat), it
waits in the prompt until you click **Sign in** or **Copy link**.

If Kiro can't start the sign-in from Agent Console, the prompt says so.
Sign in from Kiro CLI in a terminal instead, then start a new chat.

::: tip Sign-in finished, but the prompt stays?
Kiro counts the time you spend signing in against the server's connection
timeout, which is 60 seconds by default. If signing in takes longer (for
example with an email code or extra verification), the browser says it
worked, but Kiro gives up on the connection and the prompt stays. Raise the
server's `timeout` (in milliseconds) in your Kiro `mcp.json`, then start a
new chat and sign in again:

```json
{
  "mcpServers": {
    "my-server": { "url": "https://example.com/mcp", "timeout": 300000 }
  }
}
```
:::

## Servers that didn't connect

On the Kiro CLI V3 engine, a note at the top of the chat lists any MCP
server that failed to start, with Kiro's reason under **Details** (for
example, a command that isn't installed). The note updates by itself and
goes away when the servers connect. **Dismiss** hides it until a different
server fails.

<p align="center">
  <img src="/images/kiro-v3-mcp-failure-notice.webp" alt="Note at the top of a chat listing MCP servers that didn't connect, with each server's reason under Details" />
</p>
