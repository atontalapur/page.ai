# PageAgents: tiered coding agents for first response to production errors

Advaith Tontalapur, Arjun M, Nidheesh Vakharia, Daniyal Bhat · Final report, December 2026 ·
Code: https://github.com/atontalapur/page.ai (MIT)

## 1. Background and purpose

On-call engineers get paged for routine production errors: a missing null check, a bad config
value, a query broken by a column rename. Each costs a context switch, log digging and a patch. Error trackers such as PostHog capture the exception and its context,
but they stop at the alert. Coding agents can now write patches that pass tests, so the gap
between "an error fired" and "a fix is ready for review" looks like something an agent could
close.

The risk is access. An agent that can push code or restart a live app can do damage when it is
wrong, and its input, a production error, can be shaped by any outside user. PageAgents takes
the first response to an error off the on-call engineer while granting the agent only as much
access as the error needs. It starts every fix with the least access and climbs a tier only
when a lower tier fails. Our question was how close this ladder gets to the fix rate of an
agent that has full access from the start, and what it costs in time, money and missed fixes.

## 2. Features and design

```mermaid title="Figure 1. From an error on the demo app to a reviewed fix"
flowchart LR
  A[Demo app] --> B[PostHog]
  B -->|webhook| C[Orchestrator]
  C -->|page| D[Twilio]
  C <--> I[Dashboard]
  C -->|fix job| E[Node daemon]
  E --> F[Sandbox]
  E -->|Tier 2| G[PR]
  E -->|Tier 3| H[Live app ops]
```

The system is a TypeScript monorepo. A Next.js and Postgres shop plays production. When it throws, PostHog Error Tracking records the exception and a webhook
posts it to the orchestrator (NestJS). The orchestrator groups repeats by fingerprint and
stores a sanitized report: the request line, the exception and its in-app stack frames. It
drops bodies, headers, cookies, query values and email addresses, since a Tier 2 run copies
the report into a public PR. Triage asks a small model for the bug's class (frontend,
backend/API, database, infra/config) and severity. Rules over the same report take over when
the model times out or returns junk, and their severity is a floor under the model's. The
orchestrator then calls and texts on-call through Twilio with a dashboard link and, with
automatic starts on (at most 5 an hour), queues a fix job.

A node daemon claims the job and runs the agent, a TypeScript port of mini-swe-agent [1]: ask
the model, run the one action its reply contains, show it the output, and repeat until it
submits a patch or hits a limit. Each tier gets 40 model calls, $0.50 and 14
minutes. What changes between tiers is reach:

| Tier | What the agent can do                                                                                                  |
| ---- | ---------------------------------------------------------------------------------------------------------------------- |
| 1    | Read, search, edit and test code in the sandbox through an allowlist of shell commands                                 |
| 2    | Tier 1, plus push a `pageagents/<runId>` branch and open a PR on the demo repo                                         |
| 3    | Tier 2, plus read and change the live app's runtime config, restart it (3 times at most) and roll back a deploy (once) |

An issue moves up a tier when a run hits a limit before submitting, or submits a patch whose
confidence score is under the tier's threshold. Past Tier 3 the issue fails and stays with a
person. The score asks no model. It reads the run's recorded steps: whether a test passed after
the last edit (0.5), whether a typecheck or lint passed (0.3), whether a test failed before the
first edit (0.2), and whether the patch changed anything other than tests. We chose measured
signals because the model that wrote a wrong patch is the one most likely to rate it highly.

Safety comes in layers. Every command goes through `execute()`, which refuses anything its
parser can't reason about (expansion, subshells, globs), blocks `sudo`, `curl`, `docker`, force
pushes and writes outside the repo, and writes an audit row before the command runs; if the
row can't be written, the command doesn't run. This policy is a filter, not the security
boundary. The boundary is the sandbox: a container per run with no network, no secrets, 1 CPU,
1 GB of memory, writes limited to the repo and `/tmp`, and a 15 minute kill. Tier 2 and 3
actions run as host tools outside it. The agent has no merge tool, and at Tier 3 each change
to the live app waits up to 3 minutes for a person to approve it, with the agent's reason
shown; silence counts as a no.

Every successful code fix reaches a person as a PR from the agents' GitHub App. Merging it
approves the fix; requesting changes hands the review to the next tier. The dashboard (React,
live over Socket.IO) shows incidents, each run's steps, reasoning and diff, pending approvals
and connected daemons, and lets a person start or kill a fix, ask the running agent a
question, or fire a test error. Agents also share a knowledge graph of the demo repo, searched
by embedding, so later runs reuse what earlier runs learned.

