import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => server.close());
const { DodgeTracker } = await server.ssrLoadModule('/src/dodgeTracker.ts');
globalThis.window = { addEventListener() {} };

for (const mode of ['upper-body', 'full-body']) {
  test(mode + ' preserves skeleton width and neck length at both edges', () => {
    const tracker = new DodgeTracker();
    tracker.setMode(mode);
    const points = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0 }));
    const put = (id, x, y) => { points[id] = { x, y, visibility: 1 }; };
    function frame(x) {
      put(11, x + 0.04, 0.35);
      put(12, x - 0.04, 0.35);
      put(23, x + 0.025, 0.51);
      put(24, x - 0.025, 0.51);
      put(27, x + 0.028, 0.79);
      put(28, x - 0.028, 0.79);
      tracker.processLandmarks(points, 1 / 30);
    }
    put(0, 0.5, 0.29);
    frame(0.5);
    for (const edge of [0.09, 0.91]) {
      points[0].visibility = 0;
      for (let i = 0; i < 10; i++) frame(edge);
      const p = tracker.pose;
      assert.ok(Math.abs(p.neck.x) > 1.65);
      assert.ok(Math.abs(p.leftShoulder.x - p.rightShoulder.x) > 0.44);
      assert.ok(Math.abs(p.leftHip.x - p.rightHip.x) > 0.26);
      assert.ok(Math.abs(Math.hypot(p.head.x - p.neck.x, p.head.y - p.neck.y) - 0.22) < 1e-6);
      assert.ok(Math.hypot(p.rightWrist.x - p.rightElbow.x, p.rightWrist.y - p.rightElbow.y) <= 0.341);
    }
  });
}
