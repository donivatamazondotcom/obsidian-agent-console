# Context Strip

The context strip is the row above the message box that shows exactly what notes the agent can see. You decide what goes in it, and your choices stay put — even as you click around your vault.

## Why it exists

Without the context strip, the agent's context follows whatever note you happen to have open. Click into a different note mid-conversation and the agent quietly starts answering about *that* note instead. The context strip fixes this: context is something you **pin to the chat**, not something that changes under you.

## How it works

Each note in context shows as a **pill** in the strip. There are two kinds:

- **Pinned pill (solid):** a note you've pinned to this chat. It stays until you remove it.
- **Provisional pill (dashed):** the note you currently have open, riding along as a suggestion. It becomes part of the conversation only when you send your first message.

When you send a message, any provisional pill **pins** and becomes a pinned pill. From then on, the chat keeps that context no matter which note you open next.

## Pinning and removing notes

- **Grab the active note:** click the grab button in the strip, or run the **"Toggle active note in context"** command (bind it to a hotkey for one-key pinning). Running it again ungrabs the note.
- **Add more notes:** link them in your message with `[[Note]]` or `@[[Note]]` — linked notes pin into pills when you send, up to the strip's 8 notes. If a message links more than fit, a notice says how many were added. See [Note Mentions](/usage/mentions).
- **Remove a note:** click the ✕ on its pill, or focus a pill (Tab to it) and press **Backspace** or **Delete** to remove it.

<p align="center">
  <img src="/images/temporary-disable.gif" alt="Removing the auto-pinned active note from the context strip with its remove button, then pinning it back with the grab button" />
</p>

## Default context

On a fresh chat, the note you have open is offered as a provisional pill automatically. Prefer to start every chat with an empty strip and pin notes by hand? Turn this off under **Settings → Agent Console → Chat behavior → "Active note as default context"**.

## Context survives restarts

The notes you've pinned are saved with the chat session. Quit and reopen Obsidian, and each restored tab comes back with its context intact.

## Long notes and selections

The first time you send a message with a pinned note, Agent Console includes the note's content, so the agent can start working without opening the file. After that, the pin is sent as a link only, which keeps long chats light. Notes longer than 16,000 characters are always sent as a link, and the agent reads them when it needs to. A selected passage is sent as text, up to 10,000 characters. All of this is automatic — you don't need to manage it.

::: tip Context strip vs context files
The context strip is a **plugin** feature — per-chat notes you pin in the moment. [Context files](/usage/context-files) (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`) are an **agent** feature — standing instructions the agent reads at the start of every session. Use the strip for "look at these notes for this conversation"; use context files for "always remember this."
:::

## See also

- [Note Mentions](/usage/mentions) — `@`-mention notes inline in a message
- [Tabbed Sessions](/usage/tabbed-sessions) — each tab keeps its own context
- [Context Files](/usage/context-files) — agent-level standing context
