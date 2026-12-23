# Tabbed Sessions

Run multiple AI agents in parallel as tabs in the chat sidebar.

::: tip Headline feature
Tabs are how Agent Console handles multi-session work. Each tab is an independent agent session with its own scroll position, mode, and model — you switch between them without losing context.
:::

## Why tabs

AI agents work asynchronously. Tell one to research a topic, another to fix a bug, a third to draft documentation. Tabs let you keep all three open, switch among them while they work, and come back when each is ready.

Status icons on each tab tell you at a glance which agent needs attention.

<p align="center">
  <img src="/images/parallel-sessions.gif" alt="Sending a prompt in one session tab, opening a second tab, and sending another — each tab keeps its own conversation and status icon" />
</p>

## The tab bar

The tab bar appears at the top of the chat sidebar. Each tab shows:

- **Label** — generated for each new chat; how it's generated is configurable (see [Tab titles](#tab-titles) below). Editable any time via right-click rename. The **active** tab widens to show its full title, capped to the sidebar width so the title and close button always stay in view; inactive tabs stay short. Hover any tab to see its full title.
- **Status icon** — shows what the tab needs from you. Hover it for a short description.

  | Icon | Meaning |
  |---|---|
  | Warning triangle (pulsing) | Needs your approval – the agent paused on a tool call |
  | Crossed circle | Something went wrong |
  | Circle with `!` | Stopped early while you were away – the agent hit a length or step limit, declined to continue, or the send failed |
  | Speech bubble with `!` | Your last message failed and its error is still shown below the chat. Close the error or send again to clear it |
  | Tick | Finished while you were away |
  | Spinner | Working |
  | Dashed circle (slowly turning) | Connecting to the agent |
  | Dot in a dashed circle (slowly turning) | Ready for your next message; [helpers](./helper-sessions.md) this chat started are still working |
  | Dot in a circle | Ready for your next message. A brand-new tab shows this too, because it connects as soon as you send |
  | Moon | Asleep to save memory, or reopened and not yet woken (see [Sleeping tabs](#sleeping-tabs)) |
  | Empty circle | Not connected: the agent hasn't started yet, or it stopped (see [When an agent stops](#when-an-agent-stops)) |

  The tick and the circle with `!` only appear on a tab you weren't looking at when the reply ended – a background tab, or any tab while Obsidian was in the background. They clear as soon as you switch to the tab, come back to the window, or send again. They survive reloading Agent Console or restarting Obsidian, so a sleeping tab that finished while you were away still shows the tick instead of the moon. Stopping a reply yourself never leaves a mark. While [helpers](./helper-sessions.md) the chat started are still working, the tick waits: the tab keeps showing the helpers icon and shows the tick when the last helper finishes. A failed message you've already seen shows the speech bubble instead, for as long as its error is on screen – even on a sleeping tab.
- **Close button** (×) — appears on hover

A `+` button on the right of the tab bar opens a new tab.

### Find any tab

The `˅` chevron beside it opens the tab list, a small panel under the chevron that lists **every** tab, including any scrolled out of view. Use it to find the chat you want when many are open, even ones from weeks ago.

- **Type to find a tab** – the search box filters as you type. It looks at each tab's name, its saved chat title, its folder (when it isn't the agent's usual one) and the agent's name. The best matches come first, and the matching letters are highlighted. When a tab matches only on its saved title or folder, that text shows on the right of the row.
- **See how old each chat is** – each row shows the tab's [status icon](#the-tab-bar), its name and when it last finished a turn: "now", "12m", "2h", "3d", "5w" or "2mo". A chat that hasn't finished a turn since this update shows when it last changed instead. A new tab that hasn't been used yet shows no time. The tab you're on is in bold.
- **Choose the order** – the sort button next to the search box picks how the list is ordered while the box is empty: last activity (new to old, the default, or old to new), tab order, status (tabs that need you first), or title (A to Z or Z to A). Your choice is kept. It changes only this list, never the order of your tabs.
- **Close tabs without leaving the list** – hover a row, or select it with the arrow keys, and click the × that replaces its time. `Shift+Delete` closes the selected row too. A closed tab can be reopened as usual.
- **Keyboard** – focus starts in the search box. `↑` / `↓` move through the rows, `Enter` switches to the tab, and `Esc` closes the list. `Tab` moves to the sort button and the close button. The × at the top right closes the list.

<p align="center">
  <img src="/images/tab-status-dropdown.webp" alt="Agent Console tab list: a search box with a sort button, and every chat with its status icon, name and last activity time" class="inline-shot" width="600" />
</p>

## Vertical tabs

See which chat needs you without opening a list. New installs start with vertical tabs, icons only. If you've used Agent Console before, your tabs stay in the top bar until you choose **Vertical** in **Settings → Tabs → Tab display**. The tabs move from the top into a narrow column on the right edge of the chat view. Each tab shows only its [status icon](#the-tab-bar), so in a narrow sidebar you can see 20 tabs or more at a glance. Choose **Horizontal** to go back to the top bar. The change takes effect at once and doesn't disturb your open chats.

<p align="center">
  <img src="/images/tab-rail-icons.webp" alt="Agent Console with tabs in a slim column on the right, each tab shown only as its status icon" />
</p>

- **Know which chat you're in** – the chat header shows the active chat's title, so you don't have to hover the column to find out.
- **See a tab's name** – hover a tab. The first one takes a moment; after that, every tab you pass shows its name and status straight away. Press `Esc` to hide it.
- **Show names all the time** – drag the column's inner edge to make it wider. From about twice its narrow width it shows names, cut off with "…" when they're long; let go below that and it snaps back to icons only. Double-click the edge to switch between icons only and your last width. Your width is kept across restarts.
- **Close a tab in one click** – when the column is wide enough to show names (about three times its narrow width), hover a tab and click the × that appears at its right end. The × shows only while you hover, so a resting column shows just status and names. In the narrow, icons-only column there's no × – middle-click or right-click instead, or widen the column.
- **Everything else works the same** – click a tab to switch, middle-click to close it, and right-click for Rename, Rename with AI, Copy link to chat and Close (on the column, "Close to the right" reads "Close below"). `+` and `˅` sit at the top of the column.
- **Keyboard** – `Tab` to the column, then `↑` / `↓` to move between tabs and `Enter` to switch. Press `Delete` (or `Backspace`) to close the tab you're on; focus moves to the tab that takes its place. Holding the key closes just one tab. You can also press the context-menu key or `Shift+F10` and choose **Close**. The resize edge is a `Tab` stop too: `←` makes the column wider, `→` narrower, and `Enter` switches between icons only and names.

<p align="center">
  <img src="/images/tab-rail-names.webp" alt="Agent Console tabs in a widened column on the right, each with its status icon and name" />
</p>

Reordering tabs by dragging works in the top bar only.

### What's new after an update

When you update Agent Console, a small **What's new** card appears once at the top of the chat view – not once per tab. It lists what's new since your last update. Each entry's heading links to its page in these docs, and some entries have a button to try the feature straight away, such as **Show tab list**, which opens the [tab list](#find-any-tab). Click **×** to dismiss the card; it stays gone in every chat view until the next update with something new. To see it again, run **Show what's new** from the command palette. New installs don't get the card.

<p align="center">
  <img src="/images/whats-new-card.webp" alt="Agent Console chat view with a What's new card: headings that link to the docs, a Show tab list button and Release notes" />
</p>

## Creating tabs

Three ways:

1. **+ button** at the right of the tab bar — opens a new tab with the active tab's agent
2. **Right-click the +** to pick a different agent for the new tab (agent picker)
3. **Command palette** → "New tab" — same as the + button

Each new tab starts connecting to a fresh agent session immediately, so pasted text is ready to send without typing an extra character first. The tab inherits the active note as context if `Active note as default context` is enabled.

## Switching tabs

- **Click a tab** to switch
- **Hotkeys** — assign in Settings → Hotkeys:
  - `Focus next chat view` (recommend `Cmd/Ctrl + ]`)
  - `Focus previous chat view` (recommend `Cmd/Ctrl + [`)
- **Keyboard** — press `Tab` to reach the tab bar. It lands on the current tab, which shows a focus ring. Use `←` / `→` to move between tabs (it wraps around), and `Home` / `End` to jump to the first or last tab. Moving the focus doesn't switch tabs. Press `Enter` or `Space` to open the focused tab, or `Shift + F10` to open its menu.
- **Scroll position is preserved** — each tab remembers where you left it

## Reordering tabs

**Drag a tab** along the tab bar to reorder. The order persists for the session.

## Tab titles

Get a useful tab name without thinking about it. **Settings → Agent Console → Tabs → Session title** controls how each new chat is labeled:

- **Suggested by the agent in its first reply** (default) — the agent reads your first message and proposes a short title, which appears as soon as its reply starts. Until then the tab shows a preview of your first message, so the tab is never blank. If your agent doesn't propose one, the preview just stays.
- **Generated from your first message** — the tab is named from the start of your first message. No agent involvement.
- **Agent name and timestamp** — the tab keeps the plain "agent + time" name it opens with and never changes on its own.

You can rename any tab yourself at any time (see below) — a manual rename always wins and is never overwritten by a suggestion. The chat header shows the same title for the chat you're in.

<p align="center">
  <img src="/images/ai-session-titles.webp" alt="Agent Console tab bar with chat tabs showing concise AI-generated session titles instead of generic labels" />
</p>

## Renaming tabs

Right-click a tab → **Rename**. Names must be unique within the session (duplicate rename is rejected). Names persist across reloads if the session was saved.

### Rename with AI

Get a fresh title for where the conversation is now — not just where it started. Right-click a tab → **Rename with AI**, or run **Rename current tab with AI** from the command palette. The tab's agent reads a short summary of the chat and proposes a title; a small ✨ pulses on the tab while it works (on the vertical tab rail with names hidden, a small ✨ sits at the corner of the tab's icon instead).

<p align="center">
  <img src="/images/tab-ai-rename-menu.webp" alt="Agent Console tab right-click menu with Rename with AI listed below Rename" />
</p>

- The request runs off to the side, so the conversation itself is not changed, and you can keep chatting while it runs.
- It works on an asleep tab too (the moon icon): the tab starts its agent first, then asks for the title. If the agent can't pick up the chat where it left off, you'll see the usual notice that it's continuing from the saved transcript.
- If you rename the tab yourself before the title comes back, your name wins.
- If another open tab already has that name, the new title gets a number, like `Fix scroll jitter (2)`.
- The title is saved to session history, the same as a manual rename.
- Use it when the automatic title didn't show up, or when the chat has moved on to a different topic.
- It's greyed out for agents that can't close a side conversation, such as Kiro CLI on the V2 engine. On those agents each request would leave a second copy of the agent's tools running until you closed the tab. The automatic titles still work.

## Linking to a tab's chat

Right-click a tab → **Copy link to chat** to copy a link that brings you back to this chat from any note. See [Chat Links](./chat-links).

## Closing tabs

- **Close button** (×) on the tab — visible on hover
- **Middle-click** the tab
- **Right-click → Close** — same as ×
- **Vertical tabs:** hover a tab and click its × (when names show), or press `Delete` on a focused tab — see [Vertical tabs](#vertical-tabs)
- **Right-click → Close others** — closes every tab except this one
- **Right-click → Close to the right** ("Close below" on vertical tabs) — closes all tabs to the right of this one

When **Close others** or **Close to the right** would close 2 or more chats, Agent Console asks first – "Close 4 chats?" – with **Cancel** focused, so `Enter` or `Escape` backs out. The dialog also says how many of those chats can come back with one **Reopen closed session tab**. It uses the same setting as the panel prompt below.

<p align="center">
  <img src="/images/confirm-bulk-close.webp" alt="Agent Console dialog asking to close 2 chats, saying they can come back with Reopen closed session tab, with Cancel focused" />
</p>

**You can close every tab, including the last one.** Closing the final tab clears the workspace to a blank landing screen (below) instead of being blocked — the same way closing the last tab in a browser lands you on a new-tab page. Right-click the only open tab and **Close** is available there too.

## The blank landing screen

Close the last tab and the chat sidebar shows a neutral landing screen — a launcher, not a dead end. Nothing is running; you start a new chat whenever you're ready:

- **Type a prompt and send** — starts a new chat on your default agent and sends the message, just like typing in a normal composer.
- **Fire a quick prompt** — any quick prompt that matches the note you're on starts a new chat and runs it.
- **New chat** / **New chat with an agent** — start an empty chat on your default agent, or pick the agent first.
- **Open session history** — browse your saved chats and reopen any of them in a fresh tab.

**Bring notes along.** The landing has the same note bar as a normal chat. Pin the note you're working on with the **+** button (or mention others with `@`), and the notes you pin come along into the new chat as its starting context — so the agent has them from the very first message.

If your default agent can't be found, the landing shows a card with the one step to set it up instead of the launcher – see [First Run](/getting-started/first-run).

Nothing connects on its own — the landing just waits for you. Restart Obsidian while you're on the landing and it comes back to the landing, not a surprise new session.

Changed your mind about closing? The **Reopen closed session tab** command (see [Commands](/usage/commands)) brings back the chat you just closed — including the last one — with its full conversation. After **Close others** or **Close to the right**, one Reopen brings back the whole batch, in its original order; when 2 or more come back, you stay on the tab you were using. Up to 10 close actions (50 chats in total) can be reopened this way until the panel closes or Obsidian reloads; older chats are always in session history. Chats that never started a session have nothing to bring back, and a chat that's already open in another tab isn't opened twice.

<p align="center">
  <img src="/images/zero-tab-landing.webp" alt="Agent Console zero-tab landing: a launcher composer, quick-prompt chips, and New chat / with an agent / Open session history actions" />
</p>


## Confirm before closing the whole panel

Closing a single tab is easy to undo, but closing the **whole panel** — `Cmd/Ctrl + W` while the panel is focused — tears down every open chat at once, including any agents still running. To prevent losing several sessions to one accidental keystroke, Agent Console asks first:

> **Close Agent Console?**
> You have 3 open chats. Closing this panel will close all of them.
>
> [Cancel] [Close panel]

<p align="center">
  <img src="/images/confirm-close-multiple-tabs.webp" alt="Agent Console confirm-close dialog warning that closing the panel closes all open chats, with Cancel and Close panel buttons" />
</p>

The prompt appears only when the panel has **2 or more** open chats. With a single chat, `Cmd/Ctrl + W` closes immediately — there's nothing ambiguous to confirm.

Turn it off under **Settings → Tabs → "Confirm before closing multiple chats"** (on by default). The same setting covers **Close others** and **Close to the right**.

::: tip Scope
This guards the keyboard close (`Cmd/Ctrl + W`), the path that most often fires by accident, and the bulk closes above. Closing the panel from the pane menu still closes immediately; reopen recently closed chats from [Session history](/usage/session-history).
:::

## Per-tab state

Each tab independently tracks:

- Agent process and session ID
- Mode and model
- Scroll position
- Input text — a half-typed prompt you haven't sent survives switching tabs, closing and reopening the panel, and restarting Obsidian
- Attached files (images, notes)
- Permission queue (pending tool-call approvals)

Switching tabs preserves all of this.

## Queue your next message

You don't have to wait for the agent to finish before lining up your next message. **While a tab is streaming a reply, type your next message and press Enter — it gets queued and sends automatically the moment the turn finishes.** Keep your train of thought moving instead of waiting for the cursor. While the agent is working, the empty composer hints this: *"Queue a message – hit Enter to send when {agent} is done."*

<p align="center">
  <img src="/images/queue-next-message.webp" alt="Agent Console composer locked with a Queued — sends when ready banner and Edit and Delete controls, holding the next message until ready" />
</p>

- **One at a time.** You can queue exactly one message per tab. While a message is queued the composer locks and shows a **Queued — sends when the agent finishes** banner with **Send now**, **Edit**, and **Delete** buttons. **Send now** stops the current reply and sends the queued message right away. **Edit** brings the message back into the composer so you can adjust it and queue again; **Delete** discards it and gives you an empty composer. (Edit recovers, Delete removes — the message is never lost just by editing.)
- **It waits for a clean finish.** A queued message only sends when the reply finishes normally. If the reply ends in an error, or you stop it, the message is **not** sent. Instead the composer unlocks and your text stays in it as a normal draft, so you can edit it and send it yourself.
- **It's safe to lose your place.** A queued message is really just your composer text with a "send this next" flag. If you close and reopen the panel, or restart Obsidian, the text comes back as a normal editable draft (the auto-send flag doesn't survive, because the turn it was waiting on is gone). Nothing sends behind your back after a restart.
- **Stop still works.** The **Stop** button keeps cancelling the live turn while a message is queued — queuing never takes away your ability to interrupt the agent. Stopping turns the queued message back into a draft.

Text only for now — staged image attachments aren't queued in this version.

## Completion notifications

Turn on **System notifications** in settings to get a notification when an agent finishes a reply — useful when several tabs are working at once and Obsidian is in the background. (Notifications stay quiet while Obsidian is focused.)

- **The notification names the tab.** The title is the tab's name, so you can tell which conversation just finished without opening Obsidian and scanning the tab bar.
- **Click it to jump straight there.** Clicking the notification brings the right vault window to the front and switches to that exact tab.

## Tab error recovery

If a tab crashes (rare; usually due to an agent process error), the tab shows an error boundary with a **Retry** button. Click Retry to reset just that tab without affecting others.

## Sidebar placement (left or right)

Agent Console lives in the sidebar — dockable on the **left or right**. Multiplexing happens through in-panel session tabs, not separate editor panes. Choose the side under **Settings → Agent Console → Display → Sidebar side**.

Each sidebar pane manages its own tabs independently. Open Agent Console in both the left and right sidebars and each keeps its own set of tabs, restoring them separately across restarts.

## Broadcast commands

Control multiple tabs at once from the command palette:

| Command | Description |
|---------|-------------|
| **Broadcast prompt** | Copy the active tab's input text and images to all other tabs |
| **Broadcast send** | Send messages in all tabs simultaneously |
| **Broadcast cancel** | Cancel ongoing operations in all tabs |

::: tip
Broadcast send is useful for comparing how different agents respond to the same prompt. Pair it with `Broadcast prompt` to set up the same question across tabs.
:::

A tab that already holds a [queued message](#queue-your-next-message) is **skipped** by both Broadcast prompt and Broadcast send (overwriting or double-queuing a committed message would lose it), and the skip is reported in the command's summary notice. Broadcast cancel cancels the live turns; any queued message becomes a normal draft in its tab rather than firing into the cancelled turn.

## Persistence across restarts

Open tabs survive an Obsidian restart. When you quit and reopen, each sidebar pane brings back its own tabs — same order, same active tab, each tab's conversation visible right away. Turn this off under Settings → Tabs → "Restore tabs on startup" (on by default). Panes restore independently; split views don't merge into one.

### Reopen the panel and pick up where you left off

You don't have to restart Obsidian to get your tabs back. Closed the Agent Console panel? Open it again the normal way — the ribbon icon or the **Open chat** command — and your last set of tabs comes back: every tab, the one you had active, each conversation, and any unsent draft. Opening the panel resumes where you left off, the same way relaunching Obsidian does.

### Turning the plugin off and on

Turned Agent Console off in **Settings → Community plugins** and back on? The chat panels that were open come back with their tabs, conversations and drafts, the same as after a restart. Panels you had closed stay closed. Settings stays open while they come back, and the tabs stay asleep until you type. Restored panels open where new panels go (your chat view location setting), not in their old spot. This follows "Restore tabs on startup" too.

When you actually want a clean slate, choose **Open new view** (in the tab-bar ⌄ menu, or the command of the same name) — that opens a fresh, empty panel and never pulls back old tabs. So "open" resumes and "new" starts fresh, with no overlap. Prefer everything fresh? Turn off Settings → Tabs → "Restore tabs on startup" and every open starts empty.

### Unsent drafts come back too

A half-typed prompt you never sent is restored with its tab. Whether you switch to another tab, close and reopen the panel, or restart Obsidian, the text you were composing is waiting in the composer when you come back — re-typing a long prompt from scratch is exactly the kind of rework this avoids. The draft clears the moment you send it. (Staged image attachments aren't part of the draft yet — text only.)

### Reload history that wasn't saved locally

Once in a while a restored tab can't find its saved messages on disk – rare, but it can happen if a write was interrupted while Obsidian was closing. When that happens the tab no longer comes back blank. It shows a short note, **"History for this tab is not stored locally,"** with a **Reload from agent** button. Click it and the agent replays the earlier conversation, so your history comes back. The tab shows **Restoring session...** while the agent sends it. Nothing reconnects on its own – the reload happens only when you ask for it.

## When chats connect

A chat you deliberately create starts connecting immediately. That includes a new tab, **New chat**, **Open new view**, and **Fork**. You can paste a prompt into a fresh tab and send it directly – there is no extra “wake-up” keystroke.

Chats brought back for reading stay disconnected until you interact. This includes tabs restored after a restart or panel reopen, **Reopen closed session tab**, and **Restore** from session history. Their saved conversation is visible right away; typing or sending reconnects the agent. If the previous session is gone – the agent restarted or it expired – the tab starts a new session, and your next message brings the earlier conversation along so the agent can continue. A one-time notice says the agent's internal state was not recovered. Very long chats are trimmed to the most recent messages.

Switching the agent for an existing tab also waits for interaction. It rebinds the tab without starting another session, so your next typed or sent message connects to the agent you picked.

## Sleeping tabs

**Keep lots of tabs open without slowing your computer down.** A tab you haven't used for an hour, while you work in another tab, goes to sleep: its agent stops to free memory. Each tab's agent and the MCP servers it starts can use from a few hundred megabytes to more than a gigabyte. For Kiro, most of that is MCP servers, so it depends on how many you've set up. On one Mac with about 20 MCP servers, each extra Kiro tab used about 1.1–1.6 GB ([measured December 20, 2026](./helper-sessions.md#helpers-or-separate-tabs)). A long day with many tabs adds up.

A sleeping tab shows a small moon instead of its usual dot. Hover it to see "Asleep to save memory." Tabs that come back after you restart Obsidian or reopen the panel, and chats you reopen (a closed tab, or a chat restored from session history), show the moon too. That includes the tab you're looking at, because its agent hasn't picked the conversation back up yet. The conversation stays on screen. Start typing or send a message and the tab wakes up in the same conversation, after a short "connecting" moment. A message from another session can also wake it, in that session's Kiro process (see [When another session messages this chat](./session-tools.md#when-another-session-messages-this-chat)). A tab that went to sleep while Obsidian was open wakes with the model, effort and mode it had, even if you picked others in another tab meanwhile. A tab reopened after a restart keeps its mode. Picking a model or mode on a sleeping tab wakes it first, then applies your choice.

<p align="center">
  <img src="/images/sleeping-tab.webp" alt="Tab bar with one tab showing a moon icon, meaning it is asleep to save memory" />
</p>

A tab never goes to sleep while it's the tab you're looking at, or while something is going on in it: a reply streaming, a permission question, a queued message, a running terminal, an AI rename, or text in the message box.

## When an agent stops

**Pick up where you left off after an agent crashes.** If a tab's agent stops on its own – it crashed, ran out of memory, or you ended its process – the tab says so in the chat: "‹agent› stopped running in this chat. Send a message to restart it." Its icon changes to the empty circle, and hovering it shows "Not connected". A reply that was streaming ends as failed, and a message waiting in the queue goes back into the message box so you can send it again.

Your next message restarts the agent in the same conversation, with the model, effort and mode the tab had. If you restart Obsidian before sending, the tab keeps its mode, and the model and effort are the agent's last-used ones. If the agent no longer has the conversation, the tab starts a new session and brings the earlier conversation along, as it does for a restored tab.

If the connection to the agent closed for a reason the agent reported, a "Connection closed" banner shows the reason and "Your next message restarts it." instead of the line in the chat. If the agent stops while a tab is still starting it, a "Session Creation Failed" banner says "‹agent› stopped while the session was starting" and "Your next message restarts it." If it stops during **Reload**, the reload says it failed, and your next message reconnects to the same conversation.

## See also

- [Session history](/usage/session-history) — browse past sessions, restore any in a new tab
- [Commands & Hotkeys](/usage/commands) — full list of keyboard shortcuts
