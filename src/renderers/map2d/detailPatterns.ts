/**
 * Seamless high-DPI procedural cartographic detail patterns inspired by
 * Norgeskart (topographic marsh stripes, scree/rock talus, crisp farmland parcels)
 * and Kolmården's illustrated map (dappled turf blades, clover, woodland canopy carpet).
 *
 * Rendered both into landcover polygons and as a screen-space mipmapped detail pass
 * so zooming to 5x reveals crisp, tactile ground texture instead of blurry pixels!
 */

export interface DetailPatternSet {
  turfFine: CanvasPattern | null;
  farmlandParcels: CanvasPattern | null;
  marshStripes: CanvasPattern | null;
  forestCarpet: CanvasPattern | null;
  darkForestCarpet: CanvasPattern | null;
  goldenForestCarpet: CanvasPattern | null;
  rockScree: CanvasPattern | null;
  ashCracks: CanvasPattern | null;
  sandRipples: CanvasPattern | null;
}

let cachedPatterns: DetailPatternSet | null = null;

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeTile(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    // Draw 3x3 wrapped around edges so tile is 100% seamless!
    for (let oy = -size; oy <= size; oy += size) {
      for (let ox = -size; ox <= size; ox += size) {
        ctx.save();
        ctx.translate(ox, oy);
        draw(ctx, size);
        ctx.restore();
      }
    }
  }
  return c;
}

