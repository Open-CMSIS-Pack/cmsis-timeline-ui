'use strict';

const path = require('node:path');
const { BackendController } = require('../../../examples/backends/viewer-backend');

function activate(context) {
  const adapterPath = path.join(context.extensionPath, 'dist', 'analyzer.cjs');
  return {
    createController(sourceOptions) {
      return new BackendController({ adapterPath, sourceOptions });
    },
  };
}

module.exports = { activate };
