# Background work

Read this when code runs without a request: a timer, a queue, a scheduled
command, work that goes on after the answer. Checked on Bun 1.5.0.

## Contents

- Why it needs its own event
- One run, one event
- The job that did not run
- One job in a small service
- From the request to the job
- Retries
- Long runs
- Commands
- Errors and fixes

## Why it needs its own event

Nobody waits for the answer. A request that fails has a user who sees it. A
nightly job that has failed for three weeks has nobody.

## One run, one event

```ts
const result = await runJob(
  { log, reporter },
  { job: "send-digest", facts: { requestId } },
  async ({ add }) => {
    const recipients = await findRecipients();
    add({ recipients: recipients.length });
    return sendAll(recipients);
  },
);
```

1. **`runJob` writes `job.run` with the outcome, the duration and the
   facts,** also when the work throws. Then it hands the error to the
   tracker.
2. **It returns the outcome and does not throw.** The caller decides about a
   retry and does not log again.
3. **`job` is a constant.** It becomes an attribute of a metric or a group in
   a report. `digest-for-42` is a fact, not a name.
4. **A count as a fact is worth more than `ok`.** `sent: 0` every night is a
   defect with a green outcome.
5. **Part of the work failed:** the outcome of the run is what the caller
   asked for. When 3 of 500 mails fail, the run is `ok` with `failed: 3`; the
   alarm is on the number.

## The job that did not run

A scheduler that is not started writes nothing. No error, no line, no alarm.

**Alarm on absence:** no `job.run` with outcome `ok` for `send-digest` in 26
hours. This is the one alarm of background work that must exist. A store that
cannot watch for absence needs a service that expects a call and complains
when it does not come.

A run that starts and never ends looks the same, so the same alarm finds it.
Give the work a limit with `AbortSignal.timeout()` as well.

## One job in a small service

A service with one timer and no logger does not need the templates of this
topic. Copied for one job, they are more code than the job, and the owner has
to maintain them. These four close the gap in a few lines each:

1. **The `catch` writes one line** with the name of the job and the error.
2. **A step that failed throws.** `fetch` resolves on a 500: check
   `response.ok`. Give each call `AbortSignal.timeout()`.
3. **The start of the process looks at the last success,** kept in a file or a
   table, and runs the job when it is overdue. A timer of 24 hours starts again
   with every deployment, and with one deployment a day it never fires.
4. **A route of its own, such as `/jobs`, answers 503** when the last success
   is older than the limit, and also when there was none. A monitor reads the
   status, so `{"ok":false}` with 200 is a green check. Not on `/health`: there
   the platform would restart the process.

Then tell the owner what only they can do: point a monitor at that route.

## From the request to the job

1. **Send the request id as data,** in the message or the row of the queue,
   and pass it in `facts`. `AsyncLocalStorage` does not cross a queue: a
   function that was put into an array during a request and called later had
   no context (checked).
2. **The job has its own `runId`.** One request can start five jobs, and a job
   can run three times.
3. **Do not start work in a handler without `await`.** An unhandled rejection
   there ends the whole process, with all requests of others in it. Queue it,
   or wrap it in `runJob` and keep the promise, so that the stop of the
   process can wait for it.

## Retries

1. A try that fails and will be repeated is `warn`, or only the fact
   `attempt: 2` on the last event.
2. The last try is `error` and is reported.
3. Without this an outage of a mail service gives five reports per mail and
   hides the one that matters.

`runJob` treats every run as final. Put the retries inside the work, or give
the decision to the queue and pass the number of the try as a fact.

## Long runs

A run of an hour with one line at the end is silent for an hour. Write
progress on time, not per item: `job.progress` with `done` and `total` once a
minute. Per item it is a million lines.

## Commands

A command that the platform starts on a schedule (an import, a cleanup) is
background work: JSON lines, `runJob`, and an exit code that is not 0 for a
failure. Nobody watches it.

A command of a deploy step or of a person is a tool: `src/db/migrate.ts`,
`src/db/seed.ts`. The deploy waits for its exit code, and the person who looks
at a failed deploy reads its text. It prints text and has no logger
([logging.md](logging.md), "Where the logger comes from"). When one program
is both, a flag decides about the output, and the default is the one for the
platform.

A short program must end with `await telemetry.shutdown()`. Metrics are
exported once a minute, and a program of five seconds never gets there.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| A job has failed for weeks | No alarm on absence | Alarm on the missing `ok` |
| The process dies at a random time | A promise without `await` in a handler or a timer | `runJob`, and the lint rule for floating promises |
| The lines of a job have no request id | Expected from `AsyncLocalStorage` | Send it as data |
| Two events per failure | The caller logs the result again | `runJob` has done it |
| `ok`, but nothing happened | No count in the facts | Add the count and look at it |
