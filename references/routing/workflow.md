# Routing: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

## When this topic applies

It applies to a single-page application: the server sends one HTML file
and the browser renders every page. Rendering on the server is outside
this topic. How server data is fetched, cached and changed belongs to the
topic `react`; this topic says when a route starts the request.

## Workflow for a new page

```text
- [ ] 1. Address: path, path params, search params with their defaults
- [ ] 2. Search schema in its own file, with its law (read back what was written)
- [ ] 3. Queries of the resource exist (topic react); the loader awaits them
- [ ] 4. Route file: validateSearch, loaderDeps, loader, head, component
- [ ] 5. Private page: the file is inside the guarded folder
- [ ] 6. Not found, error: only if this page can say more than the default
- [ ] 7. One <h1 tabIndex={-1}>, links with typed params and search
- [ ] 8. Tests: a deep link, the guard, Back, focus after a navigation
- [ ] 9. route-tree-check.ts and route-audit.ts print no finding
```

## Vocabulary

| Word | Meaning here |
| --- | --- |
| Route tree | All routes with their parents; generated into `src/routeTree.gen.ts` |
| Path param | A named part of the path: `$subjectId` |
| Search params | The part after `?`, read as one typed object |
| Loader | A function of a route that runs before its component renders |
| Guard | A `beforeLoad` that throws a redirect |
| Pathless layout | A route that wraps others and adds nothing to the address: `_authenticated` |
| Route context | The object every loader and guard receives, with the query client in it |
| Leaf | A route without children: a page |
