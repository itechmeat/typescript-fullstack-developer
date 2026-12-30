# Trying a page in a browser with one command

Read this when a changed page has to be seen working once: a state while it loads, a
failed request, a form, a redirect. Checked with Bun 1.5.0, Chrome 159 and the
headless Chromium 161 that Playwright installs, on macOS, and with Chromium 156 of
Debian 12 on Linux.

`scripts/methodology/page-check.ts` opens the page in a browser that the computer
already has, gives it the answers of a plan in place of the server, does the steps and
says what the page showed. Do not install a browser package or write a mock server
for this. The project gets no file and no dependency.

It is a look, not a test that stays. What has to hold after the next change is a test
of the project: [evidence-and-tests.md](evidence-and-tests.md).

## A whole plan

```json
{
  "answers": [
    { "url": "/api/books?author=woolf", "json": [{ "id": 3, "name": "The Waves" }], "delay": 800 },
    { "url": "/api/books", "status": 500, "times": 1 },
    { "url": "/api/books", "json": [{ "id": 1, "name": "Emma" }, { "id": 2, "name": "Ulysses" }] }
  ],
  "steps": [
    { "open": "/account" },
    { "at": "/sign-in" },
    { "notAsked": "/api/account" },
    { "open": "/books" },
    { "sees": "Could not load" },
    { "click": "Try again" },
    { "sees": "2 books" },
    { "type": { "Author": "woolf" } },
    { "not": "No books" },
    { "sees": "The Waves" },
    { "asked": "/api/books?author=woolf" }
  ]
}
```

```bash
bun <skill>/scripts/methodology/page-check.ts plan.json --url http://localhost:5173
bun <skill>/scripts/methodology/page-check.ts plan.json --dir dist   # a built folder, no server needed
```

Put the plan into a folder for temporary files, or give `-` and write it to stdin. The
header of the script has every step and every field. An address with a path, such as
`http://localhost:5173/app/`, is given as `--url http://localhost:5173` and `"open": "/app/"`.

**What no answer covers goes to the server only as a GET or HEAD**, with the OPTIONS by which the
browser asks another server for permission to read. A POST, PUT, PATCH or
DELETE could change real data, so it is not sent. The page sees it fail, and below the step
stands `not sent: POST /api/books`. Add an answer for it. Give `--allow-writes` only when the
server and its data are there to be changed, such as a local one with a database for tests.

**Some ways are not held back:** a second tab or window (also a form or a link with
`target="_blank"`), a frame of another site, a WebSocket, a shared worker and a service worker.
What they write reaches the server, and no line says so. Do not try a page that uses them
against real data.

## What makes a plan prove something

1. **The slow answer shows the state in between.** With `delay` the page has to wait, and
   `not` looks at that moment: a page that says "No books" before the answer is there
   fails here and nowhere else.
2. **`times` makes a failure pass.** The first answer is used once, then the next one that
   fits. This is how "Try again" is tried.
3. **The first answer that fits wins.** Put the one with a query or a `method` before the
   one without: `/api/books` alone also fits `/api/books?author=woolf` and a POST.
4. **`notAsked` comes after `at` or `sees`.** It judges the moment. Before the page has
   settled it is true for every page.
5. **See it fail once.** Exchange a text or an answer: a step that is ok for every page
   proves nothing.

## Reading the result

| Exit code | Meaning |
| --- | --- |
| 0 | Every step is ok |
| 1 | A step failed. Below it stand the reason, the address, the visible text and the requests |
| 2 | No step was done: a wrong plan, no browser, a first address that does not load |
| 129, 130, 143 | A signal ended it |

1. **The errors at the end do not change the exit code. Read them.** They are errors of the
   console, uncaught errors, and failed requests that no answer covers, such as a missing
   script or an address that the plan spells differently from the page. A line `not sent` below a
   step says the same of a write.
2. **"nothing has the name" lists the names that are there.** Take one of those. When the
   button is on the screen and not in the list, it has no accessible name, and that is
   the fault to repair.
3. **"not only one" is also a finding.** Three buttons "Delete" say to nobody which row they
   delete.
4. Without a browser the message has the one command that gets one.
5. **`ERR_CONNECTION_REFUSED` with a server that runs:** give the address as the server prints
   it. The development server of Vite 8.4.6 answers on `localhost` and not on `127.0.0.1` (run on macOS).
