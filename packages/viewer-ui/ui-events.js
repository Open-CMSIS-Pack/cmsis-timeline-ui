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

/* SPDX-License-Identifier: Apache-2.0 */
'use strict';

const UI_EVENT_VERSION = 1;
const EVENT_FLOW_VERSION = 1;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && value.length > 0;
const u32 = value => Number.isInteger(value) && value > 0 && value <= 0xffffffff;
const bool = value => typeof value === 'boolean';
const ids = value => Array.isArray(value) && value.every(id);
const flags = value => object(value) && Object.values(value).every(bool);
const fraction = value => Number.isFinite(value) && value >= 0 && value <= 1;
const positive = value => Number.isFinite(value) && value > 0;
const optional = (value, validate) => value === undefined || validate(value);
const modifiers = p => [p.altKey, p.ctrlKey, p.metaKey, p.shiftKey].every(bool);
const format = value => ['html', 'analysis', 'csv', 'tsv'].includes(value);

function viewState(p) {
  return object(p) && optional(p.unit, id) && optional(p.start, Number.isFinite) &&
    optional(p.span, positive) && optional(p.cursor, Number.isFinite) &&
    optional(p.scrollTop, value => Number.isFinite(value) && value >= 0) &&
    [p.shownViews, p.timeSlotOverlays].every(value => optional(value, ids)) &&
    optional(p.focus, focus => object(focus) && id(focus.stream) &&
      optional(focus.signal, id) && optional(focus.lane, id)) &&
    [p.streams, p.signals, p.timelineLayers].every(value => optional(value, flags));
}

function exportSelection(p) {
  return format(p.format) && ids(p.streamIds) && ids(p.signalIds) &&
    [p.visibleSignals, p.visibleStreams, p.shownViews, p.timeSlotOverlays, p.waveformRows].every(value => optional(value, ids)) &&
    [p.start, p.end, p.cursor].every(value => optional(value, Number.isFinite)) &&
    optional(p.timelineLayers, flags);
}

const mediaTime = p => id(p.streamId) && Number.isFinite(p.time) && bool(p.playing) && optional(p.seek, bool);
const mediaControl = p => id(p.streamId) && ['play', 'pause'].includes(p.action) && Number.isFinite(p.time);
const toWorker = {
  wheel: p => Number.isFinite(p.deltaX) && Number.isFinite(p.deltaY) && [0, 1, 2].includes(p.deltaMode) &&
    fraction(p.anchor) && modifiers(p) && ['pan', 'zoom'].includes(p.action) &&
    Number.isFinite(p.start) && positive(p.span) && u32(p.viewportRevision),
  pointer: p => ['down', 'move', 'up', 'cancel'].includes(p.phase) && Number.isInteger(p.pointerId) &&
    typeof p.pointerType === 'string' && Number.isInteger(p.button) && Number.isInteger(p.buttons) &&
    fraction(p.anchor) && Number.isFinite(p.time) && modifiers(p) &&
    optional(p.streamId, id) && optional(p.signalId, id),
  viewState,
  panelChoices: p => flags(p.streams) && flags(p.signals),
  ready: () => true,
  mediaReady: () => true,
  mediaTime,
  mediaControl,
  openSignal: p => id(p.id) && ids(p.inputs) && p.inputs.length > 0 && p.inputs.length <= 8 &&
    optional(p.title, value => typeof value === 'string') && optional(p.viewState, viewState),
  openMedia: p => id(p.streamId) && Number.isFinite(p.time) && ['video', 'image'].includes(p.mode) &&
    optional(p.title, value => typeof value === 'string'),
  export: exportSelection,
  addTagFile: p => Array.isArray(p.streams) && p.streams.every(s => object(s) && id(s.id) && typeof s.label === 'string'),
};
const toGui = {
  mediaTime, mediaControl,
  exportRequest: p => format(p.format),
  addTagFile: p => optional(p.streamId, id),
};

function uiEvent(sessionId, name, params = {}) {
  return { type: 'uiEvent', version: '1.0', sessionId, name, params };
}

function validEvent(message, sessionId, direction) {
  const definitions = direction === 'toWorker' ? toWorker : direction === 'toGui' ? toGui : undefined;
  return !!definitions && message?.type === 'uiEvent' && message.version === '1.0' &&
    u32(sessionId) && message.sessionId === sessionId && typeof message.name === 'string' &&
    Object.hasOwn(definitions, message.name) && object(message.params) && definitions[message.name](message.params);
}

