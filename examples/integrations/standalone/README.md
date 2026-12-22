# Standalone browser embedding

This Node.js application mounts two CMSIS Timeline UI viewers on one page. The temperature and pressure plots use synthetic data from [source.cjs](source.cjs). Each viewer has a separate session and signal assignment on the same [backend worker](../../../BackendExampleSpec.md#reference-node-controller). Neither VS Code nor an SDS recording is required.

## Run the example

From the repository root with Node.js 22 and npm, run the following commands.

```sh
npm ci
npm run build:standalone
node examples/integrations/standalone/dist/server.cjs
```

Open the loopback URL printed by the server. Resize the browser, zoom each graph and close one view while navigating the other. Closing a view disposes its UI instance and revokes its binding. Each tab has its own pair of bindings. Reload the page to restore closed views. Press Ctrl+C to stop the server and worker.

The build creates a self-contained `dist/` directory with the [server](server.cjs), adapter, bundled controller and worker, viewer assets, license and notices. To run it outside this repository, copy the entire directory, including its local `node_modules`, and run `node server.cjs` there. The server is for local use only.

## Browser test

After installing dependencies, run these commands from the repository root.

```sh
npx playwright install chromium --only-shell
npm run test:embedding
```

The [Playwright test](embedding.spec.ts) builds the example and copies it to an isolated temporary directory. It checks signal assignments, binary graph responses, resizing, isolation across tabs, independent navigation, disposal, binding revocation and server shutdown. It fails if the browser code accesses VS Code or Node.js host APIs. CI and Nightly run this test in Chromium on Linux.
