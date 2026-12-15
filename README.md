<div align="center">

# 🎫 FizzyTickets
## Built & maintained by [FizzyStudio](https://fizzystudio.xyz).

**A modern, multi-guild Discord ticket system powered by Discord.js v14 and MongoDB.**

[![Node.js](https://img.shields.io/badge/Node.js-v24-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Discord.js](https://img.shields.io/badge/Discord.js-v14-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.js.org/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose%20v8-47A248?style=for-the-badge&logo=mongodb&logoColor=white)](https://mongoosejs.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](https://opensource.org/licenses/MIT)
[![Powered by](https://img.shields.io/badge/Powered%20By-FizzyStudio-blueviolet?style=for-the-badge)](https://github.com/)

<br/>

<a href="https://bliphost.com/r/fizzyt">
  <img src="https://img.shields.io/badge/🚀%20DEPLOY%20NOW-HOST%20WITH%20BLIPHOST-FF3D71?style=for-the-badge&labelColor=0B1220" alt="Deploy with BlipHost" width="420" />
</a>

<p align="center">
  <a href="#-key-features">Key Features</a> •
  <a href="#-interactive-setup-wizard">Setup Wizard</a> •
  <a href="#-quick-start">Quick Start</a> •
  <a href="#-slash-commands">Commands</a> •
  <a href="#-configuration">Configuration</a> •
  <a href="#-credits">Credits</a>
</p>

</div>

---

## Upgrade guide for the 2.0 release candidate

Start with the [operator guide](docs/operations.md), [settings reference](docs/configuration.md), [staff workflows](docs/staff.md), [AI and privacy](docs/privacy.md) and [change history](CHANGELOG.md). Read the migration section before restarting a live bot.

**Automatic slash command registration stays on every startup.** Staff should explicitly choose Waiting for Customer or Resolved before expecting inactivity closure. Administrators must opt in to AI again after upgrading.

## 🌟 Key Features

| Feature | Description |
| :--- | :--- |
| **Interactive `/setup` Wizard** | A visual 3-step control panel with buttons, menus, and modals. Set up the entire bot without typing arguments. |
| **Custom Question Builder** | Configure up to 5 custom modal questions per category with single-line (`SHORT`) and multi-line (`PARAGRAPH`) inputs. |
| **Interactive HTML Transcripts** | Full transcripts with messages, attachments, embeds, and avatars saved as interactive `.html` files. |
| **Concurrency & Anti-Spam** | Per-user mutex locks (`withLock`), atomic `$inc` counters, and an 800ms double-click debounce prevent race conditions. |
| **Per-Category Roles** | Assign dedicated support roles and parent Discord categories to each ticket option. |
| **Claim & Priority System** | Staff claim tickets with atomic locking, and adjust ticket urgency (`Low`, `Medium`, `High`, `Urgent`). |
| **Inactivity monitor** | Warn at 24 hours and close after 48 hours in Waiting for Customer or Resolved. Explicit closure requests follow their own timer. |
| **Granular Feature Toggles** | Turn claiming, transcripts, reopening, priorities, or limits on and off inside `config.yml`. |

---

## 🛠️ Interactive Setup Wizard (`/setup`)

FizzyTickets replaces dozens of confusing commands with a single 3-step setup wizard:

```
[ Step 1: Server Settings ]   -->   [ Step 2: Category Builder ]   -->   [ Step 3: Deployment ]
• Ticket Limits per User            • Add / Edit Categories              • Buttons or Dropdown Mode
• Staff Mention Toggle (ON/OFF)     • Up to 5 Custom Questions           • Custom Title, Description, Color
• Admin & Support Role Select       • Category Support Roles             • One-Click Send to Any Channel
• Log Channel Select                • Discord Parent Categories
```

### How to use the wizard:
1. Type `/setup` in Discord (Admin only).
2. **Step 1**: Set max open tickets, toggle staff mention pings, and select roles and log channels.
3. **Step 2**: Click **Add Category**, enter your Name/Emoji/Description, and configure up to 5 custom modal questions.
4. **Step 3**: Pick between colored Action Buttons or a Select Menu, and choose the target channel to deploy live.

---

## 🚀 Quick Start

### Prerequisites
- [Node.js](https://nodejs.org/) 24 for development and deployment
- [MongoDB](https://www.mongodb.com/) (Local instance or MongoDB Atlas URI)
- A Discord Bot Application with **Server Members Intent** and **Message Content Intent** enabled in the [Discord Developer Portal](https://discord.com/developers/applications).

### Installation

1. **Clone the repository**:
   ```bash
   git clone https://github.com/fczavian/FizzyTickets.git
   cd FizzyTickets
   ```

2. **Install dependencies**:
   ```bash
   npm ci
   ```

3. **Configure your bot**:
   Copy `config.yml.example` to `config.yml` if you do not already have a configuration. Prefer injecting `DISCORD_TOKEN` at runtime. Set `DEV_GUILD_ID` for a test server. Without it, startup replaces global commands for the application.
   ```yaml
   bot:
     token: "YOUR_DISCORD_BOT_TOKEN"
     clientId: "YOUR_CLIENT_ID"
     mongoUri: "mongodb://127.0.0.1:27017/fizzytickets"
     embedColor: "#5865F2"
   ```

4. **Verify codebase integrity**:
   ```bash
   npm test
   ```

5. **Start the bot**:
   ```bash
   npm start
   ```

---

## 📜 Slash Commands

### Administrator Commands
| Command | Description | Permission |
| :--- | :--- | :--- |
| `/category` | List category IDs or set order, naming, priority, greetings, AI and limits. | Administrator |
| `/panel preview`, `edit`, `refresh`, `remove` | Maintain individual published panels. | Administrator |
| `/settings check`, `export`, `import` | Check channel permissions and transfer panel preferences. | Administrator |
| `/ai knowledge`, `/ai usage` | Maintain public reference material and review daily usage. | Administrator |
| `/setup` | Launch the visual 3-step setup wizard (settings, categories, questions, panel deployment). | Administrator |
| `/ai system-prompt [prompt]` | Set the server's FizzyAI system prompt (inline up to 6000 chars or 4000-char modal). | Administrator |
| `/ai <view\|clear-prompt\|toggle\|status>` | Inspect prompt, toggle FizzyAI per server, or check FizzyAI connectivity. | Administrator |
| `/snippet <add\|edit\|remove\|list\|preview>` | Create and manage reusable canned response macros with placeholder variables. | Administrator |
| `/ticket-blacklist add <user> [reason]` | Block a user from creating support tickets. | Administrator |
| `/ticket-blacklist remove <user>` | Remove a user from the ticket blacklist. | Administrator |
| `/ticket-blacklist list` | Display all blacklisted users and reasons. | Administrator |

### Staff Commands (Inside Ticket Channels)
| Command | Description | Permission |
| :--- | :--- | :--- |
| `/ticket info`, `status`, `timeline` | Inspect the ticket or change its progress. | Support Staff |
| `/ticket note add`, `list`, `edit`, `remove` | Manage private notes. | Support Staff |
| `/ticket remind`, `link`, `merge` | Schedule a follow up or consolidate duplicates. | Support Staff |
| `/ai summarize`, `suggest`, `classify`, `rewrite` | Get a private draft in an opted in category. | Support Staff |
| `/ticket feedback` | Leave one comment after rating a closure. | Ticket owner |
| `/ticket claim` | Claim the current ticket for yourself. | Support Staff |
| `/ticket unclaim` | Release your claim so other staff can assist. | Support Staff |
| `/ticket transfer <staff>` | Transfer ticket ownership/claim to another staff member. | Staff / Admin |
| `/ticket move <category>` | Move the ticket to another category and update role permissions. | Support Staff |
| `/ticket snippet <name> [target]` | Send a saved canned response macro with variable substitution. | Support Staff |
| `/ticket priority <level>` | Change priority urgency (`Low`, `Medium`, `High`, `Urgent`). | Support Staff |
| `/ticket add <user>` | Add an extra user to the ticket channel. | Support Staff |
| `/ticket remove <user>` | Remove a user from the ticket channel. | Support Staff |
| `/ticket rename <name>` | Rename the ticket channel. | Support Staff |
| `/ticket close-request [reason]` | Ask the ticket creator to confirm closing (with optional auto-close). | Support Staff |
| `/ticket close [reason]` | Close the ticket and generate an interactive HTML transcript. | Staff / Creator |
| `/ticket-stats` | View server ticket performance metrics and analytics. | Support Staff |

### General Commands
| Command | Description | Permission |
| :--- | :--- | :--- |
| `/help` | View documentation and available commands. | Everyone |
| `/ping` | Check bot latency and websocket heartbeat. | Everyone |

---

## ⚙️ Configuration

Start from [config.yml.example](config.yml.example). See the [settings reference](docs/configuration.md) for defaults and overrides. Set secrets through the process environment. Never commit local configuration.

## Reliability and privacy

Run a single bot process per application. Ticket claims, closure decisions and rating submissions use conditional MongoDB writes. Cooldowns, wizard drafts and some locks are local to the process. Discord and MongoDB updates cannot share a transaction. Check channel permissions after errors and confirm transcript delivery before deletion.

## 👥 Credits

Developed and maintained with pride by **[FizzyStudio](https://github.com/fczavian)**.

---

## 📄 License

This project is licensed under the **MIT License**. See the [LICENSE](LICENSE) file for details.

## Development

Run `npm test` for regressions or `npm run check` for syntax and tests. See the [changelog](CHANGELOG.md) for upgrade notes.
