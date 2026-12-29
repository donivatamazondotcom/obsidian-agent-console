/**
 * Canonical English string catalog — the i18n contract.
 *
 * Keys are dot-paths grouped by surface (settings.* for the settings
 * tab). Other locales are Partial against these keys and fall back to
 * English per key. Keep strings at Flesch-Kincaid grade 8-10 plain
 * language per the user-facing-copy rule.
 */
export const en = {
	"settings.heading.agents": "Agents",
	"settings.defaultWorkingDirectory.name": "Default working directory",
	"settings.defaultWorkingDirectory.placeholder":
		"Leave blank for vault root",
	"settings.defaultWorkingDirectory.button": "Browse…",
	"settings.defaultWorkingDirectory.tooltip": "Choose a folder",
	"settings.heading.builtInAgents": "Built-in agents",
	"settings.heading.customAgents": "Custom agents",
	"settings.heading.chatBehavior": "Chat behavior",
	"settings.activeNoteAsDefault.name": "Active note as default context",
	"settings.sessionTitle.name": "Session title",
	"settings.quickPromptsFolder.name": "Quick prompts folder",
	"settings.quickPromptsFolder.placeholder": "Quick Prompts",
	"settings.sendMessageShortcut.name": "Send message shortcut",
	"settings.yourVaultContext.name": "Your vault context",
	"settings.editTheFullPrompt.name": "Edit the full prompt",
	"settings.editTheFullPrompt.button": "Edit full prompt…",
	"settings.fullPrompt.name": "Full prompt",
	"settings.backToOptions.name": "Back to options",
	"settings.backToOptions.button": "Back to options",
	"settings.whatGetsSent.name": "What gets sent",
	"settings.resetToDefaults.name": "Reset to defaults",
	"settings.resetToDefaults.button": "Reset to defaults",
	"settings.heading.appearanceNotifications": "Appearance & notifications",
	"settings.sidebarSide.name": "Sidebar side",
	"settings.sidebarSide.desc": "Which sidebar new chat views open in",
	"settings.chatFontSize.name": "Chat font size",
	"settings.showEmojis.name": "Show emojis",
	"settings.systemNotifications.name": "System notifications",
	"settings.heading.tabs": "Tabs",
	"settings.heading.sessions": "Sessions",
	"settings.maxSavedSessions.name": "Max saved chats",
	"settings.maxSavedSessions.desc":
		"How many chats to keep in your history. When you go over, the oldest chats move to your trash, so you can still get them back. Chats open in a tab are always kept.",
	"settings.maxSavedSessions.unlimited": "Unlimited",
	"settings.restoreTabsOnStartup.name": "Restore tabs on startup",
	"settings.tabDisplay.name": "Tab display",
	"settings.tabDisplay.optionHorizontal": "Horizontal",
	"settings.tabDisplay.optionVertical": "Vertical",
	"settings.confirmBeforeClosingMultiple.name":
		"Confirm before closing multiple chats",
	"settings.heading.permissions": "Permissions",
	"settings.exportFolder.name": "Export folder",
	"settings.exportFolder.desc": "Folder where chat exports will be saved",
	"settings.exportFolder.placeholder": "Agent Console",
	"settings.filename.name": "Filename",
	"settings.filename.placeholder": "agent_console_{date}_{time}",
	"settings.frontmatterTag.name": "Frontmatter tag",
	"settings.frontmatterTag.placeholder": "agent-console",
	"settings.includeImages.name": "Include images",
	"settings.includeImages.desc": "Include images in exported markdown files",
	"settings.imageLocation.name": "Image location",
	"settings.imageLocation.desc": "Where to save exported images",
	"settings.customImageFolder.name": "Custom image folder",
	"settings.customImageFolder.placeholder": "Agent Console",
	"settings.autoExportOnNew.name": "Auto-export on new chat",
	"settings.autoExportOnClose.name": "Auto-export on close chat",
	"settings.openNoteAfterExport.name": "Open note after export",
	"settings.openNoteAfterExport.desc":
		"Automatically open the exported note after exporting",
	"settings.nodeJsPath.name": "Node.js path",
	"settings.heading.windowsSubsystemForLinux": "Windows Subsystem for Linux",
	"settings.enableWslMode.name": "Enable WSL mode",
	"settings.wslDistribution.name": "WSL distribution",
	"settings.wslDistribution.placeholder": "Leave empty for default",
	"settings.debugMode.name": "Debug mode",
	"settings.defaultAgent.name": "Default agent",
	"settings.defaultAgent.desc":
		"Choose which agent is used when opening a new chat view.",
	"settings.apiKey.name": "API key",
	"settings.path.name": "Path",
	"settings.path.placeholder": "gemini",
	"settings.arguments.name": "Arguments",
	"settings.arguments.placeholder": "",
	"settings.environmentVariables.name": "Environment variables",
	"settings.environmentVariables.placeholder": "GOOGLE_CLOUD_PROJECT=...",
	"settings.authentication.name": "Authentication",
	"settings.path.name2": "Path",
	"settings.path.placeholder2": "kiro-cli",
	"settings.arguments.name2": "Arguments",
	"settings.arguments.placeholder2": "acp",
	"settings.environmentVariables.name2": "Environment variables",
	"settings.environmentVariables.placeholder2": "",
	"settings.setup.name": "Setup",
	"settings.path.name3": "Path",
	"settings.path.placeholder3": "opencode",
	"settings.arguments.name3": "Arguments",
	"settings.arguments.placeholder3": "acp",
	"settings.environmentVariables.name3": "Environment variables",
	"settings.environmentVariables.placeholder3": "",
	"settings.apiKey.name2": "API key",
	"settings.path.name4": "Path",
	"settings.path.placeholder4": "claude-agent-acp",
	"settings.arguments.name4": "Arguments",
	"settings.arguments.placeholder4": "",
	"settings.environmentVariables.name4": "Environment variables",
	"settings.environmentVariables.placeholder4": "",
	"settings.apiKey.name3": "API key",
	"settings.path.name5": "Path",
	"settings.path.placeholder5": "codex-acp",
	"settings.arguments.name5": "Arguments",
	"settings.arguments.placeholder5": "",
	"settings.environmentVariables.name5": "Environment variables",
	"settings.environmentVariables.placeholder5": "",
	"settings.environmentVariables.button": "Add custom agent",
	"settings.agentId.name": "Agent ID",
	"settings.agentId.desc": "Unique identifier used to reference this agent.",
	"settings.agentId.placeholder": "custom-agent",
	"settings.agentId.tooltip": "Delete this agent",
	"settings.displayName.name": "Display name",
	"settings.displayName.desc": "Shown in menus and headers.",
	"settings.displayName.placeholder": "Custom agent",
	"settings.path.name6": "Path",
	"settings.path.placeholder6": "Command name or path",
	"settings.arguments.name6": "Arguments",
	"settings.arguments.placeholder6": "--flag\n--another=value",
	"settings.environmentVariables.name6": "Environment variables",
	"settings.environmentVariables.placeholder6": "TOKEN=...",
	"settings.environmentVariables.button2": "Copy",
	"settings.environmentVariables.button3": "Copied!",
	"settings.environmentVariables.button4": "Copy",
	"settings.environmentVariables.button5": "Auto-detect",
	"settings.environmentVariables.button6": "Detecting…",
	"settings.environmentVariables.button7": "Not found",
	"settings.environmentVariables.button8": "Auto-detect",
	"settings.environmentVariables.button9": "Error",
	"settings.environmentVariables.button10": "Auto-detect",
	"settings.importSettingsFromAnother.name":
		"Import settings from another plugin",
	"settings.importSettingsFromAnother.button": "Import…",
	"settings.workingDirectory.name": "Working directory",
	"settings.workingDirectory.placeholder":
		"Leave blank for the global default",
	"settings.workingDirectory.button": "Browse…",
	"settings.workingDirectory.tooltip": "Choose a folder",
	"settings.activeNoteAsDefault.desc":
		"Automatically add the active note to a new chat's context strip. You can always pin notes manually with the grab button.",
	"settings.sessionTitle.desc":
		"How a new chat's tab label is generated. Agent-suggested asks the agent for a short title on its first reply and falls back to your first message while it arrives. You can always rename a tab manually.",
	"settings.quickPromptsFolder.desc":
		"Vault folder scanned for quick prompts — one markdown note per prompt. The note's description (or name/title/filename) is the label; the body is the prompt text. Changes are picked up live.",
	"settings.sendMessageShortcut.desc":
		"Choose the keyboard shortcut to send messages. Note: If using Cmd/Ctrl+Enter, you may need to remove any hotkeys assigned to Cmd/Ctrl+Enter (Settings → Hotkeys).",
	"settings.sendMessageShortcut.desc2":
		"Sent to the agent on the first message of each chat so it works naturally in Obsidian. Most people can leave this alone.",
	"settings.yourVaultContext.desc":
		"Your own notes for the agent — where things live, naming and linking conventions, the tone you prefer. Added to the end of the prompt, and the same for every chat in this vault.",
	"settings.editTheFullPrompt.desc":
		"Advanced: take over the whole prompt by hand. Opens pre-filled with the text shown below. The helper sessions guidance isn't included; a full prompt can't tell which chats have helpers.",
	"settings.fullPrompt.desc":
		"You're editing the entire prompt by hand. Your switches are baked into this text and no longer apply; the preview below shows exactly what gets sent.",
	"settings.backToOptions.desc":
		"Return to the switches. Your hand-edited text is kept in case you come back.",
	"settings.whatGetsSent.desc":
		"Read-only preview of the exact text the agent receives on the first message.",
	"settings.whatGetsSent.desc2":
		"The notes line is only sent when a chat's folder is inside your vault.",
	"settings.resetToDefaults.desc":
		"Turn all switches on, clear your vault context and any full prompt, and return to the options view.",
	"settings.showEmojis.desc":
		"Display emoji icons in tool calls, thoughts, plans, and terminal blocks.",
	"settings.systemNotifications.desc":
		"Show a notification when the agent finishes a reply or asks for permission. Completion notifications name the tab and switch to it when clicked. Notifications stay quiet while Obsidian is focused.",
	"settings.restoreTabsOnStartup.desc":
		"Save open tabs when Obsidian quits and restore them on next launch. Each view restores its own tabs independently.",
	"settings.tabDisplay.desc":
		"Show tabs along the top, or as a narrow column of status icons on the right. Drag the column wider to see names.",
	"settings.confirmBeforeClosingMultiple.desc":
		"Ask before closing 2 or more chats at once – Cmd+W on the panel, Close others, or Close to the right.",
	"settings.filename.desc":
		"Template for exported filenames. Use {date} for date and {time} for time",
	"settings.frontmatterTag.desc":
		"Tag to add to exported notes. Supports nested tags (e.g., projects/agent-console). Leave empty to disable.",
	"settings.customImageFolder.desc":
		"Folder path for exported images (relative to vault root)",
	"settings.autoExportOnNew.desc":
		"Automatically export the current chat when starting a new chat",
	"settings.autoExportOnClose.desc":
		"Automatically export the current chat when closing the chat view",
	"settings.nodeJsPath.desc":
		"Path to Node.js. Usually leave blank. Only needed if node is in a non-standard location (enter absolute path, e.g. /usr/local/bin/node).",
	"settings.nodeJsPath.placeholder":
		"Leave blank (login shell auto-resolves)",
	"settings.enableWslMode.desc":
		"Run agents inside Windows Subsystem for Linux. Recommended for agents like Codex that don't work well in native Windows environments.",
	"settings.wslDistribution.desc":
		"Specify WSL distribution name (leave empty for default). Example: Ubuntu, Debian",
	"settings.debugMode.desc":
		"Enable debug logging to console. Useful for development and troubleshooting.",
	"settings.apiKey.desc":
		"Gemini API key. Required if not logging in with a Google account. Select from Obsidian's Keychain or create a new secret.",
	"settings.environmentVariables.desc":
		"Enter KEY=VALUE pairs, one per line. Required to authenticate with Vertex AI. GEMINI_API_KEY is derived from the field above.",
	"settings.authentication.desc":
		"Enter KEY=VALUE pairs, one per line. Leave empty unless your setup requires it.",
	"settings.setup.desc":
		"Enter KEY=VALUE pairs, one per line. These apply to the OpenCode process only — not the model backend. For example, a local model's context length is set on the ollama server (OLLAMA_CONTEXT_LENGTH), not here. Leave empty unless your setup requires it.",
	"settings.setup.desc2":
		"Anthropic API key. Required if not logging in with an Anthropic account. Select from Obsidian's Keychain or create a new secret.",
	"settings.setup.desc3":
		"Enter arguments separated by spaces or new lines. Quote an argument that contains spaces. Leave empty to run without arguments.",
	"settings.setup.desc4":
		"Enter KEY=VALUE pairs, one per line. ANTHROPIC_API_KEY is derived from the field above.",
	"settings.setup.desc5":
		"OpenAI API key. Required if not logging in with an OpenAI account. Select from Obsidian's Keychain or create a new secret.",
	"settings.setup.desc6":
		"Enter arguments separated by spaces or new lines. Quote an argument that contains spaces. Leave empty to run without arguments.",
	"settings.setup.desc7":
		"Enter KEY=VALUE pairs, one per line. OPENAI_API_KEY is derived from the field above.",
	"settings.displayName.desc2":
		"Command name or path to the custom agent. Use just the command name to let the login shell resolve it, or enter an absolute path.",
	"settings.displayName.desc3":
		"Enter arguments separated by spaces or new lines. Quote an argument that contains spaces. Leave empty to run without arguments.",
	"settings.displayName.desc4":
		"Enter KEY=VALUE pairs, one per line. (Stored as plain text)",
	"settings.importSettingsFromAnother.desc":
		"Bring over agent definitions, defaults, and API keys from another agent plugin (e.g. Agent Client). Shows a preview before applying.",
	"settings.path.desc":
		'Command name or path to the Gemini CLI. Use just "gemini" to let the login shell resolve it, or enter an absolute path for a specific version.',
	"settings.arguments.desc":
		'Enter arguments separated by spaces or new lines. Quote an argument that contains spaces. Leave empty to run without arguments. (Currently, the Gemini CLI requires the "--experimental-acp" option.)',
	"settings.authentication.desc2":
		'Kiro CLI signs in with your Kiro account, so no API key is needed. Run "kiro-cli" once in a terminal to sign in, then select Kiro CLI here.',
	"settings.path.desc2":
		'Command name or path to kiro-cli. Use just "kiro-cli" to let the login shell resolve it, or enter an absolute path (commonly ~/.local/bin/kiro-cli).',
	"settings.kiroEngine.name": "Kiro CLI engine",
	"settings.kiroEngine.desc":
		"V3 is the default and newer engine. V2 (legacy) is the older engine: pick it if a chat won't start on V3. Your --agent, --model and --effort arguments work on both. On V3, Agent Console passes them to each chat. Applies to chats you start after changing this.",
	"settings.kiroEngine.default": "Default (V3)",
	"settings.kiroEngine.v2": "V2 (legacy)",
	"settings.kiroEngine.v3": "V3",
	"settings.helperTabLimit.name": "Most helpers working at once",
	"settings.helperTabLimit.desc":
		"How many helper sessions can be working or starting at once in one Kiro process. At the limit, Agent Console declines Kiro's request to start another and says so in the chat.",
	"settings.helperTabLimit.unlimited": "Unlimited",
	"settings.arguments.desc2":
		'Enter arguments separated by spaces or new lines. Quote an argument that contains spaces. Kiro CLI requires the "acp" subcommand.',
	"settings.setup.desc8":
		"OpenCode picks its own model and sign-in through its config, so no API key is needed here. Install it with the one-line installer from opencode.ai, then select OpenCode. To run local models offline, point OpenCode at ollama in its own config — see the OpenCode setup guide.",
	"settings.path.desc3":
		'Command name or path to opencode. Use just "opencode" to let the login shell resolve it, or enter an absolute path (commonly ~/.opencode/bin/opencode).',
	"settings.arguments.desc3":
		'Enter arguments separated by spaces or new lines. Quote an argument that contains spaces. OpenCode requires the "acp" subcommand.',
	"settings.setup.desc9": "Antigravity CLI signs in with your Google account. Run \"agy\" once in a terminal to sign in, then select Antigravity CLI. For apps like this one, Google recommends a Gemini API key; see the Antigravity CLI setup guide.",
	"settings.apiKey.name4": "API key",
	"settings.apiKey.desc4": "Optional Gemini API key, passed to Antigravity CLI as GEMINI_API_KEY. Leave empty to use your Antigravity sign-in. Select from Obsidian's Keychain or create a new secret.",
	"settings.path.name7": "Path",
	"settings.path.placeholder7": "agy",
	"settings.path.desc7": "Command name or path to agy. Use just \"agy\" or click Auto-detect. If agy isn't found, enter its full path: run \"which agy\" on macOS or Linux, or \"where.exe agy\" on Windows.",
	"settings.arguments.name7": "Arguments",
	"settings.arguments.placeholder7": "acp",
	"settings.arguments.desc7": "Enter arguments separated by spaces or new lines. Quote an argument that contains spaces. Antigravity CLI requires the \"acp\" subcommand.",
	"settings.environmentVariables.name7": "Environment variables",
	"settings.environmentVariables.placeholder7": "",
	"settings.environmentVariables.desc7": "Enter KEY=VALUE pairs, one per line. Leave empty unless your setup requires it. When an API key is chosen above, it replaces any GEMINI_API_KEY set here.",
	"settings.path.desc4":
		'Command name or path to claude-agent-acp. Use just "claude-agent-acp" to let the login shell resolve it, or enter an absolute path.',
	"settings.path.desc5":
		'Command name or path to codex-acp. Use just "codex-acp" to let the login shell resolve it, or enter an absolute path.',
	"settings.fontSize.desc":
		"Adjust the font size of the chat message area ({min}-{max}px).",
	"settings.autoDetect.tooltip":
		"Run `{lookupCmd} {commandName}` to find the path",
	"notices.agentIdInUse":
		'Agent ID "{desired}" is already in use — changed to "{unique}".',
	"settings.docLink.prefix": "Need help? Check out the ",
	"settings.docLink.linkText": "documentation",
	"settings.docLink.suffix": ".",
	"settings.customAgents.emptyState": "No custom agents configured yet.",
	"settings.language.name": "Language",
	"settings.language.desc":
		"Language for this plugin's buttons, menus, and messages. Auto follows Obsidian's language setting.",
	"settings.language.optionAuto": "Auto (match Obsidian)",
	"settings.language.reloadNotice":
		"Language will change after Obsidian reloads.",
	"settings.section.obsidianSystemPrompt": "Obsidian system prompt",
	"settings.section.export": "Export",
	"settings.section.advanced": "Advanced",
	"settings.sidebarSide.optionRight": "Right sidebar",
	"settings.sidebarSide.optionLeft": "Left sidebar",
	"settings.sendMessageShortcut.optionEnter":
		"Enter to send, Shift+Enter for newline",
	"settings.sendMessageShortcut.optionCmdEnter":
		"Cmd/Ctrl+Enter to send, Enter for newline",
	"settings.imageLocation.optionObsidian":
		"Use Obsidian's attachment setting",
	"settings.imageLocation.optionCustom": "Save to custom folder",
	"settings.imageLocation.optionBase64": "Embed as Base64 (not recommended)",
	"settings.sessionTitle.optionAgentSuggested":
		"Suggested by the agent in its first reply",
	"settings.sessionTitle.optionPromptDerived":
		"Generated from your first message",
	"settings.sessionTitle.optionAgentTimestamp": "Agent name and timestamp",
	"settings.obsidianPrompt.hostIdentity.name": "Say it's running in Obsidian",
	"settings.obsidianPrompt.hostIdentity.desc":
		"Lets the agent know it's working inside your Obsidian app.",
	"settings.obsidianPrompt.rendering.name": "Explain how replies are shown",
	"settings.obsidianPrompt.rendering.desc":
		"Tells the agent how to format replies so links, math, and diagrams render correctly, and which Obsidian conventions to use when writing notes.",
	"settings.obsidianPrompt.workingDirectory.name": "Share the working folder",
	"settings.obsidianPrompt.workingDirectory.desc":
		"Tells the agent which folder this chat is working in.",
	"settings.obsidianPrompt.vaultCollaboration.name":
		"Let it work with your notes",
	"settings.obsidianPrompt.vaultCollaboration.desc":
		"Tells the agent it can read and edit your notes. Only sent when the chat runs inside your vault.",
	"settings.obsidianPrompt.interactiveButtons.name":
		"Offer clickable choices",
	"settings.obsidianPrompt.interactiveButtons.desc":
		"Steers the agent towards unambiguous clickable choices, but increases per-message token use by roughly 3-6%.",
	"settings.obsidianPrompt.helperSessions.name": "Guide helper sessions",
	"settings.obsidianPrompt.helperSessions.desc":
		"Tells the agent when helper sessions are worth starting and how to brief them. Sent with a Kiro chat's first message when Local sessions is on, unless the Conductor skill is offered. Not sent to helper tabs.",
	"settings.obsidianPrompt.respondInLanguage.name": "Reply in my language",
	"settings.obsidianPrompt.respondInLanguage.desc":
		"When Agent Console is not in English, ask the agent to reply — and name new tabs — in your language. It still follows along if you write in another language or ask it to switch.",
	"settings.obsidianPrompt.previewEmpty":
		"(No system prompt will be sent — the agent gets no Obsidian context.)",
	"settings.defaultWorkingDirectory.desc":
		"Directory new chats start in. Leave blank to use the vault root. Existing and restored chats keep their own directory.",
	"settings.defaultWorkingDirectory.statusVaultRoot":
		"Currently: vault root{root}.",
	"settings.defaultWorkingDirectory.statusInvalid":
		'⚠ "{value}" is not a valid absolute directory — new chats will use the vault root{root}.',
	"settings.defaultWorkingDirectory.statusResolved": "Resolved: {dir}.",
	"settings.chatFontSize.placeholderCurrent": "{px} (current)",
	"settings.installHint.prefix": "Not installed? Run in terminal: ",
	"settings.agentWorkingDirectory.desc":
		"Folder new chats with this agent start in. Leave blank to use the global default working directory, then the vault root.",
	"settings.agentWorkingDirectory.sourceGlobal": " (global default)",
	"settings.agentWorkingDirectory.sourceVaultRoot": " (vault root)",
	"settings.agentWorkingDirectory.statusCurrent": "Currently: {dir}{label}.",
	"settings.agentWorkingDirectory.statusInvalid":
		'⚠ "{value}" is not a valid absolute directory — falling back to {dir}.',
	"settings.agentWorkingDirectory.statusResolved": "Resolved: {dir}.",
	"settings.defaultWorkingDirectory.pickerTitle":
		"Select default working directory",
	"settings.workingDirectory.pickerTitle": "Select working directory",
	"settings.customAgents.defaultName": "Custom agent",
	// --- Phase 2: notices ---
	"notices.quickPromptCollided":
		'[Agent Console] A quick prompt with that name already existed — saved as "{basename}".',
	"notices.quickPromptCreated":
		'[Agent Console] Created quick prompt "{basename}".',
	"notices.quickPromptCreateFailed":
		"[Agent Console] Could not create the quick prompt — see the console.",
	"notices.quickPromptNoteNotFound":
		'[Agent Console] Could not open "{label}" — the note was not found.',
	"notices.promptTextCopied": "[Agent Console] Copied prompt text.",
	"notices.promptTextCopyFailed":
		"[Agent Console] Could not copy the prompt text — see the console.",
	"notices.quickPromptRenameFailed":
		"[Agent Console] Could not rename the quick prompt — see the console.",
	"notices.noQuickPromptsFound":
		'[Agent Console] No quick prompts found. Add markdown notes to your "{folder}" folder.',
	"notices.noChatTabsOpen": "[Agent Console] No chat tabs open",
	"notices.noPromptToBroadcast": "[Agent Console] No prompt to broadcast",
	"notices.noOtherTabsToBroadcast":
		"[Agent Console] No other chat tabs to broadcast to",
	"notices.broadcastSkipNote": " ({count} skipped — pending queued message)",
	"notices.promptBroadcast":
		"[Agent Console] Prompt broadcast to {count} tab(s){skipNote}",
	"notices.noTabsReadyToSend": "[Agent Console] No tabs ready to send",
	"notices.sentInTabs": "[Agent Console] Sent in {count} tab(s){skipNote}",
	"notices.olderChatsTrashed":
		"[Agent Console] Agent Console keeps up to {count} chats. Older ones go to your trash, so you can still get them back.",
	"notices.noUnusedChatFiles": "[Agent Console] No unused chat files found.",
	"notices.chatFilesCleanupFailed":
		"[Agent Console] Couldn't clean up chat files. Nothing was moved. Check the console for details.",
	"notices.capChangedRetry":
		"[Agent Console] More chats were saved while you were deciding. Pick the limit again to see the new count.",
	"notices.chatFilesTrashed":
		"[Agent Console] Moved {count} chat file(s) ({size}) to your trash.",
	"notices.cancelBroadcast":
		"[Agent Console] Cancel broadcast to {count} tab(s)",
	"settings.kiroArgNotice.modelV3":
		"--model {value}: Agent Console asks for {pick}, your last pick in the composer, when a chat starts. Kiro V3 doesn't get this flag while you have a pick.",
	"settings.kiroArgNotice.modelV2":
		"--model {value}: Agent Console asks for {pick}, your last pick in the composer, when a chat starts. This flag applies only if {pick} isn't available.",
	"settings.kiroArgNotice.agent":
		"--agent {value}: when a chat starts, Agent Console switches to {pick}, your last pick in the composer, unless a quick prompt or a reopened tab sets its own. This flag applies only if {pick} isn't available.",
	"settings.kiroArgNotice.effort":
		"--effort {value}: Agent Console asks for {pick}, your last pick in the composer, when a chat starts.",
	"settings.kiroArgNotice.trust":
		"{flag}: Kiro V3 ignores this flag. Use this agent's allowedTools, or choose Always allow on an approval where Kiro offers it.",
	"settings.geminiArgNotice.replaced":
		"{flag}: when a chat starts, Agent Console asks Gemini to switch to {pick}, your last Mode pick in the composer, unless a quick prompt or a reopened tab sets its own. Pick the mode in the composer instead.",
	"settings.geminiArgNotice.relaxesTools":
		"With that pick, new Gemini chats can run tools without asking.",
	"settings.geminiArgNotice.relaxesEdits":
		"With that pick, new Gemini chats can edit files without asking.",
	"settings.geminiArgNotice.pickYolo":
		"When a chat starts, Agent Console asks Gemini to switch to YOLO, your last Mode pick, unless a quick prompt or a reopened tab sets its own. New Gemini chats can then run tools without asking. Pick Default in the composer to be asked again.",
	"settings.geminiArgNotice.pickAutoEdit":
		"When a chat starts, Agent Console asks Gemini to switch to Auto Edit, your last Mode pick, unless a quick prompt or a reopened tab sets its own. New Gemini chats can then edit files without asking. Pick Default in the composer to be asked again.",
	"settings.permissionPrompts.name": "Permission prompts",
	"settings.permissionPrompts.desc":
		"Set in {agent}'s Mode menu in the composer.",
	"chat.composer.autoAllowLabel": "Auto-allow",
	"chat.composer.autoAllowHeading": "Auto-allow",
	"chat.composer.autoAllowAsk": "Show permission requests",
	"chat.composer.autoAllowSettings": "Auto-allow settings…",
	"notices.contextStripMigration":
		"Agent Console: the active note no longer follows the chat. Use the new context strip to pin notes into context.",
	"notices.importSettingsFound":
		"Agent Console: found {plugin} settings — click to import them.",
	"notices.apiKeyMigrated":
		'[Agent Console] Your {agent} API key has been migrated to Obsidian\'s Keychain as "{secretId}".',
	"notices.apiKeyMigratedFallback":
		'[Agent Console] "{defaultId}" was already in use. Your {agent} API key was migrated to "{fallbackId}". You can rename it in Obsidian\'s Keychain settings.',
	"notices.updateAvailable": "[Agent Console] Update available: v{version}",
	"notices.chatExported": "[Agent Console] Chat exported to {path}",
	"notices.chatExportFailed": "[Agent Console] Failed to export chat",
	"notices.alreadyNewSession": "[Agent Console] Already a new session",
	"notices.newSessionFailed": "[Agent Console] Failed to create new session",
	"notices.savedModelUnavailable":
		"[Agent Console] Your saved model ({model}) isn't available anymore, so this chat uses {fallback}.",
	"notices.noMessagesToExport": "[Agent Console] No messages to export",
	"notices.sessionRestartedFresh":
		"[Agent Console] Session restarted (fresh)",
	"notices.sessionReloading": "[Agent Console] Reloading session…",
	"notices.sessionReloaded": "[Agent Console] Session reloaded",
	"notices.sessionReloadedFresh":
		"[Agent Console] This agent can't resume — reloaded as a fresh session (history shown is local)",
	"notices.sessionReloadResumeFailed":
		"[Agent Console] Couldn't pick up the conversation, so the agent started fresh. Your messages are still here.",
	"notices.sessionReloadEngineChanged":
		"[Agent Console] Started a new session – this chat ran on Kiro V3, and the agent now uses V2. Your messages are still here.",
	"notices.sessionReloadEngineChangedOldCli": "[Agent Console] Started a new session – this chat ran on Kiro V3, and this Kiro CLI doesn't have V3. Your messages are still here.",
	"notices.sessionReloadFailed": "[Agent Console] Failed to reload session",
	"notices.invalidWorkingDirectory":
		"Agent Console: a configured working directory is not a valid absolute directory. New chat started in {dir}.",
	"notices.newChatStartedIn": "Agent Console: new chat started in {dir}",
	"notices.contextNoteDeleted":
		'[Agent Console] Context note "{name}" was deleted and removed from chat context.',
	// I546 D2: the approve/reject commands with several approvals waiting.
	"notices.approvalsWaitingChooseOne_one": "[Agent Console] 1 approval is waiting – choose one.",
	"notices.approvalsWaitingChooseOne_other": "[Agent Console] {count} approvals are waiting – choose one.",
	"notices.noActivePermissionRequest":
		"[Agent Console] No active permission request",
	"notices.noReplyToJumpTo": "[Agent Console] No reply to jump to yet",
	"notices.maxAttachments":
		"[Agent Console] Maximum {count} attachments allowed",
	"notices.imageTooLarge": "[Agent Console] Image too large (max {size}MB)",
	"notices.imageAttachFailed": "[Agent Console] Failed to attach image",
	"notices.filePathUndetermined":
		"[Agent Console] Could not determine file path",
	"notices.imagePasteConnecting":
		"[Agent Console] Still connecting to the agent – paste the image again in a moment.",
	"notices.imageAttachConnecting":
		"[Agent Console] Still connecting to the agent – attach the image again in a moment.",
	"notices.imageAttachAgentFailed":
		"[Agent Console] The agent didn't start, so the image wasn't attached. Reload the chat, then try again.",
	"notices.attachWhileQueued":
		"[Agent Console] Wait for the queued message to send, then attach files.",
	"notices.pasteAndSend.noText": "[Agent Console] Clipboard has no text to send.",
	"notices.pasteAndSend.readFailed": "[Agent Console] Couldn't read the clipboard.",
	"notices.pasteAndSend.locked": "[Agent Console] Not pasted – this chat is holding a message. Finish or clear it first.",
	"notices.pasteAndSend.setup": "[Agent Console] Set up an agent before sending.",
	"notices.pasteAndSend.notSent": "[Agent Console] Pasted into the message box, but not sent – this chat can't send right now.",
	"chat.composer.menu.lookUp": "Look up “{selection}”",
	"chat.composer.menu.cut": "Cut",
	"chat.composer.menu.copy": "Copy",
	"chat.composer.menu.paste": "Paste",
	"chat.composer.menu.pasteAsPlainText": "Paste as plain text",
	"chat.composer.menu.pasteAndSend": "Paste and send",
	"notices.imagePasteUnsupported":
		"[Agent Console] This agent does not support image paste. Try drag & drop instead.",
	"notices.tabRestoreCorrupted":
		"Could not restore previous tabs — saved state was corrupted.",
	"notices.viewDetails": "View details",
	"notices.noRecentlyClosedSession": "No recently closed session to reopen",
	"notices.chatLinkSendFirst": "[Agent Console] Send a message first to get a link to this chat.",
	"notices.chatLinkCopied": "[Agent Console] Copied chat link.",
	"notices.chatLinkCopyFailed": "[Agent Console] Couldn't copy the chat link.",
	"notices.chatLinkMissing": "This chat isn't in this vault's history. It may have been deleted.",
	"notices.chatLinkPanelFailed": "Couldn't open the chat panel. Try the link again.",
	"notices.aiRenameNothingYet":
		"[Agent Console] Nothing to name yet — send a message first",
	"notices.aiRenameStartFailed":
		"[Agent Console] Couldn't connect to the agent, so the tab wasn't renamed.",
	"notices.aiRenameAgentStopped":
		"[Agent Console] The agent stopped. Reload the chat to start it again, then rename.",
	"notices.aiRenameUnsupported":
		"[Agent Console] Rename with AI isn't available for this agent. It would keep a second copy of the agent's tools running until you close the tab.",
	"notices.aiRenameFailed":
		"[Agent Console] Couldn't get a title from the agent",
	"notices.duplicateTabName":
		"[Agent Console] A tab with that name already exists",
	"notices.sessionRestoreFailed": "[Agent Console] Failed to restore session",
	"notices.sessionForkFailed": "[Agent Console] Failed to fork session",
	"notices.sessionDeleted": "[Agent Console] Session deleted",
	"notices.sessionDeleteFailed": "[Agent Console] Failed to delete session",
	"notices.titleUpdated": "[Agent Console] Title updated",
	"notices.titleUpdateFailed": "[Agent Console] Failed to update title",
	"notices.titleEmpty": "Title can't be empty",
	"notices.settingsImported":
		"Agent Console: imported settings from {source}.{relinkMsg}",
	"notices.settingsImportedRelink":
		" Re-link {count} API key(s) in settings.",
	"notices.settingsImportFailed": "Agent Console: import failed. {error}",
	"notices.mcpSignInLinkCopied": 'Sign-in link for "{server}" copied',
	"notices.mcpNeedsSignInTitle": 'MCP server "{server}" needs sign-in',
	"notices.mcpOpensHost": "Opens {host}",
	"notices.mcpSignIn": "Sign in",
	"notices.mcpCopyLink": "Copy link",
	"notices.mcpMoreWaiting": "{count} more waiting after this: {names}",
	"notices.mcpSignInUnavailable":
		"To connect it, sign in from Kiro CLI in a terminal, then start a new chat.",
	"notices.noActiveNoteToGrab": "[Agent Console] No active note to grab",
	"notices.removedFromContext":
		'[Agent Console] Removed "{name}" from context',
	"notices.contextFull":
		"[Agent Console] Context is full ({max} notes) — remove one to add another",
	"notices.addedToContext": '[Agent Console] Added "{name}" to context',
	"notices.viewRegistrationConflict":
		"Agent Console couldn't open its panel because another plugin is using the same view. Please disable one of the two plugins and reload Obsidian.",
	"notices.partialLoad":
		"Agent Console loaded, but these parts are unavailable: {parts}. Try reloading Obsidian; if it keeps happening, another plugin may be conflicting.",
	"notices.cantSendNow":
		"Can't send right now — try again when the agent is idle.",
	"notices.a2uiBusy":
		"Wait for the agent to finish its reply, then pick an option.",
	"notices.a2uiPermission":
		"Answer the agent's request above first, then pick an option.",
	"notices.a2uiQueued":
		"You already have a message waiting to send. Send or delete it first, then pick an option.",
	"notices.a2uiRestoring":
		"Still loading this conversation — try again in a moment.",
	"notices.a2uiReadOnly": "This sub-agent can't take messages.",
	"notices.prefixed": "[Agent Console] {message}",
	"notices.unknownError": "Unknown error",
	// --- Phase 2: modals ---
	"modals.common.cancel": "Cancel",
	"modals.common.close": "Close",
	"modals.renamePrompt.title": "Rename quick prompt",
	"modals.renamePrompt.confirm": "Rename",
	"modals.agentPicker.placeholder": "Choose an agent for the new chat",
	"modals.confirmClose.title": "Close Agent Console?",
	"modals.confirmClose.body":
		"You have {count} open chats. Closing this panel will close all of them.",
	"modals.confirmClose.hint":
		"Closed chats can be reopened from session history.",
	"modals.confirmClose.confirm": "Close panel",
	"modals.confirmBulkClose.title": "Close {count} chats?",
	"modals.confirmBulkClose.bodyOthers": "This closes every chat except “{label}”.",
	"modals.confirmBulkClose.bodyRight": "This closes the {count} chats to the right of “{label}”.",
	"modals.confirmBulkClose.bodyBelow": "This closes the {count} chats below “{label}”.",
	"modals.confirmBulkClose.hintReopenable": "{reopenable} of these can come back at once with Reopen closed session tab. Closing this panel or reloading Obsidian clears that. All saved chats stay in Session history.",
	"modals.confirmBulkClose.hintHistoryOnly": "All saved chats stay in Session history.",
	"modals.confirmBulkClose.confirm": "Close {count} chats",
	"modals.quickPromptFolder.title": "Where should quick prompts live?",
	"modals.quickPromptFolder.body":
		"Pick a folder for your quick prompt notes. They are saved here so you can find and edit them later — you can change this any time in settings.",
	"modals.quickPromptFolder.confirm": "Use this folder",
	"modals.importSettings.title": "Import settings",
	"modals.importSettings.searching": "Looking for importable settings…",
	"modals.importSettings.noneFound":
		"No importable settings found from a supported plugin.",
	"modals.importSettings.found":
		"Found {source}. Import its agent configuration into Agent Console?",
	"modals.importSettings.defaultCommand": "(default command)",
	"modals.importSettings.keyPorted": "key ported",
	"modals.importSettings.keyMigrated": "key migrated",
	"modals.importSettings.needsRelink": "needs re-link",
	"modals.importSettings.keyKept": "keeps your key",
	"modals.importSettings.defaultAgentWithCustom":
		"Default agent: {agent} · {count} custom agent(s)",
	"modals.importSettings.defaultAgent": "Default agent: {agent}",
	"modals.importSettings.relinkWarning":
		"{count} API key(s) can't be ported automatically — re-link them in settings after importing.",
	"modals.importSettings.confirm": "Import",
	"modals.mcpAuth.placeholder": "Re-authenticate MCP servers…",
	"modals.mcpAuth.instructionOpen": "to open sign-in page",
	"modals.mcpAuth.instructionCopy": "to copy link",
	"modals.mcpAuth.instructionDismiss": "to dismiss",
	"modals.mcpAuth.needsSignIn": "{server} – needs sign-in",
	"modals.mcpAuth.opensWaiting": "Opens {host} · waiting since {when}",
	"modals.mcpAuth.waitingSince": "Waiting since {when}",
	"modals.mcpAuth.emptyTitle": "No sign-in requests waiting",
	"modals.mcpAuth.emptyBody":
		"MCP servers only ask for sign-in while the agent is starting up. Restart the session to check again – if a server's sign-in has expired, a fresh prompt will appear.",
	"modals.mcpAuth.emptyWarning":
		"Restarting interrupts anything the agent is currently doing in this tab.",
	"modals.mcpAuth.restartSession": "Restart session",
	"modals.changeDirectory.title": "New chat in directory",
	"modals.changeDirectory.body":
		"Start a new chat session with the agent working in the specified directory.",
	"modals.changeDirectory.placeholder": "/path/to/directory",
	"modals.changeDirectory.browse": "Browse…",
	"modals.changeDirectory.start": "Start",
	"modals.corruptionRecovery.title": "Tab state corruption",
	"modals.corruptionRecovery.body":
		"The saved tab state could not be restored. The raw data is shown below for manual inspection.",
	"modals.corruptionRecovery.retry": "Retry restore",
	"modals.corruptionRecovery.discard": "Discard saved state",
	"modals.confirmReset.title": "Reset Obsidian system prompt?",
	"modals.confirmReset.body":
		"This turns all switches back on and clears your vault context and any prompt you've edited by hand.",
	"modals.confirmReset.warning": "This can't be undone.",
	"modals.confirmReset.confirm": "Reset to defaults",
	"modals.confirmTrashChats.capTitle": "Lower the chat limit?",
	"modals.confirmTrashChats.capBody":
		"This moves {count} older chat(s) to your trash. Chats open in a tab are kept.",
	"modals.confirmTrashChats.cleanupTitle": "Clean up unused chat files?",
	"modals.confirmTrashChats.cleanupBody":
		"Found {count} chat file(s) ({size}) that no longer show up in your history. They will move to your trash.",
	"modals.confirmTrashChats.warning": "You can get them back from your trash.",
	"modals.confirmTrashChats.confirm": "Move to trash",
	"modals.sessionIntent.agentFallback": "the new agent",
	"modals.sessionIntent.switchTitle": "Switch to {agent}?",
	"modals.sessionIntent.switchBody":
		"Switching to {agent} starts a fresh chat. We'll give {agent} the earlier messages so it has the context\u2009—\u2009but it won't have the first agent's tools or working memory.\n\nYour current conversation stays saved in History.",
	"modals.sessionIntent.switchConfirm": "Switch and bring messages",
	"modals.sessionIntent.newChatTitle": "Start a new chat?",
	"modals.sessionIntent.newChatBody":
		"Your current conversation stays saved in History.",
	"modals.sessionIntent.newChatConfirm": "New chat",
	"modals.sessionIntent.reloadTitle": "Reload {agent}?",
	"modals.sessionIntent.reloadBody":
		"This starts the conversation fresh. The current one stays saved in History.",
	"modals.sessionIntent.reloadConfirm": "Reload",
	"modals.helperStop.title": "Stop helper sessions?",
	"modals.helperStop.confirm": "Stop them",
	"modals.helperStop.line_one": "1 helper session is still working. This stops it.",
	"modals.helperStop.line_other":
		"{count} helper sessions are still working. This stops them.",
	"modals.helperStop.closeTabTitle": "Close this chat?",
	"modals.helperStop.closeTabConfirm": "Close",
	"modals.helperStop.closeChatsTitle": "Close these chats?",
	"modals.helperStop.closeTabLine_one":
		"1 helper session is still working. Closing this tab stops it.",
	"modals.helperStop.closeTabLine_other":
		"{count} helper sessions are still working. Closing this tab stops them.",
	"modals.helperStop.closeChatsLine_one":
		"1 helper session is still working. Closing these chats stops it.",
	"modals.helperStop.closeChatsLine_other":
		"{count} helper sessions are still working. Closing these chats stops them.",
	"modals.deleteSession.title": "Delete session?",
	"modals.deleteSession.body": 'Are you sure you want to delete "{title}"?',
	"modals.deleteSession.hint":
		"This removes the session from this plugin and moves its saved messages to your trash. The agent's own copy of the session isn't touched.",
	"modals.deleteSession.confirm": "Delete",
	"modals.editTitle.title": "Edit session title",
	"modals.editTitle.save": "Save",
	"modals.sessionHistory.title": "Session history",

	// ---- Phase 3: commands ----
	"commands.openChat": "Open chat",
	"commands.showWhatsNew": "Show what's new",
	"commands.cleanUpChatFiles": "Clean up unused chat files",
	"commands.focusNextView": "Focus next chat view",
	"commands.focusPreviousView": "Focus previous chat view",
	"commands.closeSessionTab": "Close session tab",
	"commands.nextSessionTab": "Next session tab",
	"commands.previousSessionTab": "Previous session tab",
	"commands.showTabList": "Show tab list",
	"commands.renameTabWithAi": "Rename current tab with AI",
	"commands.reopenClosedTab": "Reopen closed session tab",
	"commands.openSessionHistory": "Open session history",
	"commands.openNewView": "Open new view",
	"commands.importSettings": "Import settings from another agent plugin",
	"commands.quickPromptsSearch": "Quick prompts: Search",
	"commands.quickPromptsNew": "Quick prompts: New prompt",
	"commands.quickPromptsSaveComposer":
		"Quick prompts: Save composer as a prompt",
	"commands.newChatWithAgent": "New chat with agent…",
	"commands.approvePermission": "Approve active permission",
	"commands.rejectPermission": "Reject active permission",
	"commands.toggleActiveNote": "Toggle active note in context",
	"commands.newChat": "New chat",
	"commands.cancelMessage": "Cancel current message",
	"commands.exportChat": "Export chat",
	"commands.jumpToReplyStart": "Jump to start of latest reply",
	"commands.reloadSession": "Reload session",
	"commands.restartSessionFresh": "Restart session (fresh)",
	"commands.reauthMcp": "Re-authenticate MCP servers",
	"commands.broadcastPrompt": "Broadcast prompt",
	"commands.broadcastSend": "Broadcast send",
	"commands.broadcastCancel": "Broadcast cancel",
	// ---- Shared chat-surface glue ----
	// Joins an element's visible label to the extra thing its tooltip explains
	// ("Sonnet 4.5 — Balanced speed and depth"). A catalog key rather than a
	// hardcoded string because punctuation is localized, not universal: the
	// ja/zh catalogs already use full-width （） where English uses (). Locales
	// that do not override it inherit the English value, which is what the code
	// hardcoded before, so nothing changes until a translator decides otherwise.
	// Consumed by ui/shared/useTooltip.ts, never read at a call site.
	"chat.tooltipSeparator": " — ",
	// ---- Phase 3: chat header ----
	"chat.header.connecting": "Connecting…",
	"chat.header.updatePill": "Update",
	"chat.header.updateTooltip":
		"Plugin update available! Open Community plugins to update Agent Console",
	"chat.header.reloadTooltip":
		"Reload — resume session, keep conversation. Shift-click: Restart — fresh session, clears conversation.",
	"chat.header.sessionHistory": "Session history",
	"chat.header.exportTooltip": "Export chat to Markdown",
	"chat.header.more": "More",
	"chat.header.tooltipAgentNotLoaded":
		"{requested} couldn't load, so {running} is running instead",
	"chat.header.tooltipAgentSwitched":
		"Running: {running} (switched in the composer)",
	"chat.header.tooltipChat": "Chat: {value}",
	"chat.header.tooltipAgent": "Agent: {value}",
	"chat.header.tooltipEngine": "Engine: {value}",
	"chat.header.engineKiroCli": "Kiro CLI {engine}",
	"chat.header.engineKiroOldCli": "Kiro CLI V2 – update Kiro CLI to use V3",
	"chat.header.tooltipModel": "Model: {value}",
	"chat.header.tooltipEffort": "Effort: {value}",
	"chat.header.tooltipMode": "Mode: {value}",
	"chat.header.tooltipFolder": "Folder: {value}",
	// ---- Phase 3: more-menu + tab bar ----
	"chat.menu.switchAgent": "Switch agent",
	"chat.menu.newChatWith": "New chat with",
	"chat.menu.opensNewTab": "Opens a new tab",
	"chat.menu.openNewView": "Open new view",
	"chat.menu.newChatInDirectory": "New chat in directory…",
	"chat.menu.pluginSettings": "Plugin settings",
	"chat.tabBar.rename": "Rename",
	"chat.tabBar.renameWithAi": "Rename with AI",
	"chat.tabBar.copyChatLink": "Copy link to chat",
	"chat.tabBar.renameWithAiUnavailable": "Not available for this agent",
	"chat.tabBar.renamingWithAi": "Renaming with AI…",
	"chat.tabBar.asleepToSaveMemory": "Asleep to save memory",
	"chat.tabBar.state.ready": "Ready",
	"chat.tabBar.state.busy": "Working",
	"chat.tabBar.state.permission": "Needs your approval",
	"chat.tabBar.state.error": "Something went wrong",
	"chat.tabBar.state.disconnected": "Not connected",
	"chat.tabBar.state.connecting": "Connecting…",
	"chat.tabBar.state.doneUnseen": "Finished – you haven't looked yet",
	"chat.tabBar.state.stoppedUnseen": "Stopped early – you haven't looked yet",
	"chat.tabBar.state.failed": "Last message failed",
	"chat.tabBar.state.helpersWorking": "Ready – helpers working",
	"chat.tabBar.close": "Close",
	"chat.tabBar.closeOthers": "Close others",
	"chat.tabBar.closeToRight": "Close to the right",
	"chat.tabBar.closeBelow": "Close below",
	"chat.tabRail.keyName": "{label}, {status}",
	"chat.tabRail.keyNameRenaming": "{label}, {status}, renaming with AI",
	"chat.tabRail.resize": "Resize tab column",
	"chat.tabRail.iconsOnly": "Icons only",
	"chat.tabRail.showingNames": "Showing names",
	"chat.tabBar.closeTab": "Close tab",
	"chat.tabBar.newSessionTab": "New session tab",
	"chat.tabBar.tabList": "Tab list",
	// ---- Searchable tab list ----
	"chat.tabList.searchPlaceholder": "Search tabs",
	"chat.tabList.empty": "No matching tabs",
	"chat.tabList.sort.activityDesc": "Last activity (new to old)",
	"chat.tabList.sort.activityAsc": "Last activity (old to new)",
	"chat.tabList.sort.tabOrder": "Tab order",
	"chat.tabList.sort.status": "Status (needs you first)",
	"chat.tabList.sort.titleAsc": "Title (A to Z)",
	"chat.tabList.sort.titleDesc": "Title (Z to A)",
	"chat.tabList.sortTooltip.activityDesc": "Sort: last activity, new to old",
	"chat.tabList.sortTooltip.activityAsc": "Sort: last activity, old to new",
	"chat.tabList.sortTooltip.tabOrder": "Sort: tab order",
	"chat.tabList.sortTooltip.status": "Sort: status, needs you first",
	"chat.tabList.sortTooltip.titleAsc": "Sort: title, A to Z",
	"chat.tabList.sortTooltip.titleDesc": "Sort: title, Z to A",
	"chat.tabList.closeTab": "Close tab",
	"chat.tabList.close": "Close",
	"chat.tabList.ago.now": "now",
	"chat.tabList.ago.m": "{n}m",
	"chat.tabList.ago.h": "{n}h",
	"chat.tabList.ago.d": "{n}d",
	"chat.tabList.ago.w": "{n}w",
	"chat.tabList.ago.mo": "{n}mo",
	// ---- Phase 3: tab labels ----
	"chat.tabs.forkPrefix": "Fork: {label}",
	"chat.tabs.sessionFallback": "Session",
	"chat.tabs.chatFallback": "Chat",
	"chat.tabs.defaultAgentSuffix": "{name} (default)",
	// ---- Phase 3: composer + toolbar ----
	"chat.composer.queuedLocked":
		"Queued message (locked) — use Edit to change it",
	"chat.composer.sendNow": "Send now",
	"chat.composer.sendNowReason":
		"stops the current reply and sends this message ({key})",
	"chat.composer.configOptionReason": "{name}: {description}",
	"chat.composer.edit": "Edit",
	"chat.composer.attachFiles": "Attach files",
	"chat.composer.attachLockedReason": "Wait for the queued message to send",
	"chat.composer.attachFullReason": "You can attach up to {count} files",
	"chat.composer.removeAttachment": "Remove {name}",
	"chat.composer.removeImage": "Remove image",
	"chat.composer.imageSentAsFile":
		"Sent as a file – this agent can't see images, so it opens the file instead",
	"chat.composer.delete": "Delete",
	"chat.composer.mode": "Mode",
	"chat.composer.model": "Model",
	"chat.composer.selectMode": "Select mode",
	"chat.composer.selectModel": "Select model",
	"chat.composer.stopGeneration": "Stop generation",
	"chat.composer.sendMessage": "Send message",
	"chat.composer.sendToConnect": "Send to connect",
	"chat.composer.retrySend": "Retry connecting and send",
	"chat.composer.connecting": "Connecting...",
	"chat.composer.usageTokens": "{used} / {size} tokens",
	"chat.composer.placeholder":
		"Message {agent} - @ to mention notes{commands}, ! for quick prompts",
	"chat.composer.placeholderCommands": ", / for commands",
	"chat.composer.placeholderStreaming":
		"Queue a message – hit Enter to send when {agent} is done",
	"chat.composer.placeholderQueueSteer":
		"{queueKey} to queue · {steerKey} to send now",
	"chat.composer.queuedBannerReady": "Queued — sends when {agent} is done",
	"chat.composer.queuedBannerGone": "Not sent. This session is no longer on {agent}.",
	"chat.composer.queuedBannerFailed":
		"Couldn't connect — Edit, then Send to retry",
	"chat.composer.queuedBannerWaiting": "Queued — sends when ready",
	"chat.composer.queuedBannerAction":
		"Sending your choice — waiting for the agent to start again",
	// ---- Phase 3: message list + landing ----
	"chat.messages.sending": "Sending…",
	"chat.messages.restoringSession": "Restoring session...",
	"chat.messages.connectingTo": "Connecting to {agent}...",
	"chat.messages.connectFailed":
		"Couldn't connect to {agent}. Send a message to try again.",
	"chat.messages.sendToConnectTo": "Send a message to connect to {agent}...",
	"chat.messages.startConversation": "Start a conversation with {agent}...",
	"chat.messages.copyMessage": "Copy message",
	"chat.messages.jumpToReplyStart": "Jump to start of reply",
	"chat.messages.jumpToLatest": "Jump to latest",
	"chat.messages.attachedImage": "Attached image",
	"chat.messages.unsupportedContent": "Unsupported content type",
	"chat.messages.messageFrom": "Message from {sender}",
	"chat.messages.messageTo": "Message to {recipient}",
	"chat.messages.messageFromOther": "Message from another session",
	"chat.messages.subagentTurnStarted": "Sub-agent started a turn",
	"chat.messages.subagentContinued": "Work from before the agent restarted isn't shown here. This tab won't save, so its saved chat stays as it was.",
	"chat.messages.subagentContinuedNoSave": "Work from before the agent restarted isn't shown here. This tab won't save.",
	"chat.messages.subagentTrimmed": "This tab won't save, because its parent chat didn't keep all of this sub-agent's updates. Its saved chat stays as it was.",
	"chat.readOnlyTab.working": "This sub-agent can't take messages. Stop ends it.",
	"chat.readOnlyTab.cantTake": "This sub-agent can't take messages.",
	"chat.readOnlyTab.workingNoStop": "This sub-agent can't take messages, and Stop isn't available for it.",
	"chat.readOnlyTab.stopSubagent": "Stop sub-agent",
	"chat.readOnlyTab.stopUnavailable": "Stop isn't available for this sub-agent",
	"chat.readOnlyTab.sendOff": "Can't send in a sub-agent tab",
	"chat.readOnlyTab.done": "This sub-agent finished. It can't take messages.",
	"chat.readOnlyTab.stopped": "This sub-agent was stopped. It can't take messages.",
	"chat.readOnlyTab.failed": "This sub-agent stopped with an error. It can't take messages.",
	"chat.readOnlyTab.ended": "This sub-agent isn't running here. It can't take messages.",
	"chat.readOnlyTab.reloadNote": "Reload isn't available in a sub-agent tab. It shows new work by itself while its parent chat runs it.",
	"chat.messages.engineTurnAt": "Kiro started a turn at {time}",
	"chat.messages.openSenderTab": "Open the {sender} tab",
	"chat.messages.engineTurnStarted": "Kiro started a turn",
	"chat.messages.processEnded": "{agent} stopped running in this chat. Send a message to restart it.",
	"chat.messages.unknownSender": "another session",
	// First-run card (design C)
	"firstRun.notSetUp.title": "{target} isn't set up",
	"firstRun.notSetUp.body": "Agent Console found {agent} on this computer.",
	"firstRun.chatWith": "Chat with {agent}",
	"firstRun.setUp.title": "Set up {agent}",
	"firstRun.useAnother": "Use another agent",
	"firstRun.back": "Back",
	"firstRun.redetect": "Re-detect",
	"firstRun.openSettings": "Open settings",
	"firstRun.copyCommand": "Copy command",
	"firstRun.tryAnyway": "Try starting {agent} anyway",
	"firstRun.pathMissing.title": "{agent} isn't where settings point",
	"firstRun.pathMissing.bodyDefault": "Agent Console can't find {path}. It found the default command.",
	"firstRun.pathMissing.body": "Agent Console can't find {path}.",
	"firstRun.useDefault": "Use the default command",
	"firstRun.cliFound.body": "Agent Console found a {cli} command. Add its connector to chat with it.",
	"firstRun.addConnector": "Add connector",
	"firstRun.install.title": "Install an agent to start",
	"firstRun.install.body": "{agent} installs in one step.",
	"firstRun.installAgent": "Install {agent}",
	"firstRun.guide.body": "{agent} installs from its website. Come back and click Re-detect.",
	"firstRun.openGuide": "Open setup guide",
	"firstRun.busy.addConnector": "Adding connector…",
	"firstRun.busy.install": "Installing…",
	"firstRun.busy.useDefault": "Saving…",
	"firstRun.checkingSetup.addConnector": "Connector added. Checking that Agent Console can reach it…",
	"firstRun.checkingSetup.install": "Install finished. Checking that Agent Console can reach {agent}…",
	"firstRun.checkingSetup.useDefault": "Settings saved. Checking that Agent Console can reach {agent}…",
	"firstRun.checkingSetup.button": "Checking…",
	"firstRun.unreachable.title": "{agent} still isn't reachable",
	"firstRun.unreachable.addConnector": "The connector installed, but Agent Console can't find {command}.",
	"firstRun.unreachable.install": "The install finished, but Agent Console can't find {command}.",
	"firstRun.unreachable.useDefault": "Agent Console can't find {command}.",
	"firstRun.unreachable.noCommand": "{agent} has no command set in settings.",
	"firstRun.checking.title": "Checking for agents…",
	"firstRun.choose.body": "Pick the agent to chat with.",
	"firstRun.focus.title": "Use {agent}",
	"firstRun.fact.found": "Found",
	"firstRun.fact.cliFound": "Found a {cli} command",
	"firstRun.fact.pathMissing": "Not where settings point",
	"firstRun.fact.oneStep": "Installs in one step",
	"firstRun.fact.website": "Installs from its website",
	"firstRun.notice.defaultAgent": "{agent} is now your default agent. Change in Settings.",
	"firstRun.copied": "Copied",
	"firstRun.placeholder": "Finish setting up an agent to chat",
	"chat.landing.zeroTab": "No chat open. Type below to start a new one.",
	"chat.landing.newChatWithAgent": "New chat with an agent",
	"chat.landing.openSessionHistory": "Open session history",
	// ---- Phase 3: context strip ----
	"chat.contextStrip.mentionsCapped_one":
		"Added {added} of {total} linked note to the context strip. It holds {cap}.",
	"chat.contextStrip.mentionsCapped_other":
		"Added {added} of {total} linked notes to the context strip. It holds {cap}.",
	"chat.contextStrip.noActiveNote": "No active note to pin",
	"chat.contextStrip.alreadyInContext": "{name} is already in context",
	"chat.contextStrip.maxNotes":
		"Maximum 8 context notes. Remove one to add another.",
	"chat.contextStrip.pin": "Pin: {name}",
	"chat.contextStrip.removeNote": "Remove note from context",
	"chat.contextStrip.dontAddActiveNote":
		"Don't add the active note as context for this chat",
	// ---- Phase 3: session history (React list body) ----
	"chat.history.justNow": "just now",
	"chat.history.minutesAgo_one": "1 minute ago",
	"chat.history.minutesAgo_other": "{count} minutes ago",
	"chat.history.hoursAgo_one": "1 hour ago",
	"chat.history.hoursAgo_other": "{count} hours ago",
	"chat.history.daysAgo": "{count} days ago",
	"chat.history.yesterday": "yesterday",
	"chat.history.weeksAgo_one": "1 week ago",
	"chat.history.weeksAgo_other": "{count} weeks ago",
	"chat.history.monthsAgo_one": "1 month ago",
	"chat.history.monthsAgo_other": "{count} months ago",
	"chat.history.yearsAgo_one": "1 year ago",
	"chat.history.yearsAgo_other": "{count} years ago",
	// Chat Timestamps: stamps under prompts, at turn ends and over gaps.
	"chat.stamp.stopped": "Stopped {time}",
	"chat.stamp.failed": "Failed {time}",
	"chat.stamp.withDuration": "{stamp} · {duration}",
	"chat.duration.seconds": "{seconds}s",
	"chat.duration.minutes": "{minutes}m",
	"chat.duration.minutesSeconds": "{minutes}m {seconds}s",
	"chat.duration.hours": "{hours}h",
	"chat.duration.hoursMinutes": "{hours}h {minutes}m",
	// Chat Timestamps PR 3: short ages and the live status line. Facts only
	// (the Signals tenet): no wording claims a turn is stuck.
	"chat.age.seconds": "{count}s ago",
	"chat.age.minutes": "{count}m ago",
	"chat.age.hours": "{count}h ago",
	"chat.activity.waitingOnYou": "Waiting on you",
	"chat.activity.working": "Working {elapsed} · last update {age}",
	"chat.activity.workingNoUpdate": "Working {elapsed} · no update yet",
	"chat.activity.runningFacts": "· {elapsed}",
	"chat.activity.runningFactsWithUpdate": "· {elapsed} · last update {age}",
	"chat.history.editTitle": "Edit session title",
	"chat.history.restoreSession": "Restore session",
	"chat.history.forkSession": "Fork session into a new tab",
	"chat.history.deleteSession": "Delete session",
	"chat.history.restore": "Restore",
	"chat.history.retry": "Retry",
	"chat.history.local": "Local",
	"chat.history.agentBadge": "Agent: {label}",
	"chat.history.synced": "Synced {when}",
	"chat.history.notSynced": "Not synced yet",
	"chat.history.reconnectRefresh": "Send a message to reconnect and refresh",
	"chat.history.sendToConnect": "Send a message to connect",
	"chat.history.untitled": "Untitled Session",
	"chat.history.noRestoreSupport":
		"This agent does not support restoring sessions.",
	"chat.history.sessionSource": "Session source",
	"chat.history.agentSessions": "Agent server sessions ({agent})",
	"chat.history.connectOnceForList":
		"Send a message in a {agent} chat once, and its server sessions will show here.",
	"chat.history.noServerList":
		"{agent} doesn't keep a session list on its server, so only your local history is available.",
	"chat.history.searchPlaceholder": "Search sessions…",
	"chat.history.searchAria": "Search sessions",
	"chat.history.searchingTranscripts": "Searching transcripts…",
	"chat.history.onlyThisFolder": "Only this folder",
	"chat.history.onlyThisFolderTitle":
		"Show only sessions whose working folder is this one. Uncheck to show sessions from every folder.",
	"chat.history.loadingSessions": "Loading sessions…",
	"chat.history.noLocalWithCount":
		"No local sessions yet. Your agent has {count} — view them under Agent.",
	"chat.history.noLocalMaybe":
		"No local sessions yet. Your agent may have saved sessions — view them under Agent.",
	"chat.history.viewAgentSessions": "View agent sessions",
	"chat.history.noMatch": "No sessions match your search",
	"chat.history.noPrevious": "No previous sessions",
	"chat.history.loadMore": "Load more",
	"chat.history.loading": "Loading…",
	// ---- Phase 3: quick prompts ----
	"chat.quickPrompts.queuedTooltip":
		"A message is queued — Edit or Delete it to send something else",
	"chat.quickPrompts.unknownAgent":
		'No agent matches "{agent}" in the prompt note. Use the agent\'s name or id from settings.',
	"chat.quickPrompts.unknownMode":
		"This chat's agent doesn't offer the mode \"{mode}\". Use a mode name from the mode dropdown.",
	"chat.quickPrompts.modeNotOffered":
		"This chat's agent doesn't offer the mode \"{mode}\", so the prompt wasn't sent. Check the mode in the prompt note.",
	"chat.quickPrompts.modeNotKeptAfterSwitch":
		"The prompt asked for the mode \"{mode}\" of the agent this chat used before, so it wasn't sent. Check the mode, then send it.",
	"chat.quickPrompts.newTabTooltip":
		"Click: open in a new tab · {mod}-click: open in the background · {alt}-click: drop into the box to edit first",
	"chat.quickPrompts.thisTabTooltip":
		"Click: send in this chat · {mod}-click: send in a new background tab (add {shift} to switch there) · {alt}-click: drop into the box to edit first",
	"chat.quickPrompts.showMore":
		"Show {count} more — search all quick prompts",
	"chat.quickPrompts.editPrompt": "Edit prompt",
	"chat.quickPrompts.copyPrompt": "Copy prompt",
	"chat.quickPrompts.copyLink": "Copy link",
	"chat.quickPrompts.linkCopied": "[Agent Console] Copied prompt link.",
	"chat.quickPrompts.linkCopyFailed":
		"[Agent Console] Couldn't copy the prompt link.",
	"chat.quickPrompts.externalTextHeading": "External text · {count} chars",
	"chat.quickPrompts.externalTextHeadingWithSource":
		"External text · {count} chars · claimed source: {source}",
	"chat.quickPrompts.uriHiddenRemoved_one":
		"Removed 1 hidden character from the linked text.",
	"chat.quickPrompts.uriHiddenRemoved_other":
		"Removed {count} hidden characters from the linked text.",
	"chat.quickPrompts.uriUnknownPrompt":
		'No quick prompt has the id "{id}". Check the link.',
	"chat.quickPrompts.uriBadParam":
		'The link\'s "{field}" value is missing or empty. Nothing was opened.',
	"chat.quickPrompts.uriUnknownAgent":
		'No agent matches "{agent}". Check the link or the prompt note.',
	"chat.quickPrompts.uriRateLimited":
		"Links are opening too fast. Wait a moment and try again.",
	"chat.quickPrompts.uriDuplicate":
		"That link was just used. Ignored the repeat.",
	"chat.quickPrompts.uriCutShortKey":
		'This link has an unexpected part ("{key}"), so its text may be cut short by an & or # that wasn\'t encoded. Nothing was opened.',
	"chat.quickPrompts.uriCutShortUnnamed":
		"This link has an unexpected part, so its text may be cut short by an & or # that wasn't encoded. Nothing was opened.",
	"chat.quickPrompts.uriCutShortHash":
		"This link's text has a # that wasn't encoded, so part of it was cut off. Nothing was opened.",
	"chat.quickPrompts.uriCutShortCrc":
		"This link's text doesn't match its check value, so part of it was lost or changed. Nothing was opened.",
	"chat.quickPrompts.uriNotReady":
		"Agent Console wasn't ready, so the link opened nothing. Try the link again.",
	"chat.quickPrompts.linkOrigin": "Opened by link",
	"chat.quickPrompts.linkOriginAgent": "Agent: {agent}",
	"chat.quickPrompts.linkOriginMode": "Mode: {mode}",
	"chat.quickPrompts.linkOriginDismiss": "Dismiss",
	"chat.quickPrompts.rename": "Rename",
	"chat.quickPrompts.addedToDraft": "Added to your draft — review and send",
	"chat.quickPrompts.needsSelection":
		'"{label}" needs a selection — dropped into the composer instead.',
	"chat.quickPrompts.startedInNewTab": 'Started "{label}" in a new tab.',
	"chat.quickPrompts.openedInNewTab":
		'Opened "{label}" in a new tab to edit.',
	"chat.quickPrompts.createFromMessage":
		"Create quick prompt from this message",
	"chat.quickPrompts.create": "Create a quick prompt",
	"chat.quickPrompts.createFirst": "Create your first quick prompt",
	"chat.quickPrompts.createNamed": 'Create quick prompt "{query}"',
	"chat.quickPrompts.newPromptName": "New prompt",
	// ---- Phase 3: A2UI interactive buttons ----
	"chat.a2ui.disabledStreaming": "Available when this reply finishes",
	"chat.a2ui.disabledSending": "Wait for the current reply to finish",
	"chat.a2ui.disabledPermission": "Answer the agent's request first",
	"chat.a2ui.disabledQueued": "A message is already waiting to send",
	"chat.a2ui.disabledRestoring": "Loading the conversation first",
	"chat.a2ui.disabledReadOnly": "This sub-agent can't take messages",
	"chat.a2ui.disabledPending": "Sending your choice…",
	"chat.a2ui.disabledAnswered": "Already answered",
	"chat.a2ui.disabledSuperseded": "Newer choices are below",
	"chat.a2ui.hintReconnect": "Connects to the agent and sends your choice",
	"chat.a2ui.pendingReconnect": "Sending your choice when the agent is back…",
	"chat.a2ui.inertReason":
		"These buttons couldn't be shown safely, so the content is left as code.",
	// ---- Phase 3: banners, blocks, and errors ----
	"chat.carriedOver.title": "Carried over from {agent}",
	"chat.carriedOver.show": "Show",
	"chat.carriedOver.hide": "Hide",
	"chat.carriedOver.you": "You",
	"chat.carriedOver.assistant": "Assistant",
	"acp.connectionLost.title": "Connection closed",
	"acp.connectionLost.restartHint": "Your next message restarts it.",
	"acp.connectionLost.tooLarge": "{agent} sent a message over {size}, so the connection was closed.",
	"acp.connectionLost.other": "The connection to {agent} closed: {reason}.",
	"chat.errors.tabCrashTitle": "This tab encountered an error",
	"chat.errors.retry": "Retry",
	"chat.terminal.waitingForOutput": "Waiting for output...",
	"chat.terminal.noOutput": "No output",
	"chat.terminal.exitCode": "Exit Code: {code}",
	"chat.terminal.signal": " | Signal: {signal}",
	"chat.toolCall.title": "Tool call",
	"chat.toolCall.newFile": "New file",
	"chat.toolCall.lines": "{count} lines",
	"chat.toolCall.collapsed": "Collapsed.",
	"chat.toolCall.expanded": "Expanded.",
	"chat.toolCall.contentRegion": "{title} content",
	"chat.toolCall.input": "Input",
	"chat.toolCall.output": "Output",
	"chat.toolCall.resultImageAlt": "Image from the tool",
	"chat.toolCall.resultAudioLabel": "Audio from the tool",
	"chat.toolCall.imageNotShown": "Image ({mime}) not shown",
	"chat.toolCall.audioNotShown": "Audio ({mime}) not shown",
	"chat.toolCall.imageNotSaved": "Image not saved ({size} MB)",
	"chat.toolCall.audioNotSaved": "Audio not saved ({size} MB)",
	"chat.toolCall.fileInfo": "{mime} · {size}",
	"chat.toolCall.unknownFileType": "unknown type",
	"chat.toolCall.sizeBytes": "{count} bytes",
	"chat.toolCall.sizeKb": "{count} KB",
	"chat.toolCall.sizeMb": "{count} MB",
	// Chat Timestamps PR 3: a tool row's time.
	"chat.toolCall.rowOutput": "{elapsed} · output {age}",
	"chat.toolCall.rowNoOutput": "{elapsed} · no output yet",
	"chat.toolCall.rowExited": "{elapsed} · exited {age}",
	"chat.toolCall.stopped": "Stopped",
	"chat.toolCall.openAtTurnEnd": "Open at turn end",
	"chat.toolCall.withDuration": "{label} · {duration}",
	"chat.toolCall.timeRange": "{start} to {end}",
	"chat.toolCall.ariaRan": "Ran {duration}, {range}.",
	"chat.toolCall.ariaFailed": "Failed, {duration}, {range}.",
	"chat.toolCall.ariaRunningSince": "Open since {time}.",
	"chat.toolCall.ariaInterrupted": "{label}, {duration}.",
	"chat.toolCall.ariaInterruptedNoTime": "{label}.",
	"chat.mcpBanner.toolFailed":
		"This tool failed because the server is not signed in.",
	"chat.mcpBanner.toolFailedOpens":
		"This tool failed because the server is not signed in. Opens {host}.",
	"chat.mcpBanner.looksLikeSignIn": "This looks like a sign-in problem",
	"chat.mcpBanner.mayNeedSignIn":
		"An MCP server may need to sign in again. Restart the session to get a fresh sign-in prompt.",
	"chat.mcpBanner.reauthenticate": "Re-authenticate…",
	"chat.permission.rememberFor": "Remember for",
	"chat.permission.thisVault": "This vault",
	"chat.permission.thisChatOnly": "This chat only",
	"chat.permission.appliesTo": "Applies to",
	"chat.permission.exactCommand": "This exact command:",
	"chat.permission.patternCommands": "All commands matching",
	"chat.permission.vaultNote":
		"Kiro saves this rule in its own settings for this vault, so it applies in new chats too.",
	"chat.permission.back": "Back",
	"chat.permission.patternWritesFiles": "Also lets these commands write any file with >.",
	"chat.permission.kiroHint.own":
		"To stop asking, choose Always allow, or list this tool in your Kiro agent's allowedTools.",
	"chat.permission.kiroHint.ownNoAlways":
		"To stop asking, list this tool in your Kiro agent's allowedTools.",
	"chat.permission.kiroHint.helper":
		"To stop asking, choose Always allow, or list this tool in the Kiro agent this helper runs.",
	"chat.permission.kiroHint.helperNoAlways":
		"To stop asking, list this tool in the Kiro agent this helper runs.",
	"chat.permission.kiroHint.default":
		"To stop asking, choose Always allow, or create your own Kiro agent and list this tool in its allowedTools.",
	"chat.permission.kiroHint.defaultNoAlways":
		"To stop asking, create your own Kiro agent and list this tool in its allowedTools.",
	"chat.permission.kiroHint.howToStop": "How to stop prompts",
	"chat.permission.kiroHint.gotIt": "Got it",
	"settings.globalAutoAllow.name": "Auto-allow permissions",
	"settings.globalAutoAllow.desc": "Agent Console answers permission requests for you with a one-time allow, for Kiro CLI, OpenCode and your custom agents. The built-in Claude Code, Codex, Gemini CLI and Antigravity CLI agents use their own Mode menu instead. Kiro's Review changes always waits for you, and on Kiro V3 so do asks your Kiro agent's config marks ask and Kiro's own file tools changing its config files. Everything else is answered, shell commands that write files included. ⚠ Use with caution – the agent can run any tool.",
	"settings.permissionPrompts.kiroDescAutoAllow": "Set in this Kiro agent's config (allowedTools), or choose Always allow on an approval where Kiro offers it. On V3, Review changes follows the Autopilot chip. Or turn on Auto-allow permissions under Permissions.",
	"chat.composer.autoAllowTooltipGlobal": "Agent Console answers permission requests for you with a one-time allow, for Kiro CLI, OpenCode and your custom agents. Show permission requests turns it off for all of them.",
	"notices.autoAllowCarriedOverGlobal": "[Agent Console] Auto-allow was on before this update, so it stays on for Kiro CLI, OpenCode and your custom agents. Claude Code, Codex, Gemini CLI and Antigravity CLI use their own Mode menu instead. Turn it off in Settings › Permissions, or from the Auto-allow chip.",
	"notices.globalAutoAllowMigrated": "[Agent Console] Auto-allow is now one setting for Kiro CLI, OpenCode and your custom agents. It was on before, so it's on for all of them, Kiro CLI included. Turn it off in Settings › Permissions, or from the Auto-allow chip.",
	"chat.permission.kiroHint.askRule": "Kiro asks because your Kiro agent's config says to ask for this. Auto-allow doesn't answer these.",
	"chat.permission.kiroHint.protectedPath": "Kiro asks before its own tools change its config files. Auto-allow doesn't answer these.",
	"chat.permission.kiroHint.spawn": "Kiro asks before each helper starts.",
	"chat.permission.kiroHint.notSaveable": "Kiro asks because it can't save a rule for this command.",
	"chat.permission.kiroHint.kiroOwn": "Kiro asks for this by its own rule.",
	"chat.permission.kiroHint.noRule": "Kiro asks because no rule in your Kiro agent allows this tool.",
	"chat.permission.kiroHint.turnOnAutoAllow": "To stop asking, turn on Auto-allow permissions in Settings.",
	"chat.permission.kiroHint.orTurnOnAutoAllow": "Or turn on Auto-allow permissions in Settings.",
	"chat.permission.kiroHint.noAllowOnce": "Auto-allow answers only with a one-time allow, which this request doesn't offer.",
	"chat.kiroUpdateTip.title": "This chat runs on Kiro CLI V2",
	"chat.kiroUpdateTip.body": "Your Kiro CLI doesn't have the V3 engine, so {agent} runs on V2 here. Run {command} to get V3:",
	"chat.kiroUpdateTip.benefitAgents": "Agents built for V3 load the way they're set up.",
	"chat.kiroUpdateTip.benefitHooks": "Your agent's hooks run in these chats.",
	"chat.kiroUpdateTip.benefitMcp": "MCP servers that need sign-in ask you right in the chat.",
	"chat.kiroUpdateTip.benefitNewChat": "A new chat in the same tab starts without restarting Kiro, and Rename with AI works.",
	"chat.kiroUpdateTip.benefitAlwaysAllow": "Always allow can remember your choice for this vault.",
	"chat.kiroUpdateTip.dismiss": "Got it",
	"chat.mcpFailures.title": "MCP servers that didn't connect: {names}",
	"chat.mcpFailures.details": "Details",
	"chat.mcpFailures.dismiss": "Dismiss",
	"chat.sharedLinks.none": "No shared links yet",
	"chat.sharedLinks.count": "Shared links ({count})",
	"chat.sharedLinks.countWithNew": "Shared links ({count}, {new} new)",
	"chat.sessionGone.body": "This session is no longer on {agent}.",
	"chat.sessionGone.close": "Close",
	"chat.lossyFallback.title": "Session restored from history",
	"chat.lossyFallback.body":
		"The original session was no longer available on the agent. I'm working from a transcript of your previous conversation, but I don't have access to the original session's internal state or any reasoning from before. Some tool outputs may also have been truncated.",
	"chat.lossyFallback.engineChanged.title": "Started a new session",
	"chat.lossyFallback.engineChanged.body":
		"This chat ran on the Kiro V3 engine. This agent now uses V2, which can't open V3 chats, so I'm continuing from a transcript of your conversation.",
	"chat.lossyFallback.engineChangedOldCli.body": "This chat ran on the Kiro V3 engine. This Kiro CLI doesn't have V3, so I'm continuing from a transcript of your conversation. Run kiro-cli update to use V3.",
	"chat.historyBanner.notStored":
		"History for this tab is not stored locally.",
	"chat.historyBanner.reloading": "Reloading…",
	"chat.historyBanner.reloadFromAgent": "Reload from agent",
	"chat.notifications.permissionBody": "{agent} is requesting permission.",
	// ---- Phase 3: boot registration labels (fill notices.partialLoad {parts}) ----
	"notices.bootPartHoverPreview": "note hover preview",
	"notices.bootPartRibbon": "ribbon button",
	"notices.bootPartCommands": "commands",
	"notices.bootPartUriHandler": "link handler",
	"notices.bootPartSettingsTab": "settings tab",
	// ---- Phase 3 addendum: notification body, pickers, errors, installer ----
	"chat.notifications.responseComplete": "{agent} · response complete",
	"chat.picker.navigate": "navigate",
	"chat.picker.addToContext": "add to context",
	"chat.picker.dismiss": "dismiss",
	"chat.picker.run": "run",
	"chat.picker.create": "create",
	"chat.picker.newTab": "new tab",
	"chat.picker.switch": "switch",
	"chat.picker.insert": "insert",
	"chat.picker.opensInNewTab": "opens in a new tab",
	"chat.picker.usesSelection": "uses your selected text",
	"chat.folderPicker.selectDirectory": "Select directory",
	"chat.acpErrors.titleProtocol": "Protocol Error",
	"chat.acpErrors.titleInvalidRequest": "Invalid Request",
	"chat.acpErrors.titleMethodNotSupported": "Method Not Supported",
	"chat.acpErrors.titleInvalidParams": "Invalid Parameters",
	"chat.acpErrors.titleInternal": "Internal Error",
	"chat.acpErrors.titleAuthRequired": "Authentication Required",
	"chat.acpErrors.titleResourceNotFound": "Resource Not Found",
	"chat.acpErrors.titleAgent": "Agent Error",
	"chat.acpErrors.titleBusy": "Service Busy",
	"chat.acpErrors.unexpected": "An unexpected error occurred.",
	"chat.acpErrors.suggestTooLong":
		"The conversation is too long. Try using a compact command if available, or start a new chat.",
	"chat.acpErrors.suggestBusy":
		"The service is busy. Please wait a moment and try again.",
	"chat.acpErrors.suggestRestart": "Try restarting the agent session.",
	"chat.acpErrors.suggestCheckConfig":
		"Check your agent configuration in settings.",
	"chat.acpErrors.suggestTryAgainRestart":
		"Try again or restart the agent session.",
	"chat.acpErrors.suggestCheckAuth":
		"Check if you are logged in or if your API key is set correctly.",
	"chat.acpErrors.suggestCheckResource":
		"Check if the file or resource exists.",
	"chat.acpErrors.stderrApiKeyMissing":
		"The agent's API key may be missing. For custom agents, add the required API key (e.g., ANTHROPIC_API_KEY) in the agent's Environment Variables setting.",
	"chat.acpErrors.stderrAuth":
		"The agent reported an authentication error. Check that your API key or credentials are valid.",
	"chat.acpErrors.cantStartTitle": "Can't start {agent}",
	"chat.acpErrors.notInstalled":
		"{agent} doesn't look installed (couldn't run \"{command}\"). Install it, or open Settings to set its path.",
	"chat.acpErrors.startupErrorTitle": "Agent Startup Error",
	"chat.acpErrors.failedToStart": "Failed to start {agent}: {message}",
	"chat.acpErrors.checkAgentConfig":
		"Please check the agent configuration in settings.",
	"chat.acpErrors.pathHintWsl":
		'1. Verify the agent path: Use "which {command}" in your WSL terminal to find the correct path. 2. If the agent requires Node.js, also check that Node.js path is correctly set in General Settings (use "which node" to find it).',
	"chat.acpErrors.pathHintWin":
		'1. Verify the agent path: Use "where {command}" in Command Prompt to find the correct path. 2. If the agent requires Node.js, also check that Node.js path is correctly set in General Settings (use "where node" to find it).',
	"chat.acpErrors.pathHintUnix":
		'1. Verify the agent path: Use "which {command}" in Terminal to find the correct path. 2. If the agent requires Node.js, also check that Node.js path is correctly set in General Settings (use "which node" to find it).',
	"chat.acpErrors.cannotSendTitle": "Cannot Send Message",
	"chat.acpErrors.noActiveSession":
		"No active session. Please wait for connection.",
	"chat.acpErrors.sendFailedTitle": "Send Message Failed",
	"chat.acpErrors.sendFailed": "Failed to send message",
	"chat.acpErrors.permissionErrorTitle": "Permission Error",
	"chat.acpErrors.permissionRespondFailed":
		"Failed to respond to permission request: {message}",
	"chat.acpErrors.errorOccurred": "An error occurred",
	"chat.acpErrors.agentNotFoundTitle": "Agent Not Found",
	"chat.acpErrors.agentNotFound":
		'Agent with ID "{agentId}" not found in settings',
	"chat.acpErrors.checkYourAgentConfig":
		"Please check your agent configuration in settings.",
	"chat.acpErrors.agentStoppedWhileStarting": "{agent} stopped while the session was starting",
	"chat.acpErrors.sessionCreationFailedTitle": "Session Creation Failed",
	"chat.acpErrors.sessionCreationFailed":
		"Failed to create new session: {message}",
	"chat.acpErrors.checkConfigTryAgain":
		"Please check the agent configuration and try again.",
	"chat.acpErrors.kiroEngineUnsupportedTitle": "Kiro CLI needs an update",
	"chat.acpErrors.kiroEngineUnsupported":
		"This version of Kiro CLI doesn't support the V3 engine, so the chat couldn't start.",
	"chat.acpErrors.kiroOldCliFailedSuggestion": "Run kiro-cli update, then send your message again.",
	"chat.acpErrors.kiroEngineUnsupportedSuggestion":
		"Update Kiro CLI (kiro-cli update), or set {setting} to {option} in the settings for {agent}.",
	"chat.history.failedFetch": "Failed to fetch sessions: {message}",
	"chat.history.failedLoadMore": "Failed to load more sessions: {message}",
	"chat.history.failedRestore": "Failed to restore session: {message}",
	"chat.history.failedFork": "Failed to fork session: {message}",
	"chat.history.failedDelete": "Failed to delete session: {message}",
	"chat.history.failedUpdateTitle": "Failed to update title: {message}",
	"chat.installer.noNpm":
		"Couldn't find npm. Install Node.js (which includes npm), then try again — or copy the command and run it in your terminal.",
	"chat.installer.needsPermission":
		"This install needs a permission your account doesn't have here. Copy the command and run it in your terminal (you may need sudo).",
	"chat.installer.noNetwork":
		"Couldn't reach the network to install. Check your connection, then try again — or copy the command and run it in your terminal.",
	"chat.installer.didntFinish":
		"The install didn't finish. Copy the command and run it in your terminal to see the full error.",
	"chat.updateBanner.migrationTitle": "Package Migration Required",
	"chat.updateBanner.renamed":
		'"{old}" has been renamed to "{new}".\nRun the following in your terminal:',
	"chat.updateBanner.updateTitle": "Agent Update Available",
	"chat.updateBanner.updateAvailable":
		"{package}: {current} → {latest}.\nRun the following in your terminal:",
	// "What's new" card (I300)
	"chat.whatsNew.heading": "What's new in Agent Console",
	"chat.whatsNew.verticalTabs.title": "Vertical tabs",
	"chat.whatsNew.verticalTabs.body":
		"See every chat's status at a glance in a narrow column on the right. Drag it wider to see names.",
	"chat.whatsNew.tryVerticalTabs": "Try vertical tabs",
	"chat.whatsNew.switchBackToTopTabs": "Switch back to top tabs",
	"chat.whatsNew.helpers.title": "Helper sessions",
	"chat.whatsNew.helpers.body":
		"Make one chat the coordinator: it can hand parts of a job to helpers and get the results back (Kiro CLI, Claude Code and Codex).",
	"chat.whatsNew.tabList.title": "Tab list",
	"chat.whatsNew.tabList.body":
		"Lost a chat among a dozen tabs? Type part of its name, folder or agent to find it, or sort the list by last activity, status or title.",
	"chat.whatsNew.showTabList": "Show tab list",
	"chat.whatsNew.docs.helperSessions": "Helper Sessions",
	"chat.whatsNew.docs.tabbedSessions": "Tabbed Sessions",
	"chat.whatsNew.docsTooltip": "Open {page} in the docs",
	"chat.whatsNew.releaseNotes": "Release notes",
	"chat.whatsNew.dismiss": "Dismiss",
	"helperSessions.unknownSessionAsks": "Session {id} wants to: {title}",
	"helperSessions.unknownSessionAsksNoTitle": "Session {id} asks for approval",
	"helperSessions.helperAsks": "Helper {title} wants to: {tool}",
	"helperSessions.helperRequestMoved":
		"Helper {title} asked to: {tool}. This request moved to another chat's tab.",
	"chat.toolCall.openHelper": "Open helper",
	"chat.toolCall.openHelperNamed": "Open helper {title}",
	"chat.toolCall.spawnTask": "Start a helper session with this task:",
	"chat.toolCall.spawnAgent": "Agent: {agent}",
	"chat.toolCall.spawnModel": "Model: {model}",
	"chat.messages.helperLimitRejected_one":
		"Kiro asked to start another helper. 1 helper is working or starting, the limit set in Settings.",
	"chat.messages.helperLimitRejected_other":
		"Kiro asked to start another helper. {count} helpers are working or starting, the limit set in Settings.",
	"chat.messages.helperUnasked_one":
		"Kiro started a helper without asking. 1 helper is working or starting.",
	"chat.messages.helperUnasked_other":
		"Kiro started a helper without asking. {count} helpers are working or starting.",
	"chat.toolCall.runsInHelper": "Runs in helper {title}",
	"chat.toolCall.targetIsChatIdNamed": "This is the chat ID of {title}. Kiro's session tools need its session ID:",
	"chat.toolCall.targetIsChatId": "This is a chat ID. Kiro's session tools need its session ID:",
	"chat.toolCall.targetUnknown": "No saved chat in this vault has this ID.",
	"chat.toolCall.answer.allowed": "Allowed",
	"chat.toolCall.answer.alwaysAllowed": "Always allowed",
	"chat.toolCall.answer.denied": "Denied",
	"chat.toolCall.answer.cancelled": "Canceled",
	"notices.helperNotSaved":
		"[Agent Console] That helper's chat isn't saved on this computer, so it can't open here.",
	"chat.helperTray.label": "Helpers",
	"chat.helperTray.working": "{count} working",
	"chat.helperTray.needApproval_one": "1 needs approval",
	"chat.helperTray.needApproval_other": "{count} need approval",
	"chat.helperTray.noneWorking": "none working",
	"chat.helperTray.state.approval": "Needs approval",
	"chat.helperTray.state.working": "Working",
	"chat.helperTray.state.done": "Done",
	"chat.helperTray.state.stopped": "Stopped",
	"chat.helperTray.state.error": "Error",
	"chat.helperTray.state.output_limit": "Hit output limit",
	"chat.helperTray.state.step_limit": "Hit step limit",
	"chat.helperTray.state.refused": "Refused",
	"chat.helperTray.state.ended": "Ended",
	"chat.helperTray.state.no_turn": "No turn yet",
	"chat.helperTray.state.not_running": "Not running here",
	"chat.helperTray.state.unknown": "State unknown",
	"chat.helperTray.state.idle": "Idle",
	"chat.helperTray.notRunningTooltip": "This chat's Kiro process doesn't run this helper. Open it to see what it did.",
	"chat.helperTray.clear": "Clear",
	"chat.helperTray.clearNamed": "Clear {title}",
	"chat.helperTray.stop": "Stop",
	"chat.helperTray.stopNamed": "Stop {title}",
	"chat.helperTray.review": "Review",
	"chat.helperTray.reviewNamed": "Review {title}",
	"chat.helperSessions.defaultLabel": "Helper of {parent}",
	"chat.helperSessions.startedBy": "Started by {parent}",
	"chat.helperSessions.sameFolder":
		"Works in the same folder and can edit the same files.",
	"chat.helperSessions.reportedStatus": "Status the agent reported: {status}",
	"chat.helperSessions.role": "Agent type: {role}",
	"chat.helperSessions.waitingInParent": "Waiting for your approval in {parent}",
	"chat.messages.sessionWorkingHere": "Session {name} is working in this tab's Kiro process.",
	"chat.messages.sessionWasWorkingHere": "Session {name} was working in this tab's Kiro process.",
	"chat.messages.sessionWorkingStopped": "Session {name} stopped.",
	"chat.messages.sessionWorkingFinished": "Session {name} finished its turn.",
	"chat.messages.sessionWorkingEnded": "Session {name} ended its turn.",
	"chat.messages.sessionWorkingError": "Session {name} stopped with an error.",
	"chat.messages.sessionWorkingProcessEnded":
		"Session {name} stopped when this tab's Kiro process ended.",
	"chat.messages.helperNoReply.endTurn": "{title} ended its turn without messaging you.",
	"chat.messages.helperNoReply.cancelled": "{title} stopped without messaging you.",
	"chat.messages.helperNoReply.maxTokens": "{title} hit its output limit without messaging you.",
	"chat.messages.helperNoReply.maxTurnRequests": "{title} hit its step limit without messaging you.",
	"chat.messages.helperNoReply.refusal": "{title} refused and ended its turn without messaging you.",
	"chat.messages.helperNoReply.error": "{title} ended its turn (error) without messaging you.",
	"chat.messages.nowRunsIn": "This chat now runs in {parent}'s Kiro process.",
	"chat.messages.helpersStoppedHere_one": "Stopped 1 helper session.",
	"chat.messages.helpersStoppedHere_other": "Stopped {count} helper sessions.",
	"chat.messages.helpersStopped_one":
		"Stopped 1 helper session because {parent}'s Kiro process loaded this session.",
	"chat.messages.helpersStopped_other":
		"Stopped {count} helper sessions because {parent}'s Kiro process loaded this session.",
	"notices.aiRenameHelperTab":
		"[Agent Console] Rename with AI isn't available in a helper tab.",
	"notices.aiRenameSubagentTab": "[Agent Console] Rename with AI isn't available in a sub-agent tab.",
	"notices.reloadSubagentTab": "[Agent Console] Sub-agent tabs can't reload. A sub-agent tab shows new work by itself while its parent chat runs it.",
	"notices.chatNotOpenInTab": "[Agent Console] That chat isn't open in a tab.",
	"chat.messages.helperParentStopped":
		"This helper's parent tab stopped its Kiro process. Send a message to continue here.",
	"chat.messages.helperProcessExited":
		"The Kiro process running this helper ended. Send a message to continue here.",
	"chat.messages.runsInStopped":
		"{parent}'s tab stopped the Kiro process this chat ran in. Send a message to continue here.",
	"chat.messages.runsInExited":
		"{parent}'s Kiro process, which this chat ran in, ended. Send a message to continue here.",
	"chat.messages.helperAttachFailed":
		"Couldn't open this helper. Its parent tab still runs it.",
	"chat.messages.helperQueueDropped":
		"{count} earlier updates from this helper weren't kept.",
	"chat.messages.chatQueueDropped":
		"{count} earlier updates from this turn weren't kept.",
	"chat.messages.actionStoppedStarted":
		"{action} stopped: this tab started running a helper session. Try it again.",
	"chat.messages.actionStoppedStopped":
		"{action} stopped: this tab stopped running a helper session. Try it again.",
	"chat.helperSessions.actionNewChat": "New chat",
	"chat.helperSessions.actionNewChatInDirectory": "New chat in directory",
	"chat.helperSessions.actionAgentSwitch": "Agent switch",
	"chat.helperSessions.actionReload": "Reload",
	"chat.helperSessions.actionHardReload": "Hard reload",
	"chat.helperSessions.hardReloadUnavailable":
		"Hard reload isn't available in a helper tab while its parent tab runs it.",
	"chat.helperSessions.hardReloadOpensNewTab":
		"In a helper tab, Shift-click opens a new tab instead.",
	"chat.helperSessions.forkUnavailable":
		"Fork session into a new tab – not available in a helper tab while its parent tab runs it.",
	"notices.hardReloadHelperTab":
		"[Agent Console] Hard reload isn't available in a helper tab while its parent tab runs it.",
	"modals.mcpAuth.linkExpiry":
		"Sign-in links expire after a while – if the page shows an error, restart the session to get a fresh one.",
} as const;
