# Problem reports

When a database call fails or a script error reaches the page in a signed-in session,
the app saves a short report so a site admin can see what went wrong without asking
the person for console output.

## What a report holds

`clientErrors/{uid}_{utcDay}_{slot}` with `uid`, `role`, `where` (`database`, `script`
or `promise`), `code`, `message`, `path`, `release` and a server `createdAt`.

- Messages are cut to 200 characters. Email addresses, long ids or tokens, and URL
  query strings or fragments are replaced before saving (`error-reports.mjs`).
- Connection drops and offline errors are not reported.
- Each session reports a given message once. Each account can save at most ten
  reports per UTC day; the database rules enforce this through the document id.

## Who sees them

Only site admins can read or delete reports. People who file them cannot read or edit
them. The Admin Panel shows the newest 30 and has a button to clear them.

## Switching on

Reports need the candidate `firestore.rules`. Until those are deployed, saving a report
is refused silently and the Admin Panel says that reports start after the rules deploy.

Reports are diagnostics, so they are not part of the encrypted backup set.
