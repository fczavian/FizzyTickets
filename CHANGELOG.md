# FizzyTickets 2.0.0 release candidate 1
* **Add test infrastructure**. Run npm test from the checkout.
* **Lock dependencies**. Use npm ci for reproducible installs.
* **Guard ticket deletion**. Deletion and reopening compete for the same closed record. Channel deletion retains the database record for statistics.
* **Confirm ticket deletion**. Staff must confirm deletion privately within 30 seconds. Cancel or wait to keep the channel.
* **Restore reopened claims**. Reopened assignments retain claimed status and reset inactivity warnings.
* **Restore ticket members**. Reopening restores guest access and reports failed permission changes.
* **Bound welcome embeds**. The subject preview uses 120 characters. All five full answers remain visible.
* **Reject outdated categories**. Removed categories no longer route to general support.
* **Recover incomplete tickets**. Failed creation attempts clean up the new channel and record. Check logs if cleanup fails.
* **Handle Discord outages**. Permission and network errors leave ticket state untouched for the next monitor run.
* **Prevent overlapping monitors**. Each process waits for its previous scan to finish.
* **Guard automatic closures**. Activity or cancellation invalidates a pending monitor decision.
* **Retire stale controls**. Reopening removes old actions. Newer closure and request messages supersede previous controls.
* **Unify ticket forms**. Buttons and dropdowns use the same intake form and field limits.
* **Align category permissions**. Category roles replace global support roles for management just as they do for channel visibility.
* **Validate interaction access**. Ticket controls require the original channel. Submissions recheck staff or creator access. Transcripts are private to staff and owners.
* **Validate ticket guests**. Only server members can be added. Removal requires a guest entry and successful permission changes.
* **Restrict message mentions**. Pings require explicit recipients. Ticket creation still honors configured staff mentions.
* **Redact intake forms**. Initial ticket fields use the same redaction as chat. Do not submit credentials.
* **Require AI consent**. Use /ai toggle to grant explicit server consent, including after upgrade. Placeholder keys disable intake.
* **Control AI image uploads**. Set features.ai.allowImages to true to permit provider access. Disabled by default.
* **Control AI text uploads**. Set features.ai.allowTextFiles to true to permit provider access. Disabled by default.
* **Add ticket information**. Staff can run /ticket info inside an active ticket.
* **Add private notes**. Use /ticket note add, list, edit or remove. Only authors can modify notes.
* **Add support statuses**. Use /ticket status to set progress. Reopening resets progress. Closing remains a separate operation.
* **Add ticket timeline**. Use /ticket timeline to inspect recent changes. Each ticket keeps up to 100 entries.
* **Track human responses**. First and last human staff replies and the latest owner message are tracked separately. Bots are excluded.
* **Protect waiting customers**. Automatic inactivity closure is restricted to Waiting for Customer and Resolved tickets. Owner replies cancel pending close requests.
* **Schedule ticket reminders**. Use /ticket remind with 1 to 43200 minutes. Delivery occurs on the next monitor tick. A new timer replaces the previous one.
* **Monitor response targets**. Enable features.sla for a single first response reminder per ticket. Held tickets skip alerts. Targets measure elapsed minutes since creation.
* **Add ticket ratings**. Enable features.ratings for owner only stars after manual closure. Ratings expire in 48 hours by default. A new closure replaces the previous score.
* **Test ticket lifecycle**. Run npm run test:integration with local MongoDB. The test creates and drops its own random database.
* **Aggregate ticket statistics**. Private /ticket-stats uses database aggregation. Only assignments count toward staff totals.
* **Report average first reply**. Average first reply appears in /ticket-stats.
* **Report average rating**. Average rating appears in /ticket-stats.
* **Report sla alerts**. SLA alerts appears in /ticket-stats.
* **Report tickets ever reopened**. Tickets ever reopened appears in /ticket-stats.
* **Report ai escalations**. AI escalations appears in /ticket-stats.
* **Filter reporting periods**. Use /ticket-stats days:1 for the past day or days:30 for a rolling month. Filters use creation dates.
* **Expire wizard drafts**. Unused category drafts expire after 15 minutes.
* **Expand category roles**. Select up to five support roles for each category or leave empty to use global roles.
* **Validate category limits**. Avoid duplicate slugs and more than 25 choices on one panel.
* **Preview ticket panels**. Admins can inspect a disabled private panel with /panel preview.
* **Refresh ticket panels**. Use /panel refresh with the message ID of a panel deployed in this server.
* **Remove ticket panels**. Use /panel remove with the message ID of a panel deployed in this server.
* **Report transcript delivery**. The closure footer reports actual destinations. Verify delivery before deleting the ticket.
* **Control transcript images**. Set features.transcripts.saveImages to embed images. Linked images can expire.
* **Limit transcript size**. Oversized HTML retries without embedded images. Check features.transcripts.maxBytes before increasing the 8 MiB ceiling.
* **Queue transcript generation**. One HTML render runs at a time. Concurrent requests for the same channel share a result.
* **Customize transcript filenames**. Use {channel} and {id} in features.transcripts.filename. Unsafe characters are replaced.
* **Disclose AI intake**. Enabled servers display AI intake notices in the form and welcome message.
* **Offer human support**. Use Talk to a human immediately. Manual escalation skips a new provider summary request.
* **Bound AI requests**. Timeouts also cover reading response bodies. Provider errors omit raw response text.
* **Preserve category identity**. Renaming keeps IDs stable. New names must produce a unique ID and long previews are clipped.
* **Add category limits**. Run /category to list IDs. Set limit with /category id and limit. Server limits still apply.
* **Add category cooldowns**. Set /category cooldown in seconds. It applies alongside the server cooldown.
* **Customize category greetings**. Set /category greeting for up to 250 extra welcome characters.
* **Set category priority**. Use /category priority to choose the starting priority.
* **Customize channel names**. Set /category format using {counter} and optionally {username} and {category}.
* **Control category AI**. Use /category ai:False to exclude a category even when AI is enabled on the server.
* **Order ticket categories**. Set /category position separately from edits. Use /panel refresh to apply the order.
* **Add AI knowledge**. Use /ai knowledge add, edit, list and remove. Up to 20 public references of 500 characters are included in intake.
* **Summarize tickets privately**. Staff can use /ai summarize inside an opted in ticket. Administrative operations retain their runtime checks.
* **Add AI suggest**. Use /ai suggest for a private suggestion. Staff review output before sharing.
* **Add AI classify**. Use /ai classify for a private suggestion. Staff review output before sharing.
* **Add AI rewrite**. Use /ai rewrite for a private suggestion. Staff review output before sharing.
* **Limit AI requests**. features.ai.dailyLimit caps completion attempts per server each UTC day. Retries consume budget.
* **Report AI usage**. Administrators can check daily attempts with /ai usage.
* **Guard claim release**. A competing assignment or closure invalidates unclaim requests. Only the current handler or an administrator may release a claim.
* **Respect reopening restrictions**. Reopening observes blacklist and active ticket limits.
* **Notify transferred staff**. The new handler receives a direct mention on transfer.
* **Notify ticket owners**. The owner receives a mention when staff claim their ticket.
* **Link related tickets**. /ticket link stores a one way staff reference in /ticket info. It grants no channel access.
* **Consolidate duplicate tickets**. /ticket merge closes the duplicate and links it from the destination. Requires matching owner, category and guests. Conversations stay separate.
* **Collect private feedback**. After rating, the owner may use /ticket feedback once. Staff can see feedback via /ticket info while closed.
* **Escalate overdue tickets**. Choose /setup escalation with SLA enabled. Grant that role channel access separately. A missed first response alerts the role and sets Escalated.
* **Automate quality checks**. Development uses Node 24, ESLint and Prettier. CI runs syntax, unit and MongoDB checks on pushes and pull requests.
* **Export portable settings**. /settings export downloads panel preferences, ticket limit and staff mention settings. Server roles, content and secrets stay local.
* **Import portable settings**. Paste exported JSON into /settings import. Only the three exported preferences are accepted.
* **Check bot permissions**. Run /settings check in each panel or log channel before setup.
* **Index background queries**. MongoDB builds indexes for reporting, inactivity checks, first response targets and reminders on startup.
* **Cache ordinary channels**. Non ticket channels skip repeat database checks for 30 seconds. Creation and reopening invalidate the local entry.
* **Queue AI conversations**. Rapid replies wait for the previous AI turn instead of causing a lock error and early escalation.
* **Scope command cooldowns**. Rapid slash commands are debounced for 600 ms per user and server. Components use an independent 800 ms window.
* **Validate startup commands**. Duplicate or invalid commands stop startup before registration. The ready event still deploys commands automatically. Placeholder client IDs use the bot ID.
* **Improve shutdown handling**. A missing token now ends startup with exit code 1. Signals trigger shutdown once with a 15 second deadline.
* **Validate startup settings**. Validation checks timing relationships, colors, MongoDB schemes, feature flags and AI limits without exposing YAML text.
* **Redact sensitive logs**. Database connection strings and common authorization patterns are masked before logging.
* **Extract ticket creation**. Ticket creation logic lives in src/services/creationService.js behind the existing ticketService API.
* **Extract ticket assignment**. Ticket assignment logic lives in src/services/assignmentService.js behind the existing ticketService API.
* **Extract ticket member**. Ticket member logic lives in src/services/memberService.js behind the existing ticketService API.
* **Extract ticket lifecycle**. Ticket lifecycle logic lives in src/services/lifecycleService.js behind the existing ticketService API.
* **Extract ticket transfer**. Ticket transfer logic lives in src/services/transferService.js behind the existing ticketService API.
* **Extract AI client**. Provider requests, health checks and completion limits are in src/services/aiClient.js.
* **Extract AI conversations**. Prompt construction, redaction and customer attachments are isolated in src/services/conversation.js.
* **Fix AI fallback logging**. Image rejection can retry as text with a diagnostic log.
* **Exercise server commands**. Integration checks cover setup preferences, partial creation failure, ticket operations, AI budgets and reporting.
* **Serialize closure decisions**. Confirmation, expiration and refusal compete for the same request. Closure state and timer cleanup are saved together.
* **Report permission errors**. Closure identifies incomplete posting restrictions. Assignment and transfer errors include channel IDs in logs.
* **Retry transcript uploads**. Transient server failures receive one additional delivery attempt. Permission and size errors do not retry.
* **Recover failed reminders**. Follow ups use a ten minute retry lease. A newer scheduled reminder takes precedence.
* **Retry missed escalations**. Failed escalations become eligible again. A successful alert respects intervening workflow changes.
* **Correct AI escalation counts**. Claims count as AI handoffs only when intake was active.
* **Recheck AI consent**. Each completion attempt checks the server and category again. Authentication or quota failures no longer trigger image retries.
* **Customize button labels**. Set top level labels keys in config.yml and restart. See config.yml.example for supported controls.
* **Customize button emojis**. Set top level emojis keys in config.yml and restart. See config.yml.example for supported controls.
* **Suggest closure reasons**. Add up to 100 characters per entry in closureReasons. /ticket close suggests matching reasons and accepts free text.
* **Customize welcome text**. Set welcome to a message of up to 140 characters with an optional {user} mention.
* **Edit individual panels**. Use /panel edit with a message ID to customize the title, description and category list. Enter * to restore defaults. Overrides survive refresh.
* **Centralize staff access**. Channel creation uses the same role resolution as management. Role menus reject everyone. Each staff check shares one configuration read.
* **Record action attempts**. Opt in with features.audit.enabled for 30 days of MongoDB interaction metadata. Logs show attempted actions, not successful outcomes. No command arguments or note bodies are recorded.
* **Remind waiting staff**. Enable features.reminders for a single staff reminder when the latest owner message remains unanswered, even after a first response.
* **Refresh command help**. /help shows staff tools for the current category and the new administrative commands.
* **Check AI ticket state**. A moved or closed ticket invalidates queued requests before provider dispatch.
* **Test AI privacy gates**. Integration tests mock provider requests and verify denial, image fallback and category exclusion.
* **Test automatic registration**. Startup tests verify both registration routes using a mocked Discord REST client.
* **Stop incomplete category moves**. Permission errors stop category reassignment before the service records a successful move. Verify Discord overwrites before retrying.
* **Validate category parents**. Deleted category parents block creation until an administrator fixes the destination.
* **Coordinate ticket reopening**. Within a process, reopening now shares locks with ticket creation and deletion.
* **Coordinate guest changes**. Guest changes reload active state under the ticket lock before changing access.
* **Reject stale AI controls**. Manual handoff only applies to active intake sessions.
* **Measure reopening rate**. The report shows the percentage of selected tickets that reopened at least once.
* **Measure handler outcomes**. The top five assignees at closure show volume, mean lifetime and average rated score.
* **Measure category responses**. The ten busiest categories include average time to first staff message.
* **Measure response compliance**. First reply compliance uses current priority thresholds and tickets with a recorded staff reply only.
* **Focus analytics reports**. Select an optional view on /ticket-stats to focus on staff, categories, ratings, performance, SLA or AI.
* **Expand transcript metadata**. The staff receipt includes the channel name, last support status and reopen indicator.
* **Respect zero cooldown**. Global cooldown defaults to 15 seconds. Set zero to disable it independently of category cooldowns.
* **Document deployment and migration**. README and operator instructions cover automatic registration, installation, permissions, setup, staging and rollback.
* **Document configuration options**. See docs/configuration.md for examples, defaults, dependencies and units.
* **Document AI privacy**. Review the privacy guide before enabling provider access or audit recording.
* **Document security reporting**. See SECURITY.md for incident handling and private reporting.
* **Document release checks**. Contributor instructions cover CI, staging checks and test database isolation.
* **Document staff workflows**. Staff guide explains target timing, ownership, guest privacy, merging, feedback and statistics.
* **Cache monitor settings**. Monitor tasks reuse guild settings within a single scan. Permission decisions still consult current data.
* **Notify unassigned support**. Enable features.unclaimed to alert eligible support once when a ticket remains unassigned.
* **Test reminder concurrency**. Parallel MongoDB monitor scans must send a single unclaimed ticket notice.
* **Clarify shutdown logs**. Intentional database shutdown no longer logs an automatic reconnection warning.
* **Format updated modules**. Updated JavaScript files follow the shared Prettier settings.
* **Reject empty intake answers**. Required questions reject whitespace. Deleted categories return guidance before the form opens.
* **End intake on transfer**. Changing handler or category stops ongoing automatic intake. AI handoff roles respect the category roles switch.
* **Prepare release candidate**. Validate this candidate in a dedicated test server before rolling it out to users.
* **Draft Discord announcement**. A copy ready announcement is in docs/announcement.md. It is written for the period before rollout.
