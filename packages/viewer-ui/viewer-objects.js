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

/* SPDX-License-Identifier: Apache-2.0 */
'use strict';

const { drawAnnotations } = require('./annotations');

class ViewerObject {
  constructor(viewer, id) {
    this.viewer = viewer ?? this;
    this.id = id;
    this.disposed = false;
  }

  GetApiVersion() {
    return 0x0100;
  }

  get eventSignal() {
    this.events ??= new AbortController();
    return this.events.signal;
  }

  listen(target, type, handler, options = {}) {
    if (!this.disposed) target.addEventListener(type, handler, { ...options, signal: this.eventSignal });
  }

  releaseListeners() {
    this.events?.abort();
    this.events = undefined;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.releaseListeners();
  }
}

// Row objects live until the next layout rebuild. Signal renderers live across rebuilds.
class RowObject extends ViewerObject {
  constructor(viewer, id) {
    super(viewer, id);
    viewer.rowObjects.push(this);
  }
}

class RowList {
  constructor(parent) {
    this.parent = parent;
    this.elements = new Map();
  }

  add(row) {
    this.insert(row);
  }

  insert({ id, el }, { before, after } = {}) {
    if (this.elements.has(id)) throw new Error('Duplicate row ID: ' + id);
    if (before != null && after != null) throw new Error('Specify one row anchor.');
    const anchorId = before ?? after;
    const anchor = this.elements.get(anchorId);
    if (anchorId != null && !anchor) throw new Error('Unknown row anchor: ' + anchorId);
    this.parent.insertBefore(el, before != null ? anchor : anchor?.nextSibling ?? null);
    this.elements.set(id, el);
  }
}

function element(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = String(text);
  return e;
}

function iconButton(id, title, click, owner) {
  const b = element('button', 'sv-icon');
  b.type = 'button';
  b.title = title;
  b.setAttribute('aria-label', title.split(' — ')[0]);
  const icon = element('span', 'codicon codicon-' + id);
  icon.setAttribute('aria-hidden', 'true');
  b.append(icon);
  if (owner) owner.listen(b, 'click', click);
  else b.addEventListener('click', click);
  return b;
}

class SidebarItem extends RowObject {
  constructor(viewer, id, el, group) {
    super(viewer, id);
    this.el = el;
    if (group) group.items.push(this);
  }
}

class SidebarGroup extends SidebarItem {
  constructor(viewer, st, panel, name) {
    super(viewer, st.id, name);
    this.st = st;
    this.panel = panel;
    this.rows = new RowList(panel);
    this.name = name;
    this.items = [];
    this.tracks = [];
    panel.dataset.stream = st.id;
    viewer.panels.set(st.id, this);
  }

