# Configuration reference

Read [the YAML template](../config.yml.example) for a complete copyable configuration. All settings except the bot token have fallbacks. Start from the repository root. Restart after changing the file. YAML booleans are unquoted. Quote IDs, colors, text and URLs. Use positive integer durations unless zero is explicitly supported. Environment variables take precedence over YAML.

## Credentials and application settings

| YAML key | Environment variable | Type and default | Use |
| --- | --- | --- | --- |
| bot.token | DISCORD_TOKEN | Required string | Bot account token. Use a secret manager. |
| bot.clientId | CLIENT_ID | Optional string | Defaults to the connected application ID. |
| bot.devGuildId | DEV_GUILD_ID | Empty string | A test server ID scopes startup registration to that guild. Empty publishes global commands. |
| bot.mongoUri | MONGODB_URI | Connection string | Defaults to mongodb://127.0.0.1:27017/fizzytickets. Keep remote credentials private. |
| bot.embedColor | | #5865F2 | Six hex digits with leading # for primary embeds. |
| ai.baseUrl | FIZZYAI_BASE_URL | http://localhost:3000/v1 | OpenAI compatible endpoint. Use HTTPS for remote services. |
| ai.apiKey | FIZZYAI_API_KEY | Empty string | Required for AI. Never put it in a prompt. |
| ai.model | FIZZYAI_MODEL | fizzy-ai | Model identifier accepted by the configured provider. |
| | DEBUG | Off | Set to true temporarily for extra logs. |

## Presentation

The top level labels and emojis maps accept close, claim, unclaim, priority, members, transcript, reopen and delete. Use short text up to 80 characters and a single valid emoji for each button. Test custom emoji visibility in every server. Omitted entries use the built in English controls. Existing messages keep their original controls until refreshed.

```yaml
welcome: 'Welcome {user}. A support agent will reply here.'
closureReasons: ['Solved', 'Duplicate request', 'Customer withdrew request']
labels:
  claim: 'Take ticket'
emojis:
  claim: '🙋'
```

The welcome line allows 140 characters. Closure reasons are optional autocomplete suggestions of up to 100 characters each. The close command also accepts free text up to 500 characters.

## Features

All entries below start with `features.`. Each section has an `enabled` boolean. The second column shows its default. Per server values saved by the setup wizard persist in MongoDB.

| Section | Enabled | Additional keys and defaults |
| --- | --- | --- |
| claiming | true | allowStaffUnclaim true permits release. restrictToClaimerOnly false keeps other staff able to type. Discord administrators bypass channel restrictions. |
| perCategoryRoles | true | A category with selected roles uses them in place of global support. Admin access remains. |
| priority | true | defaultPriority MEDIUM is the fallback. LOW, MEDIUM, HIGH and URGENT are valid. A category priority takes precedence. |
| modals | true | requireSubject and requireDescription default true for the generic form. Custom questions each have their own required flag. |
| memberManagement | true | Enables adding and removing participants. Guests can see channel history. |
| reopen | true | reopenWindowMinutes 60 from the most recent closure. Requires an existing channel. |
| ticketLimits | true | maxOpenTicketsPerUser 3 is a fallback. The server limit normally comes from setup. Additional category limits apply. |
| blacklist | true | Administrators use /ticket-blacklist add, list and remove. Entries block creation and reopening. |
| cooldowns | true | defaultCooldownSeconds 15, range 0 through 3600. Zero disables the global delay. |
| snippets | true | maxPerGuild 50. Create and preview reusable responses with /snippet before staff use /ticket snippet. |
| transfer | true | Requires claiming. allowUnclaimedTransfer true lets staff assign open tickets. allowAnyStaffTransfer false restricts reassignment. |
| categoryMove | true | renameChannelOnMove false keeps the old name. pingNewCategoryRoles true allows staff notifications when server mentions are enabled. |
| closeRequest | true | autoCloseHours 24, zero waits indefinitely. allowStaffCancel true lets staff decline on the owner's behalf. |
| memberLeaveHandling | true | notifyOnCreatorLeave, unclaimOnStaffLeave and cleanupAddedUserOnLeave all default true. Requires Server Members intent. |
| inactivity | true | checkIntervalMinutes 10 controls all monitor scans. Use 1 through 59. warningHours 24 must precede autoCloseHours 48. Only Waiting for Customer and Resolved qualify. |
| ratings | false | hours 48 limits the owner's star rating and optional comment after a manual closure. |
| unclaimed | false | minutes 15 since creation. One notice per ticket, pinging current support roles if mentions are enabled. |
| reminders | false | minutes 30 after the latest unanswered owner message. An assignment allows a direct ping. |
| sla | false | minutes is a map with LOW 60, MEDIUM 30, HIGH 15 and URGENT 5. First reply targets use elapsed minutes since creation. |
| audit | false | Stores interaction metadata for approximately 30 days. See [privacy](privacy.md). |
| transcripts | true | saveToLogChannel and dmToUser true. saveImages false. maxBytes 8388608 limits upload size after rendering. filename defaults to transcript-{channel}.html and also supports {id}. |
| ai | true | Requires credentials and explicit server consent. See below. |

## AI limits

These keys are under `features.ai`. A call that times out still counts against the daily budget.

| Key | Default | Meaning |
| --- | --- | --- |
| dailyLimit | 100 | Attempts per server per UTC day. Zero blocks completions. |
| timeoutMs | 25000 | Deadline for one completion. |
| maxIntakeTurns | 8 | Intake turns before forced handoff. |
| maxHistoryMessages | 16 | Recent conversation window, maximum 95. |
| debounceMs | 1200 | Wait for a burst of messages to settle before requesting a reply. |
| allowImages | false | Send images from the latest user turn only when enabled. |
| allowTextFiles | false | Allow supported logs and text files. |
| maxImageAttachments | 3 | Image count per processed message. |
| maxImageBytes | 5242880 | Five MiB per image. |
| maxTextAttachmentBytes | 51200 | Fifty KiB per text file. |

For a human only server leave consent off. To disable AI across all servers set features.ai.enabled to false.
