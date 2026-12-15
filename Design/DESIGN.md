# Calculator – Design Document

A calculator for the four basic arithmetic operations, delivered as a **REST API (Node.js + Fastify)** with a
**React UI**. This document explains the architecture, the API and error contract, the edge cases, and how each
quality attribute (extensibility, scalability, observability, reliability, testability, resilience, security,
deployability) was addressed, including the trade-offs made.

---

## 1. Goals and non-goals

**Goals**
- Correct `add`, `subtract`, `multiply`, `divide`, including the awkward cases (floating point, overflow, division by zero).
- A clear, stable, machine-readable error contract that a UI (or any client) can rely on.
- Production-shaped code: observable, secure by default, testable, and deployable as containers.
- 100% test coverage (statements, branches, functions, lines), enforced by the test runner.

**Non-goals (deliberately out of scope)**
- Expressions such as `2 + 3 * 4`, history, memory keys, or user accounts.
- Arbitrary-precision **inputs and outputs** (see §5, *Precision trade-off*).
- Authentication: the calculator is public and holds no data (see §7.7).

---

## 2. Architecture

All diagrams in this document are also stored as Mermaid sources in [`diagrams/`](diagrams/)
(`01-architecture.mmd` … `06-deployment.mmd`), ready to render as PNG or PDF, e.g.
`npx @mermaid-js/mermaid-cli -i diagrams/01-architecture.mmd -o diagrams/01-architecture.png -s 2 -b white`.

```
            ┌─────────────────────────── web (React + Vite, served by nginx) ───────────────────────────┐
 Browser ──►│  App.jsx ─► parseOperand (instant field validation) ─► api/client.js (timeout, ApiError)  │
            └──────────────────────────────────────────┬────────────────────────────────────────────────┘
                                                       │ same origin: /api/* is proxied
            ┌──────────────────────────────────────────▼──────── api (Node.js + Fastify) ──────────────┐
            │ HTTP layer (src/http, src/app.js)                                                         │
            │   helmet · CORS · rate limit · body limit · request id · JSON schema (strict) · metrics   │
            │   routes generated from the registry · central error handler → RFC 7807 problem+json     │
            │ ──────────────────────────────────────────────────────────────────────────────────────── │
            │ Domain layer (src/domain) – pure JavaScript, no framework imports                         │
            │   registry (add/subtract/multiply/divide) · calculator (decimal math + range checks)      │
            │   typed errors with stable codes                                                          │
            └───────────────────────────────────────────────────────────────────────────────────────────┘
```

The same architecture as a Mermaid diagram (source: [`diagrams/01-architecture.mmd`](diagrams/01-architecture.mmd)):

```mermaid
flowchart LR
    user(["Browser"])

    subgraph WEB["web: React + Vite, served by nginx"]
        direction TB
        app["App.jsx"] --> parse["parseOperand<br/>instant field validation"] --> client["api/client.js<br/>timeout, ApiError"]
    end

    subgraph API["api: Node.js + Fastify"]
        direction LR
        subgraph HTTP["HTTP layer: src/http, src/app.js"]
            direction TB
            mw["helmet · CORS · rate limit<br/>body limit · request id<br/>strict JSON schema · metrics"]
            routes["routes generated<br/>from the registry"]
            eh["central error handler<br/>RFC 7807 problem+json"]
            mw --> routes --> eh
        end
        subgraph DOMAIN["Domain layer: src/domain<br/>pure JavaScript, no framework imports"]
            direction TB
            reg["registry<br/>add · subtract · multiply · divide"]
            calc["calculator<br/>decimal math + range checks"]
            errs["typed errors<br/>stable codes"]
            reg --> calc --> errs
        end
    end

    user --> app
    client -->|"same origin<br/>/api/* is proxied"| mw
    routes -->|"depends on<br/>(inward only)"| calc
```

Dependencies only point **inwards**: the HTTP layer knows the domain, and the domain knows nothing about HTTP.
The domain can therefore be reused unchanged by a CLI, a queue worker or another transport.

### API source layout

