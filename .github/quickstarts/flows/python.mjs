// Python quickstart: sign up, create a tenant, add a todo with an AI estimate, then log in again.
// It doesn't mark todos done: the UI calls a route this quickstart doesn't have.
import { fillForm, runFlow } from './browser.mjs';

await runFlow('python', async ({ page, base, step, email }) => {
  const password = 'foobar';
  await page.goto(base + '/');
  await page.getByRole('link', { name: 'Sign up here' }).click();
  await page.waitForURL('**/signup');
  await page.getByRole('heading', { name: 'Sign up' }).waitFor();
  await fillForm(page, [
    [page.getByLabel('Email'), email],
    [page.getByLabel('Password'), password],
  ]);
  await page.getByRole('button', { name: 'Sign up' }).click();
  await page.waitForURL('**/tenants');
  step('signed up');

  await page.getByRole('button', { name: 'add-tenant' }).click();
  await page.locator('[role="dialog"] input').fill('ci tenant');
  await page.getByRole('button', { name: 'Submit' }).click();
  await page.waitForURL(/\/tenants\/[0-9a-f-]{36}\/todos/);
  step('created a tenant');

  await page.getByPlaceholder('Add task').fill('water the plants');
  await page.keyboard.press('Enter');
  await page.getByText('water the plants').waitFor();
  await page.getByText('about 2 hours').first().waitFor();
  step('added a todo with an AI estimate');

  await page.context().clearCookies();
  await page.goto(base + '/');
  await fillForm(page, [
    [page.getByLabel('Email'), email],
    [page.getByLabel('Password'), 'wrong password'],
  ]);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByText('Incorrect username or password').waitFor();
  await fillForm(page, [[page.getByLabel('Password'), password]]);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.waitForURL('**/tenants');
  await page.getByText('ci tenant').waitFor();
  step('logged in again and saw the tenant');
});
