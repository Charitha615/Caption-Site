import type { ShapeType } from './model';

/**
 * Outlines of the editor's shapes, centred on (0, 0) and filling a `w` × `h` box. Paths are built
 * at their final size (not scaled afterwards) so outlines keep the same thickness on every shape.
 * Shapes with a hole (play button, pin) are meant to be filled with the 'evenodd' rule.
 */
export function traceShape(ctx: CanvasRenderingContext2D | Path2D, type: ShapeType, w: number, h: number) {
  const a = w / 2;
  const b = h / 2;
  const P = (x: number, y: number): [number, number] => [x * a, y * b];
  const poly = (points: [number, number][]) => {
    points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x * a, y * b) : ctx.lineTo(x * a, y * b)));
    ctx.closePath();
  };
  const spikes = (count: number, inner: number) => {
    const pts: [number, number][] = [];
    for (let i = 0; i < count * 2; i++) {
      const r = i % 2 === 0 ? 1 : inner;
      const angle = -Math.PI / 2 + (i * Math.PI) / count;
      pts.push([Math.cos(angle) * r, Math.sin(angle) * r]);
    }
    poly(pts);
  };

  switch (type) {
    case 'rect':
      ctx.rect(-a, -b, w, h);
      break;
    case 'rounded':
      roundedBox(ctx, -a, -b, w, h, Math.min(w, h) * 0.18);
      break;
    case 'line':
      roundedBox(ctx, -a, -b, w, h, Math.min(w, h) / 2);
      break;
    case 'circle':
      ctx.moveTo(a, 0);
      ctx.ellipse(0, 0, a, b, 0, 0, Math.PI * 2);
      ctx.closePath();
      break;
    case 'triangle':
      poly([[0, -1], [1, 1], [-1, 1]]);
      break;
    case 'arrow': {
      // Shaft a third of the height; the head is about as long as the arrow is tall (at most 45% of its length).
      const head = Math.min(0.9, (0.9 * h) / a);
      const tip = 1 - head;
      poly([[-1, -0.32], [tip, -0.32], [tip, -1], [1, 0], [tip, 1], [tip, 0.32], [-1, 0.32]]);
      break;
    }
    case 'star':
      spikes(5, 0.45);
      break;
    case 'burst':
      spikes(14, 0.78);
      break;
    case 'heart':
      ctx.moveTo(...P(0, -0.45));
      ctx.bezierCurveTo(...P(-0.12, -1.02), ...P(-1, -0.98), ...P(-1, -0.32));
      ctx.bezierCurveTo(...P(-1, 0.18), ...P(-0.42, 0.55), ...P(0, 1));
      ctx.bezierCurveTo(...P(0.42, 0.55), ...P(1, 0.18), ...P(1, -0.32));
      ctx.bezierCurveTo(...P(1, -0.98), ...P(0.12, -1.02), ...P(0, -0.45));
      ctx.closePath();
      break;
    case 'bubble': {
      // A rounded box over the top 75%, with a tail down to the bottom-left.
      const bottom = b * 0.5;
      const r = Math.min(w, h * 0.75) * 0.22;
      ctx.moveTo(-a + r, -b);
      ctx.lineTo(a - r, -b);
      ctx.arcTo(a, -b, a, -b + r, r);
      ctx.lineTo(a, bottom - r);
      ctx.arcTo(a, bottom, a - r, bottom, r);
      ctx.lineTo(-a * 0.25, bottom);
      ctx.lineTo(-a * 0.7, b);
      ctx.lineTo(-a * 0.55, bottom);
      ctx.lineTo(-a + r, bottom);
      ctx.arcTo(-a, bottom, -a, bottom - r, r);
      ctx.lineTo(-a, -b + r);
      ctx.arcTo(-a, -b, -a + r, -b, r);
      ctx.closePath();
      break;
    }
    case 'play':
      roundedBox(ctx, -a, -b, w, h, Math.min(w, h) * 0.28);
      poly([[-0.22, -0.42], [0.36, 0], [-0.22, 0.42]]);
      break;
    case 'pin': {
      // A round head with a hole, narrowing to a point at the bottom.
      const cy = -b * 0.35;
      const ry = b * 0.65;
      ctx.moveTo(0, b);
      ctx.ellipse(0, cy, a, ry, 0, Math.PI * 0.75, Math.PI * 2.25);
      ctx.closePath();
      ctx.moveTo(a * 0.36, cy);
      ctx.ellipse(0, cy, a * 0.36, ry * 0.36, 0, 0, Math.PI * 2);
      ctx.closePath();
      break;
    }
    case 'tick':
      poly([[-1, 0.1], [-0.65, -0.25], [-0.3, 0.15], [0.65, -0.85], [1, -0.5], [-0.3, 0.85]]);
      break;
    case 'cross':
      poly([[-1, -0.7], [-0.7, -1], [0, -0.3], [0.7, -1], [1, -0.7], [0.3, 0], [1, 0.7], [0.7, 1], [0, 0.3], [-0.7, 1], [-1, 0.7], [-0.3, 0]]);
      break;
  }
}

function roundedBox(ctx: CanvasRenderingContext2D | Path2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
