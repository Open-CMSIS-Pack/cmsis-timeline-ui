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

const { CtraceSource } = require('./ctrace');
const { MeasurementSource } = require('./measurement');
const { TspSource } = require('./tsp');

async function openSource(options, host = {}) {
  switch (options.kind) {
    case 'ctrace-csv':
      if (!options.path) throw new Error('The CSV recording path is required.');
      return CtraceSource.open(options, host);
    case 'ctrace-live':
      return CtraceSource.open(options, host);
    case 'ulinkplus':
      return MeasurementSource.open(options, host);
    case 'tsp':
      return new TspSource(options, host).open(options);
    default:
      throw new Error('Unknown trace or measurement source kind.');
  }
}
module.exports = { openSource, CtraceSource, MeasurementSource, TspSource };