  buildHeading(collapsed, siblings) {
    const { viewer, st, name } = this;
    const header = element('div', 'sv-grid sv-heading');
    name.style.paddingLeft = 4 + (st.depth || 0) * 12 + 'px';
    const icon = collapsed ? 'chevron-right' : 'chevron-down';
    const toggle = iconButton(icon, 'Expand or collapse ' + st.label, () => {
      viewer.expansion.set(st.id, collapsed ? 'open' : 'closed');
      viewer.renderRows();
      viewer.geometry();
    }, this);
    toggle.setAttribute('aria-expanded', !collapsed);
    name.append(toggle);
    if (!collapsed && st.kind === 'audio') name.append(this.playbackButton());
    const title = element('strong', '', viewer.options?.presentation?.streams?.[st.id]?.name || st.label);
    if (!viewer.options?.blockLayout) title.title = st.label;
    else if (st.description) name.title = st.description;
    name.append(title);
    if (viewer.options?.blockLayout && viewer.options.onBlockAction) {
      const item = viewer.options.presentation?.streams?.[st.id];
      const menu = iconButton('ellipsis', 'Stream actions — ' + st.label, e => {
        viewer.popup(e.currentTarget, [
          { label: 'Recording set', checked: !!item?.member,
            disabled: !item?.name || !viewer.options.presentation?.configurable,
            click: () => viewer.options.onBlockAction({type:'membership', streamId:st.id, member:!item.member}) },
          { label: 'Add stream tag file', disabled: !item?.name || !!item.lane,
            click: () => viewer.options.onBlockAction({type:'createTags', streamId:st.id}) },
        ]);
      }, this);
      menu.setAttribute('aria-haspopup', 'menu');
      name.append(menu);
    }
    name.draggable = true;
    this.listen(name, 'dragstart', e => e.dataTransfer.setData('text/x-viewer-stream', st.id));
    this.listen(name, 'dragover', e => e.preventDefault());
    this.listen(name, 'drop', e => {
      e.preventDefault();
      const id = e.dataTransfer.getData('text/x-viewer-stream');
      const from = siblings.find(s => s.id === id);
      if (!from || from === st || String(from.ancestors) !== String(st.ancestors)) return;
      const order = viewer.streams()
        .filter(s => String(s.ancestors) === String(st.ancestors) && s.id !== id)
        .map(s => s.id);
      order.splice(order.indexOf(st.id), 0, id);
      order.forEach((key, i) => viewer.streamOrder.set(key, i));
      viewer.renderRows();
      viewer.geometry();
    });
    this.stats = element('div', 'sv-statistics');
    header.append(name, this.stats);
    this.panel.append(header);
  }

  playbackButton() {
    const { viewer, st } = this;
    const playing = viewer.player?.streamId === st.id && viewer.player.playing;
    this.play = iconButton(playing ? 'debug-pause' : 'play', 'Play / Pause ' + st.label,
      () => viewer.togglePlayback(st), this);
    return this.play;
  }
}

class FieldItem extends SidebarItem {
  constructor(group, field, side, dedicated) {
    const { viewer, st } = group;
    const id = field.signalId;
    const row = element('div', 'sv-field');
    super(viewer, id ?? JSON.stringify([field.section, field.name]), row, group);
    this.field = field;
    const label = field.label || field.name;
    const enabled = dedicated || (id && viewer.fieldSelection.get(id) !== false);
    if (id && !dedicated) {
      const box = element('input');
      box.type = 'checkbox';
      box.checked = enabled;
      box.title = 'Plot ' + label;
      box.setAttribute('aria-label', box.title);
      this.listen(box, 'change', () => viewer.toggleField(st, field));
      this.box = box;
      row.append(box);
    }
    if (id) {
      const dot = element('span', 'sv-dot');
      dot.style.background = enabled ? viewer.colours.get(id) : 'transparent';
      row.append(dot);
    }
    const name = element('span', 'sv-value-name', label);
    name.title = label;
    this.val = element('span', 'sv-value');
    row.append(name, this.val);
    side.append(row);
    if (!id) return;
    row.dataset.signal = id;
    if (group.xyGroup) group.signalEntries.set(id, this);
    this.listen(row, 'click', e => {
      if (e.target.closest('button,input')) return;
      if (group.xyGroup) viewer.root.focus({ preventScroll: true });
      const laneId = side !== group.side || (group.xyGroup && enabled) ? id : undefined;
      viewer.selectPresentation(st.id, id, laneId);
    });
    this.listen(row, 'dblclick', e => {
      if (!e.target.closest('button,input')) viewer.scaleEditor(id);
    });
    row.draggable = true;
    this.listen(row, 'dragstart', e => e.dataTransfer.setData('text/x-viewer-field', id));
    this.listen(row, 'dragover', e => e.preventDefault());
    this.listen(row, 'drop', e => {
      const from = e.dataTransfer.getData('text/x-viewer-field');
      const ids = viewer.fields(st).map(f => f.signalId);
      if (from === id || !ids.includes(from)) return;
      e.preventDefault();
      const list = ids.filter(key => key !== from);
      list.splice(list.indexOf(id), 0, from);
      viewer.order.set(st.id, list);
      viewer.renderRows();
      viewer.geometry();
    });
  }

