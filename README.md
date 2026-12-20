# HomeGuard — Night Shift, Phase 1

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

Patterns from [39: checkpoint and resume](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/39-crash-safe-workflow/index.mjs), [41: scheduled work](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/41-nightly-scheduled-agent/index.mjs) and [52: supervised CLI subagents](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/52-supervise-cli-subagents/index.mjs). This uses in-process workflow handoffs, not the cookbook CLI queue, cron daemon or external coding worker. Defect assignments and research are recommendations only. No remote inventory, firewall collection, Docker/service control, backup or DNS integration, dashboard or simulation engine is included.
