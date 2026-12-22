# HomeGuard — Night Shift

## Phase 6: controlled repair pipeline

See [Repair operator guide](REPAIRS.md) for the reproducible v2 defect, isolated Omega/Tirion worker, revision-bound SonarQube Cloud analysis, approval and rollback procedure. `npm.cmd run repair:demo` uses a **simulated** coding worker. It does not modify the current parser or publish code.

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
