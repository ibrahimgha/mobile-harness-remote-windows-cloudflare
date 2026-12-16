import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium, webkit } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-huly-inbox-'));
const server = await createServer({ configFile: false, plugins: [react()], cacheDir: scratch,
  optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react-markdown', 'remark-gfm',
    'rehype-raw', 'rehype-sanitize', 'lucide-react'], entries: ['index.html'] },
  server: { host: '127.0.0.1', port: 0, watch: null }, logLevel: 'error' });
let browser;
try {
  await server.listen();
  browser = await (process.argv.includes('--webkit') ? webkit : chromium).launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const errors = [], sent = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('control-token', 'fixture-control-token'));
  const now = new Date().toISOString();
  const chat = { id: 'huly-fixture', title: 'Inbox test worker', projectName: 'Test',
    projectPath: '/fixture', createdAt: now, updatedAt: now, hasResponse: true };
  const settings = { model: 'gpt-6.2-sol', reasoningEffort: 'medium', speed: 'default' };
  const cards = ['LC-101', 'LC-102'].map((id, i) => ({ id, title: 'Fixture card ' + (i + 1),
    description: 'Check the fixture', status: i ? 'New' : 'Todo', url: 'https://example.test/' + id,
    priority: 'medium', modifiedAt: now, queue: 'not-matched' }));
  let blocked = true, readError = false, cardList = cards;
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const bare = '/api/chats/' + chat.id;
    let body = { ok: true }, status = 200;
    if (url.pathname === '/api/state') body = { access: { mode: 'full' },
      bridge: { mode: 'simulation', platform: 'win32' }, server: { name: 'Inbox fixture' },
      runner: { mode: 'simulation', settings, settingsOptions: { models: [settings.model],
        reasoningEfforts: ['medium'], speeds: ['default'] }, recentJobs: [], activeJobs: 1, queuedJobs: 0 } };
    else if (url.pathname === '/api/chats') body = { projects: [{ ...chat, chats: [chat] }], activeRuns: [] };
    else if (url.pathname === bare) body = { ...chat, messages: [], messagePage: { hasMore: false, visibleTurns: 0, totalTurns: 0 } };
    else if (url.pathname.endsWith('/jobs')) body = { jobs: [] };
    else if (url.pathname.endsWith('/activity')) body = { runs: [] };
    else if (url.pathname === bare + '/huly-inbox') body = readError ? { enabled: true, message: 'Huly source unavailable' } :
      { enabled: true, board: 'London Cab', syncedAt: now, cards: cardList };
    else if (url.pathname === bare + '/huly-inbox/dispatch') {
      sent.push(route.request().postDataJSON());
      if (blocked) { status = 409; body = { message: 'Selected cards changed' }; }
      else { status = 202; body = { jobs: [{ id: 'fixture-job' }] }; }
    } else if (route.request().method() === 'POST' && url.pathname.endsWith('/prompt')) {
      errors.push('Opened inbox through the actual prompt endpoint');
    }
    return route.fulfill({ status, json: body });
  });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?chat=${chat.id}`, { waitUntil: 'domcontentloaded' });
  const trigger = page.getByRole('button', { name: /^To Do/ });
  await trigger.waitFor();
  const editor = page.getByRole('textbox', { name: 'New prompt' });
  await editor.fill('Keep this draft');
  await trigger.click();
  const sheet = page.getByRole('dialog', { name: 'London Cab' });
  await sheet.getByText('Fixture card 2').waitFor();
  assert.equal(sent.length, 0);
  assert.equal(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  for (const select of await sheet.getByRole('checkbox', { name: 'Select', exact: true }).all()) await select.check();
  await sheet.getByRole('button', { name: 'Group selected' }).click();
  await sheet.getByRole('textbox', { name: 'Instructions' }).fill('Use fixtures only');
  assert.equal(sent.length, 0);
  await sheet.getByRole('button', { name: 'Send to this chat' }).click();
  await sheet.getByText('Selected cards changed', { exact: true }).waitFor();
  blocked = false;
  await sheet.getByRole('button', { name: 'Retry same request' }).click();
  await sheet.getByText('Accepted in this chat: 1 prompt.').waitFor();
  assert.deepEqual(sent[0], sent[1]);
  assert.deepEqual(sent[1].selection.map(c => c.id), ['LC-101', 'LC-102']);
  assert.equal(sent[1].settings.model, settings.model);
  readError = true;
  await sheet.getByRole('button', { name: 'Refresh' }).click();
  await sheet.getByText('Huly source unavailable').waitFor();
  await sheet.getByText('Fixture card 2').waitFor();
  readError = false;
  cardList = [];
  await sheet.getByRole('button', { name: 'Refresh' }).click();
  await sheet.getByText('No pending cards assigned to you.').waitFor();
  await sheet.getByRole('button', { name: 'Close' }).click();
  assert.equal(await editor.textContent(), 'Keep this draft');
  await editor.fill('/todo');
  await page.getByRole('button', { name: 'Send prompt', exact: true }).click();
  await sheet.waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS: phone-width inbox, busy fixture, draft preservation, grouped review, stable retry, stale and empty states, /todo.');
} finally {
  await browser?.close();
  await server.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}
