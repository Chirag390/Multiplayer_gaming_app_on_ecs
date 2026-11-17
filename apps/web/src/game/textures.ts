import { ARENA_MAP, type PickupKind } from '@neon-arena/shared';
import type Phaser from 'phaser';

/**
 * All the game's art, drawn with the Canvas 2D API when the scene starts.
 * Nothing is downloaded. Tank parts are drawn in light greys and tinted with
 * each player's colour at run time, so eight colours need one set of drawings.
 */

export const PICKUP_COLORS: Record<PickupKind, number> = {
  repair: 0x5dff9a,
  rapid: 0xffc53d,
  shield: 0x59b6ff,
  spread: 0xff5ad8,
};

export const PICKUP_CSS: Record<PickupKind, string> = {
  repair: '#5dff9a',
  rapid: '#ffc53d',
  shield: '#59b6ff',
  spread: '#ff5ad8',
};

/** Where the turret's pivot sits inside its texture, as a fraction of the width. */
export const TURRET_ORIGIN_X = 14 / 52;
export const BARREL_LENGTH = 34; // pivot to muzzle, in world units

type Ctx = CanvasRenderingContext2D;

function canvas(scene: Phaser.Scene, key: string, width: number, height: number, draw: (ctx: Ctx) => void): void {
  if (scene.textures.exists(key)) scene.textures.remove(key);
  const texture = scene.textures.createCanvas(key, width, height);
  if (!texture) return;
  draw(texture.context);
  texture.refresh();
}

function radial(ctx: Ctx, size: number, stops: [number, string][]): void {
  const r = size / 2;
  const gradient = ctx.createRadialGradient(r, r, 0, r, r, r);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
}

