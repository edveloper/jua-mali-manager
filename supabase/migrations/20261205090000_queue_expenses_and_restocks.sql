-- Spending and deliveries recorded with no signal.
--
-- Sales already survive a dead network: the phone names the sale before it
-- sends it, holds it, and sends it again when there is coverage, and the
-- server recognises the second arrival rather than taking the money twice.
--
-- Expenses and restocks had none of that. They were a plain insert and a plain
-- RPC, so with no network they failed and the entry was gone. In Voi that is
-- not an edge case, it is most afternoons, and the shape of the failure is
-- worse than it sounds: somebody pays a supplier, types it in, sees an error,
-- and now the one record of that payment is their memory. A delivery that
-- never got recorded is stock the app does not know arrived, which turns up
-- later as an unexplained surplus at the next count.
--
-- Same mechanism, widened. Not a second one: two ways of surviving a dropped
-- connection is one way too many, and the second is always the one with the
-- bug in it.

ALTER TABLE public.client_operations
  -- Rows written before this all came from the sale path.
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'sale',
  -- Sales have their own columns from before. Everything since keeps what it
  -- did in here, because adding four columns per operation type is how one
  -- table becomes a drawer.
  ADD COLUMN IF NOT EXISTS result JSONB;

COMMENT ON COLUMN public.client_operations.kind IS
  'Which operation this name belongs to: sale, expense or restock.';


/*
 * Spending, recorded once however many times it is sent.
 *
 * An expense has no RPC of its own: it is an insert, and RLS decides who may
 * write one. That check has to be repeated here, because SECURITY DEFINER
 * steps around the policy that was doing it.
 */