const directTypes = new Set(['register', 'registered', 'call', 'result', 'error', 'viewport', 'viewportCancel', 'viewportError']);
const nextDeliveryId = current => current === 0xffffffff ? 1 : current + 1;

function eventKey(message) {
  if (message.type !== 'uiEvent') return 'notification:' + message.type;
  const { name, params } = message;
  if (name === 'pointer') return name + ':' + params.pointerId + ':' + params.phase;
  if (name === 'mediaTime' || name === 'mediaControl') return name + ':' + params.streamId;
  return name;
}

class PendingEvents extends Map {
  put(message) {
    const key = eventKey(message);
    const previous = this.get(key);
    if (previous) {
      if (key === 'viewState') {
        const choices = this.get('panelChoices');
        const intervening = choices && choices.order > previous.order ? choices.message.params : {};
        message = { ...message, params: { ...previous.message.params, ...intervening, ...message.params } };
      } else if (message.type === 'uiEvent' && message.name === 'mediaTime' && previous.message.params.seek) {
        message = { ...message, params: { ...message.params, seek: true } };
      } else if (message.type === 'data' && message.range === undefined && previous.message.range !== undefined &&
                 (this.get('notification:catalogue')?.order ?? 0) < previous.order) {
        message = { ...message, range: previous.message.range };
      }
      this.delete(key);
    }
    this.order = this.size ? this.order + 1 : 1;
    this.set(key, { order: this.order, message });
  }

  take() {
    const first = this.entries().next();
    if (first.done) return;
    const [key, entry] = first.value;
    this.delete(key);
    return entry.message;
  }
}

/** One endpoint of a session. RPCs and binary data bypass event delivery. */
class SessionEvents {
  constructor({ sessionId, direction, flow, write, handle, onError }) {
    this.sessionId = sessionId;
    this.direction = direction;
    this.flow = flow === EVENT_FLOW_VERSION;
    this.write = write;
    this.handle = handle;
    this.onError = onError;
    this.outgoing = new PendingEvents();
    this.incoming = new PendingEvents();
    this.nextId = 1;
    this.expectedId = 1;
  }

  send(message) {
    if (this.closed) return false;
    if (!this.flow || directTypes.has(message.type) || message.type === 'eventAck')
      return this.write(message) !== false;
    if (this.awaiting) {
      this.outgoing.put(message);
      return true;
    }
    this.awaiting = this.nextId;
    this.nextId = nextDeliveryId(this.nextId);
    try {
      if (this.write({ ...message, deliveryId: this.awaiting }) !== false) return true;
    } catch (error) {
      this.close();
      throw error;
    }
    this.close();
    return false;
  }

  receive(message) {
    if (typeof message?.type !== 'string' || directTypes.has(message.type)) return false;
    if (this.closed || message.sessionId !== this.sessionId) return true;
    if (message.type === 'eventAck') {
      if (this.flow && message.version === '1.0' && u32(message.deliveryId) && message.deliveryId === this.awaiting) {
        this.awaiting = undefined;
        const next = this.outgoing.take();
        if (next) this.send(next);
      }
      return true;
    }
    if (this.flow) {
      if (this.receiving || message.deliveryId !== this.expectedId) return true;
      this.expectedId = nextDeliveryId(this.expectedId);
    }
    const accepted = message.type === 'uiEvent' ? validEvent(message, this.sessionId, this.direction) :
      this.direction === 'toGui';
    if (!accepted) this.acknowledge(message);
    else if (this.receiving) this.incoming.put(message);
    else this.dispatch(message);
    return true;
  }

  dispatch(message) {
    while (message && !this.closed) {
      this.receiving = true;
      try {
        const result = this.handle(message);
        if (result && typeof result.then === 'function') {
          Promise.resolve(result).then(
            () => this.resume(message),
            error => {
              if (!this.closed) this.onError(error);
              this.resume(message);
            },
          );
          return;
        }
      } catch (error) {
        this.onError(error);
      }
      message = this.complete(message);
    }
  }

  complete(message) {
    if (this.closed) return;
    this.receiving = false;
    this.acknowledge(message);
    return this.incoming.take();
  }

  resume(message) {
    this.dispatch(this.complete(message));
  }

  acknowledge(message) {
    if (this.flow) this.write({ type: 'eventAck', version: '1.0', sessionId: this.sessionId, deliveryId: message.deliveryId });
  }

  close() {
    this.closed = true;
    this.awaiting = undefined;
    this.outgoing.clear();
    this.incoming.clear();
  }
}

module.exports = { UI_EVENT_VERSION, EVENT_FLOW_VERSION, SessionEvents, uiEvent, validEvent };
