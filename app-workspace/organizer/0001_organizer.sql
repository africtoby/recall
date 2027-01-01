CREATE TABLE recall_organizers (
  wallet TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE recall_organizer_campaigns (
  owner_wallet TEXT NOT NULL REFERENCES recall_organizers(wallet),
  campaign_id TEXT NOT NULL,
  title TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_wallet, campaign_id)
);
--> statement-breakpoint
CREATE TABLE recall_organizer_challenges (
  id TEXT PRIMARY KEY,
  wallet TEXT NOT NULL,
  origin TEXT NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX recall_organizer_challenge_expiry ON recall_organizer_challenges(expires);
--> statement-breakpoint
CREATE TABLE recall_organizer_sessions (
  digest TEXT PRIMARY KEY,
  wallet TEXT NOT NULL REFERENCES recall_organizers(wallet),
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX recall_organizer_session_expiry ON recall_organizer_sessions(expires);
--> statement-breakpoint
CREATE TABLE recall_organizer_limits (
  id TEXT PRIMARY KEY,
  expires INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX recall_organizer_limit_expiry ON recall_organizer_limits(expires);
