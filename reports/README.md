# Review reports

These are the internal review reports for promptel, published so users and contributors can see how the code has been reviewed and what is still open. Each round was run against the code at the time; file and line references may have moved since.

| Folder | What it is | Status |
|---|---|---|
| [`critic/`](critic/) | First critic round: agent integration, CLI ergonomics and security reviews. [`critic.md`](critic/critic.md) is the combined summary (P0: 1, P1: 16, P2: 17, P3: 3); the JSON files hold the per-area findings. | The P0 (unvalidated `meta.slug` in output paths) is fixed: slugs are now validated by `isValidSlug` in `src/lang/validate.js`. Most other findings were addressed before round 2. |
| [`critic-round2/`](critic-round2/) | Second critic round on the updated code (P0: 0, P1: 9, P2: 20, P3: 3). | Open. Security items are tracked in [#7](https://github.com/agentskillspro/promptel/issues/7); other items are on the [roadmap board](https://github.com/orgs/agentskillspro/projects/1). |
| [`review/`](review/) | A separate code review of a format-conversion and provider patch. | Open items are on the roadmap board. |

## Reading the reports

- Severity runs from P0 (must fix) to P3 (minor).
- Each finding gives the area, the file, the evidence (usually a command you can run) and a suggested fix.
- Picking one up? Comment on the tracking issue or open a PR that names the finding ID (for example `SEC-04`).

## Reporting new problems

Please report new security problems privately: open the repository's **Security** tab and choose **Report a vulnerability**. Everything else is welcome as an issue.
