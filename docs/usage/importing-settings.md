# Importing settings from another plugin

Already set up another agent plugin? You don't have to start over. Agent Console can bring your setup across in one step – your agent definitions, your default agent, your preferences, and your API keys.

The first source it supports is **Agent Client** (the plugin Agent Console is based on), so switching over keeps everything you already configured. Both older Agent Client versions and current ones (0.12 and later, which save agents differently) are supported.

## What gets imported

- **Agent definitions** – the command, arguments, and environment for Claude Code, Codex, Gemini CLI, OpenCode (from Agent Client 0.12 and later), and any custom agents you added.
- **Your default agent**, when it's one Agent Console has, and general preferences (permissions, notifications, export, and display settings). Preferences you changed in the other plugin come across. One the other plugin doesn't have, or has a value Agent Console can't use, keeps your Agent Console value. One the other plugin left at its default comes across only before you start using Agent Console (your first chat or your first import), and only if you haven't changed it in Agent Console. Your default agent follows the same rule. The agent Agent Console picks on first run from the agents it finds installed counts as a change you made.
- **API keys** – in most cases these come across without you re-entering anything. See "About your API keys" below.

For agents, only what you actually set up in the other plugin is brought across:

- An agent the other plugin left at its defaults is skipped, so importing never resets an agent you set up in Agent Console.
- For an agent you did change there, only the fields you changed are copied. Your API key link, environment variables and working directory in Agent Console stay unless the other plugin set them.
- Your own custom agents stay. Custom agents from the other plugin are added, or updated when one has the same id.

Some things never come across:

- **Kiro CLI.** Set it up in Agent Console. This includes a custom agent named `kiro-cli`, or any custom agent whose id matches one of Agent Console's built-in agents.
- **Agent Client's other built-in agents** – Antigravity CLI, Mistral Vibe, Hermes Agent, Pi, Grok Build and IBM Bob. Set up Antigravity CLI in Agent Console, and add the others as custom agents.
- **The chat panel's location.** The two plugins offer different options.
- **Anything specific to Agent Console** – your Kiro CLI setup, open tabs, and saved sessions – is never overwritten by an import.

## Three ways to import

- **On first run.** When you install Agent Console in a vault that already has another agent plugin's settings, it shows a notice the first time it starts. Click it to open the import preview. You'll only see this once, and only on a brand-new install. Updating Agent Console never shows it.
- **From the command palette.** Run **Import settings from another agent plugin** any time.
- **From settings.** Open **Settings → Agent Console** and use **Import settings from another plugin → Import…**. On a brand-new setup this sits right at the top, where you'd look first. Once you've started using Agent Console it moves into the **Advanced** section near the bottom, keeping the top of the pane focused on everyday settings.

All three open the same preview, so you always see what will change before anything is applied.

## The preview

The preview lists the agents that will be imported, the default agent you'll have afterwards, how many custom agents will come across, and the status of each API key. Nothing changes until you click **Import**.

<p align="center">
  <img src="/images/settings-import.webp" alt="Agent Console settings-import preview modal listing the agents and keys that would be imported" />
</p>

## About your API keys

Obsidian keeps secrets in a shared keychain, so in most cases your keys port across **by reference** – Agent Console points at the same stored key and you never re-enter it. The key's value is never shown or copied.

Two cases need a moment of attention:

- **Older plugin versions** stored the key as plain text. Agent Console moves it into Obsidian's keychain for you during the import.
- **Re-link needed.** If a key isn't found in this vault's keychain, the preview flags it as "needs re-link" – just re-enter that one key in settings after importing. If Agent Console already has a key for that agent in this vault's keychain, the import keeps it instead. When that agent is listed in the preview, it says "keeps your key".

## If nothing is found

If Agent Console doesn't find a supported plugin's settings, the import dialog simply says so. There's nothing to do – set up your agents normally.