export function getDetailPatterns(hostCtx: CanvasRenderingContext2D): DetailPatternSet {
  if (cachedPatterns) return cachedPatterns;

  // 1. Fine Botanical Turf, Grass Blades & Soil Micro-Grain (256x256 — zero visible repeating blobs!)
  const turfCanvas = makeTile(256, (ctx, s) => {
    const rng = createRng(10101);
    // Ultra-subtle organic micro-dapple
    for (let i = 0; i < 220; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const r = 1.8 + rng() * 3.8;
      ctx.fillStyle = rng() > 0.5 ? 'rgba(232, 245, 168, 0.045)' : 'rgba(34, 68, 26, 0.045)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // Crisp tiny botanical grass blades & soil mineral specks
    ctx.lineWidth = 0.75;
    ctx.lineCap = 'round';
    for (let i = 0; i < 650; i++) {
      const x = rng() * s;
      const y = rng() * s;
      ctx.strokeStyle = rng() > 0.45 ? 'rgba(38, 72, 28, 0.16)' : 'rgba(235, 246, 175, 0.18)';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 1.0 + rng() * 2.0, y - 1.8 - rng() * 1.6);
      ctx.stroke();
    }
  });

  // 2. Cultivated Farmland & Pasture Parcels (Norgeskart / European Atlas patchwork + hedgerows)
  const farmCanvas = makeTile(192, (ctx) => {
    const rng = createRng(20202);
    const parcels: Array<[number, number, number, number, number, string]> = [
      [8, 10, 56, 36, 0.06, 'rgba(186, 208, 112, 0.28)'],
      [70, 8, 62, 42, -0.05, 'rgba(138, 178, 86, 0.24)'],
      [138, 14, 48, 38, 0.08, 'rgba(210, 206, 118, 0.26)'],
      [14, 54, 64, 44, -0.04, 'rgba(148, 186, 92, 0.25)'],
      [84, 58, 54, 42, 0.07, 'rgba(196, 212, 122, 0.26)'],
      [144, 60, 44, 48, -0.06, 'rgba(132, 172, 82, 0.24)'],
      [10, 106, 54, 42, 0.05, 'rgba(206, 202, 114, 0.25)'],
      [70, 108, 66, 40, -0.04, 'rgba(154, 190, 96, 0.26)'],
      [142, 116, 46, 38, 0.06, 'rgba(178, 204, 108, 0.25)'],
      [18, 154, 62, 34, -0.05, 'rgba(142, 180, 88, 0.24)'],
      [88, 156, 58, 32, 0.04, 'rgba(198, 210, 118, 0.26)'],
    ];

    for (const [x, y, w, h, rot, fill] of parcels) {
      ctx.save();
      ctx.translate(x + w * 0.5, y + h * 0.5);
      ctx.rotate(rot);
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.roundRect(-w * 0.5, -h * 0.5, w, h, 3);
      ctx.fill();

      // Subtle plough furrow lines inside some fields
      if (rng() > 0.4) {
        ctx.strokeStyle = 'rgba(72, 104, 42, 0.12)';
        ctx.lineWidth = 0.6;
        for (let fy = -h * 0.4; fy < h * 0.4; fy += 4.5) {
          ctx.beginPath();
          ctx.moveTo(-w * 0.42, fy);
          ctx.lineTo(w * 0.42, fy);
          ctx.stroke();
        }
      }

      // Delicate stone wall / hedgerow border
      ctx.strokeStyle = 'rgba(54, 86, 36, 0.28)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
      ctx.restore();
    }
  });

  // 3. Norgeskart Topographic Wetland / Marsh Pattern (crisp horizontal blue-teal water lines + reed tufts)
  const marshCanvas = makeTile(128, (ctx, s) => {
    const rng = createRng(30303);
    ctx.strokeStyle = 'rgba(46, 112, 126, 0.42)';
    ctx.lineWidth = 1.05;
    ctx.lineCap = 'round';

    for (let y = 6; y < s; y += 9) {
      let x = (y * 7) % 19;
      while (x < s) {
        const len = 14 + rng() * 20;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + len, y);
        ctx.stroke();
        x += len + 10 + rng() * 14;
      }
    }

    // Crisp botanical reed tufts
    ctx.strokeStyle = 'rgba(48, 84, 52, 0.52)';
    ctx.lineWidth = 0.85;
    for (let i = 0; i < 24; i++) {
      const rx = rng() * s;
      const ry = rng() * s;
      ctx.beginPath();
      ctx.moveTo(rx - 4, ry);
      ctx.lineTo(rx + 4, ry);
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx, ry - 4.2);
      ctx.moveTo(rx - 1.5, ry);
      ctx.lineTo(rx - 3.2, ry - 3.4);
      ctx.moveTo(rx + 1.5, ry);
      ctx.lineTo(rx + 3.2, ry - 3.4);
      ctx.stroke();
    }
  });

  // 4. Lush Temperate Woodland Canopy Carpet (Kolmården multi-tone overlapping crowns)
  const makeForestTile = (
    seed: number,
    shadowCol: string,
    baseCols: string[],
    highlightCol: string
  ) =>
    makeTile(160, (ctx, s) => {
      const rng = createRng(seed);
      const trees: Array<{ x: number; y: number; r: number; col: string }> = [];
      for (let i = 0; i < 150; i++) {
        trees.push({
          x: rng() * s,
          y: rng() * s,
          r: 4.5 + rng() * 5.2,
          col: baseCols[Math.floor(rng() * baseCols.length)],
        });
      }
      trees.sort((a, b) => a.y - b.y);
      for (const t of trees) {
        ctx.fillStyle = shadowCol;
        ctx.beginPath();
        ctx.arc(t.x + t.r * 0.42, t.y + t.r * 0.45, t.r, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = t.col;
        ctx.beginPath();
        ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = highlightCol;
        ctx.beginPath();
        ctx.arc(t.x - t.r * 0.28, t.y - t.r * 0.28, t.r * 0.52, 0, Math.PI * 2);
        ctx.fill();
      }
    });

  const forestCanvas = makeForestTile(
    40404,
    'rgba(16, 36, 18, 0.34)',
    ['rgba(52, 98, 46, 0.72)', 'rgba(64, 114, 52, 0.72)', 'rgba(42, 84, 40, 0.72)'],
    'rgba(128, 178, 86, 0.45)'
  );

  const darkForestCanvas = makeForestTile(
    40405,
    'rgba(10, 22, 16, 0.44)',
    ['rgba(26, 54, 38, 0.78)', 'rgba(34, 66, 44, 0.78)', 'rgba(20, 44, 32, 0.78)'],
    'rgba(68, 110, 74, 0.36)'
  );

  const goldenForestCanvas = makeForestTile(
    40406,
    'rgba(58, 38, 12, 0.32)',
    ['rgba(198, 148, 42, 0.76)', 'rgba(216, 168, 54, 0.76)', 'rgba(178, 128, 34, 0.76)'],
    'rgba(248, 216, 104, 0.52)'
  );

  // 5. Fractured Alpine Granite & Talus Scree Pattern (Norgeskart rocky slopes)
  const rockCanvas = makeTile(160, (ctx, s) => {
    const rng = createRng(50505);
    ctx.strokeStyle = 'rgba(44, 40, 38, 0.28)';
    ctx.lineWidth = 0.85;
    for (let i = 0; i < 85; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const len = 5 + rng() * 11;
      const ang = -0.5 + rng() * 1.0;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.lineTo(x + Math.cos(ang + 0.8) * len * 0.5, y + Math.sin(ang + 0.8) * len * 0.5);
      ctx.stroke();
    }
    // Scree speckles
    for (let i = 0; i < 220; i++) {
      const x = rng() * s;
      const y = rng() * s;
      ctx.fillStyle = rng() > 0.5 ? 'rgba(36, 32, 30, 0.22)' : 'rgba(245, 244, 240, 0.24)';
      ctx.fillRect(x, y, 1.4, 1.4);
    }
  });

  // 6. Mordor Volcanic Basalt Cracks & Cinders
  const ashCanvas = makeTile(160, (ctx, s) => {
    const rng = createRng(60606);
    ctx.strokeStyle = 'rgba(24, 18, 18, 0.36)';
    ctx.lineWidth = 0.9;
    for (let i = 0; i < 55; i++) {
      let x = rng() * s;
      let y = rng() * s;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let k = 0; k < 3; k++) {
        x += (rng() - 0.5) * 16;
        y += (rng() - 0.5) * 16;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    for (let i = 0; i < 140; i++) {
      ctx.fillStyle = rng() > 0.82 ? 'rgba(214, 82, 28, 0.16)' : 'rgba(20, 16, 16, 0.24)';
      ctx.beginPath();
      ctx.arc(rng() * s, rng() * s, 0.8 + rng() * 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  // 7. Arid Sand Ripples & Scrub (Haradwaith & Rhûn)
  const sandCanvas = makeTile(160, (ctx, s) => {
    const rng = createRng(70707);
    ctx.strokeStyle = 'rgba(148, 108, 56, 0.22)';
    ctx.lineWidth = 0.9;
    for (let y = 8; y < s; y += 14) {
      for (let x = 6; x < s; x += 38) {
        const dx = x + (rng() - 0.5) * 14;
        const dy = y + (rng() - 0.5) * 6;
        ctx.beginPath();
        ctx.moveTo(dx - 12, dy);
        ctx.quadraticCurveTo(dx, dy - 3.5, dx + 12, dy);
        ctx.stroke();
      }
    }
    // Tiny dry scrub bushes
    for (let i = 0; i < 45; i++) {
      ctx.fillStyle = 'rgba(116, 114, 64, 0.26)';
      ctx.beginPath();
      ctx.arc(rng() * s, rng() * s, 1.4 + rng() * 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  cachedPatterns = {
    turfFine: hostCtx.createPattern(turfCanvas, 'repeat'),
    farmlandParcels: hostCtx.createPattern(farmCanvas, 'repeat'),
    marshStripes: hostCtx.createPattern(marshCanvas, 'repeat'),
    forestCarpet: hostCtx.createPattern(forestCanvas, 'repeat'),
    darkForestCarpet: hostCtx.createPattern(darkForestCanvas, 'repeat'),
    goldenForestCarpet: hostCtx.createPattern(goldenForestCanvas, 'repeat'),
    rockScree: hostCtx.createPattern(rockCanvas, 'repeat'),
    ashCracks: hostCtx.createPattern(ashCanvas, 'repeat'),
    sandRipples: hostCtx.createPattern(sandCanvas, 'repeat'),
  };

  return cachedPatterns;
}
