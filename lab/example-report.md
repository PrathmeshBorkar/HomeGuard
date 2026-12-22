# HomeGuard lab — mixed fixture

Observed 2026-12-22 UTC. This is an abbreviated example from a synthetic test, not a production alert.

**P1:** App not ready, `app.lab` answer missing or wrong, SHA-256 mismatch, firewall snapshot different from baseline. Inspect readiness and DNS independently. Compare firewall rules with the approved snapshot and verify a known-good backup before use.

**P2:** Failed-login burst, elevated web request count, unexpected device, unsupported log record and synthetic memory pressure. Verify device ownership and review per-minute records. High request volume may indicate automation; it does not prove a bot or compromise.

**SCOUT:** Both agents observed changes in one sample. A causal relationship is unverified. Nine investigations opened. The next healthy sample closed all nine after 91.831 seconds between measurements; actual interruption duration is unknown.
