# Helper Sessions

Let one chat hand parts of a job to helpers that work at the same time, and keep an eye on all of them from the chat that started them. Kiro CLI starts helper sessions; Claude Code and Codex start sub-agents. Both show in the chat's Helpers list, and you can open each one as its own tab. The setup and controls below are for Kiro CLI; see [Claude Code and Codex sub-agents](#claude-code-and-codex-sub-agents) for what's different there.

## Turn it on or off

**Local sessions** is on by default for Kiro CLI on the V3 engine, so a new Kiro chat can start helpers without any setup. Kiro asks before each helper starts, unless [Auto-allow permissions](./editing.md#auto-allow-permissions) is on.

To turn it off:

1. In a Kiro chat's composer, hover the **On**/**Off** chips to find **Local sessions**.
2. Set it to **Off**. The chat changes right away, and new chats for that agent start with it off.

A chat whose first message goes out with Local sessions on also tells the agent when a helper is worth starting and how to brief one (see [Obsidian system prompt](./obsidian-context.md)). If you turn Local sessions on later in a chat, the agent can start helpers but gets no extra guidance; start a new chat to get it.

Helper sessions need the V3 engine (see [Choose the engine](../agent-setup/kiro-cli.md#choose-the-engine)).

## Starting a helper

When the agent wants a helper, Kiro asks first. The request shows in the chat as **Start a helper session with this task:**, followed by the task the agent wrote for the helper. Allow it, and the helper starts working.

Helpers work in the same folder as the chat that started them and can edit the same files. "Always allow" choices you make in that chat also apply to its helpers.

Helpers can also edit the same files at the same time, and nothing keeps their edits apart. Two helpers writing one file can overwrite each other's changes, so give parallel helpers separate files, or tasks that only read.

<p align="center">
  <img src="/images/helper-open.webp" alt="Agent Console tool call row for a started helper session, collapsed, with an Open helper button" class="inline-shot" width="560" />
</p>

## Helpers or separate tabs

**Run several tasks at once on one Kiro process, not one per tab.** Ask one chat to summarize three notes, and it can start three helpers. They run inside that chat's Kiro process and share its MCP servers. Three tabs you're working in would each start their own Kiro process and their own copy of every MCP server.

Measured on one Mac on December 20, 2026 (Apple M3 Pro, 36 GB of memory, macOS 26.7.3, Kiro CLI 3.13.1 nightly, about 20 MCP servers). Each setup ran four times, and each run summarized three short notes, one per helper or tab:

| | 3 helpers from one chat | 3 separate tabs |
|---|---|---|
| Memory once done | 1.7–2.2 GB | 4.0–4.8 GB |
| Processes | 43 | 129 |
| Credits used | 6.9–7.7 | 2.0–2.8 |

Helpers saved memory, not credits. Each helper used more credits than a tab (on average 1.2–1.3 against 0.7–0.9). On tasks this small, the starting chat's work (planning, briefing each helper and reading what they sent back) made up about half the credits. Each extra tab added about 1.1–1.6 GB, most of it that tab's own MCP servers. With fewer MCP servers, each tab needs less memory, so the memory gap is smaller. Letting idle tabs [sleep](./tabbed-sessions.md#sleeping-tabs) saves memory too.

A separate tab is still the better choice when:

- you want to steer the task yourself, message by message;
- the task should keep going on its own: helpers stop when the chat that started them closes, starts a new chat, switches agent or reloads, or when its Kiro process crashes (see [When the chat that started them closes](#when-the-chat-that-started-them-closes));
- you're watching credits and don't need the results combined.

## The Helpers list

While a chat has helpers, a **Helpers** list sits above the message box. Its header shows how many are working and how many need your approval, and you can collapse it. Each helper has one row:

- its title (click it to open the helper as a tab). A helper is named from the first line of the prompt that started it. If you rename the helper, the new name shows here, on **Open helper** and in the helper's later requests;
- what it's doing: **Working**, **Needs approval**, **Done**, **Stopped**, **Hit output limit**, **Hit step limit**, **Refused**, **Error**, **Ended** or **No turn yet**. **Error** means Kiro reported an error; **Ended** means the turn ended for a reason Agent Console doesn't name. **Needs approval** shows at once when a request from the helper waits for your answer. When Kiro reports an approval that Agent Console isn't holding, it shows once that approval has been open for half a second, so checks Kiro passes by itself don't make the row flicker;
- how long it has been in that state;
- **Stop**, while it works or waits;
- **Review**, when one of its requests is waiting for you.

Hover a row to see the helper's latest activity.

<p align="center">
  <img src="/images/helper-tray.webp" alt="Agent Console Helpers list: one helper working and one needing approval, each with its state, time, Stop and Review" class="inline-shot" width="560" />
</p>

While any of its helpers work, the chat's own status icon shows a dot in a slowly turning dashed circle, **Ready – helpers working**, instead of the plain ready dot. You can still send the chat a message. It keeps showing when one helper reports back while others still work, even if that reply arrives while you're on another tab. When the last helper finishes, the icon shows the tick if the chat replied while you were away, or goes back to ready if you've seen it.

### After a restart

The list also shows the chat's helpers that its current Kiro process doesn't run, for example after you quit Obsidian or reload Agent Console. They come first, as **Not running here**, with no time and no **Stop**. Click a title to open that helper and read what it did. **Clear** removes a row; the helper stays in Session History, and its row comes back if the chat messages it again. The header counts only the helpers that are running.

On your next message, Agent Console tells the agent which helpers it started aren't running in its process, so it doesn't wait for results that won't come. A message that starts with `/` doesn't carry it; the next one does.

While a helper has no tab open, its approval requests appear in the chat that started it, as **Helper ‹title› wants to: ‹action›**. Answer them there, in any order: every waiting request has its own buttons, including after you press Stop in the chat. **Review** scrolls to that helper's request. Once you open its tab, new requests appear there.

A chat can run on another chat's Kiro process: a message from that chat woke it, or you reopened it while that chat's process was still running the turn (see [Messages between sessions](#messages-between-sessions)). Its Helpers list still shows only its own helpers, and their approval requests appear in it, as they would in any chat. If you close the chat, start a new chat in it or reload it while a request waits, the request moves to the chat whose process runs the helper, which lists the helper until you answer; the row left behind says the request moved to another chat's tab. A request that arrives while the chat isn't on that process (for example while it's asleep) also waits in that other chat, and **Review** takes you there. If you close the chat, the chat whose process runs its helpers lists them, so you can still stop them.

## Opening a helper as a tab

A helper doesn't open a tab on its own. To read its work or talk to it, click its title in the Helpers list, or **Open helper** on the request that started it. The tab shows a robot icon and a banner naming the chat that started it. While Kiro sends the helper's history, the tab shows **Restoring session...**. Then the whole conversation appears at once, scrolled to the end.

After a restart or reload, a helper's tab that was open comes back with its icon and banner. If its Kiro session isn't on this computer, your first message starts a new session there and the tab becomes an ordinary chat.

In a helper's tab:

- Send messages and use **Stop** as in any chat.
- Closing the tab doesn't stop the helper; it keeps working, and its row stays in the Helpers list.
- **New chat in directory…** and picking an agent in the menu (shown as **New chat with**) open a new tab, so nothing in the helper's tab is cleared.
- Hard reload (Shift-click the reload button) opens a new tab when the helper isn't running on the chat that started it, for example after a restart. While it is running there, hard reload isn't available.
- **Rename with AI** isn't available.

Helpers are saved like other chats, so you can also open one from Session History.

## When the chat that started them closes

Helpers run in the Kiro process of the chat that started them. If you close that chat, start a new chat in it, switch its agent or reload it while helpers are working, Agent Console asks first, then stops them and adds a row: "Stopped ‹N› helper sessions." Closing the whole panel from its tab menu, or with Obsidian's **Close all**, can't ask first: it stops them too.

Quitting Obsidian, or reloading, updating or turning off Agent Console, ends their work too, with no row in the chat. Their results won't arrive. When the chat comes back, its Helpers list shows them as **Not running here**, and the agent is told on your next message (see [After a restart](#after-a-restart)).

## Messages between sessions

A helper can send its results back to the chat that started it, and Kiro may start a turn to act on them (see [When another session messages this chat](./session-tools.md#when-another-session-messages-this-chat)). Each result shows as one folded **Message from ‹sender›** row, so the chat's own answer stays easy to find:

- The row shows the result's first line. Click it, or press Enter or Space, to open the full report under it in smaller, muted text. Click again to fold it. Rows start folded each time you open the chat.
- A short result, one paragraph or less, shows in full with nothing to open.
- When Kiro started a turn right after the result arrived, the time it started shows at the right of the row.
- The sender's name is a link. It switches to the sender's tab when one is open, and otherwise opens that chat from Session history. If the chat isn't saved, the name is plain text.
- A message that arrives while the agent is writing shows right after the paragraph it arrived in. When the agent answers it in a new response, that response starts below it.

When the agent names a helper by its session ID in a reply, the chat shows the helper's name instead, as a link to its tab. Hover the name to see the ID.

<p align="center">
  <img src="/images/helper-results-folded.webp" alt="Agent Console chat with two Message from rows, one short, one opened to a muted report, and a reply naming the helpers" class="inline-shot" width="560" />
</p>

A helper's answer only reaches the chat when the helper sends it. If a helper ends a turn the chat started without sending anything back, for example because it wrote its answer only in its own transcript, the chat says so: "‹helper› ended its turn without messaging you." (or that it stopped, or hit a limit). Use **Open helper** on that row to read what it did. Turns you start in the helper's own tab don't add this row. On your next message, Agent Console also tells the agent which helpers ended without messaging it, once, so it doesn't keep waiting for them. Turns Kiro starts on its own, such as one started by another helper's result, don't carry this.

<p align="center">
  <img src="/images/helper-no-reply.webp" alt="Agent Console chat row saying a helper ended its turn without messaging you, with an Open helper button" class="inline-shot" width="560" />
</p>

Set **Session messaging** to **On** in the composer to let a chat message sessions it didn't start, and to let other sessions message it. Both sessions need it on, except when a helper messages the chat that started it. It reaches sessions in the same Kiro process, which today means a chat and its helpers. It also reaches sessions that aren't running, such as a closed chat or one [asleep to save memory](./tabbed-sessions.md#sleeping-tabs). It can't reach another chat that's awake. A session that wasn't running wakes and runs a turn in the sender's Kiro process, and that turn uses credits. A chat that was asleep joins the sender's process and shows the turn in its own tab. A closed chat shows the turn when you reopen it while the chat that messaged it is still running: it joins that chat's Kiro process, as an asleep chat does. After that process ends (you close the sender's tab or restart its agent, it goes to sleep, or you reload the plugin or restart Obsidian), a reopened chat doesn't show the turn, though its agent remembers it. The sender's tab shows a **Session ‹name› is working in this tab's Kiro process** row, with a Stop button while that turn runs and no chat shows it; click the name to open that chat. When the turn ends, the row says how: **Session ‹name› stopped.**, **…finished its turn.**, **…ended its turn.**, **…stopped with an error.**, or **…stopped when this tab's Kiro process ended.** A row in a chat you reopen later, whose end the plugin didn't see, says the session **was working**. A session name in a **Message from** row or in a reply opens that chat the same way.

## How many helpers at once

**Settings → Agent Console → Permissions → Most helpers working at once** sets the limit, from 1 to 20 or **Unlimited** (default 8). At the limit, Agent Console declines Kiro's request to start another and says so in the chat. Kiro's own limits still apply.

## A session working in this chat's process

Sometimes Kiro wakes a session that no open tab follows, for example an older helper after a restart. If a tab already holds that session, it connects to this chat's process and shows "This chat now runs in ‹tab›'s Kiro process." Otherwise this chat shows "Session ‹name› is working in this tab's Kiro process." with a **Stop** button, until that turn ends. The row then says how it ended, for example "Session ‹name› stopped." after you click **Stop**.

## Claude Code and Codex sub-agents

When Claude Code (or Codex 2.16.1 or later) starts a sub-agent, it shows in the chat's Helpers list too. There's nothing to turn on.

Sub-agent rows need a `claude-agent-acp` build that sends sub-agent updates: 0.90.0 or later (checked with 0.93.0). With an older Claude Code adapter (0.89, for example), a sub-agent's tool calls may not show, and its approval requests can show in the chat as **Session ‹id› wants to: …** (or **Session ‹id› asks for approval**); answer them there. To update, run `npm install -g @agentclientprotocol/claude-agent-acp@latest`.

- The chat shows a **Message to ‹sub-agent›** row with the task, the sub-agent's tool calls, then a **Message from ‹sub-agent›** row with its answer.
- Its row shows **Working**, **Needs approval**, **Done**, **Stopped**, **Error**, **Idle** (it stopped with no reason given) or **State unknown** (the agent hasn't said what it's doing). Hover the row to see its agent type.
- **Stop** stops just that sub-agent, when the agent allows it. Stopping the chat stops sub-agents that were working in the foreground; a background sub-agent keeps working and its requests stay answerable.
- Its approval requests show in the chat, as **Helper ‹title› wants to: ‹action›**. **Review** scrolls to the request.

### Opening a sub-agent as a tab

Click a sub-agent's title in the Helpers list, or its name in a **Message to** or **Message from** row, to open what it has done in a helper tab. The tab shows its messages, thinking and tool calls, and keeps up while it works.

A sub-agent tab can't take messages: the message box is turned off and says why. While it works you can usually stop it there; the message box says when you can't. Reload isn't available in a sub-agent tab, and New chat or an agent pick opens a new tab. Its approval requests stay in the chat that started it; the tab's banner links to them.

After a restart, or once the chat's agent process has ended, a sub-agent tab keeps the transcript it saved and says it isn't running here. Focusing it starts nothing. If the agent later sends that sub-agent more work, its row comes back as **Working**, and its tab shows the new work with a note that earlier work isn't shown there; that tab doesn't save, so the saved transcript stays as it was.

If the chat that started a sub-agent had to drop some of its updates after you first opened its tab, reopening the tab shows a note that this tab won't save. Its saved transcript stays as it was, and the new work it shows isn't saved.

After a restart the Helpers list starts empty for these chats: the agent doesn't report sub-agents from before. Forking a sub-agent's chat from Session History starts an ordinary chat with its transcript.

