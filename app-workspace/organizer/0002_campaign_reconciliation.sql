ALTER TABLE recall_organizer_campaigns ADD COLUMN network TEXT NOT NULL DEFAULT 'testnet' CHECK (network = 'testnet');
--> statement-breakpoint
ALTER TABLE recall_organizer_campaigns ADD COLUMN attached_at INTEGER;
--> statement-breakpoint
ALTER TABLE recall_organizer_campaigns ADD COLUMN funding_hash TEXT;
--> statement-breakpoint
ALTER TABLE recall_organizer_campaigns ADD COLUMN funded_at INTEGER;
--> statement-breakpoint
ALTER TABLE recall_organizer_campaigns ADD COLUMN snapshot TEXT;
--> statement-breakpoint
ALTER TABLE recall_organizer_campaigns ADD COLUMN synced_at INTEGER;
--> statement-breakpoint
ALTER TABLE recall_organizer_campaigns ADD COLUMN ledger_close_time INTEGER;
--> statement-breakpoint
CREATE INDEX recall_organizer_campaign_history
  ON recall_organizer_campaigns(owner_wallet, network, campaign_id);
--> statement-breakpoint
ALTER TABLE recall_organizer_campaigns ADD COLUMN sync_failed INTEGER NOT NULL DEFAULT 0;
