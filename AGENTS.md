# Rain 0.0.1 · Blood 0.0.22

Start with `rain context` or connect via `rain mcp`. Search names and public paths with `rain context find TEXT`. Use `rain help COMMAND` for exact syntax. Read the relevant section of [.agents/skills/rain/SKILL.md](.agents/skills/rain/SKILL.md).

Keep app code in namespace app. Never hand-edit generated files. Keep plain CRUD local. In web apps prefer `rain try` / `rain intent` with `add_slice` for co-located vertical slices (`slice_<op>.blood`), declare `needs { Authorized }` on sensitive helpers, and verify routes in memory with `rain probe` and `rain audit`. Keep credentials, sessions, grants and database URLs private.

Iterate fast with `rain test --affected --brief --detail` and `rain verify --fix --detail`. Run full `rain verify` in a trusted checkout before handoff. Check exit codes and report any checks skipped.
