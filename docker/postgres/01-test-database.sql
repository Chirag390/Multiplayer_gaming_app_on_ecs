-- Runs once, the first time the local PostgreSQL volume is created (docker-entrypoint-initdb.d).
-- The automated tests use their own database, because they empty every table before each test.
CREATE DATABASE neon_arena_test OWNER neon;
