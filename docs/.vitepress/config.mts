import { defineConfig } from "vitepress";

export default defineConfig({
  title: "Agent Console",
  description:
    "Obsidian as your console for parallel agent work. Run multiple ACP-compatible agent sessions in tabs.",

  // GitHub Pages base path
  base: "/obsidian-agent-console/",

  // Show each page's last-updated date (per-page docs freshness signal)
  lastUpdated: true,

  head: [
    // Set before first paint so the homepage feature list hides closed details
    // without collapsing after hydration; without JavaScript they stay inline.
    ["script", {}, "document.documentElement.classList.add('js')"],
    ["link", { rel: "icon", type: "image/x-icon", href: "/obsidian-agent-console/favicon.ico" }],
    ["link", { rel: "icon", type: "image/png", sizes: "32x32", href: "/obsidian-agent-console/favicon-32x32.png" }],
    ["link", { rel: "icon", type: "image/png", sizes: "16x16", href: "/obsidian-agent-console/favicon-16x16.png" }],
    ["link", { rel: "apple-touch-icon", sizes: "180x180", href: "/obsidian-agent-console/apple-touch-icon.png" }],
    ["meta", { name: "og:type", content: "website" }],
    ["meta", { name: "og:title", content: "Agent Console for Obsidian" }],
    [
      "meta",
      {
        name: "og:description",
        content: "Your Obsidian console for parallel agent work",
      },
    ],
    [
      "meta",
      {
        name: "og:url",
        content: "https://donivatamazondotcom.github.io/obsidian-agent-console/",
      },
    ],
  ],

  themeConfig: {
    logo: "/images/logo.svg",
    nav: [
      { text: "Home", link: "/" },
      { text: "Getting Started", link: "/getting-started/" },
      { text: "Agent Setup", link: "/agent-setup/" },
      { text: "Usage", link: "/usage/" },
      { text: "GitHub", link: "https://github.com/donivatamazondotcom/obsidian-agent-console" },
    ],

    sidebar: [
      {
        text: "Introduction",
        items: [{ text: "What is Agent Console?", link: "/" }],
      },
      {
        text: "Getting Started",
        items: [
          { text: "Installation", link: "/getting-started/" },
          { text: "First Run", link: "/getting-started/first-run" },
          { text: "Quick Start", link: "/getting-started/quick-start" },
        ],
      },
      {
        text: "Agent Setup",
        items: [
          { text: "Overview", link: "/agent-setup/" },
          { text: "Kiro CLI", link: "/agent-setup/kiro-cli" },
          { text: "Claude Code", link: "/agent-setup/claude-code" },
          { text: "Codex", link: "/agent-setup/codex" },
          { text: "Gemini CLI", link: "/agent-setup/gemini-cli" },
          { text: "OpenCode", link: "/agent-setup/opencode" },
          { text: "Antigravity CLI", link: "/agent-setup/antigravity-cli" },
          { text: "Custom Agents", link: "/agent-setup/custom-agents" },
        ],
      },
      {
        text: "Usage",
        items: [
          { text: "Basic Usage", link: "/usage/" },
          { text: "Note Mentions", link: "/usage/mentions" },
          { text: "Context Strip", link: "/usage/context-strip" },
          { text: "Sending Images and Files", link: "/usage/sending-images" },
          { text: "Slash Commands", link: "/usage/slash-commands" },
          { text: "Quick Prompts", link: "/usage/quick-prompts" },
          { text: "Queueing & Steering", link: "/usage/queue-and-steering" },
          { text: "Times in the Chat", link: "/usage/chat-timestamps" },
          { text: "Mode Selection", link: "/usage/mode-selection" },
          { text: "Model Selection", link: "/usage/model-selection" },
          { text: "Effort Level Selection", link: "/usage/thought-level-selection" },
          { text: "Session History", link: "/usage/session-history" },
          { text: "Reloading a Session", link: "/usage/reload-session" },
          { text: "Switching Agents", link: "/usage/switching-agents" },
          { text: "Shared Links", link: "/usage/shared-links" },
          { text: "Working Directory", link: "/usage/working-directory" },
          { text: "Obsidian system prompt", link: "/usage/obsidian-context" },
          { text: "Clickable Choices", link: "/usage/interactive-buttons" },
          { text: "Tabbed Sessions", link: "/usage/tabbed-sessions" },
          { text: "Editing", link: "/usage/editing" },
          { text: "Chat Export", link: "/usage/chat-export" },
          { text: "Chat Links", link: "/usage/chat-links" },
          { text: "Commands & Hotkeys", link: "/usage/commands" },
          { text: "Importing Settings", link: "/usage/importing-settings" },
          { text: "Language", link: "/usage/language" },
          { text: "Context Files", link: "/usage/context-files" },
          { text: "MCP Tools", link: "/usage/mcp-tools" },
          { text: "Finding Other Kiro Sessions", link: "/usage/session-tools" },
          { text: "Helper Sessions", link: "/usage/helper-sessions" },
        ],
      },
      {
        text: "Help",
        items: [
          { text: "FAQ", link: "/help/faq" },
          { text: "Troubleshooting", link: "/help/troubleshooting" },
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "ACP Protocol Support", link: "/reference/acp-support" },
          { text: "Compared with Agent Client and Claudian", link: "/reference/comparison" },
          { text: "Built with Agent Console badge", link: "/reference/badge" },
        ],
      },
    ],

    socialLinks: [
      {
        icon: "github",
        link: "https://github.com/donivatamazondotcom/obsidian-agent-console",
      },
    ],

    footer: {
      message:
        '<a href="https://kiro.dev/cli/"><img src="/obsidian-agent-console/badges/built-with-kiro-cli.svg" alt="Built with Kiro CLI" class="ac-footer-badge"></a> ' +
        '<a href="/obsidian-agent-console/reference/badge"><img src="/obsidian-agent-console/badges/built-with-agent-console.svg" alt="Built with Agent Console" class="ac-footer-badge"></a><br>' +
        "Released under the Apache 2.0 License.",
      copyright: "Copyright © 2026-present Vinod Panicker. Original work © 2025 RAIT-09 (Apache-2.0).",
    },

    search: {
      provider: "local",
    },
  },
});