| Path | Responsibility |
|---|---|
| `src/domain/operations/*.js` | One file per operation: `{ name, symbol, description, execute(a, b) }` |
| `src/domain/registry.js` | Validates and freezes the operation list. **The single place to add an operation.** |
| `src/domain/calculator.js` | Converts inputs to `Decimal`, executes, converts back and detects overflow, underflow and precision loss |
| `src/domain/errors.js` | `CalculatorError` subclasses, each with a stable `code`, a suggested `status` and a `title` |
| `src/http/routes/operations.js` | Generates `POST /api/v1/<op>` for each registry entry, plus `GET /api/v1/operations` and `405` handlers |
| `src/http/problem.js` | Maps **any** error to an RFC 7807 problem document |
| `src/http/metrics.js` | Prometheus metrics with a per-app registry |
| `src/http/routes/health.js`, `metrics.js` | `/health/live`, `/health/ready`, `/metrics` |
| `src/config.js` | Validates environment configuration once at startup and fails fast |
| `src/app.js` | `buildApp(config, deps)` factory; does **not** listen, so tests run in-process |
| `src/server.js` | `start()`: listen, signal handling, graceful shutdown (dependencies injected, fully tested) |
| `src/index.js` | 3-line bootstrap |

---

## 3. API contract

### Endpoints

| Method & path | Body | Success |
|---|---|---|
| `POST /api/v1/add` | `{ "a": number, "b": number }` | `200 { operation, a, b, result, warnings[] }` |
| `POST /api/v1/subtract` | same | same |
| `POST /api/v1/multiply` | same | same |
| `POST /api/v1/divide` | same | same |
| `GET /api/v1/operations` | – | `200 { operations: [{ name, symbol, description }] }` |
| `GET /health/live` | – | `200 { status: "ok" }` |
| `GET /health/ready` | – | `200 { status: "ready" }`, or `503 { status: "shutting_down" }` |
| `GET /metrics` | – | Prometheus text format |

Example:
```http
POST /api/v1/add
Content-Type: application/json

{ "a": 0.1, "b": 0.2 }

200 OK
{ "operation": "add", "a": 0.1, "b": 0.2, "result": 0.3, "warnings": [] }
```

Request flow, from click to result or error (source: [`diagrams/02-request-flow.mmd`](diagrams/02-request-flow.mmd)):

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant UI as React UI
    participant N as nginx
    participant F as Fastify HTTP layer
    participant C as Calculator domain

    U->>UI: enter a and b, click an operation
    UI->>UI: parseOperand validates both fields
    alt invalid input
        UI-->>U: field error, no request sent
    else valid input
        UI->>N: POST /api/v1/divide {"a": 1, "b": 0}
        N->>F: proxy, X-Forwarded-For = client IP
        F->>F: rate limit, body limit, strict schema, request id
        F->>C: calculate("divide", a, b)
        alt success
            C-->>F: result and warnings
            F-->>UI: 200 operation, a, b, result, warnings
            UI-->>U: show result and any warning
        else arithmetic error, e.g. b = 0 or overflow
            C-->>F: throws DivisionByZeroError or OverflowError
            F-->>UI: 422 problem+json with code, detail, requestId
            UI-->>U: friendly message and reference id
        end
    end
