// Shared setup for the browser flows: headless Chrome, step logging, and a screenshot on failure.
// Each flow runs as: node <flow>.mjs <app url> <output dir>
import { chromium } from 'playwright-core';

// Fills form fields and waits until the values stick. A form that is still mounting can
// re-render and drop what was typed, so it fills again until the values stay.
export async function fillForm(page, fields) {
  for (let attempt = 0; attempt < 10; attempt++) {
    for (const [field, value] of fields) await field.fill(value);
    await page.waitForTimeout(500);
    const values = await Promise.all(
      fields.map(([field]) => field.inputValue()),
    );
    if (values.every((value, i) => value === fields[i][1])) return;
  }
  throw new Error('the form kept clearing its fields');
}

export async function runFlow(name, flow) {
  const [base, out] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(60_000);
  const browserErrors = [];
  page.on('pageerror', (error) => browserErrors.push(String(error)));
  const step = (text) => console.log(`${name}: ${text}`);
  try {
    await flow({
      page,
      base,
      step,
      email: `${name}-${Date.now()}@example.com`,
    });
    step('flow passed');
  } catch (error) {
    console.error(
      `${name}: flow failed at ${page.url()}: ${error.message.split('\n')[0]}`,
    );
    if (browserErrors.length) {
      console.error(`${name}: browser errors: ${browserErrors.join(' | ')}`);
    }
    await page
      .screenshot({ path: `${out}/${name}-failure.png`, fullPage: true })
      .catch(() => {});
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
