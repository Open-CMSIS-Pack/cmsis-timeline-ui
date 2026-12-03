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

const { randomBytes, randomUUID } = require('node:crypto');
const vscode = require('vscode');
const { viewScripts } = require('../view-modules');
const { BackendController } = require('../../backends/viewer-backend');

function scriptValue(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function renderView(webview, context, descriptor, options) {
  const asset = (file) =>
    webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'dist', file)).toString();
  const origin = new URL(descriptor.url).origin;
  const nonce = randomBytes(18).toString('base64');
  const config = {
    endpoint: descriptor.url,
    sourceId: descriptor.sourceId,
    token: descriptor.token,
    ...options.viewer,
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${webview.cspSource} 'unsafe-inline'; connect-src ${origin}; img-src ${webview.cspSource} data: blob:; media-src blob: data:; font-src ${webview.cspSource}; worker-src blob:">
<link rel="stylesheet" href="${asset('codicons/codicon.css')}"><link rel="stylesheet" href="${asset('viewer.css')}"></head>
<body><main id="viewer"></main><script nonce="${nonce}" src="${asset('viewer.js')}"></script>
${viewScripts(options.modules, nonce)}
<script nonce="${nonce}">
acquireVsCodeApi().setState(${scriptValue(options.restore)});
ViewerUI.mount(document.getElementById('viewer'), { ...${scriptValue(config)}, hostEvents: true });
</script></body></html>`;
}

/** Each source shares its worker and each panel owns one viewer session. */
class ViewerHost {
  constructor(context, options) {
    this.context = context;
    this.options = options;
    this.sources = new Map();
    this.modules = new Map();
    this.panels = new Set();
    this.lastActive = undefined;
    this.closed = false;
    this.events = new vscode.EventEmitter();
    context.subscriptions.push(
      vscode.window.registerWebviewPanelSerializer(options.viewType, {
        deserializeWebviewPanel: async (panel, state) => {
          try {
            if (!state?.source) throw new Error('The recording path could not be restored.');
            await this.open(state.source, panel, state.viewState, state.focused, state.panelId);
          } catch (error) {
            panel.dispose();
            vscode.window.showErrorMessage(error.message);
          }
        },
      }),
    );
  }

  registerViewModule(id, javascript) {
    if (typeof id !== 'string' || !id || typeof javascript !== 'string' || !javascript.trim())
      throw Error('Expected a module ID and browser JavaScript');
    if (this.modules.has(id)) throw Error('Duplicate module ID: ' + id);
    this.modules.set(id, javascript);
    for (const view of this.panels) view.reload();
    return { dispose: () => {
      if (this.modules.get(id) !== javascript) return;
      this.modules.delete(id);
      for (const view of this.panels) view.reload();
    }};
  }

  async openSignal(parent, message) {
    const cat = await parent.controller.getCatalogue(parent.descriptor.token);
    const allowed = new Set(cat.signals.map(s => s.id));
    if (typeof message.id !== 'string' || !Array.isArray(message.inputs) || !message.inputs.length ||
        message.inputs.length > 8 || !message.inputs.every(id => allowed.has(id))) throw Error('Unknown signal selection');
    const focus = {id:message.id, inputs:message.inputs, title:String(message.title || 'Signal')};
    const view = await this.open(parent.source, undefined, message.viewState, focus);
    view.panel.reveal();
    if (vscode.env.uiKind === vscode.UIKind.Desktop && await view.whenReady) {
      if (view.panel.active) await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
    }
    return view;
  }

  async open(source, existingPanel, panelState, focused, panelId = randomUUID()) {
    if (this.closed) throw new Error('The viewer host has closed.');
    const key = this.options.sourceKey(source);
    let shared = this.sources.get(key);
    if (!shared) {
      shared = { controller: new BackendController(this.options.backend(source)), users: 0 };
      this.sources.set(key, shared);
    }
    shared.users++;
    const release = () => {
      if (--shared.users === 0 && this.sources.get(key) === shared) {
        this.sources.delete(key);
        Promise.resolve(shared.controller.dispose()).catch(console.error);
      }
    };
    let descriptor;
    let panel;
    let registered = false;
    try {
      const restoredState = existingPanel && await this.options.loadPanelState?.(panelId);
      const viewState = restoredState ?? panelState ?? await this.options.loadViewState?.(source);
      if (!restoredState && viewState) this.options.savePanelState?.(panelId, viewState);
      descriptor = await shared.controller.openView(focused ? {signalIds: focused.inputs} : {});
      if (this.closed) throw new Error('The viewer host has closed.');
      const title = focused?.title || this.options.title(source);
      const settings = {
        enableScripts: true,
        localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')],
      };
      panel =
        existingPanel ||
        vscode.window.createWebviewPanel(
          this.options.viewType,
          title,
          { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
          { ...settings, retainContextWhenHidden: true },
        );
      panel.webview.options = settings;
      panel.title = title;
      const view = { panel, source, title, controller: shared.controller, descriptor, children: new Set() };
      let signalReady;
      view.whenReady = new Promise((resolve) => {
        signalReady = resolve;
      });
      view.viewState = viewState;
      view.focused = focused;
      view.sendEvent = (name, params) => shared.controller.sendViewEvent(descriptor.token, name, params);
      view.modules = this.modules;
      this.panels.add(view);
      this.lastActive = view;
      const listener = shared.controller.onViewEvent(descriptor.token, (name, params) => {
        if (name === 'ready') {
          signalReady(true);
          return;
        }
        if (name === 'viewState' || name === 'panelChoices') {
          view.viewState = { ...view.viewState, ...params };
          return Promise.all([
            this.options.savePanelState?.(panelId, view.viewState),
            name === 'viewState' && !focused && this.options.saveViewState?.(source, view.viewState),
          ]);
        }
        return Promise.resolve(this.options.onMessage?.(view, { ...params, type: name })).catch(error => {
          vscode.window.showErrorMessage(error.message);
        });
      });
      const active = panel.onDidChangeViewState(() => {
        if (panel.active) this.lastActive = view;
      });
      panel.onDidDispose(() => {
        this.options.flushViewState?.();
        view.disposed = true;
        signalReady(false);
        listener.dispose();
        active.dispose();
        for (const child of view.children) child.dispose();
        this.panels.delete(view);
        if (this.lastActive === view) this.lastActive = [...this.panels].at(-1);
        Promise.resolve(shared.controller.closeView(descriptor.token)).catch(console.error).finally(release);
        this.events.fire();
      });
      registered = true;
      view.reload = () => {
        panel.webview.html = renderView(panel.webview, this.context, descriptor, {
          restore: {source, focused, panelId},
          viewer: { ...this.options.viewerOptions?.(source), title, focused, viewState: view.viewState },
          modules:[...this.modules.values()],
        });
      };
      view.reload();
      this.events.fire();
      return view;
    } catch (error) {
      if (panel) panel.dispose();
      if (!registered) {
        if (descriptor) await shared.controller.closeView(descriptor.token);
        release();
      }
      throw error;
    }
  }

  dispose() {
    this.closed = true;
    for (const view of [...this.panels]) view.panel.dispose();
    this.events.dispose();
  }
}

module.exports = { ViewerHost, scriptValue };
