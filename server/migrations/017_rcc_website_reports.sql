-- Google Analytics performance emails forwarded to support@ are stored here
-- and removed from the support inbox. Applied at startup by prepareWebsiteReports().

CREATE TABLE IF NOT EXISTS rcc_website_reports (
  id serial PRIMARY KEY,
  period_start date NOT NULL,
  period_end date NOT NULL,
  active_users integer,
  active_users_change numeric(6, 2),
  new_users integer,
  new_users_change numeric(6, 2),
  avg_engagement_seconds integer,
  avg_engagement_change numeric(6, 2),
  event_count integer,
  event_count_change numeric(6, 2),
  pages jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_subject text,
  email_message_id varchar,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_rcc_website_reports_period
  ON rcc_website_reports (period_start, period_end);
