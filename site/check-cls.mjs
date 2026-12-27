import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { browserExecutable, devToolsEndpoint, eventually } from '../extension/browser-tests/chromium.mjs';

const require = createRequire(import.meta.url);
const { PUBLISHED_HTML_PAGES } = require('./build.js');

export const CLS_BUDGET = 0.01;

export const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
  { name: 'mobile', width: 390, height: 844, deviceScaleFactor: 2, mobile: true }
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

const CLS_OBSERVER_SCRIPT = `(() => {
  const shifts = [];
  globalThis.__siteClsShifts = shifts;
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      if (entry.hadRecentInput) continue;
      shifts.push({
        value: entry.value,
        startTime: entry.startTime,
        sources: (entry.sources || []).map(source => ({
          tag: source.node?.tagName || null,
          id: source.node?.id || null,
          className: typeof source.node?.className === 'string' ? source.node.className : null
        }))
      });
    }
  }).observe({ type: 'layout-shift', buffered: true });
})();`;

const SETTLE_AND_READ_SHIFTS = `(async () => {
  if (document.readyState !== 'complete') {
    await new Promise(resolve => window.addEventListener('load', resolve, { once: true }));
  }
  if (document.fonts?.ready) await document.fonts.ready;
  await Promise.all(
    [...document.images]
      .filter(img => {
        if (img.complete) return false;
        if (img.loading === 'lazy' && img.getBoundingClientRect().top > window.innerHeight) return false;
        return true;
      })
      .map(img => new Promise(resolve => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
      }))
  );
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await new Promise(resolve => setTimeout(resolve, 1000));
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return globalThis.__siteClsShifts || [];
})()`;

export function computeSessionWindowCls(shifts) {
  let maxWindow = 0;
  let currentWindow = 0;
  let windowStart = 0;
  let lastShift = 0;
  for (const shift of shifts) {
    if (currentWindow > 0 && (shift.startTime - lastShift > 1000 || shift.startTime - windowStart > 5000)) {
      currentWindow = 0;
    }
    if (currentWindow === 0) windowStart = shift.startTime;
    currentWindow += shift.value;
    lastShift = shift.startTime;
    if (currentWindow > maxWindow) maxWindow = currentWindow;
  }
  return maxWindow;
}

function loadBuiltSiteFiles(root, prefix = '', files = new Map()) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const fullPath = path.join(root, entry.name);
    const route = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      loadBuiltSiteFiles(fullPath, route, files);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      const asset = {
        body: readFileSync(fullPath),
        contentType: MIME_TYPES[ext] || 'application/octet-stream'
      };
      files.set(route, asset);
      if (route.endsWith('/index.html')) {
        files.set(route.slice(0, -'index.html'.length), asset);
      }
    }
  }
  return files;
}

function createBuiltSiteServer(files) {
  return http.createServer((request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' });
      response.end();
      return;
    }
    const rawPathname = (request.url || '/').split('?')[0];
    let decoded;
    try {
      decoded = decodeURIComponent(rawPathname);
    } catch {
      response.writeHead(400);
      response.end();
      return;
    }
    const asset = files.get(decoded);
    if (!asset) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': asset.contentType,
      'Content-Length': asset.body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    response.end(request.method === 'HEAD' ? undefined : asset.body);
  });
}

class SimpleCdp {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 0;
    this.pending = new Map();
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (!message.id) return;
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error) request.reject(new Error(`${request.method}: ${message.error.message}`));
      else request.resolve(message.result);
    });
    socket.addEventListener('close', () => this.close());
  }

  send(method, params = {}, sessionId) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 15000);
      this.pending.set(id, { resolve, reject, timer, method });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  close() {
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error('Chromium CDP connection closed'));
    }
    this.pending.clear();
    this.socket.close();
  }
}

