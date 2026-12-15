# Development

Use Node 24 and MongoDB 8. Run commands from the repository root.

```sh
npm ci
npm run lint
npm run check
npm run test:integration
npm run test:coverage
```

The integration suite connects to loopback port 27017, creates random databases prefixed fizzy_test_ and drops only those databases on completion. Discord and AI requests are mocked. Use a development machine without production credentials. Run npm run format to apply Prettier.

## Change review

Keep each independent fix or feature in a short commit with a descriptive subject and no dashes. Include regression tests, changelog notes, documentation and any configuration changes. Preserve existing ticket records, automatic registration and opt in defaults. Cover missing roles, deleted channels, denied interactions, concurrent requests, restart behavior, feature flags and Discord payload limits.

## Manual release checks

Use a separate application and DEV_GUILD_ID. Check command registration, create panels in both modes and verify access from owner, guest, staff and unrelated member accounts. Test conflicting claims, an overdue ticket, a user replying during close requests, failed DMs, reopening, stale buttons, deletion cancellation and delivery of HTML. Check the private log destination. With an approved test provider, verify consent, provider failure and manual handoff. Test a restart with a pending reminder. Do not point a development process at production data.
