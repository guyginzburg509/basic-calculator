# Calculator — API + React UI

A calculator for the four basic arithmetic operations (**add, subtract, multiply, divide**), built as:

- **`api/`**: a REST API in Node.js (Fastify), with decimal-accurate arithmetic, a strict error contract,
  security hardening, logs, metrics, health checks and graceful shutdown.
- **`web/`**: a React (Vite) UI on top of the API, with friendly error messages (overflow, division by zero,
  network failures, …).
- **Tests**: 262 automated tests: API 167 and UI 70 at **100% coverage** (statements, branches, functions,
  lines; the test run fails below 100%), plus 25 end-to-end browser tests against the running Docker stack.

Architecture, the API and error contract, the edge-case list and the quality-attribute trade-offs are documented
in **[Design/DESIGN.md](Design/DESIGN.md)**.

---

## Project structure

```
Basic Calculator/
├── api/                     REST API (Node.js + Fastify)
│   ├── src/domain/          pure arithmetic: operations, registry, calculator, errors
│   ├── src/http/            routes, error→problem mapping, metrics
│   ├── src/app.js           app factory (used by tests and server)
│   ├── src/server.js        startup + graceful shutdown
│   ├── test/unit/           domain, config, server lifecycle, error mapping
│   ├── test/integration/    HTTP tests for every endpoint and error code
│   ├── Dockerfile, .env.example
├── web/                     React UI (Vite)
│   ├── src/                 App.jsx, api/client.js, parseOperand.js, messages.js
│   ├── test/                component + client + parsing tests (Vitest)
│   ├── e2e/                 end-to-end browser tests (Playwright)
│   ├── Dockerfile, nginx.conf
├── docker-compose.yml       runs API + UI together
├── Design/DESIGN.md         design document
├── README.md                this file
├── LLM_Transcript/          full AI session transcript (see "How AI was used")
├── scripts/                 export-transcript.mjs, package-submission.ps1
└── Assignment/              the original task
```

## Prerequisites
- **Node.js 20 or newer** (developed with Node 22) and npm
- Optional: Docker Desktop, to run with `docker compose`

## Run it locally

**1. API** (terminal 1):
```bash
cd api
npm ci
npm start                 # http://localhost:3000
```

**2. UI** (terminal 2):
```bash
cd web
npm ci
npm run dev               # http://localhost:5173  (proxies /api → localhost:3000)
```
Open http://localhost:5173, enter two numbers and click an operation.

### Or with Docker
```bash
docker compose up --build
# UI:  http://localhost:8080
# API: http://localhost:3000
```

### Configuration
Every setting is an optional environment variable. See [`api/.env.example`](api/.env.example) for `PORT`,
`LOG_LEVEL`, `CORS_ORIGINS`, `RATE_LIMIT_MAX`, `BODY_LIMIT_BYTES`, timeouts and so on. Invalid values stop the
server at startup with a clear message.

## Run the tests
```bash
cd api && npm test               # 167 tests
cd api && npm run test:coverage  # + coverage report (fails if < 100%)

cd web && npm test               # 70 tests
cd web && npm run test:coverage
```
The HTML coverage report is written to `coverage/index.html` in each package.

### End-to-end tests (real browser → nginx → API, in Docker)
25 Playwright tests drive the real UI in Chromium against the running Docker stack. They cover the four
operations, overflow, underflow, division by zero, precision warnings, client-side validation, keyboard use,
security headers, and injected network faults (API down, HTML 502, slow API, catalogue failing to load).
```bash
RATE_LIMIT_MAX=1000 docker compose up -d --build   # from the project root (raised limit: see below)
cd web
npx playwright install chromium                    # first time only
npm run test:e2e
```
Every test reloads the page from the same IP, so one run uses a large part of the default budget of 100 requests
per minute. Back-to-back runs against the default stack would correctly get `429 Too many requests`, hence the
raised limit for test runs.

## Using the API

```bash
curl -X POST http://localhost:3000/api/v1/add      -H "content-type: application/json" -d '{"a": 0.1, "b": 0.2}'
# {"operation":"add","a":0.1,"b":0.2,"result":0.3,"warnings":[]}

curl -X POST http://localhost:3000/api/v1/divide   -H "content-type: application/json" -d '{"a": 1, "b": 0}'
# 422 {"type":"urn:calculator:problem:division-by-zero","title":"Division by zero","status":422,
#      "detail":"The divisor (b) must not be zero.","code":"DIVISION_BY_ZERO","requestId":"…"}

curl -X POST http://localhost:3000/api/v1/multiply -H "content-type: application/json" -d '{"a": 1e308, "b": 10}'
# 422 … "code":"OVERFLOW" …
```

| Endpoint | Description |
|---|---|
| `POST /api/v1/add` · `subtract` · `multiply` · `divide` | Body `{ "a": number, "b": number }` |
| `GET /api/v1/operations` | Lists the supported operations (the UI builds its buttons from this) |
| `GET /health/live`, `GET /health/ready` | Liveness and readiness probes |
| `GET /metrics` | Prometheus metrics |

