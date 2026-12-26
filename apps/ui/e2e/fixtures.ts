/// <reference types="node" />
import { randomUUID } from 'node:crypto';
import { test as base, expect, type Page } from '@playwright/test';
import { issueSchema, type Issue } from '@page/contracts';
import { webhookFor } from '@page/contracts/fixtures';

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; run the tests with pnpm test:browser`);
  return value;
}

export const apiToken = env('PAGE_E2E_API_TOKEN');

interface Fixtures {
  /** An issue of this test's own, whose Tier 1 fake run left a patch waiting for review. */
  issue: Issue;
  /** A page whose tab already holds the API token. */
  signedIn: Page;
}

export const test = base.extend<Fixtures>({
  issue: async ({ request }, use) => {
    // Unique, so a test finds its own issue in the list beside the other tests' issues.
    const id = randomUUID();
    const report = [
      'GET / returned 500',
      '',
      `RangeError: Invalid currency code : US ${id.slice(0, 8)}`,
      '    at apps/demo-app/src/shop/money.ts:1:13',
    ].join('\n');
    const sent = await request.post('/ingest/posthog', {
      headers: { authorization: `Bearer ${env('PAGE_E2E_WEBHOOK_SECRET')}` },
      data: webhookFor(report, 'source', {
        event: {
          uuid: id,
          event: '$exception',
          timestamp: new Date().toISOString(),
          properties: { $exception_issue_id: `browser-${id}` },
        },
      }),
    });
    expect(sent.status(), await sent.text()).toBe(200);
    let issue = issueSchema.parse(((await sent.json()) as { issue: unknown }).issue);

    await expect
      .poll(
        async () => {
          const res = await request.get(`/issues/${issue.id}`, {
            headers: { authorization: `Bearer ${apiToken}` },
          });
          expect(res.status()).toBe(200);
          issue = issueSchema.parse(await res.json());
          return issue.status;
        },
        { message: 'the fake run should leave a patch to review', timeout: 45_000 },
      )
      .toBe('awaiting_approval');
    await use(issue);
  },

  signedIn: async ({ page }, use) => {
    // The key src/live/token.ts reads.
    await page.addInitScript(
      (token) => sessionStorage.setItem('page-ai-api-token', token),
      apiToken,
    );
    await use(page);
  },
});

export { expect };
