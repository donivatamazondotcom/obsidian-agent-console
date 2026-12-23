---
layout: home

hero:
  name: "Agent Console"
  text: "The AI agent plugin built for Obsidian power users."
  tagline: "Run Kiro CLI, Claude Code, Codex, or any ACP agent on your notes. Stop retyping prompts and pasting context. Keep your go-to prompts as notes, open one from a bookmark on any page, and jump back into a chat from a link."
  image:
    src: /images/multi-session-animated.gif
    alt: Agent Console switching between three chats on its vertical tab rail – a Japan trip plan, a release check, and a newsletter draft – with saved-prompt chips above the composer
  actions:
    - theme: brand
      text: Get Started
      link: /getting-started/
    - theme: alt
      text: View on GitHub
      link: https://github.com/donivatamazondotcom/obsidian-agent-console

features:
  - icon: 🐝
    title: Let One Chat Split a Big Job Across Helpers
    details: 'Ask one chat to compare three libraries, and it can start a helper for each, all working at the same time: Kiro CLI starts helper sessions, and Claude Code and Codex start sub-agents. Helpers send their results back to the chat, and the chat tells you when one ends without replying. A Helpers list shows what each one is doing and which needs your approval. Stop one, or open it as a tab. Give helpers separate files, because two writing one file can overwrite each other. Kiro asks before each helper starts, unless Auto-allow is on.'
    link: /usage/helper-sessions
    linkText: Learn more
  - icon: 📨
    title: Start Prompts or Reopen Chats From Any App
    details: 'Every saved prompt and every chat has its own obsidian:// link. Reading an email in your browser? Select the part you care about, click a bookmark, and your "draft a reply" prompt opens in a new chat with that text in it. Paste a chat''s link into a meeting note or a to-do, and one click brings that chat back. Prompt links wait for Enter, except a plain link to a prompt you set to auto-run, and a chat link never sends a message.<span class="feature-more">Learn more: <a href="/obsidian-agent-console/usage/quick-prompts.html#fire-a-prompt-from-a-link">prompt links</a> <span class="feature-more-pair"><span class="feature-more-sep" aria-hidden="true">· </span><a href="/obsidian-agent-console/usage/chat-links.html">chat links</a></span></span>'
  - icon: ⚡
    title: One-Click Prompts on the Notes They Fit
    details: 'Keep the prompts you retype, like "debrief this meeting", as notes you can edit, version, and share. A "show when" property puts a prompt''s chip only on the notes it fits, like your meeting notes, and each prompt can pick its own agent and mode. Fire one from the chip or a ! search.'
    link: /usage/quick-prompts#contextual-chips
    linkText: Learn more
  - icon: 🪶
    title: Pinned Notes Go Once, So Long Chats Stay Light
    details: 'A pinned note goes to the agent in full with your first message, so it can start right away. After that it''s sent as a link instead of being pasted again every turn, so a long chat uses 62–77% fewer context tokens than re-sending the note each time. That leaves more of the window for the work.'
    link: /usage/context-strip#long-notes-and-selections
    linkText: Learn more
