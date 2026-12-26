# Board (`board-rain`)

A multi-tenant issue tracker built with [Rain v0.0.2](https://github.com/abradburne/rain) and [Blood 0.0.22](https://blood-lang.org/)—designed to showcase Rain's AI-first workflow: co-located vertical slices (`slice_*.blood`), typed collections, compile-time `Authorized` capabilities, idempotent writes (`write_once`), live invalidations (`live_change`), and zero-server probing & auditing (`rain probe`, `rain audit`).

> **Pre-alpha example.** Built for local evaluation and agent-workflow testing with disposable data.

## Schema

- `Workspace` (`name`, `owner_id`)
- `Membership` (`workspace_id`, `account_id`, `role`, unique `(workspace_id, account_id)`, index `(account_id, workspace_id)`)
- `Issue` (`workspace_id`, `author_id`, `title`, `body`, `status`, index `(workspace_id, id)`)
- `Comment` (`issue_id`, `author_id`, `body`, index `(issue_id, id)`)

## Vertical Slices (`slice_*.blood`)

| Method & Path | Operation | Highlights |
|---|---|---|
| `POST /workspaces` | `createWorkspace` | `idempotent: true` (`write_once`), creates workspace + owner membership atomically, `live_change` |
| `GET /workspaces` | `listWorkspaces` | `x-rain-collection`, scoped to member workspaces |
| `POST /workspaces/{id}/members` | `addMember` | Owner-only membership management, `live_change` |
| `POST /workspaces/{id}/tickets` | `createTicket` | `idempotent: true` (`write_once`), member-scoped, 422 status validation, `live_change` |
| `GET /workspaces/{id}/tickets` | `listTickets` | `x-rain-collection` (`sort`: `-id`, `id`, `status`; `filters`: `eq_status`, `contains_title`) |
| `PUT /tickets/{id}` | `updateTicket` | Member-scoped updates, 422 validation, `live_change` |
| `POST /tickets/{id}/comments` | `createComment` | `idempotent: true` (`write_once`), member-scoped, `live_change` |
| `GET /tickets/{id}/comments` | `listComments` | `x-rain-collection`, scoped to ticket & workspace membership |

## Try It Locally

Install Blood 0.0.22 and Rain v0.0.2, then run from this checkout:

```sh
rain verify --fix --detail
rain graph --check
rain audit --max-sql 15
rain probe POST /workspaces/1/tickets --matrix anonymous,outsider,suspended,duplicate,invalid --assert-sql-max 15
rain migrate
rain dev
```

Open `http://127.0.0.1:3000` to sign in and view the server-rendered board (`views/board.rain`).
