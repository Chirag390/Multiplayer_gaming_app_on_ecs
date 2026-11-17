/**
 * The on-screen twin sticks write here; the scene reads it every frame.
 * A plain object, not React state: it changes sixty times a second and nothing
 * needs to re-render because of it.
 */
export class TouchInput {
  /** True once the player has touched the screen; keyboard and mouse are ignored after that until they are used again. */
  active = false;
  /** Left stick, each axis -1..1. */
  moveX = 0;
  moveY = 0;
  /** Right stick angle in radians, or null while the right thumb is up. */
  aim: number | null = null;
  /** The right stick is pushed past its dead zone: keep firing. */
  firing = false;
  /** A quick tap on the right side fires at the nearest enemy until this time (performance.now()). */
  assistUntil = 0;

  /** A thumb went down: the sticks are in charge until the keyboard or mouse is used. */
  touched(): void {
    this.active = true;
  }

  /** Left stick, each axis -1..1 (0 inside the dead zone). */
  steer(x: number, y: number): void {
    this.moveX = x;
    this.moveY = y;
  }

  /** Right stick pushed past its dead zone: aim this way and keep firing. */
  point(angle: number): void {
    this.aim = angle;
    this.firing = true;
  }

  /** Right thumb lifted. A tap (lifted without moving) fires once at the nearest enemy. */
  release(tapped: boolean): void {
    this.aim = null;
    this.firing = false;
    if (tapped) this.assistUntil = performance.now() + 160;
  }

  reset(): void {
    this.moveX = 0;
    this.moveY = 0;
    this.aim = null;
    this.firing = false;
    this.assistUntil = 0;
  }
}
