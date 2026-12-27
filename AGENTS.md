# Rain 0.0.3 · Blood 0.0.22

Check `rain version` for compiler identity and capabilities. Use `rain context route ID --implementation` for source evidence. MCP `rain_plan` and `rain_try` accept an `ops` array. Successful tries persist. Run `rain_verify` with `plan` set to true for a preview. Review slice obligations before handoff. Install browser dependencies with `npm ci --ignore-scripts` and use Node 24 with Chrome.

Start with `rain context` or connect via `rain mcp`. Search names and public paths with `rain context find TEXT`. Use `rain help COMMAND` for exact syntax. Read the relevant section of [.agents/skills/rain/SKILL.md](.agents/skills/rain/SKILL.md).

Keep app code in namespace app. Never hand-edit generated files under `gen/`. Place vertical slices in `slices/<op>.blood`, tests in `tests/`, templates in `views/`, and static CSS/JS in `assets/` (served via `/assets/*`). Keep plain CRUD local. In web apps prefer `rain try` / `rain intent` with `add_slice` for co-located vertical slices, compose SSR views with partials (`{>partial}`), typed bindings (`:i64`), and props structs (`ViewBoard` / `render_view_*`), declare `needs { Authorized }` on sensitive helpers, and verify routes in memory with `rain probe` and `rain audit`. Keep credentials, sessions, grants and database URLs private.

Iterate fast with `rain test --affected --brief --detail` and `rain verify --fix --detail`. Run full `rain verify` in a trusted checkout before handoff. Check exit codes and report any checks skipped.

## Runtime features

Run `rain features` first. New apps store `[]` in `rain.features` for SQLite only. A missing file selects the full runtime. Imports and environment variables never enable code.

`rain new studio --postgres --images` records `["--postgres","--images"]`. SQLite stays available. `--storage` adds uploads and search. Both `--s3` and `--images` imply storage.

`rain features set --postgres --images` replaces **all** flags. Bare `rain features set` resets to SQLite only. Preserve deployed providers and workers. Use the command on a clean scaffold. Commit the config, manifest, lock and regenerated sources together. Review deployment settings, migrate the intended database with approval, then run `rain verify`.

Board currently uses `[]`.

For multi-process changes, run the isolated PostgreSQL test in [Testing replicas](README.md#testing-replicas) from a disposable copy. A normal SQLite verify does not cover this path.

For a new ticket status, inspect `rain context route createTicket --implementation --tests` and the related `updateTicket` operation. Check `valid_ticket_status`, the status filters and form controls in the candidate views, and `STATUS_META` in `assets/board.js`. Run full browser verification after changes. Live refreshes coalesce while a request is active. Guard asynchronous drawer writes across close and reopen even for the same ticket.

See [LOAD.md](LOAD.md) for disposable SQLite and PostgreSQL sustained load, listener loss, worker recovery, slow clients, multi-host load, database promotion and restore checks. Keep these opt-in.