```

**Why one endpoint per operation?** This was the product owner's choice over a single `POST /calculate`
endpoint. It gives explicit, self-describing URLs, and metrics and logs are labelled by route for free. The
usual drawback of this style is that every new operation needs a new route. We avoid it by **generating the
routes from the registry**, so the extensibility cost stays at "one file plus one line".

### Error contract: RFC 7807 `application/problem+json`

Every error, from any layer, has the same shape:
```json
{
  "type": "urn:calculator:problem:overflow",
  "title": "Result overflow",
  "status": 422,
  "detail": "The result's magnitude exceeds the largest representable number (±1.7976931348623157e+308).",
  "code": "OVERFLOW",
  "requestId": "0b6c3f9e-…"
}
```
Clients branch on `code`, which is stable, and never on `detail`, whose wording may change. `requestId` links what
the user sees to the server logs.

| code | HTTP | When |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Missing or extra field, or wrong type (`"5"`, `true`, `null`, `[1]`, `{}`, a non-object body). Includes `errors: [{ field, message }]` |
| `INVALID_NUMBER` | 400 | Operand out of double range: `1e309` is valid JSON, but `JSON.parse` turns it into `Infinity` |
| `MALFORMED_JSON` | 400 | Unparseable or empty body; prototype-poisoning keys (`__proto__`, `constructor.prototype`) |
| `NOT_FOUND` | 404 | Unknown route or operation (e.g. `/api/v1/modulo`) |
| `METHOD_NOT_ALLOWED` | 405 | e.g. `GET /api/v1/add` (sends an `Allow: POST` header) |
| `PAYLOAD_TOO_LARGE` | 413 | Body larger than `BODY_LIMIT_BYTES` (default 1 KB) |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | Content type is not JSON |
| `DIVISION_BY_ZERO` | 422 | `b == 0`, including `0/0` and `-0` |
| `OVERFLOW` | 422 | The exact result's magnitude exceeds `Number.MAX_VALUE` (≈1.8e308) |
| `UNDERFLOW` | 422 | The exact result is non-zero but rounds to `0` as a double (below 5e-324) |
| `RATE_LIMITED` | 429 | Too many requests (sends a `Retry-After` header) |
| `INTERNAL_ERROR` | 500 | Anything unexpected. Detail is generic and never leaks internals; the full error is logged with the `requestId` |

How the central error handler maps any error to a problem document (source: [`diagrams/03-error-mapping.mmd`](diagrams/03-error-mapping.mmd)):

```mermaid
flowchart TD
    E["Any thrown error"] --> Q1{"CalculatorError?"}
    Q1 -->|yes| D["its own code and status<br/>DIVISION_BY_ZERO, OVERFLOW, UNDERFLOW: 422<br/>INVALID_NUMBER: 400"]
    Q1 -->|no| Q2{"schema validation error?"}
    Q2 -->|yes| V["400 VALIDATION_ERROR<br/>with the list of fields"]
    Q2 -->|no| Q3{"known Fastify error code?"}
    Q3 -->|yes| F["400 MALFORMED_JSON<br/>413 PAYLOAD_TOO_LARGE<br/>415 UNSUPPORTED_MEDIA_TYPE"]
    Q3 -->|no| Q4{"status 429?"}
    Q4 -->|yes| R["429 RATE_LIMITED<br/>with Retry-After"]
    Q4 -->|no| Q5{"other 4xx?"}
    Q5 -->|yes| B["4xx BAD_REQUEST<br/>generic detail"]
    Q5 -->|no| I["500 INTERNAL_ERROR<br/>generic detail, full error logged"]
    D --> P
    V --> P
    F --> P
    R --> P
    B --> P
    I --> P
    P["application/problem+json<br/>type, title, status, detail, code, requestId<br/>+ metric calculator_errors_total by code"]
