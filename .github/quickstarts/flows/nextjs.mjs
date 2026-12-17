// Next.js quickstart: sign up, create a tenant, add a todo with an AI estimate, mark it done.
import { fillForm, runFlow } from './browser.mjs';

await runFlow('nextjs', async ({ page, base, step, email }) => {
  await page.goto(base + '/');
  // The sign-up form fetches a CSRF token when it mounts, and can't submit before that.
  const formReady = page.waitForResponse((response) =>
    response.url().includes('/api/auth/csrf'),
  );
  await page
    .getByRole('link', { name: /sign up/i })
    .first()
    .click();
  await page.waitForURL('**/signup');
  await formReady;
  await fillForm(page, [
    [page.getByLabel(/email/i).first(), email],
    [page.getByLabel(/password/i).first(), 'Foobar-123456!'],
  ]);
  await page.getByRole('button', { name: /sign up/i }).click();
  await page.waitForURL('**/tenants');
  step('signed up');

  await page.getByRole('button', { name: 'Create tenant' }).click();
  await page.locator('#tenantname').fill('ci tenant');
  await page.getByRole('button', { name: 'Submit' }).click();
  await page.waitForURL(/\/tenants\/[0-9a-f-]{36}\/todos/);
  step('created a tenant');

  await page.getByPlaceholder('Add task').fill('water the plants');
  await page.locator('#newtodo button[type="submit"]').click();
  await page.getByText('water the plants').waitFor();
  await page.getByText('about 2 hours').first().waitFor();
  step('added a todo with an AI estimate');

  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.request().headers()['next-action'],
  );
  await page.getByRole('checkbox').first().click();
  await saved;
  await page.reload();
  const state = await page
    .getByRole('checkbox')
    .first()
    .getAttribute('data-state');
  if (state !== 'checked')
    throw new Error(`todo isn't done after a reload (state: ${state})`);
  step('marked the todo done');
});
