# Quick Prompts

Save the prompts you type over and over — "debrief this meeting", "summarize the selection", "get the latest on this project" — as little markdown notes, then fire them in one click. No more retyping the same kickoff every session.

A quick prompt is just a note in a folder. The note's `label` is the button text; the note body is the prompt that gets sent. Add a note, and the prompt shows up right away — no restart.

<p align="center">
  <img src="/images/quick-prompts.webp" alt="Agent Console composer with quick-prompt chips above the box and the ! launcher dropdown open: prompts, a Create row, and a key legend" />
</p>

## Set up the folder

By default Agent Console reads quick prompts from a folder named `Quick Prompts` in your vault. Change it under **Settings → Agent Console → Chat behavior → Quick prompts folder**.

The first time you create a quick prompt, Agent Console asks once where to keep them — pick any folder from the list (or accept the default) and it remembers your choice. If you've already chosen a folder in settings, it skips the question. This keeps the plugin from dropping a new folder into your vault without asking.

Make a note in that folder for each prompt:

````markdown
---
label: "🗓️ Debrief meeting"
---
Debrief this meeting — pull the AI summary, extract action items, and update the vault note.
````

- **Label** comes from the `label` field (emoji welcome). If there's no `label`, Agent Console falls back to `name`, then `title`, then the filename. (`description` is intentionally not used — it clashes with the common note-summary field.)
- **Prompt text** is everything below the frontmatter. If you add a `---` line, only the text **above** it is sent — everything from the `---` down is ignored, so you can keep help, notes, or draft variations in the note. New prompts are created with a `---` and a help block below it.

## Create a quick prompt

You don't have to hand-write a note — Agent Console can make one for you and open it so you just fill in the prompt.

- **Make one from scratch** — run **Quick prompts: New prompt** from the command palette. It creates a templated note (with the `open in new tab` and `always show` toggles ready to flip) and opens it. This works even when you have no prompts yet, so it's the way in on a fresh setup.
- **Create while you search** — type `!` at the start of a line. A **Create…** row always sits at the bottom of the list, so you can make a new prompt whether or not anything matched: with text typed it reads **Create quick prompt "your text"**; on a bare `!` it's **Create a quick prompt**. Your text can include spaces, so you can name it right there (e.g. `!Daily brief`). Pick it to make the prompt and open it.
- **Save what you've drafted** — typed a message you'll want again? Hit `!` and pick **Create quick prompt from this message**, or run the **Quick prompts: Save composer as a prompt** command. Either saves your message-box text as a new prompt and opens it; your draft stays in the box.

New prompts start quiet — they don't show as a chip until you turn on `always show` or add `show when` conditions, so making one never clutters your composer. If a prompt with the same name already exists, Agent Console adds a number instead of overwriting it.

## Fire a prompt

Two ways, depending on whether you can already see the prompt:

