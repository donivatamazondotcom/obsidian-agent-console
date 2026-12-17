# Finding Other Kiro Sessions

Let a Kiro CLI chat find your other Kiro sessions, so it can pick up decisions and context another chat already worked out instead of asking you.

## Turn it on

1. Open **Settings → Agent Console**, then the **Kiro CLI** section (or the custom agent that runs `kiro-cli`).
2. Turn on **Find other sessions**.
3. Start a new chat. The setting applies to chats you start after changing it; open chats keep what they started with.

The setting needs the V3 engine (see [Choose the engine](../agent-setup/kiro-cli.md#choose-the-engine)). On **V2 (legacy)** the toggle is greyed out with "Needs the V3 engine". It was tested on Kiro CLI 3.10.2. If your Kiro CLI is too old for V3, chats run on V2 and the setting has no effect, even though the toggle stays on.

A chat keeps the setting it started with when it reopens after you restart Obsidian. If Kiro can't reopen the chat and Agent Console starts a new session for it, the new session uses the setting as it is then.

## What the agent can do

With **Find other sessions** on, the agent can:

- list and search your other Kiro sessions by branch, file, topic or decision;
- read another session's saved summary (its focus, decisions, recap and edited files);
- ask a question about other sessions, answered from their saved summaries;
- keep this chat's own title, summary, status and decisions up to date, so your other sessions can find it.

It can't change other sessions, run them, or send them messages. Reading saved summaries doesn't start a turn in another chat.

## When another session messages this chat

Kiro can start a turn in a chat on its own, for example when another session sends it a message. The chat then shows a **Kiro started a turn** row, with the agent's reply below it, the same way a reply to your own message appears. The message itself shows as **Message from ‹sender›**, naming the tab that sent it, or that session's title, or the start of its ID. When the turn starts right after a message, the two share one row: the message, folded, with the time the turn started at its right (see [Messages between sessions](./helper-sessions.md#messages-between-sessions)). This applies to a chat whose agent is running. A chat that was asleep or closed when the message arrived runs its turn elsewhere, and this chat doesn't show it (see **Message other sessions** under [The other session tools](#the-other-session-tools)).

## The other session tools

The same section has two more toggles:

- **Start helper sessions**, on by default, lets the agent start helper sessions that work beside this chat. See [Helper Sessions](./helper-sessions.md).
- **Message other sessions**, off by default, lets this chat message sessions it didn't start, and lets other sessions message it. Both sessions need this setting on, except when a helper messages the chat that started it. It reaches sessions in the same Kiro process, which today means a chat and its helpers. It also reaches sessions that aren't running, such as a closed chat or one [asleep to save memory](./tabbed-sessions.md#sleeping-tabs). It can't reach another chat that's awake. A session that wasn't running wakes and runs a turn in the sender's Kiro process. That turn uses credits, but Agent Console doesn't show it, even after you reopen the session.

## Example

Ask: "Which of my sessions is working on the `feature/export` branch?" The agent searches your sessions and names the one that is.
