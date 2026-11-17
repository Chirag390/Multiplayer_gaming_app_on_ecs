# ADR 0014 - One game: the tank battle

Status: Accepted (replaces ADR 0009)

## Context

Two games shared the platform: the battle and a circuit race (ADR 0009). The race added a second simulation, a second Phaser scene, a second snapshot format and race-only columns, and it was the weaker of the two. Players and demos spent their time in the battle.

## Decision

The race is removed everywhere: `race.ts` and its tests, the race session in the game service, the race scene and pages in the web app, the race events and snapshot types, and `RACE_LAPS`. The effort goes into the battle instead: tanks with a hull and a separate turret, a new map with cover, four power-up pads (repair, rapid fire, shield, spread shot), kill streaks, sound, a full-screen HUD and twin-stick touch controls for phones.

The `game` field stays on rooms, tickets and stored matches, with `battle` as its only value, so a second mode could come back without changing the contract. The API now rejects `"game": "race"` with a validation error.

## Database

No migration. The `matches.game` check still allows `race` and `match_players` keeps `finish_time_ms` and `best_lap_ms`, now always null for new rows. Old race matches stay readable in history. Dropping those columns would be a destructive migration against a running version; if it is ever wanted, it goes in a later release, after no deployed code reads them (the same rule as for every migration: add first, remove later).

## Consequences

- One simulation and one scene to test and tune; the snapshot carries power-up state instead of car state.
- A player whose colour is already taken in a room is given a free colour by the game server, so no two tanks look alike.
- Practice against bots needs no account (`/practice`), which makes the first visit a game rather than a form.
