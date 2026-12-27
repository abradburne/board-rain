# Board sustained load and recovery

Run from a trusted disposable Board checkout on macOS or Linux. Use Node 24, ps and sqlite3. Allow disk space for the growing database and two copies. The harness creates its own database, starts loopback listeners and kills its own child processes. Keep these opt-in tests outside the edit loop.

```sh
rain build
node tests/replicas.mjs ./rain-app --soak sqlite 120
```

For PostgreSQL use a second disposable checkout. Feature selection replaces the entire list in `rain.features`. Run as an unprivileged user with initdb, pg_ctl, psql, createdb, pg_dump and pg_restore on PATH.

```sh
rain features set --postgres
rain build
node tests/replicas.mjs ./rain-app --soak postgres 120
```

Without `--soak`, the PostgreSQL replica smoke test runs. Duration accepts 5–3600 seconds and defaults to 120. Short runs can advance the abandoned fixture's lease. Require both `worker.lease` and `worker.heartbeat` to equal `elapsed` for real expiry. Check exit status before reading the JSON result.

## What passing means

16 concurrent clients share one session. Nine ticket lists per keyed create, with up to two retries on transport errors, timeout or 503 using the same payload and key. At halfway SQLite restarts its listener. PostgreSQL loses one of two listeners and the driver routes directly to the survivor. Recovery time measures the first successful new write after the kill signal. A separate full restart measures time to listener readiness, then exercises an authenticated read.

The test reconciles row counts, distinct titles, receipts and live sequence. PostgreSQL kills a worker blocked after claim. SQLite seeds an abandoned claim. Neither may be stolen early. A replacement must complete attempt two and discard exhausted work. With RAIN_QUEUES set to an empty queue named idle, doctor must flag a missed heartbeat, report missing scheduler ticks and return to healthy after both workers have checked in. A SQLite backup or PostgreSQL dump is restored separately, migrated twice and checked for readiness and persisted data.

## Local reference run

Two minutes per engine, serial runs on one Mac. Times in ms include retries. Throughput counts completed logical requests. RSS samples sum web listeners every five seconds and exclude the database process, workers and load generator.

| Engine | Requests | Req/s | Read p95 / p99 | Write p95 / p99 | Retries | Loss to write | Full restart | Sampled peak KiB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| SQLite | 276909 | 2307 | 24.1 / 58.5 | 24.8 / 58.0 | 14 | 95 | 58 | 55744 |
| PostgreSQL | 370652 | 3062 | 10.3 / 15.1 | 10.5 / 15.4 | 10 | 5 | 1944 | 32368 |

Both passed with real lease expiry. Worst reads reached 968 and 3656 ms respectively. Client event-loop delay peaked at 519 and 563 ms. Handler events cover only part of a request. These measurements cannot isolate queueing, database and host delays. Repeat on dedicated hosts with a separate load generator before setting capacity targets. This closed-loop workload skips proxies, network partitions and database failover.

## Contention and session checks

A separate 65-second pass per engine overlapped fresh app builds on the same Mac. SQLite handled 1,338 requests/s, write p99 228 ms. PostgreSQL handled 372 requests/s, write p99 1,254 ms, with 1,608 ms from listener loss to a successful write. Both reconciled all writes, observed real heartbeat and lease expiry, and recovered worker coverage. The PostgreSQL load generator itself stalled up to 1,124 ms. Keep builds and load generation off the serving host when sizing a deployment.

Append `cookie` after the duration to exercise signed cookies with a fresh random key. The default is `database`. In both modes the harness runs `access reset --all` only on the isolated restored database and requires HTTP 401 for the old authenticated session. This check was added after the timing runs. Run the short matrix for both binaries before shipping.

```sh
for store in database cookie; do
  node tests/replicas.mjs ./rain-app --soak sqlite 5 "$store" || exit 1
done
```

Repeat with `postgres` in the PostgreSQL checkout.

## Slow clients

Run `node tests/replicas.mjs ./rain-app --slow sqlite` or use `--slow postgres` with the corresponding build. Each of three waves uses 16 clients that leave headers incomplete, eight paused readers of a temporary 2 MiB CSS asset, and normal authenticated reads and keyed writes for 12 seconds. The same process serves all waves. The driver requires idle headers to expire, complete downloads on resume and a successful final read. Compare RSS across waves. Sampling covers the affected listener only.

| Engine | Normal requests | Peak sampled RSS | RSS after wave 3 | Worst wave p99 |
|---|---:|---:|---:|---:|
| SQLite | 1,308 | 61.6 MiB | 35.5 MiB | 98.1 ms |
| PostgreSQL | 1,451 | 45.8 MiB | 18.8 MiB | 8.3 ms |

A second three-wave run completed 1,427 normal SQLite requests and 1,363 PostgreSQL requests. Peak sampled RSS during pressure was 54.7 and 43.8 MiB respectively. Final RSS was 40.4 and 24.8 MiB. Worst wave p99 was 8.3 and 9.3 ms. Earlier single-wave checks reached 99 and 110 ms. The variation warrants repeated measurements on isolated hosts.

These single-machine observations include other activity. Assets are buffered. Test transfer services and real payload sizes separately. Direct tests bypass Caddy.

## Database promotion

Run `node tests/replicas.mjs ./rain-app --failover postgres` with pg_basebackup available and enough space for two fresh clusters. The temporary primary requires synchronous replication before the test batch. The drill stops it during 16 writes after 64 acknowledged writes and a setup ticket. It verifies both listeners leave readiness, stops them, promotes the standby, relaunches both against the new port, then writes again and retries all 81 keys. Require 82 distinct tickets. A readiness value of zero indicates a transport failure or timeout.

In five local runs both listeners returned 503. First successful new writes took 355–368 ms from initiating the stop, including explicit promotion and listener replacement. Between one and six racing requests returned success before failure. All five runs reconciled. This is a controlled promotion without automatic leader election or live split-brain testing.

## Two-host driver

For a local dry run use `node tests/replicas.mjs ./rain-app --hosts postgres 60`. This starts two listeners and verifies the row count directly. For separate hosts, use test-only Board binaries with the same release, a fresh shared PostgreSQL database, open registration and database sessions. Run migrations once. Serve in isolated development mode on loopback only. Use a separate load generator with two authenticated SSH forwards. Match local and remote port numbers so the development origin checks remain intact.

```sh
# In separate terminals with approved test hosts
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:3101:127.0.0.1:3101 board-test-a
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:3102:127.0.0.1:3102 board-test-b
node tests/hosts.mjs --disposable 3101 3102 120
```

This creates an account, workspace and tickets. Use only authorized disposable test systems. Remove the fixtures by discarding the test environment after inspection. The remote driver has no database access or cleanup privileges. It uses 16 clients, 90% lists and 10% creates with a shared session, and replays every thirteenth create across nodes. A failed request fails the run. Replay traffic counts toward elapsed time but is excluded from logical request totals and per-node histograms. Record the two host identities and database row count independently. Tunnels add overhead and bypass production ingress.

A local run using the separate driver against two PostgreSQL listeners on one Mac completed 339,979 requests in 60 seconds (5,666/s), including 33,998 creates, plus 2,616 replay checks. Per-listener write p99 was 9.49 and 9.37 ms. The direct database count matched. Both listeners remained active throughout. This run has different instrumentation and fault conditions from the single-listener loss test above.
