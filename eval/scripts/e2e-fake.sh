#!/usr/bin/env bash
# Usage: pnpm e2e:fake [scenario-id] [pnpm e2e options]   (default 001-bad-currency-code)
# Plays one code scenario through the whole pipeline on fakes (#211): builds the orchestrator,
# starts it and a node daemon with USE_FAKE_ADAPTERS on DATABASE_URL, then runs
# `pnpm e2e <id> --target fake` against them. No PostHog, Docker, GitHub or model, so it costs
# nothing. CI's `pipeline` job runs it. Locally, point DATABASE_URL at a database you don't
# mind filling with test issues, not one an orchestrator you use reads.
set -euo pipefail

id="${1:-001-bad-currency-code}"
shift || true
# shellcheck source=eval/scripts/fake-stack.sh
source eval/scripts/fake-stack.sh
start_fake_stack

status=0
env -i PATH="$PATH" HOME="$HOME" E2E_DATABASE_URL="$DATABASE_URL" E2E_ORCHESTRATOR_URL="$url" \
  E2E_ORCHESTRATOR_API_TOKEN="$api_token" E2E_POSTHOG_WEBHOOK_SECRET="$webhook_secret" \
  node eval/scripts/e2e.ts "$id" --target fake "$@" || status=$?
[ "$status" -eq 0 ] || show_logs
exit "$status"
