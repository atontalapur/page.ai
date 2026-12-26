import { apiToken, expect, test } from './fixtures';

test('the incident list opens an incident with its runs, steps and patch', async ({
  page,
  issue,
}) => {
  await page.goto('/incidents');
  await page.getByLabel('Personal or API token').fill(apiToken);
  await page.getByRole('button', { name: 'Connect' }).click();

  const row = page.getByRole('row').filter({ hasText: issue.title });
  await expect(row).toContainText('Awaiting approval');
  await row.getByRole('link').click();

  await expect(page).toHaveURL(`/incidents/${issue.id}`);
  await expect(page.getByRole('heading', { name: issue.title })).toBeVisible();

  const run = page.getByRole('region', { name: 'Tier 1' });
  await expect(run.getByRole('list', { name: 'Tier 1 steps' })).toContainText('Run tests');
  // The plain fallback has the same text, so wait for it to go before reading the diff.
  await expect(run.getByTestId('plain-diff')).toHaveCount(0);
  await expect(run.getByText("currency: 'USD'")).toBeVisible();
});

test('a run shows as a thread', async ({ signedIn: page, issue }) => {
  await page.goto(`/incidents/${issue.id}`);

  const thread = page.getByRole('region', { name: 'Agent thread' });
  const run = thread.getByRole('region', { name: 'Tier 1' });
  await expect(run.getByText('Patch ready')).toBeVisible();
  const steps = run.getByRole('list', { name: 'Tier 1 steps' }).getByRole('listitem');
  await expect(steps.first()).toContainText('check the tests pass.');
  await expect(steps.first().getByRole('button', { name: /Run tests full suite/ })).toContainText(
    'OK',
  );
});

test('approving a fix resolves the incident', async ({ signedIn: page, issue }) => {
  await page.goto(`/incidents/${issue.id}`);

  const review = page.getByRole('region', { name: 'Review' });
  await review.getByRole('button', { name: 'Approve' }).click();

  await expect(page.getByText('Resolved', { exact: true })).toBeVisible();
  await expect(review).toBeHidden();
  await expect(page.getByRole('list', { name: 'Activity' })).toContainText('Approved');
});

test('rejecting a fix sends it to the next tier with the reason', async ({
  signedIn: page,
  issue,
}) => {
  const reason = 'This hides the error instead of fixing the currency code.';
  await page.goto(`/incidents/${issue.id}`);

  const review = page.getByRole('region', { name: 'Review' });
  await review.getByRole('button', { name: 'Reject' }).click();
  const submit = review.getByRole('button', { name: 'Reject fix' });
  await expect(submit).toBeDisabled();
  await review.getByLabel('Why is the fix wrong?').fill(reason);
  await submit.click();

  const activity = page.getByRole('list', { name: 'Activity' });
  await expect(activity).toContainText('Rejected, sent to Tier 2');
  await expect(activity).toContainText(reason);
  // The Tier 2 run joins the same thread and finishes, without a reload. Its region alone
  // proves nothing: it also shows for a run still in the queue.
  const thread = page.getByRole('region', { name: 'Agent thread' });
  const tier2 = thread.getByRole('region', { name: 'Tier 2' });
  await expect(tier2.getByText('Patch ready')).toBeVisible({ timeout: 30_000 });
});

test('a failed runs request shows an error', async ({ signedIn: page, issue }) => {
  await page.route(`**/issues/${issue.id}/runs`, (route) => route.fulfill({ status: 500 }));
  await page.goto(`/incidents/${issue.id}`);

  await expect(page.getByRole('heading', { name: issue.title })).toBeVisible();
  await expect(page.getByText('Could not load the runs.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Agent thread' })).toHaveCount(0);
});
