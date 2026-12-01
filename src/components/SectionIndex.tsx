import { ChevronLeft, ChevronRight, LucideIcon } from 'lucide-react';

/**
 * A section that holds several screens, shown as a list rather than as tabs.
 *
 * Money used to put Reports, Spending, Invoices, M-Pesa and Export in one row
 * of five tabs. On a phone that is about seventy pixels each, which is below
 * every reasonable size for a thumb and forces the labels down to a size you
 * have to lean in to read. Worse, a label alone has to carry the whole meaning
 * of a screen: "Export" tells you nothing about spreadsheets or bank
 * statements until you have opened it once and remembered.
 *
 * A list costs one tap more and gives back a full-width target, a line of
 * explanation under each name, and the shape every shopkeeper here already
 * knows from the M-Pesa menu.
 */

export interface SectionRow {
  id: string;
  label: string;
  /** What is actually in there. The part a bare tab label cannot say. */
  description: string;
  icon: LucideIcon;
  /** A count worth seeing before opening, like unpaid invoices. */
  badge?: number;
}

interface SectionIndexProps {
  rows: SectionRow[];
  onOpen: (id: string) => void;
}

export function SectionIndex({ rows, onOpen }: SectionIndexProps) {
  return (
    <div className="sheet p-0 overflow-hidden divide-y divide-border/70">
      {rows.map((row) => {
        const Icon = row.icon;
        return (
          <button
            key={row.id}
            onClick={() => onOpen(row.id)}
            // min-h-[56px] rather than padding alone: the row stays a thumb
            // target even when the description wraps to nothing.
            className="w-full flex items-center gap-3 px-4 py-3 min-h-[56px] text-left active:bg-muted/60 transition-colors"
          >
            <Icon className="h-5 w-5 shrink-0 text-muted-foreground" />
            <span className="flex-1 min-w-0">
              <span className="flex items-center gap-2">
                <span className="font-medium text-sm">{row.label}</span>
                {row.badge ? (
                  <span className="text-xs font-medium text-primary">{row.badge}</span>
                ) : null}
              </span>
              <span className="block text-xs text-muted-foreground mt-0.5">
                {row.description}
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
          </button>
        );
      })}
    </div>
  );
}

/**
 * The way back out of a screen opened from an index.
 *
 * Named rather than a bare arrow. "Back" on its own means the last thing,
 * which on a phone could be anywhere; "Money" means the place you came from,
 * and reading it is how somebody learns where they are.
 */
export function BackTo({ label, onBack }: { label: string; onBack: () => void }) {
  return (
    <button
      onClick={onBack}
      className="flex items-center gap-1 -ml-1 py-2 min-h-[44px] text-sm text-muted-foreground active:text-foreground transition-colors"
    >
      <ChevronLeft className="h-4 w-4" />
      {label}
    </button>
  );
}