moreFeatures:
  title: More features
  groups:
    - name: Juggle many chats
      items:
        - icon: 👀
          title: 'Run research, a draft, and a fix in parallel tabs'
          details: 'Start research in one tab, a draft in another, and a script fix in a third, then carry on while they run. Each tab keeps its own session, model, and mode, and its icon shows what the agent is up to – busy, waiting on you, finished while you were away, stopped early, or your last message failed.'
          link: /usage/tabbed-sessions
        - icon: 🔦
          title: 'Jump to the chat that needs you, even with forty tabs open'
          details: 'Forty tabs open and you want last week''s OAuth chat? Click the ˅ beside your tabs and type "oauth" – it finds the tab named "Auth refactor" by its saved title. Rows show when each chat was last used. Sort by that, or by status to put the tabs that need you first, and close old chats right from the list. Bind the "Show tab list" command to a hotkey.'
          link: /usage/tabbed-sessions#find-any-tab
        - icon: 🔍
          title: 'Search last week''s chats by what was said'
          details: 'Tabs and chats come back after a restart, and a closed chat is one command away. Search every past chat by title or by what was said in it, then pick up where you left off. Past the limit you set, the least recently used chat goes to the trash instead of being deleted, so its transcript isn''t lost.'
          link: /usage/session-history
    - name: Work from your notes
      items:
        - icon: 🧠
          title: 'Point an agent at a note, and it can follow your knowledge graph'
          details: 'Agents work from the notes you''ve already written. Link a note with [[ or @ and the agent reads it, and it can follow the links to related notes, so answers fit your world instead of generic advice. Paste or attach images and files too.'
          link: /usage/mentions
        - icon: 🌱
          title: 'Turn a meeting note into action items, decisions, or a draft page'
          details: 'Agents can write back, too. Ask one to turn a meeting note into action items, capture a decision, or draft a page, and the result lands in your vault. Each project leaves your notes richer for the next.'
          link: /usage/editing
        - icon: 🔗
          title: 'Reopen anything the agent pointed you to from one list'
          details: 'As the agent points you at notes and web pages, they collect in a link list in the chat header – with files it just created this session set apart from ones that already existed. Jump back to anything it shared without scrolling the conversation.'
          link: /usage/shared-links
        - icon: 🧭
          title: 'Agents know they''re in Obsidian, and you choose what they''re told'
          details: 'From the first message, each agent is told it''s in Obsidian, that its replies render links, math, and diagrams, and that it can work with your notes when the chat runs in your vault. You choose exactly what it''s told. The panel uses your theme''s colors and styling, so it looks like part of Obsidian.'
          link: /usage/obsidian-context
    - name: Stay in control
      items:
        - icon: 💻
          title: 'Approve or reject the edits and commands an agent asks for'
          details: 'Commands an agent runs show in the chat with their output. When an agent asks before it edits a file or runs a command, you see what it wants and choose Allow or Reject. With Kiro CLI, a service that needs you to sign in shows where its sign-in page leads, and nothing opens until you click.'
          link: /usage/editing#permission-controls
        - icon: 🧵
          title: 'Correct the agent mid-reply without starting over'
          details: 'Type your next message while the agent is still replying and press Enter, and it sends the moment the reply finishes. Heading the wrong way? Press Cmd+Enter (Ctrl+Enter on Windows and Linux) to stop the reply and send your correction instead, and the agent keeps the whole conversation.'
          link: /usage/queue-and-steering
        - icon: 🔘
          title: 'Pick an option the agent offers instead of typing a reply'
          details: 'When an agent offers you a choice, like minimal fix or full refactor, it can show buttons right in the reply. Click one and your pick is sent as a visible, ordinary message. Buttons are drawn by the plugin in your theme, and agents can''t inject styling, links, or code.'
          link: /usage/interactive-buttons
    - name: Set up and trust it
      items:
        - icon: 🤖
          title: 'Bring Kiro CLI, Claude Code, Codex, or any ACP agent'
          details: 'Bring Kiro CLI, Claude Code, Codex, OpenCode, Antigravity CLI, Gemini CLI, or any agent built on the Agent Client Protocol. A fresh install picks one it finds on your machine, so your first chat connects without a trip to settings. Switch a chat to another agent and the conversation comes along, in a block you can collapse.'
          link: /agent-setup/
        - icon: 📥
          title: 'Import your Agent Client agents and API keys in one click'
          details: 'Switching from Agent Client? Import its agent definitions, defaults, and API keys in one click. Agent Console offers it on first run and keeps your keys in Obsidian''s keychain, where their values are never shown.'
          link: /usage/importing-settings
        - icon: 🌐
          title: 'Work in English, Korean, Chinese, or Japanese'
          details: 'Agent Console follows the language you set for Obsidian – Korean, Chinese, and Japanese alongside English. Settings, notices, dialogs, the chat panel, and command names all localize, and it can ask the agent to reply in your language too. Leave it on Auto or pick one under Appearance & notifications.'
          link: /usage/language
        - icon: 🛡
          title: 'Every fix ships with a test, and 11,000+ run on every change'
          details: '11,000+ automated tests, and when something breaks, the fix ships with a test that reproduces it first. Lint, type checks, the full test suite, and a build run on every change. You can rerun the token benchmark yourself, and a release can''t ship if context handling gets more than 15% slower than its saved baseline.'
          link: https://github.com/donivatamazondotcom/obsidian-agent-console
