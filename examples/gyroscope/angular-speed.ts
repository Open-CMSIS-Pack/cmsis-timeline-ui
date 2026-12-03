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

/// <reference path="../../packages/viewer-ui/custom-view.d.ts" />
// Load with SDS Viewer: Load Custom View, then right-click the Gyroscope group.
registerView({
  version: 1,
  id: 'example.angular-speed',
  label: 'Angular speed',
  placement: 'group',
  spacing: 8,
  match({ stream, signals }) {
    const inputs = stream.vector3D?.inputs;
    if (inputs?.every((id) => signals.some((signal) => signal.id === id && signal.unit === 'deg/s')))
      return inputs;
  },
  draw({ ctx, block, height, toX, floating, palette }: ViewFrame) {
    ctx.fillStyle = '#67bc8e';
    for (const { x, values } of block.items) {
      const speed = Math.hypot(...values);
      ctx.fillRect(toX(block.t0 + x * block.dt), height - 2 - Math.min(1, speed / 100) * (height - 12), 3, 3);
    }
    if (floating && block.cursorSample) {
      ctx.fillStyle = palette.text;
      ctx.fillText(Math.hypot(...block.cursorSample.values).toFixed(1) + ' deg/s', 8, 14);
    }
  },
});
