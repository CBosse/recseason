# RecSeason

API packaging and production release gates are documented in
[API Deployment](docs/api-deployment.md). CI builds and smoke-tests the container;
it does not deploy a backend or change cloud permissions.

Recreational league management using a static JavaScript interface, Firebase
Authentication, and the named Firestore database `recseason`.

## Development and verification

Run `node scripts/build-site.mjs`, then `node scripts/serve-site.mjs` and open
http://127.0.0.1:8081. Firebase configuration lives in `firebase-config.js`.
Rebuild after source edits and reload the browser. The build places all modules
and styles under one content-hashed release directory so cached modules from
different releases cannot be mixed. The preview server sends `Cache-Control:
no-store` and serves only `dist`; set `PORT` to change its default 8081 port.
The application requires an appropriately configured Firebase project; a local
server alone does not provide an offline database.

Run `node --test tests/*.test.mjs` and `node --check app.js` before publishing.
The GitHub Pages workflow runs both checks before deployment.

For authorization tests, install Node 22, Java 21, and run `npm ci` followed by
`npm run test:rules`. Tests use the Firestore emulator at 127.0.0.1:8180 and the
non-production project ID `demo-recseason`. No Firebase login is needed. On this
workstation Java 21 is available under `.tools/java21`; set `JAVA_HOME` to its
JRE folder and prepend `$env:JAVA_HOME/bin` to PATH for the test command.

`firestore.rules` was deployed to the named production `recseason` database on
September 25, 2026, replacing expired test-mode rules that denied all client access.
`firebase.test.json` is emulator-only; never use it for production deployment.
Use `firebase deploy --project bosse-testing --config firebase.production.json
--only firestore:rules --non-interactive` for the named database only.
Before any future rollout, run `node scripts/audit-production.mjs`. It uses the
Firebase CLI login, reads production without changing it, saves deployed rules
under ignored `.tools/production-audit`, and reports schema/reference issues
without printing personal data. It depends on the pinned Firebase CLI internals.
The audit snapshot is a rules rollback reference, not a database backup.
Production role acceptance tests remain required before a live season.
GitHub Pages publishes only static application files, not dependencies or tests.
The initial tooling audit reports six moderate advisories in development-only
dependencies. Track updates to Firebase CLI and its transitive dependencies;
these packages are excluded from the published application.

## Local sample season

With Java 21 and Node 22 on PATH, run `npm run emulators` in one terminal. In a
second terminal run `npm run seed:local`, build and serve as above, then
open `http://127.0.0.1:8081/?emulator=1`. The query parameter is required; ordinary
URLs still use the configured production project. Emulator mode is restricted to
localhost and uses a separate Firebase app/auth session and the `demo-recseason`
project's named `recseason` database.

Sample accounts are `siteadmin@recseason.test`, `leaguemanager@recseason.test`,
`teammanager@recseason.test`, `captain@recseason.test`, `player@recseason.test`,
`parent@recseason.test`, `umpire@recseason.test`, and `scorekeeper@recseason.test`.
All use the local-only password `LocalDemo123!`. The seed includes two teams,
three players, a lit field, and a scheduled game with an umpire and scorekeeper.
These accounts exist only in the local Auth emulator. The seed refuses to
overwrite an existing sample season; stopping the emulators discards its data.

`npm run test:workflows` starts disposable Auth and Firestore emulators, seeds
the season, signs in real emulator accounts, verifies scoped rosters and RSVPs,
records a live and final score, and checks the resulting standings. It then
stops the emulators. Stop an interactive emulator session before running tests
because both use the same ports. This is SDK integration coverage, not browser
acceptance coverage or proof of production deployment.

## Current behavior

- Schedules prevent overlapping field and team bookings, including buffer time.
- Organizers can add and edit games, including field, teams, duration and umpire.
  Validation checks field hours, season dates, daylight for unlit fields, and
  field/team/umpire conflicts. Completed games retain their participating teams.
- Fields can be edited with weekday, opening-hour and lighting validation against
  existing scheduled/live games. Unlit fields require a ZIP code; scheduling
  skips slots when daylight cannot be verified. Field-edit preflight checks are
  coordinated with concurrent game creation through the shared schedule revision.
- Manually arranged games default to locked against regeneration. Locked and
  existing non-scheduled games reserve their time during generation.
- Retained games count toward their home-away matchup quota during regeneration.
  Cancelled games neither consume that quota nor block available time.