  update(detail) {
    const f = this.field;
    const value = f.section === 'header' ? detail?.header?.[f.name] : detail?.records?.[0]?.[f.name];
    this.val.textContent = value == null ? '—' : this.viewer.valueText(value, f.signalId) + (f.unit ? ' ' + f.unit : '');
    this.val.title = this.val.textContent;
    this.val.hidden = !!(this.viewer.options?.blockLayout && f.section !== 'header' &&
      (detail?.recordCount ?? detail?.records?.length) > 1);
  }
}

class ValueSidebar extends SidebarItem {
  constructor(group, fields, side, { records = true, dedicated = false } = {}) {
    const id = records ? group.id : fields[0].signalId;
    super(group.viewer, id, side, group);
    group.valCells ??= [];
    for (const field of fields) group.valCells.push(new FieldItem(group, field, side, dedicated));
    if (records) {
      group.records = element('div', 'sv-records');
      side.append(group.records);
    }
  }
}

class MediaSidebar extends SidebarItem {
  constructor(group) {
    const { viewer, st, side } = group;
    super(viewer, st.id, side, group);
    if (st.kind === 'image') {
      const m = st.image || {};
      const dimensions = m.width && m.height ? m.width + ' × ' + m.height : '';
      side.append(group.playbackButton());
      side.append(element('span', 'sv-meta', [m.pixelFormat, dimensions].filter(Boolean).join(' · ')));
      const button = element('button', 'sv-thumb');
      button.type = 'button';
      button.title = 'Open video window';
      button.setAttribute('aria-label', 'Open video window for ' + st.label);
      this.listen(button, 'click', () => viewer.openMedia(st, 'video'));
      group.thumb = element('img');
      group.thumb.alt = viewer.options?.blockLayout ? 'Frame at the marker' : 'Frame at the cursor';
      if (viewer.options?.blockLayout) this.listen(group.thumb, 'load', () => viewer.queueDraw());
      group.thumb.draggable = false;
      group.thumb.hidden = true;
      button.append(group.thumb);
      side.append(button);
    } else {
      const m = st.audio || {};
      const encoding = [m.format === 'pcm' ? 'PCM' : m.format, m.bitDepth && m.bitDepth + ' bit'].filter(Boolean).join(' ');
      const format = [encoding, m.channels && m.channels + ' ch', m.sampleRate && num(m.sampleRate) + ' Hz'];
      side.classList.add('sv-audio-sidebar');
      side.append(element('div', 'sv-meta', format.filter(Boolean).join(' · ')));
    }
    const ids = viewer.streamIds(st);
    const audio = st.kind === 'audio';
    if (audio || ids.length > 1) {
      for (const id of ids) {
        const name = viewer.signalMap.get(id)?.label;
        if (audio && !name?.trim()) continue;
        const label = element('span', 'sv-value-name', name || id);
        label.dataset.signal = id;
        new SidebarItem(viewer, id, label, group);
        side.append(label);
      }
    }
    if (ids.length === 1) side.dataset.signal = ids[0];
  }
}

const num = value => Number.isFinite(value) ? String(Number(value.toPrecision(6))) : '—';

class TimelineRenderer extends ViewerObject {
  constructor(viewer, signalId) {
    super(viewer, signalId);
    this.signalId = signalId;
  }

  draw() {}
}

// Existing integrations can register a standalone constructor with its own private state.
function rendererClass(Renderer) {
  if (Renderer === TimelineRenderer || Renderer.prototype instanceof TimelineRenderer) return Renderer;
  return class extends TimelineRenderer {
    constructor(viewer, signalId) {
      super(viewer, signalId);
      this.delegate = new Renderer(viewer, signalId);
    }
    draw(...args) {
      return this.delegate.draw(...args);
    }
    dispose() {
      if (this.disposed) return;
      super.dispose();
      this.delegate.dispose?.();
    }
  };
}

function timeSlotOverlayId(st, signalId, derived) {
  const media = st.kind === 'audio' || st.kind === 'image';
  return JSON.stringify([st.id, media && !derived ? null : signalId ?? null]);
}

