CREATE TABLE recall_ephemeral (
 id TEXT PRIMARY KEY,
 value TEXT NOT NULL,
 expires INTEGER NOT NULL,
 uses INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX recall_expiry ON recall_ephemeral (expires);
