-- This is an empty migration.
ALTER TABLE "segments"
  ADD COLUMN "search_vector" tsvector
  GENERATED ALWAYS AS (
    to_tsvector('simple',
      coalesce(edited_text,'') || ' ' ||
      coalesce(translated_text,'') || ' ' ||
      original_text)
  ) STORED;

CREATE INDEX "segments_search_idx" ON "segments" USING GIN ("search_vector");

ALTER TABLE "users"
  ADD CONSTRAINT "users_email_norm_check"
  CHECK (email = lower(btrim(email)));

CREATE UNIQUE INDEX "users_email_lower_uniq" ON "users" (lower(email));

ALTER TABLE "meetings"
  ADD CONSTRAINT "meetings_status_check"
  CHECK (status IN ('recording','finalizing','completed','failed'));

ALTER TABLE "meetings"
  ADD CONSTRAINT "meetings_lang_check"
  CHECK (source_lang ~ '^[a-z]{2,3}$' AND target_lang ~ '^[a-z]{2,3}$');

ALTER TABLE "meetings"
  ADD CONSTRAINT "meetings_title_len_check"
  CHECK (char_length(title) BETWEEN 1 AND 200);

ALTER TABLE "meetings"
  ADD CONSTRAINT "meetings_end_after_start_check"
  CHECK (ended_at IS NULL OR ended_at >= started_at);

ALTER TABLE "segments"
  ADD CONSTRAINT "segments_seq_check" CHECK (seq >= 0);

ALTER TABLE "segments"
  ADD CONSTRAINT "segments_time_check" CHECK (start_ms >= 0 AND end_ms >= start_ms);

ALTER TABLE "segments"
  ADD CONSTRAINT "segments_text_check" CHECK (char_length(original_text) > 0);

ALTER TABLE "action_items"
  ADD CONSTRAINT "action_items_status_check"
  CHECK (status IN ('suggested','confirmed','dismissed'));

ALTER TABLE "action_items"
  ADD CONSTRAINT "action_items_confidence_check"
  CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1));