class TimelineLane extends RowObject {
  constructor(viewer, parent, ids, st, {
    id, signalId, label, derived = false, info = false, rangeScopeIds, rangeTypes,
  } = {}) {
    super(viewer, id ?? signalId ?? st?.id ?? '$tags');
    this.ids = ids;
    this.st = st;
    this.tags = !st;
    this.singleSignal = signalId;
    this.derived = derived;
    this.info = info;
    this.timeSlotOverlayId = !info && st ? timeSlotOverlayId(st, signalId, derived) : undefined;
    this.rangeScopeIds = rangeScopeIds;
    this.rangeTypes = rangeTypes;
    this.el = this.slot = element('div', 'sv-plot');
    this.canvas = element('canvas', 'sv-wave');
    this.canvas.setAttribute('aria-label', label ?? (st?.label || 'Data tags') + ' timeline');
    this.el.append(this.canvas);
    parent.append(this.el);
    viewer.tracks.push(this);
    if (st) viewer.panels.get(st.id).tracks.push(this);
    viewer.navigationTracks.set(this.el, this);
  }

  makeResizable(row, initialHeight, minimum = false) {
    const { viewer, id } = this;
    const saved = viewer.heights.get(id);
    const dimension = minimum && !saved ? 'minHeight' : 'height';
    row.style[dimension] = (saved || initialHeight) + 'px';
    if (saved) row.style.maxHeight = 'none';
    const grip = element('div', 'sv-grip');
    grip.title = 'Resize row';
    this.listen(grip, 'pointerdown', e => {
      const y = e.clientY, initial = row.clientHeight;
      viewer.drag(e, ev => {
        const height = Math.max(28, Math.min(1000, initial + ev.clientY - y));
        row.style.height = height + 'px';
        row.style.maxHeight = 'none';
        row.style.minHeight = '0';
        viewer.heights.set(id, height);
        viewer.geometry();
      }, undefined, 0, this);
    });
    row.append(grip);
  }

  draw(palette, ticks, dt) {
    const { viewer } = this;
    const dims = snapCanvas(this.canvas);
    if (!dims) return;
    if (this.filmHits) this.filmHits.length = 0;
    const { ctx, w, h } = dims;
    ctx.font = '11px ' + palette.font;
    const highlight = viewer.timeSlotHighlights.get(this.st?.id);
    const bounds = this.timeSlotBounds(highlight, w, dt);
    if (bounds) {
      ctx.save();
      ctx.fillStyle = palette.text;
      ctx.globalAlpha = 0.22;
      ctx.fillRect(bounds.left, 0, bounds.right - bounds.left, h);
      ctx.restore();
    }
    if (viewer.layerEnabled('grid')) {
      ctx.fillStyle = palette.guide;
      ctx.globalAlpha = 0.6;
      for (const { x } of ticks) ctx.fillRect(Math.floor(x), 0, 1, h);
      ctx.globalAlpha = 1;
    }
    const ranges = viewer.trackRanges(this);
    const inspectingAudio = !this.info && this.st?.kind === 'audio' && !highlight &&
      !(viewer.activeTimeSlotScope != null && viewer.activeStream === this.st.id);
    const selected = inspectingAudio ? viewer.details.get(this.st.id) : null;
    const filmstrip = !this.info && this.st?.kind === 'image';
    if (!filmstrip) this.drawRanges(ctx, ranges, h, dt, selected);
    if (this.annotations) drawAnnotations(ctx, this.annotations, viewer.start, dt, w, h, palette);
    this.zoomPreview = false;
    for (const id of this.ids) {
      if (filmstrip && viewer.options?.blockLayout) continue;
      const block = viewer.blocks.get(id);
      const renderer = viewer.renderers.get(id);
      if (!block || !renderer) continue;
      ctx.save();
      try {
        renderer.draw(ctx, block, w, h, palette, this);
      } catch (err) {
        viewer.setStatus(err.message);
      } finally {
        ctx.restore();
      }
    }
    if (filmstrip && viewer.options?.blockLayout) {
      const frame = viewer.panels.get(this.st.id)?.thumb;
      if (frame && !frame.hidden && frame.complete && frame.naturalWidth) {
        const scale = Math.min(w / frame.naturalWidth, h / frame.naturalHeight);
        const width = frame.naturalWidth * scale, height = frame.naturalHeight * scale;
        ctx.drawImage(frame, (w - width) / 2, (h - height) / 2, width, height);
      }
    } else if (filmstrip) this.drawRanges(ctx, ranges, h, dt, selected);
    if (this.zoomPreview && !this.previewLabel) {
      this.previewLabel = element('span', 'sv-zoom-preview', 'Zoom preview');
      this.slot.append(this.previewLabel);
    }
    if (this.previewLabel && this.previewLabel.hidden === this.zoomPreview)
      this.previewLabel.hidden = !this.zoomPreview;
    viewer.drawCursors(ctx, w, h, this);
  }

