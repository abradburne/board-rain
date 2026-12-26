# Rain 0.0.3 · Blood 0.0.22

Check `rain version` for compiler identity and capabilities. Use `rain context route ID --implementation` for source evidence. MCP `rain_plan` and `rain_try` accept an `ops` array. Successful tries persist. Run `rain_verify` with `plan` set to true for a preview. Review slice obligations before handoff. Install browser dependencies with `npm ci --ignore-scripts` and use Node 24 with Chrome.

Start with `rain context` or connect via `rain mcp`. Search names and public paths with `rain context find TEXT`. Use `rain help COMMAND` for exact syntax. Read the relevant section of [.agents/skills/rain/SKILL.md](.agents/skills/rain/SKILL.md).

Keep app code in namespace app. Never hand-edit generated files under `gen/`. Place vertical slices in `slices/<op>.blood`, tests in `tests/`, templates in `views/`, and static CSS/JS in `assets/` (served via `/assets/*`). Keep plain CRUD local. In web apps prefer `rain try` / `rain intent` with `add_slice` for co-located vertical slices, compose SSR views with partials (`{>partial}`), typed bindings (`:i64`), and props structs (`ViewBoard` / `render_view_*`), declare `needs { Authorized }` on sensitive helpers, and verify routes in memory with `rain probe` and `rain audit`. Keep credentials, sessions, grants and database URLs private.

Iterate fast with `rain test --affected --brief --detail` and `rain verify --fix --detail`. Run full `rain verify` in a trusted checkout before handoff. Check exit codes and report any checks skipped.