- Organizers can cancel scheduled games without deleting game or attendance
  history, then reschedule them through the game editor. Cancellation and result
  saves check the current game status in a transaction.
- Schedule publication uses a shared revision in a transaction, with a maximum
  of 499 combined game deletions/additions plus the revision write. Manual game
  saves, field creation/editing/removal, season settings, cancellation, clearing
  and regeneration use the same revision. Stale
  publications reject instead of overwriting another organizer's changes; all
  previously read game, field, team and season-setting documents are rechecked,
  including scoring status changes. Season settings cannot exclude active games
  or introduce buffer conflicts. Legacy games need explicit durations before the
  default duration can change.
  Larger changes are rejected without deleting data.
- Zero-capacity generation keeps the current schedule; incomplete schedules
  require confirmation.
- Final scores must be non-negative whole numbers. Result updates retain other
  game fields and fail if the game was deleted concurrently.
- Standings award three points for a win and one for a tie; ties in ranking use
  goal difference, goals scored, then team name. Invalid results are excluded.
- Account changes dispose database listeners and clear cached records.
- Participant dashboards follow linked teams/children; RSVP totals exclude
  archived players. Live games display live scores instead of RSVP prompts,
  and cancelled games are excluded from upcoming views. Dashboard records use
  the same validated results as the standings table.
- Upcoming-game and game-day boundaries use the device's local calendar date,
  not UTC midnight. Explicit league-timezone configuration is not implemented.
- Organizers and the assigned team manager can edit team/player metadata with
  stale-edit checks. Players can be archived/restored without deleting account
  links or attendance history. Archived players cannot submit new RSVPs under
  the deployed rules. Teams with roster/game history and fields with games are
  protected from removal in the UI. These removal checks are not yet serialized
  with concurrent organizer writes; database-level referential enforcement is
  still required.
- Private player and attendance queries are scoped to linked players/children
  or the manager's team; organizers can access league records. Visitors do not
  request private player or attendance data. Team-wide participant views need a
  separate contact-free roster projection before they can be exposed safely.
- Player creation, editing, and archiving now atomically synchronize a `teamRoster`
  record containing only name, jersey number, team, and archive status. Rules require
  both records to agree. Active captains may read only their team's projection,
  not teammates' private player records.
  Existing installations with players need projection backfill before these rules
  are deployed; older browser clients cannot make unsynchronized roster edits.
- Schedule rows offer team check-in for active captains, team managers, and
  organizers. Present/absent/unmarked attendance is separate from RSVPs. Saves
  validate the current roster, game schedule and attendance revision atomically;
  cancelled/completed games reject changes. Up to ten changed players can be saved
  at once. Reopen the dialog to review saved attendance or resolve a stale edit.
- Site admins can open a reminder draft from a scheduled game. Recipients are
  deduplicated linked players/parents, team managers and assigned officials.
  The preview reports players without a linked email and exports an editable
  `.eml` draft with Bcc recipients. No email is sent by RecSeason, and downloading
  never marks a reminder as delivered. Automatic delivery, preferences and a
  delivery log still need a sending service and server-side implementation.
- Game editors can assign a scorekeeper from registered scorekeeper accounts.
  Assigned scorekeepers and league organizers can save live totals, inning/half,
  balls, strikes, and outs, then finalize the result into the standings. Saves use
  transactions and score revisions to reject stale edits. The schedule displays
  live totals through its existing database subscription.

## Account setup

New accounts always start as players. To bootstrap a new deployment, the Firebase
project owner creates an account, then sets that account's `users/{uid}.role` to
`siteAdmin` in the named `recseason` database through Firebase Console. Existing
admin records continue to work. The app never chooses an administrator by counting
users. Other roles are assigned from the Admin Panel. Password recovery is available
on the sign-in screen.

This client change is not a substitute for deployed Firestore security rules.
Production role workflows still require validation before this app is ready for a
live season. The deployment audit found one existing admin profile; older profiles
without `linkedPlayerIds` are accepted as having no child links. The live anonymous
read check allows teams and denies players/users. Point-in-time recovery and deletion
protection are currently disabled; see the [backup and restore plan](docs/backup-and-restore-plan.md)
for scheduled backups, Auth exports and the restore drill.
Use a separate Firebase project for development and replace the public
client identifiers in `firebase-config.js` for that environment.

## Remaining work

### Backup and recovery

