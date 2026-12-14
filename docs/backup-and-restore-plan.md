# Backup and restore plan (pilot)

Status: plan only. Nothing in this document has been run against production.
Every command marked **operator** changes the live Google Cloud project
`bosse-testing` and waits for the owner's go-ahead. Scheduled backups and
point-in-time recovery are billed by Google Cloud; check the current
[Firestore pricing](https://cloud.google.com/firestore/pricing) before turning them on.

## Where things stand today

- Manual encrypted export: `npm run backup:production` (see README, "Backup and
  recovery"). Tested restore into the local emulator on September 26, 2026.
- Not in place: scheduled backups, point-in-time recovery (PITR), delete
  protection on the `recseason` database, and any backup of Firebase Auth users.
- Nothing runs on a schedule, so a bad write or a mistaken delete during the pilot
  could only be recovered to the last time someone ran the manual export.

## Targets for the pilot

| What | Target |
| --- | --- |
| Most data we can lose | About one day (daily scheduled backup) or minutes with PITR |
| Time to get a copy back | Same day, into a new database, then switch over |
| How long backups are kept | 14 weeks (the Firestore maximum for scheduled backups) |
| Restore drill | Once before the pilot starts, then once a month |

## 1. Turn on protection (operator, once)

Confirm the database and its location first (read-only):

```sh
gcloud firestore databases describe --database=recseason --project=bosse-testing
```

Then, after the go-ahead:

```sh
# Stop the database from being deleted by mistake.
gcloud firestore databases update --database=recseason --project=bosse-testing --delete-protection

# Daily backup kept for 14 weeks.
gcloud firestore backups schedules create --database=recseason --project=bosse-testing \
  --recurrence=daily --retention=14w

# Optional, recommended for the pilot: 7 days of point-in-time recovery.
gcloud firestore databases update --database=recseason --project=bosse-testing --enable-pitr
```

Check it took (read-only):

```sh
gcloud firestore backups schedules list --database=recseason --project=bosse-testing
gcloud firestore backups list --project=bosse-testing   # first backup appears within a day
```

To undo: `gcloud firestore backups schedules delete --database=recseason --backup-schedule=ID`,
`--no-delete-protection`, `--no-enable-pitr`.

## 2. Back up Firebase Auth users (operator, weekly during the pilot)

Firestore backups do not include sign-in accounts. Auth exports contain password
hashes, so never keep one unencrypted:

```sh
firebase auth:export .tools/backups/auth-YYYYMMDD.json --format=json --project bosse-testing
node scripts/encrypt-file.mjs .tools/backups/auth-YYYYMMDD.json
node scripts/decrypt-file-check.mjs .tools/backups/auth-YYYYMMDD.json.encrypted.json .tools/backups/auth-YYYYMMDD.json
# Only after "Matches the original file.":
rm .tools/backups/auth-YYYYMMDD.json
```

`RECSEASON_BACKUP_PASSPHRASE` must be set from the secret manager, exactly as for
`npm run backup:production`. `decrypt-file-check.mjs` decrypts in memory only and
never writes the plaintext back to disk. Store the encrypted file with the
Firestore exports, out of Git and shared folders.

## 3. Keep the manual export as a second copy

Run `npm run backup:production` before every risky change (rules deploy, league
service switch-on, bulk edits) and weekly during the pilot. It is independent of
Google Cloud backups, so it still helps if the project itself has a problem.

## 4. Restore (operator, only when needed)

A restore always goes into a **new** database. Never restore over `recseason`.

```sh
# Pick the backup (or use PITR below).
gcloud firestore backups list --project=bosse-testing

gcloud firestore databases restore --project=bosse-testing \
  --source-backup=projects/bosse-testing/locations/LOCATION/backups/BACKUP_ID \
  --destination-database=recseason-restore-YYYYMMDD
```

With PITR on, a copy from a point in the last 7 days can be made with
`gcloud firestore databases clone --source-database=projects/bosse-testing/databases/recseason --snapshot-time=TIME --destination-database=recseason-restore-YYYYMMDD`
(check `gcloud firestore databases clone --help` first; the command is newer).

Then:

1. Check the restored copy: count documents in each app collection and open a few
   teams, games and RSVPs. Compare with the last good manual export.
2. Deploy the same rules to the restored database before any app traffic.
3. Decide how to switch over. The app and league service read the database name
   `recseason`, so either copy the needed documents back into `recseason` with a
   reviewed script, or change the database name in `firebase-config.js` and the
   service configuration and release both together. Write down which, and why.
4. Keep the broken database untouched until the switch is verified, then delete it
   only on the owner's say-so.

## 5. Restore drill (before the pilot, then monthly)

1. Restore the newest scheduled backup into `recseason-drill-YYYYMMDD`.
2. Check counts against `recseason` and open a few records.
3. Run the local emulator restore of the newest manual export
   (`node scripts/restore-recovery.mjs <file>`) to confirm the passphrase still works.
4. Decrypt-check the newest Auth export.
5. Delete the drill database (operator) and note the date and result below.

| Date | Scheduled backup restored | Manual export restored | Auth export checked | Notes |
| --- | --- | --- | --- | --- |
| | | | | |

## Who does what

- Owner: approves each operator step, holds the passphrase in a secret manager,
  and makes the switch-over call during an incident.
- Anyone with project access can run the read-only checks above.
