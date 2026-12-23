# HomeGuard — Night Shift

[MIT License](LICENSE) · © 2026 Prathmesh Borkar

HomeGuard gives a network engineer a morning handover after an unattended monitoring shift. Three Omega agents investigate an isolated Docker lab using local Ollama inference. SENTINEL flags changes in authentication, traffic and device inventory. KEEPER checks service health and backups. SCOUT prioritizes follow-up work and researches projects when the lab is quiet.

**[Shift timeline](runs/public/2026-12-23/timeline.jsonl) · [Measured results](runs/public/2026-12-23/summary.json) · [Reviewed parser fix](https://github.com/PrathmeshBorkar/HomeGuard/pull/1) · [Repair workflow](REPAIRS.md) · [SonarQube](https://sonarcloud.io/dashboard?id=PrathmeshBorkar_HomeGuard)**

## December 23 endurance run

HomeGuard completed **425 rounds in 7h 09m 06s after recovery**. The longest interval between consecutive events in that part of the public timeline was 69.226 seconds. Across both segments, HomeGuard credited 8h 00m 01s of monitoring.

| IST | Event |
|---|---|
| Dec 22, 23:54:35 | Monitoring started |
| Dec 23, 00:45:45 | Windows denied a dashboard snapshot rename after 51 rounds |
| 09:50:51 | Operator resumed the saved SQLite checkpoint after a code fix |
| 16:59:57 | Shift finished and generated the morning report |

SQLite stores the shift state before HomeGuard refreshes the dashboard snapshot. The fix lets monitoring continue if Windows locks the snapshot. HomeGuard warns the operator and retries publication on the next save. The public timeline retains UTC timestamps and event types for all 476 rounds and four lifecycle events. Private logs, agent text and databases stay local.

| Measure | Result |
|---|---|
| Agent work | 1,428 of 1,428 tasks completed, zero model failures |
| Observable simulated incidents | 79 detected, zero false positives and zero missed observable incidents |
| Coverage limits | 90 episodes had no usable observation. Monitoring covered 46.81% of elapsed time including the pause. All 5,236 checks at the recorded samples were observable. |
| Approved application container restart | 1.642 s cycle, 1.133 s observed downtime, HTTP readiness restored |
| Morning handover | Zero unresolved incidents. SCOUT recommended Dozzle, AdGuard Home and Beszel for review. |

The lab uses simulated security events and stand-ins for Immich and a Twingate VPS. Restart timings measure a container. The separate parser repair shows how a monitoring defect moves through Tirion, regression testing, SonarQube and human review.

## Try a short demonstration

Use Windows PowerShell with Node 24, Docker Desktop running Linux containers and Ollama serving `qwen3.5:9b`. From a fresh checkout run the following commands. The demo uses synthetic events and does not qualify for endurance credit.

```powershell
npm.cmd ci
npm.cmd run lab:up
npm.cmd run lab:simulate -- auth
npm.cmd run lab:demo
npm.cmd run lab:summary
npm.cmd run lab:simulate -- auto
npm.cmd run dashboard
```

Open [the local dashboard](http://127.0.0.1:3000/). Stop the dashboard with Ctrl+C and use `npm.cmd run lab:down` when finished. The autonomous lab shift section below covers longer runs and explicit lifecycle approvals.

## Phase 7: live operations dashboard

Use Node 24. From the repository root in **a separate Windows PowerShell 5.1 terminal**:

```powershell
npm.cmd run dashboard
```

Open **http://127.0.0.1:3000/** in a browser. The server binds only to this IPv4 loopback address. It will not switch ports or stop an existing listener. No Docker, API keys, CDN, cloud login or frontend install is needed to view recorded evidence. If another application occupies port 3000, close the conflicting application yourself before starting the dashboard. Use Ctrl+C **in the dashboard terminal** to stop the viewer. Starting or stopping it does not start or stop a shift.

- **Latest shift** follows `runs/lab/shifts/progress.json` every five seconds. Select a dated report under Evidence or Morning intelligence to inspect a completed shift. Return to Latest shift for live monitoring. UTC times, credited duration and heartbeat age are distinct: stale (>15 seconds) does not mean running. Demo time never qualifies. Only a finished non-demo shift with six credited hours qualifies.
- Active agent counts, same-sample handoffs, findings, observations and model errors come from recorded `events.jsonl` entries. The sample strip shows up to 40 recorded observations. An observed clear is inferred from later measurements, not exact recovery time. Completed reports use recorded incident closures and availability counts. No raw logs, model messages, credentials or arbitrary report files are served.
- Infrastructure reflects **recorded lab probes**, not live Docker inspection. An unknown or missing value is not a healthy result. The simulator has no independent health receipt in these files. Photo lifecycle and app container benchmark measurements appear only when recorded. Engineering reflects current repair receipts and Git ancestry, not historical checkout state. SCOUT falls back to a separately labelled research demo when no shift recommendations exist.
- The dashboard process never opens scheduler or shift SQLite databases. It uses read-only queries for separate repair and research receipts. Missing, incomplete or oversized (>16 MiB per file) evidence can leave fields unavailable. A disconnected page warns before showing stale data. Local users with access to the loopback port can see the projected metrics; do not proxy the server publicly.

```powershell
npm.cmd run build
npm.cmd run lint
npm.cmd run test
```

## Phase 6: controlled repair pipeline

See [Repair operator guide](REPAIRS.md) for the reproducible v2 defect, isolated Omega/Tirion worker, revision-bound SonarQube Cloud analysis, approval and rollback procedure. `npm.cmd run repair:demo` uses a **simulated** coding worker. It does not modify the current parser or publish code.

## Phase 5: SCOUT research and Next Homelab Projects

Run in Windows PowerShell 5.1 from the repository root, with Node 24 and the existing dependencies. No new packages, paid APIs, GitHub tokens, Docker lifecycle permissions or installation permissions are required. The demo needs one completed lab shift with `morning.json` and `shift.sqlite` under `runs/lab/shifts`. It opens the latest completed evidence read-only, measures the **current** host, and writes a new report pair, never a replacement morning report.

```powershell
npm.cmd run research:demo
npm.cmd run research:demo -- --offline  # skip public GitHub; local Ollama is still eligible
$latest = Get-ChildItem .\runs\research -Directory -Filter 'demo-*' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
Get-Content (Join-Path $latest.FullName 'research.md') -Raw -Encoding UTF8
$report = Get-Content (Join-Path $latest.FullName 'research.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$report.nextHomelabProjects.metadata | Format-Table name, repositorySource, latestRelease, license, lastPush
```

Optional process settings before a demo or lab shift:

```powershell
$env:RESEARCH_INSTALLED = 'Prometheus,Restic' # locally declared services or capabilities, comma-separated
$env:RESEARCH_OFFLINE = '1'                   # no public lookups
$env:RESEARCH_DISABLED = '1'                  # disable unattended research only
# Clear the overrides when done:
Remove-Item Env:RESEARCH_INSTALLED,Env:RESEARCH_OFFLINE,Env:RESEARCH_DISABLED -ErrorAction SilentlyContinue
```

**Priority and recovery.** During `lab:shift` / `lab:resume`, SCOUT waits for at least three rounds, no open incidents, no active photo window and at least 15 seconds of spare time after reserving five seconds for the next scheduled work. The research worker runs independently for at most 50 seconds and is terminated before the next round or shutdown. Short demo shifts skip it. One finished receipt per shift is reused on resume. Interrupted attempts can retry unfinished requests or inference; completed endpoint lookups are cached. `runs/research/scout.sqlite` holds endpoint cache, rate-limit pause, timestamps, SCOUT activity and results. The morning report re-scores completed research against final lab incidents. No idle window or no completed receipt yields an explicit unavailable section, not invented findings.

**Privacy and provenance.** Only anonymous GETs to the eight fixed public GitHub repositories and their latest release endpoints leave the host for research. No private query terms, tokens, log records or inventory go to GitHub. The external catalog is Uptime Kuma, Restic, Netdata, Grafana, Prometheus, AdGuard Home, Beszel and Dozzle. Each request has a 2.5-second timeout. Metadata is reused for 24 hours. HTTP 403/429 or an exhausted quota pauses requests until at least the indicated reset/retry interval. Offline or unavailable endpoints use individually labelled cached, stale or curated data; missing fields are unknown. Last push is an activity signal, not a guarantee of maintenance. See [GitHub releases](https://docs.github.com/en/rest/releases/releases) and [REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).

**Ranking.** SCOUT considers simulated service inventory, responding endpoints, latest backup status and incident episodes. Physical capacity is a point-in-time 500 ms CPU idle sample, available logical CPUs, free memory and free disk on the workspace volume; this is not Docker VM capacity. No host software scan is performed. Add known tools via `RESEARCH_INSTALLED`; absence in inventory is not proof of absence. Archived repositories, known duplicates, missing Grafana data sources and pilots over known resource limits are excluded. Reserve 512 MiB each for RAM and disk. Pilot budgets are local estimates, not official minimums. Each gap earns 20 points; related episodes add 12 each (cap 36), unhealthy backup adds 15 for Restic, resource headroom adds 5–10 when storage is known, and a push within 180 days adds 5. The existing Omega SCOUT agent asks loopback `qwen3.5:9b` to choose among eligible projects for a four-point bonus. A timeout or invalid answer leaves deterministic scores intact. Return at most three distinct capabilities; ties sort by name. JSON retains metadata, scoring and evidence. Markdown includes pilot, security, conflict and rollback guidance. **All installations require human approval; no installer exists.**

**Repair history.** Reports distinguish historical ticket state from `integration`. Only a live candidate verified by `git merge-base --is-ancestor <revision> HEAD` is marked integrated. A missing Git object or failed check is unverified, simulated receipts stay simulated, and original SQLite receipts are never rewritten. Ancestry does not detect equivalent squash merges, cherry-picks or subsequent reverts.

## Phase 4: autonomous lab shifts

Use Windows PowerShell, Node 24, Docker Desktop (Linux containers), and Ollama with `qwen3.5:9b`. Run from the repository root. The lab gateway defaults to **127.0.0.1:18080**. Run `npm.cmd ci` once, then `npm.cmd run lab:up` if the lab is not already running. The independent simulator should be in automatic mode (`npm.cmd run lab:simulate -- auto` to leave a manual fixture). The scheduler never selects simulator incidents.

```powershell
npm.cmd run lab:demo       # at least three Omega rounds, continuing through any approved photo window
npm.cmd run lab:progress   # separate terminal; latest atomic snapshot, no writer lock
npm.cmd run lab:summary    # Markdown for latest completed run if latest is finished
npm.cmd run lab:evaluate   # only after completion, with hg-simulator still running
```

`lab:summary` and `lab:evaluate` accept `-- <shift-uuid>` to select older evidence. Keep the simulator volume. A missing history is not proof of a healthy lab. The evaluator refuses to run while a shift is unfinished. For unattended monitoring, keep Windows awake and run only when ready:

```powershell
$env:LAB_SHIFT_HOURS = '8'          # 6–168 whole hours
$env:LAB_INTERVAL_SECONDS = '60'   # 5–3600 seconds
npm.cmd run lab:shift              # foreground; no lifecycle actions by default
# Ctrl+C requests a pause; allow the current agent work and cleanup to finish.
npm.cmd run lab:resume             # same saved shift and settings, also resumes demos
```

These commands use shell environment variables, not the original host `.env` settings. Monitoring is serial, measured start-to-start; a slow round delays the next one rather than launching overlapping work. One exclusive SQLite scheduler lock covers demos, shifts and resumes. A paused shift blocks new ones. The progress heartbeat may be stale after a hard crash; check its age and resume. The clock credits monitored work and scheduled waits using paired wall/monotonic samples, rejecting gaps over 1.6 s or substantial clock discrepancies. This conservatively drops long event-loop stalls too. No time between processes is credited. Qualification requires a completed non-demo run of at least six credited hours, not simply six hours since launch.

### Explicit lifecycle approval

Without flags, **no containers are changed**. The following is an opt-in example, not a setup step. Use only the flags for the operations you authorize. Repeat exactly the same approvals on `lab:resume`. They also work with `lab:demo` for a short controlled test.

```powershell
$env:LAB_PHOTO_OFFSET_SECONDS = '300'  # after shift start, wall time
$env:LAB_PHOTO_WINDOW_SECONDS = '300'  # maximum 3600
npm.cmd run lab:shift -- --approve-photos --approve-benchmark
```

- `--approve-photos` lets KEEPER start/stop **hg-immich only** and check its simulated readiness. It reconciles against absolute window times after restart, stops it outside the window and on pause, and verifies Docker state. The shift-launched substitute also checks its own expiry. Demo defaults: offset 0, window 10 s. Do not run a competing manual photo test. An unavailable Docker daemon can prevent cleanup; inspect `lab:status` and resume once restored.
- `--approve-benchmark` permits one **hg-app container** stop/start after a round with a ready, running app. Failed preconditions defer it. A durable restore intent precedes stopping; after an interruption the scheduler restores running state without repeating the shutdown. No timings are invented for incomplete attempts. This is **not VM or physical server boot time**. Shutdown measures the Compose stop command; startup includes running-state verification. HTTP readiness is time from verified running to a successful readiness probe. Observed downtime is from stop completion to that probe; total cycle includes shutdown. These include command and polling overhead. First successful measurement has no historical delta.
- Lifecycle operations use fixed Compose arguments, project `homeguard-lab` and the local Docker Desktop Linux named pipe. No model receives lifecycle tools. Ollama selects only validated, finding-specific follow-ups. Model failures retain deterministic measurements and are counted.

### Evidence and scoring

Private `runs/lab/shifts/<uuid>/` holds `shift.sqlite` (samples, task receipts, Omega checkpoints, incidents and journal), `baseline.json`, `events.jsonl`, `history.json`, `morning.md` and `morning.json`. Preserve these with the scheduler database in the parent directory. Baseline changes during a pause must be reverted before resuming. The previous completed shift of the same mode supplies historical counts; compare round counts too. Sample availability is not continuous uptime. An incident stays one occurrence until cleared; a recurrence opens a new timeline. P1/P2 priorities and model recommendations are advisory. The standalone Phase 3 database and host overnight evidence are not used for shift storage.

Only `lab:evaluate` reads `/truth/history.jsonl`. It produces `evaluation.json` separately, never feeding truth to monitoring. Each continuous expected signal counts once; `mixed` expands into nine signals. An observable but missed episode is a false negative; missing probes or an event entirely between samples make it unobservable. Consecutive unexpected detections count once. Coverage includes matched samples, usable sensor checks and monitored time fraction. Latencies are milliseconds from known transitions to sampled detection/clearance; carry-in detection or unobserved recovery is `null`. Timestamps assume synchronized host/container clocks and each simulator state lasts to its next transition. The reported agent completion rate counts durable task receipts, separately from model failures.

## Phase 3: isolated virtual home lab

Use Node 24 and Docker Desktop in Linux container mode on Windows. Run `npm.cmd ci` once from the project root. Start Ollama with `qwen3.5:9b` available. HomeGuard runs on Windows, not in Compose. Existing smoke/dev/shift/resume modes do not target the lab.

```powershell
# Default gateway is 127.0.0.1:18080. Set LAB_PORT in each shell to override it.
$env:LAB_SEED = '42'     # integer, set before up
$env:LAB_SECONDS = '180' # nominal interval, 5 to 86400 seconds

docker compose -f lab/compose.yaml --profile photos config --quiet
npm.cmd run lab:up
npm.cmd run lab:status
npm.cmd run lab:simulate -- healthy
npm.cmd run lab:check
npm.cmd run lab:simulate -- mixed
npm.cmd run lab:round
npm.cmd run lab:report
npm.cmd run lab:simulate -- healthy
npm.cmd run lab:round    # measure recovery
npm.cmd run lab:simulate -- auto
# When finished:
npm.cmd run lab:down
```

`lab:check` probes the current state and exits nonzero on findings (expected during incidents); it does not persist a round. `lab:round` captures one real sample and runs all three Omega agents. Repeat for monitoring, e.g. `1..12 | ForEach-Object { npm.cmd run lab:round; Start-Sleep -Seconds 60 }`. Only sampled events can be detected. After interruption rerun `lab:round` to finish the same sample. `lab:report` prints the latest completed brief and open investigations. The existing overnight scheduler and its evidence are separate.

### Controls and isolation

- Compose project `homeguard-lab` uses a dedicated internal network. Only the unprivileged Nginx gateway also joins a project ingress bridge because Docker Desktop cannot publish an internal-only port. It binds to IPv4 loopback and proxies a fixed list of read-only routes. No other ports, Docker socket, host network, personal files or credentials are shared. Source/config mounts are read-only. The ingress bridge is not an outbound firewall for Nginx. Do not expose the gateway publicly.
- `hg-nginx` writes JSON access logs to Docker stdout. Try `Invoke-RestMethod "http://127.0.0.1:$env:LAB_PORT/app/ready"` with the override above. `/health` checks Nginx. `/app/health`, `/app/ready` and `/app/snapshot` expose availability, version, uptime and synthetic pressure. `hg-vps` is a Twingate substitute, not a connector. Its synthetic per-minute web and authentication counters are records, not requests to Nginx. `lab/baseline.json` supplies expected devices, services and rules.
- `hg-dns` answers only fixture A queries on internal UDP 5353 (`app.lab` and `photos.lab`, documentation addresses). Its HTTP snapshot performs a real UDP lookup of `app.lab`. `hg-backup` writes a synthetic file and SHA-256 manifest on first observation, state changes and hourly refresh. KEEPER recomputes the digest on Windows and checks a 24-hour freshness limit. No real backup or firewall is touched.
- `hg-simulator` starts healthy, alternates healthy periods with seeded cases at 75–125% of the configured interval, and keeps its history in the simulator-only `truth` volume. Restart with the same seed for the same automatic case and delay sequence, not identical timestamps. Only current state reaches service containers. The host collector reads HTTP measurements, not volume contents, environment, Docker logs or ground truth. Docker administrators still control the volumes.
- `npm.cmd run lab:simulate -- <case>` holds one case until another selection or simulator restart. Cases: `auth`, `web`, `device`, `firewall`, `app`, `dns`, `missing`, `stale`, `corrupt`, `format`, `pressure`, `healthy`, `mixed` (default). `auto` resumes scheduling. Deliberate app and DNS failures can turn container health red; restore `healthy` and allow several checks. No traffic flood, login attempt or memory stress is generated.
- Optional photo test: `npm.cmd run lab:simulate -- photos 10 120` waits 10 seconds, starts the `photos` profile's Immich substitute, then stops it after 120 healthy-start seconds. Keep that terminal open. In a second shell set the same port and `$env:LAB_PHOTOS='1'` while running checks; `Remove-Item Env:LAB_PHOTOS` afterward. It is not Immich and stores no photos.
- `lab:down` targets this Compose project including the optional profile, without removing named volumes. The memory limits total 1,056 MiB with all services; Docker Desktop, host Node and Ollama are additional. Initial image pulls require network access.

### Evidence and interpretation

`runs/lab/monitor.sqlite` stores raw samples, deterministic findings, incidents, checkpoints and task receipts. `runs/lab/events.jsonl` and per-sample `.txt` reports are private. Retain the database for recovery. Incident identity is the active finding code; repeated samples update rather than duplicate it. Recovery is elapsed time between observed samples, not exact downtime. SENTINEL flags at least 5 failures or 100 client requests in a one-minute record, inventory drift and unsupported telemetry. KEEPER checks service state, DNS, backups and synthetic memory ≥90%. SCOUT combines both sets and prioritizes without claiming a common cause. Ollama gets only derived facts and handoffs, and can select only validated follow-ups; an unavailable model leaves deterministic findings intact. No model receives command tools.

See [example incident report](lab/example-report.md). Run `npm.cmd run build`, `npm.cmd run lint`, `npm.cmd run test` and `npm.cmd run smoke` for local regression checks.

## Original host monitoring workflow

Read-only local lab watch for the WeMakeDevs Night Shift Hackathon (Sonar and Future AGI). Requires Node.js 24. Run from the repository root in Windows PowerShell. `npm.cmd` avoids a blocked `npm.ps1` without changing execution policy.

```powershell
node -v
npm.cmd ci
Copy-Item .env.example .env # first setup only
npm.cmd run build
npm.cmd run lint
npm.cmd run test
npm.cmd run smoke  # one synthetic round, no model or .env needed
```

For real local observations, start Ollama and check `ollama list`. If missing, install the model with `ollama pull qwen3.5:9b`. Keep the computer awake and plugged in. Leave `OFFLINE=false` for real work.

```powershell
npm.cmd run dev   # one round using .env
npm.cmd run shift # foreground overnight process
# After a stop or crash, from the same folder:
npm.cmd run resume
```

`SHIFT_HOURS` defaults to 8 (6–168); `INTERVAL_SECONDS` defaults to 300 (1–3600, integer pause after each round). `OFFLINE=true` uses synthetic data for the entire shift and does not qualify as a live demonstration. The CLI uses Node 24's native TypeScript support; build emits JavaScript under dist. No scheduler service is installed.

## Runtime and recovery

Live observations come directly from the host. Qwen selects a routine follow-up from a validated list for each agent. Interface counts alone cannot establish inbound reachability. The final JSONL event, `report_ready`, includes measured runtime in milliseconds for shifts created with this version.

- The SDK defines three tool-free agents. Omega Core executes an ordered workflow. SENTINEL reviews counts of local network interfaces and IPv4 bindings. KEEPER receives its finding plus host uptime and free memory. SCOUT prioritizes both findings for review. Offline providers check that the synthetic login burst and missed backup actually reach the next agent.
- A custom Omega provider calls only loopback Ollama with qwen3.5:9b. Three attempts per agent, 60 seconds each; failures are logged and yield a degraded finding instead of stopping monitoring. Model text is advisory and may be wrong. No command execution, infrastructure writes, or approval bypass exists. Any future disruptive operation requires explicit operator approval; Phase 1 cannot execute one even with approval.
- The CLI owns recurrence. Completed round time and measured waits count toward the duration, not time between processes. Ctrl+C requests a stop after in-flight work; a wait is interruptible. An abrupt crash can extend the shift by the unrecorded portion. Resume uses saved settings, not new .env values. Only one process per mode can hold its SQLite database. Restart an interrupted demo with its original command.
- `runs/overnight`, `runs/dev` and `runs/smoke` hold private SQLite state, timestamped JSONL and a plain-text morning report per completed shift. Reports list findings chronologically, including each round's SCOUT priorities. Treat these unencrypted files as sensitive. The existing .gitignore excludes them. Do not move them into runs/public.
- Each round saves its observations and synchronous Omega superstep checkpoints. Task receipts use shift UUID, round and agent. A crash between a committed receipt and a checkpoint reuses the receipt. An unfinished inference without a receipt can run again. SQLite, not the append-only log, is authoritative.

## Omega references and scope

Installed Future AGI 1.8.3: `omega-sdk` exposes `agent`; workflow builders, registries and `AgentWorkflowRunner` come from `omega-core`. `omega-memory` is installed; HomeGuard uses Node's SQLite API for the operational ledger, not semantic memory.

Patterns from [39: checkpoint and resume](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/39-crash-safe-workflow/index.mjs), [41: scheduled work](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/41-nightly-scheduled-agent/index.mjs) and [52: supervised CLI subagents](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/52-supervise-cli-subagents/index.mjs). This uses in-process workflow handoffs, not the cookbook CLI queue, cron daemon or external coding worker. Defect assignments and research are recommendations only. The original host workflow does not collect remote inventory or manage services. Phase 3 adds only isolated lab telemetry and lab lifecycle controls, not production management or a dashboard.
