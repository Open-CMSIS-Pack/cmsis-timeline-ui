# SDS Viewer

SDS Viewer is a VS Code example of embedding CMSIS Timeline UI. Open an SDS recording or project to view synchronized signals, images, audio and tags. Use **SDS Viewer: Open Gyroscope Example** in the Command Palette to explore the bundled recording. Use **SDS Viewer: Export Interactive HTML** to share a recording as a self-contained report.

Open the repository root in VS Code and run `npm ci`. Choose **SDS Viewer** in Run and Debug and press **F5**. Run the viewer commands in the Extension Development Host that opens. [Extension commands and API](../../BackendExampleSpec.md#desktop-extension-api)

To inspect the audio zoom preview, open a recording, wait for the waveform, then choose **Pause Viewport Updates** beside **Zoom to Fit**. Zoom in on the waveform. The **Zoom preview** label marks the enlarged cached data. Choose **Resume Viewport Updates** to load the detail for the current time window.