async function launchSiteBrowser() {
  const executable = browserExecutable();
  const directory = mkdtempSync(path.join(tmpdir(), 'createratio-site-cls-'));
  const args = [
    `--user-data-dir=${path.join(directory, 'profile')}`,
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
    '--headless=new',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-default-apps',
    '--disable-breakpad',
    '--metrics-recording-only',
    '--disable-features=MediaRouter,OptimizationHints,AutofillServerCommunication',
    '--proxy-server=http://127.0.0.1:9',
    '--proxy-bypass-list=127.0.0.1;localhost',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--window-size=1440,900',
    'about:blank'
  ];
  if (process.platform === 'darwin') args.push('--use-mock-keychain');
  if (process.env.CHROMIUM_NO_SANDBOX === '1') args.push('--no-sandbox');

  let diagnostics = '';
  let spawnError;
  let closed = false;
  let cdp;
  let socket;
  const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  child.stderr.on('data', data => {
    diagnostics = (diagnostics + data).slice(-5000);
  });
  child.on('error', error => {
    spawnError = error;
  });

  const kill = signal => {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  };

  const close = async () => {
    if (closed) return;
    closed = true;
    if (cdp) cdp.close();
    else socket?.close();
    kill('SIGTERM');
    await delay(200);
    kill('SIGKILL');
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };

  try {
    const endpoint = await eventually(async () => {
      if (spawnError) throw Object.assign(spawnError, { fatal: true });
      if (child.exitCode !== null) {
        throw Object.assign(new Error(`Chromium exited ${child.exitCode}: ${diagnostics}`), { fatal: true });
      }
      return devToolsEndpoint(await readFile(path.join(directory, 'profile', 'DevToolsActivePort'), 'utf8'));
    }, `Chromium startup (${executable})`);

    socket = new WebSocket(endpoint);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Chromium WebSocket handshake timed out')), 10000);
      socket.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
      socket.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          reject(new Error('Chromium WebSocket connection failed'));
        },
        { once: true }
      );
    });
    cdp = new SimpleCdp(socket);
    return { cdp, close };
  } catch (error) {
    try {
      await close();
    } catch {
      rmSync(directory, { recursive: true, force: true });
    }
    throw error;
  }
}

async function measurePageCls(cdp, url, viewport) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  try {
    await cdp.send('Target.activateTarget', { targetId });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: viewport.deviceScaleFactor,
        mobile: viewport.mobile
      },
      sessionId
    );
    if (viewport.mobile) {
      await cdp.send(
        'Emulation.setUserAgentOverride',
        {
          userAgent:
            'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
          userAgentMetadata: {
            brands: [{ brand: 'Chromium', version: '131' }],
            fullVersion: '131.0.0.0',
            platform: 'Android',
            platformVersion: '14.0.0',
            architecture: '',
            model: 'Pixel 7',
            mobile: true
          }
        },
        sessionId
      );
    }
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: CLS_OBSERVER_SCRIPT }, sessionId);
    await cdp.send('Page.navigate', { url }, sessionId);
    await eventually(async () => {
      const state = await cdp.send(
        'Runtime.evaluate',
        {
          expression: `location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`,
          returnByValue: true
        },
        sessionId
      );
      return state.result?.value === true;
    }, `page load (${url} @ ${viewport.name})`);
    const evaluation = await cdp.send(
      'Runtime.evaluate',
      { expression: SETTLE_AND_READ_SHIFTS, awaitPromise: true, returnByValue: true },
      sessionId
    );
    if (evaluation.exceptionDetails) {
      throw new Error(`CLS evaluation failed on ${url}: ${evaluation.exceptionDetails.text}`);
    }
    const shifts = evaluation.result?.value || [];
    const cls = computeSessionWindowCls(shifts);
    const totalShift = shifts.reduce((sum, entry) => sum + entry.value, 0);
    return { cls, totalShift, shifts };
  } finally {
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
  }
}

export async function checkSiteCls(
  output = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist/site'),
  options = {}
) {
  const budget = options.budget ?? CLS_BUDGET;
  const pages = options.pages ?? PUBLISHED_HTML_PAGES;
  const viewports = options.viewports ?? VIEWPORTS;

  const root = path.resolve(output);
  const files = loadBuiltSiteFiles(root);
  for (const page of pages) {
    if (!files.has(`/${page}`)) {
      throw new Error(`Missing built HTML page for CLS check: ${path.join(root, page)}`);
    }
  }

  const server = createBuiltSiteServer(files);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let browser;

  try {
    browser = await launchSiteBrowser();
    const results = [];
    for (const page of pages) {
      const route =
        page === 'index.html'
          ? '/'
          : page.endsWith('/index.html')
            ? `/${page.slice(0, -'index.html'.length)}`
            : `/${page}`;
      for (const viewport of viewports) {
        const measurement = await measurePageCls(browser.cdp, `${baseUrl}${route}`, viewport);
        results.push({ page, viewport: viewport.name, ...measurement });
      }
    }
    const violations = results.filter(result => result.cls > budget);
    if (violations.length > 0) {
      const summary = violations
        .map(item => `${item.page} (${item.viewport}): CLS ${item.cls.toFixed(4)} > budget ${budget}`)
        .join('\n- ');
      throw new Error(`Site CLS budget exceeded (<= ${budget}):\n- ${summary}`);
    }
    return { budget, results };
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  checkSiteCls(process.argv[2])
    .then(({ budget, results }) => {
      const maxCls = Math.max(0, ...results.map(item => item.cls));
      console.log(
        `Site CLS budget passed (<= ${budget}): ${results.length} page/viewport checks, max CLS ${maxCls.toFixed(4)}.`
      );
      for (const item of results) {
        console.log(`  ${item.page} [${item.viewport}]: CLS=${item.cls.toFixed(4)} (${item.shifts.length} shifts)`);
      }
    })
    .catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
