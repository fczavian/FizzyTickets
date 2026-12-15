# Data handling and AI

## Before enabling AI

1. Review the provider's retention, training and access terms. Announce the processing to members. Make a human only category for sensitive requests.
2. Configure the endpoint, model and credential privately. Test connectivity with `/ai status`. The provider health check expects a root health route and a versioned models route. Connectivity alone does not verify a completion.
3. Use `/category id:billing ai:False` for exclusions. Keep attachments off unless the provider is approved for those files.
4. Add only public reference material with `/ai knowledge add`. List returns IDs and previews for editing or removal. The maximum is 20 entries of 500 characters per server. For tone and escalation instructions use `/ai system-prompt`. Inspect with `/ai view` and reset with `/ai clear-prompt`.
5. Run `/ai toggle enabled:True` to allow intake on new tickets. Test with a harmless example and use Talk to a human to verify handoff. Disable using the same command with False. Previously dispatched requests cannot be recalled.

## What can leave Discord

The configured provider can receive the category, ticket number, priority, form responses, recent owner messages, selected bot replies, public knowledge and system prompt. Optional text files and images can contain private information. Pattern matching masks some credentials in text. It cannot guarantee removal of personal data or read and sanitize pixels.

Staff may use `/ai summarize`, `/ai suggest` and `/ai classify` on eligible active tickets. These use customer and bot context. Use `/ai rewrite` for a supplied draft. Review every result before sending. These commands reply privately and cannot assign staff, change status or issue refunds. Private notes remain separate. Never paste notes or passwords into a prompt.

`/ai usage` shows UTC attempts, including requests blocked by the daily limit. Hourly traffic is not a billing guarantee. Usage counters expire automatically. Failed automatic intake can hand off to human staff.

## Who sees what

* A ticket channel is visible to its creator, guests, configured support and admins. Review channel overwrites after changing roles. Guests can read earlier conversation.
* The ticket owner and authorized staff can request an HTML transcript. Closing can send it to the owner and the configured log channel. Restrict that channel. Files sent through Discord have independent lifetimes and cannot be recalled by deleting a ticket.
* Notes and feedback are stored in MongoDB. Staff notes are visible to current authorized ticket staff. A category move can change that audience. Notes are excluded from chat transcripts.
* Deleting a Discord channel retains the database record, including form content, feedback, participant IDs and notes. There is no automatic purge of those records. Set an appropriate retention period and backup policy with your database operator before rollout.
* Optional audit records include server, channel, actor, action and timestamp. They represent attempts and can include nonstaff interactions. They omit slash option values. MongoDB TTL cleanup runs asynchronously.

Rotate exposed credentials promptly. Contact the maintainer privately with redacted evidence. See [security](../SECURITY.md).
