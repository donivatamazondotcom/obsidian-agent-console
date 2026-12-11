# Finding Other Kiro Sessions

Let a Kiro CLI chat find your other Kiro sessions, so it can pick up decisions and context another chat already worked out instead of asking you.

## Turn it on

1. Open **Settings → Agent Console**, then the **Kiro CLI** section (or the custom agent that runs `kiro-cli`).
2. Turn on **Find other sessions**.
3. Start a new chat. The setting applies to chats you start after changing it; open chats keep what they started with.

The setting needs the V3 engine (see [Choose the engine](../agent-setup/kiro-cli.md#choose-the-engine)). On **V2 (legacy)** the toggle is greyed out with "Needs the V3 engine". It needs a Kiro CLI with session tools; it was tested on Kiro CLI 3.10.2. An older Kiro CLI ignores it, and Agent Console can't tell, so nothing changes.

## What the agent can do

With **Find other sessions** on, the agent can:

- list and search your other Kiro sessions by branch, file, topic or decision;
- read another session's saved summary (its focus, decisions, recap and edited files);
- ask a question about other sessions, answered from their saved summaries;
- keep this chat's own title, summary, status and decisions up to date, so your other sessions can find it.

It can't change other sessions, run them, or send them messages. Reading saved summaries doesn't start a turn in another chat.

## Example

Ask: "Which of my sessions is working on the `feature/export` branch?" The agent searches your sessions and names the one that is.
