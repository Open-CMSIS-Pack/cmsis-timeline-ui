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

const { tableRows } = require('./table');

const { capture, state, viewerOptions } = JSON.parse(document.getElementById('capture').textContent);
const workerBody = JSON.parse(document.getElementById('backend').textContent);
const workerUrl = URL.createObjectURL(new Blob([workerBody], { type: 'text/javascript' }));

class LocalConnection {
  constructor() {
    this.readyState = 1;
    this.worker = new Worker(workerUrl);
    this.worker.onmessage = (event) => this.onmessage?.(event);
    this.worker.onerror = (event) => this.onerror?.(event);
    this.worker.postMessage({ type: 'init', capture, signalIds: viewerOptions?.focused?.inputs });
  }

  send(message) {
    this.worker.postMessage(JSON.parse(message));
  }
  close() {
    this.readyState = 3;
    this.worker.terminate();
  }
}

function download(content, filename, type) {
  const url = URL.createObjectURL(new Blob(Array.isArray(content) ? content : [content], { type }));
  const a = document.createElement('a');
  a.download = filename;
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportTable(message) {
  const { header, lines } = tableRows(capture, message);
  const parts = [header + '\r\n'];
  let batch = [];
  for (const row of lines) {
    batch.push(row);
    if (batch.length === 1024) {
      parts.push(batch.join('\r\n') + '\r\n');
      batch = [];
    }
  }
  if (batch.length) parts.push(batch.join('\r\n') + '\r\n');
  download(
    parts,
    'recording.' + message.format,
    message.format === 'tsv' ? 'text/tab-separated-values' : 'text/csv',
  );
}

let viewer;
const mediaWindows = new Map();
function showFrame(win, src) {
  if (win.child.closed || win.src === src) return;
  win.src = src;
  if (src) win.img.src = src;
  else win.img.removeAttribute('src');
}

function mediaWindow(message) {
  const existing = message.mode === 'video' && mediaWindows.get(message.streamId);
  if (existing && !existing.child.closed) {
    existing.child.focus();
    loadOriginal(existing, message);
    return;
  }
  const child = window.open('', '_blank', 'popup,width=700,height=480');
  if (!child) {
    viewer.setStatus('Allow pop-up windows to open the recorded video or image.');
    return;
  }
  child.document.title = message.title || 'Recorded frame';
  const img = child.document.createElement('img');
  img.alt = 'Recorded frame';
  img.style.cssText = 'width:100%;height:100%;object-fit:contain';
  child.document.body.style.cssText = 'margin:0;background:#181818;height:100vh';
  child.document.body.append(img);
  const win = { child, img, revision: 0 };
  if (message.mode === 'video') {
    mediaWindows.set(message.streamId, win);
    const btn = child.document.createElement('button');
    btn.textContent = 'Play / Pause';
    btn.style.cssText = 'position:absolute;bottom:8px;left:8px';
    btn.onclick = () => viewer.handleCommand({
      type: 'mediaControl',
      streamId: message.streamId,
      action: viewer.player?.playing && viewer.player.streamId === message.streamId ? 'pause' : 'play',
      time: viewer.marker,
    });
    child.document.body.append(btn);
  }
  loadOriginal(win, message);
}

// Open the window during the click, then load the original independently of the sidebar thumbnail.
function loadOriginal(win, { streamId, time }) {
  const revision = ++win.revision;
  viewer.call('media', { streamId, time, action: 'image' })
    .then((frame) => {
      if (win.revision === revision) showFrame(win, frame?.src);
    })
    .catch((error) => {
      if (win.revision === revision) viewer.setStatus(error.message);
    });
}
function openSignal(message) {
  const child = window.open('', '_blank', 'popup,width=900,height=520');
  if (!child) return viewer.setStatus('Allow pop-ups to open a signal window.');
  const copy = document.documentElement.cloneNode(true);
  copy.querySelector('#viewer').replaceChildren();
  copy.querySelector('#analysis')?.remove();
  copy.querySelector('title').textContent = message.title;
  copy.querySelector('#capture').textContent = JSON.stringify({capture, state:{}, viewerOptions:{
    ...viewerOptions, waveformRows: viewer.waveformRows, focused:{id:message.id, inputs:message.inputs}, viewState:message.viewState,
  }}).replace(/</g,'\\u003c');
  child.document.open();
  child.document.write('<!doctype html>' + copy.outerHTML);
  child.document.close();
}

function receive(message) {
  if (message.type === 'openSignal') openSignal(message);
  if (message.type === 'openMedia') mediaWindow(message);
  if (message.type === 'mediaTime') {
    const win = mediaWindows.get(message.streamId);
    if (win && !win.child.closed) {
      if (message.seek) {
        loadOriginal(win, message);
        return;
      }
      const blocks = capture.streams.find((s) => s.id === message.streamId)?.blocks || [];
      const selected = blocks.findLast((b) => b.time <= message.time);
      const frame = selected?.frames?.findLast((f) => f.time <= message.time) || selected?.image;
      if (frame) {
        ++win.revision;
        showFrame(win, frame.src || frame);
      }
    }
  }
  if (message.type === 'export') {
    if (message.format === 'html') {
      const clean = document.documentElement.cloneNode(true);
      clean.querySelector('#viewer').replaceChildren();
      const { focused, viewState, ...options } = viewerOptions || {};
      clean.querySelector('#capture').textContent = JSON.stringify({
        capture,
        state: message,
        viewerOptions: {
          ...options,
          ...(!focused && viewState ? { viewState: {
            ...viewState, timelineLayers: message.timelineLayers, timeSlotOverlays: message.timeSlotOverlays,
          } } : {}),
          waveformRows: viewer.waveformRows,
        },
      }).replace(/</g, '\\u003c');
      download('<!doctype html>' + clean.outerHTML, 'recording.html', 'text/html');
    } else exportTable(message);
  }
}

viewer = ViewerUI.mount(document.getElementById('viewer'), {
  ...viewerOptions,
  waveformRows: state?.waveformRows ?? viewerOptions?.waveformRows,
  sourceId: capture.catalogue?.sourceId || 'report',
  transport: () => new LocalConnection(),
  onAction: receive,
  readOnly: true,
  onReady(view) {
    view.restoreSelection(state).catch((error) => view.setStatus(error.message));
    const end = Number.isFinite(state?.end) && state.end === capture.end
      ? view.catalogue.range?.end ?? state.end : state?.end;
    if (Number.isFinite(state?.start) && Number.isFinite(end) && end > state.start)
      view.navigate(state.start, end - state.start);
    if (Number.isFinite(state?.cursor)) view.setMarker(state.cursor);
  },
});
document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-evidence-time]');
  if (target) viewer.setMarker(Number(target.dataset.evidenceTime), true);
});
window.addEventListener(
  'pagehide',
  () => {
    for (const { child } of mediaWindows.values()) if (!child.closed) child.close();
    URL.revokeObjectURL(workerUrl);
  },
  { once: true },
);
