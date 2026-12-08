-- Broker-authored answers (no AI needed): commission wording, trusted partners, objective notes per area.
ALTER TABLE broker_profiles ADD COLUMN IF NOT EXISTS commission_fr text NOT NULL DEFAULT '';
ALTER TABLE broker_profiles ADD COLUMN IF NOT EXISTS commission_en text NOT NULL DEFAULT '';
ALTER TABLE broker_profiles ADD COLUMN IF NOT EXISTS partners_json jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE broker_profiles ADD COLUMN IF NOT EXISTS area_notes_json jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Per-assistant AI mode: guided = rules + approved answers only; smart = AI may phrase answers and handle free-form questions.
ALTER TABLE assistants ADD COLUMN IF NOT EXISTS ai_mode text NOT NULL DEFAULT 'guided' CHECK (ai_mode IN ('guided','smart'));
