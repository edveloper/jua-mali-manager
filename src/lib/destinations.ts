import type { TabType } from '@/components/Navigation';

/**
 * Every screen, and the words somebody might use to look for it.
 *
 * The search in the header could already find a product or a customer, which
 * is finding a *thing*. It could not find a *place*: typing "spending" got you
 * nothing, even though Spending is a screen with that exact name. So the one
 * control present on every screen was unable to take you anywhere, and the
 * only way to reach a section was to already know which tab it hides under.
 *
 * Keywords carry the words people actually use rather than the words we chose.
 * Somebody looking for Spending types "expenses"; somebody looking for Reports
 * types "profit". Swahili is in here too, because a shopkeeper in Voi reaching
 * for the word "matumizi" should not come up empty while we wait on a full
 * translation.
 */

export interface Destination {
  id: string;
  label: string;
  /** One line on what is actually there. */
  hint: string;
  keywords: string[];
  tab: TabType;
  /** For the screens that live inside Money. */
  moneySection?: string;
  ownerOnly?: boolean;
}

export const DESTINATIONS: Destination[] = [
  {
    id: 'stock',
    label: 'Stock',
    hint: 'Everything you sell, and how much is left',
    keywords: ['stock', 'items', 'products', 'shelf', 'inventory', 'bidhaa', 'stoo', 'duka'],
    tab: 'products',
  },
  {
    id: 'stock-history',
    label: 'Stock On A Day',
    hint: 'What was on the shelf on a day that has gone',
    keywords: ['history', 'past', 'yesterday', 'last week', 'last month', 'before', 'was'],
    tab: 'products',
    ownerOnly: true,
  },
  {
    id: 'count',
    label: 'Count The Shelf',
    hint: 'Count what is really there and find what is missing',
    keywords: ['count', 'stock take', 'stocktake', 'audit', 'missing', 'hesabu', 'shrinkage'],
    tab: 'products',
    ownerOnly: true,
  },
  {
    id: 'spending',
    label: 'Spending',
    hint: 'What you paid out, and what your stock cost you',
    keywords: ['spending', 'spend', 'expenses', 'expense', 'costs', 'bills', 'rent', 'paid out', 'matumizi', 'gharama'],
    tab: 'spending',
    moneySection: 'spending',
  },
  {
    id: 'reports',
    label: 'Reports',
    hint: 'Takings, profit and tax over any stretch of days',
    keywords: ['reports', 'report', 'profit', 'takings', 'sales', 'turnover', 'tax', 'vat', 'ripoti', 'faida'],
    tab: 'money',
    moneySection: 'reports',
    ownerOnly: true,
  },
  {
    id: 'invoices',
    label: 'Invoices',
    hint: 'Bills you have raised, and who has paid them',
    keywords: ['invoice', 'invoices', 'bill', 'bills', 'ankara', 'delivery note'],
    tab: 'money',
    moneySection: 'invoices',
    ownerOnly: true,
  },
  {
    id: 'mpesa',
    label: 'M-Pesa',
    hint: 'Check your M-Pesa messages against recorded sales',
    keywords: ['mpesa', 'm-pesa', 'messages', 'reconcile', 'till', 'paybill', 'simu'],
    tab: 'money',
    moneySection: 'mpesa',
    ownerOnly: true,
  },
  {
    id: 'export',
    label: 'Export',
    hint: 'Spreadsheets, and a statement for the bank',
    keywords: ['export', 'download', 'spreadsheet', 'excel', 'csv', 'bank', 'statement', 'loan', 'pdf', 'print'],
    tab: 'money',
    moneySection: 'export',
    ownerOnly: true,
  },
  {
    id: 'credit',
    label: 'Credit',
    hint: 'Who owes you, and who you owe',
    keywords: ['credit', 'deni', 'owes', 'owe', 'debt', 'debts', 'customers', 'wateja', 'cheque'],
    tab: 'credit',
  },
  {
    id: 'activity',
    label: 'Activity',
    hint: 'What happened, and who did it',
    keywords: ['activity', 'log', 'history', 'who', 'cancelled', 'voided', 'changes', 'audit'],
    tab: 'activity',
    ownerOnly: true,
  },
  {
    id: 'alerts',
    label: 'Running Low',
    hint: 'What needs reordering, and when it runs out',
    keywords: ['low', 'running low', 'reorder', 'alerts', 'out of stock', 'finished', 'imeisha'],
    tab: 'alerts',
  },
  {
    id: 'staff',
    label: 'Staff',
    hint: 'Who works here and what they are allowed to do',
    keywords: ['staff', 'employee', 'employees', 'workers', 'wafanyakazi', 'permissions'],
    tab: 'staff',
    ownerOnly: true,
  },
  {
    id: 'business',
    label: 'Business Details',
    hint: 'Your shop name, address and how customers pay you',
    keywords: ['business', 'details', 'settings', 'paybill', 'till', 'bank', 'address', 'ward', 'county', 'vat', 'kra'],
    tab: 'business',
    ownerOnly: true,
  },
  {
    id: 'help',
    label: 'How This Works',
    hint: 'What each part of the app is for',
    keywords: ['help', 'how', 'guide', 'msaada', 'learn'],
    tab: 'help',
  },
  {
    id: 'contact',
    label: 'Contact Us',
    hint: 'Report a problem or suggest something',
    keywords: ['contact', 'support', 'problem', 'bug', 'suggest', 'help me', 'whatsapp'],
    tab: 'contact',
  },
];

/**
 * Matching is forgiving on purpose. Somebody half-remembers a word and types
 * three letters of it, so a prefix of any keyword counts, and so does a
 * keyword that starts with what was typed.
 */
export const findDestinations = (query: string, isOwner: boolean, limit = 4): Destination[] => {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];

  return DESTINATIONS.filter((d) => !d.ownerOnly || isOwner)
    .map((d) => {
      const hay = [d.label.toLowerCase(), ...d.keywords];
      // An exact name is a better answer than a word buried in a synonym.
      if (d.label.toLowerCase() === q) return { d, score: 0 };
      if (d.label.toLowerCase().startsWith(q)) return { d, score: 1 };
      if (hay.some((k) => k === q)) return { d, score: 2 };
      if (hay.some((k) => k.startsWith(q))) return { d, score: 3 };
      if (hay.some((k) => k.includes(q))) return { d, score: 4 };
      return { d, score: Infinity };
    })
    .filter((row) => row.score !== Infinity)
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map((row) => row.d);
};
