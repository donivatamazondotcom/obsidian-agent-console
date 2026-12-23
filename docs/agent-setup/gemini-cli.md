# Gemini CLI Setup

::: warning Legacy
Google is replacing Gemini CLI with [Antigravity CLI](./antigravity-cli). Since 6/18/2026, Gemini CLI no longer serves Google AI Pro, Google AI Ultra or free individual accounts; Gemini Code Assist Standard and Enterprise licenses and paid API keys still work ([Google's announcement](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/)). If you sign in with a personal Google account, use [Antigravity CLI](./antigravity-cli) instead.
:::

Gemini CLI is Google's AI assistant. You can authenticate using your **Google account**, an **API key**, or **Vertex AI**.

## Install and Configure

Open a terminal (Terminal on macOS/Linux, PowerShell on Windows) and run the following commands.

1. Install Gemini CLI:

```bash
npm install -g @google/gemini-cli
```

2. Find the installation path:

::: code-group

```bash [macOS/Linux]
which gemini
# Example output: /usr/local/bin/gemini
```

```cmd [Windows]
where.exe gemini
# Example output: C:\Users\Username\AppData\Roaming\npm\gemini.cmd
```

:::

3. Open **Settings → Agent Console**. The default command (`gemini`) works in many cases. If the agent is not found automatically, set the **Gemini CLI path** to the path found above, or click **Auto-detect**.

4. Ensure **Arguments** contains `--experimental-acp` (this is set by default).

## Authentication

Choose one of the following methods:

### Option A: Google Account Login (OAuth)

If you have a Google account and prefer not to use an API key, you can log in directly.

1. Run Gemini CLI in your terminal and choose "Login with Google":

```bash
gemini
```

2. Follow the browser authentication flow.

3. In **Settings → Agent Console**, leave the **API key field empty**.

::: tip
If you have a Gemini Code Assist License from your organization, add `GOOGLE_CLOUD_PROJECT=YOUR_PROJECT_ID` in the **Environment variables** field.
:::

### Option B: Gemini API Key

If you prefer to use an API key for authentication:

1. Get your API key from [Google AI Studio](https://aistudio.google.com/apikey)
2. Enter the API key in **Settings → Agent Console → Gemini CLI → API key**

### Option C: Vertex AI

If you are using Vertex AI for enterprise workloads:

1. In **Settings → Agent Console → Gemini CLI → Environment variables**, add:

```
GOOGLE_API_KEY=YOUR_API_KEY
GOOGLE_GENAI_USE_VERTEXAI=true
```

2. Leave the **API key field empty** (use Environment variables instead).

::: tip
Gemini CLI natively supports ACP, so no additional adapter is required.
:::

## Permission prompts

Gemini CLI decides when it asks before running a tool with its own **Mode** menu in the composer, so its section has no Auto-allow toggle. Pick a mode that asks (the default) or one that doesn't. See [Auto-Allow Permissions](../usage/editing.md#auto-allow-permissions).

Agent Console remembers your last Mode pick and asks Gemini to switch to it when a new chat starts, unless a quick prompt or a reopened tab sets its own mode. That pick replaces `--yolo` or `--approval-mode` in **Arguments**, and a line under **Arguments** says so. If your last pick was **YOLO** or **Auto Edit**, new chats ask Gemini for that mode even with no flag in **Arguments**, and the same line warns you that tools or edits can then run without asking. Pick **Default** in the composer to be asked again. Gemini switches to YOLO or Auto Edit only in a folder it trusts.

## Verify Setup

1. Click the robot icon in the ribbon or use the command palette: **"Open chat"**
2. Switch to Gemini CLI from the agent dropdown in the chat header
3. Try sending a message to verify the connection

Having issues? See [Troubleshooting](/help/troubleshooting).
