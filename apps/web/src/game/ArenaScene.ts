import { ARENA_MAP, GAME, hasLineOfSight, TICK_MS, type PlayerState, type SimEvent } from '@neon-arena/shared';
import Phaser from 'phaser';
import type { TouchInput } from './controls';
import type { BattleDriver } from './drivers';
import { sfx, type SoundName } from './sfx';
import { BARREL_LENGTH, createTextures, PICKUP_COLORS, TURRET_ORIGIN_X } from './textures';

export interface ArenaSceneOptions {
  /** Watch only: no keyboard, mouse or touch is captured and nothing makes a sound. The landing page. */
  spectate: boolean;
  reducedMotion: boolean;
  /** Fewer particles and no tread marks, for phones. */
  lowFx: boolean;
  /** The on-screen sticks, on touch devices. */
  touch: TouchInput | null;
}

const ION = 0x36e2ff;
const DANGER = 0xff4766;
const SHIELD = PICKUP_COLORS.shield;
const WHITE = 0xffffff;
const FONT = '"Saira Variable", "Saira", ui-sans-serif, sans-serif';
const TURN_RATE = 10; // how quickly a hull swings round to face where it is driving, per second
const ASSIST_RANGE = 650;
const MAGNET_ANGLE = 0.14; // a touch aim this close to an enemy snaps onto it

interface TankView {
  color: number;
  shadow: Phaser.GameObjects.Image;
  glow: Phaser.GameObjects.Image;
  tracks: Phaser.GameObjects.Image;
  hull: Phaser.GameObjects.Image;
  turret: Phaser.GameObjects.Image;
  bubble: Phaser.GameObjects.Image;
  rapidRing: Phaser.GameObjects.Image;
  spreadRing: Phaser.GameObjects.Image;
  label: Phaser.GameObjects.Text | null;
  marker: Phaser.GameObjects.Image | null;
  heading: number;
  lastX: number;
  lastY: number;
  trackDistance: number;
  treadDistance: number;
  recoil: number;
  flashUntil: number;
  nextSmokeAt: number;
  wasAlive: boolean;
}

interface PadView {
  base: Phaser.GameObjects.Image;
  glow: Phaser.GameObjects.Image;
  icon: Phaser.GameObjects.Image;
}

interface ShellView {
  light: Phaser.GameObjects.Image;
  body: Phaser.GameObjects.Image;
}

/** A fixed set of objects handed out in turn, so effects never allocate during play. */
class Pool<T> {
  private next = 0;
  constructor(private readonly items: T[]) {}
  take(): T {
    const item = this.items[this.next]!;
    this.next = (this.next + 1) % this.items.length;
    return item;
  }
}

/**
 * Draws the match and reads the player's input. It contains no game rules:
 * inputs go into the match driver and whatever state comes back is drawn.
 */
export class ArenaScene extends Phaser.Scene {
  private keys?: Record<string, Phaser.Input.Keyboard.Key>;
  private readonly tanks = new Map<string, TankView>();
  private readonly shells = new Map<number, ShellView>();
  private shellPool: ShellView[] = [];
  private pads: PadView[] = [];
  private bars!: Phaser.GameObjects.Graphics;
  private trails!: Phaser.GameObjects.Graphics;
  private padArcs!: Phaser.GameObjects.Graphics;
  private decals!: Phaser.GameObjects.RenderTexture;
  private stamp!: Phaser.GameObjects.Image;
  private fade!: Phaser.GameObjects.Graphics;
  private reticle!: Phaser.GameObjects.Image;
  private hurt!: Phaser.GameObjects.Image;
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private fire!: Phaser.GameObjects.Particles.ParticleEmitter;
  private smoke!: Phaser.GameObjects.Particles.ParticleEmitter;
  private debris!: Phaser.GameObjects.Particles.ParticleEmitter;
  private flashes!: Pool<Phaser.GameObjects.Image>;
  private glows!: Pool<Phaser.GameObjects.Image>;
  private rings!: Pool<Phaser.GameObjects.Image>;
  private wrecks!: Pool<Phaser.GameObjects.Image>;
  private numbers!: Pool<Phaser.GameObjects.Text>;

  private aim = 0;
  private usingMouse = false;
  private lastFrameAt: number | null = null;
  private nextFadeAt = 0;
  private stopListening?: () => void;
  private readonly colorCache = new Map<string, number>();