CREATE OR REPLACE FUNCTION public.record_expense_once(
  p_shop_id UUID,
  p_client_op_id UUID,
  p_expense JSONB
)
RETURNS TABLE (out_expense_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prior JSONB;
  v_id UUID;
BEGIN
  IF p_client_op_id IS NULL THEN
    RAISE EXCEPTION 'Every expense must be named before it is sent';
  END IF;

  IF NOT (
    public.is_shop_owner(auth.uid(), p_shop_id)
    OR public.member_can(auth.uid(), p_shop_id, 'record_expenses')
  ) THEN
    RAISE EXCEPTION 'You are not allowed to record spending for this shop';
  END IF;

  -- Claim the name first and let the unique index serialise two retries that
  -- arrive together. Looking before leaping leaves a gap, and the gap is a
  -- second copy of the same expense.
  BEGIN
    INSERT INTO public.client_operations (shop_id, client_op_id, kind)
    VALUES (p_shop_id, p_client_op_id, 'expense');
  EXCEPTION WHEN unique_violation THEN
    SELECT result INTO v_prior
    FROM public.client_operations
    WHERE shop_id = p_shop_id AND client_op_id = p_client_op_id;

    RETURN QUERY SELECT (v_prior ->> 'expense_id')::UUID;
    RETURN;
  END;

  INSERT INTO public.expenses (
    shop_id, category, is_cost_of_sales, description, amount, date,
    expense_type, recurrence_unit, allocation_mode, payment_method,
    effective_from, effective_to
  ) VALUES (
    p_shop_id,
    p_expense ->> 'category',
    COALESCE((p_expense ->> 'is_cost_of_sales')::BOOLEAN, FALSE),
    p_expense ->> 'description',
    (p_expense ->> 'amount')::NUMERIC,
    -- The day it was spent, not the day the network came back.
    (p_expense ->> 'date')::DATE,
    p_expense ->> 'expense_type',
    p_expense ->> 'recurrence_unit',
    p_expense ->> 'allocation_mode',
    NULLIF(p_expense ->> 'payment_method', ''),
    NULLIF(p_expense ->> 'effective_from', '')::DATE,
    NULLIF(p_expense ->> 'effective_to', '')::DATE
  )
  RETURNING id INTO v_id;

  UPDATE public.client_operations
  SET result = jsonb_build_object('expense_id', v_id)
  WHERE shop_id = p_shop_id AND client_op_id = p_client_op_id;

  RETURN QUERY SELECT v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_expense_once(UUID, UUID, JSONB) TO authenticated;


/*
 * A delivery, recorded once however many times it is sent.
 *
 * A wrapper rather than a change to the restock itself, for the same reason
 * sales got one: record_product_restock_atomic carries packs, supplier debt,
 * paid-now expenses and voiding, and none of that should be reopened for a
 * concern that sits outside it.
 */
CREATE OR REPLACE FUNCTION public.record_restock_once(
  p_shop_id UUID,
  p_client_op_id UUID,
  p_product_id UUID,
  p_quantity INTEGER DEFAULT NULL,
  p_unit_cost NUMERIC DEFAULT NULL,
  p_pack_count INTEGER DEFAULT NULL,
  p_units_per_pack INTEGER DEFAULT NULL,
  p_pack_cost NUMERIC DEFAULT NULL,
  p_happened_at TIMESTAMPTZ DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_allocation_mode TEXT DEFAULT 'cash',
  p_paid_now BOOLEAN DEFAULT TRUE,
  p_supplier_id UUID DEFAULT NULL,
  p_payment_method TEXT DEFAULT NULL,
  p_due_date DATE DEFAULT NULL
)
RETURNS TABLE (out_movement_id UUID, out_expense_id UUID, out_debt_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prior JSONB;
  v_result RECORD;
BEGIN
  IF p_client_op_id IS NULL THEN
    RAISE EXCEPTION 'Every delivery must be named before it is sent';
  END IF;

  BEGIN
    INSERT INTO public.client_operations (shop_id, client_op_id, kind)
    VALUES (p_shop_id, p_client_op_id, 'restock');
  EXCEPTION WHEN unique_violation THEN
    SELECT result INTO v_prior
    FROM public.client_operations
    WHERE shop_id = p_shop_id AND client_op_id = p_client_op_id;

    RETURN QUERY SELECT
      (v_prior ->> 'movement_id')::UUID,
      (v_prior ->> 'expense_id')::UUID,
      (v_prior ->> 'debt_id')::UUID;
    RETURN;
  END;

  /*
   * Named arguments, not positional.
   *
   * record_product_restock_atomic takes fourteen parameters and the packs were
   * added to the end of the list long after the first four, so its order is a
   * history rather than a shape. Calling it by position would be a silent
   * mis-wiring the first time anybody inserts a parameter, and the failure
   * would be a delivery recorded with the wrong numbers rather than an error.
   *
   * Permission is the restock's own business: it uses the same one the owner
   * toggles for staff, and two gates that can disagree is one gate too many.
   */
  SELECT * INTO v_result
  FROM public.record_product_restock_atomic(
    p_shop_id => p_shop_id,
    p_product_id => p_product_id,
    p_quantity => p_quantity,
    p_unit_cost => p_unit_cost,
    p_happened_at => COALESCE(p_happened_at, now()),
    p_notes => p_notes,
    p_allocation_mode => p_allocation_mode,
    p_paid_now => p_paid_now,
    p_supplier_id => p_supplier_id,
    p_payment_method => p_payment_method,
    p_due_date => p_due_date,
    p_pack_count => p_pack_count,
    p_units_per_pack => p_units_per_pack,
    p_pack_cost => p_pack_cost
  );

  UPDATE public.client_operations
  SET result = jsonb_build_object(
    'movement_id', v_result.movement_id,
    'expense_id', v_result.expense_id,
    'debt_id', v_result.debt_id
  )
  WHERE shop_id = p_shop_id AND client_op_id = p_client_op_id;

  RETURN QUERY SELECT
    v_result.movement_id, v_result.expense_id, v_result.debt_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_restock_once(
  UUID, UUID, UUID, INTEGER, NUMERIC, INTEGER, INTEGER, NUMERIC,
  TIMESTAMPTZ, TEXT, TEXT, BOOLEAN, UUID, TEXT, DATE
) TO authenticated;
