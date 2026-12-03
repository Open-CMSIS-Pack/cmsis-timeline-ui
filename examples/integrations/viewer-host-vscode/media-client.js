'use strict';

const { UI_EVENT_VERSION, EVENT_FLOW_VERSION, SessionEvents, uiEvent } = require('../../../packages/viewer-ui/ui-events');
const config = JSON.parse(document.getElementById('media-config').textContent);
const socket = new WebSocket(config.endpoint);
const img = document.querySelector('img');
const button = document.querySelector('button');
const status = document.querySelector('[role=status]');
let session,
  uiEventVersion,
  events,
  requestedTime,
  requestedSeek,
  pendingId,
  nextId = 0,
  seekRevision = 0,
  playing = false;
let desiredTime = config.time;
function sendEvent(name, params = {}) {
  if (uiEventVersion === UI_EVENT_VERSION) events.send(uiEvent(session, name, params));
}
img.addEventListener('load', () => sendEvent('mediaReady'), { once: true });

function showLatestFrame() {
  if (!session || pendingId || (requestedTime === desiredTime && requestedSeek === seekRevision)) return;
  pendingId = ++nextId;
  requestedTime = desiredTime;
  requestedSeek = seekRevision;
  socket.send(
    JSON.stringify({
      type: 'call',
      version: '1.0',
      sessionId: session,
      requestId: pendingId,
      method: 'media',
      params: { streamId: config.streamId, time: requestedTime, action: 'image' },
    }),
  );
}

button.hidden = config.mode !== 'video';
button.onclick = () =>
  sendEvent('mediaControl', { streamId: config.streamId, action: playing ? 'pause' : 'play', time: desiredTime });
socket.onopen = () => socket.send(JSON.stringify({ type: 'register', version: '1.0', uiEventVersion: UI_EVENT_VERSION,
  eventFlow: EVENT_FLOW_VERSION, token: config.token }));
socket.onmessage = (event) => {
  if (typeof event.data !== 'string') return;
  const reply = JSON.parse(event.data);
  if (reply.type === 'registered') {
    session = reply.sessionId;
    uiEventVersion = reply.uiEventVersion;
    events?.close();
    events = new SessionEvents({
      sessionId: session, direction: 'toGui', flow: uiEventVersion === UI_EVENT_VERSION && reply.eventFlow,
      write: message => socket.send(JSON.stringify(message)),
      handle: message => {
        if (uiEventVersion !== UI_EVENT_VERSION || message.type !== 'uiEvent' || message.name !== 'mediaTime' ||
            config.mode !== 'video' || message.params.streamId !== config.streamId) return;
        const { time, seek, playing: active } = message.params;
        playing = active;
        if (seek) ++seekRevision;
        desiredTime = time;
        button.textContent = playing ? 'Pause' : 'Play';
        showLatestFrame();
      },
      onError: error => { status.textContent = error.message; },
    });
    showLatestFrame();
    return;
  }
  if (events?.receive(reply)) return;
  if (
    reply.sessionId === session &&
    reply.requestId === pendingId &&
    ['result', 'error'].includes(reply.type)
  ) {
    pendingId = undefined;
    // A seek invalidates the old frame. Ordinary clock ticks can share an in-flight read.
    if (requestedSeek !== seekRevision) {
      showLatestFrame();
      return;
    }
    const src = reply.result?.src;
    if (typeof src === 'string' && /^data:image\/[a-z0-9+.-]+;base64,/i.test(src)) {
      img.src = src;
      status.textContent = '';
    } else {
      img.removeAttribute('src');
      status.textContent = reply.message || 'No frame at this time';
    }
    showLatestFrame();
  }
};
socket.onclose = () => {
  events?.close();
  uiEventVersion = undefined;
  status.textContent = 'Recording disconnected';
  button.disabled = true;
};
