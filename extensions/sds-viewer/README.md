# SDS Viewer

SDS Viewer is a VS Code example of embedding CMSIS Timeline UI. Open an SDS recording or project to view synchronized signals, images, audio and tags. Use **SDS Viewer: Open Gyroscope Example** in the Command Palette to explore the bundled recording. Use **SDS Viewer: Export Interactive HTML** to share a recording as a self-contained report.

From the repository root, run `npm ci`, then `npm run package:sds-viewer`. Install the resulting `artifacts/sds-viewer-*.vsix` with **Extensions: Install from VSIX**. For local development, choose **SDS Viewer** in Run and Debug and press F5. [Extension commands and API](https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui/blob/main/BackendExampleSpec.md#desktop-extension-api)
