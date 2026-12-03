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

const fs = require('node:fs');
const path = require('node:path');

function signature(file) {
  try {
    const s = fs.statSync(file, { throwIfNoEntry: false });
    return s ? [s.ino, s.size, s.mtimeMs, s.ctimeMs].join('/') : '-';
  } catch (error) {
    return error.code;
  }
}

/** Directory notifications provide fast updates; the metadata poll also sees atomic renames and remote mounts. */
class SourceFileObserver {
  constructor(files, onChange) {
    this.closed = false;
    const state = new Map([...new Set(files)].map((file) => [file, signature(file)]));
    const check = (file) => {
      if (this.closed || !state.has(file)) return;
      const next = signature(file);
      if (state.get(file) !== next) {
        state.set(file, next);
        onChange(file);
      }
    };
    this.watchers = [];
    for (const dir of new Set([...state.keys()].map((f) => path.dirname(f)))) {
      try {
        const w = fs.watch(dir, { persistent: false }, (_, name) => {
          if (name) check(path.join(dir, String(name)));
        });
        w.on('error', () => {});
        this.watchers.push(w);
      } catch {
        /* Polling continues when filesystem events are unavailable. */
      }
    }
    this.timer = setInterval(() => {
      for (const file of state.keys()) check(file);
    }, 650);
    this.timer.unref();
  }
  close() {
    this.closed = true;
    clearInterval(this.timer);
    this.watchers.forEach((w) => w.close());
  }
}
module.exports = { SourceFileObserver };
