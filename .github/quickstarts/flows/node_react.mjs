// Node quickstart: sign up, sign in, create a tenant, add a todo with an AI estimate, mark it done.
import { fillForm, runFlow } from './browser.mjs';

await runFlow('node_react', async ({ page, base, step, email }) => {
  const password = 'Foobar-123456!';
  await page.goto(base + '/');
  await page
    .getByRole('link', { name: /sign up/i })
    .first()
    .click();
  await page.waitForURL('**/sign-up');
  await page.getByRole('button', { name: /sign up/i }).waitFor();
  await fillForm(page, [
    [page.getByLabel(/email/i).first(), email],
    [page.getByLabel(/password/i).first(), password],
  ]);
  await page.getByRole('button', { name: /sign up/i }).click();
  await page.waitForURL((url) => url.pathname === '/');
  step('signed up');

  await fillForm(page, [
    [page.getByLabel(/email/i).first(), email],
    [page.getByLabel(/password/i).first(), password],
  ]);
  await page
    .getByRole('button', { name: /sign in|log in/i })
    .first()
    .click();
  await page.waitForURL('**/tenants');
  step('signed in');

  await page
    .getByRole('button', { name: /create tenant/i })
    .first()
    .click();
  await page.locator('[role="dialog"] input').first().fill('ci tenant');
  await page
    .locator('[role="dialog"]')
    .getByRole('button', { name: /create tenant/i })
    .click();
  await page.waitForURL(/\/tenants\/[0-9a-f-]{36}\/todos/);
  step('created a tenant');

  await page.getByPlaceholder('Add task').fill('water the plants');
  await page.keyboard.press('Enter');
  await page.getByText('water the plants').waitFor();
  await page.getByText('about 2 hours').first().waitFor();
  step('added a todo with an AI estimate');

  const saved = page.waitForResponse(
    (response) =>
      response.url().includes('/todos') &&
      response.request().method() !== 'GET',
  );
  await page.getByRole('checkbox').first().click();
  await saved;
  await page.reload();
  await page.getByText('water the plants').waitFor();
  const state = await page
    .getByRole('checkbox')
    .first()
    .getAttribute('data-state');
  if (state !== 'checked')
    throw new Error(`todo isn't done after a reload (state: ${state})`);
  step('marked the todo done');
});