Pages deployment now verifies live release files against its own build checksums.
See [release verification and rollback](docs/release-verification.md) for the
read-only verification command, manifest trust requirements, and rollback procedure.

Run `npm run backup:production` with the Firebase CLI signed in and
`RECSEASON_BACKUP_PASSPHRASE` supplied by your secret manager in the process environment.
Use a strong, unique passphrase (at least 16 characters); never put it in command-line
arguments, source files, shell history, or Git. Store it separately from backups.
Losing it makes encrypted backups unrecoverable. No production backup is attempted
when the environment variable is missing.
The export reads the named production database only and writes an authenticated,
encrypted `.encrypted.json` file under ignored `.tools/backups`. It includes all
sixteen app collections, including score history, schedule events, notification jobs, request limits and league rule profiles, and retains raw
Firestore value types, and uses one `readTime` for every page for a consistent
snapshot. This follows the [Firestore list API](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/list).
The file contains private data. Keep it protected and out of Git, Pages, and shared
folders. New exports use AES-256-GCM with fresh random salt and nonce and a
scrypt-derived key (N=32768, r=8, p=1). The encrypted content also retains the
existing document checksum. Legacy plaintext backups remain readable but are not
automatically encrypted or deleted. File mode restrictions are not a substitute for
Windows folder ACLs. Keep this folder restricted to the backup operator.

With a fresh local Firestore emulator on port 8180 and
`FIRESTORE_EMULATOR_HOST=127.0.0.1:8180`, run
`node scripts/restore-recovery.mjs <backup-file>` with the same passphrase environment
variable to decrypt in memory and restore into the isolated
`demo-recseason` project's `recovery` database. The script refuses other endpoints,
nonempty app collections on a new restore, overwrites, invalid checksums, and
snapshots above 100,000 documents. Creates are split into batches of at most 400
documents and 4 MiB of document-write JSON. Each batch atomically advances a
`_recovery/checkpoint` record with its backup identity and completed document count.
The whole restore is not atomic: do not use the recovery database until verification
finishes and its checkpoint is complete. Keep other writers disconnected.
After an interruption, use `node scripts/restore-recovery.mjs <backup-file> --resume`.
Resume requires the same backup, verifies all previously restored documents, rejects
missing/changed/extra app data, and creates only the remaining documents. It never
adopts an existing database without its matching checkpoint. Completed restores can
also be reverified with `--resume` without rewriting data.
Encrypted input is authenticated before any database request. Files above 48 MiB
and encrypted plaintext above 32 MiB are rejected. No decrypted file is written.
`npm run test:recovery` tests encrypted synthetic data, a wrong passphrase before
restore, more than 800 documents, a lost commit response followed by CLI resume,
corrected scoring history, all seven notification states with receipts/leases/retry
metadata, and an overwrite attempt; it runs in CI. A five-document production export was successfully restored
and verified locally on September 26, 2026. Production was not modified.

This is an app-data recovery tool, not complete disaster recovery. Auth accounts,
storage files, indexes, rules and unknown collections/subcollections are not included.
Scheduled encrypted off-device backups, larger snapshots, retention policy, and an
operator-approved production restore procedure remain outstanding.
Notification jobs are restored verbatim into the isolated recovery database, which
the sending store refuses to open. Never resume sending from a historical snapshot
without provider reconciliation: a job pending at backup time may have been accepted
afterward. Earlier eleven/twelve-collection backups lack queue records and cannot
establish whether a notification was already sent. See the notification recovery
procedure in `docs/notification-delivery.md`.

### Feature gaps

Main navigation uses keyboard-operable buttons with a current-page indicator and
heading focus after activation. The mobile drawer has a close button, Escape handling,
focus wrapping, and inert background/closed navigation. Browser checks cover Tab,
Space/Enter activation, focus restoration, narrow layout, and desktop resize. This is
not a claim of a complete accessibility audit of every form and role journey.

