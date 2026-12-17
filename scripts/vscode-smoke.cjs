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
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

function ready(view) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Webview did not register with the worker')),
      18000,
    );
    view.whenReady.then((ok) => {
      clearTimeout(timer);
      if (ok) resolve();
      else reject(new Error('Webview closed'));
    });
  });
}
// Run inside a real webview using the demo's browser bundle.
function checkObjectLifecycle() {
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const root = document.getElementById('viewer');
  const options = { transport: () => ({ readyState: 0, close() {} }) };
  const mount = () => ViewerUI.mount(root, options);
  const catalogue = {
    sourceId: 'test',
    range: { start: 0, end: 1000 },
    streams: [
      { id: 's', label: 'Sensor', kind: 'values', states: ['Active'] },
      { id: 'a', label: 'Stereo', kind: 'audio', audio: { format: 'pcm', bitDepth: 16, channels: 2, sampleRate: 16000 } },
    ],
    capabilities: ['statistics'],
    signals: ['x', 'left', 'right'].map((id, i) => ({
      id, streamId: i ? 'a' : 's', label: id, graphType: 1, analysis: {kind: 'scalar'},
    })),
    graphTypes: [{handle: 1, name: 'XyGraph', version: '1.0'}],
  };
  const probe = mount();
  const pauseLabel = 'Pause Viewport Updates';
  const pauseEntry = () => [...probe.menu.querySelectorAll('button')].find(b => b.textContent === pauseLabel);
  const register = (sessionId, toolbar) => probe.message({ type: 'registered', version: '1.0', sessionId,
    sourceId: 'test', catalogueRevision: 1, dataRevision: 1, catalogue: { ...catalogue, toolbar } });
  register(1, { pauseUpdates: { enabled: true, visible: false }, guides: { visible: true } });
  probe.config.click();
  check(!probe.buttons.has('pauseUpdates') && pauseEntry()?.getAttribute('aria-checked') === 'false' &&
    probe.buttons.has('guides'), 'Registration selects menu-only pause and a visible guide');
  pauseEntry().click();
  probe.closeMenu();
  probe.message({ type: 'catalogue', sessionId: 1, catalogueRevision: 2, catalogue: { ...catalogue,
    toolbar: { pauseUpdates: false, guides: false } } });
  check(probe.buttons.has('pauseUpdates') && probe.buttons.has('guides'),
    'Catalogue refresh preserves the registration profile and the user choice');
  probe.resetDisplay();
  check(!probe.buttons.has('pauseUpdates') && probe.buttons.has('guides'), 'Reset restores backend defaults');
  probe.config.click();
  register(2);
  probe.config.click();
  check(!probe.buttons.has('guides') && !probe.buttons.has('pauseUpdates') && !pauseEntry(),
    'Registration without a toolbar restores GUI defaults and removes pause from the menu');
  probe.dispose();
  const first = mount();
  first.socket.onmessage({ data: JSON.stringify({ type: 'registered', version: '1.0', sessionId: 1,
    sourceId: 'test', catalogueRevision: 1, dataRevision: 1, catalogue }) });
  const group = first.panels.get('s');
  const field = group.signalEntries.get('x');
  const lane = group.tracks[0];
  const renderer = first.renderers.get('x');
  check(ViewerUI.GetApiVersion() === 0x0100, 'Package version');
  for (const obj of [first, first.commandBar, first.statusBar, first.timeRuler,
    ...first.rowObjects, ...first.renderers.values()])
    check(obj instanceof ViewerUI.ViewerObject && obj.GetApiVersion() === 256, 'GUI object version');
  const stereo = first.panels.get('a');
  check(stereo.tracks[0].ids.length === 2, 'Shared stereo lane');
  check(stereo.play.parentElement === stereo.name && stereo.play.nextElementSibling.textContent === 'Stereo' &&
    stereo.side.firstElementChild.textContent === 'PCM 16 bit · 2 ch · 16000 Hz' &&
    [...stereo.side.querySelectorAll('[data-signal]')].map(channel => channel.dataset.signal).join() === 'left,right',
    'Stereo heading, format and channel names occupy separate rows');
  check(!root.querySelector('.sv-pin,.codicon-pin,.codicon-pinned,.sv-scale-limits'), 'Compact sidebar');
  check(field.el.children.length === 4 && field.el.contains(field.box) && field.el.contains(field.val),
    'Single signal entry with checkbox, color, name and value');
  first.setMarker(250);
  const wave = lane.canvas.getBoundingClientRect();
  lane.canvas.dispatchEvent(new PointerEvent('pointermove', {
    clientX: wave.left + wave.width / 2, clientY: wave.top + wave.height / 2, bubbles: true,
  }));
  group.name.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
  check(![...first.menu.querySelectorAll('button')].some(b => /Statistics|State:/.test(b.textContent)),
    'Deferred group statistics are absent for a source that supports statistics');
  field.el.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
  let outsidePressReachedField = false;
  field.el.addEventListener('pointerdown', e => {
    outsidePressReachedField = !first.menu && !e.defaultPrevented;
    e.stopPropagation();
  }, { once: true });
  field.el.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true, cancelable: true }));
  check(outsidePressReachedField && !first.menu, 'Outside press on the opening cell closes before the field handles it');
  field.el.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
  const actions = [...first.menu.querySelectorAll('button')];
  check(!actions.some(b => /\b(?:pin|unpin)\b/i.test(b.textContent)), 'Signal menu without pin action');
  check(actions.some(b => b.textContent === 'Fit scale to recording') &&
    !actions.some(b => b.textContent === 'Measure marker interval'),
    'Signal menu retains scale fitting and omits deferred marker measurement');
  const scaleAction = actions.find(b => b.textContent.includes('Set scale limits'));
  check(scaleAction, 'Signal menu offers scale limits');
  scaleAction.click();
  const form = root.querySelector('.sv-scale-form');
  const limits = form.querySelectorAll('input');
  limits[0].value = '-2';
  limits[1].value = '5';
  form.requestSubmit();
  check(first.scales.get(first.scaleKey('x'))?.min === -2, 'Edit scale through the signal menu');
  const spectrum = [...first.views.values()].find(v => v.parent === 'x');
  first.showPresentation(spectrum, true);
  check(first.panels.get('s').tracks.find(t => t.derived).GetApiVersion() === 256, 'Derived lane');
  check(group.disposed && lane.disposed && field.disposed, 'Retired row objects');
  check(first.renderers.get('x') === renderer && !renderer.disposed, 'Renderer reused');
  first.panels.get('s').signalEntries.get('x').box.click();
  check(first.panels.get('s').signalEntries.has('x') &&
    first.panels.get('s').tracks.every(t => t.singleSignal !== 'x'), 'Disabled entry without raw lane');
  const toggle = () => first.panels.get('s').name.querySelector('button[aria-expanded]');
  toggle().click();
  check(toggle().getAttribute('aria-expanded') === 'false' && first.panels.get('s').panel.children.length === 1,
    'One click collapses the entire group to its heading');
  toggle().click();
  const reopened = first.panels.get('s');
  check(toggle().getAttribute('aria-expanded') === 'true' && !reopened.signalEntries.get('x').box.checked &&
    reopened.tracks.length === 1 && reopened.tracks[0].derived, 'Reopen restores signal and derived choices');
  check(first.addWaveform('x') && !first.addWaveform('x'), 'Explicit row is idempotent');
  const panel = () => first.panels.get('s');
  const rows = () => [...panel().panel.querySelectorAll('.sv-signal-track')].map(row => row.dataset.track);
  const choices = () => [...panel().panel.querySelectorAll('.sv-xy-sidebar input')].map(box => box.closest('[data-signal]').dataset.signal);
  const raw = () => panel().tracks.filter(track => !track.derived).flatMap(track => track.ids);
  check(rows().join() === 'x' && !panel().panel.querySelector('.sv-xy-sidebar') &&
    raw().join() === 'x' && !panel().signalEntries.get('x').box, 'Unchecked signal becomes one dedicated waveform');
  check(first.renderers.get('x') === renderer && panel().tracks.some(t => t.derived), 'Reuse renderer and preserve derived lane');
  const expanded = { ...catalogue,
    streams: [{ ...catalogue.streams[0], sharedYScale:true }, catalogue.streams[1]],
    signals: [...catalogue.signals, { id:'y', streamId:'s', label:'Y', graphType:1 }] };
  first.applyCatalogue(expanded, false);
  check(rows().join() === 'x' && choices().join() === 'y' && raw().join() === 'x,y' &&
    panel().sharedScaleIds.join() === 'x,y', 'Dedicated row and selectable sibling share a scale');
  panel().signalEntries.get('y').box.click();
  check(raw().join() === 'x' && panel().sharedScaleIds.join() === 'x' &&
    first.exportSelection().signalIds.includes('x'), 'Clearing the list retains the dedicated signal');
  toggle().click();
  check(raw().length === 0, 'Collapsing the group retires both layouts');
  toggle().click();
  first.applyCatalogue({ ...expanded, signals: expanded.signals.filter(signal => signal.id !== 'x') }, false);
  check(!rows().length && !raw().length, 'Removed signal has no row or raw trace');
  first.applyCatalogue(expanded, false);
  check(rows().join() === 'x' && raw().join() === 'x', 'Returning signal restores its dedicated layout');
  check(first.removeWaveform('x') && !first.removeWaveform('x') && choices().join() === 'x,y' &&
    !panel().signalEntries.get('x').box.checked && !raw().length, 'Removing the layout restores the prior checkbox');
  first.dispose();
  check(renderer.disposed, 'Renderer released on viewer disposal');
  const next = mount();
  first.dispose();
  next.rulerTitle.dispatchEvent(new MouseEvent('contextmenu', {button: 2, bubbles: true, cancelable: true}));
  check(!first.menu && next.menu && root.querySelectorAll('.sv-popup').length === 1, 'Remounted context menu');
  next.closeMenu();

  const mono = { ...catalogue.streams[1], label: 'Mono', audio: { ...catalogue.streams[1].audio, channels: 1 } };
  const channel = { id: 'mono-channel', streamId: mono.id, fieldName: 'sample', graphType: 1, analysis: { kind: 'scalar' } };
  for (const label of ['Channel 1', '', undefined, '  ']) {
    const signal = label === undefined ? channel : { ...channel, label };
    next.applyCatalogue({ ...catalogue, streams: [mono], signals: [signal] }, false);
    const group = next.panels.get(mono.id);
    check(group.side.querySelector('.sv-value-name')?.textContent === (label?.trim() ? label : undefined),
      'Mono channel label comes from the catalogue');
    check(group.track.ids.join() === channel.id && group.side.dataset.signal === channel.id && group.play.parentElement === group.name,
      'Unnamed channel retains its waveform, context target and group playback');
  }
  const signals = catalogue.signals.map(signal => signal.id === 'right' ? { ...signal, label: '' } : signal);
  next.applyCatalogue({ ...catalogue, signals }, false);
  const mixed = next.panels.get(stereo.st.id);
  check(mixed.track.ids.join() === 'left,right' &&
    [...mixed.side.querySelectorAll('.sv-value-name')].map(item => item.textContent).join() === 'left',
    'Mixed stereo only lists the named channel');
  next.dispose();

  const withInfo = ViewerUI.mount(root, {
    ...options,
    infoLanes: [
      { id: 'summary', label: 'Summary', text: 'Fixed text', before: 'a' },
      { id: 'note', label: 'Note', text: 'Group text', groupId: 'a', before: 'content' },
      { id: 'boxes', label: 'Block boundaries', groupId: 'a', text: 'Audio caption' },
    ],
  });
  const tagged = { id: '$tags', streamId: '$tags', label: 'Tags', graphType: 2 };
  const words = { id: 'words', streamId: 'a', label: 'Spoken words', graphType: 3, infoOnly: true };
  const video = { id: 'v', label: 'Video', kind: 'image', image: { width: 3, height: 1, pixelFormat: 'RGB565' } };
  const frame = { id: 'frame', label: 'Frames', streamId: video.id, graphType: 4, rangeScopeIds: [7] };
  const audioCatalogue = {
    ...catalogue,
    streams: [...catalogue.streams, video],
    signals: [...catalogue.signals.map(signal => ({ ...signal, rangeScopeIds: [signal.streamId === 'a' ? 5 : 6] })),
      tagged, words, frame],
    rangeScopes: [
      { id: 5, scope: 'stream', streamId: 'a', blockTimeSlots: true,
        infoLane: { id: 'boxes', label: 'Block boundaries', rangeTypes: [0x17], signalIds: [words.id] } },
      { id: 6, scope: 'stream', streamId: 's', blockTimeSlots: true },
      { id: 7, scope: 'stream', streamId: 'v', blockTimeSlots: true,
        infoLane: { id: 'boxes', label: 'Info', text: 'Video caption', rangeTypes: [0x17] } },
    ],
  };
  const overlayCatalogue = {
    ...audioCatalogue,
    rangeScopes: audioCatalogue.rangeScopes.map(({ infoLane, ...scope }) => scope),
  };
  const slots = (groupId = 'a', signalId) =>
    withInfo.sidebarActions(withInfo.panels.get(groupId).st, signalId).find(item => item.label === 'Time-slot boxes');
  const audioPanel = () => withInfo.panels.get('a').panel;
  withInfo.applyCatalogue(overlayCatalogue, false);
  check(slots()?.checked === false && !audioPanel().querySelector('.sv-info-row canvas'), 'Overlay defaults off');
  withInfo.applyCatalogue(audioCatalogue, false);
  const info = audioPanel().children[1];
  const slotTrack = withInfo.panels.get('a').tracks.find(track => track.timeSlotScopeId === 5);
  const caption = info.querySelector('.sv-info-text');
  check(info.querySelector('.sv-info-label').textContent === 'Block boundaries' &&
    slotTrack?.canvas === info.querySelector('canvas') && slotTrack.ids.includes(words.id) &&
    withInfo.panels.get('a').track.ids.join() === 'left,right' && !withInfo.fieldSelection.has(words.id) &&
    slotTrack.el.contains(caption) && caption.textContent === 'Audio caption' &&
    getComputedStyle(caption).pointerEvents === 'none' && audioPanel().querySelectorAll('.sv-info-row').length === 2,
    'Audio text, timed entries and selectable time slots share one InfoLane');
  const videoInfo = withInfo.panels.get('v').panel.querySelector('.sv-info-row');
  check(videoInfo.querySelector('canvas') && videoInfo.querySelector('.sv-info-text')?.textContent === 'Video caption',
    'A source can supply its own caption for the same row ID in another group');
  check(
    info.offsetHeight === audioPanel().firstElementChild.offsetHeight &&
    audioPanel().children[2].textContent === 'NoteGroup text' &&
    audioPanel().previousElementSibling.textContent === 'SummaryFixed text' &&
    withInfo.body.firstElementChild.textContent === 'Data tags', 'InfoLane ordering, sizing and separate Data tags');
  const collapse = () => audioPanel().querySelector('button[aria-expanded]').click();
  collapse();
  check(audioPanel().children.length === 1, 'InfoLanes collapse with their group');
  collapse();
  check(audioPanel().children[1].textContent === 'Block boundariesAudio caption', 'Reopening restores the combined InfoLane');
  check(slots()?.checked === false && slots('v')?.checked === false && slots('s', 'x')?.checked === false,
    'Every signal overlay starts off with the dedicated lane visible');
  slots().click();
  check(slots().checked && !slots('v').checked && !slots('s', 'x').checked, 'Audio overlay is independent');
  slots('v').click();
  slots('s', 'x').click();
  slots().click();
  check(!slots().checked && slots('v').checked && slots('s', 'x').checked &&
    audioPanel().children[1].querySelector('canvas'), 'Overlay toggles leave the dedicated lane visible');
  const saved = withInfo.exportSelection().timeSlotOverlays;
  withInfo.restoreSelection({ timeSlotOverlays: [] });
  check(!slots('v').checked && !slots('s', 'x').checked, 'Clearing overlay choices');
  withInfo.restoreSelection({ timeSlotOverlays: saved });
  check(slots('v').checked && slots('s', 'x').checked, 'Restore each overlay choice');
  withInfo.applyCatalogue(overlayCatalogue, false);
  check(!audioPanel().querySelector('.sv-info-row canvas') && slots('v').checked,
    'The source declaration controls the dedicated lane independently of the overlay choices');
  withInfo.dispose();
}

