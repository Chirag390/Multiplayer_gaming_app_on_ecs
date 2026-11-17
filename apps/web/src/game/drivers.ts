import type { InputFrame, PlayerState, SimEvent, World } from '@neon-arena/shared';
import type { HudState } from './hud';

/**
 * What the scene and the HUD need from "the thing running the match". Two drivers
 * satisfy it:
 *
 *   LocalMatch  runs the simulation in this browser against bots (practice, no server).
 *   NetMatch    sends inputs to the game server and shows the state it sends back.
 *
 * The scene and the HUD are written against this interface only, which is why
 * moving the game onto a server changed no drawing code.
 */
export interface BattleDriver {
  readonly localId: string | null;
  readonly world: World;
  /** Player positions one tick ago, for drawing between ticks. Empty when `world` is already blended. */
  readonly previous: Map<string, { x: number; y: number }>;
  readonly localPlayer: PlayerState | null;
  /** How far the renderer is between the previous tick (0) and the current one (1). */
  alpha: number;
  setLocalInput(input: Omit<InputFrame, 'seq'>): void;
  /** Called every frame with the real time elapsed since the last frame. */
  update(deltaMs: number): void;
  subscribe(listener: () => void): () => void;
  getHud(): HudState;
  /** Simulation events (shots, hits, eliminations, pickups) for effects and sound. */
  onEvent(listener: (event: SimEvent) => void): () => void;
}
