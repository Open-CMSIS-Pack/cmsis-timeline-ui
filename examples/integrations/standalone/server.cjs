/**
 * Copyright 2026 Arm Limited
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

'use strict';
// generated with AI
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');

function renderPage(bindings, nonce) {
  const bootstrap = JSON.stringify(bindings).replace(/</g, '\\u003c');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<title>CMSIS Timeline UI embedding example</title>
<link rel="stylesheet" href="/viewer.css"><link rel="stylesheet" href="/codicons/codicon.css">
<style>body{margin:16px;font-family:system-ui}section{margin-bottom:20px}.viewer{height:320px;width:100%;border:1px solid #888}button{margin:8px}</style>
</head><body><h1>Two independent viewers</h1>
<p>Resize the browser, navigate each recording, or close either view independently.</p>
<section id="first"><h2>Temperature</h2><button type="button">Close temperature view</button><div class="viewer"></div></section>
<section id="second"><h2>Pressure</h2><button type="button">Close pressure view</button><div class="viewer"></div></section>
<script nonce="${nonce}" src="/viewer.js"></script><script nonce="${nonce}">
if (ViewerUI.GetApiVersion() !== 0x0100) throw new Error('Unsupported viewer API');
const bindings = ${bootstrap};
const releaseViews = Array.from(document.querySelectorAll('section'), (section, index) => {
  const binding = bindings[index];
  const viewer = ViewerUI.mount(section.querySelector('.viewer'), {
    endpoint: binding.url, sourceId: binding.sourceId, token: binding.token,
    availableActions: ['fit', 'prev', 'next'],
  });
  let released = false;
  async function release() {
    if (released) return;
    released = true;
    viewer.dispose();
    const response = await fetch('/views/' + index, { method: 'DELETE', keepalive: true, headers: { Authorization: 'Bearer ' + binding.token } });
    if (!response.ok) throw new Error('Could not release the viewer binding');
  }
  section.querySelector('button').addEventListener('click', async event => {
    event.currentTarget.disabled = true;
    await release();
    section.querySelector('.viewer').replaceChildren();
    section.dataset.closed = 'true';
  }, { once: true });
  return release;
});
addEventListener('pagehide', event => {
  if (!event.persisted) releaseViews.forEach(release => void release());
});
</script></body></html>`;
}

async function startExample() {
  const { BackendController } = require('./runtime/controller.js');
  const controller = new BackendController({ adapterPath: path.join(__dirname, 'source.cjs') });
  const assets = new Map([
    ['/viewer.js', ['cmsis-timeline-ui/assets/viewer.js', 'text/javascript']],
    ['/viewer.css', ['cmsis-timeline-ui/assets/viewer.css', 'text/css']],
    ['/codicons/codicon.css', ['cmsis-timeline-ui/assets/codicons/codicon.css', 'text/css']],
    ['/codicons/codicon.ttf', ['cmsis-timeline-ui/assets/codicons/codicon.ttf', 'font/ttf']],
  ].map(([url, [name, type]]) => [url, { body: fs.readFileSync(require.resolve(name)), type }]));
  let server;
  try {
    const activeViews = new Map();
    server = createServer((request, response) => {
      void (async () => {
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('X-Content-Type-Options', 'nosniff');
        const asset = assets.get(request.url);
        if (request.method === 'GET' && asset) {
          response.setHeader('Content-Type', asset.type);
          response.end(asset.body);
        } else if (request.method === 'GET' && request.url === '/') {
          const bindings = [];
          try {
            for (const id of ['temperature', 'pressure']) {
              bindings.push(await controller.openView({ signalIds: [id] }));
            }
            if (response.destroyed) return;
            const nonce = randomBytes(16).toString('base64');
            const html = renderPage(bindings, nonce);
            response.setHeader('Content-Type', 'text/html; charset=utf-8');
            response.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src data: blob:; connect-src 'self' ${bindings[0].url}; base-uri 'none'; frame-ancestors 'none'`);
            response.end(html);
            bindings.forEach(({ token }, index) => activeViews.set(token, index));
          } finally {
            await Promise.all(bindings.filter(({ token }) => !activeViews.has(token))
              .map(({ token }) => controller.closeView(token)));
          }
        } else if (request.method === 'DELETE' && /^\/views\/[01]$/.test(request.url)) {
          const token = request.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
          if (activeViews.get(token) !== Number(request.url.slice(-1))) {
            response.writeHead(403).end();
            return;
          }
          await controller.closeView(token);
          activeViews.delete(token);
          response.writeHead(204).end();
        } else response.writeHead(404).end();
      })().catch(error => { response.writeHead(500).end(String(error.message)); });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}`;
    let closing;
    return { url, close() {
      return closing ??= (async () => {
        try {
          await new Promise((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve());
            server.closeAllConnections();
          });
        } finally { await controller.dispose(); }
      })();
    } };
  } catch (error) {
    server?.close();
    server?.closeAllConnections();
    await controller.dispose();
    throw error;
  }
}

exports.startExample = startExample;
if (require.main === module) {
  startExample().then(example => {
    process.stdout.write(`Open ${example.url}\n`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void example.close(); });
  }).catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
