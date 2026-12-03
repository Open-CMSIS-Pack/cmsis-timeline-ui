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