```

**Why 422 for arithmetic errors?** The request is syntactically valid (so not 400), but the operation cannot be
performed on these values. 422 tells clients "don't retry this as-is", while 5xx would wrongly suggest a server fault.

**Warnings (non-fatal):** `PRECISION_LOSS` is returned in `warnings[]` (with `200`) when an integer result is larger
than 2⁵³ and the returned double is not the exact answer (e.g. `9007199254740991 + 2` returns `…992`, while the exact
answer is `…993`). The result is still useful, but the client is told it is approximate.

### Overflow and errors in the UI
The UI maps each `code` to a plain-language message (`src/messages.js`), for example *"The result is too large to
represent (above ±1.8 × 10³⁰⁸)"*. It shows a `Reference: <requestId>` for support and falls back to the server's
`detail` for codes it doesn't know yet, so new server errors still render sensibly without a UI release. Client-side
failures go through the same `ApiError` shape: `NETWORK_ERROR`, `TIMEOUT` and `UNEXPECTED_RESPONSE` (e.g. an HTML
502 page from a proxy). `PRECISION_LOSS` is shown as an amber warning under the result.

---

## 4. Edge cases

Every row is implemented and covered by at least one automated test.

| Area | Case | Behaviour |
|---|---|---|
| Precision | `0.1 + 0.2`, `0.3 − 0.1`, `1.1 × 3`, `0.3 ÷ 0.1` | `0.3`, `0.2`, `3.3`, `3` exactly (decimal arithmetic) |
| Precision | `1 ÷ 3`, `2 ÷ 3`, `7 ÷ 3` | Nearest double (`0.3333333333333333`, …) |
| Precision | `1e-10 + 1e10` | `10000000000.0000000001` → nearest double |
| Signs | Negative operands, mixed signs | Correct sign rules |
| Zero | `-5 × 0`, `-0 ÷ 5`, `-0 + -0`, `3 − 3` | `0` (negative zero is normalised; `-0` confuses users) |
| Zero | `0 ÷ 5` | `0` |
| Zero | `5 ÷ 0`, `0 ÷ 0`, `5 ÷ -0`, `-5 ÷ 0` | `422 DIVISION_BY_ZERO` (never `Infinity` or `NaN`) |
| Overflow | `1e308 + 1e308`, `-1e308 − 1e308`, `1e308 × 10`, `1e308 ÷ 1e-10`, `MAX × MAX` | `422 OVERFLOW` |
| Boundary | `MAX_VALUE + 0`, `MAX_VALUE × -1`, `MAX_VALUE + 1` | Valid results; `+1` rounds back to `MAX_VALUE` (no false overflow) |
| Underflow | `1e-200 × 1e-200`, `5e-324 ÷ 10`, `-1e-300 ÷ 1e100` | `422 UNDERFLOW` (not a silent, wrong `0`) |
| Boundary | `MIN_VALUE + 0` (5e-324) | Valid |
| Large ints | `MAX_SAFE_INTEGER + 2` | Result plus `PRECISION_LOSS` warning |
| Large ints | `MAX_SAFE_INTEGER + 1` (= 2⁵³, exact), `1e300 × 1` | No warning: the result is exact |
| Input | `"5"` (numeric string) | `400 VALIDATION_ERROR`: **no type coercion** (Fastify coerces by default, so we turned it off) |
| Input | `null`, `true`, `[1]`, `{}`, missing field, extra field | `400 VALIDATION_ERROR` with the field name |
| Input | Body is `[1,2]`, `42`, `null`, `"text"` | `400 VALIDATION_ERROR` |
| Input | `1e309`, `-1e309` | `400 INVALID_NUMBER` |
| Input | `{a:1}`, `{'a':1}`, truncated JSON, `NaN`, empty body | `400 MALFORMED_JSON` |
| Security | `__proto__` / `constructor.prototype` keys | `400 MALFORMED_JSON`; global prototype untouched (asserted) |
| Security | Behind nginx: many users, one proxy IP | Rate-limited per real client (`TRUST_PROXY`) |
| Security | Client sends a fake `X-Forwarded-For` (directly or via nginx) | Ignored: the API trusts only listed proxies, and nginx overwrites the header |
| Security | Body > 1 KB | `413` |
| Security | Form-encoded body | `415` |
| Security | Unsafe incoming `X-Request-Id` (`<script>`, > 64 chars, spaces) | Replaced by a fresh UUID (prevents log injection) |
| Security | Query string on a 404 | Not echoed back in the error detail |
| Security | Internal exception containing a secret | Generic 500; secret not in the response (asserted) |
| HTTP | Trailing slash `/api/v1/add/` | Accepted |
| HTTP | `charset=utf-8` in content type | Accepted |
| HTTP | `GET/PUT/PATCH/DELETE /api/v1/add` | `405` with `Allow: POST` |
| HTTP | `/api/v1/modulo` | `404 NOT_FOUND` |
| Lifecycle | SIGTERM / SIGINT | Readiness turns `503`, in-flight requests finish, exit 0; repeated signals ignored |
| Lifecycle | Shutdown hangs | Forced exit(1) after `SHUTDOWN_TIMEOUT_MS` |
| Lifecycle | `close()` throws; unhandled rejection; uncaught exception | Logged, exit(1) so the orchestrator restarts a clean process |
| UI | Empty field, `abc`, `1.2.3`, `Infinity`, `0x10`, `1 000` | Field error, no request sent |
| UI | `1,5` (comma decimal) | Specific hint: *use a dot* (we don't guess: `1,500` is ambiguous) |
| UI | `1e309` typed | *Number is too large*, no request sent |
| UI | Double-click / clicking while waiting | Buttons disabled while in flight, so no duplicate or racing requests |
| UI | API down, API slow, proxy returns an HTML 502 | `NETWORK_ERROR`, `TIMEOUT` (5 s), `UNEXPECTED_RESPONSE`, each with a friendly message |
| UI | 429 | Message plus *"Retry in Ns"* from `Retry-After` |
| UI | `1e305` result | Shown as `1e+305` |
| UI | Operations can't load | Error plus a Retry button |

**Known limitation:** JSON numbers above 2⁵³ have already lost precision when `JSON.parse` reads them, before our
code runs (e.g. `9007199254740993` arrives as `…992`). Fixing this needs string operands (see §8).

---

## 5. Precision trade-off

| Option | Pros | Cons |
|---|---|---|
| Plain JS numbers | Zero dependencies, fastest | `0.1 + 0.2 = 0.30000000000000004`; overflow silently gives `Infinity` |
| **decimal.js internally, JSON numbers at the edges (chosen)** | Results match what people expect; exact intermediate values let us *detect* overflow, underflow and precision loss instead of silently producing `Infinity` or `0` | One small dependency (~30 KB); results are still doubles at the edge |
| Strings in and out (arbitrary precision) | Exact for any size | Awkward API (`"a": "0.1"`), every client must handle big decimals; overkill for a basic calculator |

`decimal.js` is configured with 40 significant digits (doubles carry ~17) and its own isolated constructor
(`Decimal.clone`), so no other code can change its global settings.

---

## 6. Extensibility

To add an operation (e.g. `power`):
```js
// src/domain/operations/power.js
export const power = { name: 'power', symbol: '^', description: 'a to the power of b', execute: (a, b) => a.pow(b) };
// src/domain/registry.js
export const DEFAULT_OPERATIONS = [add, subtract, multiply, divide, power];
```
That's all. The route `POST /api/v1/power`, its validation, metrics labels, the `/operations` catalogue and the **UI
button** (the UI renders whatever `/operations` returns) all follow automatically. Overflow, underflow and precision
checks apply to the new operation too. A test proves this end to end (`test/integration/platform.test.js`).

What one new operation automatically gets (source: [`diagrams/04-extensibility.mmd`](diagrams/04-extensibility.mmd)):

```mermaid
flowchart LR
    OP["1 new file<br/>operations/power.js"] --> R["1 new line<br/>registry.js: DEFAULT_OPERATIONS"]
    R --> RT["POST /api/v1/power<br/>route + strict schema"]
    R --> CHK["overflow, underflow and<br/>precision checks"]
    R --> M["metrics labelled<br/>operation=power"]
    R --> CAT["GET /api/v1/operations"]
    CAT --> UI["new button in the UI"]
