---
name: rain
description: Develop Rain apps in Blood. Inspect a route, preview a migration, change templates, debug requests and verify the result.
---

# Locate the change

Check `rain version` for compiler identity and capabilities. Use `rain context route ID --implementation` for source evidence. MCP `rain_plan` and `rain_try` accept an `ops` array. Successful tries persist. Run `rain_verify` with `plan` set to true for a preview. Review slice obligations before handoff.

Use Node 24 for module checks. Import `/assets/rain.js` from your browser entry point and run `rain verify --fix` to regenerate it from the public client. Full web verification runs asset checks and isolated route audits. A configured `tests/browser.mjs` receives the app binary path and must exit nonzero on failure. Check the browser status when handing off.

- `rain context model NAME` returns fields, keys and relationship helpers. `rain context route ID` uses the public operationId and shows parameters, security, status codes and client types. Use `rain context views` for read-only view signatures, `rain context --snapshot` + `rain context --since REV` for incremental diffs, and `rain graph [--check|TARGET [--impact [remove:FIELD]]]` for semantic dependencies and static policy checks. For large lists pass next_offset to `rain context routes OFFSET` or `rain context models OFFSET`.
- Use `rain intent plan '<JSON>'` and `rain intent apply '<JSON>' --expect-rev REV` to batch schema, typed `web.json` routes (`req`, `res`, `res_model`, `collection`, `sort`, `filters`, `status`, `public`), and co-located vertical slices (`add_slice`, creating `slices/<op>.blood` with typed structs, `allow_<op>`, `handle_<op>`, and automatic `slice_allowed`/`slice_action` dispatch in `rain_views.blood`). Use `rain try '<JSON>' [--test]` to speculatively apply an intent, run type checks (and optional tests), and auto-rollback on any failure. Run `rain mcp` to expose Rain's tools over stdio JSON-RPC 2.0 (MCP). Use `rain fix --preview` / `rain fix --apply` for safe local regenerations. Use `rain inspect` for all capabilities, `rain routes` for full OpenAPI, `rain content` for storage limits. Never infer public web routes from the model inventory.

Use `rain context collection ID` for allowed filters, sort and pagination limits. Start with size and follow meta.next or meta.previous on the same path. Use page=1 for exact counts. Scope the query before calling collection.

# Models and migrations

Preview with `rain generate model Review restaurant_id:Restaurant body:string --dry-run --brief`. Generate the parent first. Names are singular PascalCase. Scalar types are `string`, `integer`, `boolean` and `float`. Fields are required. Use `generate add` for scalar columns, `generate index` for lookup indexes and `generate unique` for uniqueness. New columns backfill zero or an empty string. Review SQL and client impact, then remove both flags to write. Commit rain_generated.blood intact with package.lock.

Use `rain plan` and `rain status`. Check runtime.pending even when model pending is zero. Back up before running one forward-only migrator. After upgrading Rain, run `rain upgrade --dry-run` then `rain upgrade` to refresh generated runtime files without losing migration history. SQLite is the default. RAIN_SQLITE_CHECKPOINT_PAGES applies only there. For PostgreSQL set only RAIN_DATABASE_URL and review `rain plan --postgres`.

Edit validate_model in models.blood. Use typed query methods and preload relationships. Save changes and enqueue jobs together in sql.tx_write with sql.InTx. In jobs.blood pass IDs only and make handlers idempotent.

# Web apps

Install `rain web` before customizing main.blood. Use `rain dev` for local migrations and inline jobs. Mark custom handlers with x-rain-route and dispatch via typed_route. Check web_allowed before web_action. Check subscriptions and current membership before private reads and writes. Record live_change inside the transaction. Clear activity on revocation.

Run `rain views` after changing web.json or views/*.rain. Commit rain_views.blood and rain_client.ts. Compare with `rain client --compare BASELINE.json`. Plain CRUD uses `rain client`. Bind untrusted text with {@name} in HTML text and compiled Markup with {+slot}. Check documents, HX-Request, X-Inertia and forms without JS. For repeated GETs, authorize and render before returning `refresh_fragment(req,content)`. Use `Rain.fragment(path,target,'refresh')` to skip unchanged swaps. Use csrf_field or the generated client. Test access with WebTests and as_user. Raw model tests bypass policy.

Only retry POSTs that advertise x-rain-idempotency in `rain context route ID`. Reuse the same random key, account and input within 24 hours. On 409 inspect intent before resending. Wrap authorized inserts and jobs in write_once inside sql.tx_write. Schedule prune_writes and test lost responses, rollback and revoked access. Keep keys out of traces.

Operators can check suspension, grants and pending recovery with `rain access status ID`, create one-time invites with `rain access invite`, manage sessions with `rain access suspend|resume|revoke ID` or `rain access reset --all`, and issue recovery codes with `rain access recover ID`. Keep invite and recovery secrets out of arguments, URLs, logs and transcripts. Recovery codes expire in 15 minutes.

Scope uploads, downloads, image variants and search results to authorized records before pagination. Bind upload grants to account and parent. Use `rain storage explain` and `rain jobs health images` for failures.

# Diagnose and hand off

Start with `rain doctor`, `rain watch --once --errors` and `rain explain ID`. Use `rain probe METHOD PATH [--as ROLE] [--body JSON] [--matrix anonymous,outsider,suspended,duplicate,invalid] [--assert-status N] [--assert-sql-max N] [--save-test NAME_tests.blood]` to execute and verify any route in isolated memory without booting a server, and `rain audit [--max-sql N]` to sweep all custom routes for runtime access-control and SQL-budget regressions. Use `rain replay ID [--as anonymous|outsider] [--duplicate] [--test]` for retained request fixtures. Never paste private request data. Inspect `rain runtime --check` and compare `rain entrypoint --source` with main.blood before migration. Keep app-owned hooks.

Use `rain test --list -k TEXT` with package.lock for test names, `rain test --affected [--list] [REV | app.def...]` for compiler-native dependency-reachability affected tests (single invocation; `--list` previews without executing), and `rain test --brief --detail` for inline failure diagnostics in local dev. Use `rain verify --fix --detail` to auto-refresh stale local outputs, fail fast on structured `check_faults` before tests, and surface bounded details inline. Use `rain verify` without paths before handoff. Pass rerun_argv as arguments, never shell text. Full reports may contain test data. Scoped verification considers only supplied paths. For releases use `rain help deploy` and `rain help release`. Verify digests, worker health, readiness and restored storage before admitting traffic.

## Runtime features

Run `rain features` first. New apps store `[]` in `rain.features` for SQLite only. A missing file selects the full runtime. Imports and environment variables never enable code.

`rain new studio --postgres --images` records `["--postgres","--images"]`. SQLite stays available. `--storage` adds uploads and search. Both `--s3` and `--images` imply storage.

`rain features set --postgres --images` replaces **all** flags. Bare `rain features set` resets to SQLite only. Preserve deployed providers and workers. Use the command on a clean scaffold. Commit the config, manifest, lock and regenerated sources together. Review deployment settings, migrate the intended database with approval, then run `rain verify`.

Board currently uses `[]`.
