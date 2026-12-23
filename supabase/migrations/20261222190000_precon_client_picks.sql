-- Pre-construction picks: the client chooses finishes from picture options on
-- the portal BEFORE the job is priced. Additive only; existing rows and live
-- portals behave exactly as before (is_precon defaults to false).
ALTER TABLE client_selections
  ADD COLUMN IF NOT EXISTS is_precon boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS section text,
  ADD COLUMN IF NOT EXISTS client_note text,
  ADD COLUMN IF NOT EXISTS help_requested_at timestamptz;

ALTER TABLE client_portal_access
  ADD COLUMN IF NOT EXISTS picks_submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS picks_submitted_by text;

COMMENT ON COLUMN client_selections.is_precon IS 'Pre-construction choice: picked on the portal before pricing. Staged while client_visible = false.';
COMMENT ON COLUMN client_selections.help_requested_at IS 'Client tapped "Help me choose": counts as answered, the team recommends.';
COMMENT ON COLUMN client_portal_access.picks_submitted_at IS 'Client sent their pre-construction picks. Locks them until the office reopens.';
