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
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { annotations } = require('../annotations');

test('empty lanes remain visible, labels expire on replacement, invalid values warn', () => {
  const streams = [{id:'a', label:'Mic', tickFrequency:1000, start:0, end:2,
    classes:[{name:'state', selection:'one-of', values:{0:'idle',1:'on'}}]}];
  const model = annotations(streams, { streams: { a: { lane: { tags: [] } } }, global: { tags: [
    {tick:10, end:50, className:'state', labels:['idle'], value:'idle'},
    {tick:20, className:'state', labels:['on'], value:'on'},
    {tick:3000, value:'late'}, {tick:30, className:'other', labels:['x'], value:'x'},
  ] } });
  assert.deepEqual(model.lanes.get('a'), []);
  assert.equal(model.global[0].end, 0.02);
  assert.equal(model.global[1].end, 2);
  assert.equal(model.global.at(-1).time, 3);
  assert.equal(model.warnings.length, 2);
});

test('missing files take no space and mixed tick rates warn without misplacing global tags', () => {
  const model = annotations([{id:'a',tickFrequency:500},{id:'b',tickFrequency:1000}], {global:{tags:[]}});
  assert.equal(model.lanes.size, 0);
  assert.equal(model.global, undefined);
  assert.equal(model.warnings.length, 1);
});
