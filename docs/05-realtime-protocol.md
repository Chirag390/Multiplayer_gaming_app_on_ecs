# 05 - Real-Time Protocol and Game Loop

## 1. Model

The server is authoritative. A client never says "I am at x, y" or "I hit player B". It says "these keys are down and I am aiming this way". The server decides everything else.

```
client input frames  --->  server simulation (30 ticks/s)  --->  snapshots (20/s) + events
```

| Loop | Rate | Runs on |
|------|------|---------|
| Simulation tick | 30 per second (33.3 ms) | Game service, one loop per active room |
| Snapshot broadcast | 20 per second | Game service |
| Input send | Up to 60 per second, only when input changes or every 50 ms | Browser |
| Render | Display refresh rate | Browser (Phaser) |

## 2. Connection

- Endpoint: same origin, path `/socket.io`.
- Transport: WebSocket only (`transports: ["websocket"]`). No long-polling fallback, so no sticky sessions are required on the load balancer.
- Handshake: `auth: { token: <accessToken> }`. The server verifies the JWT in a Socket.IO middleware; a bad token is rejected before `connection` fires.
- One active socket per user. A second connection for the same user disconnects the first.
- Heartbeat: Socket.IO ping every 25 s, timeout 20 s. This also keeps the connection alive through the ALB idle timeout.

## 3. Events: client to server

| Event | Payload | Allowed when | Acknowledgement |
|-------|---------|--------------|-----------------|
| `room:join` | `{ ticket }` | Connected, not in a room | `{ ok, room }` or `{ ok: false, code }` |
| `room:leave` | - | In a room | `{ ok }` |
| `match:start` | - | Host, room in `lobby`, 2+ players | `{ ok }` or error code |
| `player:input` | `{ seq, up, down, left, right, aim, fire }` | Room in `playing` | none (too frequent) |
| `match:rematch` | - | Host, room in `ended` | `{ ok }` |
| `net:ping` | `{ t }` | Always | `{ t, serverTime }` for latency display |

`player:input` carries both movement and shooting. `seq` is a number the client increments per frame; `aim` is an angle in radians; the booleans are the current key state. The server ignores any other field.

## 4. Events: server to client

| Event | Payload | Sent to |
|-------|---------|---------|
| `room:state` | code, status, hostId, players[] (id, name, color) | Room, on any roster or status change |
| `player:joined` / `player:left` | player id and name | Room |
| `match:countdown` | secondsLeft | Room, once per second |
| `match:started` | matchId, endsAt, spawn positions | Room |
| `state:snapshot` | tick, serverTime, players[] (id, x, y, aim, hp, alive, lastSeq), projectiles[] (id, x, y, vx, vy) | Room, 20 per second |
| `player:hit` | targetId, byId, hp | Room |
| `player:eliminated` | victimId, killerId | Room (drives the kill feed) |
| `player:respawned` | id, x, y | Room |
| `score:update` | scores[] (id, eliminations, deaths, score) | Room, on every change |
| `match:end` | matchId, reason, winnerId, results[] | Room |
| `server:shutdown` | secondsLeft | Everyone on a draining task |
| `error:game` | code, message | The offending socket |

Mapping to the requirement list: player connection and disconnection are the Socket.IO `connection` / `disconnect` lifecycle plus `player:joined` / `player:left`; room joining is `room:join`; movement and shooting are `player:input`; collision events are `player:hit`; elimination is `player:eliminated`; score updates are `score:update`; match start and end are `match:started` and `match:end`.

## 5. One simulation tick

For each room in `playing`, every 33.3 ms:

1. Take the latest input per player (older queued inputs are applied in order, capped at 4 per tick so a flooding client gains nothing).
2. Move each living player: direction from keys, normalised so diagonals are not faster, speed 220 units/s, then resolve against walls and arena bounds.
3. Fire: if `fire` is true and 250 ms have passed since that player's last shot, spawn a projectile at the player's edge along `aim`.
4. Move projectiles. Remove any that hit a wall or exceed their lifetime.
5. Projectile versus player (circle versus circle, swept so fast projectiles cannot tunnel). On hit: apply 25 damage, emit `player:hit`, remove the projectile. Spawn-protected players and the shooter are skipped.
6. HP at zero: mark eliminated, credit the killer, emit `player:eliminated` and `score:update`, schedule respawn in 3 s.
7. Respawn anyone whose timer is up.
8. If the match clock is at zero: end the match.

On two of every three ticks (20 per second), serialise and broadcast `state:snapshot`.

The loop uses a fixed timestep with an accumulator and measures its own duration. Tick duration is exported as a metric; if it approaches 33 ms the task is overloaded and that is the signal to scale out.

