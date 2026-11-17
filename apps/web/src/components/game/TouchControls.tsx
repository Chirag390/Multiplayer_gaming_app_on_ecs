import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { TouchInput } from '../../game/controls';
import { sfx } from '../../game/sfx';

const RADIUS = 58; // how far the knob can travel from where the thumb landed
const DEAD_ZONE = 14;
const TAP_MS = 220;

interface Stick {
  pointerId: number | null;
  originX: number;
  originY: number;
  startedAt: number;
  travelled: number;
}

/**
 * Twin floating sticks. Wherever the left thumb lands becomes the movement stick;
 * wherever the right thumb lands becomes the aim stick, which fires while pushed.
 * A quick tap on the right fires at the nearest enemy in sight.
 *
 * The knobs are moved by writing styles directly: they change every frame, and a
 * React re-render per frame would cost more than the game itself on a phone.
 */
export function TouchControls({ input }: { input: TouchInput }) {
  const left = useRef<Stick>({ pointerId: null, originX: 0, originY: 0, startedAt: 0, travelled: 0 });
  const right = useRef<Stick>({ pointerId: null, originX: 0, originY: 0, startedAt: 0, travelled: 0 });
  const leftBase = useRef<HTMLDivElement>(null);
  const leftKnob = useRef<HTMLDivElement>(null);
  const rightBase = useRef<HTMLDivElement>(null);
  const rightKnob = useRef<HTMLDivElement>(null);

  useEffect(() => () => input.reset(), [input]);

  function show(base: HTMLDivElement | null, x: number, y: number) {
    if (!base) return;
    base.style.transform = `translate(${x - RADIUS}px, ${y - RADIUS}px)`;
    base.dataset.active = 'true';
  }
  function knob(el: HTMLDivElement | null, dx: number, dy: number) {
    if (el) el.style.transform = `translate(${dx}px, ${dy}px)`;
  }
  function rest(base: HTMLDivElement | null, knobEl: HTMLDivElement | null) {
    if (base) base.dataset.active = 'false';
    knob(knobEl, 0, 0);
  }

  function onDown(event: ReactPointerEvent<HTMLDivElement>) {
    input.touched();
    sfx.unlock();
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    const stick = x < bounds.width / 2 ? left.current : right.current;
    if (stick.pointerId !== null) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    stick.pointerId = event.pointerId;
    stick.originX = x;
    stick.originY = y;
    stick.startedAt = performance.now();
    stick.travelled = 0;
    if (stick === left.current) show(leftBase.current, x, y);
    else show(rightBase.current, x, y);
  }

  function onMove(event: ReactPointerEvent<HTMLDivElement>) {
    const stick = event.pointerId === left.current.pointerId ? left.current : event.pointerId === right.current.pointerId ? right.current : null;
    if (!stick) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    let dx = event.clientX - bounds.left - stick.originX;
    let dy = event.clientY - bounds.top - stick.originY;
    const length = Math.hypot(dx, dy);
    stick.travelled = Math.max(stick.travelled, length);
    if (length > RADIUS) {
      dx = (dx / length) * RADIUS;
      dy = (dy / length) * RADIUS;
    }
    if (stick === left.current) {
      knob(leftKnob.current, dx, dy);
      if (length < DEAD_ZONE) {
        input.steer(0, 0);
      } else {
        // A comfortable push counts as held down: scale the larger axis up to 1.
        const x = dx / RADIUS;
        const y = dy / RADIUS;
        const boost = Math.min(1 / Math.max(Math.abs(x), Math.abs(y)), 2.2);
        input.steer(x * boost, y * boost);
      }
    } else {
      knob(rightKnob.current, dx, dy);
      if (length >= DEAD_ZONE) input.point(Math.atan2(dy, dx));
    }
  }

  function onUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerId === left.current.pointerId) {
      left.current.pointerId = null;
      input.steer(0, 0);
      rest(leftBase.current, leftKnob.current);
    } else if (event.pointerId === right.current.pointerId) {
      const stick = right.current;
      stick.pointerId = null;
      input.release(performance.now() - stick.startedAt < TAP_MS && stick.travelled < DEAD_ZONE);
      rest(rightBase.current, rightKnob.current);
    }
  }

  const base =
    'pointer-events-none absolute top-0 left-0 size-[116px] rounded-full border-2 border-white/20 bg-white/[0.04] opacity-0 transition-opacity duration-100 data-[active=true]:opacity-100';
  const knobClass = 'absolute top-[33px] left-[33px] size-[50px] rounded-full';

  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 z-10 touch-none select-none"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onContextMenu={(event) => event.preventDefault()}
    >
      {/* Resting hints where the thumbs usually go. */}
      <div className="pointer-events-none absolute bottom-[12%] left-[7%] size-24 rounded-full border border-white/10" />
      <div className="pointer-events-none absolute right-[7%] bottom-[12%] size-24 rounded-full border border-danger/25" />

      <div ref={leftBase} className={base} data-active="false">
        <div ref={leftKnob} className={`${knobClass} bg-ion/70 shadow-[0_0_20px_rgb(54_226_255/0.6)]`} />
      </div>
      <div ref={rightBase} className={`${base} border-danger/40`} data-active="false">
        <div ref={rightKnob} className={`${knobClass} bg-danger/75 shadow-[0_0_20px_rgb(255_71_102/0.6)]`} />
      </div>
    </div>
  );
}
