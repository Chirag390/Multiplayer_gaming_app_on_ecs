import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from '@prometheus-io/client';

/**
 * Prometheus metrics for the game service (Phase 11).
 *
 * A private registry per process, not the prom-client global default: tests create
 * and close servers in one process, and a module-level registry would collide on
 * every registration. Collection is opt-in and the server works without it.
 */
export interface GameMetrics {
  registry: Registry;
  /** Call once per simulated tick with the wall-clock duration in milliseconds. */
  observeTick(milliseconds: number): void;
  /** Call once per match whose result is stored. */
  matchRecorded(): void;
  /** Live numbers, read when Prometheus scrapes /metrics. */
  bind(source: () => { rooms: number; playing: number; sockets: number }): void;
}

export function createGameMetrics(): GameMetrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry, prefix: 'game_' });

  const tickDuration = new Histogram({
    name: 'game_tick_duration_ms',
    help: 'Wall-clock time spent simulating one tick, in milliseconds',
    // The budget is 5 ms a tick at 8 players; the top buckets catch a stall.
    buckets: [0.5, 1, 2, 5, 10, 25, 50, 100],
    registers: [registry],
  });
  const matches = new Counter({
    name: 'game_matches_total',
    help: 'Matches whose results were stored',
    registers: [registry],
  });

  let source: (() => { rooms: number; playing: number; sockets: number }) | null = null;

  // The gauges read the live state at scrape time instead of being pushed from
  // the hot loop, so a missed update can never leave a stale number behind.
  // Constructed for their side effect: `registers` adds them to the registry.
  for (const gauge of [
    {
      name: 'game_rooms',
      help: 'Rooms this instance owns right now',
      read: () => source?.().rooms,
    },
    {
      name: 'game_rooms_playing',
      help: 'Rooms with a match in progress',
      read: () => source?.().playing,
    },
    {
      name: 'game_sockets',
      help: 'Open WebSocket connections to this instance',
      read: () => source?.().sockets,
    },
  ]) {
    new Gauge({
      name: gauge.name,
      help: gauge.help,
      registers: [registry],
      collect() {
        const value = gauge.read();
        if (value !== undefined) this.set(value);
      },
    });
  }

  return {
    registry,
    observeTick: (milliseconds) => tickDuration.observe(milliseconds),
    matchRecorded: () => matches.inc(),
    bind(provider) {
      source = provider;
    },
  };
}