## 3. Small-scale evaluation

We seeded 30 bugs into the demo app: 8 frontend, 8 backend/API, 7 database and 7
infra/config, of which 15 we expected Tier 1 to fix, 12 Tier 2 and 3 Tier 3. Each bug has a
script that plants it, one that triggers it, a hidden `check.sh` that exits 0 only when it is
fixed, and a reference fix. The agent's task is the error report captured from a real run of
the broken app; it never names the cause. The check never enters the sandbox, so the agent
can't read or game it, and a CI self-test proves each bug is fixed by its reference patch and
broken without it. Bugs were split 20 dev and 10 held out by a seeded hash within each class
and tier before any tuning. We preregistered the pass bars, stop rules and a single run of the
held-out set [6]. Three configurations ran on `deepseek/deepseek-v4.1-flash`: Tier 1 only (low
privilege), Tier 3 from the start (full privilege), and the ladder.

| Set                              | Runs | Spend | Tier 1 only | Tier 3 start | Ladder |
| -------------------------------- | ---: | ----: | ----------: | -----------: | -----: |
| Dev: 18 code bugs x 3 runs       |  162 | $1.28 |       51/54 |        51/54 |  51/54 |
| Held-out: 9 code bugs x 1 run    |   27 | $0.19 |         9/9 |          8/9 |    9/9 |
| Ops: 2 live-config bugs x 3 runs |   18 | $0.62 |         0/6 |          5/6 |    3/6 |

On code bugs, extra privilege bought no fixes. The ladder matched the Tier 3 fix rate on dev
and held-out (1.00x and 1.13x, against a bar of 0.8x) while granting a higher tier to 2 of 54
dev runs and none of the held-out runs. Median time to a fix was 160 to 200 seconds, and every
configuration cost under a cent per fixed bug. On code bugs, refused commands ran at 4 to 11 per
100 steps at every tier, so starting at Tier 3 did not make the agent try more blocked commands.
Most dev misses (6 of 9) ended when the model's replies stopped parsing as actions.

The ops set is where tiers matter: both bugs are a bad config override on the live app, which
no code change fixes. The ladder fixed 030 every time by running out of steps at Tiers 1 and 2
and climbing. It missed 029 every time: a lower tier traced the error to the setting, wrote a
plausible code patch with its own test, and submitted. Climbing was also slow, a median of 822
seconds per ops fix against 27 for Tier 3 from the start. The same failure, a confident wrong
patch that neither climbs nor pages, hit 2 dev runs, which is why we added confidence scoring. A dev-only calibration set its threshold
at 0.2, and a later ladder run on the 18 dev code bugs submitted 43 patches with no wrong one
among them. But the score did not catch 029: each wrong patch brought a passing test and
scored 1. Total model spend across all eval runs was about $3.75.

Outside the eval, a staging run on Railway took an error from the demo app to a triaged issue
in 3 seconds, and an end-to-end run fixed bug 016 three times in a row. The limits: N is small (10 held-out bugs, one at Tier 3, which was
never run), we wrote the bugs, the checks and the agent, everything lives in one codebase,
and model runs vary. The eval approves Tier 3 calls instantly, so its times leave out the
human wait.

## 4. Responsible AI and ethical considerations

Least privilege and human control. The ladder gives the agent the access an error needs and
no more. No agent can merge, every change to the live app needs a person's approval, any
run can be killed from the dashboard within seconds, and automatic fix starts are capped per
hour so a flood of errors can't become a flood of agent runs or bills.

Untrusted input. The agent's task is built from a production error that an outside user
can shape, so a report could carry text meant to steer the agent (prompt injection). We bound
the damage with the layers in Section 2 rather than trust the text. Two documented gaps remain: at Tier 2,
what the model writes goes into a public PR, and on Railway, where the sandbox runs without
Docker, a command can reach the network.

Privacy. Error events can carry personal data. Ingest never stores request bodies, headers,
cookies or query values, and masks email addresses (including URL-encoded ones) before a model
or a public PR sees the report. We send reports to third-party model APIs (OpenRouter), so a
real deployment would need a data agreement or a self-hosted model.

Honest reporting and over-trust. A system like this invites people to approve whatever the
agent says. We report its failures as plainly as its wins: the confident wrong patch is the
central risk, our confidence score misses some of them, and it once scored a working fix 0. We
preregistered the evaluation, ran the held-out set once, and kept every results file in the
repo so the numbers can be checked. The dashboard shows each step, the agent's reasoning and
the score's parts, so a reviewer can see why it thinks a fix works instead of taking its word.

