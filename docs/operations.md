# Operating FizzyTickets

## First installation

1. Use Node 24 and MongoDB 8. For a local development database run the following once.

   ```sh
   docker volume create fizzydata
   docker run -d --name fizzy-mongo -p 127.0.0.1:27017:27017 -v fizzydata:/data/db mongo:8.0
   docker exec fizzy-mongo mongosh --quiet --eval 'db.runCommand({ping:1})'
   ```

   Wait for an ok value of 1. Use `docker start fizzy-mongo` on subsequent boots. This loopback example is for development. Use authenticated MongoDB with restricted access and backups for live data.
2. Create a separate test application in the Discord Developer Portal. Under Bot enable Server Members and Message Content. Invite using the bot and applications.commands scopes.
3. Grant View Channel, Read Message History, Send Messages, Embed Links, Attach Files, Manage Channels, Manage Roles and Manage Messages. Put the bot role above the roles it manages. Keep the transcript log channel private. Check parent category overrides and role hierarchy separately.
4. From the repository root run `npm ci`. If using YAML, copy the example only on first install. Inject DISCORD_TOKEN and DEV_GUILD_ID using your host. Plain .env files are not loaded automatically.
5. Run `npm start` or `npm run dev`. Confirm MongoDB connectivity, command loading, Discord login, registration and monitor startup separately. A logged in client can still have a registration error.

## Configure a server

Run `/settings check` in the intended channels. Run `/setup` with an administrator account. Choose support and admin roles, staff mentions, a private log destination and a limit of 1 to 20 tickets. Discord administrators and members with Manage Server receive administrative access in application checks. Discord command permissions may additionally limit access.

Build up to 25 categories. Give each a distinct name, optional parent and up to five questions. Short answers permit 100 characters, paragraphs 1000. Up to five category roles replace global support when enabled. Leaving roles empty uses global support. The creator and guests retain access under their own overrides. Unsaved drafts expire after 15 minutes or restart.

Choose dropdown or buttons. Set a title, description and six digit hex color. Select a channel to deploy. Use a second account with ordinary member permissions to verify that unrelated users cannot see a test ticket. Repeat after changing staff roles.

## Maintain panels

Use `/category` without arguments for IDs. Examples use Discord option names.

```
/category id:billing limit:1 cooldown:120 priority:HIGH ai:False
/category id:billing greeting:Please omit card details. format:billing-{counter}
/category id:billing position:1
/panel preview
```

Position changes are separate from other edits. Channel names support {username}, {category} and the required {counter}. A zero category limit or cooldown removes that additional restriction. Global settings still apply.

Enable Developer Mode in Discord and copy the panel message ID. Use `/panel edit` with the ID and a comma separated list of category IDs to restrict a particular panel. A title and description can override server settings. Use * in a field to reset that override. Preview shows the server defaults. Refresh each deployed panel by message ID after edits. Remove deletes its message and registration. Existing tickets remain separate.

Export settings to download a private JSON file. Paste its contents into `/settings import json` to transfer ticket limits, staff mentions and panel styling only. Recreate role grants and categories manually on the destination server.

## Migration and rollback

Back up MongoDB and copy local configuration to protected storage. Stop the old process before starting the new one. Run npm ci and compare your settings with the new example. MongoDB adds indexes on startup. New fields are optional for old records. Missing historical response times and ratings cannot be reconstructed. Old tickets without a workflow need an explicit status before inactivity closure. Review pending close requests before restarting.

Run `/ai toggle enabled:True` only after reviewing the provider and exclusions. Existing consent is not inferred. Ratings, audit metadata, staff reminders and SLA alerts start disabled. Recheck panel overrides and logs. Use DEV_GUILD_ID for staging. Removing that variable switches registration to the global scope without removing previous guild overrides. To roll back, stop the bot, restore the prior code and dependencies, and restore the matching backup if required. Reconcile Discord channel changes manually.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Commands absent | Verify the application ID and invite scopes. Check registration logs, guild scope and command permissions. Global updates can take time. |
| Ticket creation fails | Check role order, selected parent, category IDs, channel capacity, user limits and logs for incomplete creation. |
| Unexpected visibility | Review member and role overrides immediately. Changes to settings do not rewrite every existing channel. |
| Missing reminders | Check the workflow, active requests, monitor interval and whether the customer already replied. |
| Missing transcript | Inspect the closure footer and upload limits. Keep the channel and retry the Transcript button before deleting it. |
| Provider unavailable | Check /ai status, /ai view, /ai usage and category settings. Use human support while investigating. |
| Database failure | Check the URI, network access and the ping result. Ensure the service account can read, write and build indexes. |
