# Board (`board-rain`)

Follow the paired compiler setup in the Rain README. Use Node 24 and Chrome. Run `npm ci --ignore-scripts` then `rain verify`. The two browser sessions use an isolated database and a loopback server. Use Node 24 for module checks. Import `/assets/rain.js` from your browser entry point and run `rain verify --fix` to regenerate it from the public client. Full web verification runs asset checks and isolated route audits. A configured `tests/browser.mjs` receives the app binary path and must exit nonzero on failure. Check the browser status when handing off.

A multi-tenant issue tracker built with [Rain v0.0.3](https://github.com/abradburne/rain) and [Blood 0.0.22](https://blood-lang.org/)—designed to showcase Rain's AI-first architecture and template engine:

- **Standard v0.0.3 directory layout**: `gen/` (generated runtime, views, contract, client), `slices/` (co-located vertical slices), `views/` (composable SSR templates), `assets/` (static CSS & JS served via `/assets/*`), and `tests/`.
- **Single-buffer SSR partials & typed props**: `views/board.rain` composes `{>sidebar ...}`, `{>modals}`, and `{>drawer}` into one `http.HtmlBuf` using `{#each workspaces:Workspace as ws}`, `{#if has_workspaces}`, typed `:i64` bindings, safe attribute bindings (`data-ws-id`), and generated `ViewBoard` / `render_view_board`.
- **Sealed `Markup` & strict CSP**: zero inline `<style>` or `<script>` blocks—all styles and scripts live in `assets/` (`base.css`, `signin.css`, `board.css`, `board.js`) with clean `script-src 'self'` and `style-src 'self'` policy and instant edits without Blood rebuilds.
- **Security & reliability**: compile-time `Authorized` capabilities, `ratelimit` auth protection, idempotent writes (`write_once`), live invalidations (`live_change`), `rain dev` live reload, and zero-server verification (`rain probe`, `rain audit`).

> **Pre-alpha example.** Built for local evaluation and agent-workflow testing with disposable data.

## Project Layout

```text
├── assets/          # Static CSS/JS served at /assets/* (zero rebuild on edit)
│   ├── base.css
│   ├── board.css
│   ├── board.js
│   └── signin.css
├── gen/             # Generated Rain modules (never hand-edit)
│   ├── rain_client.ts
│   ├── rain_content.blood
│   ├── rain_contract.blood
│   ├── rain_debug.blood
│   ├── rain_generated.blood
│   ├── rain_jobs.blood
│   ├── rain_storage.blood
│   ├── rain_views.blood
│   └── rain_web.blood
├── slices/          # Co-located vertical slices (allow + handle per operation)
├── tests/           # Integration & security tests (tests/board_tests.blood)
├── views/           # Composable .rain templates (layout, signin, board, sidebar, modals, drawer)
├── board.blood      # Domain & Authorized capability helpers
├── models.blood     # Model validation rules
├── web_app.blood    # Page rendering (ViewBoard), subscriptions, and slice dispatch
└── main.blood       # App entrypoint
```

## Schema

- `Workspace` (`name`, `owner_id`)
- `Membership` (`workspace_id`, `account_id`, `role`, unique `(workspace_id, account_id)`, index `(account_id, workspace_id)`)
- `Issue` (`workspace_id`, `author_id`, `title`, `body`, `status`, index `(workspace_id, id)`)
- `Comment` (`issue_id`, `author_id`, `body`, index `(issue_id, id)`)

## Vertical Slices (`slices/*.blood`)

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

After building the paired toolchain and installing browser dependencies, run from this checkout.

```sh
rain views
rain verify --fix --detail
rain graph --check
rain audit --max-sql 15
rain probe POST /workspaces/1/tickets --matrix anonymous,outsider,suspended,duplicate,invalid --assert-sql-max 15
rain migrate
rain dev
```

Open `http://127.0.0.1:3000` to sign in and view the server-rendered board (`views/board.rain`).
