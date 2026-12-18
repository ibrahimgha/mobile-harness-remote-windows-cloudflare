import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium, webkit } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const origin = process.env.HULY_TEST_ORIGIN;
const scratch = origin ? undefined : fs.mkdtempSync(path.join(os.tmpdir(), 'codex-huly-inbox-'));
const server = origin ? undefined : await createServer({ configFile: false, plugins: [react()], cacheDir: scratch,
  optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react-markdown', 'remark-gfm',
    'rehype-raw', 'rehype-sanitize', 'lucide-react'], entries: ['index.html'] },
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false }, logLevel: 'error' });
let browser;
try {
  await server?.listen();
  browser = await (process.argv.includes('--webkit') ? webkit : chromium).launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await page.routeWebSocket(/\/ws(?:\?|$)/, () => { /* Keep the fixture off the live event stream. */ });
  const errors = [], sent = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('control-token', 'fixture-control-token'));
  const now = new Date().toISOString();
  const chat = { id: 'huly-fixture', title: 'Inbox test worker', projectName: 'Test',
    projectPath: '/fixture', createdAt: now, updatedAt: now, hasResponse: true };
  const settings = { model: 'gpt-6.2-sol', reasoningEffort: 'medium', speed: 'default' };
  const cards = ['LC-101', 'LC-102'].map((id, i) => ({ id, title: 'Fixture card ' + (i + 1),
    description: 'Check the fixture', status: i ? 'New' : 'Todo', url: 'https://example.test/' + id,
    priority: 'medium', modifiedAt: now, queue: 'not-matched',
    addedBy: i ? 'Omar Example' : 'Nahla Example', returnCount: i ? null : 0,
    analysisState: i ? 'failed' : 'ready', analysisRetryAvailable: !!i,
    assessment: i ? null : { summary: 'A practical summary for the latest request.',
      component: 'Driver App', complexity: 'High', provisional: false,
      why: 'Two dependent components change.', latestReturnReason: '' } }));
  let blocked = true, readError = false, cardList = cards;
  // Model an iPhone still holding the standalone stylesheet from before the
  // first attempted fix, even after it reloads the document and its app bundle.
  const cachedToolbar = fs.readFileSync(new URL('../public/mobile-chat-actions.css', import.meta.url), 'utf8')
    .replace(/  \.chat-topbar:has\(> \.huly-trigger\) \{[^}]*\}\s*/g, '')
    .replace(/  \.chat-topbar:has\(> \.chat-topbar-actions\[data-actions-open="true"\]\) > \.huly-trigger \{[^}]*\}\s*/g, '');
  assert.ok(!cachedToolbar.includes('.huly-trigger'));
  let servedCachedToolbar = false;
  await page.route(/\/mobile-chat-actions\.css(?:\?|$)/, route => {
    servedCachedToolbar = true;
    return route.fulfill({ contentType: 'text/css', body: cachedToolbar });
  });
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
      { enabled: true, board: 'London Cab', syncedAt: now, analysisEnabled: true, analysisRetry: true, cards: cardList };
    else if (url.pathname === bare + '/huly-inbox/retry-assessment') {
      assert.deepEqual(route.request().postDataJSON(), { card: 'LC-102' });
      cardList = cards.map(card => card.id === 'LC-102'
        ? { ...card, analysisState: 'pending', analysisRetryAvailable: false } : card);
      body = { queued: true };
    }
    else if (url.pathname === bare + '/huly-inbox/dispatch') {
      sent.push(route.request().postDataJSON());
      if (blocked) { status = 409; body = { message: 'Selected cards changed' }; }
      else { status = 202; body = { jobs: [{ id: 'fixture-job' }] }; }
    } else if (route.request().method() === 'POST' && url.pathname.endsWith('/prompt')) {
      errors.push('Opened inbox through the actual prompt endpoint');
    }
    return route.fulfill({ status, json: body });
  });
  const url = new URL('/', origin ?? `http://127.0.0.1:${server.httpServer.address().port}`);
  url.searchParams.set('chat', chat.id);
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  const trigger = page.getByRole('button', { name: /^To Do/ });
  await trigger.waitFor();
  assert.ok(servedCachedToolbar, 'test must exercise the cached standalone stylesheet');
  const actionMenu = page.getByRole('button', { name: 'Chat actions', exact: true });
  for (const width of [402, 320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await actionMenu.waitFor();
    const [todo, dots, title] = await Promise.all([
      trigger.boundingBox(), actionMenu.boundingBox(), page.locator('.chat-title-copy').boundingBox(),
    ]);
    assert.ok(todo && dots && title, `all three controls are measurable at ${width}px`);
    const centered = rect => rect.y + rect.height / 2;
    assert.ok(Math.abs(centered(todo) - centered(dots)) < 1 && Math.abs(centered(title) - centered(dots)) < 1,
      `title, To Do and the menu must share one row at ${width}px with old toolbar CSS; got ${JSON.stringify({ todo, dots, title })}`);
    assert.ok(title.x + title.width <= todo.x && todo.x + todo.width <= dots.x && dots.x + dots.width <= width);
    await actionMenu.click();
    await trigger.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Refresh this chat' }).waitFor();
    assert.deepEqual(await actionMenu.boundingBox(), dots);
    await actionMenu.press('Escape');
    await trigger.waitFor({ state: 'visible' });
  }
  const editor = page.getByRole('textbox', { name: 'New prompt' });
  await editor.fill('Keep this draft');
  await trigger.click();
  const sheet = page.getByRole('dialog', { name: 'London Cab' });
  await sheet.getByText('Fixture card 2').waitFor();
  const first = sheet.getByRole('article', { name: 'LC-101' });
  const second = sheet.getByRole('article', { name: 'LC-102' });
  await first.getByText('A practical summary for the latest request.').waitFor();
  await first.getByText('Nahla Example').waitFor();
  await second.getByText('Assessment unavailable.').waitFor();
  assert.deepEqual(await sheet.getByRole('article').evaluateAll(nodes => nodes.map(node => node.ariaLabel)), ['LC-101', 'LC-102']);
  const zeros = sheet.getByRole('checkbox', { name: 'Zero returns' });
  await zeros.check();
  await second.waitFor({ state: 'hidden' });
  await zeros.uncheck();
  await sheet.getByLabel('Added by', { exact: true }).selectOption('Omar Example');
  await first.waitFor({ state: 'hidden' });
  await sheet.getByLabel('Added by', { exact: true }).selectOption('');
  await sheet.getByLabel('Complexity', { exact: true }).selectOption('High');
  await second.waitFor({ state: 'hidden' });
  await sheet.getByLabel('Complexity', { exact: true }).selectOption('');
  await second.getByRole('button', { name: 'Retry assessment' }).click();
  await second.getByText('Assessment queued.').waitFor();
  await second.getByText('Analyzing', { exact: true }).waitFor();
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
  await sheet.waitFor({ state: 'hidden' });
  assert.equal(await editor.textContent(), 'Keep this draft');
  cardList = [...cards, ...['not-matched', 'running', 'queued'].map((queue, i) =>
    ({ ...cards[0], id: 'LC-' + (103 + i), status: 'In Progress', queue }))];
  await trigger.click();
  await sheet.getByRole('article', { name: 'LC-103' }).waitFor();
  assert.equal(await sheet.getByRole('article', { name: 'LC-104' }).count(), 0);
  await sheet.getByRole('article', { name: 'LC-105' }).waitFor();
  assert.equal(await page.locator('.huly-trigger b').textContent(), '4');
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
  console.log('PASS: mobile header/menu, analyzed card facts and summary, private retry UI, report filters, draft preservation, stable dispatch retry, and /todo.');
} finally {
  await browser?.close();
  await server?.close();
  if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
}
