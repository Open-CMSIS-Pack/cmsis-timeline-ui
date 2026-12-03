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

const { parentPort, workerData } = require('node:worker_threads');
const { once } = require('node:events');
const { WebSocketServer } = require('ws');
const { VERSION, MAX_ID, GraphEncoderRegistry, invariant } = require('./protocol');
const { ViewerSession, catalogueForSelection, callSource } = require('./session');

class BackendWorker {
  constructor(port) {
    this.port = port;
    this.source = null;
    this.server = null;
    this.views = new Map();
    this.hostCalls = new Map();
    this.registry = new GraphEncoderRegistry();
    this.revision = 1;
    this.nextSession = 1;
    this.lifetime = new AbortController();
    this.notify = this.notify.bind(this);
  }

  async start(options) {
    const adapter = require(options.adapterPath);
    const create = adapter.openSource;
    invariant(typeof create === 'function', 'Backend adapter must export openSource().');
    this.source = await create(options.sourceOptions, {
      notify: this.notify,
      signal: this.lifetime.signal,
      registry: this.registry,
    });
    const catalogue = await this.source.catalogue(this.context());
    invariant(
      typeof catalogue.sourceId === 'string' && catalogue.sourceId && Array.isArray(catalogue.signals),
      'Backend owner must supply a catalogue with sourceId and signals.',
    );
    this.sourceId = catalogue.sourceId;
    this.server = new WebSocketServer({
      host: '127.0.0.1',
      port: 0,
      path: '/viewer',
      perMessageDeflate: false,
      maxPayload: 2 * 1024 * 1024,
      clientTracking: true,
    });
    this.server.on('connection', (ws) => this.accept(ws));
    await once(this.server, 'listening');
    const endpoint = 'ws://127.0.0.1:' + this.server.address().port + '/viewer';
    this.port.on('message', (command) => this.hostCommand(command));
    this.port.postMessage({
      type: 'ready',
      binding: { endpoint, url: endpoint, sourceId: this.sourceId, version: VERSION },
    });
  }

  context() {
    return { sessionId: 0, signal: this.lifetime.signal, notify: this.notify };
  }

  async notify(event, payload = {}) {
    if (this.lifetime.signal.aborted) return;
    if (event === 'data') this.revision++;
    // Never reuse a revision in a live session.
    if (this.revision > MAX_ID) {
      for (const view of this.views.values()) view.session?.ws.close(1012, 'Source revision reset');
      this.revision = 1;
    }
    this.port.postMessage({ type: 'event', event, payload });
    for (const view of this.views.values()) {
      const session = view.session;
      if (!session) continue;
      if (event === 'catalogue') {
        session.catalogueChanged();
      } else if (session.registered) {
        session.events.send({ ...payload, type: event, sessionId: session.id, dataRevision: this.revision });
      }
    }
  }