Play-by-play must support organizer-configured league rules across competition
levels, rather than one fixed baseball/softball preset. Each game must retain its
rules version so later league edits cannot rewrite historical outcomes. Current
legacy score-state limits still match the existing Firestore schema. `league-rules.mjs`
now defines validated, revisioned profiles and independent per-game snapshots for
innings, count thresholds, starting counts, foul-at-limit policy, half-inning run
caps, mercy rules, time limits, ties and extra-inning runners. Stale profile changes
are rejected and scored legacy games cannot silently adopt a new profile. This is
the data contract. Firestore now validates organizer-only `ruleProfiles` writes,
requires the next revision, rejects stale saves and disallows deletion. Profiles
are public league configuration, not a place for private participant information,
and are included in encrypted backups. Organizers can create and edit profiles in
Settings, with validated optional limits and transactional conflict protection.
Browser checks cover persistence, invalid starting counts, concurrent edits and
the mobile editor. Firestore rules support an exact saved profile snapshot
at game creation or a one-time attachment to an unscored scheduled game. The snapshot
cannot be removed or replaced, and later profile edits do not invalidate ordinary
game updates. Security tests cover forged/stale snapshots, unauthorized attachment,
legacy scored games and preservation through scoring. This game-snapshot contract
and count-limit validation were deployed to the named production database on
October 9, 2026, with the deployed rules verified by the read-only audit.
Scoring-domain validation and recorded-state
replay now use the frozen profile's ball, strike and out thresholds; legacy games
keep their original limits. Firestore scoring rules enforce the same
thresholds. Regression tests cover thresholds from 1 through 12, malformed snapshots,
and custom counters across save/history/replay. The game editor now offers an explicit
profile selection for new or unscored scheduled games and displays the frozen revision
after attachment. Its save transaction checks the selected profile and game for
concurrent changes. The score editor uses the saved starting counts and counter limits.
Browser checks cover attachment, new-game creation, stale profile rejection, preservation
after a profile edit, custom-count scoring/replay and mobile layout. Generated games
remain on legacy scoring until individually assigned a profile. Automatic play
advancement, run/mercy/time-limit enforcement and event-derived replay are not
implemented yet.
Unsupported rule fields are rejected, not treated as implemented. The initial model
does not yet cover every possible league exception or timed-game ending procedure.

Signed-in accounts can opt out of email game notices in the account panel.
A bounded server-side queue drain and explicit one-shot send runner are implemented.
They select due work, honor retry delays, and reconcile abandoned leases without
resending uncertain messages. They are not deployed or scheduled; verified sender
configuration, production index readiness, queue recovery, and inbox acceptance
remain required before live sending. See `docs/notification-delivery.md`.
The server-only notification worker protocol now has tests for one-recipient jobs,
deduplication, concurrent claims, bounded retries, and uncertain delivery outcomes.
Its private Firestore store is now emulator-tested for durable claims and persisted
results. A Resend adapter is tested with synthetic HTTP responses, but no provider
credentials or production sender are configured and the app does not send mail.
The internal reminder service now derives recipients from current league data and
rechecks role, link, preference, and schedule changes before delivery. Its complete
queue-to-provider path is emulator-tested with synthetic HTTP responses. The verified
authentication endpoint and local reminder UI are implemented; production endpoint
deployment and app configuration remain required.
Cancellation enqueue and status endpoints now share that authenticated runtime.
They derive recipients from a currently cancelled game, honor the existing opt-out,
and deduplicate against its server document version. Reinstated or modified games
invalidate queued cancellation jobs; a later cancellation creates a distinct event.
Emulator tests cover verified tokens, revoked roles, rate limits, recipient-free status,
deduplication, opt-outs and repeated cancellations. The local app now offers explicit
cancellation queue confirmation on cancelled games and separate cancellation status
for every game. Browser checks cover duplicate-request confirmation, cancellation-only
totals and the mobile status dialog. Production actions remain hidden while the endpoint
is unconfigured. Automatic triggering and real delivery are not implemented or deployed yet.
Reschedule enqueue/status endpoints are implemented at `/api/game-reschedules`
and `/api/game-reschedules/status`. They require a current schedule-change record,
show old and new arrangements, and include active participants and managers from
all teams in the recorded event history plus current and previously assigned officials.
Emulator tests cover authentication, throttling, deduplication, opt-outs, status
privacy, and stale-job suppression with a synthetic transport. The local editor now
publishes the game and immutable event atomically, with explicit reschedule queue
confirmation and status controls. Production remains disabled pending the coordinated
API/rules release. Missing or inconsistent event history blocks
queueing. History scans are bounded at 1,000 events and 30 distinct teams per game;
larger histories fail closed rather than silently dropping recipients. Participant
membership and account roles are evaluated at send time, not snapshotted permanently.
See [notification delivery](docs/notification-delivery.md) for the integration contract
and remaining deployment requirements.
The setting persists in the profile and is honored by reminder draft recipient
selection, including assigned staff and duplicate/shared email addresses. Legacy
accounts default to enabled. This does not send mail or revoke already downloaded
drafts; administrators must regenerate a draft after preferences change. Invitation
and schedule-change delivery preferences are not implemented yet.