```

Other extension points: the calculator and logger are injected into `buildApp(config, deps)`; the registry validates
names (`^[a-z][a-z0-9-]*$`, so names are always URL-safe) and rejects duplicates at startup.

**Trade-off:** operations are currently binary (`a`, `b`). Unary operations (e.g. `sqrt`) would need an `arity` field
and a schema per operation. We chose not to build that speculatively (YAGNI); the registry is the natural place for it.

## 7. Quality attributes

### 7.1 Scalability
- The API is **stateless**: no sessions or in-memory data. It scales horizontally behind a load balancer.
  Each request is O(1) CPU work of a few microseconds.
- Fastify is one of the fastest Node.js HTTP frameworks, and response schemas use fast JSON serialisation.
- **Trade-off:** the rate limiter keeps counters **per instance in memory**. With N replicas, a client effectively gets
  N × the limit. That is acceptable for this service; with many replicas, switch to the plugin's Redis store
  (a configuration change, no code redesign).
- Node runs one process per container. Scale by running more containers, not with the `cluster` module, which keeps
  the process simple and leaves scheduling to the orchestrator.

### 7.2 Observability
- **Logs:** structured JSON (pino) with request id, method, URL, status and latency. `authorization` and `cookie`
  headers are redacted. The level is set with `LOG_LEVEL`. Log levels follow one policy, so alerts can tell user
  mistakes from abuse and from faults:

  | Level | API (`api/src`) | UI (browser console) |
  |---|---|---|
  | `error` | 5xx with stack trace (server-side only); fatal crash; forced shutdown | Catalogue failed to load; network error, timeout, unexpected response, 5xx |
  | `warn` | Rate limited; malformed or poisoned JSON; oversized body; wrong content type; unsafe `X-Request-Id` replaced; result returned with `PRECISION_LOSS` | Rate limited |
  | `info` | Startup: effective config and registered operations; arithmetic or validation rejections; 404; 405; shutdown start and end with `durationMs` | Result with warnings; arithmetic or validation errors |
  | `debug` | Each calculation with its operands (user data, so off in production by default) | Each calculation; operations loaded; input rejected locally |

  Health and metrics probes log only at `warn`, otherwise their per-request lines every few seconds would drown real
  traffic. Query strings are never logged.
- **UI logs:** a small leveled logger (`web/src/logger.js`) logs `debug` and up in development and `warn` and up in
  production (override with `VITE_LOG_LEVEL`). Its sink can be swapped, e.g. to forward errors to a monitoring
  service. Entries carry the server's `requestId`.
- **nginx access log:** JSON lines with `requestId` (the same id nginx forwards to the API), `requestTime` vs
  `upstreamTime` (is the slowness in nginx and the network, or in the API?) and `upstreamStatus`. While debugging
  flaky E2E runs, a `499` in the old text log could not be traced to an API request; now one id links the two.
- **Tracing:** each request gets an id. An incoming `X-Request-Id` is reused if it is safe (`[A-Za-z0-9._-]{1,64}`),
  so ids can be correlated across services. It is returned in the `X-Request-Id` header and in every error body,
  and nginx generates one for UI traffic.
- **Metrics (`/metrics`, Prometheus):**
  - `http_request_duration_seconds{method,route,status}`: latency histogram. Labelled by route *template* to keep
    label cardinality low; unknown URLs use `route="unmatched"`.
  - `calculator_operations_total{operation,outcome}`: business-level throughput and error rate.
  - `calculator_errors_total{code}`: e.g. alert on an `INTERNAL_ERROR` rate.
  - Default Node process metrics (CPU, memory, event-loop lag, GC).
- **Health:** `/health/live` (restart if failing) and `/health/ready` (stop routing traffic if failing). Both are
  exempt from rate limiting so probes always work.
- **Trade-off:** `/metrics` is on the public port to keep this project simple. In production, expose it only on an
  internal network or port.

### 7.3 Reliability
- A **central error handler** turns every thrown error into a well-formed problem response. No route can crash the
  process or return an HTML error page.
- Domain validation runs **in addition to** schema validation (defence in depth). The calculator rejects `NaN` and
  `Infinity` even when called outside HTTP.
- Overflow, underflow and division by zero are **detected and reported**, never silently returned as
  `Infinity`, `NaN` or `0`.
- Configuration is validated at startup, and all problems are reported at once (fail fast). A typo in `PORT` stops
  deployment instead of causing a runtime error later.

### 7.4 Resilience
- **Graceful shutdown:** on SIGTERM, readiness turns 503 (the load balancer drains this instance), then
  `app.close()` stops new connections and waits for in-flight requests. Requests that arrive while closing get 503.
- **Forced shutdown timeout** (`SHUTDOWN_TIMEOUT_MS`): a stuck connection can't block a deployment forever.
- **Crash-only policy for unknown failures:** an unhandled rejection or uncaught exception leaves the process in an
  unknown state. We log a `fatal` entry and exit(1), and Docker (`restart: unless-stopped`) or Kubernetes starts a
  clean process. The alternative, continuing in a possibly-corrupt state, is riskier.
- **Request and connection timeouts** (`REQUEST_TIMEOUT_MS`) protect against slow-loris clients.
- **Client side:** a 5 s timeout on every request (`AbortSignal.timeout`), and every failure type becomes a friendly
  message. The UI never hangs or shows a raw error.
Graceful shutdown (source: [`diagrams/05-graceful-shutdown.mmd`](diagrams/05-graceful-shutdown.mmd)):

```mermaid
sequenceDiagram
    participant O as Orchestrator (Docker / Kubernetes)
    participant S as server.js
    participant F as Fastify
    participant LB as Load balancer

    O->>S: SIGTERM
    S->>S: lifecycle.ready = false
    LB->>F: GET /health/ready
    F-->>LB: 503 shutting_down, stop routing here
    S->>F: app.close()
    Note over F: in-flight requests finish<br/>new requests get 503
    alt closed within SHUTDOWN_TIMEOUT_MS
        F-->>S: closed
        S->>O: exit 0
    else timeout or close error
        S->>O: exit 1 (forced)
    end
    Note over O,S: unhandledRejection or uncaughtException: log fatal, same shutdown path, exit 1, orchestrator restarts
