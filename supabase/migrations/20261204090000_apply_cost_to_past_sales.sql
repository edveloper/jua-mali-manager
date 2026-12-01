-- Sales recorded before anybody filled in what the item cost.
--
-- A sale snapshots cost_price_at_sale, which is right: what a thing cost you
-- in March is not what it costs you in December, and a report on March should
-- not change because a supplier put their price up since.
--
-- But a snapshot of a blank is not a snapshot of a price. Somebody who added
-- batteries without a cost, sold some, and then filled the cost in afterwards
-- has sales stuck at zero for ever, and no amount of fixing the product brings
-- them back into profit. The figure stays wrong and there is nothing they can
-- do about it from the app.
--
-- So this exists, and it is deliberately narrow:
--
--   Only sales whose recorded cost is zero. A real snapshot is never touched.
--   Only products that now have a cost, since zero to zero changes nothing.
--   Only stocked goods, because a service costing nothing is a true zero.
--   Only the owner, and only when they ask.
--
-- It is an assumption and the app says so where the button is: today's cost
-- applied backwards is not what was paid at the time, it is a great deal
-- closer than nothing.

CREATE OR REPLACE FUNCTION public.apply_current_cost_to_uncosted_sales(
  p_shop_id UUID,
  p_product_id UUID DEFAULT NULL
)
RETURNS TABLE (
  out_sales_updated INTEGER,
  out_products_touched INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sales INTEGER := 0;
  v_products INTEGER := 0;
BEGIN
  IF NOT public.is_shop_owner(auth.uid(), p_shop_id) THEN
    RAISE EXCEPTION 'Only the shop owner can change what a sale cost';
  END IF;

  WITH costed AS (
    SELECT p.id, p.cost_price
    FROM public.products AS p
    WHERE p.shop_id = p_shop_id
      AND COALESCE(p.cost_price, 0) > 0
      -- A service has no cost of goods, so zero there is the real answer.
      AND COALESCE(p.tracks_stock, TRUE)
      AND (p_product_id IS NULL OR p.id = p_product_id)
  ),
  touched AS (
    UPDATE public.sales AS s
    SET cost_price_at_sale = c.cost_price
    FROM costed AS c
    WHERE s.product_id = c.id
      AND s.shop_id = p_shop_id
      AND COALESCE(s.cost_price_at_sale, 0) = 0
      -- A cancelled sale is out of every total already; leave it as it was.
      AND s.voided_at IS NULL
    RETURNING s.product_id
  )
  SELECT count(*)::INTEGER, count(DISTINCT product_id)::INTEGER
  INTO v_sales, v_products
  FROM touched;

  RETURN QUERY SELECT v_sales, v_products;
END;
$$;

GRANT EXECUTE ON FUNCTION public.apply_current_cost_to_uncosted_sales(UUID, UUID) TO authenticated;

COMMENT ON FUNCTION public.apply_current_cost_to_uncosted_sales(UUID, UUID) IS
  'Fills in cost_price_at_sale on past sales that recorded no cost, using the product''s current cost. Owner-initiated only; never touches a sale that already has one.';
