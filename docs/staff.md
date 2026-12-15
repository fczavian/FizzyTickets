# Staff commands

Run these inside an active ticket. Management replies are private. Status changes, reminders and closure notices are visible in the channel. Category access is checked each time.

### `/ticket info`

Inspect current ticket details.

### `/ticket note`

Manage private staff notes.
Use add, list, edit and remove. Only authors may change their own notes. List shows three newest first per page. Up to 100 notes of 500 characters stay in MongoDB, including after channel deletion. Notes are never posted to the channel or included in AI context or transcripts.

### `/ticket status`

Set support progress independently of assignment.

### `/ticket timeline`

Show the latest eight lifecycle changes.

Set Waiting for Customer or Resolved to enable inactivity reminders and closure. The creator replying returns these states to Open and cancels a pending closure request. Explicit close requests have a separate deadline.

### `/ticket remind`

Schedule one follow up in minutes or use zero to cancel.

### `/ticket link`

Link another ticket for staff reference.

### `/ticket merge`

Close this duplicate into another ticket without copying private content.

## A typical support case

1. Claim the channel. Staff assignment and workflow stage are independent. Transfer moves responsibility to another eligible staff member. Move changes category access and may release an ineligible handler.
2. Choose In Progress, Escalated or On Hold. Use a private note for internal context. A guest can see the existing Discord conversation. Check that history before adding anyone.
3. When a reply is required, choose Waiting for Customer. If staff have resolved the issue, choose Resolved. Inactivity closure applies only to these two stages. An owner message restores Open. Choosing On Hold suppresses ordinary inactivity and first response alerts, but does not move the original creation timestamp or cancel an explicit close request.
4. Use /ticket close-request for explicit confirmation. Owners may decline or reply. With the default setting the request expires after 24 hours. Use /ticket close to close immediately. A customer can also close their own ticket.
5. Verify the closure footer before deleting a channel. A failed DM may mean private messages are disabled. The Transcript button offers a manual download. The owner or staff can reopen an eligible ticket. A staff member must explicitly confirm deletion within 30 seconds.

## Timers and assignments

Use /ticket remind minutes:60 for one follow up. Delivery occurs on a monitor tick, so allow for the check interval. A replacement overwrites the pending timer. Zero cancels. Delivery failure can trigger a later retry. Manual reminders mention their scheduler publicly.

SLA targets measure the first staff message from creation. Claiming and bot messages do not count. Old records without a first staff timestamp can trigger alerts after enabling SLA. Set an escalation role with /setup and give it access before testing. Separate response reminders track unanswered owner messages even after a first reply. An unclaimed ticket receives a channel notice.

## Duplicates and ratings

Link records a one way reference. Merge closes the current ticket and adds a reference to the destination. Both must be active in the same server with matching owners, guest lists and categories. The caller must support both. A second operation can fail after linking, so inspect both tickets after a partial error. Messages and private notes remain separate.

When ratings are enabled the owner can choose one to five stars on a manual closure, then use /ticket feedback for one private comment of up to 500 characters. The default window is 48 hours. Staff can read the current rating and feedback through /ticket info while closed. A later closure clears the previous score.

## Reading analytics

Use /ticket-stats with optional view and days. Staff assigned only to individual categories do not receive global reports by default. The period selects creation dates. Average resolution measures creation through latest closure, including holds. Missing timestamps are excluded. The staff view attributes closed tickets to the final assignee. The ratings average uses scored closed records. SLA compliance uses current targets and recorded first replies. A reopened ticket is counted once even if it reopened several times. AI handoffs include staff taking over active AI intake.