Field creation and updates now enforce the editor's schema at the database boundary:
bounded nonblank names, valid same-day opening hours, unique valid weekdays, boolean
lighting, and ZIP codes for unlit fields. Unknown properties are rejected. The production
preflight checks existing field compatibility. Candidate rules deny all direct field
updates and deletions; hours changes and removals go only through the league service
transactions, which check game references and bookings (emulator workflows cover both).
The live app needs the service switched on and the rules deployed before these work.
Season-setting writes also require valid calendar dates spanning at most 366 days,
integer durations of 1-1440 minutes, buffers of 0-1440 minutes, and 1-20 rounds.
These database checks complement, but do not replace, application checks that
existing games remain inside the season and do not conflict after settings change.
New game documents must start scheduled and unscored, reference two distinct
existing teams and an existing field, and contain valid dates, times, durations,
names, and allowed metadata only. Initial scoring state cannot bypass score history.
Once scoring starts, team IDs cannot be changed and the game cannot be deleted,
including cancelled games with score revisions or legacy numeric scores. Clear and
regeneration preserve scored games. New and changed umpire assignments require an
existing umpire record; scorekeeper assignments require a current scorekeeper
profile. Both can be cleared. Unchanged historical assignments remain editable even
after a role change; the production audit reports stale staff references.
Existing game edits validate changed dates, times, durations, team and field
references, names, lock flags, and status values; unknown changed fields are rejected.
Unchanged legacy fields do not block unrelated edits. Cancellation and rescheduling
are restricted to unscored games; live games can become final, and final results
remain final when corrected with an audit reason. Organizer scoring uses the same
inning, half, ball, strike, and out bounds as assigned scorekeepers. Reopening scored
games is not supported. Cross-game scheduling constraints are checked by the league
service for single-game creation (once switched on in the live app) and by the browser against a fresh schedule snapshot
for edits and publication; the schedule revision serializes those writes. Rules cannot
query other games, so an organizer who bypasses the browser could still double-book.
The production audit now counts double-booked games (`gamesDoubleBooked`) so this is
detected before and during a season.
An internal server team-removal transaction now rejects references from players,
roster projections, home/away games, linked users, invitations, RSVPs and attendance,
including archived/history records. Empty removal checks the organizer's current
role and both confirmation revisions, and advances schedule/roster revisions in
the same transaction. Emulator coverage includes no-partial-write rejection and
concurrent deletion/player creation. `POST /api/teams/delete` now accepts exactly
`teamId`, `expectedRosterRevision`, and `expectedScheduleRevision` with a verified
Bearer token and an independent durable 60-second throttle. Emulator HTTP tests
cover stale revisions, linked accounts, role revocation, and disabled Auth users.
The browser captures both revisions before opening an in-page confirmation and
uses this endpoint without a direct-write fallback. Candidate rules deny all direct
team deletions, including privileged batches that advance both revisions. The local
workflow races server removal against an authenticated roster write. Production
team removal is temporarily unavailable until the hosted endpoint is configured;
the candidate rules also still need deployment. Profiles cannot gain or
change links directly: creation is link-free, administrators may only edit names and
reminder settings, and links come from invitation acceptance or the account-access
service, which both validate them. Profiles written before these rules are checked by
the production audit (`profilesWithLinksThatDoNotFitRole`, with problem codes under
`profileLinkProblems`); fix any it reports through the account-access tool.
The authenticated emulator workflow verifies an atomic 12-team, 66-game, one-field
round-robin publication, exact persisted records, and complete rollback when the last
game references a missing field. It also checks that fixture games do not conflict.
This exercises the database transaction shape, not the browser's schedule-generation
journey. Larger leagues, multiple fields, and near-limit publications still need
capacity testing against rule document-access limits, not only the write-count limit.

