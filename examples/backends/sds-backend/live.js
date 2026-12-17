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

const { SourceFileObserver } = require('./watch');
const path = require('node:path');
const { readProject } = require('./project');

function structure(project) {
  const streams = project.streams.map(({ display, 'hide-values': hidden, ...definition }) => definition);
  return JSON.stringify([project.workdir, project.metadir, project.directories, streams]);
}

/** Keep the previous index available to in-flight requests while a changed recording is reindexed. */
class LiveSource {
  constructor(recording, reopen, host) {
    this.current = recording;
    this.reopen = reopen;
    this.host = host;
    this.readers = new Map();
    this.retired = new Set();
    this.watchers = [];
    this.queue = Promise.resolve();
    this.disposed = false;
    this.publicMethods = recording.publicMethods;
    this.watchInputs();
  }
  watchInputs() {
    this.watchers.forEach((w) => w.close());
    this.watchers = [];
    const { project, directory, descriptors, label } = this.current.descriptor;
    const inputs = new Set();
    if (project) inputs.add(project.file);
    for (const s of descriptors) {
      if (s.recording) inputs.add(s.recording);
      if (s.metadata) inputs.add(s.metadata);
      for (const dir of new Set([directory, project?.workdir].filter(Boolean))) {
        inputs.add(path.join(dir, s.name + '.' + label + '.sds'));
        inputs.add(path.join(dir, s.name + '.' + label + '.p.sds'));
      }
      const metadir = project?.metadir || directory;
      inputs.add(path.join(metadir, s.name + '.sds.yml'));
      inputs.add(path.join(metadir, s.name + '.sds.yaml'));
    }
    this.watchers.push(new SourceFileObserver(inputs, (file) => this.queueReload(file !== project?.file)));
  }
  queueReload(sourceChanged) {
    this.sourceChanged ||= sourceChanged;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const full = this.sourceChanged;
      this.sourceChanged = false;
      this.queue = this.queue
        .then(() => this.reload(full))
        .catch(async (e) => {
          if (this.disposed) return;
          this.status = e.message;
          await this.host.notify?.('catalogue');
        });
    }, 125);
  }
  async reload(full = true) {
    if (this.disposed) return;
    if (!full && this.current.descriptor.project) {
      const oldProject = this.current.descriptor.project;
      const latest = await readProject(oldProject.file);
      if (structure(oldProject) === structure(latest)) {
        this.current.descriptor.project = latest;
        for (const s of latest.streams)
          this.current.defaults.set(s.name, {
            visible: s.display !== 'hide',
            hidden: new Set(s['hide-values'] || []),
          });
        return;
      }
    }
    const next = await this.reopen();
    if (this.disposed) {
      next.close();
      return;
    }
    const old = this.current;
    const nextSessions = new Map();
    for (const [id, previous] of old.sessions) {
      const state = new Map();
      for (const [name, defaults] of next.defaults)
        state.set(
          name,
          previous.get(name) || { visible: defaults.visible, hidden: new Set(defaults.hidden) },
        );
      nextSessions.set(id, state);
    }
    next.sessions = nextSessions;
    next.sourceId = old.sourceId;
    this.current = next;
    this.status = undefined;
    this.retired.add(old);
    this.collect(old);
    this.watchInputs();
    await this.host.notify?.('catalogue');
    await this.host.notify?.('data');
  }
  retain(owner) {
    this.readers.set(owner, (this.readers.get(owner) || 0) + 1);
  }
  release(owner) {
    const count = this.readers.get(owner);
    if (count === 1) this.readers.delete(owner);
    else this.readers.set(owner, count - 1);
    this.collect(owner);
  }
  collect(owner) {
    if (this.retired.has(owner) && !this.readers.has(owner)) {
      this.retired.delete(owner);
      owner.close();
    }
  }
  snapshot() {
    const owner = this.current;
    this.retain(owner);
    return {
      viewport: owner.viewport.bind(owner),
      readAnalysisSamples: owner.readAnalysisSamples.bind(owner),
      ranges: owner.ranges.bind(owner),
      release: () => this.release(owner),
    };
  }
  async call(method, args, ctx) {
    const owner = this.current;
    this.retain(owner);
    try {
      return await owner[method](args, ctx);
    } finally {
      this.release(owner);
    }
  }
  catalogue(ctx) {
    const cat = this.current.catalogue(ctx);
    cat.toolbar = { pauseUpdates: { enabled: true, visible: true } };
    if (this.status) cat.diagnostics.push(this.status);
    return cat;
  }
  whenIndexed() {
    return this.current.indexed;
  }
  async viewport(trace, req, ctx) {
    const reader = this.snapshot();
    try {
      return await reader.viewport(trace, req, ctx);
    } finally {
      reader.release();
    }
  }
  readAnalysisSamples(query, ctx) {
    return this.call('readAnalysisSamples', query, ctx);
  }
  ranges(id, req, ctx) {
    return this.current.ranges(id, req, ctx);
  }
  fit(params, ctx) {
    return this.call('fit', params, ctx);
  }
  cursor(params, ctx) {
    return this.call('cursor', params, ctx);
  }
  transition(params, ctx) {
    return this.call('transition', params, ctx);
  }
  timeSlot(params, ctx) {
    return this.call('timeSlot', params, ctx);
  }
  inspect(params, ctx) {
    return this.call('inspect', params, ctx);
  }
  navigate(params, ctx) {
    return this.call('navigate', params, ctx);
  }
  media(params, ctx) {
    return this.call('media', params, ctx);
  }
  statistics(params, ctx) {
    return this.call('statistics', params, ctx);
  }
  exportCapture(params, ctx) {
    return this.call('exportCapture', params, ctx);
  }
  exportCsv(params, ctx) {
    return this.call('exportCsv', params, ctx);
  }
  addTagFile(params, ctx) {
    return this.call('addTagFile', params, ctx);
  }
  listTagFiles() {
    return this.current.listTagFiles();
  }
  closeSession(ctx) {
    this.current.closeSession(ctx);
    for (const old of this.retired) old.closeSession(ctx);
  }
  saveSelection(params, ctx) {
    const task = this.queue.then(() => this.current.saveSelection(params, ctx));
    this.queue = task.catch(() => {});
    return task;
  }
  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
    this.watchers.forEach((w) => w.close());
    this.retired.add(this.current);
    this.collect(this.current);
    return this.queue;
  }
}
module.exports = { LiveSource };
