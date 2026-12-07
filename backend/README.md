# pictoe-api: the optional cloud gateway (B0 spike)

Pictoe's editor runs entirely in the browser and never needs this service. It exists for the
operations that **can't** run there (object removal, generative expansion, sky replacement,
subject isolation), behind a small job API. Nothing here is required for editing, undo or export.

**This is a spike, not a product.** It proves the shape of the service and makes the Rust
decision with evidence. It contains **no AI and no fake results**: cloud-only operations are
recognised and refused with an honest message, exactly like the editor's Intent Bar. Only the
harmless `noop` operation exercises the job lifecycle.

## The API contract

The Rust types are the single source of truth. `openapi.json` is generated from them, and the
editor's TypeScript types (`../src/api/schema.d.ts`) are generated from that file. The running
service also serves the spec at `GET /openapi.json`.

After changing a route, request, response or error code:

```sh
cd backend
cargo run --example openapi > openapi.json   # regenerate the spec
cd .. && npm run api:types                   # regenerate the editor's types
```

`cargo test` fails if `openapi.json` is stale, and `tests/contract.rs` sends real requests and
checks that every status, error code and header the service produces is documented (and that
nothing documented is made up). CI fails if the editor's generated types are stale.

## Run it

Needs Rust 1.85 or newer.

```sh
cd backend
cargo run                      # listens on 127.0.0.1:8787
cargo test                     # 34 tests
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

Allow your dev server's origin (the default already allows `http://localhost:8080`):

```sh
PICTOE_ALLOWED_ORIGINS=http://localhost:8080,https://pictoe.example cargo run
```

| Variable | Default | Meaning |
|---|---|---|
| `PICTOE_ADDR` | `127.0.0.1:8787` | Address to listen on |
| `PICTOE_ALLOWED_ORIGINS` | `http://localhost:8080` | Comma-separated browser origins. Explicit only: no `*`, no paths |
| `PICTOE_MAX_BODY_BYTES` | `65536` | Largest request body accepted |
| `PICTOE_REQUEST_TIMEOUT_SECS` | `30` | Per-request timeout |
| `PICTOE_MAX_JOBS` | `1000` | Most *active* jobs at once |
| `PICTOE_JOB_TTL_SECS` | `3600` | How long a finished job stays readable |
| `PICTOE_JOB_TIMEOUT_SECS` | `60` | How long the cloud engine may spend on one job before it is given up on (`engine_timed_out`) |
| `PICTOE_RATE_LIMIT_JOBS` | `10` | Engine jobs one client may start per window (`429 rate_limited` after that) |
| `PICTOE_RATE_LIMIT_WINDOW_SECS` | `3600` | The window for the limit above |
| `PICTOE_DAILY_JOB_CAP` | `200` | Engine jobs the whole service may start per 24 hours (`503 daily_limit_reached`). Set it to your daily budget divided by the cost of one job |
| `PICTOE_CLIENT_IP_HEADER` | unset | Header holding the real client address when behind a proxy (e.g. `X-Forwarded-For`). Unset means clients connect directly and the header is ignored, because it could be forged |
| `PICTOE_MAX_RESULT_BYTES` | `67108864` | Most bytes of finished masks held in memory (at least 1 MiB, the size of one). The oldest finished jobs are forgotten first |
| `RUST_LOG` | `info` | Log level |

Bad configuration exits with code 2 and a plain message; a port already in use exits with 1.

## Run it in Docker

```sh
docker build -t pictoe-api backend
docker run --rm -p 8787:8787 -e PICTOE_ALLOWED_ORIGINS=https://pictoe.example pictoe-api
```

The image is a two-stage build. Dependencies are compiled in their own layer, so editing code
doesn't rebuild them. The final image is a distroless runtime (no shell, no package manager)
holding one stripped binary, running as the unprivileged user `65532`.

- **Listening address.** Inside the container the service listens on `0.0.0.0:8787`
  (`PICTOE_ADDR` is set by the image); publish the port with `-p`. Everything in the table above
  can be overridden with `-e`.
- **Set `PICTOE_ALLOWED_ORIGINS`.** The default allows only `http://localhost:8080`, so a deployed
  editor on any other address is refused by the browser until you list its origin.
- **Health check.** The image has no `curl`, so `HEALTHCHECK` runs the program itself:
  `pictoe-api --healthcheck` exits 0 when `/health` answers `200` and 1 otherwise. Platforms that
  probe over HTTP can use `GET /health` directly.
- **Stopping.** The service finishes in-flight requests on `SIGTERM` and exits 0, so
  `docker stop` returns at once instead of waiting out its timeout.
- **Pinning.** The base images are tagged, not pinned by digest. Pin them (`--build-arg
  RUST_IMAGE=...@sha256:...`) if you need byte-for-byte reproducible builds.

## API

| Request | Result |
|---|---|
| `GET /health` | `200 {"status":"ok","version":"…"}` |
| `POST /jobs` `{"operation":"noop"}` | `202 {"id","status":"queued"}` + `Location: /jobs/{id}` |
| `POST /jobs` with a cloud-only operation (`segment_subject`, `remove_object`, `replace_sky`, `expand_canvas`) | `501 cloud_engine_unavailable`. This is what the shipped binary does today: it has no engine |
| `POST /jobs` `{"operation":"segment_subject","photo":"<base64>"}` on a service **with** an engine | `202` like any job. A missing or unreadable photo is `400 image_required` / `invalid_image`; a photo that isn't a JPEG, PNG or WebP (judged by its first bytes) is `415 unsupported_image` |
| `POST /jobs` with anything else | `400 unknown_operation` |
| `GET /jobs/{id}` | `200 {"id","status"}` where status is `queued`, `running`, `done`, `failed` or `cancelled`. A done engine job adds `"result":{"kind":"mask","width","height"}`; a failed one adds `"error":{"code","message"}` |
| `GET /jobs/{id}/result` | `200` with the mask bytes (`application/octet-stream`, `Cache-Control: no-store`): `width * height` bytes, one per pixel, 0 to 255. `409 result_not_available` if there is no result (running, failed, cancelled, or a `noop`) |
| `DELETE /jobs/{id}` | `204` if cancelled now, `409` if already finished, `404` if unknown or expired |