- **Chips above the composer** — click one to fire it (see [Contextual chips](#contextual-chips) below).
- **Type `!` at the start of a line in the message box** — a search opens right where you're typing, the same place `@` mentions a note and `/` runs a command. Keep typing to filter, then press **Enter** to fire. (It only triggers at the start of a line, so an everyday `!` in your prose won't open it.) No need to leave the composer, so it's the fastest way to run any prompt.

You can also run **Quick prompts: Search** from the command palette (`Cmd/Ctrl + P`) — or bind it to a hotkey under **Settings → Hotkeys** — to drop a `!` into the composer and open the search hands-free.

Firing sends the prompt right away in the current chat, carrying the active note and any selection as context. Modifier keys change where it goes and whether it sends, mirroring how links open in a browser:

On Windows and Linux, use **Ctrl** / **Alt** / **Shift** wherever these show ⌘ / ⌥ / ⇧ — Agent Console shows the keys for your system automatically.
- **⌘ (Cmd) + Enter** → send in a **new tab**, in the background. Add **⇧ (Shift)** — ⌘⇧Enter — to switch to the new tab as it opens.
- **⌥ (Alt) + Enter** → drop the text into the composer to edit first, instead of sending.

The same keys work when you click a chip (below). The `!` search shows this legend right in the dropdown, so you don't have to remember it.

## Use your selection

Reference the text you have highlighted with the `{{selection}}` placeholder:

````markdown
---
label: "Summarize selection"
---
Summarize the following concisely:

{{selection}}
````

When you fire this with text selected in a note, the selection is filled in and sent. If nothing is selected, the prompt drops into the composer instead of sending — so you never fire a half-formed prompt by accident.

Two more placeholders point at where the note came from:

- `{{url}}` — the active note's `source-url` property (handy for clipped articles).
- `{{title}}` — the active note's title.

Both are left empty when the note doesn't have them. When a prompt is opened [from a link](#fire-a-prompt-from-a-link), they come from the link instead.

Note links in the filled-in text, such as `[[Project Plan]]` in your selection, attach those notes to the chat just like links you type, up to the context strip's 8 notes. See [Note Mentions](/usage/mentions).

## Open in a new tab

Some prompts kick off a whole new conversation — "debrief this meeting", "get the latest on this project". Check **`open in new tab`** in the note's properties and firing the prompt opens a fresh chat tab and sends it there, leaving your current conversation untouched:

````markdown
---
label: "🗓️ Debrief meeting"
open in new tab: true
---
Debrief this meeting — pull the AI summary, extract action items, and update the vault note.
````

- `open in new tab` is a checkbox property — toggle it in the note's Properties view, no typing.
- Firing it always opens a new tab on your default agent (or the prompt's [`agent`](#choose-the-agent-and-mode)) and sends there — even if your current tab is mid-reply or has a message queued. A new-tab chip stays active while current-tab chips are locked.
- A plain click **switches to** the new tab; hold **⌘ (Cmd)** to open it in the **background** (you stay put) — Agent Console shows a brief "Started … in a new tab" note so you know it's running.
- Hold **⌥ (Alt)** to open the new tab and drop the text into its composer for editing instead of sending.
- A `{{selection}}` prompt with nothing selected opens the new tab and seeds its composer (with a heads-up) rather than sending half-formed.

## Choose the agent and mode

**Agent** is the program you chat with, such as Claude Code or Kiro CLI. **Mode** is a setting that agent offers for each chat – the same list as the [mode dropdown](./mode-selection.md). For Kiro CLI, modes are your Kiro agents, built-in and custom. For Claude Code, they're permission modes.

Add `agent`, `mode`, or both to a prompt so it always runs the right way:

````markdown
---
label: "📐 Spec this"
agent: Kiro CLI
mode: Spec
---
Write a spec for the feature described in this note.
````

**One rule decides where it lands:** if the prompt needs a different agent or mode than the chat you're in, it opens a new tab set up that way. Otherwise it fires in the current chat, as usual.

- **Your current chat never changes under you.** A prompt never switches the agent or mode of a chat you're working in.
- **The mode is set before anything is sent.** The new tab starts in the prompt's mode, so the first reply comes from the right one. If the agent fails to start and you try again, the retry still uses the prompt's mode. If you switch the tab to another agent before it connects, the prompt goes back to the message box unsent right away, with a notice, and the new agent starts in its own mode.
- **Your defaults stay yours.** A prompt's mode applies to that one tab. New chats still open in the mode you last picked yourself.
- **Use the names you see.** Both properties accept the name shown in Agent Console (`Claude Code`, `Plan Mode`) or the id from settings and the agent. Capitalization doesn't matter.
- **Nothing is sent by mistake.** If no agent matches, or the agent doesn't offer the mode, you get a notice and nothing is sent. If a new tab's agent turns out not to offer the mode, the prompt waits in that tab's composer, unsent.
- The usual keys still apply: **⌘** opens the new tab in the background, **⌥** drops the prompt into its composer instead of sending.

## Fire a prompt from a link

Start a prompt from anywhere – an email, a doc, a bookmark – with an `obsidian://agent-console` link. Clicking it opens Agent Console, opens a new tab, and puts the prompt in the message box ready for you to read and send.

```
obsidian://agent-console?vault=My%20Vault&prompt=debrief-meeting
```

The quickest way to get a prompt's link is to right-click its chip and pick **Copy link**.

| Part | Needed | What it does |
|---|---|---|
| `vault` | no | Which vault to open (Obsidian handles this part). If that vault isn't open, Obsidian opens it and the prompt opens once Agent Console has read your quick prompts. Send one link at a time to a vault that isn't open: Obsidian keeps only the last link that arrives while the vault is loading. |
| `prompt` | yes | The prompt's id: its filename in lowercase, with dashes for spaces |
| `selection` | no | Text to fill `{{selection}}` with, instead of what's selected in a note |
| `url` | no | Fills `{{url}}` |
| `title` | no | Fills `{{title}}` |
| `agent` | no | The agent to use, by name or id. Takes the place of the prompt's own `agent` |
| `mode` | no | The mode to use, by name or id. Takes the place of the prompt's own `mode` |
| `crc` | no | A check value for `selection`: its CRC-32 in UTF-8, as eight hex digits. If the text arrives cut short or changed, the link opens nothing |

**A link can't make the agent do anything by itself.** Any web page or email can hold a link like this, and your agent can use tools, so links are kept on a short leash:

- **It always opens a new tab.** A link never touches the chat you were typing in.
- **It waits for you.** The prompt lands in the message box, and you press **Enter** to send. A link's own text always arrives quoted as External text, under a prompt that's already in your vault.
- **Outside text is marked.** Text from `selection` is quoted under a line that shows how long it is and where the link *claims* it came from (for example "External text · 48,212 chars · claimed source: example.com"). It says *claims* because whoever wrote the link picks the `url` and `title`, so both are kept on one line, even when the link puts a line break in them. If the prompt has no `{{selection}}`, the quoted text is added at the end.
- **Hidden characters are removed.** Characters that don't show on screen but that an agent still reads, such as zero-width and direction marks, invisible tag characters and stray control characters, are stripped out, and a notice tells you how many. Emoji keep their shape, including combined ones like 👨‍👩‍👧 and 1️⃣. The zero-width non-joiner that Persian and some Indic scripts use is removed too, so a word that used it may show its letters joined.
- **You see who you're talking to.** When a link picks the agent or mode, the new tab shows "Opened by link · Agent: … · Mode: …" until you send or close the banner.
- **Your open note stays out of it.** A link-opened tab doesn't offer the note you happen to have open as context, or attach the lines you had selected in it – they have nothing to do with the email you clicked from. Select different lines after the tab opens and they're attached as usual.
- **Links can't flood you.** Only one link opens every 2 seconds, and the same link clicked again within 10 seconds is ignored.
- **Most mistakes open nothing.** An unknown prompt id, an unknown agent, or an empty value shows a notice and opens nothing. So does a damaged link: one whose `crc` doesn't match its text, or, on macOS, one whose text was cut short by an `&` or `#` that wasn't encoded. Without a `crc`, an unencoded `&` that happens to form a known part, such as `&mode=`, still gets through, so add a `crc` to links that carry long text. If Agent Console hasn't finished reading your quick prompts, the notice says it wasn't ready, and the same link works again a couple of seconds later.

::: tip Links you built by hand
A link that carries `selection`, `url` or `title` and also a part Agent Console doesn't know now opens nothing, because an extra part is what an unencoded `&` leaves behind. If you built a Shortcuts or Alfred link with extra parts, remove them. `x-success`, `x-error`, `x-cancel` and `x-source` are still allowed. For now this check runs on macOS only.
:::

<p align="center">
  <img src="/images/quick-prompt-uri-banner.webp" alt="Agent Console tab opened by a link, with the Opened by link banner naming the agent and mode, and the prompt staged" />
</p>

Two properties on the prompt note control how links can use it:

- **`uri send`** (checkbox) — lets a link send the prompt straight away, but only when the link names the prompt and nothing else. Add any `selection`, `url`, `title`, `agent` or `mode` and it waits for you again. Use it for fixed kickoffs like "start my daily review".
- **`uri override`** (checkbox) — uncheck it (`uri override: false`) to ignore any `agent` or `mode` a link asks for. The prompt then always uses its own.

::: warning Prompts that fetch the link
A prompt that tells the agent to open `{{url}}` hands the agent whatever is on that page, with its tools available. Only write prompts like that for links you trust. Quoting outside text helps you review it, but it doesn't stop an agent from following instructions hidden in it – reading before you press Enter does.
:::

### Send what you're reading from your browser

A bookmarklet turns any web page into a one-click hand-off. Select the part you care about, click the bookmark, and a new chat opens with your prompt, the selected text, and the page's address and title.

1. Right-click the prompt's chip and pick **Copy link**.
2. Make a new bookmark in your browser and paste this as its address (URL):

   ```
   javascript:(()=>{const e=encodeURIComponent,s=String(getSelection()).trim(),t=document.title.trim();const u='LINK'+(s?'&selection='+e(s):'')+'&url='+e(location.href)+(t?'&title='+e(t):'');location.href=u})()
   ```

3. Replace `LINK` with the link you copied, keeping the quotes around it. If your vault's name has an apostrophe, change it to `%27` in the link.
4. On any page, select some text and click the bookmark. Your browser may ask whether to open Obsidian.

- **Nothing selected?** The link carries just the page's address and title. A prompt that uses `{{selection}}` then lands in the message box with a notice asking for a selection.
- **Where the address goes.** Put `{{url}}` and `{{title}}` in the prompt where you want the page's address and title. Without them, only the heading above the selected text names the site.
- **It still waits for you.** The selected text arrives quoted, like any outside text, and the chat waits for you to press **Enter**. That holds even for a prompt set to send on its own, because the link carries the page's address.

Make one bookmark per prompt you use this way – for example "Draft a reply" for email threads and "Summarize this" for articles.

## Hand off to a fresh chat

Long chats get slow and lose focus. A handoff moves your work into a new chat with one request. The agent writes up where things stand, and a new tab opens with that write-up ready to send. You read it, switch the agent if you like, and press **Enter**.

It's built from two quick prompts you keep in your folder. Nothing is saved as a note, so there's nothing to clean up.

### Set it up

First, make a prompt note named **Continue handoff**. Its id must be `continue-handoff`, because the other prompt links to it. `uri override: false` stops a link from choosing the agent or mode for it.

```text
---
label: Continue handoff
uri override: false
---
Continue the work in the handoff below, written at the end of an earlier chat. Start by reading the notes and files it points to.

{{selection}}
```

Then make a second prompt note, for example **Resume prompt**, with the text below. Replace `<vault>` with your vault's name, once, when you set it up. In the name, write each `'` as `\x27`, each `"` as `\x22` and each `\` as `\\`. A plain `'` breaks the command's quoting, and lines of a handoff could then run as commands.

```text
Write a self-contained prompt to resume this work in a fresh session: the goal, what's done, where the notes and files are, the next steps and when it's done.

Then send it to a new chat tab by running the command below once. Put the prompt where <the prompt> is. Replace both <8 random letters and digits> placeholders with the same new random suffix: a different one every time you run it, and not one that appears anywhere in the prompt. Keep every other line exactly as written: the Python lines, the HANDOFF-COMPLETE line and the closing HANDOFF_ line at the left edge, and on the first line the quotes around 'HANDOFF_…' and the ; exit after it. Without those quotes, the shell runs anything in the prompt that looks like a command.

python3 -c '
import sys, zlib, subprocess, urllib.parse as u
END = "HANDOFF-COMPLETE"
s = sys.stdin.buffer.read().decode("utf-8").rstrip("\n")
if not s.endswith("\n" + END):
    sys.exit("The handoff did not end with HANDOFF-COMPLETE, so nothing was opened. Check the end lines and run the command again.")
s = s[: -len(END)].rstrip("\n")
link = "obsidian://agent-console?vault=%s&prompt=continue-handoff&crc=%08x&selection=%s" % (u.quote("<vault>", safe=""), zlib.crc32(s.encode("utf-8")), u.quote(s, safe=""))
if "--link" in sys.argv:
    print(link)
    sys.exit()
try:
    ok = subprocess.run(["open", link]).returncode == 0
except OSError:
    ok = False
print("sent" if ok else link)
' <<'HANDOFF_<8 random letters and digits>' ; exit
<the prompt>
HANDOFF-COMPLETE
HANDOFF_<8 random letters and digits>

Don't encode or retype the prompt yourself.
- If the command prints "sent", tell me: "I passed the handoff to Agent Console for a new tab, ready for you to send. If no tab opened, ask me for the link."
- If it prints a link, give it to me as a markdown link labeled "Continue in a new chat", copied exactly.
- If I ask for the link, run the same command again with --link added right after the closing quote of the Python code, and give me what it prints as that markdown link.
- If you can't run the command (no shell, plan or read-only mode, I declined it, or python3 is missing or asks to install developer tools), or it still fails after one retry with a new suffix, don't rewrite it, change the prompt's text, or build a link yourself. Give me the prompt in a fenced block with four backticks, so I can copy it.
```

The command needs Python 3. On a Mac, it comes with the Command Line Tools (`xcode-select --install`) or any other Python 3 install. If you have neither, macOS offers to install the tools when the agent runs the command. You can cancel it, and the agent gives you the handoff to copy instead.

### Use it

Type `!` in the composer and pick your Resume prompt. The agent writes the handoff and runs one command. A new tab opens with the handoff quoted under the Continue handoff text. Nothing is sent until you press **Enter**.

- **Approve it once, each time.** Most agents ask before they run a command, and this one is new on every run. Pick the plain approve option, not an "always" one. An always rule for this exact command never matches the next handoff, and a rule that allows any `python3` command, even in one vault, lets the agent run any Python without asking. The approval is also your chance to read the handoff before it opens. See [Permission controls](./editing.md#permission-controls).
- **"Sent" doesn't prove a tab opened.** It only means your computer accepted the link. An agent that runs commands in a sandbox may not be able to open links at all. If no tab opened, ask the agent for the link. It runs the same command with `--link` and gives you a **Continue in a new chat** link to click.
- **When the agent can't run commands**, for example in plan or read-only mode, without `python3`, or when you decline the command, it gives you the handoff in a block to copy instead.
- **Only trust a handoff you asked for.** Any web page or email can hold a link to Continue handoff, and the tab it opens looks the same as a real one. If a Continue handoff tab opens when you didn't ask an agent for a handoff, close it without sending.
- **Check a link before you click it.** A real handoff link in a reply starts with `obsidian://agent-console?` (hover to see it). A link that starts any other way may belong to another plugin that acts without waiting for you.
- **The handoff checks itself.** The link carries a `crc` check value, so a handoff that arrives cut short or changed opens nothing and shows a notice.

### Good to know

- **Another vault needs its own copy.** A copy of these prompts in another vault needs that vault's name in the command, or the tab opens in the wrong vault. If you sync these prompts, check the vault name in the Resume prompt on each device. A vault's name is its folder name, which can differ between devices.
- **Prompt ids come from filenames.** The id is the filename in lowercase, with every run of other characters turned into one hyphen, and hyphens trimmed from the ends. "Résumé prompt" becomes `r-sum-prompt`.
- **Tab titles.** With **Session title** set to **Generated from your first message**, every handoff tab gets the same label, because each starts with the Continue handoff sentence.
- **Other systems.** The recipe is tested on macOS. On Linux, change `"open"` to `"xdg-open"`. Windows isn't tested yet: there the agent's shell must be bash, and the link would open with `os.startfile`.
- **Long handoffs are fine.** On macOS, a 600,000-character handoff arrived intact, and a 1,000-word handoff is about 10 kB as a link. Not yet tested: on Windows, a link from outside Obsidian is likely capped at 32,767 characters (about 20 kB of prose), and Linux allows 128 kB.
- **Building your own links.** For a link that will be pasted into markdown or a chat reply, encode every character of a value except `A–Z a–z 0–9 - . _ ~`, as Python's `urllib.parse.quote(s, safe="")` does, so the link has no `(` or `)` to end a markdown link early. The bookmarklet above opens its link directly, so `encodeURIComponent` is fine there.

## Contextual chips

Prompts can show up as **chips right above the composer**. There are two ways to make a prompt appear as a chip — otherwise it stays search-only (you'll still find it by typing `!` in the composer, it just doesn't take up space in the row).

<p align="center">
  <img src="/images/editor-quickprompts.webp" alt="Agent Console beside a note: tabbed sessions, a meeting-prep chat, and the quick-prompt menu open with one-tap prompts" />
</p>

**Show a chip only on relevant notes** — add a `show when` field to scope a prompt to notes whose properties match. Each item is a `property=value` condition:

````markdown
---
label: "🗓️ Daily brief"
show when:
  - type=daily
---
Give me the daily brief for this note.
````

**Match any note that has a property** — write just the property name, with no `=`. Handy when the value is different on every note, like an id or a link:

````markdown
---
label: "🔗 Summarize the source"
show when:
  - source-url
---
Summarize the article this note was clipped from.
````

That chip shows on every note carrying a `source-url` property, whatever its value.

**Match any condition instead of all of them** — by default a prompt with several conditions is a chip only where *every* one matches. Check **`show when any`** and one match is enough:

````markdown
---
label: "🗓️ Meeting or daily"
show when:
  - type=meeting
  - type=daily
show when any: true
---
Give me the brief for this note.
````

`show when any` sits directly beneath `show when` in the note's Properties, and it's a checkbox — no typing. It never changes a prompt with no conditions: that stays search-only either way.

**Show a chip everywhere** — check the **`always show`** checkbox for prompts you reach for on any note ("new chat", "debrief"):

````markdown
---
label: "🚀 Start a debrief"
always show: true
---
Debrief the meeting I just had.
````

- A prompt with **`always show`** is a chip on every note.
- A prompt with **`show when`** is a chip only on notes whose properties match **every** listed condition — unless you check **`show when any`**, which makes one match enough. Use any frontmatter property — `type=meeting`, `status=open`, `initiatives=[[Project]]`. A bare property name with no `=` — `source-url` — matches any note that *has* that property (an empty value doesn't count; `false` and `0` do). The special **`tags=`** key matches the note's tags instead, with nested matching (`tags=NoteType` matches a note tagged `NoteType/DailyNote`), and a bare `tags` matches any note that has at least one tag.
- A prompt with **neither** is **search-only** — never in the chip row, always one keystroke away by typing `!`. This is the default, so new prompts don't clutter the row until you opt them in.
- `always show` is a checkbox property, `show when` is a list property, and `show when any` is a checkbox — all three edit in the note's Properties view.
- When no prompts apply to the note you're in, there's **no chip row at all** — the space is reclaimed.

Click a chip to fire it in the current chat. Hold **⌘** to send it in a new tab (⌘⇧ to switch there), or **⌥** to drop it into the composer to edit first — the same keys as the `!` search. When the row runs out of space, a **+N** at the end folds the rest into the `!` search.

## Order the chips

By default, chips and the `!` list are ordered alphabetically by label — so adding or renaming a prompt can shuffle the row. To pin the ones you reach for most, add an **`order`** number to their notes. Lower numbers come first, so `order: 0` puts a prompt at the very left and keeps it there:

````markdown
---
label: "🚀 go"
always show: true
order: 0
---
Go.
````

- `order` is a number — lower sorts first (`order: 0` is leftmost, `order: 1` next, and so on).
- Prompts without an `order` sort **after** every ordered prompt, alphabetically by label — so you only number the few you want pinned.
- The same order applies to the `!` search list, so a prompt sits in the same place wherever you reach for it.

## Manage a prompt (right-click a chip)

Right-click a chip — or focus it and press the context-menu key — to open a small menu for the prompt behind it:

- **Edit prompt** — opens the prompt's note in a new tab, so you can change its text without losing your place in the chat.
- **Copy prompt** — copies the prompt's text to the clipboard.
- **Copy link** — copies an `obsidian://agent-console` link that opens this prompt from anywhere (see [Fire a prompt from a link](#fire-a-prompt-from-a-link)).
- **Rename** — changes the chip's label. This renames what you see on the chip; the note's filename stays the same.

## How it works with a busy agent

Quick prompts behave exactly like typing a message and pressing Enter, so they follow the same rules as the [queue-next-message](/usage/tabbed-sessions) behavior:

- **Agent idle** → the prompt sends and starts a turn.
- **Agent streaming a reply** → the prompt queues and sends the moment the current reply finishes.
- **A message already queued** → current-tab chips disable in place (a small lock marks them) until you send or edit the queued message. The `!` search stays reachable the whole time.
- **You have unsent text in the composer** → firing drops the prompt into your draft at the cursor instead of sending, so your half-typed message is never overwritten.

## Tips

- Keep prompt notes short and action-oriented — they're kickoffs, not essays.
- Use emoji in the `label` to make chips and the `!` search easy to scan.
- Prompts are plain notes, so you can version them, grep them, and share them like any other note.
