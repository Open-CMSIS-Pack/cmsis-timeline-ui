# CMSIS Timeline UI Example Backends

This development extension provides ctrace, Eclipse Trace Compass and ULINKplus adapters for other VS Code extensions. Open the repository root in VS Code, run `npm ci`, choose **Analyzer Backends** in Run and Debug and press **F5**. Run the calling extension in the same Extension Development Host.

From a desktop extension, activate the backend extension and create a controller for the source. This example queries the available signals for two current measurements.

```js
const vscode = require('vscode');

async function measurementSignals() {
  const extension = vscode.extensions.getExtension('local.timeline-analyzer-backends');
  const { createController } = await extension.activate();
  const controller = createController({
    kind: 'ulinkplus',
    samples: [{ time: 0, current: 0.002 }, { time: 1000000, current: 0.003 }],
  });
  try {
    const catalogue = await controller.getCatalogue();
    return catalogue.signals;
  } finally {
    await controller.dispose();
  }
}
```

To display the source, call `controller.openView()`, mount CMSIS Timeline UI with the returned endpoint and token, and keep the controller alive for the panel. Call `controller.closeView(token)` when the panel closes. Dispose of the controller after the last view closes. [Source options](https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui/blob/main/examples/backends/analyzer-backends/README.md) · [Controller API](https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui/blob/main/BackendExampleSpec.md#reference-node-controller)

On macOS with VS Code installed, run `node scripts/verify-demo.js analyzer-backends` from the repository root to exercise the API in a temporary profile.
