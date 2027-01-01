# Risk lenses

Use only the sections that match the change. Each line is a place where real bugs hide, not a box to tick: a finding still needs a concrete trigger.

## Auth and access
- Is the check on this object, or only "is logged in"? Try another user's id.
- Do every route, job and admin path to the same action have the check?
- Is a role, tenant or price taken from the request instead of the server?

## Outside input
- Follow input to SQL, shell, file paths, HTML, templates, redirects, outgoing URLs and deserializers.
- Is validation done before use, and on the decoded value?
- Can one request force unbounded memory, time, regex work or fan-out?

## Secrets and personal data
- Keys in code, logs, error messages, URLs or client bundles.
- New fields that leak through a serializer that returns everything.

## Data and migrations
- During deploy, old code runs against the new schema and new code against the old. Do both work?
- Does it lock a large table, or add a required column with no default?
- Does a backfill survive being stopped and run again? Is there a way back?
- Do writes that belong together share a transaction? Are network calls made inside one?

## Concurrency and async
- Read, decide, write with nothing holding the value still in between.
- A missing `await`, or an error nobody catches in a background task.
- Shared mutable state across requests. Locks not released on error.
- Retries and redelivered messages: is doing it twice safe?

## Public interfaces
- Removed or renamed fields, changed defaults, new required parameters, changed error types or status codes.
- Are clients deployed separately from the server? They stay on the old version for a while.
- Saved data, queued messages and cache entries written by the old version.

## Error handling
- Errors swallowed, or turned into an empty result that reads as success.
- A fallback that hides an outage or skips a check.
- Files, connections and timers left open on the error path.

## Performance
- A query or request inside a loop. How big is the list in production?
- Lost pagination, limit or index use. Cache keys missing a user, tenant or locale.

## Numbers, time and text
- Money in floats, rounding order, integer overflow, division by zero, off by one at the edges.
- Time zones, daylight saving, seconds against milliseconds.
- Bytes against characters. Case and Unicode when comparing identifiers.

## Frontend
- Stale closures, missing effect dependencies or cleanup, late responses overwriting newer ones.
- Loading, empty and error states. Double submit.
- Keyboard access and labels on new controls.

## Dependencies, CI and infrastructure
- A new package: is the name right, is it needed, does it run install scripts?
- Workflows: `pull_request_target` that checks out PR code, `${{ }}` of PR text inside `run:`, wider permissions, actions not pinned.
- Wider IAM, open ports, public buckets, removed limits or health checks.

## AI features
- Untrusted text reaching a model that holds tools or secrets.
- Model output run, rendered or stored without checks.
- No limit on tokens, retries or loop steps.

## Tests
- Assertions that can't fail, or mocks replacing the very thing under test.
- Tests loosened, skipped or deleted to get to green.
- A bug fix with no test that fails without it.
