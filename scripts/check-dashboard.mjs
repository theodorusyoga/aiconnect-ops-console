import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';

const app = spawn(process.execPath, ['server/start.ts'], {
  env: { ...process.env, PORT: '4612', HOST: '127.0.0.1', PUBLIC_ORIGIN: 'http://127.0.0.1:4612' },
});
let browser;
try {
  await once(app.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:4612/');
  await page.getByRole('button', { name: 'Run checks' }).waitFor();
  const url = page.getByLabel('Server URL');
  assert.equal(await url.inputValue(), 'http://127.0.0.1:4612/api/mcp');
  assert.equal(await page.getByRole('button', { name: 'Save finding' }).count(), 0);
  await page.getByText('View setup instructions').click();
  await page.getByText('Open the MCP settings in your AI client.').waitFor();
  await page.evaluate(() => document.fonts.ready);
  for (const [name, width, height] of [['desktop', 1366, 960], ['mobile', 390, 844]]) {
    await page.setViewportSize({ width, height });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: 'screenshots/' + name + '.png' });
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  app.kill();
}