```

- **Trade-off:** no automatic retries in the UI. Calculations are cheap, and retrying a 4xx/422 is pointless; the
  user can simply click again. Automatic retry with backoff would make sense for 503 and `NETWORK_ERROR` and is a
  small future addition.

### 7.5 Testability
- The pure domain layer is tested without any HTTP.
- `buildApp()` doesn't listen on a port, so HTTP tests use `app.inject()`: fast, in-process, and no port conflicts.
- `start()` takes `build`, `proc` (a signal emitter) and `exit` as injected dependencies, so signals, shutdown
  timeouts and crash handling are tested deterministically without killing the test runner.
- Metrics use a per-app registry, so tests don't interfere with each other.
- The UI receives its API client as a prop, so components are tested with a fake client, and the client is tested
  with a fake `fetch`.
- **Coverage: 100%** of statements, branches, functions and lines in both packages, **enforced** by thresholds in
  `vitest.config.js` / `vite.config.js` (the test run fails below 100%). Only the bootstraps are excluded:
  `api/src/index.js` (3 lines) and `web/src/main.jsx` (mounts `<App/>`). Their logic lives in tested modules.
- **End-to-end tests (Playwright, `web/e2e/`):** 25 tests drive the real UI in Chromium against the running
  Docker stack (browser → nginx → API). Network faults are injected in the browser: API down, HTML 502 from the
  proxy, slow API, catalogue failing to load. Running them against Docker found two real bugs the unit tests could
  not see: the shared rate-limit bucket and the spoofable `X-Forwarded-For` (§7.6).
- **Trade-off:** 100% coverage proves every line and branch *runs*, not that every behaviour is *right*. That is why
  the tests are organised around the edge-case table above rather than around lines.

### 7.6 Security
- **Strict input validation:** JSON schema with `additionalProperties: false`, **type coercion disabled**, and
  unknown fields rejected rather than silently dropped. The defaults Fastify ships with are looser.
- **Prototype pollution:** `onProtoPoisoning` and `onConstructorPoisoning` set to `error`.
- **Body size limit** of 1 KB (a calculator request is about 20 bytes) and a strict content type.
- **Rate limiting:** 100 requests per minute per IP by default (configurable); returns 429 with `Retry-After`.
  Behind a reverse proxy every request arrives from the proxy's IP, which would put **all users in one shared
  bucket** (found while testing the Docker stack). `TRUST_PROXY` lists the proxy addresses allowed to set
  `X-Forwarded-For` (`uniquelocal`, i.e. the private Docker network, in docker-compose), so each real client gets
  its own budget. It is empty by default, because trusting that header from arbitrary clients would let them spoof
  their IP. Both behaviours are tested. We trust *addresses* rather than a hop count: it is stricter, and testing
  showed Fastify's hop-count form did not pick up the header. nginx, as the edge proxy, **overwrites** `X-Forwarded-For` with the real peer address instead of appending to it. The first version appended, and a test against the running stack showed that a client-supplied fake IP got through. **Trade-off:** compose also publishes port 3000 for
  convenience; in production, publish only the proxy.
- **HTTP headers:** helmet (CSP, `nosniff`, frame options, HSTS, …). nginx adds CSP and hides its version.
- **CORS:** allowlist from `CORS_ORIGINS`. In docker-compose the UI calls the API through the nginx proxy on the same
  origin, so CORS is disabled there entirely.
- **No information leakage:** generic 500 details, no stack traces, no query strings echoed back, no `x-powered-by`.
- **Log injection:** untrusted request ids are replaced.
- **No `eval`:** operations are fixed functions looked up by name in a frozen registry. User input is never executed.
- **Containers:** non-root users (`node`, `nginx-unprivileged`), read-only root filesystem for the API,
  `no-new-privileges`, production dependencies only.
- **Supply chain:** few, well-known dependencies; `npm audit` reports 0 vulnerabilities; lockfiles included for reproducible installs;
  `npm ci --ignore-scripts` in Docker.
- **Trade-off:** no authentication. The service is public and stateless and stores no data, so authentication would
  add complexity without protecting anything. Rate limiting covers abuse. If the API became paid or internal, an
  API key or JWT check would plug into a Fastify `onRequest` hook.

### 7.7 Deployability
- **12-factor configuration** through environment variables (`api/.env.example` documents every variable and its
  default), validated at startup.
- **Docker:** multi-stage Alpine images (API: production dependencies only; UI: static files on nginx), a `HEALTHCHECK`, and the
  exec-form `CMD` so Node is PID 1 and receives SIGTERM directly.
- **docker-compose:** `docker compose up --build` starts the API and UI. The UI waits for the API to be **healthy**
  (`depends_on: condition: service_healthy`).
Deployment with docker compose (source: [`diagrams/06-deployment.mmd`](diagrams/06-deployment.mmd)):

```mermaid
flowchart LR
    B(["Browser"]) -->|":8080"| N

    subgraph compose["docker compose"]
        N["web container<br/>nginx-unprivileged, non-root<br/>static React build, CSP headers"]
        A["api container<br/>node:22-alpine, user node<br/>read-only filesystem, no-new-privileges"]
        N -->|"/api/* proxy<br/>overwrites X-Forwarded-For"| A
        A -.->|"HEALTHCHECK /health/ready<br/>web starts only when api is healthy"| A
    end

    PR(["Prometheus, not included"]) -.->|"scrape /metrics"| A
