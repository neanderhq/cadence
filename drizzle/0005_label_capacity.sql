-- The app writes at READ COMMITTED. Each trigger locks the parent before
-- reading capacity so concurrent inserts see the last committed result.
CREATE FUNCTION cadence_limit_board_labels() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM boards WHERE id = NEW.board_id FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM labels WHERE board_id = NEW.board_id OFFSET 249 LIMIT 1) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'cadence_board_label_capacity',
      MESSAGE = 'A board can have up to 250 labels.';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER cadence_board_label_capacity BEFORE INSERT ON labels
  FOR EACH ROW EXECUTE FUNCTION cadence_limit_board_labels();
--> statement-breakpoint
CREATE FUNCTION cadence_limit_card_labels() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM cards WHERE id = NEW.card_id FOR NO KEY UPDATE;
  -- Let INSERT ON CONFLICT handle retries of existing assignments.
  IF NOT EXISTS (SELECT 1 FROM card_labels WHERE card_id = NEW.card_id AND label_id = NEW.label_id)
    AND EXISTS (SELECT 1 FROM card_labels WHERE card_id = NEW.card_id OFFSET 49 LIMIT 1) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'cadence_card_label_capacity',
      MESSAGE = 'A card can have up to 50 labels.';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER cadence_card_label_capacity BEFORE INSERT ON card_labels
  FOR EACH ROW EXECUTE FUNCTION cadence_limit_card_labels();