---

## What is Agent Console?

Agent Console is an Obsidian plugin built on the [Agent Client Protocol (ACP)](https://github.com/zed-industries/agent-client-protocol). It brings AI agents into your vault, where your notes live. Instead of starting from a blank chat, an agent draws on the notes you've already written – and can write new ones back – so it works from your own knowledge whether you're researching, drafting, planning, or vibe-coding. Run several at once, each in its own tab, and keep working while they do.

Agent Console is based on [Agent Client](https://github.com/RAIT-09/obsidian-agent-client) by [@RAIT-09](https://github.com/RAIT-09), originally released under Apache-2.0. See [NOTICE](https://github.com/donivatamazondotcom/obsidian-agent-console/blob/main/NOTICE) for full attribution.

### Supported Agents

Use the agent you already have. A fresh install picks the first one it finds on your machine, and any agent built on the Agent Client Protocol works too.

| Agent | Provider | Integration |
|-------|----------|-------------|
| **[Kiro CLI](https://kiro.dev)** | Amazon | via built-in ACP support (V3 engine; older versions run on V2) |
| **[Claude Code](https://github.com/anthropics/claude-code)** | Anthropic | via [ACP adapter](https://github.com/agentclientprotocol/claude-agent-acp) |
| **[Codex](https://github.com/openai/codex)** | OpenAI | via the [ACP adapter](https://github.com/agentclientprotocol/codex-acp) |
| **[OpenCode](https://opencode.ai)** | Open source | via built-in ACP support (runs local models via ollama) |
| **[Antigravity CLI](/agent-setup/antigravity-cli)** | Google | via built-in ACP support (`agy acp`) |
| **[Gemini CLI](https://github.com/google-gemini/gemini-cli)** | Google | with `--experimental-acp` option (legacy – see Antigravity CLI) |
| **Custom** | Various | [Any ACP-compatible agent](https://agentclientprotocol.com/overview/agents) (e.g., Qwen Code) |

### What you can do

- **Turn a rough outline into a finished draft** – open the note, start a chat, and ask the agent to expand your bullets into prose.
- **Interrogate your own vault** – ask about the note you're in; the agent reads it as context and answers in place.
- **Vibe-code a script or tool** – describe what you want, get working code back, and review the diff.
- **Keep a working log** – let an agent capture decisions and action items as you talk a problem through.
- **Run parallel trains of thought** – keep one tab digging into research while another drafts the summary.
- **Line up your next message while the agent works** – press Enter and it sends the moment the current reply finishes.
- **Redirect the agent the moment it goes sideways** – one keypress stops the current reply and sends your correction instead, without losing the conversation.
- **Fire a saved prompt in one click** – keep recurring kickoffs as notes and launch one from a chip or a `!` search.
- **Hand an agent what you're reading** – select part of an email thread in your browser, click a bookmark, and your "draft a reply" prompt opens with that text already in it.

### Why parallel?

An agent can work for minutes on its own. Tell one to research, another to draft a section, and a third to fix a script, then switch tabs while they work. Each tab's icon shows whether its agent is busy, waiting on you, finished, or stopped early, so you start the next job instead of waiting on the last.

The mental model: tell agents *what work to do*, not *how to do it*. With the right [skills](https://agentskills.io/home), agents figure out the steps. You stay focused on the work itself, with several streams moving at once.

*Agent Console was built start to finish this way – the plugin is its own proof.*

Ready to get started? Check out the [Installation Guide](/getting-started/).
