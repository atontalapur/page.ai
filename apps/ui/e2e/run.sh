#!/usr/bin/env bash
# Usage: pnpm test:browser [playwright test options]
# Runs the dashboard's browser tests (#213): builds the UI, starts the orchestrator that serves
# it and a node daemon on fakes (eval/scripts/fake-stack.sh), then runs Playwright. Needs
# DATABASE_URL and the browser: pnpm --filter @page/ui exec playwright install --only-shell chromium
# Locally, point DATABASE_URL at a database you don't mind filling with test issues, not one an
# orchestrator you use reads.
set -euo pipefail

# shellcheck source=eval/scripts/fake-stack.sh
source eval/scripts/fake-stack.sh

# Before the orchestrator starts: it lists the build's files once, at boot.
pnpm --filter @page/ui build
# Every test opens an issue of its own, and the default cap is 5 automatic fixes an hour.
start_fake_stack AUTO_START_FIX_MAX_PER_HOUR=1000

status=0
PAGE_E2E_URL="$url" PAGE_E2E_API_TOKEN="$api_token" PAGE_E2E_WEBHOOK_SECRET="$webhook_secret" \
  pnpm --filter @page/ui exec playwright test "$@" || status=$?
[ "$status" -eq 0 ] || show_logs
exit "$status"