  accept(ws) {
    let session;
    const registrationTimeout = setTimeout(() => ws.close(1008, 'Registration timed out'), 10000);
    registrationTimeout.unref();
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      clearTimeout(registrationTimeout);
      session?.dispose().catch(() => {});
    });
    ws.on('message', async (data, isBinary) => {
      try {
        invariant(!isBinary, 'Expected a JSON control message.');
        const message = JSON.parse(data.toString('utf8'));
        invariant(message && typeof message === 'object', 'Invalid control message.');
        if (session) {
          await session.receive(message);
          return;
        }
        const view = this.views.get(message.token);
        if (message.type !== 'register' || message.version !== VERSION || !view ||
            (message.sourceId !== undefined && message.sourceId !== this.sourceId)) {
          ws.close(1008, 'Invalid viewer registration');
          return;
        }
        clearTimeout(registrationTimeout);
        const previousSession = view.session;
        if (previousSession) {
          previousSession.ws.close(1000, 'Viewer reconnected');
          previousSession.dispose().catch(() => {});
        }
        invariant(this.nextSession <= MAX_ID, 'Session ID namespace exhausted.');
        session = new ViewerSession(this, view, ws, this.nextSession++, message.uiEventVersion, message.eventFlow);
        view.session = session;
        await session.register();
      } catch (error) {
        if (session) session.send({ type: 'error', sessionId: session.id, message: error.message });
        else ws.close(1008, 'Invalid control message');
      }
    });
  }

  viewFor(token) {
    const view = this.views.get(token);
    invariant(view, 'Unknown viewer binding.');
    return view;
  }

  catalogueFor(view, raw) {
    const owner = view?.media?.parent ?? view;
    const assigned = catalogueForSelection(raw, owner?.signalIds, owner?.groupIds);
    if (!view?.media) return assigned;
    const { streamId } = view.media;
    const ids = assigned.signals.filter(signal => signal.streamId === streamId).map(signal => signal.id);
    const streams = assigned.streams || (ids.length ? [{ id: streamId }] : []);
    return { ...catalogueForSelection(assigned, new Set(ids)), streams: streams.filter(stream => stream.id === streamId) };
  }

  receiveViewEvent(session, name, params) {
    const view = session.view;
    if (view.session !== session) return;
    if (view.media) {
      const { parent, streamId, mode } = view.media;
      if (name === 'mediaControl' && mode === 'video' && params.streamId === streamId &&
          session.catalogue.streams.some(stream => stream.id === streamId))
        parent.session?.sendViewEvent(name, params);
      if (name !== 'mediaReady') return;
    } else if (name === 'pointer' || name === 'wheel') {
      return this.source.onViewerInput?.(name, params, session.context());
    } else if (name === 'mediaTime') {
      for (const child of this.views.values()) {
        if (child.media?.parent === view && child.media.mode === 'video' &&
            child.media.streamId === params.streamId) child.session?.sendViewEvent(name, params);
      }
      return;
    } else if (name === 'mediaControl' || name === 'mediaReady') return;
    if (name === 'export' && (view.signalIds || view.groupIds)) {
      const streams = new Set(session.catalogue.streams?.map(stream => stream.id) ??
        session.catalogue.signals.map(signal => signal.streamId));
      if (!params.signalIds.every(id => session.signals.has(id)) ||
          !params.streamIds.every(id => streams.has(id))) return;
    }
    // The session dispatches one host event at a time. Its listener may be waiting on a native dialog.
    session.hostEventId = (session.hostEventId || 0) + 1;
    return new Promise((resolve, reject) => {
      session.hostEvent = { resolve, reject };
      this.port.postMessage({ type: 'viewEvent', token: view.token, sessionId: session.id,
        deliveryId: session.hostEventId, name, params });
    });
  }

  async hostCommand({ id, command, args }) {
    if (command === 'viewEventDone') {
      const session = this.views.get(args.token)?.session;
      if (session?.id === args.sessionId && session.hostEventId === args.deliveryId && session.hostEvent) {
        const delivery = session.hostEvent;
        session.hostEvent = null;
        if (args.error) delivery.reject(new Error(args.error));
        else delivery.resolve();
      }
      return;
    }
    if (command === 'cancelHostCall') {
      this.hostCalls.get(args.id)?.abort();
      return;
    }
    const abort = new AbortController();
    if (command === 'call') this.hostCalls.set(id, abort);
    try {
      const result = await this.dispatch(command, args, abort.signal);
      this.port.postMessage({ id, result });
      if (command === 'dispose') this.port.close();
    } catch (error) {
      this.port.postMessage({ id, error: error.message, code: error.code || (command === 'call' ? 'readFailed' : undefined) });
    } finally {
      this.hostCalls.delete(id);
    }
  }

  async dispatch(command, args, signal) {
    switch (command) {
      case 'authorize': {
        let media;
        const { signalIds, groupIds } = args;
        if (args.media) {
          const { parentToken, streamId, mode } = args.media;
          const parent = this.viewFor(parentToken);
          const catalogue = await this.dispatch('catalogue', { token: parentToken });
          const assigned = catalogue.streams?.some(stream => stream.id === streamId) ??
            catalogue.signals.some(signal => signal.streamId === streamId);
          invariant(this.views.get(parentToken) === parent && !parent.media && ['video', 'image'].includes(mode) &&
            assigned, 'Unknown media selection.');
          media = { parent, streamId, mode };
        }
        this.views.set(args.token, {
          token: args.token,
          session: null,
          media,
          signalIds: signalIds ? new Set(signalIds) : null,
          groupIds: groupIds ? new Set(groupIds) : null,
        });
        return;
      }
      case 'sendViewEvent': {
        const view = this.viewFor(args.token);
        if (view.media || !['addTagFile', 'exportRequest'].includes(args.name)) return false;
        return view.session?.sendViewEvent(args.name, args.params) ?? false;
      }
      case 'revoke': {
        const view = this.views.get(args.token);
        this.views.delete(args.token);
        if (!view) return;
        for (const [token, child] of this.views)
          if (child.media?.parent === view) await this.dispatch('revoke', { token });
        if (view?.session) {
          view.session.ws.close(1000, 'Viewer closed');
          await view.session.dispose();
        }
        return;
      }
      case 'assign': {
        const views = args.tokens.map((token) => this.viewFor(token));
        for (const view of views) {
          view.signalIds = args.signalIds ? new Set(args.signalIds) : null;
          view.groupIds = args.groupIds ? new Set(args.groupIds) : null;
        }
        const owners = new Set(views);
        await Promise.all([...this.views.values()].filter(view => owners.has(view) || owners.has(view.media?.parent))
          .map(view => view.session?.refresh()));
        return;
      }
      case 'catalogue': {
        const view = args.token && this.viewFor(args.token);
        return this.catalogueFor(view, await this.source.catalogue(view?.session?.context() || this.context()));
      }
      case 'call': {
        const view = args.token && this.viewFor(args.token);
        const ctx = view?.session?.context() || this.context();
        return await callSource(this.source, args.method, args.params, {
          ...ctx,
          signal: AbortSignal.any([signal, ctx.signal]),
        });
      }
      case 'dispose':
        this.lifetime.abort();
        for (const operation of this.hostCalls.values()) operation.abort();
        for (const ws of this.server.clients) ws.terminate();
        await Promise.all([...this.views.values()].map((view) => view.session?.dispose()));
        this.views.clear();
        await new Promise((resolve) => this.server.close(resolve));
        await this.source.dispose?.();
        return;
      default:
        throw new Error('Unknown backend controller command.');
    }
  }
}

if (parentPort) {
  const runtime = new BackendWorker(parentPort);
  runtime.start(workerData).catch((error) => {
    parentPort.postMessage({ type: 'startupError', message: error.message });
    runtime.lifetime.abort();
    runtime.server?.close();
    Promise.resolve(runtime.source?.dispose?.()).finally(() => parentPort.close());
  });
}

module.exports = { BackendWorker };
