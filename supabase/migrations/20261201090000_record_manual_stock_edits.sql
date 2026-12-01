-- A stock level that changes with no explanation.
--
-- Every other way stock moves leaves a record. A restock writes a movement, a
-- stock take writes one correction per discrepancy, voiding a delivery writes
-- the reversal. Editing the quantity on the product form wrote `stock_level`
-- and nothing else.
--
-- Two things follow from that. Any attempt to reconstruct what stock was on a
-- past date drifts silently, because the arithmetic has no way to know an edit
-- happened. And more seriously, a stock take's "KSh 3,400 missing" can be
-- quietly edited away afterwards, which hollows out the one number the whole
-- shrinkage story rests on.
--
-- So a direct edit becomes an operation like the others, rather than the only
-- door with no hinge on it.

CREATE OR REPLACE FUNCTION public.adjust_product_stock_atomic(
  p_shop_id UUID,
  p_product_id UUID,
  p_new_quantity INTEGER,
  p_note TEXT DEFAULT NULL
)
RETURNS TABLE (
  out_movement_id UUID,
  out_previous_quantity INTEGER,
  out_new_quantity INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_product RECORD;
  v_old INTEGER;
  v_difference INTEGER;
  v_movement UUID;
BEGIN
  -- Correcting a count is an owner's job. Staff who find a shelf wrong have the
  -- stock take, which records who counted and leaves the discrepancy showing.
  IF NOT public.is_shop_owner(auth.uid(), p_shop_id) THEN
    RAISE EXCEPTION 'Only the shop owner can correct a stock level';
  END IF;

  IF p_new_quantity IS NULL OR p_new_quantity < 0 THEN
    RAISE EXCEPTION 'Stock cannot be less than nothing';
  END IF;

  SELECT * INTO v_product
  FROM public.products
  WHERE id = p_product_id AND shop_id = p_shop_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found';
  END IF;

  -- A service has no shelf, so there is nothing to correct and nothing worth
  -- writing down about it.
  IF NOT COALESCE(v_product.tracks_stock, true) THEN
    RETURN QUERY SELECT NULL::UUID, COALESCE(v_product.stock_level, 0), COALESCE(v_product.stock_level, 0);
    RETURN;
  END IF;

  v_old := COALESCE(v_product.stock_level, 0);
  v_difference := p_new_quantity - v_old;

  -- Saving the form without touching the quantity is not a correction.
  IF v_difference = 0 THEN
    RETURN QUERY SELECT NULL::UUID, v_old, v_old;
    RETURN;
  END IF;

  /*
   * The same shape the stock take writes, deliberately.
   *
   * Both are somebody saying "the shelf is not what you think it is", so they
   * belong in the activity log as one kind of event rather than two. The note
   * carries both numbers, because "changed by 5" is far less use after the fact
   * than "was 20, now 15".
   */
  INSERT INTO public.stock_movements (
    shop_id, product_id, product_name, movement_type, reason,
    quantity, unit_cost, total_cost, notes, happened_at, created_by,
    previous_stock_level
  ) VALUES (
    p_shop_id, v_product.id, v_product.name,
    'adjustment', 'manual_adjustment',
    abs(v_difference),
    COALESCE(v_product.cost_price, 0),
    abs(v_difference) * COALESCE(v_product.cost_price, 0),
    COALESCE(
      NULLIF(trim(COALESCE(p_note, '')), ''),
      CONCAT('Changed by hand: was ', v_old, ', now ', p_new_quantity)
    ),
    now(), auth.uid(),
    v_old
  )
  RETURNING id INTO v_movement;

  UPDATE public.products
  SET stock_level = p_new_quantity
  WHERE id = p_product_id;

  RETURN QUERY SELECT v_movement, v_old, p_new_quantity;
END;
$$;

GRANT EXECUTE ON FUNCTION public.adjust_product_stock_atomic(UUID, UUID, INTEGER, TEXT) TO authenticated;

COMMENT ON FUNCTION public.adjust_product_stock_atomic(UUID, UUID, INTEGER, TEXT) IS
  'The only way a stock level changes outside a sale, a restock or a stock take. Writes the correction to stock_movements so nothing moves unexplained.';
