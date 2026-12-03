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

const { randomBytes } = require('node:crypto');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { EventEmitter } = require('node:events');
const protocol = require('./protocol');

/** Host-side owner of one backend worker, its indexed source and its viewer bindings. */
class BackendController extends EventEmitter {
  constructor({ adapterPath, sourceOptions = {} }) {
    super();
    this.adapterPath = path.resolve(adapterPath);
    this.sourceOptions = sourceOptions;
    this.worker = null;
    this.ready = false;
    this.starting = null;
    this.pending = new Map();
    this.nextId = 1;
    this.closed = false;
  }

  start() {
    if (this.closed) return Promise.reject(new Error('The backend controller is closed.'));
    if (this.starting) return this.starting;
    const worker = new Worker(path.join(__dirname, 'worker.js'), {
      workerData: { adapterPath: this.adapterPath, sourceOptions: this.sourceOptions },
    });
    this.worker = worker;
    this.starting = new Promise((resolve, reject) => {
      let stopped = false;
      const onStop = (error) => {
        if (stopped) return;
        stopped = true;
        if (this.worker === worker) {
          this.worker = null;
          this.ready = false;
          this.starting = null;
        }
        reject(error);
        for (const pending of this.pending.values()) pending.reject(error);
        this.pending.clear();
        if (!this.closed) this.emit('stopped', error);
      };
      worker.on('error', onStop);
      worker.on('exit', (code) => onStop(new Error('Backend worker exited (' + code + ').')));
      worker.on('message', (message) => {
        if (message.type === 'ready') {
          this.ready = true;
          return resolve(message.binding);
        }
        if (message.type === 'startupError') return onStop(new Error(message.message));
        if (message.type === 'viewEvent') {
          const { token, sessionId, deliveryId, name, params } = message;
          const listeners = this.rawListeners('view:' + token);
          Promise.allSettled(listeners.map(async listener => listener.call(this, name, params))).then(results => {
            if (this.worker !== worker || this.closed) return;
            const failed = results.find(result => result.status === 'rejected');
            worker.postMessage({ command: 'viewEventDone', args: { token, sessionId, deliveryId,
              error: failed && String(failed.reason?.message || failed.reason) } });
          });
          return;
        }
        if (message.type === 'event') {
          this.emit('notification', message.event, message.payload);
          return;
        }
        const entry = this.pending.get(message.id);
        if (!entry) return;
        this.pending.delete(message.id);
        if (message.error) entry.reject(Object.assign(new Error(message.error), { code: message.code }));
        else entry.resolve(message.result);
      });
    });
    return this.starting;
  }

  async command(command, args, signal) {
    await this.start();
    if (!this.worker || this.closed) throw new Error('Backend worker unavailable.');
    return this.sendCommand(command, args, signal);
  }

  sendCommand(command, args, signal) {
    signal?.throwIfAborted();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const worker = this.worker;
      const finish = (callback, value) => {
        signal?.removeEventListener('abort', abort);
        this.pending.delete(id);
        callback(value);
      };
      const abort = () => {
        worker.postMessage({ command: 'cancelHostCall', args: { id } });
        finish(reject, signal.reason || new Error('Operation cancelled.'));
      };
      signal?.addEventListener('abort', abort, { once: true });
      this.pending.set(id, {
        resolve: (value) => finish(resolve, value),
        reject: (error) => finish(reject, error),
      });
      try {
        this.worker.postMessage({ id, command, args });
      } catch (error) {
        finish(reject, error);
      }
    });
  }

  async openView(options = {}) {
    const binding = await this.start();
    const token = randomBytes(32).toString('hex');
    const { signalIds, groupIds, media } = options;
    await this.command('authorize', { token, signalIds, groupIds, media });
    return { ...binding, token };
  }

  onViewEvent(token, listener) {
    const channel = 'view:' + token;
    this.on(channel, listener);
    return { dispose: () => this.off(channel, listener) };
  }

  sendViewEvent(token, name, params = {}) {
    return this.command('sendViewEvent', { token, name, params });
  }

  async closeView(token) {
    if (!this.worker || this.closed) return;
    await this.command('revoke', { token });
  }

  assignSignals(tokens, signalIds) {
    return this.assignTree(tokens, { signalIds });
  }

  assignTree(tokens, { signalIds, groupIds } = {}) {
    return this.command('assign', { tokens: Array.isArray(tokens) ? tokens : [tokens], signalIds, groupIds });
  }

  getCatalogue(token) {
    return this.command('catalogue', { token });
  }

  call(method, params = {}, token, { signal } = {}) {
    return this.command('call', { method, params, token }, signal);
  }

  async dispose() {
    if (this.closed) return;
    this.closed = true;
    const worker = this.worker;
    if (!worker) return;
    if (!this.ready) {
      await worker.terminate();
      return;
    }
    try {
      await this.starting;
      await this.sendCommand('dispose', {});
    } finally {
      await worker.terminate();
    }
  }
}

module.exports = { BackendController, ...protocol };
