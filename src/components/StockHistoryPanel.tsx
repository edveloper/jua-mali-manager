import { useMemo, useState } from 'react';
import { format, subDays, subMonths } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useStockHistory } from '@/hooks/useStockHistory';
import { money } from '@/lib/money';

/**
 * The shelf as it stood on a day that has already gone.
 *
 * The question a shopkeeper actually asks is not "how much stock did we have",
 * which is one number and tells nobody anything. It is "what was in the shop",
 * so this answers with the list: which items, how many of each. The total is
 * there, at the top, where a total belongs.
 *
 * Today's figure sits beside each line on purpose. A column of past numbers is
 * a museum; the same column next to now is a decision about what to buy.
 */

const asDay = (d: Date) => format(d, 'yyyy-MM-dd');

const PRESETS = (): { label: string; day: string }[] => {
  const now = new Date();
  return [
    { label: 'Yesterday', day: asDay(subDays(now, 1)) },
    { label: 'A Week Ago', day: asDay(subDays(now, 7)) },
    { label: 'A Month Ago', day: asDay(subMonths(now, 1)) },
    { label: '3 Months Ago', day: asDay(subMonths(now, 3)) },
  ];
};

type Show = 'all' | 'changed';

export function StockHistoryPanel() {
  const { shelf, isLoading, load, clear } = useStockHistory();
  const [day, setDay] = useState('');
  const [show, setShow] = useState<Show>('all');

  const presets = useMemo(PRESETS, []);
  const today = asDay(new Date());

  const pick = (chosen: string) => {
    setDay(chosen);
    load(chosen);
  };

  const rows = useMemo(() => {
    if (!shelf) return [];
    const list = show === 'changed'
      ? shelf.rows.filter((r) => r.quantity !== r.quantityNow)
      : shelf.rows;
    // Biggest money first: that is the order somebody scans a stock list in.
    return [...list].sort((a, b) => b.quantity * b.costPrice - a.quantity * a.costPrice);
  }, [shelf, show]);

  return (
    <div className="space-y-3">
      <div className="sheet">
        <p className="sheet-heading">Stock on a Day</p>
        <p className="text-xs text-muted-foreground mt-1 mb-3">
          What was on your shelves at the close of that day, item by item.
        </p>

        <div className="grid grid-cols-2 gap-1.5">
          {presets.map((p) => (
            <Button
              key={p.label}
              variant={day === p.day ? 'default' : 'outline'}
              size="sm"
              className="text-xs"
              onClick={() => pick(p.day)}
            >
              {p.label}
            </Button>
          ))}
        </div>

        <div className="mt-3">
          <Label htmlFor="shelf-day" className="text-xs">Or Pick a Date</Label>
          <Input
            id="shelf-day"
            type="date"
            className="mt-1"
            value={day}
            max={today}
            onChange={(e) => {
              const chosen = e.target.value;
              setDay(chosen);
              if (chosen) load(chosen);
              else clear();
            }}
          />
        </div>
      </div>

      {isLoading && (
        <div className="sheet">
          <p className="text-sm text-muted-foreground">Working back through the records…</p>
        </div>
      )}

      {!isLoading && shelf && day && (
        <>
          <div className="sheet">
            <div className="flex items-baseline justify-between gap-4">
              <span className="sheet-heading">
                {format(new Date(day + 'T12:00'), 'EEEE d MMM yyyy')}
              </span>
              <span className="amount">{money(shelf.costValue)}</span>
            </div>
            <p className="text-sm mt-1">
              {shelf.lines === 0
                ? 'Nothing was on the shelf that day.'
                : `${shelf.lines} ${shelf.lines === 1 ? 'item' : 'items'} · ${shelf.units} on the shelf`}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              Worth is what that stock cost you, priced at what it costs you today.
            </p>
          </div>

          {/*
            * Said out loud rather than buried.
            *
            * The figure is worked backwards through every sale, delivery and
            * count since. Where that chain has a hole, the row is marked, and
            * a marked row is a reason to trust the rest.
            */}
          {shelf.unsure > 0 && (
            <div className="sheet border-warning/50">
              <p className="text-sm text-warning font-medium">
                {shelf.unsure === 1
                  ? 'One item could not be worked out'
                  : `${shelf.unsure} items could not be worked out`}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Their stock changed at some point without being written down, so the
                figure before that is a guess. They are marked below.
              </p>
            </div>
          )}

          {shelf.lines > 0 && (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                {([['all', 'Everything'], ['changed', 'Only What Changed']] as const).map(([key, label]) => (
                  <Button
                    key={key}
                    variant={show === key ? 'default' : 'outline'}
                    size="sm"
                    className="text-xs"
                    onClick={() => setShow(key)}
                  >
                    {label}
                  </Button>
                ))}
              </div>

              <div className="sheet p-0 overflow-hidden">
                <div className="flex items-baseline gap-3 px-4 py-2 border-b border-border bg-muted/40">
                  <span className="sheet-heading flex-1">Item</span>
                  <span className="sheet-heading shrink-0 w-12 text-right">Had</span>
                  <span className="sheet-heading shrink-0 w-12 text-right">Now</span>
                  <span className="sheet-heading shrink-0 w-20 text-right">Worth</span>
                </div>
                <div className="divide-y divide-border/70">
                  {rows.length === 0 && (
                    <p className="text-sm text-muted-foreground px-4 py-3">
                      Nothing changed on these since that day.
                    </p>
                  )}
                  {rows.map((r) => (
                    <div key={r.productId} className="flex items-baseline gap-3 px-4 py-2.5">
                      <span className="flex-1 min-w-0 text-sm">
                        <span className="truncate">{r.name}</span>
                        {!r.certain && (
                          <span className="text-xs text-warning ml-1.5">not sure</span>
                        )}
                        {!r.stillStocked && (
                          <span className="text-xs text-muted-foreground ml-1.5">no longer stocked</span>
                        )}
                      </span>
                      <span className="num text-sm shrink-0 w-12 text-right">{r.quantity}</span>
                      <span
                        className={`num text-sm shrink-0 w-12 text-right ${
                          r.quantityNow < r.quantity
                            ? 'text-muted-foreground'
                            : r.quantityNow > r.quantity
                              ? 'text-success'
                              : 'text-muted-foreground'
                        }`}
                      >
                        {r.quantityNow}
                      </span>
                      <span className="amount text-sm shrink-0 w-20 text-right">
                        {money(r.quantity * r.costPrice)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