// Observe the painted label while successive moves are still arriving.
async function checkMovingCursor(view) {
  const canvas = view.tracks[0].canvas;
  const ctx = canvas.getContext('2d');
  const drawText = ctx.fillText;
  const send = view.send;
  const pointerFrames = [];
  view.send = function (message) {
    if (message.type === 'uiEvent' && message.name === 'pointer' && message.params.pointerId === 17)
      pointerFrames.push(message);
    return send.call(this, message);
  };
  const painted = new Set();
  ctx.fillText = function (text, ...args) {
    if (this.fillStyle === '#ef8984') painted.add(String(text).split('   ')[0]);
    return drawText.call(this, text, ...args);
  };
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  try {
    const bounds = canvas.getBoundingClientRect();
    const ruler = view.ruler.getBoundingClientRect();
    let expected;
    for (let i = 1; i <= 32; i++) {
      const move = new PointerEvent('pointermove', {bubbles: true, pointerType: 'mouse', pointerId: 17,
        clientX: ruler.left + ruler.width * i / 34, clientY: bounds.top + 2});
      const time = view.start + (move.clientX - ruler.left) / ruler.width * view.span;
      expected = view.valueText(time * 2, 'a');
      canvas.dispatchEvent(move);
      if (i === 1) await view.call('waitForPointer');
      await frame();
    }
    if (painted.size < 3) throw Error('Cursor labels did not advance during continuous movement');
    for (let i = 0; i < 60 && !painted.has(expected); i++) await frame();
    if (!painted.has(expected)) throw Error('The label did not reach the final pointer position');
    if (pointerFrames.length !== 1 || !Number.isInteger(pointerFrames[0].deliveryId))
      throw Error('The busy worker should have exactly one unacknowledged pointer event on the wire');
    await view.call('releasePointer');
  } finally {
    view.send = send;
    ctx.fillText = drawText;
  }
}

