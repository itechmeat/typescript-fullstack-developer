# API

All paths are below `/api`. A member is known by the cookie `session`. Errors look like
`{ "error": { "code": "not_found", "message": "..." } }`.

| Request                                     | Answer                                                |
| ------------------------------------------- | ----------------------------------------------------- |
| `GET /me`                                   | `{ id, name, orgId, role }`                           |
| `GET /projects`                             | `{ items: Project[] }`                                |
| `POST /projects` with `{ name }`            | `201`, the project                                    |
| `DELETE /projects/:id`                      | `204`, only for admins                                |
| `PUT /projects/:id/star` with `{ starred }` | `204`                                                 |
| `GET /projects/:id/tasks`                   | `{ items: Task[] }`                                   |
| `POST /projects/:id/tasks` with `{ title }` | `201`, the task                                       |
| `GET /members`                              | `{ items: Member[] }`                                 |
| `GET /activity`                             | `{ items: Activity[] }`, the newest first, at most 50 |
| `GET /credits`                              | `{ balance }`                                         |
| `GET /billing`                              | `{ plan, seats }`                                     |
| `POST /sign-in` with `{ email, password }`  | `204` and the cookie                                  |

A project is `{ id, name, starred, createdAt }`. Dates are ISO strings.