Accountability and labor. Every command, approval and kill is written to an audit log with
who sent it, under personal dashboard tokens on staging. PageAgents is built to remove routine
toil from on-call, not the engineer: a person still decides what ships, and the system pages
someone whenever it gives up.

## 5. Challenges

The first model we piloted, `gpt-oss-20b`, fixed 0 of 9 bugs because it sent its actions
through the tool-call channel instead of its reply. We amended the preregistration, switched
to DeepSeek, and made the runner stop on provider errors instead of counting them as pages.

Keeping the benchmark honest took several rounds. An agent could read a check in its own
container, so checks are piped in only after the run. Error reports cite
file and line numbers, which went stale when unrelated changes moved code (a PostHog wizard PR
did this), so the self-test now checks that every cited line still reads the same. Since the
team wrote both bugs and agent, we fixed the dev/held-out split by hash before any tuning.

Railway cannot run Docker inside a service, so the daemon there runs commands as an
unprivileged user in its own container. That weakens the sandbox, which we recorded in an ADR
amendment rather than hid. A Twilio trial account plays only sample speech and fixed templates,
so paging had to be reworked to page one verified phone. Evaluation ran on a team member's laptop
alongside other work; in one run Docker Desktop shut down mid-run and seven runs had to be
replayed, and in another the machine slept, so the runner gained checkpoints, resume and a rule for
replaying interrupted runs once.

## 6. Statement of AI tool use

We used AI coding assistants throughout development, mainly Claude Code (Anthropic) and
Cursor, to write and refactor code and tests, review pull requests, and draft documentation,
including drafts of this report. PostHog's setup wizard, itself an AI agent, made the first
pass at the demo app's error tracking, which we cut back by hand. Every change went through a pull request and CI (lint, typecheck, unit and
integration tests, coverage gates), and the report's numbers come from the committed results
files through `pnpm eval:report`. The product itself calls models at runtime:
DeepSeek V4.1 Flash for the agent, GPT-4o mini for triage, `typesafe/jev-1.14` for routing
decisions and Qwen3 Embedding 8B for the knowledge graph, all through OpenRouter.

## 7. Team contributions

- Advaith Tontalapur: demo app and the 30 seeded bugs with their self-test; sandbox image
  and network policy; `execute()`, the tier policy and audit log; the node daemon's sandboxed
  runs, kill, cleanup and Socket.IO link; Tier 2 GitHub and Tier 3 ops, rollback and approval
  tools; automatic fix starts and run results in the orchestrator; personal dashboard tokens
  and asking the agent mid-run; confidence scoring; eval runner, preregistration, every eval
  run, charts and the end-to-end harness; the fake-adapter pipeline test in CI; PostHog setup;
  report sections on the problem, system, evaluation and discussion.
- Arjun M: monorepo setup, CI and coverage gates; shared contracts; the mini-swe-agent port;
  per-tier escalation thresholds and the tuning report; error reports for scenarios 003 to 030
  and the stack-frame checks; orchestrator tables, logging and Dockerfile; Twilio paging on a
  trial account; report and README.
- Nidheesh Vakharia: orchestrator core (issue state machine, pg-boss queues, HTTP API);
  PostHog ingest, triage with rules as backup, and Twilio paging; API auth; the Radix design
  system; the daemon's Railway container; dashboard incidents, run threads, approvals, kill
  and the debugging page; the knowledge graph, jev routing, the GitHub App and PR review;
  handing a fix up when a tier can't make it, with settings bugs starting at Tier 3; retries
  when a node dies; the note that stops a run searching the same thing twice.
- Daniyal Bhat: dashboard frontend structure, the dashboard and agent overview pages, and
  the frontend implementation and tests; demo.

## 8. References

1. SWE-agent team. mini-swe-agent. https://github.com/SWE-agent/mini-swe-agent (MIT; prompts adapted from `04d809c`).
2. Yang et al. SWE-agent: Agent-Computer Interfaces Enable Automated Software Engineering. NeurIPS 2024.
3. PostHog Error Tracking, https://posthog.com/docs/error-tracking; Twilio Voice and Messaging, https://www.twilio.com/docs
4. OpenRouter API, with models DeepSeek V4.1 Flash, GPT-4o mini, typesafe/jev-1.14 and Qwen3 Embedding 8B. https://openrouter.ai
5. Frameworks and libraries: Next.js, NestJS, React, Vite, pg-boss, Kysely, PGlite, Socket.IO, shadcn/ui, Radix Colors, Vitest. Versions in `pnpm-lock.yaml`.
6. PageAgents evaluation preregistration and full results: `docs/report/eval-prereg.md`, `docs/report/evaluation-method.md`.
