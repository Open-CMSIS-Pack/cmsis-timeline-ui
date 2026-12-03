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