  constructor(
    private readonly match: BattleDriver,
    private readonly options: ArenaSceneOptions,
  ) {
    super('arena');
  }

  create(): void {
    createTextures(this);
    const { width, height } = ARENA_MAP;
    const fx = !this.options.lowFx;

    this.add.image(0, 0, 'floor').setOrigin(0).setDepth(0);
    this.decals = this.add.renderTexture(0, 0, width, height).setOrigin(0).setDepth(1);
    this.stamp = this.make.image({ key: 'tread', add: false });
    this.fade = this.make.graphics({}, false).fillStyle(0x000000, 0.06).fillRect(0, 0, width, height);

    this.padArcs = this.add.graphics().setDepth(3.4);
    this.pads = ARENA_MAP.pads.map((pad) => {
      const color = PICKUP_COLORS[pad.kind];
      return {
        base: this.add.image(pad.x, pad.y, 'pad').setTint(color).setDepth(3).setScale(0.85),
        glow: this.add.image(pad.x, pad.y, 'glow').setTint(color).setBlendMode('ADD').setDepth(3.2).setScale(0.9),
        icon: this.add.image(pad.x, pad.y, `pickup-${pad.kind}`).setTint(color).setDepth(3.5).setScale(0.62),
      };
    });

    this.trails = this.add.graphics().setDepth(7).setBlendMode('ADD');
    this.bars = this.add.graphics().setDepth(20);

    this.sparks = this.add
      .particles(0, 0, 'spark', {
        speed: { min: 90, max: 300 },
        lifespan: { min: 160, max: 420 },
        scale: { start: 0.9, end: 0 },
        blendMode: 'ADD',
        emitting: false,
      })
      .setDepth(9);
    this.fire = this.add
      .particles(0, 0, 'glow', {
        speed: { min: 20, max: 170 },
        lifespan: { min: 300, max: 650 },
        scale: { start: 0.55, end: 0.05 },
        alpha: { start: 1, end: 0 },
        tint: [0xfff3c4, 0xffb347, 0xff6a2b, 0xff3d2e],
        blendMode: 'ADD',
        emitting: false,
      })
      .setDepth(9);
    this.smoke = this.add
      .particles(0, 0, 'smoke', {
        speed: { min: 10, max: 60 },
        lifespan: { min: 900, max: 1700 },
        scale: { start: 0.45, end: 1.7 },
        alpha: { start: 0.55, end: 0 },
        tint: [0x1a2232, 0x262f42, 0x10151f],
        rotate: { min: 0, max: 360 },
        emitting: false,
      })
      .setDepth(8.5);
    this.debris = this.add
      .particles(0, 0, 'debris', {
        speed: { min: 140, max: 380 },
        lifespan: { min: 450, max: 900 },
        rotate: { start: 0, end: 540 },
        scale: { start: 1, end: 0.5 },
        alpha: { start: 1, end: 0 },
        emitting: false,
      })
      .setDepth(8.8);

    const many = <T>(count: number, make: () => T) => new Pool(Array.from({ length: count }, make));
    this.flashes = many(fx ? 24 : 12, () => this.add.image(0, 0, 'flash').setBlendMode('ADD').setDepth(8).setVisible(false));
    this.glows = many(fx ? 24 : 10, () => this.add.image(0, 0, 'glow').setBlendMode('ADD').setDepth(2).setVisible(false));
    this.rings = many(16, () => this.add.image(0, 0, 'ring').setBlendMode('ADD').setDepth(9).setVisible(false));
    this.wrecks = many(GAME.ROOM_MAX_PLAYERS, () => this.add.image(0, 0, 'hull').setDepth(4.5).setVisible(false));
    this.numbers = many(14, () =>
      this.add
        .text(0, 0, '', { fontFamily: FONT, fontSize: '22px', fontStyle: '700', color: '#ffffff', stroke: '#05070c', strokeThickness: 5 })
        .setOrigin(0.5)
        .setDepth(22)
        .setVisible(false),
    );

    this.add.image(width / 2, height / 2, 'vignette').setDisplaySize(width, height).setDepth(30).setAlpha(0.75);
    this.hurt = this.add.image(width / 2, height / 2, 'vignette').setDisplaySize(width, height).setDepth(31).setTint(DANGER).setAlpha(0);
    this.reticle = this.add.image(0, 0, 'reticle').setTint(ION).setDepth(40).setVisible(false);

    if (!this.options.spectate) {
      if (this.input.keyboard) {
        // addKeys also stops these keys from scrolling the page while the arena is open.
        this.keys = this.input.keyboard.addKeys('W,A,S,D,UP,DOWN,LEFT,RIGHT,SPACE') as Record<string, Phaser.Input.Keyboard.Key>;
        this.input.keyboard.on('keydown', () => {
          sfx.unlock();
          if (this.options.touch) this.options.touch.active = false;
        });
      }
      this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
        if (pointer.wasTouch) return;
        this.usingMouse = true;
        if (this.options.touch) this.options.touch.active = false;
      });
      this.input.on('pointerdown', () => sfx.unlock());
      this.input.setDefaultCursor('none');
    }

    this.stopListening = this.match.onEvent((event) => this.onSimEvent(event));
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.stopListening?.());
    this.events.once(Phaser.Scenes.Events.DESTROY, () => this.stopListening?.());
  }

  update(): void {
    // Measure real elapsed time ourselves. Phaser's own delta is smoothed and capped for
    // animation, which would let the match clock drift away from wall-clock time on a slow device.
    const now = performance.now();
    const elapsed = this.lastFrameAt === null ? 0 : now - this.lastFrameAt;
    this.lastFrameAt = now;

    if (!this.options.spectate) this.match.setLocalInput(this.readInput(now));
    this.match.update(elapsed);
    this.draw(elapsed / 1000, now);
  }

  /* ---------------- input ---------------- */

  private readInput(now: number) {
    const keys = this.keys;
    let up = !!keys && (keys.W!.isDown || keys.UP!.isDown);
    let down = !!keys && (keys.S!.isDown || keys.DOWN!.isDown);
    let left = !!keys && (keys.A!.isDown || keys.LEFT!.isDown);
    let right = !!keys && (keys.D!.isDown || keys.RIGHT!.isDown);
    let fire = !!keys && keys.SPACE!.isDown;
    const me = this.match.localPlayer;
    const touch = this.options.touch;

    if (touch?.active) {
      up ||= touch.moveY < -0.35;
      down ||= touch.moveY > 0.35;
      left ||= touch.moveX < -0.35;
      right ||= touch.moveX > 0.35;
      const moving = Math.hypot(touch.moveX, touch.moveY) > 0.35;
      if (touch.aim !== null) {
        this.aim = me ? this.magnetise(me, touch.aim) : touch.aim;
        fire ||= touch.firing;
      } else if (now < touch.assistUntil && me) {
        const target = this.nearestVisibleEnemy(me);
        if (target) this.aim = Math.atan2(target.y - me.y, target.x - me.x);
        fire = true;
      } else if (moving) {
        // No aim stick: the gun follows the direction of travel.
        this.aim = Math.atan2(touch.moveY, touch.moveX);
      }
    } else if (me && this.usingMouse) {
      const pointer = this.input.activePointer;
      this.aim = Math.atan2(pointer.worldY - me.y, pointer.worldX - me.x);
      if (pointer.isDown && pointer.leftButtonDown()) fire = true;
    }

    return { up, down, left, right, aim: this.aim, fire };
  }

  private nearestVisibleEnemy(me: PlayerState): PlayerState | null {
    let best: PlayerState | null = null;
    let bestDistance = ASSIST_RANGE;
    for (const other of this.match.world.players.values()) {
      if (other.id === me.id || !other.alive) continue;
      const distance = Math.hypot(other.x - me.x, other.y - me.y);
      if (distance < bestDistance && hasLineOfSight(ARENA_MAP, me.x, me.y, other.x, other.y)) {
        best = other;
        bestDistance = distance;
      }
    }
    return best;
  }

  /** Thumb aim is coarse; pull it onto an enemy when it is nearly pointing at one. */
  private magnetise(me: PlayerState, angle: number): number {
    let best = angle;
    let bestOff = MAGNET_ANGLE;
    for (const other of this.match.world.players.values()) {
      if (other.id === me.id || !other.alive) continue;
      const distance = Math.hypot(other.x - me.x, other.y - me.y);
      if (distance > ASSIST_RANGE) continue;
      const toward = Math.atan2(other.y - me.y, other.x - me.x);
      const off = Math.abs(Phaser.Math.Angle.Wrap(toward - angle));
      if (off < bestOff && hasLineOfSight(ARENA_MAP, me.x, me.y, other.x, other.y)) {
        best = toward;
        bestOff = off;
      }
    }
    return best;
  }

  /* ---------------- drawing ---------------- */

  private draw(dt: number, now: number): void {
    const { world, alpha, previous, localId } = this.match;
    const behind = ((1 - alpha) * TICK_MS) / 1000; // seconds the drawn frame lags the newest tick
    this.bars.clear();
    this.trails.clear();
    this.padArcs.clear();

    // Shells.
    const seen = new Set<number>();
    for (const projectile of world.projectiles) {
      seen.add(projectile.id);
      let view = this.shells.get(projectile.id);
      if (!view) {
        view = this.shellPool.pop() ?? {
          light: this.add.image(0, 0, 'glow').setBlendMode('ADD').setDepth(2).setScale(0.75).setAlpha(0.45),
          body: this.add.image(0, 0, 'shell').setBlendMode('ADD').setDepth(7.5).setOrigin(0.85, 0.5),
        };
        const color = this.colorOf(world.players.get(projectile.ownerId)?.color ?? '#ffffff');
        view.light.setTint(color).setVisible(true);
        view.body.setTint(color).setVisible(true);
        this.shells.set(projectile.id, view);
      }
      const x = projectile.x - projectile.vx * behind;
      const y = projectile.y - projectile.vy * behind;
      const angle = Math.atan2(projectile.vy, projectile.vx);
      view.body.setPosition(x, y).setRotation(angle);
      view.light.setPosition(x, y);
      this.trails.lineStyle(3, view.body.tintTopLeft, 0.35);
      this.trails.lineBetween(x - projectile.vx * 0.06, y - projectile.vy * 0.06, x, y);
    }
    for (const [id, view] of this.shells) {
      if (seen.has(id)) continue;
      view.light.setVisible(false);
      view.body.setVisible(false);
      this.shellPool.push(view);
      this.shells.delete(id);
    }

    // Pickup pads.
    const pulse = 0.5 + 0.5 * Math.sin(now / 260);
    ARENA_MAP.pads.forEach((pad, index) => {
      const view = this.pads[index]!;
      const readyAt = world.pickupReadyAt[index] ?? 0;
      const ready = readyAt <= world.time;
      view.base.setRotation(view.base.rotation + dt * (ready ? 0.6 : 0.15)).setAlpha(ready ? 0.85 : 0.22);
      view.glow.setVisible(ready).setAlpha(0.25 + 0.2 * pulse).setScale(0.8 + 0.15 * pulse);
      view.icon.setVisible(ready).setY(pad.y - 3 + Math.sin(now / 320 + index) * 3);
      if (!ready) {
        const total = GAME.PICKUP_RESPAWN_MS[pad.kind];
        const done = 1 - Math.min(1, (readyAt - world.time) / total);
        this.padArcs.lineStyle(3, PICKUP_COLORS[pad.kind], 0.7);
        this.padArcs.beginPath();
        this.padArcs.arc(pad.x, pad.y, 20, -Math.PI / 2, -Math.PI / 2 + done * Math.PI * 2);
        this.padArcs.strokePath();
      }
    });

    // Tanks.
    const present = new Set<string>();
    for (const player of world.players.values()) {
      present.add(player.id);
      const view = this.tankFor(player);
      if (!player.alive) {
        if (view.wasAlive) this.setTankVisible(view, false);
        view.wasAlive = false;
        continue;
      }

      // Blend between the last two ticks so 30 simulation steps a second look smooth at 60+ frames.
      const last = previous.get(player.id);
      const jumped = !last || Math.hypot(player.x - last.x, player.y - last.y) > 120; // respawn: do not slide
      const x = jumped ? player.x : last.x + (player.x - last.x) * alpha;
      const y = jumped ? player.y : last.y + (player.y - last.y) * alpha;
      if (!view.wasAlive) {
        view.lastX = x;
        view.lastY = y;
        this.setTankVisible(view, true);
      }
      view.wasAlive = true;
      this.placeTank(view, player, x, y, dt, now, player.id === localId);
    }
    for (const [id, view] of this.tanks) {
      if (present.has(id)) continue;
      for (const part of this.partsOf(view)) part.destroy();
      view.label?.destroy();
      view.marker?.destroy();
      this.tanks.delete(id);
    }

    // The local player's aim, the reticle and the low-health warning.
    const me = this.match.localPlayer;
    const touchMode = !!this.options.touch?.active;
    if (!this.options.spectate && me?.alive) {
      const view = this.tanks.get(me.id)!;
      const showLine = touchMode ? this.options.touch!.aim !== null : this.usingMouse;
      if (showLine) {
        const sx = view.turret.x + Math.cos(this.aim) * BARREL_LENGTH;
        const sy = view.turret.y + Math.sin(this.aim) * BARREL_LENGTH;
        for (let d = 10; d < 190; d += 16) {
          this.trails.fillStyle(ION, 0.22 * (1 - d / 190));
          this.trails.fillCircle(sx + Math.cos(this.aim) * d, sy + Math.sin(this.aim) * d, 2);
        }
      }
    }
    if (!this.options.spectate && !touchMode && this.usingMouse) {
      const pointer = this.input.activePointer;
      this.reticle.setVisible(true).setPosition(pointer.worldX, pointer.worldY);
      this.reticle.setScale(Phaser.Math.Linear(this.reticle.scale, 1, Math.min(1, dt * 12)));
    } else {
      this.reticle.setVisible(false);
    }
    if (!this.options.spectate && me?.alive && me.hp <= 25) {
      this.hurt.setAlpha(Math.max(this.hurt.alpha * 0.9, 0.18 + 0.14 * Math.sin(now / 180)));
    } else if (this.hurt.alpha > 0) {
      this.hurt.setAlpha(Math.max(0, this.hurt.alpha - dt * 1.6));
    }

    // Old tread marks and scorch marks fade into the floor.
    if (now >= this.nextFadeAt) {
      this.decals.erase(this.fade);
      this.nextFadeAt = now + 450;
    }
  }

  private placeTank(view: TankView, player: PlayerState, x: number, y: number, dt: number, now: number, isMe: boolean): void {
    const moved = Math.hypot(x - view.lastX, y - view.lastY);
    if (moved > 0.4) {
      // The hull swings round to face the way it is driving; the turret aims on its own.
      const target = Math.atan2(y - view.lastY, x - view.lastX);
      let diff = Phaser.Math.Angle.Wrap(target - view.heading);
      // A tank reversing does not spin round: it drives backwards.
      if (Math.abs(diff) > Math.PI * 0.6) diff = Phaser.Math.Angle.Wrap(diff + Math.PI);
      view.heading += diff * Math.min(1, dt * TURN_RATE);
      view.trackDistance += moved;
      if (view.trackDistance > 4) {
        view.trackDistance = 0;
        view.tracks.setTexture(view.tracks.texture.key === 'tracks-0' ? 'tracks-1' : 'tracks-0');
      }
      view.treadDistance += moved;
      if (view.treadDistance > 10 && !this.options.lowFx) {
        view.treadDistance = 0;
        this.stampTreads(x, y, view.heading);
      }
    }
    view.lastX = x;
    view.lastY = y;
    view.recoil = Math.max(0, view.recoil - dt * 9);

    const protectedNow = player.protectedUntil > this.match.world.time;
    const opacity = protectedNow ? (Math.floor(now / 110) % 2 === 0 ? 0.4 : 0.9) : 1;
    const flash = now < view.flashUntil;

    view.shadow.setPosition(x + 4, y + 6).setRotation(view.heading);
    view.glow.setPosition(x, y).setAlpha((isMe ? 0.32 : 0.22) * opacity);
    view.tracks.setPosition(x, y).setRotation(view.heading).setAlpha(opacity);
    view.hull.setPosition(x, y).setRotation(view.heading).setAlpha(opacity);
    const kick = view.recoil * 5;
    view.turret
      .setPosition(x - Math.cos(player.aim) * kick, y - Math.sin(player.aim) * kick)
      .setRotation(player.aim)
      .setAlpha(opacity);
    if (flash) {
      view.hull.setTintFill(WHITE);
      view.turret.setTintFill(WHITE);
    } else if (view.hull.tintFill) {
      view.hull.setTint(view.color);
      view.turret.setTint(lighten(view.color));
    }

    const shielded = player.shield > 0;
    view.bubble.setVisible(shielded);
    if (shielded) view.bubble.setPosition(x, y).setAlpha(0.55 + 0.25 * Math.sin(now / 90)).setRotation(now / 600);
    const world = this.match.world;
    const rapid = player.rapidUntil > world.time;
    const spread = player.spreadUntil > world.time;
    view.rapidRing.setVisible(rapid);
    view.spreadRing.setVisible(spread);
    if (rapid) view.rapidRing.setPosition(x, y).setScale(0.38 + 0.03 * Math.sin(now / 70)).setAlpha(0.7);
    if (spread) view.spreadRing.setPosition(x, y).setScale(0.46 + 0.03 * Math.sin(now / 90)).setAlpha(0.7);

    // Damaged tanks smoke.
    if (player.hp <= 50 && now >= view.nextSmokeAt) {
      this.smoke.emitParticleAt(x - Math.cos(view.heading) * 14, y - Math.sin(view.heading) * 14, 1);
      view.nextSmokeAt = now + (player.hp <= 25 ? 90 : 220);
    }

    // Health and shield bars.
    const barWidth = 48;
    const bx = x - barWidth / 2;
    const by = y + 30;
    this.bars.fillStyle(0x05070c, 0.75).fillRect(bx - 1, by - 1, barWidth + 2, 7);
    const hpColor = player.hp <= 25 ? DANGER : isMe ? ION : view.color;
    this.bars.fillStyle(hpColor, opacity).fillRect(bx, by, barWidth * (player.hp / GAME.PLAYER_MAX_HP), 5);
    this.bars.fillStyle(0x05070c, 0.9);
    for (let i = 1; i < 4; i++) this.bars.fillRect(bx + (barWidth / 4) * i - 0.5, by, 1, 5);
    if (shielded) {
      this.bars.fillStyle(SHIELD, 1).fillRect(bx, by - 4, barWidth * Math.min(1, player.shield / GAME.SHIELD_POINTS), 2.5);
    }

    if (view.label) view.label.setPosition(x, y - 36).setAlpha(opacity);
    if (view.marker) view.marker.setPosition(x, y - 40 + Math.sin(now / 200) * 3);
  }

  private stampTreads(x: number, y: number, heading: number): void {
    const px = -Math.sin(heading) * 15;
    const py = Math.cos(heading) * 15;
    this.stamp.setRotation(heading);
    this.decals.draw(this.stamp, x + px, y + py);
    this.decals.draw(this.stamp, x - px, y - py);
  }

  private tankFor(player: PlayerState): TankView {
    let view = this.tanks.get(player.id);
    if (view) return view;
    const color = this.colorOf(player.color);
    const isMe = player.id === this.match.localId;
    const at = (key: string, depth: number) => this.add.image(player.x, player.y, key).setDepth(depth);
    view = {
      color,
      shadow: at('shadow', 4).setScale(1.1, 0.9),
      glow: at('glow', 4.2).setTint(color).setBlendMode('ADD').setScale(isMe ? 0.95 : 0.8),
      tracks: at('tracks-0', 5),
      hull: at('hull', 5.2).setTint(color),
      turret: at('turret', 6).setTint(lighten(color)).setOrigin(TURRET_ORIGIN_X, 0.5),
      bubble: at('bubble', 6.5).setTint(SHIELD).setBlendMode('ADD').setScale(0.72).setVisible(false),
      rapidRing: at('pad', 4.3).setTint(PICKUP_COLORS.rapid).setBlendMode('ADD').setVisible(false),
      spreadRing: at('pad', 4.3).setTint(PICKUP_COLORS.spread).setBlendMode('ADD').setVisible(false),
      label: isMe
        ? null
        : this.add
            .text(player.x, player.y, player.name, {
              fontFamily: FONT,
              fontSize: '15px',
              fontStyle: '600',
              color: '#e8eefc',
              stroke: '#05070c',
              strokeThickness: 4,
            })
            .setOrigin(0.5)
            .setDepth(21),
      marker: isMe && !this.options.spectate ? at('marker', 21).setTint(ION).setScale(0.8) : null,
      heading: 0,
      lastX: player.x,
      lastY: player.y,
      trackDistance: 0,
      treadDistance: 0,
      recoil: 0,
      flashUntil: 0,
      nextSmokeAt: 0,
      wasAlive: player.alive,
    };
    // Start facing the centre of the arena rather than all pointing right.
    view.heading = Math.atan2(ARENA_MAP.height / 2 - player.y, ARENA_MAP.width / 2 - player.x);
    if (!player.alive) this.setTankVisible(view, false);
    this.tanks.set(player.id, view);
    return view;
  }

  private partsOf(view: TankView): Phaser.GameObjects.Image[] {
    return [view.shadow, view.glow, view.tracks, view.hull, view.turret, view.bubble, view.rapidRing, view.spreadRing];
  }

  private setTankVisible(view: TankView, visible: boolean): void {
    for (const part of [view.shadow, view.glow, view.tracks, view.hull, view.turret]) part.setVisible(visible);
    if (!visible) {
      view.bubble.setVisible(false);
      view.rapidRing.setVisible(false);
      view.spreadRing.setVisible(false);
    }
    view.label?.setVisible(visible);
    view.marker?.setVisible(visible);
  }

  /* ---------------- effects ---------------- */

  private onSimEvent(event: SimEvent): void {
    const world = this.match.world;
    const localId = this.match.localId;
    const quiet = this.options.reducedMotion;
    const fx = !this.options.lowFx;

    switch (event.type) {
      case 'fired': {
        const view = this.tanks.get(event.ownerId);
        const owner = world.players.get(event.ownerId);
        if (!view || !owner) break;
        const angle = owner.aim;
        const mx = view.turret.x + Math.cos(angle) * BARREL_LENGTH;
        const my = view.turret.y + Math.sin(angle) * BARREL_LENGTH;
        view.recoil = 1;
        const flash = this.flashes.take();
        flash.setPosition(mx, my).setRotation(angle).setTint(lighten(view.color)).setScale(0.7 + Math.random() * 0.3).setAlpha(1).setVisible(true);
        this.tweens.add({ targets: flash, alpha: 0, scale: 0.4, duration: 90, onComplete: () => flash.setVisible(false) });
        this.light(mx, my, view.color, 0.9, 120);
        if (fx) {
          this.sparks.setParticleTint(lighten(view.color));
          this.sparks.explode(3, mx, my);
        }
        this.playSound(event.ownerId === localId ? 'shot' : 'shotFar', mx, my);
        break;
      }
      case 'hit': {
        const shooter = world.players.get(event.byId);
        const color = this.colorOf(shooter?.color ?? '#ffffff');
        const target = this.tanks.get(event.targetId);
        const absorbed = event.shield > 0 || (target?.bubble.visible ?? false);
        this.sparks.setParticleTint(absorbed ? SHIELD : color);
        this.sparks.explode(fx ? 12 : 6, event.x, event.y);
        if (target) target.flashUntil = performance.now() + 70;
        if (absorbed) this.ring(event.x, event.y, SHIELD, 0.25, 0.6, 220);
        if (event.byId === localId) {
          this.damageNumber(event.x, event.y - 24, absorbed ? 'Shield' : `${GAME.PROJECTILE_DAMAGE}`, absorbed ? '#59b6ff' : '#ffc53d');
          this.reticle.setScale(1.6);
          this.playSound('hitMarker', event.x, event.y);
        }
        if (event.targetId === localId) {
          this.playSound(absorbed ? 'shieldHit' : 'hurt', event.x, event.y);
          if (!absorbed) {
            this.hurt.setAlpha(Math.max(this.hurt.alpha, 0.55));
            if (!quiet) this.cameras.main.shake(120, 0.004);
          }
        } else if (absorbed) {
          this.playSound('shieldHit', event.x, event.y);
        }
        break;
      }
      case 'eliminated': {
        const victim = world.players.get(event.victimId);
        const color = this.colorOf(victim?.color ?? '#ffffff');
        const view = this.tanks.get(event.victimId);
        this.fire.explode(fx ? 26 : 12, event.x, event.y);
        this.smoke.explode(fx ? 14 : 6, event.x, event.y);
        this.debris.setParticleTint(color);
        this.debris.explode(fx ? 16 : 8, event.x, event.y);
        this.sparks.setParticleTint(0xffd27a);
        this.sparks.explode(fx ? 20 : 8, event.x, event.y);
        this.ring(event.x, event.y, WHITE, 0.15, 1.6, 420);
        this.ring(event.x, event.y, color, 0.1, 1.1, 520);
        this.light(event.x, event.y, 0xffb347, 2.6, 420);
        const scorch = this.make.image({ key: 'scorch', add: false }).setRotation(Math.random() * Math.PI * 2);
        this.decals.draw(scorch, event.x, event.y);
        scorch.destroy();
        if (view) {
          const wreck = this.wrecks.take();
          wreck.setPosition(event.x, event.y).setRotation(view.heading).setTint(0x2a2f3a).setAlpha(0.9).setVisible(true);
          this.tweens.add({ targets: wreck, alpha: 0, delay: 1200, duration: 1600, onComplete: () => wreck.setVisible(false) });
        }
        const involved = event.victimId === localId || event.killerId === localId;
        this.playSound(involved ? 'explode' : 'explodeFar', event.x, event.y);
        if (!quiet && !this.options.spectate) this.cameras.main.shake(involved ? 260 : 140, involved ? 0.009 : 0.003);
        break;
      }
      case 'respawned': {
        const player = world.players.get(event.id);
        const color = this.colorOf(player?.color ?? '#ffffff');
        this.ring(event.x, event.y, color, 1.4, 0.2, 380);
        this.light(event.x, event.y, color, 1.8, 400);
        if (event.id === localId) this.playSound('respawn', event.x, event.y);
        break;
      }
      case 'pickup': {
        const color = PICKUP_COLORS[event.kind];
        this.ring(event.x, event.y, color, 0.2, 1.2, 380);
        this.light(event.x, event.y, color, 1.6, 350);
        this.sparks.setParticleTint(color);
        this.sparks.explode(fx ? 18 : 8, event.x, event.y);
        if (event.id === localId) this.playSound('pickup', event.x, event.y);
        break;
      }
      case 'wall': {
        if (!fx) break;
        this.sparks.setParticleTint(0xbfe6ff);
        this.sparks.explode(4, event.x, event.y);
        break;
      }
    }
  }

  private ring(x: number, y: number, color: number, from: number, to: number, duration: number): void {
    const ring = this.rings.take();
    ring.setPosition(x, y).setTint(color).setScale(from).setAlpha(1).setVisible(true);
    this.tweens.add({ targets: ring, scale: to, alpha: 0, duration, ease: 'Cubic.easeOut', onComplete: () => ring.setVisible(false) });
  }

  private light(x: number, y: number, color: number, scale: number, duration: number): void {
    const light = this.glows.take();
    light.setPosition(x, y).setTint(color).setScale(scale).setAlpha(0.6).setVisible(true);
    this.tweens.add({ targets: light, alpha: 0, duration, onComplete: () => light.setVisible(false) });
  }

  private damageNumber(x: number, y: number, text: string, color: string): void {
    const label = this.numbers.take();
    this.tweens.killTweensOf(label);
    label.setText(text).setColor(color).setPosition(x + (Math.random() - 0.5) * 16, y).setAlpha(1).setScale(1.25).setVisible(true);
    this.tweens.add({
      targets: label,
      y: y - 34,
      alpha: 0,
      scale: 0.9,
      duration: 700,
      ease: 'Cubic.easeOut',
      onComplete: () => label.setVisible(false),
    });
  }

  /** Pans with the position on screen, and fades with distance from the local player. */
  private playSound(name: SoundName, x: number, y: number): void {
    if (this.options.spectate) return;
    const me = this.match.localPlayer;
    const distance = me ? Math.hypot(x - me.x, y - me.y) : 0;
    const volume = name === 'shot' || name === 'hitMarker' || name === 'hurt' ? 1 : Math.max(0.25, 1 - distance / 1400);
    sfx.play(name, { pan: ((x / ARENA_MAP.width) * 2 - 1) * 0.7, volume });
  }

  private colorOf(hex: string): number {
    let value = this.colorCache.get(hex);
    if (value === undefined) {
      value = Phaser.Display.Color.HexStringToColor(hex).color;
      this.colorCache.set(hex, value);
    }
    return value;
  }
}

/** A lighter shade of a colour, for turrets and muzzle flashes. */
function lighten(color: number): number {
  const c = Phaser.Display.Color.IntegerToColor(color);
  return Phaser.Display.Color.GetColor(
    Math.round(c.red + (255 - c.red) * 0.35),
    Math.round(c.green + (255 - c.green) * 0.35),
    Math.round(c.blue + (255 - c.blue) * 0.35),
  );
}
