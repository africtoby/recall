BEGIN;

CREATE TABLE IF NOT EXISTS recall_sessions (
  campaign_id text PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  draft jsonb NOT NULL,
  role integer NOT NULL DEFAULT -1 CHECK (role BETWEEN -1 AND 2),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  rate_minute timestamptz,
  rate_count integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS recall_sessions_created ON recall_sessions (created_at);

CREATE TABLE IF NOT EXISTS recall_operations (
  id uuid PRIMARY KEY,
  campaign_id text NOT NULL REFERENCES recall_sessions (campaign_id),
  action text NOT NULL,
  state text NOT NULL CHECK (state IN ('illustrative', 'pending', 'confirmed', 'failed')),
  tx_hash text UNIQUE,
  tx_expires bigint,
  first_ledger bigint,
  ledger bigint,
  confirmed_at timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (tx_hash IS NULL AND tx_expires IS NULL AND first_ledger IS NULL AND state = 'illustrative')
    OR (tx_hash IS NOT NULL AND tx_expires IS NOT NULL AND first_ledger IS NOT NULL AND state <> 'illustrative')
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS recall_one_action
  ON recall_operations (campaign_id, action) WHERE state <> 'failed';
CREATE UNIQUE INDEX IF NOT EXISTS recall_one_live_pending
  ON recall_operations (state) WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS recall_live_usage ON recall_operations (created_at) WHERE tx_hash IS NOT NULL;

COMMIT;
