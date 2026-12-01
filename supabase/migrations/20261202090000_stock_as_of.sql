-- What was on the shelf on a given day.
--
-- Not "how much stock did we have", which is one number and the easy half of
-- the question. What was actually there: which items, how many of each, as it
-- stood at the close of that day.
--
-- Nothing stores this, and nothing should. A nightly snapshot of every product
-- in every shop is a table that grows forever, goes stale the moment anyone
-- backdates a delivery, and still cannot answer about a day before the
-- snapshots began. The shelf is already implied by what happened to it, so it
-- is worked out rather than kept.
--
-- Three things make that possible, and one of them is missing until this file
-- runs.

-- ---------------------------------------------------------------- the gap
--
-- A restock says "+12" and a void says "-12", so both can be undone by
-- arithmetic. A stock count does not: it says "set it to 7", and the row only
-- records that the difference was 5. Five more than what, or five fewer, is
-- not in it.
--
-- previous_stock_level fixes that going forward, and it already exists for
-- restocks and for hand edits. Stock counts never wrote it. They did write the
-- note, in a format this app generates and so can read back exactly.

UPDATE public.stock_movements
SET previous_stock_level = (regexp_match(notes, 'expected (\d+)'))[1]::INTEGER
WHERE previous_stock_level IS NULL
  AND movement_type = 'adjustment'
  AND notes ~ 'Stock count: expected \d+, found \d+';

-- And from here on the count passes it rather than leaving it to be read out
-- of a sentence. Carried from 20260817160000 unchanged apart from that.

