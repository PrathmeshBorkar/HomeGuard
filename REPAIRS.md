# HomeGuard repair operator guide

## Compatibility defect

`lab/fixtures/auth-v2.json` is a synthetic, valid one-minute authentication counter:

```json
{"schemaVersion":2,"event":"authentication","windowSeconds":60,"failureCount":9}
```

All four fields are required. No additional fields, string counts, negative numbers, fractional values or unsafe integers are allowed. The expected alert is `auth` at five or more failures, otherwise no alert. The legacy `src/lab/collect.ts` expects `kind: 'auth'`, `seconds` and `failed`, so this valid record produces `format`. Arbitrary malformed data is still `format`, not a coding task. The parent checkout deliberately remains unrepaired for review.

Start in the repository root with Node 24, Git with a configured local commit identity, and `npm.cmd ci`. Only the **committed HEAD** is checked out for validation, not uncommitted changes. Keep the worktrees and SQLite files below `runs/repairs` until review. They are excluded from Git. Do not copy them into public evidence.

```powershell
npm.cmd run repair:demo                 # SIMULATED coding worker; real local tests
npm.cmd run repair:list -- --offline
npm.cmd run repair:status -- --offline
npm.cmd run repair:report -- --offline
```

The demo runs without Docker, credentials or a model. It checks the fixture locally, registers the ticket, creates a detached Git worktree and runs a failing Vitest regression. Omega dispatches a deterministic subprocess instead of Tirion. Local validation can pass, but this mode **never** receives a passing cloud gate or `READY_FOR_REVIEW`.

## Live mode

Install Tirion on PATH and start loopback Ollama with `qwen3.5:9b`. Run from a normal PowerShell terminal; nested Windows sandboxes can prevent Tirion from acquiring its temporary output directory. No Sonar or provider credentials are needed to propose a local change.

```powershell
npm.cmd run repair:run -- --live
npm.cmd run repair:list -- --live
npm.cmd run repair:status -- --live
npm.cmd run repair:resume -- --live
npm.cmd run repair:report -- --live
```

The default for every command is offline. `repair:run` handles the current compatibility ticket or creates it from the fixture; repeat runs return the existing ticket. `repair:resume` continues interrupted work in the selected mode. A blocked live command exits nonzero. No command resets the three-attempt budget. After a locally tested revision exists, resume revalidates the clean candidate and checks the gate without consuming another coding attempt. Changed HEAD or changed candidate requires manual review. If interrupted before a verified revision is saved, the old attempt is quarantined, not trusted or overwritten.

Optional lab source: after updating/recreating the Phase 3 lab services with the new config, use `npm.cmd run lab:simulate -- schema-v2`, then `npm.cmd run lab:round`, then `npm.cmd run lab:simulate -- auto`. This manual case is not part of the randomized schedule. SENTINEL isolates the typed counter and checks its parser result independently of neighbouring records. SCOUT registers the sanitized evidence using a stable component/schema fingerprint. A lab observation creates evidence, **not** an automatic permission to execute a coding worker. Normal lab morning JSON and Markdown include engineering and separately labelled simulated ticket snapshots.

## Worker and validation boundaries

- Live and simulated SQLite ticket stores are distinct. The state history records DETECTED → TRIAGED → REPRODUCED → ASSIGNED → REPAIRING → TESTING → QUALITY_CHECK → READY_FOR_REVIEW, with BLOCKED/FAILED exits. One SQLite writer lock serializes repair workers. Repeat evidence IDs are idempotent. This version targets one defect family, not a general-purpose issue queue.
- Following [Omega cookbook 52](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/52-supervise-cli-subagents/index.mjs), `CommandSubagentRunner` launches a bounded process with SCOUT as parent. Tirion runs headlessly with `--prompt -`, `--deny-tool '*'`, `--prompt-permission-mode fail-on-ask`, ephemeral storage and its own temporary home. Only a fixed task and a reconstructed typed sample go to stdin. No raw logs, shell commands, Sonar token or parent provider credentials are passed. The local sandbox is not an OS read jail; use trusted installed executables, repository, hooks and dependencies.
- Tirion proposes three TypeScript expressions for the v2-to-v1 adapter, not unrestricted code. HomeGuard validates every expression against a closed allowlist, owns the schema guards and regression test, and applies only this insertion to `src/lab/collect.ts`. It never executes arbitrary model output. Direct CLI workspace editing is deliberately disabled.
- The unmodified parser must fail the exact replay with `format` while legacy checks pass. Afterwards the same worktree runs TypeScript, ESLint, all committed Vitest tests plus the new regression, then explicit fixture/legacy/malformed replay. Only the parser and `tests/telemetry-v2.test.ts` may differ. A detached local candidate commit supplies the revision for review; no branch is published, merged or deployed.

## Free plan with automatic GitHub analysis

After approval, publish only the tested candidate to its recorded repair branch. Open a pull request to main. Keep main at the tested parent until verification completes. Set `$env:HOMEGUARD_PR` to the numeric PR number in the original workspace and run `npm.cmd run repair:resume -- --live`. The verifier reads the public GitHub PR and SonarCloud check without credentials. Pending, ambiguous or mismatched checks block review. Retry the same command after the check finishes. The ticket stores the check ID and details URL. Review and merge remain manual.

## Alternative for CI-based branch analysis

Project `PrathmeshBorkar_HomeGuard`, organization `prathmeshborkar`, repository `PrathmeshBorkar/HomeGuard`. This workflow selects [CI-based branch analysis](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/branch-analysis/branch-analysis-setup) because there is no published PR. Check [plan capabilities](https://docs.sonarsource.com/sonarqube-cloud/administering-sonarcloud/managing-subscription/subscription-plans): non-main branch support and PR support differ. A main-only plan or automatic analysis alone is insufficient. Do not use an unrelated main gate. No PR is created.

1. Inspect `runs/repairs/<ticket-id>/review.md`, `regression.txt` and `candidate.patch`. Check the candidate SHA, intended project, source scope and branch-analysis entitlement. Only if authorized to upload source analysis, install the official SonarScanner CLI, supply `SONAR_TOKEN` to the operator process through your secret manager, and run the command printed in the **live** review from the clean candidate worktree. Do not override `sonar.scm.revision`. No scanner is launched automatically.
2. Wait for the scan to finish. Set `$env:SONAR_CE_TASK_ID` to the `ceTaskId` from `dist/repair-analysis/report-task.txt`. Return to the original workspace and run `npm.cmd run repair:resume -- --live`. Keep the simulator and coding agent separate from credentials.
3. The [Cloud API](https://sonarcloud.io/web_api) must identify a successful task for the exact project and non-main `repair-<40-character SHA>` branch. The latest branch analysis key must equal the task analysis ID and its revision must equal the tested commit. Gate lookup uses **analysisId only**, not project status. The worker records conditions and up to 100 open issue references, rechecks the analysis and verifies the checkout again. Missing fields, unsupported endpoints, mismatches, incomplete/ignored gates or missing credentials block review; a failing gate is FAILED. No fallback to the default branch. See [analysis ID lookup](https://community.sonarsource.com/t/get-quality-gate-result-from-sonarcloud-analysis-with-github-actions/49979).
4. `READY_FOR_REVIEW` is not authorization to merge. Review the patch and results manually. To decline, leave main unchanged and archive the ticket. If an operator later integrates the patch, revert the actual integration commit to roll back and rerun build, lint and tests.