Invitation domain validation and database rules are implemented and
emulator-tested. Only site admins may issue invitations, never for the site-admin
role. Acceptance requires a verified matching email and an atomic profile/invite
update; invitations expire within seven days and can be revoked. Manager links must
reference an existing team at creation and acceptance. Player/captain links must
reference an active player still on the invited team, and that team must exist.
Parent invites carry explicit unique child links. Parent acceptance now uses an
authenticated server transaction; the candidate rules deny direct client acceptance.
An internal Admin SDK transaction now checks up to 30 children and all their teams,
the current verified Auth email, and the issuing administrator's current role before
atomically accepting a parent invitation. Concurrent retries acknowledge an already
accepted invitation without overwriting a subsequently changed account role.
`npm run test:workflows` exercises this service against local Auth and Firestore,
including stale records on the last child and rejection without partial writes.
The local server exposes `POST /api/parent-invitations/accept` with a Bearer ID token
and exactly `{ "invitationId": "..." }`. It verifies token revocation, applies a
durable per-user 60-second acceptance throttle independent of notification requests,
and returns only acceptance status. HTTP tests cover real emulator tokens, spoofed
identity rejection, retries, and disabled accounts. The browser uses this endpoint
in local emulator mode without a direct-write fallback. A synthetic browser check
verified acceptance, account reload, and the linked-child dashboard. Client tests
cover account changes, unsafe endpoint addresses, uncertain responses, and throttling.
Production parent acceptance is temporarily unavailable in the app because the
production endpoint is not configured. The production rules still need the matching
deployment: release the backend, verify it, configure the client, and deploy these
rules to the named `recseason` database before claiming the production gap is closed.
Automated invitation delivery and authenticated production
acceptance testing remain outstanding. The Admin Panel now creates shareable invitation links,
shows status, and revokes pending invitations. Recipients open the link, sign in
or register with the invited email, request verification if needed, and accept.
Acceptance reloads the account with its assigned role and links. Created links
expire after six days (the rules cap is seven). Invitations are not automatically
emailed; admins share the displayed link. Test invitations in the local emulators
before sending real invitations.

Per-inning scoring now derives totals from saved inning entries. Earlier innings can
be corrected without rewinding the current inning; finalized-game corrections require
an organizer and a reason. Legacy totals stay visible as unallocated runs until a
scorer uses the inning editor's allocation option. Allocation transfers existing
runs to one inning without changing totals or the current inning, rejects excess
allocation and stale revisions, and records the before/after states in score history.
Finalized games require an organizer and a correction reason. Manual base occupancy and immutable score history are
implemented; automatic runner advancement and a replayable play-by-play log are not.
Score history now supports chronological recorded-state replay with previous/next
controls and a revision slider. Corrections remain separate events. Missing revisions,
state discontinuities, and disagreement with the displayed game produce visible warnings.
This replays saved score snapshots, not individual pitches or plays that were never entered.

Production admin and captain acceptance testing; replayable play logs; automatic reminders;
backup and restoration; larger schedule publication; browser acceptance tests;
and production configuration/verification remain outstanding. The test suite
covers domain logic, subscription handling, emulator authorization, and authenticated
emulator workflows, not signed-in production acceptance.
The standalone `tests/game-editor.html` fixture exercises the editor without
connecting to Firebase or writing live records. Game, field and season-setting
publications are serialized; team removal still needs coordinated referential
checks. Cancellation and rescheduling do not yet
notify participants. RSVPs now confirm a specific date, time, and field. After
rescheduling, old responses remain stored but are excluded from current totals
and the participant is prompted to reconfirm. Legacy responses without these
schedule fields also need reconfirmation. The matching rules are deployed;
stale-browser RSVP writes are rejected by those rules.

Reschedule notice groundwork: `schedule-history.mjs` builds a revisioned
`lastScheduleChange` containing only public before/after schedule fields, the
authenticated editor, and a server timestamp. Candidate Firestore rules verify
both snapshots against the same atomic game update and prevent removal or silent
staleness once a record exists. Every new change must atomically create an immutable
`scheduleEvents/{gameId}_{revision}` entry matching the game record. Events retain
official assignments as well as team and field arrangements, are organizer-readable,
and are included in encrypted backups. Legacy games may still be edited without a record
during rollout. The emulator-mode editor writes this field and its event in the
same publication transaction; production does not, because the candidate rules have
not been deployed. Deploy the reviewed rules before enabling production recording.
Reschedule queueing now requires a current verified change record;
do not infer an old schedule from a reminder or claim notices are delivered.

The `tests/live-scoring.html` fixture checks the score form with in-memory data.
Live scoring has emulator authorization and cross-account integration coverage;
signed-in production verification remains required before a live season.