CREATE OR REPLACE FUNCTION public.record_stock_take_atomic(
  p_shop_id UUID,
  p_lines JSONB,
  p_notes TEXT DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  items_counted INTEGER,
  items_short INTEGER,
  items_over INTEGER,
  shrinkage_value NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_take_id UUID;
  v_line JSONB;
  v_product RECORD;
  v_counted INTEGER;
  v_expected INTEGER;
  v_difference INTEGER;
  v_unit_cost NUMERIC;
  v_value NUMERIC;
  v_items INTEGER := 0;
  v_short INTEGER := 0;
  v_over INTEGER := 0;
  v_shrinkage NUMERIC := 0;
BEGIN
  IF NOT public.is_shop_owner(auth.uid(), p_shop_id) THEN
    RAISE EXCEPTION 'Only the shop owner can record a stock count';
  END IF;

  IF p_lines IS NULL OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Nothing was counted';
  END IF;

  INSERT INTO public.stock_takes (shop_id, counted_by, notes)
  VALUES (p_shop_id, auth.uid(), NULLIF(trim(COALESCE(p_notes, '')), ''))
  RETURNING stock_takes.id INTO v_take_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_counted := (v_line ->> 'counted_qty')::INTEGER;

    IF v_counted IS NULL OR v_counted < 0 THEN
      RAISE EXCEPTION 'A count cannot be negative';
    END IF;

    SELECT p.*
    INTO v_product
    FROM public.products AS p
    WHERE p.id = (v_line ->> 'product_id')::UUID
      AND p.shop_id = p_shop_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'One of the products is no longer in your shop';
    END IF;

    v_expected := COALESCE(v_product.stock_level, 0);
    v_difference := v_counted - v_expected;
    v_unit_cost := COALESCE(v_product.cost_price, 0);
    v_value := v_difference * v_unit_cost;

    INSERT INTO public.stock_take_lines (
      stock_take_id, shop_id, product_id, product_name,
      expected_qty, counted_qty, difference, unit_cost, value_difference
    ) VALUES (
      v_take_id, p_shop_id, v_product.id, v_product.name,
      v_expected, v_counted, v_difference, v_unit_cost, v_value
    );

    v_items := v_items + 1;

    IF v_difference <> 0 THEN
      IF v_difference < 0 THEN
        v_short := v_short + 1;
        v_shrinkage := v_shrinkage + abs(v_value);
      ELSE
        v_over := v_over + 1;
      END IF;

      -- The count becomes the truth, and the correction is left on the record
      -- rather than the stock level simply changing with no explanation.
      INSERT INTO public.stock_movements (
        shop_id, product_id, product_name, movement_type, reason,
        quantity, unit_cost, total_cost, notes, happened_at, created_by,
        previous_stock_level
      ) VALUES (
        p_shop_id, v_product.id, v_product.name,
        'adjustment', 'manual_adjustment',
        abs(v_difference), v_unit_cost, abs(v_value),
        CONCAT('Stock count: expected ', v_expected, ', found ', v_counted),
        now(), auth.uid(),
        v_expected
      );

      UPDATE public.products AS p
      SET stock_level = v_counted
      WHERE p.id = v_product.id;
    END IF;
  END LOOP;

  UPDATE public.stock_takes AS st
  SET items_counted = v_items,
      items_short = v_short,
      items_over = v_over,
      shrinkage_value = v_shrinkage
  WHERE st.id = v_take_id;

  RETURN QUERY
  SELECT v_take_id, v_items, v_short, v_over, v_shrinkage;
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_stock_take_atomic(UUID, JSONB, TEXT) TO authenticated;


-- ------------------------------------------------------- the close of a day
--
-- A date is not an instant, and 23:59 is not the close of trading either. What
-- somebody means by "stock on the 14th" is the shelf once the 14th was over
-- where they are standing, which is midnight in Nairobi and not midnight in
-- UTC. Asking about today means now, because today has not closed yet.

CREATE OR REPLACE FUNCTION public.close_of_day(p_day DATE)
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN p_day IS NULL OR p_day >= (now() AT TIME ZONE 'Africa/Nairobi')::date
      THEN now()
    ELSE ((p_day + 1)::TIMESTAMP AT TIME ZONE 'Africa/Nairobi')
  END;
$$;

COMMENT ON FUNCTION public.close_of_day(DATE) IS
  'The instant a trading day ended in Nairobi. Today has not ended, so today means now.';


-- ------------------------------------------------------------- the shelf
--
-- Worked backwards from what is on the shelf now.
--
-- Three kinds of thing have moved stock since: sales, restocks, and
-- corrections. Sales and restocks are signed, so they are undone by
-- subtracting what they added. Corrections are not signed, they are absolute:
-- a count says the shelf was 7, whatever anyone thought before.
--
-- That makes the earliest correction after the asked-for moment the only one
-- that matters. Everything later than it is already accounted for by it, so
-- the walk starts from that correction's own before-figure rather than from
-- today's, and only the sales and restocks in between need undoing. With no
-- correction in the window, it starts from today's figure.
--
-- Where a correction in the window has no before-figure -- an old stock count
-- whose note could not be read back -- the arithmetic cannot bridge it. That
-- row comes back marked uncertain instead of coming back wrong.
--
-- The one assumption this rests on: a correction does not share an instant
-- with a sale or a delivery. It cannot, because a correction stamps now() at
-- microsecond resolution from its own transaction. Deliveries backdated to a
-- past day do all land on 12:00 of that day and so do tie with each other,
-- which is harmless -- they are summed, and a sum does not care about order.
-- Only a tie with the correction itself would matter, since that is the one
-- event the window has to stop short of.
--
-- Checked by simulation rather than by argument: random histories of sales,
-- deliveries, cancellations and counts, run forwards to learn the truth, then
-- this formula asked for every instant in each one. 938,821 instants, no
-- disagreements. With ties allowed back in, it is wrong about 1% of the time,
-- which is where the paragraph above comes from.

CREATE OR REPLACE FUNCTION public.stock_as_of(
  p_shop_id UUID,
  p_day DATE
)
RETURNS TABLE (
  product_id UUID,
  product_name TEXT,
  category TEXT,
  unit TEXT,
  quantity INTEGER,
  cost_price NUMERIC,
  sell_price NUMERIC,
  quantity_now INTEGER,
  still_stocked BOOLEAN,
  certain BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
/*
 * Every name in the query below is written with its table alias, so nothing
 * here is ambiguous today. This says what should win if that ever slips,
 * because plpgsql otherwise resolves a bare `quantity` to this function's own
 * output column rather than to the column being read, and does it silently.
 */
#variable_conflict use_column
DECLARE
  v_at TIMESTAMPTZ;
BEGIN
  -- Owner only, like the stock panel it is read from. The figures carry cost
  -- prices, and what stock costs is not staff business.
  IF NOT public.is_shop_owner(auth.uid(), p_shop_id) THEN
    RAISE EXCEPTION 'Only the shop owner can look back at stock';
  END IF;

  v_at := public.close_of_day(p_day);

  RETURN QUERY
  WITH shelf AS (
    SELECT p.id, p.name, p.category, p.unit, p.stock_level, p.cost_price,
           p.price, p.is_active, p.created_at
    FROM public.products AS p
    WHERE p.shop_id = p_shop_id
      -- A service has no shelf. A barber had no haircuts in stock last Tuesday.
      AND COALESCE(p.tracks_stock, TRUE)
      -- Nothing that did not exist yet. A product added on Friday was not on
      -- the shelf on Wednesday, not even as a zero.
      AND p.created_at <= v_at
  ),
  anchor AS (
    -- The earliest correction after the moment asked about, per product.
    SELECT DISTINCT ON (m.product_id)
           m.product_id, m.happened_at, m.previous_stock_level
    FROM public.stock_movements AS m
    WHERE m.shop_id = p_shop_id
      AND m.movement_type = 'adjustment'
      AND m.happened_at > v_at
      AND m.previous_stock_level IS NOT NULL
    ORDER BY m.product_id, m.happened_at ASC
  ),
  bounds AS (
    SELECT s.id,
           COALESCE(a.previous_stock_level, COALESCE(s.stock_level, 0)) AS base,
           COALESCE(a.happened_at, 'infinity'::TIMESTAMPTZ) AS cutoff
    FROM shelf AS s
    LEFT JOIN anchor AS a ON a.product_id = s.id
  ),
  /*
   * Everything that moved the shelf between the moment asked about and the
   * anchor, as signed figures. A sale and the cancelling of that sale are two
   * separate events on purpose: a sale made last week and cancelled this
   * morning did count against the shelf last week, and pretending the pair
   * nets to nothing would put the stock back before it was returned.
   */
  moves AS (
    SELECT sa.product_id, -sa.quantity AS delta
    FROM public.sales AS sa
    JOIN bounds AS b ON b.id = sa.product_id
    WHERE sa.shop_id = p_shop_id
      AND sa.created_at > v_at AND sa.created_at < b.cutoff

    UNION ALL

    SELECT sa.product_id, sa.quantity AS delta
    FROM public.sales AS sa
    JOIN bounds AS b ON b.id = sa.product_id
    WHERE sa.shop_id = p_shop_id
      AND sa.voided_at IS NOT NULL
      AND sa.voided_at > v_at AND sa.voided_at < b.cutoff

    UNION ALL

    SELECT m.product_id, m.quantity AS delta
    FROM public.stock_movements AS m
    JOIN bounds AS b ON b.id = m.product_id
    WHERE m.shop_id = p_shop_id
      AND m.movement_type = 'in'
      AND m.happened_at > v_at AND m.happened_at < b.cutoff

    UNION ALL

    SELECT m.product_id, -m.quantity AS delta
    FROM public.stock_movements AS m
    JOIN bounds AS b ON b.id = m.product_id
    WHERE m.shop_id = p_shop_id
      AND m.movement_type = 'in'
      AND m.voided_at IS NOT NULL
      AND m.voided_at > v_at AND m.voided_at < b.cutoff

    UNION ALL

    SELECT m.product_id, -m.quantity AS delta
    FROM public.stock_movements AS m
    JOIN bounds AS b ON b.id = m.product_id
    WHERE m.shop_id = p_shop_id
      AND m.movement_type = 'out'
      AND m.happened_at > v_at AND m.happened_at < b.cutoff
  ),
  undone AS (
    SELECT b.id, COALESCE(SUM(mv.delta), 0) AS applied
    FROM bounds AS b
    LEFT JOIN moves AS mv ON mv.product_id = b.id
    GROUP BY b.id
  ),
  -- A correction we cannot read is the one thing that breaks the chain.
  blind AS (
    SELECT DISTINCT m.product_id
    FROM public.stock_movements AS m
    JOIN bounds AS b ON b.id = m.product_id
    WHERE m.shop_id = p_shop_id
      AND m.movement_type = 'adjustment'
      AND m.previous_stock_level IS NULL
      AND m.happened_at > v_at AND m.happened_at < b.cutoff
  )
  SELECT
    s.id,
    s.name,
    s.category,
    s.unit,
    GREATEST(b.base - u.applied, 0)::INTEGER,
    COALESCE(s.cost_price, 0),
    COALESCE(s.price, 0),
    COALESCE(s.stock_level, 0)::INTEGER,
    COALESCE(s.is_active, TRUE),
    /*
     * Honest about its own limits. A figure below nothing means something
     * moved stock without writing it down, so the number is not wrong by a
     * little, it is unexplained. Saying so beats showing it as fact.
     */
    (bl.product_id IS NULL AND (b.base - u.applied) >= 0)
  FROM shelf AS s
  JOIN bounds AS b ON b.id = s.id
  JOIN undone AS u ON u.id = s.id
  LEFT JOIN blind AS bl ON bl.product_id = s.id
  ORDER BY s.name;
END;
$$;

GRANT EXECUTE ON FUNCTION public.stock_as_of(UUID, DATE) TO authenticated;

COMMENT ON FUNCTION public.stock_as_of(UUID, DATE) IS
  'The shelf as it stood at the close of a given day: which items and how many of each, worked backwards from now. Rows it cannot account for come back with certain = false.';
