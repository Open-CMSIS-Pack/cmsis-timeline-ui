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
