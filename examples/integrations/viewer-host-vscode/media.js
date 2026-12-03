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
// generated with AI

'use strict';

const vscode = require('vscode');
const { randomBytes } = require('node:crypto');
const { scriptValue } = require('./index');

async function openMediaWindow(context, parent, input) {
  const { mode, streamId } = input;
  if (!['image', 'video'].includes(mode) || typeof streamId !== 'string' || !Number.isFinite(input.time))
    return;
  if (!parent.mediaWindows) parent.mediaWindows = new Map();
  const key = mode === 'video' ? streamId : null;
  if (key && parent.mediaWindows.has(key)) {
    parent.mediaWindows.get(key).reveal();
    return;
  }
  const binding = await parent.controller.openView({ media: { parentToken: parent.descriptor.token, streamId, mode } });
  if (parent.disposed) {
    await parent.controller.closeView(binding.token);
    return;
  }
  const nonce = randomBytes(18).toString('base64');
  const assets = vscode.Uri.joinPath(context.extensionUri, 'dist');
  const panel = vscode.window.createWebviewPanel(
    'sdsViewer.media',
    String(input.title || (mode === 'image' ? 'Recorded image' : 'Video')),
    vscode.ViewColumn.Active,
    { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [assets] },
  );
  parent.children.add(panel);
  if (key) parent.mediaWindows.set(key, panel);
  let firstFrame;
  const whenReady = new Promise((resolve) => {
    firstFrame = resolve;
  });
  const cleanup = parent.controller.onViewEvent(binding.token, (name) => {
    if (name === 'mediaReady') firstFrame(true);
  });
  panel.onDidDispose(() => {
    firstFrame(false);
    cleanup.dispose();
    if (key) parent.mediaWindows.delete(key);
    parent.children.delete(panel);
    parent.controller.closeView(binding.token).catch(console.error);
  });
  const config = { endpoint: binding.url, token: binding.token, streamId, time: input.time, mode };
  panel.webview.html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src ${new URL(binding.url).origin}; img-src data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<style nonce="${nonce}">html,body{margin:0;width:100%;height:100%;background:#151515;color:#eee}body{display:grid;grid-template-rows:1fr auto}img{width:100%;height:100%;min-height:0;object-fit:contain}footer{display:flex;align-items:center;gap:8px;padding:4px}button{font:inherit}</style></head>
<body><img alt="Recorded frame"><footer><button hidden>Play</button><span role="status">Loading frame…</span></footer>
<script type="application/json" id="media-config">${scriptValue(config)}</script>
<script nonce="${nonce}" src="${panel.webview.asWebviewUri(vscode.Uri.joinPath(assets, 'media-client.js'))}"></script></body></html>`;
  if (panel.active && vscode.env.uiKind === vscode.UIKind.Desktop) {
    try {
      await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
    } catch {
      /* The editor remains usable in the current window. */
    }
  }
  return { whenReady, dispose: () => panel.dispose() };
}

module.exports = { openMediaWindow };
