// Capture the README with a private local server and two real browser clients.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium as playwright } from 'playwright-core';
import chromium from '@sparticuz/chromium';

const output = process.env.SCREENSHOT_DIR || 'docs/screenshots';
const python = process.env.SCREENSHOT_PYTHON || (existsSync('.venv/bin/python') ? '.venv/bin/python' : 'python3');
const port = await new Promise((resolve, reject) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    server.close(() => resolve(port));
  });
  server.on('error', reject);
});
const origin = `http://127.0.0.1:${port}`;
const server = spawn(python, ['tools/screenshot_server.py'], {
  env: { ...process.env, SCREENSHOT_PORT: String(port) }, stdio: ['ignore', 'ignore', 'pipe'],
});
let serverLog = '';
server.stderr.on('data', data => { serverLog += data; });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(`Screenshot server exited:\n${serverLog}`);
    try { if ((await fetch(origin)).ok) { ready = true; break; } } catch {}
    await delay(100);
  }
  if (!ready) throw new Error(`Screenshot server did not start:\n${serverLog}`);
  const executablePath = process.env.CHROME_PATH || await chromium.executablePath();
  browser = await playwright.launch({ executablePath, headless: true, args: chromium.args });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', err => console.error('Browser error:', err));
  mkdirSync(output, { recursive: true });
  const shot = async name => {
    await page.screenshot({ path: `${output}/${name}.png` });
    console.log(name);
  };
  const waitMenu = async p => {
    await p.goto(origin);
    await p.locator('#screen-menu.active').waitFor({ timeout: 90000 });
    await p.evaluate(() => document.fonts.ready);
  };
  await waitMenu(page);
  await page.locator('#inp-name').fill('DimasBotyara');
  await shot('01-menu');
  await page.locator('#btn-create').click();
  await page.locator('#screen-lobby.active').waitFor();
  let room = await page.locator('#room-code').innerText();
  const guest = await context.newPage();
  await waitMenu(guest);
  await guest.locator('#inp-name').fill('Друг');
  await guest.locator('#inp-room').fill(room);
  await guest.locator('#btn-join').click();
  await guest.locator('#screen-lobby.active').waitFor();
  await page.locator('#player-list li').nth(1).waitFor();
  await shot('02-lobby');
  // Warm-up runs after joining; give asset loading a head start before countdown.
  await page.waitForLoadState('networkidle', { timeout: 90000 });
  await delay(2000);
  await page.locator('#btn-start').click();
  await page.waitForFunction(() => window.__dbg?.localKart, { timeout: 90000 });
  await page.waitForSelector('#hud:not(.hidden)', { timeout: 90000 });
  // The countdown may finish during a cold asset load; the grid is still a real race scene.
  await shot('03-countdown');
  await delay(4500);
  async function stage(s, item = false) {
    const response = await fetch(`${origin}/__screenshots/stage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ room, s, item }),
    });
    if (!response.ok) throw new Error(`Could not stage race: ${response.status}`);
    // Allow the chase camera and remote interpolation to settle after the jump.
    await page.waitForFunction(() => {
      const { camera, localKart } = window.__dbg;
      return Math.hypot(camera.position.x - localKart.x, camera.position.z - localKart.z) < 10;
    }, { timeout: 20000 });
    await delay(2500);
  }
  const circuit = await (await fetch(`${origin}/tracks/circuit.json`)).json();
  await stage(circuit.items[0][0] - 8);
  await shot('04-circuit-race');
  await stage(circuit.items[1][0] - 5, true);
  await shot('05-items');
  const response = await fetch(`${origin}/__screenshots/stage`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ room, results: true }),
  });
  if (!response.ok) throw new Error('Could not stage results');
  await page.locator('#screen-results.active').waitFor({ timeout: 15000 });
  await shot('07-results');
  await guest.close();
  await page.locator('#btn-leave2').click();
  await page.locator('#screen-menu.active').waitFor();
  await page.locator('#btn-create').click();
  await page.locator('#screen-lobby.active').waitFor();
  room = await page.locator('#room-code').innerText();
  await page.locator('.track-card[data-track="city"]').click();
  await page.locator('.track-card[data-track="city"].selected').waitFor();
  await page.locator('#btn-start').click();
  await page.waitForFunction(() => window.__dbg?.localKart && window.__dbg.trackScene.data.id === 'city', { timeout: 90000 });
  await delay(5000);
  const city = await (await fetch(`${origin}/tracks/city.json`)).json();
  const districts = Object.fromEntries(city.districts.map(d => [d.id, d]));
  await stage((districts.business.s0 + districts.business.s1) / 2);
  await shot('06-city-race');
  await stage(districts.park.s0 + 12);
  await shot('08-park');
  await stage(districts.bridge.s0 + 20);
  await shot('09-bridge');
} finally {
  await browser?.close();
  server.kill();
}
