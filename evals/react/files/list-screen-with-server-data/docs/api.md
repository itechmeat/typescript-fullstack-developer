# API

`GET /api/projects?q=<text>` answers the projects of the signed-in user whose name contains
the text, at most 50:

```json
{ "projects": [{ "id": "p1", "name": "Website", "updatedAt": "2026-02-11T14:30:00Z" }] }
```

401 without a session, with `{ "error": { "code": "unauthenticated", "message": "..." } }`.