  timeSlotBounds(slot, w, dt) {
    if (!slot ||
        (this.timeSlotScopeId != null && this.timeSlotScopeId !== slot.scopeId) ||
        !Number.isFinite(slot.time) || !Number.isFinite(slot.end)) return;

    const start = this.viewer.start;
    const point = slot.time === slot.end;
    if (slot.time >= start + w * dt || (point ? slot.time < start : slot.end <= start)) return;
    const x = Math.floor((slot.time - start) / dt);
    const end = Math.ceil((slot.end - start) / dt);
    // Keep single-column slots visible on both sides of the one-pixel marker.
    const narrow = end - x <= 1;
    const left = Math.max(0, narrow ? x - 1 : x);
    const right = Math.min(w, narrow ? x + 2 : end);
    return { left, right };
  }

  drawRanges(ctx, batches, h, dt, selected) {
    const timeSlots = this.viewer.trackWantsTimeSlots(this);
    for (const batch of batches)
      this.viewer.drawRanges(ctx, batch, h, dt, false, selected, this.rangeTypes, timeSlots);
    for (const batch of batches) this.viewer.drawRanges(ctx, batch, h, dt, true, null, this.rangeTypes);
  }
}

class InfoLane extends RowObject {
  constructor(viewer, { id, label, text, signalIds = [], rangeScopeIds, rangeTypes }, group) {
    super(viewer, id);
    this.el = element('div', 'sv-grid sv-info-row');
    const side = element('div', 'sv-cell sv-info-label', label);
    side.title = label;
    this.el.append(side);
    new SidebarItem(viewer, id, side, group);
    if (text == null || signalIds.length || rangeScopeIds?.length) {
      this.track = new TimelineLane(viewer, this.el, signalIds, group?.st, {
        id, label, info: true, rangeScopeIds, rangeTypes: rangeTypes && new Set(rangeTypes),
      });
      if (group && rangeScopeIds?.length === 1 && (rangeTypes?.includes(23) ??
          viewer.catalogue.rangeScopes?.some(s => s.id === rangeScopeIds[0] && s.blockTimeSlots))) {
        this.track.timeSlotScopeId = rangeScopeIds[0];
        this.track.side = side;
        this.listen(side, 'click', () => {
          viewer.root.focus({ preventScroll: true });
          viewer.selectTrack(this.track);
        });
      }
    }
    if (text != null) (this.track?.el ?? this.el).append(element('div', 'sv-info-text', text));
  }
}

function snapCanvas(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight, dpr = window.devicePixelRatio || 1;
  if (!w || !h) return null;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  // Fractional display scales can round the backing bitmap up by part of a pixel.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

module.exports = { ViewerObject, RowList, SidebarGroup, SidebarItem, ValueSidebar, MediaSidebar, InfoLane, TimelineLane, TimelineRenderer,
  rendererClass, element, iconButton, num, snapCanvas, timeSlotOverlayId };
