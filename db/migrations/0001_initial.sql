-- 0001_initial: accounts, sessions, matches, per-player results, lifetime statistics.
--
-- Migrations are forward-only and applied in file-name order by services/api/src/migrate.ts.
-- Each file runs once, inside a transaction, and is then recorded in schema_migrations.
-- Never edit a migration that has been applied anywhere: add a new file instead.

-- citext: case-insensitive text, so 'Vex' and 'vex' are the same username to a UNIQUE constraint.
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username      citext NOT NULL UNIQUE CHECK (char_length(username) BETWEEN 3 AND 20),
  email         citext NOT NULL UNIQUE,
  password_hash text   NOT NULL,
  display_name  text   NOT NULL,
  avatar_color  text   NOT NULL DEFAULT '#3df0ff',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE refresh_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,          -- SHA-256 of the token; the token itself is never stored
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  user_agent text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_id_idx ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_expires_at_idx ON refresh_tokens (expires_at);

CREATE TABLE matches (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game             text NOT NULL CHECK (game IN ('battle', 'race')),
  room_code        text NOT NULL,
  started_at       timestamptz NOT NULL,
  ended_at         timestamptz NOT NULL,
  duration_seconds integer NOT NULL CHECK (duration_seconds >= 0),
  ended_reason     text NOT NULL CHECK (ended_reason IN ('timer', 'finished', 'server_shutdown', 'abandoned')),
  winner_user_id   uuid REFERENCES users (id) ON DELETE SET NULL,
  player_count     integer NOT NULL CHECK (player_count > 0)
);
CREATE INDEX matches_ended_at_idx ON matches (ended_at DESC, id DESC);

CREATE TABLE match_players (
  match_id       uuid NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  display_name   text NOT NULL,             -- as it was when the game was played
  avatar_color   text NOT NULL,
  eliminations   integer NOT NULL DEFAULT 0,
  deaths         integer NOT NULL DEFAULT 0,
  score          integer NOT NULL DEFAULT 0,
  placement      integer NOT NULL CHECK (placement >= 1),
  finish_time_ms integer,                   -- race only; null for a battle or a car that did not finish
  best_lap_ms    integer,                   -- race only
  PRIMARY KEY (match_id, user_id)
);
-- "All matches for this player" is the query behind the history screen.
CREATE INDEX match_players_user_id_idx ON match_players (user_id, match_id);

-- One row per player, updated in the same transaction that stores a match,
-- so the leaderboard never has to add up every match ever played.
CREATE TABLE player_stats (
  user_id        uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  matches_played integer NOT NULL DEFAULT 0,
  wins           integer NOT NULL DEFAULT 0,
  eliminations   integer NOT NULL DEFAULT 0,
  deaths         integer NOT NULL DEFAULT 0,
  total_score    bigint  NOT NULL DEFAULT 0,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX player_stats_total_score_idx ON player_stats (total_score DESC);