```

- Plain npm scripts (`start`, `dev`, `test`, `test:coverage`) work the same locally and in CI.
- **Trade-off:** no Kubernetes manifests or CI pipeline were included, given the time limit. The health endpoints,
  signal handling and environment configuration are what those need, so adding them is mechanical.

### 7.8 UI design
- **Look:** a frosted-glass card on a colourful gradient background, a dark calculator-style display with gradient
  result text, and one colour per operation (green +, blue −, purple ×, orange ÷). **Operations added later get a
  neutral default colour automatically**, so extensibility (§6) needs no CSS change. Automatic dark mode
  (`prefers-color-scheme`) and a one-column layout on narrow screens.
- **Accessibility:** visible labels, `aria-invalid` and linked field errors, `role="alert"` for errors, an
  `aria-live` display, keyboard focus rings, and `prefers-reduced-motion` turns off all animation.
- **Security:** no web fonts or CDNs (system font stack), so the strict `default-src 'self'` CSP holds.
- **Performance trade-off, measured:** the first version animated the background under the blurred
  (`backdrop-filter`) card, which forces a full repaint and re-blur on every frame. It took the E2E suite from 3 s
  to 47 s, with timeouts. The background is now **static**: the look stays, and the per-frame cost is gone (it matters
  on low-end phones as much as in tests). The blur itself was kept: it is cheap with a GPU, and headless test
  browsers have none, so the E2E suite runs with 2 workers.

## 8. Trade-offs summary and future work

| Decision | Chosen | Alternative | Why |
|---|---|---|---|
| Framework | Fastify | Express | Built-in schema validation, logging and `inject()` mean less glue code for security, observability and testability |
| Language | JavaScript + JSDoc | TypeScript | Delivery time (no build step for the API); JSDoc still gives editor type hints. TypeScript is the first follow-up |
| Precision | decimal.js internally | Plain numbers / strings | Correct results and overflow detection with a JSON-number API (§5) |
| API shape | Endpoint per operation, routes generated | Single `/calculate` | Product choice; generation keeps it extensible |
| Arithmetic error status | 422 | 400 / 500 | Valid request, impossible operation; not a server fault |
| Rate limit store | In-memory | Redis | No extra infrastructure; documented per-instance limitation |
| Unknown errors | Crash and restart | Keep running | A predictable clean state beats a possibly-corrupt process |
| Test runner | Vitest (both packages) | Jest / `node:test` | One runner and one config style for the API and the React UI; fast ESM support |

**Future work:** TypeScript; OpenAPI spec generated from the route schemas (with Swagger UI); OpenTelemetry tracing;
Redis rate-limit store; retry with backoff in the UI for `NETWORK_ERROR` and 503; string operands for arbitrary
precision; unary operations via `arity` in the registry; CI pipeline (lint, test, coverage gate, image build, scan);
Kubernetes manifests with probes wired to `/health/*`.
