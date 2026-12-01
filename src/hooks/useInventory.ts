import { useState, useEffect, useRef, useMemo } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { Product, Sale, SalePayment, DashboardStats, StockMovement } from '@/types/inventory';
import { useToast } from '@/hooks/use-toast';
import { instantForDate } from '@/lib/dates';
import type { RestockInput } from '@/types/inventory';
import { cacheRead, cacheWrite } from '@/lib/localCache';
import { toTitleCase } from '@/lib/titleCase';
import { totalProfit } from '@/lib/profit';
import { enqueueOp, pendingOps, removeOp, looksLikeNoSignal, QueuedOp } from '@/lib/saleQueue';

/*
 * The generated Supabase types are produced from the live schema, so they do
 * not know a function until its migration has been applied. Narrowed to one
 * named escape hatch rather than scattering casts through the call sites.
 */
const callRpc = supabase.rpc.bind(supabase) as unknown as (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message?: string; code?: string } | null }>;
import { markFresh, markServedFromCache } from '@/lib/offlineState';

export interface BasketLine {
  productId: string;
  quantity: number;
  /** The negotiated price per unit, when it differs from the catalog price. */
  unitPrice?: number;
}

export interface BasketPayment {
  method: string;
  amount: number;
  reference?: string;
}

/**
 * Money is decimal and JavaScript is not, so 15.7 * 3 is 47.099999999999994.
 * The database refuses a basket whose payments do not add up to its items, and
 * that refusal must come from a real mistake, not from binary floating point.
 */
const round2 = (n: number) => Math.round(n * 100) / 100;

