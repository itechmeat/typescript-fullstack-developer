# Health, readiness, start and stop

Read this when a platform asks whether a process lives, when a restart loop
or lost requests during a deployment must be explained, or when writing the
entry of a server. Checked on Bun 1.5.0 and Hono 5.0.5.

## Contents

- Two questions
- What a check may ask
- The answer
- The start
- The stop
- Asking from outside
- Errors and fixes

## Two questions

| Route | Question | On failure the platform |
| --- | --- | --- |
| `GET /health` | Does the process answer at all? | Restarts it |
| `GET /ready` | Should it get requests now? | Sends requests elsewhere |

**`/health` checks nothing.** A database behind it turns one problem into
two: the database is down, every process fails its check, and the platform
restarts them all, again and again. When the database is back, no process is
warm. The documentation of Kubernetes warns of this cascade.

A platform with one question only gets `/health` for the restart, and an
alarm of your own on `/ready`.

## What a check may ask

1. **Only what no request can do without.** Usually the database. Not the
   mail service: without it most requests still work.
2. **Every check has a time limit,** one second in the template. A check that
   hangs is worse than one that fails: the platform waits too.
3. **A cheap question:** `SELECT 1`. The check runs every few seconds in each
   process.
4. **No service of another team.** Its bad day becomes yours, although yours
   could have answered with less.

## The answer

```json
{"ok":false,"checks":{"database":"failed","cache":"ok"}}
```

1. Status 200 or 503. The platform reads only the status.
2. The body names the check and says no reason. The route is often public,
   and the reason holds host names. It is in the log as `ready.check_failed`
   with level `warn`.
3. No version, no uptime and no environment in the body. They help an
   attacker first. The release is on every log line.
4. Both routes are quiet: they leave an event only when they fail. The 503 of
   `/ready` during a stop is such an event, with outcome `failed`: leave
   `/ready` out of the alarm on failed requests.

## The start

`main.ts` has the order, and each step needs the one before:

1. **Settings.** A wrong one ends the start with a list of the problems.
2. **Telemetry,** because a metric that is created earlier stays silent.
3. **The logger,** with service, release and environment.
4. **The crash handlers,** so that a failure of the next steps is a line.
5. **The database and the app.**
6. **The server, then `process.started`** with the port. This line in the
   log is the mark of a deployment: look at what changed after it.

Migrations do not belong here; the topic `database` says where they run.

## The stop

A deployment is a stop. Done wrong, each one costs some requests.

1. SIGTERM arrives. `/ready` fails from now on, `/health` does not. The
   handler stays registered with `process.on`: after `once` a second signal
   ends the process at once and cuts the open requests (checked).
2. The server takes no new connections, and open requests end, for ten
   seconds at most. The details of `server.stop()` belong to the topic `hono`.
3. Work that answers did not wait for, such as a mail, ends within the rest of
   the same ten seconds. What is not done then is lost: work that must not be
   lost is a job ([../architecture/async-work.md](../architecture/async-work.md)).
4. The database is closed: after the last request that may use it, and before
   the telemetry, so that a failure here is still sent. What closing does is in
   [../database/sqlite.md](../database/sqlite.md).
5. Telemetry and the error reporter send what they hold, within a limit.
6. `process.stopped` is written, exit code 0.

**The platform must wait longer than the sum.** Ten seconds for requests and
three for telemetry need more than a grace period of ten.

Behind a load balancer that asks `/ready` every five seconds, requests still
arrive after the signal. Wait one interval between step 1 and step 2 there.
The template does not: it does not know the interval.

A start without a stop before it in the log was a crash or a kill. When there
is no `process.crash` either, think of memory first: a process that the
kernel kills writes nothing.

## Asking from outside

A check from another network finds what no check from inside can: DNS, the
certificate, the proxy. One request a minute to `/ready` and to the start
page is the cheapest alarm there is, and the first to set up. It must not run
on the machine it watches.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| All processes restart when the database is slow | The liveness route asks the database | Point it at `/health` |
| Requests fail during each deployment | The process ends at once, or `/ready` stays green | The stop sequence |
| The last spans are always missing | `process.exit()` before `shutdown()` | Await it |
| `/ready` never answers | A check without a limit | `healthRoutes` limits each check |
| Thousands of lines from the checker | The routes are not quiet | `quietRoutes: HEALTH_ROUTES` |
