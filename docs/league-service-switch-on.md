# League Service Switch-On

This change points five organizer tools in the live app at the authenticated
league service on Cloud Run: field editing, field removal, team removal,
account access changes and adding a single game. Adding a game through the
service checks for double bookings inside one database transaction, instead of
only in the browser. Parent invitation acceptance already uses the service.
The service code for all six routes is in `server/reminder-http.mjs`. The
database rules already deny direct field updates and removals, team removal and
role changes, so these tools show as disabled in the live app until this change
ships.

Game reminders, cancellation and reschedule notices, and automatic scoring stay
off. They have their own release gates in `notification-delivery.md` and
`automatic-scoring.md`.

All addresses live in `league-service.mjs`. To turn a tool off again, set its
entry in `LIVE_FEATURES` to `false` and release. The app then shows the tool as
disabled, as it did before.

## Before merging (operator, read-only first)

1. **Confirm the running service revision.** In Cloud Run, record the current
   revision and image digest for `recseason-api` in `us-central1`. Confirm the
   image was built from a commit at or after `38aeb77` (game creation), which
   also includes account access (`7c9fb3a`) and field updates (`cfff4d4`). If it
   is older, build and deploy the reviewed
   commit first, following `api-deployment.md` steps 3 to 5.
2. **Check the routes without signing in.** From a terminal, send a POST with no
   token to each route and expect `401`, then an `OPTIONS` preflight with
   `Origin: https://cbosse.github.io` and expect the origin echoed back:
   `/api/fields/update`, `/api/fields/delete`, `/api/teams/delete`,
   `/api/accounts/access`, `/api/games/create`. A `404` means the revision is too old.
3. **Save the live rules.** Run `node scripts/audit-production.mjs`. It writes a
   rules snapshot under `.tools/production-audit` for rollback and reports
   reference problems. Stop if it reports issues in fields, teams or users.
4. **Deploy the candidate rules if they differ.** Compare the snapshot with
   `firestore.rules`. If they differ, deploy with
   `firebase deploy --project bosse-testing --config firebase.production.json --only firestore:rules --non-interactive`
   and run the audit again to confirm the release.
5. **Take an encrypted backup** with `npm run backup:production` (see README).

## Merge and verify

6. Merge. The Pages workflow runs the full test suite, deploys, and verifies the
   live release files against the build.
7. Signed in as the site admin, with test records created for this check (not
   pilot data): two test teams, a spare empty test team and two test fields.
   - edit one test field's hours and save, then reload and confirm;
   - add one game between the two test teams on that field, then try a second
     game for the same field and time and confirm it is refused as a conflict;
   - remove the other, unused test field;
   - remove the spare empty test team;
   - change a test account's role, reload, and confirm the new access.
   Then repeat one edit on a phone. Leave the test game and its teams for later
   cleanup, since removal refuses teams and fields that games still use.
8. Confirm a player account still cannot see the organizer tools.

## Rollback

- Client: revert this change or set the tool's `LIVE_FEATURES` entry to `false`
  and release. Nothing in the database depends on the client switch.
- Service: route traffic back to the revision recorded in step 1.
- Rules: redeploy the snapshot saved in step 3 only if the candidate rules
  caused the problem. Do not reopen direct writes as a workaround.