export const useInventory = (
  /*
   * Called once a drain has landed spending or deliveries, because those show
   * up on screens owned by other hooks. Without it the queue empties, the
   * server has the entries, and the spending list on screen still does not.
   */
  onQueueDrained?: () => void
) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [allSalesRaw, setAllSales] = useState<Sale[]>([]);
  const [salePayments, setSalePayments] = useState<SalePayment[]>([]);
  const [allStockMovements, setAllStockMovements] = useState<StockMovement[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const { shop, isOwner } = useAuth();
  const { toast } = useToast();

  /*
   * Hydrate from the saved copy once per shop, not on every refresh.
   *
   * Without this, recording a sale refetches, the refetch reads the cache
   * first, and the screen jumps back to the pre-sale figures for a moment
   * before the server answers. Keyed by shop rather than a plain boolean so
   * that switching shops still gets its own first paint.
   */
  const hydratedFor = useRef<string | null>(null);
  // One drain at a time. The online event can fire more than once.
  const drainingRef = useRef(false);
  const [pendingCount, setPendingCount] = useState(0);

  const refreshPendingCount = async () => {
    if (!shop?.id) { setPendingCount(0); return; }
    setPendingCount((await pendingOps(shop.id)).length);
  };

  const fetchProducts = async () => {
    if (!shop?.id) {
      setProducts([]);
      setAllSales([]);
      setSalePayments([]);
      setAllStockMovements([]);
      setIsLoading(false);
      return;
    }
    /*
     * Show what we had, then go and check.
     *
     * Reading the saved copy first means the Sell list is on screen before the
     * request has even left the phone, which on a slow connection is the whole
     * difference between an app and a spinner. When the request comes back the
     * list is replaced; when it never comes back, the shopkeeper still has
     * their prices and is told the figures are saved ones.
     */
    const firstLoad = hydratedFor.current !== shop.id;
    const saved = firstLoad ? await cacheRead<Product>(shop.id, 'products') : null;
    if (saved && saved.rows.length > 0) {
      setProducts(saved.rows);
      setIsLoading(false);
    }

    try {
      setIsLoading(true);
      const { data, error } = await supabase.from('products')
        .select('*')
        .eq('shop_id', shop.id)
        .eq('is_active', true)
        .order('name', { ascending: true });

      if (error) throw error;

      const mapped: Product[] = (data || []).map((p: any) => ({
        id: p.id,
        name: p.name,
        category: p.category || 'General',
        costPrice: Number(p.cost_price || 0),
        sellingPrice: Number(p.price),
        minPrice: p.min_price === null || p.min_price === undefined ? null : Number(p.min_price),
        maxPrice: p.max_price === null || p.max_price === undefined ? null : Number(p.max_price),
        quantity: p.stock_level,
        lowStockThreshold: p.min_stock_level,
        unit: p.unit || 'pcs',
        canonicalId: p.canonical_id ?? null,
        canonicalSource: p.canonical_source ?? null,
        unitsPerPack: p.units_per_pack ?? null,
        packLabel: p.pack_label ?? null,
        barcode: p.barcode ?? null,
        tracksStock: p.tracks_stock ?? true,
        createdAt: p.created_at,
        updatedAt: p.updated_at
      }));

      setProducts(mapped);
      hydratedFor.current = shop.id;
      markFresh('products');
      // Not awaited: the shopkeeper is looking at the list already, and a
      // write to IndexedDB is not something to make them wait for.
      void cacheWrite(shop.id, 'products', mapped);
    } catch (error: any) {
      console.error("Products error:", error);
      // A failed fetch with a saved copy on screen is not an empty shop, it is
      // an old one. Say which, rather than leaving the figures looking live.
      if (saved && saved.rows.length > 0) markServedFromCache('products', saved.savedAt);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchSales = async () => {
    if (!shop?.id) return;

    const saved = hydratedFor.current !== shop.id
      ? await cacheRead<Sale>(shop.id, 'sales')
      : null;
    if (saved && saved.rows.length > 0) setAllSales(saved.rows);

    try {
      const { data, error } = await supabase.from('sales')
        .select('*')
        .eq('shop_id', shop.id)
        // Postgres returns rows in no guaranteed order. Nothing should rely on
        // that, but leaving it unordered is how the sales chart ended up drawn
        // in whatever sequence the rows happened to arrive.
        .order('created_at', { ascending: false });

      if (error) throw error;

      const mapped: Sale[] = (data || []).map((s: any) => {
        const totalAmount = Number(s.total_amount || 0);
        const costAtSale = Number(s.cost_price_at_sale || 0);
        const qty = Number(s.quantity || 0);
        return {
          id: s.id,
          receiptId: s.receipt_id || s.id,
          productId: s.product_id,
          productName: s.product_name,
          quantity: qty,
          unitPrice: Number(s.unit_price ?? (qty > 0 ? totalAmount / qty : 0)),
          costPrice: costAtSale,
          listPriceAtSale: Number(s.list_price_at_sale ?? 0),
          priceSource: s.price_source || 'list',
          soldBy: s.sold_by || null,
          voidedAt: s.voided_at || null,
          voidedBy: s.voided_by || null,
          paymentMethod: s.payment_method || null,
          paymentReference: s.payment_reference || null,
          totalAmount,
          profit: totalAmount - (costAtSale * qty),
          createdAt: s.created_at
        };
      });

      setAllSales(mapped);
      markFresh('sales');
      void cacheWrite(shop.id, 'sales', mapped);
    } catch (error: any) {
      if (saved && saved.rows.length > 0) markServedFromCache('sales', saved.savedAt);
      console.error("Sales error:", error);
    }
  };

  // How the money actually arrived. Kept separate from sales because one
  // payment can cover several lines, and one receipt can take several payments.
  const fetchSalePayments = async () => {
    if (!shop?.id) return;
    try {
      const { data, error } = await supabase.from('sale_payments')
        .select('*')
        .eq('shop_id', shop.id);

      if (error) throw error;

      setSalePayments((data || []).map((p: any) => ({
        id: p.id,
        receiptId: p.receipt_id,
        amount: Number(p.amount || 0),
        method: p.payment_method,
        reference: p.payment_reference || null,
        createdAt: p.created_at,
      })));
    } catch (error: any) {
      console.error("Sale payments error:", error);
    }
  };

  const fetchStockMovements = async () => {
    if (!shop?.id) return;
    try {
      const { data, error } = await supabase.from('stock_movements')
        .select('*')
        .eq('shop_id', shop.id)
        .order('happened_at', { ascending: false });

      if (error) throw error;

      setAllStockMovements((data || []).map((m: any) => ({
        id: m.id,
        productId: m.product_id,
        productName: m.product_name || 'Unknown',
        movementType: m.movement_type,
        reason: m.reason,
        quantity: Number(m.quantity || 0),
        unitCost: Number(m.unit_cost || 0),
        totalCost: Number(m.total_cost || 0),
        notes: m.notes || '',
        happenedAt: m.happened_at,
        expenseId: m.expense_id || null,
        createdBy: m.created_by || null,
        voidedAt: m.voided_at || null,
        voidedBy: m.voided_by || null,
        voidReason: m.void_reason || null,
        previousCostPrice: m.previous_cost_price === null || m.previous_cost_price === undefined
          ? null
          : Number(m.previous_cost_price),
      })));
    } catch (error: any) {
      console.error("Stock movements error:", error);
    }
  };

  useEffect(() => {
    fetchProducts();
    fetchSales();
    fetchSalePayments();
    fetchStockMovements();
  }, [shop?.id]);

  /*
   * Profit, but only where somebody actually recorded a cost.
   *
   * price minus cost is the right sum right up until there is no cost, and
   * then it quietly becomes price minus nothing. A shop that forgot to fill in
   * one field was not told anything: the sale was simply booked at a hundred
   * per cent margin and folded into take-home, so the item they knew least
   * about looked like the best thing they sold.
   *
   * A real zero is different and stays a number. A haircut costs the barber
   * nothing in materials, so its profit genuinely is the whole price. That is
   * what this needs the product for: tracks_stock is what separates "costs
   * nothing" from "nobody said".
   */
  const serviceIds = useMemo(
    () => new Set(products.filter((product) => product.tracksStock === false).map((product) => product.id)),
    [products]
  );

  const allSales = useMemo(
    () =>
      allSalesRaw.map((sale) => {
        const costed = sale.costPrice > 0 || serviceIds.has(sale.productId);
        return costed
          ? sale
          : { ...sale, profit: null };
      }),
    [allSalesRaw, serviceIds]
  );

  // Everything that adds up money uses this. allSales exists only so the day
  // list can show a cancelled sale struck through rather than vanishing.
  const sales = allSales.filter((s) => !s.voidedAt);

  // Same rule for stock. allStockMovements keeps the cancelled ones so the
  // activity log can show that a correction was made.
  const stockMovements = allStockMovements.filter((m) => !m.voidedAt);

  const voidSale = async (saleId: string, reason?: string) => {
    if (!shop?.id) return false;
    const { error } = await supabase.rpc('void_sale_atomic', {
      p_shop_id: shop.id,
      p_sale_id: saleId,
      p_reason: reason ?? null,
    });

    if (error) {
      toast({ title: 'Could not cancel', description: error.message, variant: 'destructive' });
      return false;
    }

    toast({ title: 'Sale cancelled', description: 'The stock has been put back.' });
    await fetchProducts();
    await fetchSales();
    await fetchSalePayments();
    return true;
  };

  const voidRestock = async (movementId: string, reason?: string) => {
    if (!shop?.id) return false;

    const { data, error } = await supabase.rpc('void_restock_atomic', {
      p_shop_id: shop.id,
      p_movement_id: movementId,
      p_reason: reason ?? null,
    });

    if (error) {
      toast({ title: 'Could not cancel', description: error.message, variant: 'destructive' });
      return false;
    }

    const row = Array.isArray(data) ? data[0] : data;
    toast({
      title: 'Restock cancelled',
      description: row && row.cost_restored === false
        ? 'Stock and spending are back. Check the cost price, it could not be restored for an old entry.'
        : 'The stock, the cost price and the spending have been put back.',
    });

    await fetchProducts();
    await fetchStockMovements();
    await fetchSales();
    return true;
  };

  const addProduct = async (productData: Omit<Product, 'id' | 'createdAt' | 'updatedAt'> & { unit?: string }) => {
    if (!shop?.id || !isOwner) return;
    try {
      const { error } = await supabase.from('products').insert([{
        shop_id: shop.id,
        // Tidied once, here, rather than at every place that shows it. A name
        // written down wrong is wrong on the receipt, the invoice and the
        // export as well as on screen.
        name: toTitleCase(productData.name),
        category: productData.category,
        cost_price: productData.costPrice,
        price: productData.sellingPrice,
        min_price: productData.minPrice ?? null,
        max_price: productData.maxPrice ?? null,
        stock_level: productData.quantity,
        min_stock_level: productData.lowStockThreshold,
        unit: productData.unit || 'pcs',
        canonical_id: productData.canonicalId ?? null,
        canonical_source: productData.canonicalSource ?? null,
        units_per_pack: productData.unitsPerPack ?? null,
        pack_label: productData.packLabel ?? null,
        barcode: productData.barcode?.trim() || null,
        tracks_stock: productData.tracksStock ?? true
      }]);
      if (error) throw error;
      toast({ title: "Product added successfully" });
      await fetchProducts();
    } catch (error: any) {
      toast({ title: "Error adding product", description: error.message, variant: "destructive" });
    }
  };

  const bulkImportProducts = async (rows: Array<Omit<Product, 'id' | 'createdAt' | 'updatedAt'> & { unit?: string }>) => {
    if (!shop?.id || !isOwner) {
      // Returning quietly here is how a refusal reaches somebody as nothing at
      // all, which is exactly how the missing import call stayed hidden.
      const error = { message: 'Only the shop owner can import a catalogue' };
      toast({ title: 'Import failed', description: error.message, variant: 'destructive' });
      return { inserted: 0, error };
    }
    if (rows.length === 0) return { inserted: 0, error: null as any };
    try {
      const payload = rows.map((row) => ({
        shop_id: shop.id,
        // The door a shouted name is most likely to come through: a CSV
        // exported from somewhere else is almost always in capitals.
        name: toTitleCase(row.name),
        category: row.category,
        cost_price: row.costPrice,
        price: row.sellingPrice,
        stock_level: row.quantity,
        min_stock_level: row.lowStockThreshold,
        unit: row.unit || 'pcs'
      }));
      const { error } = await supabase.from('products').insert(payload);
      if (error) throw error;
      await fetchProducts();
      toast({ title: `Imported ${rows.length} products` });
      return { inserted: rows.length, error: null as any };
    } catch (error: any) {
      toast({ title: "Import failed", description: error.message, variant: "destructive" });
      return { inserted: 0, error };
    }
  };

  const updateProduct = async (id: string, updates: Partial<Product> & { unit?: string }) => {
    if (!isOwner) return;
    const before = products.find((p) => p.id === id);
    try {
      const { error } = await supabase.from('products')
        .update({
          name: updates.name ? toTitleCase(updates.name) : updates.name,
          category: updates.category,
          cost_price: updates.costPrice,
          price: updates.sellingPrice,
          min_price: updates.minPrice ?? null,
          max_price: updates.maxPrice ?? null,
          min_stock_level: updates.lowStockThreshold,
          unit: updates.unit,
          canonical_id: updates.canonicalId ?? null,
          canonical_source: updates.canonicalSource ?? null,
          units_per_pack: updates.unitsPerPack ?? null,
          pack_label: updates.packLabel ?? null,
          barcode: updates.barcode?.trim() || null,
          tracks_stock: updates.tracksStock ?? true
        })
        .eq('id', id);
      if (error) throw error;

      /*
       * Stock moves through its own door, even from here.
       *
       * Everything else on this form is a description of the product and can be
       * written straight to the row. The quantity is a fact about the shelf, and
       * a shelf that changes without a record is how a stock take's shrinkage
       * figure gets quietly edited away. So it goes through the same kind of
       * call a restock or a count does, and leaves the same kind of trace.
       */
      if (
        before &&
        updates.quantity !== undefined &&
        updates.quantity !== before.quantity &&
        (updates.tracksStock ?? before.tracksStock) !== false
      ) {
        const { error: stockError } = await callRpc('adjust_product_stock_atomic', {
          p_shop_id: shop!.id,
          p_product_id: id,
          p_new_quantity: updates.quantity,
          p_note: null,
        });
        if (stockError) throw stockError;
      }

      await fetchProducts();
    } catch (error: any) {
      toast({ title: "Update failed", description: error.message, variant: "destructive" });
    }
  };

  // Archive, never delete. stock_movements cascades on product deletion, so a
  // hard delete would take that product's whole restock history with it.
  const deleteProduct = async (id: string) => {
    if (!isOwner) return;
    try {
      const { error } = await supabase.from('products')
        .update({ is_active: false })
        .eq('id', id);
      if (error) throw error;
      toast({ title: "Product removed", description: "Past sales and restocks are kept." });
      await fetchProducts();
    } catch (error: any) {
      toast({ title: "Could not remove product", variant: "destructive" });
    }
  };

  // One sale, however many items and however many ways it was paid for. A single
  // item paid in cash is just the smallest case of this, which is why there is
  // no separate single-item path to drift out of step.
  //
  // unitPrice is the negotiated price per line. Omit it to sell at the catalog
  // price; the RPC re-checks permission and the owner's band either way.
  //
  // Items, payments and any credit all land in one transaction. The old flow wrote
  // the sale first and the debt afterwards, so a failure in between left a sale
  // looking paid that nobody owed.
  const recordBasketSale = async (
    lines: BasketLine[],
    payments: BasketPayment[],
    credit?: { customerId: string; amount: number }
  ) => {
    if (!shop?.id || lines.length === 0) return null;

    /*
     * Name the sale before sending it, and keep that name for every retry.
     *
     * This is what lets a queued sale be sent twice safely: the server
     * recognises the second arrival and answers with what happened the first
     * time, instead of recording it again.
     */
    const opId = crypto.randomUUID();
    const lineRows = lines.map((l) => ({
      product_id: l.productId,
      quantity: l.quantity,
      unit_price: l.unitPrice ?? null,
    }));
    const paymentRows = payments.map((p) => ({
      method: p.method,
      amount: round2(p.amount),
      reference: p.reference ?? null,
    }));

    try {
      const { data, error } = await callRpc('record_sale_once', {
        p_shop_id: shop.id,
        p_client_op_id: opId,
        p_lines: lineRows,
        p_payments: paymentRows,
        p_customer_id: credit?.customerId ?? null,
        p_credit_amount: round2(credit?.amount ?? 0),
      });
      if (error) throw error;

      await fetchProducts();
      await fetchSales();
      await fetchSalePayments();
      const rows = data as Record<string, unknown>[] | Record<string, unknown> | null;
      return Array.isArray(rows) ? rows[0] : rows;
    } catch (error: any) {
      /*
       * No signal is not a failed sale.
       *
       * The goods went across the counter either way. Telling somebody the sale
       * failed, when what actually failed was the network, teaches them the app
       * cannot be trusted in the places they most need it. So it is kept, and
       * sent when there is something to send it over.
       *
       * A genuine refusal -- not enough stock, no permission -- is a different
       * thing entirely and is reported as before, because retrying it forever
       * would change nothing.
       */
      if (looksLikeNoSignal(error)) {
        await enqueueOp({
          opId,
          shopId: shop.id,
          kind: 'sale',
          payload: {
            lines: lineRows,
            payments: paymentRows,
            customerId: credit?.customerId ?? null,
            creditAmount: round2(credit?.amount ?? 0),
          },
          queuedAt: Date.now(),
          attempts: 0,
        });
        await refreshPendingCount();
        toast({
          title: 'Saved on this phone',
          description: 'No network. It will be sent as soon as you have signal.',
        });
        return { out_receipt_id: null, queued: true } as any;
      }

      toast({ title: "Sale failed", description: error.message, variant: "destructive" });
      return null;
    }
  };

  /*
   * Send whatever is waiting.
   *
   * Runs when the browser says the network is back and once on load, because
   * "back online" is a hopeful claim rather than a promise and a phone that was
   * closed while offline never hears the event at all.
   *
   * Failures are left in the queue. The server refuses a second recording of
   * the same named sale, so retrying costs a wasted request and never a
   * duplicate.
   */
  /*
   * One queued thing, sent.
   *
   * Every kind goes to a wrapper that claims the operation's name before doing
   * any work, so a retry after a reply that never arrived is recognised rather
   * than repeated. That is the whole reason a queue is safe to have.
   */
  const sendOp = async (op: QueuedOp) => {
    const p = op.payload;

    if (op.kind === 'expense') {
      return callRpc('record_expense_once', {
        p_shop_id: op.shopId,
        p_client_op_id: op.opId,
        p_expense: p.expense,
      });
    }

    if (op.kind === 'restock') {
      return callRpc('record_restock_once', {
        p_shop_id: op.shopId,
        p_client_op_id: op.opId,
        ...(p.args as Record<string, unknown>),
      });
    }

    return callRpc('record_sale_once', {
      p_shop_id: op.shopId,
      p_client_op_id: op.opId,
      p_lines: p.lines,
      p_payments: p.payments,
      p_customer_id: p.customerId,
      p_credit_amount: p.creditAmount,
    });
  };

  const drainPendingSales = async (options?: { manual?: boolean }) => {
    if (!shop?.id || drainingRef.current) return;
    drainingRef.current = true;

    try {
      const waiting = await pendingOps(shop.id);
      if (waiting.length === 0) return;

      let sent = 0;
      const kindsSent = new Set<QueuedOp['kind']>();

      for (const op of waiting) {
        const { error } = await sendOp(op);

        if (error) {
          /*
           * Still no signal: stop and keep the rest for next time.
           *
           * Stopping rather than skipping on is what keeps the order. A
           * delivery that fails and is stepped over would let the sales out of
           * it land first, and the stock would dip negative on the way through
           * for a reason nobody could reconstruct later.
           */
          if (looksLikeNoSignal(error)) break;
          console.error(`A queued ${op.kind} was refused outright:`, error);
        }

        await removeOp(op.opId);
        kindsSent.add(op.kind);
        sent += 1;
      }

      if (sent > 0) {
        toast({
          title: sent === 1 ? 'One entry sent' : `${sent} entries sent`,
          description: 'What you recorded offline is now on the server.',
        });
        await fetchProducts();
        await fetchSales();
        await fetchSalePayments();
        // A delivery writes a movement and, when it was paid for, an expense;
        // both live on screens this hook does not own.
        if (kindsSent.has('restock')) await fetchStockMovements();
        if (kindsSent.has('restock') || kindsSent.has('expense')) onQueueDrained?.();
      } else if (options?.manual) {
        /*
         * Somebody tapped and nothing happened, so say why.
         *
         * Without this the banner reads as a dead button: it tries, the network
         * is still gone, the queue is unchanged and there is nothing on screen
         * to show any of that took place. A person taps twice more and then
         * writes the sales in a book as well.
         */
        toast({
          title: 'Still no network',
          description: 'Everything you recorded is safe on this phone and will go as soon as there is signal.',
        });
      }
    } catch (error) {
      // A fetch that rejects rather than returning an error would otherwise
      // escape as an unhandled rejection, which is silent everywhere.
      console.error('Could not send what was waiting:', error);
      if (options?.manual) {
        toast({
          title: 'Could not send them yet',
          description: 'They are still saved on this phone. Nothing is lost.',
        });
      }
    } finally {
      drainingRef.current = false;
      await refreshPendingCount();
    }
  };

  /**
   * Point existing products at the shared catalogue.
   *
   * Everything typed in before the catalogue existed is unlinked, which means it
   * contributes nothing to comparisons and gains nothing from them. Recorded as
   * 'matched' rather than 'chosen': nobody tapped these, we proposed them and
   * somebody agreed, which is a weaker claim and should read as one.
   */
  const linkProductsToCatalog = async (pairs: { productId: string; canonicalId: string }[]) => {
    if (!shop?.id || !isOwner || pairs.length === 0) return 0;

    let linked = 0;
    for (const pair of pairs) {
      const { error } = await supabase
        .from('products')
        // Cast for the same reason as callRpc: the generated types come from
        // the live schema and were produced before these columns existed.
        .update({ canonical_id: pair.canonicalId, canonical_source: 'matched' } as never)
        .eq('id', pair.productId)
        .eq('shop_id', shop.id);

      if (error) {
        console.error('Could not link a product to the catalogue:', error);
        continue;
      }
      linked += 1;
    }

    if (linked > 0) {
      toast({
        title: linked + (linked === 1 ? ' product matched' : ' products matched'),
        description: 'You can change any of them by editing the product.',
      });
      await fetchProducts();
    }
    return linked;
  };

  const restockProduct = async (input: RestockInput) => {
    const {
      productId, happenedAt, allocationMode, notes, paidNow = true,
      supplierId, paymentMethod, quantity, unitCost, packCount, unitsPerPack, packCost,
    } = input;
    // No client-side owner check: the RPC decides, using the same permission the
    // owner toggles. Two gates that can disagree is one gate too many.
    if (!shop?.id) return null;

    /*
     * Named before the first attempt, and the name is kept for every retry.
     * The same uuid is what lets the server tell a retry from a second
     * delivery when a reply goes missing.
     */
    const opId = crypto.randomUUID();
    const args = {
      p_product_id: productId,
      // Two ways of saying the same delivery. Whichever was used, the
      // totals go in and the database derives the cost per unit, because
      // 2,500 for a carton of 24 is not a number that survives a round trip
      // through a rounded unit price.
      p_quantity: packCount ? null : quantity,
      p_unit_cost: packCount ? null : unitCost,
      p_pack_count: packCount ?? null,
      p_units_per_pack: packCount ? unitsPerPack : null,
      p_pack_cost: packCount ? packCost : null,
      // Worked out now, so a delivery sent three hours later is still recorded
      // on the day it actually arrived.
      p_happened_at: instantForDate(happenedAt),
      p_notes: notes || null,
      p_allocation_mode: allocationMode,
      p_paid_now: paidNow,
      p_supplier_id: supplierId ?? null,
      p_payment_method: paymentMethod ?? null,
    };

    try {
      const { data, error } = await callRpc('record_restock_once', {
        p_shop_id: shop.id,
        p_client_op_id: opId,
        ...args,
      });
      if (error) throw error;

      toast({ title: 'Restock Recorded' });
      await fetchProducts();
      await fetchStockMovements();
      return Array.isArray(data) ? data[0] : data;
    } catch (error: any) {
      /*
       * A delivery lost to a dead network is worse than a lost sale.
       *
       * The goods are on the shelf either way, so the stock figure is now
       * wrong and stays wrong until somebody counts. Nobody re-types a
       * delivery note from memory, so it is kept and sent later.
       */
      if (looksLikeNoSignal(error)) {
        await enqueueOp({
          opId,
          shopId: shop.id,
          kind: 'restock',
          payload: { args },
          queuedAt: Date.now(),
          attempts: 0,
        });
        await refreshPendingCount();
        toast({
          title: 'Saved on This Phone',
          description: 'No network. The delivery will be sent as soon as you have signal.',
        });
        return { queued: true };
      }

      toast({ title: 'Restock Failed', description: error.message, variant: 'destructive' });
      return null;
    }
  };

  const getStats = (): DashboardStats => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todaySalesData = sales.filter(s => new Date(s.createdAt) >= today);

    return {
      totalProducts: products.length,
      // Only things that are actually counted can be low.
      lowStockCount: products.filter(p => p.tracksStock !== false && p.quantity <= p.lowStockThreshold).length,
      // Stock on hand is worth what you paid for it, not what you hope to sell
      // it for. Valuing it at retail books the profit before the sale happens.
      // A salon is not holding ninety haircuts worth of stock.
      totalStockValue: products.reduce((sum, p) => sum + (p.tracksStock === false ? 0 : p.costPrice * p.quantity), 0),
      totalStockRetailValue: products.reduce((sum, p) => sum + (p.tracksStock === false ? 0 : p.sellingPrice * p.quantity), 0),
      todaySales: todaySalesData.reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0),
      // Only what can be worked out; an unrecorded cost is not a zero cost.
      todayProfit: totalProfit(todaySalesData).known
    };
  };

  /*
   * Send what is waiting, when there is something to send it over.
   *
   * Both triggers matter. The event covers signal returning while the app is
   * open; the mount covers a phone that was shut in a dead spot and opened
   * somewhere with coverage, which never fires an event at all.
   */
  useEffect(() => {
    if (!shop?.id) return;

    void refreshPendingCount();
    void drainPendingSales();

    const onBack = () => { void drainPendingSales(); };
    window.addEventListener('online', onBack);
    return () => window.removeEventListener('online', onBack);
  }, [shop?.id]);

  /*
   * Bring sales recorded with no cost back into profit.
   *
   * Deliberately not automatic. Writing today's cost onto an old sale is an
   * assumption -- it is not what was paid at the time -- so it happens only
   * when somebody asks for it, having been told that in the same sentence as
   * the button. Still far closer to the truth than a hundred per cent margin.
   */
  const applyCostsToPastSales = async () => {
    if (!shop?.id || !isOwner) return null;

    const { data, error } = await callRpc('apply_current_cost_to_uncosted_sales', {
      p_shop_id: shop.id,
      p_product_id: null,
    });

    if (error) {
      toast({
        title: 'Could not update those sales',
        description: error.message,
        variant: 'destructive',
      });
      return null;
    }

    const row = (Array.isArray(data) ? data[0] : data) as
      | { out_sales_updated?: number; out_products_touched?: number }
      | null;
    const updated = Number(row?.out_sales_updated ?? 0);

    await fetchSales();

    toast({
      title: updated === 0
        ? 'Nothing to update'
        : `${updated} ${updated === 1 ? 'sale' : 'sales'} now counted`,
      description: updated === 0
        ? 'Those items still have no cost on them. Add a cost first.'
        : 'Profit has been worked out again using what those items cost you now.',
    });

    return updated;
  };

  return {
    products,
    sales,
    allSales,
    salePayments,
    voidSale,
    voidRestock,
    stockMovements,
    allStockMovements,
    isLoading,
    addProduct,
    bulkImportProducts,
    updateProduct,
    deleteProduct,
    recordBasketSale,
    restockProduct,
    getStats,
    getLowStockProducts: () =>
      products.filter(p => p.tracksStock !== false && p.quantity <= p.lowStockThreshold),
    getRestockMovements: () => stockMovements.filter((m) => m.reason === 'restock' && m.movementType === 'in'),
    /*
     * Name or barcode, with an exact barcode first.
     *
     * A scanner types the whole number and presses enter, so the match is
     * exact and should be the only thing on screen. Everything else is
     * somebody typing part of a name, where a substring is what they mean.
     */
    linkProductsToCatalog,
    pendingSaleCount: pendingCount,
    drainPendingSales,
    searchProducts: (q: string) => {
      const query = q.trim().toLowerCase();
      if (!query) return products;

      const scanned = products.find((p) => (p.barcode ?? '').toLowerCase() === query);
      if (scanned) return [scanned];

      return products.filter(
        (p) =>
          p.name.toLowerCase().includes(query) ||
          (p.barcode ?? '').toLowerCase().includes(query)
      );
    },
    applyCostsToPastSales,
    refreshProducts: fetchProducts
  };
};
