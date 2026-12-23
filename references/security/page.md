# Markup, links, frames and messages in the page

Read this when text of another person is shown as HTML, when a link, a frame
or a style comes from data, and when windows talk to each other. The headers
themselves are in `references/hono/security.md`. Checked on React 19.3.1,
DOMPurify 3.5.2 and Chromium 161.

## Contents

- What React does and does not
- HTML from outside
- Links
- Data in a script element
- Frames
- Messages between windows
- The second wall
- Mistakes agents make

## What React does and does not

1. A text in JSX is a text. Markup in it stays visible as characters.
2. **`javascript:` in `href` or `src` is replaced** by code that throws (run
   on 19.3.1). `data:` is not.
3. **Props from data are a hole.** `<div {...fromServer} />` with
   `dangerouslySetInnerHTML` inside rendered the markup (run). Name the props.
4. What goes around React has no protection: `innerHTML`, `insertAdjacentHTML`,
   a library that takes HTML, Markdown to HTML.

## HTML from outside

1. **Ask for another form first.** Markdown rendered to elements, or plain text
   with links found by your code, needs no cleaning.
2. **DOMPurify, at the moment of showing.** It removed handlers, scripts,
   frames and `javascript:` links, and **kept `<style>`** (run), which can
   restyle the whole page: pass `FORBID_TAGS: ["style"]` and
   `FORBID_ATTR: ["style"]`.
3. Clean the string that is shown, with nothing changed after it. Clean on the
   way in as well only to save space, never instead.
4. `element.setHTML()` cleans by itself in Chromium 161 (run), but it is not
   Baseline on 2026-12-23. Not the default yet.
5. One component owns `dangerouslySetInnerHTML`. Everybody else uses it, and a
   review looks at one place.

## Links

1. Parse with `URL` and compare `protocol` with `https:`, `http:` and
   `mailto:`. A pattern misses `java\nscript:`.
2. `target="_blank"` gives the new page no `opener` (run in Chromium). An old
   `rel="noopener"` does no harm.
3. A redirect target from the address bar goes through
   `templates/routing/src/safe-redirect.ts`. `startsWith("/")` accepts
   `/\evil.example`, and `new URL()` makes a foreign origin of it (run).

## Data in a script element

`JSON.stringify` leaves `</script>` as it is (run), so a text of a user ends
the element and begins its own. Replace `<` by `\u003c` in the result, or put
the data into an attribute, or load it.

## Frames

1. Pages of strangers go into `<iframe sandbox="allow-scripts">`. Its origin
   is then `null`, and it cannot read the parent (run).
2. **`allow-scripts allow-same-origin` together on your own origin is no
   sandbox:** the frame read the page around it (run), and the browser warns.
   Serve such content from another origin.
3. Who may put your page into a frame: `frame-ancestors` in the policy.

## Messages between windows

```ts
window.addEventListener("message", (event) => {
  if (event.origin !== PARTNER_ORIGIN) return; // equality, not includes()
  const message = Message.safeParse(event.data);
  if (message.success) handle(message.data);
});
partner.postMessage(message, PARTNER_ORIGIN); // never "*" with data that matters
```

A frame with `sandbox` and without `allow-same-origin` has the origin `"null"`,
as every other such frame has.
Compare `event.source` with its `contentWindow` too.

## The second wall

A Content-Security-Policy without `unsafe-inline` for scripts stops most
injected scripts when the first wall has a hole. Begin with
`Content-Security-Policy-Report-Only`, read the reports, then enforce. A
policy with `unsafe-inline` and `*` is decoration.

## Mistakes agents make

1. Cleaning with a regular expression.
2. DOMPurify on the server without a DOM. It needs one.
3. A token in `localStorage`, where every injected script reads it (topic
   `auth`).
