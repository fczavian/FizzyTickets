# Staff commands

Run these inside an active ticket. Responses are private to the staff member. Category access is checked each time.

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
