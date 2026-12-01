-- The backfill, separate from the rule on purpose.
--
-- Creating the function changes nothing, so it can be run and the result
-- looked at before a single row moves:
--
--   SELECT name, public.title_case(name) AS would_become
--   FROM public.products
--   WHERE name IS DISTINCT FROM public.title_case(name)
--   ORDER BY name;
--
-- Run this file once that reads right.

/*
 * The backfill.
 *
 * Live names first: these are what the shop reads on every screen.
 *
 * The denormalised copies on sales, credit_sales, stock_movements and
 * stock_take_lines come after. They are not documents, they are the same name
 * written down again so a report can read it without a join, so leaving them
 * shouting would put the fix on the product screen and nowhere else.
 *
 * Invoices are deliberately not touched anywhere. An invoice is a record of
 * what a customer was handed, and changing what it says afterwards is a
 * different thing from tidying a label.
 */

UPDATE public.products   SET name = public.title_case(name) WHERE name IS DISTINCT FROM public.title_case(name);
UPDATE public.customers  SET name = public.title_case(name) WHERE name IS DISTINCT FROM public.title_case(name);
UPDATE public.shops      SET name = public.title_case(name) WHERE name IS DISTINCT FROM public.title_case(name);
UPDATE public.businesses SET name = public.title_case(name) WHERE name IS DISTINCT FROM public.title_case(name);
UPDATE public.suppliers  SET name = public.title_case(name) WHERE name IS DISTINCT FROM public.title_case(name);

UPDATE public.sales            SET product_name = public.title_case(product_name) WHERE product_name IS DISTINCT FROM public.title_case(product_name);
UPDATE public.credit_sales     SET product_name = public.title_case(product_name) WHERE product_name IS DISTINCT FROM public.title_case(product_name);
UPDATE public.stock_movements  SET product_name = public.title_case(product_name) WHERE product_name IS DISTINCT FROM public.title_case(product_name);
UPDATE public.stock_take_lines SET product_name = public.title_case(product_name) WHERE product_name IS DISTINCT FROM public.title_case(product_name);


-- What changed, so the pass can be read rather than trusted.
--   SELECT name AS now_reads, count(*) FROM public.products GROUP BY 1 ORDER BY 1 LIMIT 50;
