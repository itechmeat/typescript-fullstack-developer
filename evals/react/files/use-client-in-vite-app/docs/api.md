# API

- `GET /api/settings` answers `{ "emails": boolean, "language": "en" | "de" }`.
- `PUT /api/settings` takes the same shape and answers 204. A wrong shape is 400 with `{ "error": string }`.
- Both need the session cookie. Without it they answer 401.