/** A small deterministic random, so the floor looks the same every time. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

export function createTextures(scene: Phaser.Scene): void {
  // Soft light, used for glows, muzzle light and explosions.
  canvas(scene, 'glow', 128, 128, (ctx) =>
    radial(ctx, 128, [
      [0, 'rgba(255,255,255,1)'],
      [0.25, 'rgba(255,255,255,0.55)'],
      [0.6, 'rgba(255,255,255,0.12)'],
      [1, 'rgba(255,255,255,0)'],
    ]),
  );
  canvas(scene, 'spark', 16, 16, (ctx) =>
    radial(ctx, 16, [
      [0, 'rgba(255,255,255,1)'],
      [0.4, 'rgba(255,255,255,0.8)'],
      [1, 'rgba(255,255,255,0)'],
    ]),
  );
  canvas(scene, 'smoke', 64, 64, (ctx) =>
    radial(ctx, 64, [
      [0, 'rgba(255,255,255,0.7)'],
      [0.5, 'rgba(255,255,255,0.35)'],
      [1, 'rgba(255,255,255,0)'],
    ]),
  );
  canvas(scene, 'shadow', 64, 64, (ctx) =>
    radial(ctx, 64, [
      [0, 'rgba(0,0,0,0.65)'],
      [0.6, 'rgba(0,0,0,0.35)'],
      [1, 'rgba(0,0,0,0)'],
    ]),
  );
  canvas(scene, 'ring', 128, 128, (ctx) => {
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(64, 64, 58, 0, Math.PI * 2);
    ctx.stroke();
  });
  canvas(scene, 'bubble', 96, 96, (ctx) => {
    const gradient = ctx.createRadialGradient(48, 48, 30, 48, 48, 46);
    gradient.addColorStop(0, 'rgba(255,255,255,0)');
    gradient.addColorStop(0.75, 'rgba(255,255,255,0.18)');
    gradient.addColorStop(0.95, 'rgba(255,255,255,0.85)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(48, 48, 46, 0, Math.PI * 2);
    ctx.fill();
  });
  // A shell: bright head, fading tail. Drawn pointing right.
  canvas(scene, 'shell', 32, 10, (ctx) => {
    const gradient = ctx.createLinearGradient(0, 0, 32, 0);
    gradient.addColorStop(0, 'rgba(255,255,255,0)');
    gradient.addColorStop(0.7, 'rgba(255,255,255,0.75)');
    gradient.addColorStop(1, 'rgba(255,255,255,1)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(0, 5);
    ctx.lineTo(24, 1.5);
    ctx.quadraticCurveTo(32, 1.5, 32, 5);
    ctx.quadraticCurveTo(32, 8.5, 24, 8.5);
    ctx.closePath();
    ctx.fill();
  });
  // Muzzle flash: a four-pointed star, longer forward.
  canvas(scene, 'flash', 64, 40, (ctx) => {
    ctx.translate(14, 20);
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 40);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.5, 'rgba(255,255,255,0.6)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(48, 0);
    ctx.lineTo(6, 6);
    ctx.lineTo(0, 18);
    ctx.lineTo(-6, 6);
    ctx.lineTo(-12, 0);
    ctx.lineTo(-6, -6);
    ctx.lineTo(0, -18);
    ctx.lineTo(6, -6);
    ctx.closePath();
    ctx.fill();
  });
  canvas(scene, 'debris', 10, 6, (ctx) => {
    ctx.fillStyle = '#f2f2f2';
    ctx.fillRect(0, 0, 10, 6);
    ctx.fillStyle = '#9a9a9a';
    ctx.fillRect(0, 4, 10, 2);
  });
  canvas(scene, 'scorch', 128, 128, (ctx) => {
    const rand = seeded(7);
    for (let i = 0; i < 14; i++) {
      const x = 64 + (rand() - 0.5) * 50;
      const y = 64 + (rand() - 0.5) * 50;
      const r = 18 + rand() * 30;
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
      gradient.addColorStop(0, 'rgba(4,6,10,0.55)');
      gradient.addColorStop(1, 'rgba(4,6,10,0)');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  canvas(scene, 'tread', 6, 5, (ctx) => {
    ctx.fillStyle = 'rgba(2,4,8,0.55)';
    ctx.fillRect(0, 0, 6, 5);
  });
  canvas(scene, 'reticle', 48, 48, (ctx) => {
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(24, 24, 11, 0, Math.PI * 2);
    ctx.stroke();
    for (const [x1, y1, x2, y2] of [
      [24, 2, 24, 10],
      [24, 38, 24, 46],
      [2, 24, 10, 24],
      [38, 24, 46, 24],
    ]) {
      ctx.beginPath();
      ctx.moveTo(x1!, y1!);
      ctx.lineTo(x2!, y2!);
      ctx.stroke();
    }
    ctx.fillStyle = '#fff';
    ctx.fillRect(23, 23, 2, 2);
  });
  canvas(scene, 'marker', 24, 16, (ctx) => {
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(24, 0);
    ctx.lineTo(12, 14);
    ctx.closePath();
    ctx.fill();
  });

  drawTank(scene);
  drawPickups(scene);
  drawFloor(scene);
  canvas(scene, 'vignette', 800, 450, (ctx) => {
    const gradient = ctx.createRadialGradient(400, 225, 150, 400, 225, 470);
    gradient.addColorStop(0, 'rgba(0,0,0,0)');
    gradient.addColorStop(1, 'rgba(0,0,0,0.9)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 800, 450);
  });
}

function drawTank(scene: Phaser.Scene): void {
  // Two frames of tracks; alternating them while moving makes the treads roll.
  for (const frame of [0, 1]) {
    canvas(scene, `tracks-${frame}`, 56, 48, (ctx) => {
      ctx.translate(28, 24);
      for (const side of [-1, 1]) {
        const y = side * 15 - 5;
        ctx.fillStyle = '#10141c';
        roundRect(ctx, -25, y, 50, 10, 3);
        ctx.fill();
        for (let x = -24 + frame * 2.5; x < 24; x += 5) {
          ctx.fillStyle = '#3b4252';
          ctx.fillRect(x, y + 1.5, 2.6, 7);
        }
        ctx.strokeStyle = '#05070b';
        ctx.lineWidth = 1.5;
        roundRect(ctx, -25, y, 50, 10, 3);
        ctx.stroke();
      }
    });
  }

  canvas(scene, 'hull', 56, 48, (ctx) => {
    ctx.translate(28, 24);
    // Body with a chamfered nose.
    const body = new Path2D();
    body.moveTo(-21, -12);
    body.lineTo(15, -12);
    body.lineTo(22, -6);
    body.lineTo(22, 6);
    body.lineTo(15, 12);
    body.lineTo(-21, 12);
    body.closePath();
    const fill = ctx.createLinearGradient(0, -12, 0, 12);
    fill.addColorStop(0, '#ffffff');
    fill.addColorStop(0.5, '#e4e4e4');
    fill.addColorStop(1, '#a8a8a8');
    ctx.fillStyle = fill;
    ctx.fill(body);
    ctx.strokeStyle = '#5c5c5c';
    ctx.lineWidth = 1.5;
    ctx.stroke(body);
    // Glacis plate and side skirts.
    ctx.strokeStyle = 'rgba(80,80,80,0.8)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(12, -11);
    ctx.lineTo(12, 11);
    ctx.moveTo(-19, -8.5);
    ctx.lineTo(12, -8.5);
    ctx.moveTo(-19, 8.5);
    ctx.lineTo(12, 8.5);
    ctx.stroke();
    // Engine deck at the back.
    ctx.fillStyle = '#8c8c8c';
    ctx.fillRect(-19, -6.5, 8, 13);
    ctx.fillStyle = '#5a5a5a';
    for (let y = -5; y <= 4; y += 3) ctx.fillRect(-18, y, 6, 1.4);
    // Headlights.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(19, -5, 2, 2.5);
    ctx.fillRect(19, 2.5, 2, 2.5);
  });

  canvas(scene, 'turret', 52, 26, (ctx) => {
    ctx.translate(14, 13);
    // Barrel and muzzle brake.
    const barrel = ctx.createLinearGradient(0, -3.5, 0, 3.5);
    barrel.addColorStop(0, '#ffffff');
    barrel.addColorStop(1, '#9c9c9c');
    ctx.fillStyle = barrel;
    ctx.fillRect(6, -3.2, 26, 6.4);
    ctx.strokeStyle = '#555';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(6, -3.2, 26, 6.4);
    ctx.fillStyle = '#d0d0d0';
    ctx.fillRect(30, -4.8, 6, 9.6);
    ctx.strokeRect(30, -4.8, 6, 9.6);
    // Turret dome.
    const dome = ctx.createRadialGradient(-3, -4, 1, 0, 0, 12);
    dome.addColorStop(0, '#ffffff');
    dome.addColorStop(0.7, '#d6d6d6');
    dome.addColorStop(1, '#9a9a9a');
    ctx.fillStyle = dome;
    ctx.beginPath();
    ctx.moveTo(-11, -7);
    ctx.lineTo(4, -10);
    ctx.lineTo(10, -4);
    ctx.lineTo(10, 4);
    ctx.lineTo(4, 10);
    ctx.lineTo(-11, 7);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#555';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // Hatch.
    ctx.strokeStyle = 'rgba(70,70,70,0.9)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(-3, 0, 4, 0, Math.PI * 2);
    ctx.stroke();
  });
}

function drawPickups(scene: Phaser.Scene): void {
  const icon = (kind: PickupKind, draw: (ctx: Ctx) => void) =>
    canvas(scene, `pickup-${kind}`, 48, 48, (ctx) => {
      ctx.translate(24, 24);
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#fff';
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      draw(ctx);
    });

  icon('repair', (ctx) => {
    roundRect(ctx, -5, -15, 10, 30, 2.5);
    ctx.fill();
    roundRect(ctx, -15, -5, 30, 10, 2.5);
    ctx.fill();
  });
  icon('rapid', (ctx) => {
    ctx.lineWidth = 5;
    for (const x of [-9, 3]) {
      ctx.beginPath();
      ctx.moveTo(x - 4, -12);
      ctx.lineTo(x + 6, 0);
      ctx.lineTo(x - 4, 12);
      ctx.stroke();
    }
  });
  icon('shield', (ctx) => {
    ctx.beginPath();
    ctx.moveTo(0, -16);
    ctx.lineTo(13, -10);
    ctx.quadraticCurveTo(13, 8, 0, 16);
    ctx.quadraticCurveTo(-13, 8, -13, -10);
    ctx.closePath();
    ctx.fill();
  });
  icon('spread', (ctx) => {
    ctx.lineWidth = 4;
    for (const angle of [-0.45, 0, 0.45]) {
      ctx.beginPath();
      ctx.moveTo(-12, 0);
      ctx.lineTo(-12 + Math.cos(angle) * 26, Math.sin(angle) * 26);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-12 + Math.cos(angle) * 26, Math.sin(angle) * 26, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  // The pad itself: a hexagonal plate with an inner ring.
  canvas(scene, 'pad', 72, 72, (ctx) => {
    ctx.translate(36, 36);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    hexagon(ctx, 30);
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.stroke();
  });
}

function drawFloor(scene: Phaser.Scene): void {
  const { width, height, walls, spawns, pads } = ARENA_MAP;
  canvas(scene, 'floor', width, height, (ctx) => {
    const rand = seeded(42);
    ctx.fillStyle = '#0a111e';
    ctx.fillRect(0, 0, width, height);

    // Steel deck plates, each a slightly different shade.
    const tile = 100;
    for (let x = 0; x < width; x += tile) {
      for (let y = 0; y < height; y += tile) {
        const shade = 15 + Math.floor(rand() * 7);
        ctx.fillStyle = `rgb(${shade - 4},${shade + 3},${shade + 16})`;
        ctx.fillRect(x + 1, y + 1, tile - 2, tile - 2);
        ctx.fillStyle = 'rgba(120,160,220,0.05)';
        ctx.fillRect(x + 1, y + 1, tile - 2, 2);
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(x + 1, y + tile - 3, tile - 2, 2);
        ctx.fillStyle = 'rgba(150,180,230,0.12)';
        for (const [bx, by] of [
          [8, 8],
          [tile - 8, 8],
          [8, tile - 8],
          [tile - 8, tile - 8],
        ]) {
          ctx.beginPath();
          ctx.arc(x + bx!, y + by!, 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    // A finer grid on top, the arena's own measure.
    ctx.strokeStyle = 'rgba(80,120,190,0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 50; x < width; x += 100) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, height);
    }
    for (let y = 50; y < height; y += 100) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
    }
    ctx.stroke();
    // Grit.
    for (let i = 0; i < 5000; i++) {
      ctx.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.12)';
      ctx.fillRect(rand() * width, rand() * height, 1 + rand() * 2, 1 + rand() * 2);
    }
    // Floodlight pools.
    for (const [x, y, r] of [
      [400, 225, 380],
      [1200, 225, 380],
      [400, 675, 380],
      [1200, 675, 380],
      [800, 450, 300],
    ]) {
      const light = ctx.createRadialGradient(x!, y!, 0, x!, y!, r!);
      light.addColorStop(0, 'rgba(90,150,255,0.07)');
      light.addColorStop(1, 'rgba(90,150,255,0)');
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, width, height);
    }

    // Painted markings: centre lines and hazard zones at the spawns.
    ctx.strokeStyle = 'rgba(255,197,61,0.13)';
    ctx.lineWidth = 3;
    ctx.setLineDash([22, 18]);
    ctx.beginPath();
    ctx.moveTo(width / 2, 0);
    ctx.lineTo(width / 2, height);
    ctx.moveTo(0, height / 2);
    ctx.lineTo(width, height / 2);
    ctx.stroke();
    ctx.setLineDash([]);
    for (const spawn of spawns) {
      ctx.save();
      ctx.translate(spawn.x, spawn.y);
      ctx.beginPath();
      ctx.arc(0, 0, 34, 0, Math.PI * 2);
      ctx.clip();
      ctx.rotate(Math.PI / 4);
      for (let s = -60; s < 60; s += 14) {
        ctx.fillStyle = 'rgba(255,197,61,0.10)';
        ctx.fillRect(s, -60, 7, 120);
      }
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,197,61,0.22)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(spawn.x, spawn.y, 34, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Recessed sockets under the pickup pads.
    for (const pad of pads) {
      const socket = ctx.createRadialGradient(pad.x, pad.y, 4, pad.x, pad.y, 40);
      socket.addColorStop(0, 'rgba(0,0,0,0.6)');
      socket.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = socket;
      ctx.beginPath();
      ctx.arc(pad.x, pad.y, 40, 0, Math.PI * 2);
      ctx.fill();
    }

    // Walls: a drop shadow, a raised steel block, and a lit rim.
    for (const wall of walls) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.75)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetX = 7;
      ctx.shadowOffsetY = 10;
      ctx.fillStyle = '#16233a';
      ctx.fillRect(wall.x, wall.y, wall.w, wall.h);
      ctx.restore();

      const top = ctx.createLinearGradient(wall.x, wall.y, wall.x, wall.y + wall.h);
      top.addColorStop(0, '#2c3f60');
      top.addColorStop(1, '#1a2740');
      ctx.fillStyle = top;
      ctx.fillRect(wall.x + 3, wall.y + 3, wall.w - 6, wall.h - 6);
      // Plate seams along the long side.
      ctx.strokeStyle = 'rgba(5,10,20,0.6)';
      ctx.lineWidth = 1.5;
      const long = wall.w >= wall.h;
      const step = 40;
      ctx.beginPath();
      if (long) {
        for (let x = wall.x + step; x < wall.x + wall.w - 10; x += step) {
          ctx.moveTo(x, wall.y + 3);
          ctx.lineTo(x, wall.y + wall.h - 3);
        }
      } else {
        for (let y = wall.y + step; y < wall.y + wall.h - 10; y += step) {
          ctx.moveTo(wall.x + 3, y);
          ctx.lineTo(wall.x + wall.w - 3, y);
        }
      }
      ctx.stroke();

      ctx.save();
      ctx.shadowColor = 'rgba(80,190,255,0.9)';
      ctx.shadowBlur = 12;
      ctx.strokeStyle = 'rgba(170,225,255,0.85)';
      ctx.lineWidth = 2;
      ctx.strokeRect(wall.x + 1, wall.y + 1, wall.w - 2, wall.h - 2);
      ctx.restore();
    }

    // Arena boundary: a hazard band.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.rect(10, 10, width - 20, height - 20);
    ctx.clip('evenodd');
    ctx.fillStyle = '#111a2a';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(255,197,61,0.35)';
    for (let s = -height; s < width + height; s += 28) {
      ctx.beginPath();
      ctx.moveTo(s, 0);
      ctx.lineTo(s + 14, 0);
      ctx.lineTo(s + 14 - height, height);
      ctx.lineTo(s - height, height);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(170,225,255,0.6)';
    ctx.lineWidth = 2;
    ctx.strokeRect(10, 10, width - 20, height - 20);
  });
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function hexagon(ctx: Ctx, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i + Math.PI / 6;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}