Every error has one shape, with messages written in the same plain language as the editor:

```json
{ "error": { "code": "cloud_engine_unavailable", "message": "This tool needs Pictoe's cloud engine, which isn't available yet. Your current edits remain safe." } }
```

## What it already does

- **Strict input.** A body must be a JSON object with a string `operation`. A bare list such as
  `["noop"]` is rejected (serde would otherwise accept it; a test caught this).
- **Safe by default.** CORS allowlist, request-size limit, request timeout, a cap on active
  jobs (`503` + `Retry-After`), finished jobs expire after a TTL, and user input is never reflected
  back unsafely.
- **Real cancellation.** Cancelling stops the underlying work, not just the status. A test proves
  it, because with a paid model call a cancel that only *hides* work costs money.
- **Privacy.** Method, path, status and timing are logged. Request bodies never are.
- **Clean lifecycle.** Graceful shutdown on Ctrl-C and SIGTERM (what container platforms send).

## Measured here

Measured in the development sandbox on a trivial endpoint (`GET /health`, 50,000 requests,
64 keep-alive connections, `ab`). **Treat these as order-of-magnitude, not as your hardware or a
real workload.**

| | |
|---|---|
| Release binary | 2.1 MB (LTO, stripped) |
| Idle memory | 4.1 MB |
| Memory after 50,000 requests | 6.1 MB |
| Throughput | about 40,000 requests/s, 0 failures, p99 3 ms |
| Start to first response | under 0.6 s |
| Release build | about 3 minutes with LTO (drop `lto` and `codegen-units` in `Cargo.toml` for faster local builds) |
| Code | about 1,100 lines including tests |

## What this does and doesn't tell you

- **It shows** Rust is comfortable for this job: tiny memory, one small binary, no runtime to
  install, and cancellation and expiry that are easy to reason about and test.
- **It doesn't show** that Rust is *faster for the product*. Real operations spend their time in
  the model provider, so the language won't change that latency. The honest cost is build time
  and more code than a thin TypeScript gateway.
- **It doesn't compare** against a TypeScript gateway. If you want that comparison, build the same
  `/health` and `/jobs` in TypeScript and measure it the same way.

## The engine seam (B3, first slice)

Cloud work goes through one trait, `engine::Engine`, so a provider can be swapped without touching
a route. A job runs the engine's future under `PICTOE_JOB_TIMEOUT_SECS`; cancelling the job drops
that future, which is what stops the provider call (a test proves it). A mask can only be built
through `MaskBitmap::new`, which enforces the editor's limits (each side 1 to 1024 pixels, exactly
one byte per pixel), so the service can never hand the editor a mask it would refuse.

What an engine says when it fails goes to the logs. The editor only ever gets one of three fixed
plain-language messages (`engine_rejected_image`, `engine_failed`, `engine_timed_out`), and a test
checks that nothing the engine said reaches the response. The photo lives only inside the running
job: it is not stored, not logged (`Debug` prints a size, never bytes) and not echoed.

The shipped binary has **no engine**, so `segment_subject` is still `501`. The tests drive the
real router with a scripted stand-in (`tests/support`), which is never part of the service.

## Protection in front of a paid engine (B3, second slice)

There are no accounts yet, so the guards use what exists: the client's network address and a
count of engine jobs. Only jobs that really use the engine are counted. `noop` is free, and a
request that is refused for any other reason (no photo, wrong format, too large, over capacity)
never uses up anyone's allowance.

- **Per client:** `PICTOE_RATE_LIMIT_JOBS` per `PICTOE_RATE_LIMIT_WINDOW_SECS`. IPv6 clients are
  counted by their /64 so rotating addresses doesn't dodge it. Behind a proxy, set
  `PICTOE_CLIENT_IP_HEADER`; the *last* address in that header is used (the one your own proxy
  added), never the first (the client can write that). Addresses are never logged.
- **Whole service:** `PICTOE_DAILY_JOB_CAP` per 24 hours from the first job. A job that could not
  start (the service was full) gives its unit back.
- **Honest limits:** both counters live in memory. They are per instance and start again from
  zero when the service restarts, and a flood of new addresses can fill the client table (new
  clients are then refused until entries expire, which is the safe way to fail). They are a first
  line of defence, **not a billing control**: also set a hard spending limit at the provider.

## Still to do (see ../ROADMAP.md, Backend track)

- **B1:** done: CI (`fmt`, `clippy`, `test`) and the Dockerfile above. Still undecided: where to host it.
- **B2:** an OpenAPI spec and generated TypeScript types for the editor, and the decision on how
  cloud results stay non-destructive in the edit model.
- **B3:** the engine seam is built (see below). Still to do: a real provider adapter with
  server-side API keys and retry with backoff. (Rate limits and a daily cap are built; see
  above.)
- **B4:** image upload handling with short retention, consent copy in the editor, and no image
  content in logs.
- **Auth:** none yet. Decide how anonymous use is protected once calls cost money.
