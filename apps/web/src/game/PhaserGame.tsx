import { GAME } from '@neon-arena/shared';
import Phaser from 'phaser';
import { useEffect, useRef } from 'react';
import { ArenaScene } from './ArenaScene';
import type { TouchInput } from './controls';
import type { BattleDriver } from './drivers';

interface PhaserGameProps {
  driver: BattleDriver;
  spectate?: boolean;
  /** The on-screen sticks, when the device has a touch screen. */
  touch?: TouchInput | null;
  className?: string;
}

/**
 * Mounts a Phaser game inside a React component.
 *
 * React owns the page and the HUD; Phaser owns this one canvas. They never share
 * state directly: both talk to the match driver. The effect creates the game when
 * the component appears and destroys it when it leaves, so navigating away always
 * frees the canvas, the render loop and the keyboard capture.
 */
export default function PhaserGame({ driver, spectate = false, touch = null, className = '' }: PhaserGameProps) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let game: Phaser.Game | null = null;
    let cancelled = false;
    const coarse = window.matchMedia('(pointer: coarse)').matches;

    const options = {
      spectate,
      reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      lowFx: coarse || (navigator.hardwareConcurrency ?? 8) <= 4,
      touch,
    };

    const start = () => {
      if (cancelled) return;
      game = new Phaser.Game({
        type: Phaser.AUTO,
        parent: host,
        width: GAME.ARENA_WIDTH,
        height: GAME.ARENA_HEIGHT,
        backgroundColor: '#070b14',
        banner: false,
        audio: { noAudio: true }, // sound effects are our own Web Audio synth (sfx.ts)
        scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
        // Touch goes through the on-screen sticks, not the canvas.
        input: { keyboard: !spectate, mouse: !spectate, touch: false },
        disableContextMenu: !spectate,
        render: { antialias: true, powerPreference: 'high-performance' },
        fps: { target: 60 },
        scene: new ArenaScene(driver, options),
      });
    };

    // Canvas text only uses a web font that has finished loading, so wait for it (briefly) first.
    const fontReady = document.fonts?.load('700 18px "Saira Variable"') ?? Promise.resolve();
    const giveUp = new Promise((resolve) => setTimeout(resolve, 1200));
    Promise.race([fontReady, giveUp]).then(start, start);

    return () => {
      cancelled = true;
      game?.destroy(true);
    };
  }, [driver, spectate, touch]);

  return <div ref={hostRef} className={`h-full w-full overflow-hidden ${className}`} />;
}