## 6. What the server validates

| Check | Reaction |
|-------|----------|
| Payload shape and types (zod schema) | Drop the message, count it |
| `aim` is a finite number | Drop |
| More than 60 `player:input` per second from one socket | Drop the excess; disconnect on sustained abuse |
| Fire rate | Enforced by server clock; client timing is irrelevant |
| Movement speed | Cannot be exceeded: the server computes position, the client never sends one |
| Event not allowed in the current room state | Reply `error:game`, no state change |
| Non-host emits `match:start` or `match:rematch` | Rejected |
| Room ticket expired, wrong `typ`, or `sub` differs from the socket's user | Join refused |

## 7. Making it feel smooth (client side)

- Local player: client-side prediction. The client applies its own input immediately using the same movement code from `packages/shared`, and keeps a buffer of unacknowledged inputs. Each snapshot carries `lastSeq`; the client snaps to the server position and replays inputs newer than `lastSeq`. With correct code the correction is invisible.
- Other players: interpolation. They are rendered about 100 ms in the past, blending between the two snapshots that bracket that time, so 20 updates per second look like 60.
- Projectiles: spawned from snapshots and extrapolated along their velocity between snapshots.

## 8. Scaling beyond one game task

A room's simulation lives in exactly one task: the one that handled the first `room:join` for that code. That task records itself as `owner` in the room's Redis hash (a Lua script, so two tasks cannot both claim it). Every task keeps a heartbeat key, `game:instance:{id}`, alive every 5 seconds; an owner without one is treated as gone and its rooms can be claimed again.

A player's socket can land on any task, because the load balancer does not know about rooms. When it lands on a task that is not the owner:

- Inbound: the socket's task authenticates, validates and rate-limits the event itself, then forwards it to the owner on the owner's channel, `game:relay:{ownerId}`. `room:join`, `match:start` and `match:rematch` are requests that wait up to 3 seconds for the owner's answer; `player:input` and leaving are one-way.
- Outbound: the owner broadcasts through the Socket.IO Redis adapter, which delivers to the room's sockets on every task.

The code path is the same with one task: the "relay" to a room this task owns is a direct function call (`services/game/src/cluster.ts`). Cost: roughly one extra millisecond inside the VPC for relayed players. Benefit: the game service scales horizontally behind a standard ALB. Dev runs one task, so the relay path is idle there; prod runs two so the path is exercised for real. `npm run test:pg` runs a test with two game servers and a room split across them.

If an owner dies, its rooms die with it; players see "connection lost" and return to the dashboard. Moving a live room to another task is out of scope for v1.

## 9. The race over the same protocol

A race room uses the same connection, the same handshake, the same room events and the same input message as a battle room. Only the simulation behind it and the contents of the snapshot differ.

| Aspect | Battle | Race |
|--------|--------|------|
| Input message | `player:input`: up, down, left, right, aim, fire | The same message: up = accelerate, down = brake, left and right = steer. `aim` and `fire` are ignored |
| Simulation | `stepWorld()` in `sim.ts` | `stepRace()` in `race.ts`, same 30 ticks per second |
| Snapshot | players and projectiles | cars: id, x, y, heading, speed, lap, nextGate, finished, lastSeq |
| Discrete events | `player:hit`, `player:eliminated`, `player:respawned`, `score:update` | `race:lap` (id, lap, lapMs), `race:finished` (id, place, timeMs) |
| End | `match:end` with reason `timer` | `match:end` with reason `finished` |
| What the server refuses to trust | Position, hits, fire rate | Position, speed, lap count. Speed is capped in the simulation, and a lap counts only when every timing gate was crossed in order |

One input format for both games means one validation schema, one rate limit and one code path on the server. The game type comes from the room, never from the client's messages.

## 10. Shutdown and deployments

On `SIGTERM` (which ECS sends when replacing a task):

1. Mark the instance as `draining` in Redis and stop the heartbeat; refuse new joins; `/ready` answers 503.
2. Emit `server:shutdown` to players connected to this task and to every room it owns.
3. End every running game with `ended_reason = 'server_shutdown'` and store its result.
4. Disconnect the players of owned rooms (wherever they are connected), release the rooms in Redis, close sockets, close Redis and PostgreSQL connections, exit 0.

Letting a running game finish before the task stops is not attempted under a rolling deployment; Phase 10's blue-green deployment does it properly.

The ECS task `stopTimeout` is set to 120 s (the Fargate maximum) to give this time to run. A full 180 s match cannot always finish inside that window under a rolling deployment. That limitation is the reason Phase 10 moves the game service to blue-green, where old tasks keep serving their existing connections after traffic has switched.
