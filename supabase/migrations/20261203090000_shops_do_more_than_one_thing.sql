-- A shop is rarely one trade.
--
-- Every real business in the pilot breaks the single answer. The bar also does
-- food. The chemist also sells cosmetics. The salon sells the products it uses
-- on you, and the kinyozi next door sells shaving cream and sodas. Asking
-- "what kind of business is this?" and storing one word means every one of
-- them is half described, and the half we dropped is the half that decides
-- which five hundred catalogue entries they get offered.
--
-- business_category stays, and stays the main trade: it is what the expense
-- list, the tax card and every existing reader already use, and a shop still
-- has one thing it mostly is. business_categories is everything it does,
-- including the main one, so anything asking "does this shop do X" has one
-- place to look rather than two.

ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS business_categories TEXT[] NOT NULL DEFAULT '{}';

-- Nobody has answered the new question yet, so the only honest answer is the
-- one they already gave.
UPDATE public.shops
SET business_categories = ARRAY[business_category]
WHERE business_categories = '{}'
  AND business_category IS NOT NULL;

/*
 * The main trade is always in the list.
 *
 * Without this, changing the main trade in one field and forgetting the other
 * leaves a shop whose catalogue no longer matches what it calls itself, and
 * that failure is silent: suggestions just quietly get worse. A trigger rather
 * than a check, because the fix is obvious and refusing the save would only
 * push the problem onto the form.
 */
CREATE OR REPLACE FUNCTION public.shops_keep_main_trade_listed()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.business_category IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.business_categories IS NULL OR NEW.business_categories = '{}' THEN
    NEW.business_categories := ARRAY[NEW.business_category];
  ELSIF NOT (NEW.business_category = ANY (NEW.business_categories)) THEN
    -- First, because the main trade leads the list everywhere it is shown.
    NEW.business_categories := ARRAY[NEW.business_category] || NEW.business_categories;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS shops_keep_main_trade_listed_trg ON public.shops;

CREATE TRIGGER shops_keep_main_trade_listed_trg
  BEFORE INSERT OR UPDATE OF business_category, business_categories ON public.shops
  FOR EACH ROW
  EXECUTE FUNCTION public.shops_keep_main_trade_listed();

COMMENT ON COLUMN public.shops.business_categories IS
  'Every trade this shop does, main one first. business_category remains the main trade on its own.';

-- Finding the shops that do a given trade, for the anonymised figures.
CREATE INDEX IF NOT EXISTS shops_business_categories_idx
  ON public.shops USING gin (business_categories);
