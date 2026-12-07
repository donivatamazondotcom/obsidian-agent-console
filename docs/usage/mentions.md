# Note Mentions

Pull any note into a conversation by linking it, the way you would in a note: type `[[` or `@` — the agent reads that note as part of your message.

## Link a note with [[ or @

Type `[[` in the message box, just as in a note, and a list of your notes appears. Keep typing to filter — spaces are fine, so `agent con` finds **Agent Console**, the same way Obsidian's quick switcher works. Pick a note with **Enter** (or click) and Agent Console inserts `[[Note Name]]`, with the cursor right after the link and no extra spaces. `![[` works too and keeps the `!`.

Typing `@` opens the same list and inserts `@[[Note Name]]`. Both spellings do the same thing, so use whichever you prefer.

To dismiss the list and keep typing, press **Esc** or **Shift+Enter** — the same keys that close Obsidian's own `[[` link autocomplete (v1.3.5+); your typed text stays as-is and the list stays closed until you start a new link. Typing `|`, `#` or `^` after the note name closes the list too, so you can add an alias, heading or block by hand.

The list also shows a hint bar along the bottom with the keys — navigate, add to context, and dismiss — so you never have to guess the shortcuts.

When you send the message, every note you linked becomes part of the chat's context: it appears as a pill in the [context strip](/usage/context-strip) and stays there for the rest of the conversation. That includes links you paste or type by hand, such as `[[Note]]`, `[[Note|Alias]]`, `[[Note#Heading]]` or `[[folder/Note]]` (the whole note is attached), and links that a [quick prompt](/usage/quick-prompts) fills in from your selection.

A few links don't attach:

- Links inside `code` or a code block, just as Obsidian doesn't treat them as links.
- Links to notes that don't exist, and links to files that aren't notes (such as `[[diagram.png]]`).
- Links in a button you click in the agent's reply, because the agent wrote that text.

The context strip holds up to 8 notes. When a message links more notes than fit, the first ones in the message attach and a notice tells you how many did, for example "Added 6 of 11 linked notes to the context strip."

Linked notes in your sent message show as clickable chips. A chip is a link to the note; the context strip is the record of what's attached.

<p align="center">
  <img src="/images/mention-context.gif" alt="Typing an @ note mention, choosing a note, and sending — the mentioned note appears as a pill in the context strip" />
</p>

## What the agent receives

Sending a message with a mention includes the note's full content, so the agent can reference, analyze, or edit it. Notes longer than 16,000 characters are sent as a link instead, and the agent reads them when it needs to. Agent Console never sends a cut-off note: a partial note usually makes the agent read the whole file anyway.

## Pinning vs mentioning

Both put a note in the context strip — pick whichever fits the moment:

- **Link (`[[` or `@`)** when you're already typing and want to reference a note in this message.
- **Pin (grab button)** when you want a note in context without sending a message yet.

See [Context Strip](/usage/context-strip) for the full picture of how context is pinned, shown, and controlled.

## Opening linked notes

Note references in the chat panel are clickable — both the mention chips you send and any `[[wikilinks]]` an agent writes back in its replies. Clicking follows Obsidian's usual link conventions:

| Action | Result |
|--------|--------|
| Click | Opens the note (honors your **Always open in new tab** setting) |
| Cmd/Ctrl + click | Opens in a new tab |
| Cmd/Ctrl + Alt + click | Opens in a split pane |
| Cmd/Ctrl + Alt + Shift + click | Opens in a new window |
| Middle-click | Opens in a new tab |

Hover a link to preview the note without opening it — the same **Page preview** popover you get elsewhere in Obsidian. By default you hold Cmd/Ctrl while hovering; you can change whether the modifier is required under **Settings → Core plugins → Page preview**.

Links to notes that don't exist are shown in Obsidian's unresolved-link style, just like in a note. Hovering one previews "not created yet", and clicking it creates the note (in your **Files & Links → Default location for new notes** folder) — the same behavior as the editor and reading view.

## See also

- [Context Strip](/usage/context-strip) — pin, show, and control what the agent sees
- [Basic Usage](/usage/) — the essentials
