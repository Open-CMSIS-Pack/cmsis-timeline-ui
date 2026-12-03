'use strict';

const { setTimeout: delay } = require('node:timers/promises');

exports.openSource = async function openSource(options, { notify }) {
  let ids = ['a', 'b'];
  const inputs = [];
  const pointerEntered = Promise.withResolvers();
  const pointerReleased = Promise.withResolvers();
  return {
    publicMethods: ['remove', 'slow', 'readInputs', 'checkFailed', 'waitForPointer', 'releasePointer'],
    viewerMethods: ['checkFailed', 'waitForPointer', 'releasePointer'],
    checkFailed(params) { notify('checkFailed', params); return null; },
    onViewerInput(name, params, { sessionId }) {
      inputs.push({ name, params, sessionId });
      if (name === 'pointer' && params.phase === 'move' && params.pointerId === options.holdPointerId) {
        pointerEntered.resolve();
        return pointerReleased.promise;
      }
    },
    waitForPointer() { return pointerEntered.promise; },
    releasePointer() { pointerReleased.resolve(); },
    readInputs() { return inputs.splice(0); },
    catalogue() {
      const signals = ids.map((id) => ({ id, streamId: id, label: id, graphType: 1, rangeScopeIds: [5] }));
      return {
        sourceId: 'test',
        unit: 'ns',
        title: 'Test',
        signals,
        streams: ids.map(id => ({ id, label: id, kind: 'values' })),
        tree: [{ id: 'root', kind: 'group', children: signals.map((s) => ({ ...s, kind: 'signal' })) }],
        rangeScopes: [{ id: 5, scope: 'source' }],
      };
    },
    async viewport(trace, req, context) {
      if (trace.signalId === 'a') await delay(35, null, { signal: context.signal });
      return { points: [{ x: 0, min: 4, max: 4, next: 4 }] };
    },
    ranges() {
      return [];
    },
    cursor({ time, signalId }) {
      return { time, signalId, value: time * 2 };
    },
    async slow(_, ctx) {
      notify('started');
      try {
        await delay(10000, null, { signal: ctx.signal });
      } finally {
        if (ctx.signal.aborted) notify('cancelled');
      }
    },
    remove({ id }) {
      ids = ids.filter((other) => other !== id);
      notify('catalogue');
    },
    fit() {
      return { start: 0, end: 100 };
    },
  };
};
