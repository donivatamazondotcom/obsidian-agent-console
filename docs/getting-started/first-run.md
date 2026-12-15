# First Run

The first time you enable Agent Console, it tries to get you chatting with as little setup as possible.

## It picks an agent that's already installed

On a brand-new install, Agent Console checks which supported agent CLIs are on your machine and sets the default to the first one it finds, in this order:

1. Kiro CLI
2. Claude Code
3. Codex
4. Antigravity CLI
5. Gemini CLI
6. OpenCode

So if you already have one installed, your first chat connects to it without visiting settings. If none is found, the default stays Claude Code and the panel shows you the next step (see below).

::: tip
This detection runs once, only on a fresh install, and after the workspace has finished loading — it never slows Obsidian's startup. Your choice is remembered, so this never overrides a default you set yourself later.
:::

## It opens the chat panel for you

Still on that first install, Agent Console opens the chat panel once so you don't have to hunt for the ribbon icon. After that, the panel only opens when you ask for it — via the **robot icon** in the left ribbon or the **Open chat** command. It never forces itself open on later launches.

## It shows the one next step when an agent isn't set up

If Agent Console can't find the agent you'd chat with, an empty tab shows a card with the one step closest to chatting. So does the screen you see with every tab closed, when your default agent can't be found.

- **Another agent works.** If Agent Console found a different agent on this computer, the card offers **Chat with** that agent. It becomes your default agent, and a notice tells you where to change that.
- **The CLI is there, but its connector isn't.** Claude Code and Codex talk to Agent Console through a small connector package. If Agent Console found a `claude` or `codex` command but not its connector, **Add connector** installs it in one step.
- **Settings point somewhere else.** If the path in settings doesn't exist on this computer (say, a path synced from another machine), the card offers **Use the default command**. If the default can't be found either, it offers **Open settings**.
- **Nothing found yet.** If Node.js is on your computer, **Install Claude Code** sets it up in one step. Without Node.js, **Open setup guide** shows how to install Kiro CLI from its website. Come back and click **Re-detect** when you're done.

<p align="center">
  <img src="/images/first-run-activation.webp" alt="Agent Console first-run card with no agent found, offering Install Claude Code, Copy command and Use another agent" />
</p>

Each setup step on the card has **Use another agent**, which lists each agent with what Agent Console found for it. Add connector and Install show their progress right on the card. If a step fails, the card shows why, and **Copy command** gives you the command to run in your terminal.

Agent Console never switches agents for you, and it never installs anything until you click.

### While the card shows

You can type, but nothing is sent and the agent doesn't start. The message box reads "Finish setting up an agent to chat", and your draft is still there when the card goes away. Quick prompts and links that open a chat put their text in the message box instead of sending it.

If you know the agent works and Agent Console got it wrong, click **Try starting Claude Code anyway** (it names your agent). If the agent starts, the card goes away for that tab.

### How Agent Console looks for agents

Agent Console searches the same places the agent starts from: your login shell's PATH, the agent's own PATH setting, and the Node.js path in settings. So it finds CLIs installed under version managers (mise, nvm, asdf) and `~/.local/bin`, not just the system path. When you change an agent's path or environment in settings, it checks again on its own once you stop typing. If you installed an agent outside Obsidian, click **Re-detect**.

::: info
"Found" means the command exists on this computer. It doesn't mean the agent is signed in. Sign-in is checked when you start your first chat, and any problem shows up right in the panel. To sign in or set an API key, see your agent's page in [Agent Setup](/agent-setup/).
:::

## What's next

- Pick or fine-tune your agent in [Agent Setup](/agent-setup/)
- Walk through your first conversation in the [Quick Start](/getting-started/quick-start)
