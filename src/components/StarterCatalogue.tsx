import { useMemo, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/contexts/AuthContext';
import { useCanonicalProducts } from '@/hooks/useCanonicalProducts';
import { resolveBusinessTypes, businessTypeLabel } from '@/lib/businessTypes';
import { CanonicalProduct } from '@/lib/catalog';

/**
 * The things your trade usually sells, to tick rather than to type.
 *
 * The catalogue already knew which entries belong to which trade, and already
 * used it -- but only to rank suggestions once somebody had typed two letters
 * into the name field. That is help at the one moment it is least needed. The
 * moment it is most needed is the first one: a shop with nothing in it, an
 * owner standing behind the counter, and a blank list.
 *
 * Recognition is far faster than recall, and far more complete. Asked to list
 * what they sell, nobody gets through forty items; shown forty items, they
 * tick thirty and remember the other ten on the spot.
 *
 * Prices come second, deliberately. Ticking is fast and feels like progress;
 * typing a price for each is the real work, and putting it in the same step
 * would make the first screen look like a tax return. What is left blank is
 * still added, and the shop's existing "some items are missing prices" nudge
 * picks it up.
 */

interface StarterCatalogueProps {
  /** Names already in the shop, so nothing is offered twice. */
  existingNames: string[];
  onImportProducts: (rows: Array<{
    name: string;
    category: string;
    costPrice: number;
    sellingPrice: number;
    minPrice: number | null;
    maxPrice: number | null;
    quantity: number;
    lowStockThreshold: number;
    durationMinutes: number;
    unit?: string;
  }>) => Promise<{ inserted: number; error: unknown }>;
  onDone?: () => void;
}

type Stage = 'pick' | 'price';

export function StarterCatalogue({ existingNames, onImportProducts, onDone }: StarterCatalogueProps) {
  const { shop } = useAuth();
  const catalog = useCanonicalProducts();

  const trades = useMemo(
    () => resolveBusinessTypes(shop?.business_category, shop?.business_categories),
    [shop?.business_category, shop?.business_categories]
  );

  const [stage, setStage] = useState<Stage>('pick');
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [prices, setPrices] = useState<Record<string, { sell: string; have: string }>>({});
  const [isSaving, setIsSaving] = useState(false);

  const already = useMemo(
    () => new Set(existingNames.map((n) => n.trim().toLowerCase())),
    [existingNames]
  );

  /*
   * Only this shop's trades, and this time it is a filter rather than a nudge.
   *
   * Ranking is right when somebody has typed a word: they meant something, and
   * the best match from another trade may well be it. Here nobody has said
   * anything yet, so a list that opens with five hundred entries is not a
   * starting point, it is the blank page with extra steps.
   */
  const offered = useMemo(() => {
    const groups = new Map<string, CanonicalProduct[]>();
    for (const entry of catalog) {
      if (!trades.some((trade) => entry.businessTypes.includes(trade))) continue;
      if (already.has(entry.name.trim().toLowerCase())) continue;
      const list = groups.get(entry.category) ?? [];
      list.push(entry);
      groups.set(entry.category, list);
    }
    return [...groups.entries()]
      .map(([category, items]) => ({
        category,
        items: items.sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => a.category.localeCompare(b.category));
  }, [catalog, trades, already]);

  const chosen = useMemo(
    () => offered.flatMap((g) => g.items).filter((entry) => picked[entry.id]),
    [offered, picked]
  );

  const save = async () => {
    if (chosen.length === 0) return;
    setIsSaving(true);

    const rows = chosen.map((entry) => {
      const typed = prices[entry.id] ?? { sell: '', have: '' };
      const isService = entry.kind === 'service';
      return {
        name: entry.name,
        category: entry.category,
        costPrice: 0,
        sellingPrice: Number(typed.sell) || 0,
        minPrice: null,
        maxPrice: null,
        // A service has no shelf, so a count of it is meaningless.
        quantity: isService ? 0 : Number(typed.have) || 0,
        lowStockThreshold: 5,
        durationMinutes: 0,
        unit: entry.soldBy === 'weight' ? 'kg' : 'pcs',
      };
    });

    const { error } = await onImportProducts(rows);
    setIsSaving(false);
    if (!error) {
      setPicked({});
      setPrices({});
      setStage('pick');
      onDone?.();
    }
  };

  if (catalog.length === 0) return null;

  if (offered.length === 0 && stage === 'pick') {
    return (
      <div className="sheet">
        <p className="sheet-heading">Nothing Left to Suggest</p>
        <p className="text-sm text-muted-foreground mt-1">
          You already have everything we know of for{' '}
          {trades.map((t) => businessTypeLabel(t)).join(' and ')}. Add anything
          else by hand.
        </p>
      </div>
    );
  }

  // ------------------------------------------------------------- prices
  if (stage === 'price') {
    return (
      <div className="space-y-3">
        <div className="sheet">
          <p className="sheet-heading">What Do They Go For?</p>
          <p className="text-xs text-muted-foreground mt-1">
            Leave any of them blank and fill it in later. Nothing is lost.
          </p>
        </div>

        <div className="sheet p-0 overflow-hidden">
          <div className="flex items-baseline gap-3 px-4 py-2 border-b border-border bg-muted/40">
            <span className="sheet-heading flex-1">Item</span>
            <span className="sheet-heading shrink-0 w-20 text-center">Sells For</span>
            <span className="sheet-heading shrink-0 w-16 text-center">You Have</span>
          </div>
          <div className="divide-y divide-border/70">
            {chosen.map((entry) => {
              const isService = entry.kind === 'service';
              const typed = prices[entry.id] ?? { sell: '', have: '' };
              return (
                <div key={entry.id} className="flex items-center gap-3 px-4 py-2">
                  <span className="flex-1 min-w-0 text-sm">
                    <span className="truncate">{entry.name}</span>
                    {isService && (
                      <span className="text-xs text-muted-foreground ml-1.5">service</span>
                    )}
                  </span>
                  <Input
                    type="number"
                    inputMode="numeric"
                    className="w-20 h-9 text-center shrink-0"
                    aria-label={`What ${entry.name} sells for`}
                    value={typed.sell}
                    onChange={(e) =>
                      setPrices((p) => ({ ...p, [entry.id]: { ...typed, sell: e.target.value } }))
                    }
                  />
                  <Input
                    type="number"
                    inputMode="numeric"
                    // A service has no shelf, so there is nothing to type here.
                    disabled={isService}
                    className="w-16 h-9 text-center shrink-0"
                    aria-label={`How many ${entry.name} you have`}
                    value={isService ? '' : typed.have}
                    onChange={(e) =>
                      setPrices((p) => ({ ...p, [entry.id]: { ...typed, have: e.target.value } }))
                    }
                  />
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={() => setStage('pick')}>
            Back
          </Button>
          <Button className="flex-1" onClick={save} disabled={isSaving}>
            {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : `Add ${chosen.length}`}
          </Button>
        </div>
      </div>
    );
  }

  // --------------------------------------------------------------- pick
  return (
    <div className="space-y-3">
      <div className="sheet">
        <p className="sheet-heading">Start From What Your Trade Sells</p>
        <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
          The usual list for {trades.map((t) => businessTypeLabel(t)).join(' and ')}.
          Tick what you have &mdash; prices come next. Anything missing, add it
          yourself afterwards.
        </p>
      </div>

      {offered.map((group) => (
        <div key={group.category} className="sheet p-0 overflow-hidden">
          <p className="sheet-heading px-4 py-2 border-b border-border bg-muted/40">
            {group.category}
          </p>
          <div className="divide-y divide-border/70">
            {group.items.map((entry) => {
              const on = Boolean(picked[entry.id]);
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setPicked((p) => ({ ...p, [entry.id]: !on }))}
                  aria-pressed={on}
                  className="w-full flex items-center gap-3 px-4 py-2.5 min-h-[48px] text-left active:bg-muted/60 transition-colors"
                >
                  <span
                    className={`h-5 w-5 shrink-0 rounded border flex items-center justify-center ${
                      on ? 'bg-primary border-primary' : 'border-input'
                    }`}
                  >
                    {on && <Check className="h-3.5 w-3.5 text-primary-foreground" />}
                  </span>
                  <span className="flex-1 min-w-0 text-sm truncate">{entry.name}</span>
                  {entry.kind === 'service' && (
                    <span className="text-xs text-muted-foreground shrink-0">service</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ))}

      {/*
        * Sticky, because the list is long and the count is the feedback. On a
        * phone the button is otherwise forty taps of scrolling away from the
        * thing you just ticked.
        */}
      <div className="sticky bottom-2 pt-1">
        <Button
          className="w-full shadow-lg"
          disabled={chosen.length === 0}
          onClick={() => setStage('price')}
        >
          {chosen.length === 0
            ? 'Tick What You Sell'
            : `Next: Price ${chosen.length} ${chosen.length === 1 ? 'Item' : 'Items'}`}
        </Button>
      </div>
    </div>
  );
}
