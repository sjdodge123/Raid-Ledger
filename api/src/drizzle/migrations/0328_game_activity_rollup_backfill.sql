-- ROK-2396: one-off backfill. Recompute every day/week/month rollup bucket from
-- the full session history, exactly as the daily rollup job does
-- (game-activity-rollup.helpers.ts recomputePeriod): closed, game-matched,
-- timed sessions only; bucket = date_trunc(period, started_at)::date on the
-- `timestamp without time zone` UTC wall clock, so a session spanning a
-- boundary lands wholly in its start bucket and the session TimeZone setting
-- plays no part. Open sessions are skipped; the cron rolls them up on close.
-- Repairs pre-ROK-1465 buckets (48h-window sums) and buckets a missed cron
-- run left short, so the month rollups equal the session sums that
-- autoHeartCheck reads (ROK-2396 L2).
-- Upsert-only: rows with no backing sessions (demo data) are left alone.
-- Idempotent: a second run matches every row and the WHERE skips the write.
-- Self-contained: reads only game_activity_sessions. Hand-written body in a
-- drizzle-kit --custom migration (a data backfill cannot be generated).
INSERT INTO game_activity_rollups
  (user_id, game_id, period, period_start, total_seconds)
SELECT s.user_id, s.game_id, p.period::varchar,
       date_trunc(p.period, s.started_at)::date,
       SUM(s.duration_seconds)::int
FROM game_activity_sessions s
CROSS JOIN (VALUES ('day'), ('week'), ('month')) AS p(period)
WHERE s.ended_at IS NOT NULL
  AND s.game_id IS NOT NULL
  AND s.duration_seconds IS NOT NULL
GROUP BY s.user_id, s.game_id, p.period, date_trunc(p.period, s.started_at)::date
ON CONFLICT (user_id, game_id, period, period_start)
DO UPDATE SET total_seconds = EXCLUDED.total_seconds
WHERE game_activity_rollups.total_seconds IS DISTINCT FROM EXCLUDED.total_seconds;
