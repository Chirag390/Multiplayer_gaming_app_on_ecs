import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../config';

const valid = { NODE_ENV: 'test', JWT_ACCESS_SECRET: 'test-secret-that-is-comfortably-longer-than-32-characters' };

describe('configuration', () => {
  it('applies defaults, including the standard match pacing', () => {
    const config = loadConfig(valid);
    expect(config).toMatchObject({ port: 3001, dataStore: 'postgres' });
    expect(config.snapshotRate).toBe(20);
    expect(config.matchDurationSeconds).toBe(180);
    expect(config.countdownSeconds).toBe(5);
  });

  it('accepts any snapshot rate up to the simulation rate', () => {
    expect(loadConfig({ ...valid, GAME_SNAPSHOT_RATE: '10' }).snapshotRate).toBe(10);
    expect(loadConfig({ ...valid, GAME_SNAPSHOT_RATE: '30' }).snapshotRate).toBe(30);
    expect(loadConfig({ ...valid, GAME_SNAPSHOT_RATE: '7' }).snapshotRate).toBe(7);
  });

  it('refuses a snapshot rate above the simulation rate', () => {
    expect(() => loadConfig({ ...valid, GAME_SNAPSHOT_RATE: '60' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...valid, GAME_SNAPSHOT_RATE: '60' })).toThrow(/GAME_SNAPSHOT_RATE/);
  });

  it('refuses a tick rate that is not the compiled simulation rate', () => {
    // The browser predicts with the same compiled step, so the two cannot differ.
    expect(() => loadConfig({ ...valid, GAME_TICK_RATE: '60' })).toThrow(/GAME_TICK_RATE/);
    expect(loadConfig({ ...valid, GAME_TICK_RATE: '30' }).snapshotRate).toBe(20);
  });
});