// Exercise the GUI over a real worker socket and observe input at the source.
async function verifySocketNavigation(extension) {
  const { BackendController } = require('../examples/backends/viewer-backend');
  const controller = new BackendController({ adapterPath: require.resolve('../examples/backends/viewer-backend/fixtures/source.cjs'),
    sourceOptions: { holdPointerId: 17 } });
  const assets = vscode.Uri.joinPath(extension.extensionUri, 'dist');
  const binding = await controller.openView();
  const panel = vscode.window.createWebviewPanel('smoke.viewerInput', 'Timeline input', vscode.ViewColumn.Active,
    { enableScripts: true, localResourceRoots: [assets] });
  let timer, listener;
  const vscodeMessages = [];
  panel.webview.onDidReceiveMessage(message => vscodeMessages.push(message));
  try {
    const result = new Promise((resolve, reject) => {
      const hosted = [];
      timer = setTimeout(async () => {
        try {
          const inputs = await controller.call('readInputs');
          reject(Error('Timed out checking WebSocket navigation. Host events ' + JSON.stringify(hosted) +
            ', worker inputs ' + JSON.stringify(inputs.map(m => [m.name, m.params.pointerId, m.params.phase]))));
        } catch (error) { reject(error); }
      }, 18000);
      controller.on('notification', (event, payload) => {
        if (event === 'checkFailed') reject(Error(payload.message));
      });
      listener = controller.onViewEvent(binding.token, (name, params) => {
        hosted.push(name);
        if (name === 'viewState') controller.sendViewEvent(binding.token, 'exportRequest', { format: 'csv' }).catch(reject);
        if (name === 'export') resolve(params);
      });
    });
    const resource = file => panel.webview.asWebviewUri(vscode.Uri.joinPath(assets, file));
    const nonce = require('node:crypto').randomBytes(18).toString('hex');
    panel.webview.html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none';
      connect-src ${new URL(binding.url).origin}; script-src 'nonce-${nonce}'; style-src ${panel.webview.cspSource} 'unsafe-inline'">
      <link rel="stylesheet" href="${resource('viewer.css')}"><main id="viewer"></main>
      <script nonce="${nonce}" src="${resource('viewer.js')}"></script><script nonce="${nonce}">
      let lifecycleError;
      try { (${checkObjectLifecycle.toString()})(); } catch (error) { lifecycleError = error; }
      ViewerUI.mount(document.getElementById('viewer'), {
        ...${JSON.stringify({ endpoint: binding.url, token: binding.token, sourceId: binding.sourceId })},
        hostEvents: true, viewState: {unit: 'ns', start: 0, span: 100}, async onReady(view) {
          try {
            if (lifecycleError) throw lifecycleError;
            await (${checkMovingCursor.toString()})(view);
            const canvas = view.tracks[0].canvas;
            const rect = canvas.getBoundingClientRect();
            canvas.dispatchEvent(new WheelEvent('wheel', {bubbles: true, cancelable: true, deltaY: -80,
              clientX: rect.left + rect.width / 2, clientY: rect.top + 2}));
          } catch (error) { await view.call('checkFailed', {message: error.message}); }
        }
      });</script>`;
    const exported = await result;
    const inputs = await controller.call('readInputs');
    const moves = inputs.filter(input => input.name === 'pointer' && input.params.pointerId === 17);
    assert.equal(moves.length, 2, 'Only the active and the last of 32 moves reach the slow source');
    const pointer = moves[1];
    assert.ok(Math.abs(moves[0].params.anchor - 1 / 34) < 0.01);
    assert.ok(Math.abs(pointer.params.anchor - 32 / 34) < 0.01);
    const wheel = inputs.find(input => input.name === 'wheel' && input.params.deltaY === -80);
    assert.equal(pointer.params.signalId, 'a');
    assert.equal(pointer.sessionId, wheel.sessionId);
    assert.equal(wheel.params.action, 'zoom');
    assert.ok(Math.abs(wheel.params.anchor - 0.5) < 0.01);
    assert.equal(exported.start, wheel.params.start);
    assert.equal(exported.end, wheel.params.start + wheel.params.span);
    assert.deepEqual(vscodeMessages, []);
  } finally {
    clearTimeout(timer);
    listener?.dispose();
    panel.dispose();
    await controller.dispose();
  }
}

exports.run = async () => {
  const root = process.env.TIMELINE_SMOKE_ROOT;
  const recording = path.join(root, 'data', 'Signal.4.sds');
  const extension = vscode.extensions.getExtension('local.sds-viewer');
  assert.ok(extension);
  await verifySocketNavigation(extension);
  const api = await extension.activate();
  const gyro = await vscode.commands.executeCommand('sdsViewer.openGyroExample');
  try {
    await ready(gyro);
    const catalogue = await gyro.controller.getCatalogue(gyro.descriptor.token);
    assert.ok(catalogue.streams.some(stream => stream.id === 'Gyroscope'));
  } finally {
    gyro.panel.dispose();
  }
  const a = await api.openRecording(recording);
  await ready(a);
  const b = await api.openRecording(recording);
  try {
    await ready(b);
    let cat = await b.getCatalogue();
    for (
      let attempt = 0;
      attempt < 100 && cat.streams.find((s) => s.id === 'Signal')?.blockCount !== 3;
      ++attempt
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      cat = await b.getCatalogue();
    }
    assert.equal(cat.streams.find((s) => s.id === 'Signal')?.blockCount, 3);
    assert.equal(cat.signals.filter((s) => s.graphType === 1).length, 2);
    const lane = cat.rangeScopes.find(scope => scope.streamId === 'Signal')?.infoLane;
    assert.equal(lane?.label, 'Info');
    assert.deepEqual(lane.rangeTypes, [0x17]);
    assert.equal(a.sourceKey, b.sourceKey);
    const signal = cat.signals.find(s => s.graphType === 1);
    const parentGroup = vscode.window.tabGroups.activeTabGroup;
    const single = await b.openSignal(signal.id);
    try {
      await ready(single);
      assert.deepEqual((await single.getCatalogue()).signals.map(s=>s.id),[signal.id]);
      const group = vscode.window.tabGroups.all.find(g => g.tabs.some(tab => tab.label === signal.label));
      assert.ok(group && group !== parentGroup, 'The single signal opened in its own editor group');
    } finally {
      single.dispose();
    }
    a.dispose();
    const detail = await b.inspect('Signal', 10000000);
    assert.equal(detail.size, 4);
    for (const mode of ['video', 'image']) {
      const media = await b.openMedia('Cam', 0, mode);
      try {
        await ready(media);
      } finally {
        media.dispose();
      }
    }
    const output = path.join(root, 'saved.html');
    await api.createReport({
      recording,
      output,
      narrative: 'Check E1 and E2 against S1.',
      sourceReferences: [{ file: 'sensor.c', line: 12, excerpt: 'value = input < limit;' }],
    });
    const html = await fs.readFile(output, 'utf8');
    const { capture } = JSON.parse(html.match(/<script type="application\/json" id="capture">([\s\S]*?)<\/script>/)[1]);
    assert.ok(capture.catalogue.streams.find(s => s.id === 'Cam').hidden);
    assert.equal(capture.streams.find(s => s.id === 'Cam').blocks[0].frames[0].width, 3);
    assert.deepEqual(capture.streams.find(s => s.id === 'Signal').signals[0].samples.map(s => s.value), [10, 11, 12]);
    assert.ok(html.includes('data-evidence-time') && html.includes('Check <a href="#E1">E1</a>'));
    assert.ok(
      html.includes('<a href="#S1">S1</a>') &&
        html.includes('sensor.c:12') &&
        html.includes('input &lt; limit'),
    );
    await fs.writeFile(
      path.join(root, 'result.txt'),
      'SDS Viewer passed GUI lifecycle checks. Of 32 mouse moves, only the first reached the wire while the worker was busy and only the last followed. Exact cursor labels were painted during motion. Wheel and export used the session WebSocket with zero VS Code webview messages. Two recording webviews registered, the separate signal window received its assigned signal, both media windows displayed the RGB565 frame and the evidence report was exported.',
    );
  } finally {
    b.dispose();
    a.dispose();
  }
};
