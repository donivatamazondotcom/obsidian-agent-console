# Finding Other Kiro Sessions

Let a Kiro CLI chat find your other Kiro sessions, so it can pick up decisions and context another chat already worked out instead of asking you.

## Turn it on

1. In a Kiro CLI chat on the V3 engine, find the session-tool chips in the composer. Each reads **On** or **Off**; hover or open one to see which tool it is.
2. Set **Session awareness** to **On**. The chat changes right away.
3. New chats for that agent start with your last pick. Agent Console remembers it for each agent, because Kiro keeps no default of its own.

The session tools need the V3 engine (see [Choose the engine](../agent-setup/kiro-cli.md#choose-the-engine)), and they show in the composer only on Kiro CLI builds that send them as session options (see [Kiro CLI](../agent-setup/kiro-cli.md#choose-the-engine)).

A chat keeps its own values when it reopens after you restart Obsidian. If Kiro can't reopen the chat and Agent Console starts a new session for it, the new session uses the agent's remembered picks.

## What the agent can do

With **Session awareness** on, the agent can:

- list and search your other Kiro sessions by branch, file, topic or decision;
- read another session's saved summary (its focus, decisions, recap and edited files);
- ask a question about other sessions, answered from their saved summaries;
- keep this chat's own title, summary, status and decisions up to date, so your other sessions can find it.

It can't change other sessions, run them, or send them messages. Reading saved summaries doesn't start a turn in another chat.

## When another session messages this chat

Kiro can start a turn in a chat on its own, for example when another session sends it a message. The chat then shows a **Kiro started a turn** row, with the agent's reply below it, the same way a reply to your own message appears. The message itself shows as **Message from ‹sender›**, naming the tab that sent it, else the name it has in Session history (for a helper, the agent's title comes first unless you renamed it), else the start of its ID. When the turn starts right after a message, the two share one row: the message, folded, with the time the turn started at its right (see [Messages between sessions](./helper-sessions.md#messages-between-sessions)). This applies to a chat whose agent is running, and to one asleep to save memory: an asleep chat joins the sender's Kiro process, shows **This chat now runs in ‹sender›'s Kiro process**, and then shows the turn. It keeps running in that process, with the sender's Auto-allow setting, until the sender's tab stops its Kiro process: closing that tab, restarting its agent (Shift-click Reload), that tab going to sleep, or that tab's first message to a different agent after a switch. New chat in the sender's tab starts a new session in the same process, so the chat stays joined. The chat then says **‹sender›'s tab stopped the Kiro process this chat ran in**, and your next message continues it in its own process. A chat that was closed when the message arrived runs its turn in the sender's process. It shows the turn if you reopen it while that process still runs, and otherwise doesn't (see **Session messaging** under [The other session tools](#the-other-session-tools)).

## The other session tools

The composer has more session-tool chips:

- **Local sessions**, on by default, lets the agent start helper sessions that work beside this chat. See [Helper Sessions](./helper-sessions.md).
- **Session messaging**, off by default, lets this chat message sessions it didn't start, and lets other sessions message it. Both sessions need it on, except when a helper messages the chat that started it. It reaches sessions in the same Kiro process, which today means a chat and its helpers. It also reaches sessions that aren't running, such as a closed chat or one [asleep to save memory](./tabbed-sessions.md#sleeping-tabs). It can't reach another chat that's awake. A session that wasn't running wakes and runs a turn in the sender's Kiro process, and that turn uses credits. A chat that was asleep joins the sender's process and shows the turn in its own tab. A closed chat shows the turn when you reopen it while the chat that messaged it is still running: it joins that chat's Kiro process, as an asleep chat does. After that process ends (you close the sender's tab or restart its agent, it goes to sleep, or you reload the plugin or restart Obsidian), a reopened chat doesn't show the turn, though its agent remembers it. The sender's tab shows a **Session ‹name› is working in this tab's Kiro process** row, with a Stop button while that turn runs and no chat shows it; click the name to open that chat. When the turn ends, the row says how: **Session ‹name› stopped.**, **…finished its turn.**, **…ended its turn.**, **…stopped with an error.**, or **…stopped when this tab's Kiro process ended.** A row in a chat you reopen later, whose end the plugin didn't see, says the session **was working**. A session name in a **Message from** row or in a reply opens that chat the same way.
- **Conductor skill**, off by default, offers Kiro's bundled Conductor skill for coordinating your other sessions. Kiro offers the skill only when **Session awareness**, **Local sessions** and **Session messaging** are on too. With all four on when a chat's first message goes out, Agent Console leaves out its own helper guidance, because Conductor brings its own rules. To use the Conductor skill without Agent Console's helper guidance, turn the four on and start a new chat.
- **Cloud sessions** shows only when a session already has it on, for example one started in another Kiro client, so you can turn it off. Agent Console doesn't support helpers that run as cloud sessions yet.

## Messaging a chat by its chat ID

A chat has two IDs. Its **chat ID** is the one in its chat link and in an exported note's `chat_id`; it's the one you can copy. Its **session ID** (starting with `sess_`) is the one Kiro's session tools take.

When a message you send names a saved chat by its chat ID or its chat link, Agent Console tells the agent that chat's session ID along with your message, so asking "message the chat at ‹link›" works. This applies when the chat you're typing in has **Session awareness**, **Local sessions** or **Session messaging** on, and the chat you name is a Kiro CLI chat on the V3 engine. It covers only the words you type, not notes the agent reads.

Kiro refuses a message to an ID it doesn't know with "Not authorized to target session …", the same words it uses for a real refusal. When that happens, Agent Console adds a line under the refused **Send Message** step:

- **This is the chat ID of ‹chat›. Kiro's session tools need its session ID: ‹session ID›**: the agent used a chat ID. Tell it the session ID shown, which you can select and copy.
- **No saved chat in this vault has this ID.**: no chat in this vault's history has that ID, as a chat ID or a session ID.

There's no line when the ID is a session Agent Console knows; then the refusal is Kiro's own rule (see **Session messaging** above).

## Example

Ask: "Which of my sessions is working on the `feature/export` branch?" The agent searches your sessions and names the one that is.