Errors use the RFC 7807 format with a stable `code`: `VALIDATION_ERROR`, `INVALID_NUMBER`, `MALFORMED_JSON`,
`DIVISION_BY_ZERO`, `OVERFLOW`, `UNDERFLOW`, `NOT_FOUND`, `METHOD_NOT_ALLOWED`, `PAYLOAD_TOO_LARGE`,
`UNSUPPORTED_MEDIA_TYPE`, `RATE_LIMITED`, `INTERNAL_ERROR`. Design/DESIGN.md §3 has the full table.

## Packaging the submission
```bash
node scripts/export-transcript.mjs                                       # refresh LLM_Transcript/ from the session log
powershell -ExecutionPolicy Bypass -File scripts/package-submission.ps1  # → ../Calculator-Submission.zip (no node_modules)
```

---

## How AI was used

**Tool:** [Claude Code](https://claude.com/claude-code) (model: Claude Opus 5.5) inside VS Code, as an agent that
reads files, runs commands and tests, and writes code. The whole session is in
[`LLM_Transcript/`](LLM_Transcript/): the raw session log (`.jsonl`) and a readable text version (`TRANSCRIPT.txt`).

### Workflow
1. **Design before code.** I gave Claude the assignment (in Hebrew) and my priorities: the API first, a React UI
   if time allows, and an emphasis on extensibility, scalability, observability, reliability, testability,
   resilience, security, deployability and trade-offs. I explicitly asked to *talk about the design before
   coding*, so the session started in **plan mode**: Claude could read and propose, but not write code.
2. **Human decisions on the key trade-offs.** Claude asked four design questions, each with a recommendation and
   its trade-offs. I accepted three (Fastify, decimal.js, JavaScript + JSDoc) and **overrode one**: I chose
   *one endpoint per operation* instead of the recommended single `/calculate` endpoint. Claude adapted the design
   to keep it extensible by generating the routes from an operation registry.
3. **Iterating on the plan with feedback.** I rejected the first plan and asked for four changes:
   (1) copy the session transcript into the project at the end, (2) think through edge cases, document them,
   implement them and test them, (3) aim for 100% coverage, (4) design how errors such as overflow are reported in
   both the API and the UI. The revised plan added the error-code table, the edge-case list and enforced coverage
   thresholds. I also clarified mid-turn *when* the transcript copy should happen.
4. **Implementation in layers, verified at every step.** Domain and unit tests, then the HTTP layer and
   integration tests, then the production concerns, then the UI. After each step Claude ran the tests and the
   real server (`curl`) rather than assuming the code worked.

### Checking the model's output: real issues caught during the session
Running and testing everything surfaced several places where the first version was wrong or unverified. These were
fixed instead of being taken on trust:
- **Fastify coerces types by default** (`"5"` would silently become `5`) and silently strips unknown fields. Both
  defaults were turned off, and tests prove `"5"` and extra fields are rejected.
- **`1e309` in JSON becomes `Infinity`.** The schema rejected it with an unhelpful *"must be number"*. A dedicated
  check now returns `INVALID_NUMBER` with the field name.
- A **prototype-pollution error branch** written on the assumption that Fastify reports `__proto__` with its own
  error message. Probing showed Fastify reports it as generic invalid JSON, so the dead branch was removed and the
  test kept only the true assertions (400, and no pollution).
- A **"stale response" guard in the UI** turned out to be unreachable, because buttons are disabled during a
  request. The coverage gate flagged it; it was removed, and its test was replaced with real ones (re-enable after
  error, clear the result on validation failure).
- **Docker:** a background `docker build` looked successful (exit code 0) but had actually failed because the Docker
  daemon wasn't running; the exit code came from a `| tail` pipe. The claim was corrected, and unverified statements
  (e.g. image size) were removed from DESIGN.md.
- A Fastify **deprecation warning** found during the first real server run was fixed.
- **Testing the real Docker stack found a design bug:** behind nginx, every user arrived from nginx's IP, so all
  users shared **one** rate-limit bucket. A `TRUST_PROXY` setting was added. The first version (a hop count) passed
  code review but **failed its test**: probing showed Fastify's hop-count form ignored the header, so the setting
  became a list of trusted proxy addresses.
- **The fix had a hole, also found by testing the running stack:** nginx *appended* to a client-supplied
  `X-Forwarded-For`, so a fake header still got through. nginx now overwrites it, and three spoofed IPs were shown
  to resolve to the real client.
- **The first E2E run had 17 of 25 tests failing.** The cause was environmental: one browser per core on a 28-core
  machine plus Docker made page loads time out. Workers are now capped at 4. A later failing run turned out to be
  the rate limiter correctly returning 429 ("Retry in 18s" was visible in the page snapshot), so the docs explain
  how to raise the limit for test runs.
- **The colourful UI restyle made the E2E suite slow and flaky** (3 s → 47 s). Experiments isolated the cause:
  the animated background under a blurred card was repainted every frame. The animation was removed, and the
  measurements are documented in DESIGN.md §7.8. Screenshots of the new UI also revealed two layout bugs (buttons
  wrapping 3 + 1 on mobile because the card collapsed to its content width, and long results wrapping), which were
  fixed and re-checked visually.

### What stayed human
The priorities and scope (API first, UI as a stretch), the final call on every design question, the overridden
API-shape decision, the extra requirements (edge cases, 100% coverage, error reporting, transcript) and the review
of the plan before any code was written.
