-- Names that were typed with caps lock on.
--
-- The app now tidies a name as it is saved. That does nothing for what is
-- already there, and what is already there is the real catalogue: ALL SEASONS
-- 750ML, 4TH STREET, AMARULA 750ML, next to customers who arrived as
-- "john doe". On a receipt, an invoice or a report one line shouts and the next
-- mumbles.
--
-- This is the same rule as src/lib/titleCase.ts, in SQL, because the rows are
-- here and not in the browser. Two copies of a rule is normally one copy and a
-- bug waiting to be found, so the two were written against the same cases and
-- the guards are deliberately identical:
--
--   A string that already mixes upper and lower is left exactly alone, because
--   mixed case is evidence somebody chose it. "iPhone Charger" survives.
--
--   A short all-capitals string is left alone, because that is what an acronym
--   looks like. KCB and KRA survive.
--
-- Run the SELECT at the bottom first. It shows what would change without
-- changing anything.

CREATE OR REPLACE FUNCTION public.title_case(p_input TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  -- Joining words keep their lower case in the middle of a name, so a shop
  -- called "Bar and Grill" is not written "Bar And Grill".
  c_small TEXT[] := ARRAY[
    'a','an','the','and','but','or','nor','for','so','yet',
    'at','by','in','of','on','to','up','as','from','into',
    'over','with','without','per','na','ya','wa','za'
  ];

  v_value TEXT;
  v_words TEXT[];
  v_word TEXT;
  v_bare TEXT;
  v_built TEXT;
  v_char TEXT;
  v_boundary BOOLEAN;
  v_out TEXT[] := ARRAY[]::TEXT[];
  i INT;
  j INT;
BEGIN
  v_value := btrim(COALESCE(p_input, ''));
  IF v_value = '' THEN
    RETURN p_input;
  END IF;

  -- Somebody chose this. Leave it.
  IF v_value ~ '[A-Z]' AND v_value ~ '[a-z]' THEN
    RETURN v_value;
  END IF;

  -- Short and shouted is an acronym until proven otherwise.
  IF v_value ~ '[A-Z]'
     AND length(regexp_replace(v_value, '[^A-Za-z]', '', 'g')) <= 4 THEN
    RETURN v_value;
  END IF;

  v_words := regexp_split_to_array(v_value, '\s+');

  FOR i IN 1 .. array_length(v_words, 1) LOOP
    v_word := v_words[i];
    v_bare := lower(regexp_replace(v_word, '[^A-Za-z]', '', 'g'));

    IF v_word = '' THEN
      CONTINUE;
    END IF;

    -- A size keeps its unit in lower case: 750ML reads as 750ml, not 750Ml.
    -- The digits make that unambiguous, which nothing else about casing is.
    IF v_word ~ '^\d' THEN
      v_out := v_out || lower(v_word);
      CONTINUE;
    END IF;

    -- A joining word stays lower unless it opens or closes the name.
    IF i > 1 AND i < array_length(v_words, 1) AND v_bare = ANY (c_small) THEN
      v_out := v_out || lower(v_word);
      CONTINUE;
    END IF;

    /*
     * Capitalise the first character, and the first character after a hyphen
     * or a slash, because those join words that each want their own capital:
     * "nice-n-lovely", "bar/liquor". Everything else goes down.
     */
    v_built := '';
    v_boundary := TRUE;

    FOR j IN 1 .. length(v_word) LOOP
      v_char := substr(v_word, j, 1);

      IF v_boundary THEN
        v_built := v_built || upper(v_char);
        v_boundary := FALSE;
      ELSE
        v_built := v_built || lower(v_char);
      END IF;

      IF v_char IN ('-', '/') THEN
        v_boundary := TRUE;
      END IF;
    END LOOP;

    v_out := v_out || v_built;
  END LOOP;

  RETURN array_to_string(v_out, ' ');
END;
$$;

COMMENT ON FUNCTION public.title_case(TEXT) IS
  'Names as they should be written down. Mirrors src/lib/titleCase.ts: mixed case and short all-caps are left alone.';


-- A quick check against the cases that matter, so a wrong rule fails here
-- rather than in the middle of a hundred-row UPDATE.
DO $$
BEGIN
  ASSERT public.title_case('ALL SEASONS 750ML') = 'All Seasons 750ml',
    'size unit: ' || public.title_case('ALL SEASONS 750ML');
  ASSERT public.title_case('4TH STREET') = '4th Street',
    'leading digit: ' || public.title_case('4TH STREET');
  ASSERT public.title_case('john doe') = 'John Doe',
    'lower case name: ' || public.title_case('john doe');
  ASSERT public.title_case('BAR AND GRILL') = 'Bar and Grill',
    'joining word: ' || public.title_case('BAR AND GRILL');
  ASSERT public.title_case('KCB') = 'KCB',
    'acronym: ' || public.title_case('KCB');
  ASSERT public.title_case('iPhone charger') = 'iPhone charger',
    'chosen case: ' || public.title_case('iPhone charger');
  ASSERT public.title_case('NICE-N-LOVELY') = 'Nice-N-Lovely',
    'hyphen: ' || public.title_case('NICE-N-LOVELY');
END $$;
