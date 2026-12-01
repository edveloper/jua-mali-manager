import { useCallback, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';

/*
 * The generated Supabase types are produced from the live schema, so they do
 * not know stock_as_of until its migration has been applied.
 */
const callRpc = supabase.rpc.bind(supabase) as unknown as (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message?: string } | null }>;

export interface ShelfRow {
  productId: string;
  name: string;
  category: string | null;
  unit: string | null;
  /** How many were there at the close of the day asked about. */
  quantity: number;
  /** How many are there now, so the two can be read side by side. */
  quantityNow: number;
  costPrice: number;
  sellPrice: number;
  /** False once the product has been removed from the list since. */
  stillStocked: boolean;
  /*
   * Whether the figure can be stood behind.
   *
   * It is worked backwards through everything that moved the shelf. An old
   * stock count with no before-figure recorded breaks that chain, and so does
   * arithmetic that lands below zero, which means something moved stock
   * without writing it down. Either way the row says so rather than presenting
   * a guess as a fact.
   */
  certain: boolean;
}

export interface Shelf {
  rows: ShelfRow[];
  /** Items with at least one unit on the shelf that day. */
  lines: number;
  units: number;
  costValue: number;
  /** How many rows could not be worked out. Zero is the normal answer. */
  unsure: number;
}

const toShelf = (rows: ShelfRow[]): Shelf => {
  // Only what was actually there. A product that existed with nothing on the
  // shelf is not part of "what was in stock".
  const held = rows.filter((r) => r.quantity > 0);
  return {
    rows: held,
    lines: held.length,
    units: held.reduce((sum, r) => sum + r.quantity, 0),
    costValue: held.reduce((sum, r) => sum + r.quantity * r.costPrice, 0),
    unsure: held.filter((r) => !r.certain).length,
  };
};

export const useStockHistory = () => {
  const { shop } = useAuth();
  const { toast } = useToast();
  const [shelf, setShelf] = useState<Shelf | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  /** `day` is a plain yyyy-mm-dd; the close of that day is worked out server side. */
  const load = useCallback(async (day: string) => {
    if (!shop?.id) return;
    setIsLoading(true);
    const { data, error } = await callRpc('stock_as_of', {
      p_shop_id: shop.id,
      p_day: day,
    });
    setIsLoading(false);

    if (error) {
      toast({
        title: 'Could not work out that day',
        description: error.message,
        variant: 'destructive',
      });
      setShelf(null);
      return;
    }

    const rows = (data as any[] | null) ?? [];
    setShelf(
      toShelf(
        rows.map((r) => ({
          productId: r.product_id,
          name: r.product_name,
          category: r.category,
          unit: r.unit,
          quantity: Number(r.quantity || 0),
          quantityNow: Number(r.quantity_now || 0),
          costPrice: Number(r.cost_price || 0),
          sellPrice: Number(r.sell_price || 0),
          stillStocked: r.still_stocked !== false,
          certain: r.certain !== false,
        }))
      )
    );
  }, [shop?.id, toast]);

  const clear = useCallback(() => setShelf(null), []);

  return { shelf, isLoading, load, clear };
};
