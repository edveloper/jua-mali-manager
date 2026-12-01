import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, ChevronLeft, ChevronRight, ChevronDown, ArrowLeft, Search, ShoppingCart, Receipt, HandCoins, CloudUpload, BarChart3, FileText, Smartphone, Download, Package, History } from 'lucide-react';
import { SectionIndex, BackTo, SectionRow } from '@/components/SectionIndex';
import { Destination, DESTINATIONS } from '@/lib/destinations';
import { totalProfit } from '@/lib/profit';
import { format, subDays, addDays, isSameDay } from 'date-fns';
import { useInventory, BasketLine, BasketPayment } from '@/hooks/useInventory';
import { useCredit } from '@/hooks/useCredit';
import { useExpenses } from '@/hooks/useExpenses';
import { useShopMembers } from '@/hooks/useShopMembers';
import { useTillCount } from '@/hooks/useTillCount';
import { useStockTake } from '@/hooks/useStockTake';
import { useSuppliers } from '@/hooks/useSuppliers';
import { useMpesa } from '@/hooks/useMpesa';
import { useAuth } from '@/contexts/AuthContext';
import { usePwaInstall } from '@/hooks/usePwaInstall';
import { InstallNudge } from '@/components/InstallNudge';
import { InstallSheet } from '@/components/InstallSheet';
import { ShopSwitcher } from '@/components/ShopSwitcher';
import { DayBook } from '@/components/DayBook';
import { DaySales } from '@/components/DaySales';
import { ProductList } from '@/components/ProductList';
import { ProductForm } from '@/components/ProductForm';
import { SaleDialog } from '@/components/SaleDialog';
import { ActivityLog } from '@/components/ActivityLog';
import { BusinessDetailsPanel } from '@/components/BusinessDetailsPanel';
import { InvoicesPanel } from '@/components/InvoicesPanel';
import { useInvoices } from '@/hooks/useInvoices';
import { SendInvoiceDialog, SendableInvoice } from '@/components/SendInvoiceDialog';
import { RestockDialog } from '@/components/RestockDialog';
import { LowStockAlerts } from '@/components/LowStockAlerts';
import { CreditManager } from '@/components/CreditManager';
import { SalesReports } from '@/components/SalesReports';
import { ExpenseManager } from '@/components/ExpenseManager';
import { EmployeeManager } from '@/components/EmployeeManager';
import { MoreMenu } from '@/components/MoreMenu';
import { HelpPanel } from '@/components/HelpPanel';
import { PrivacyPanel } from '@/components/PrivacyPanel';
import { ContactPanel } from '@/components/ContactPanel';
import { DeleteAccountPanel } from '@/components/DeleteAccountPanel';
import { AboutPanel } from '@/components/AboutPanel';
import { GettingStarted } from '@/components/GettingStarted';
import { CashUp } from '@/components/CashUp';
import { StockPanel } from '@/components/StockPanel';
import { SupplierDebts } from '@/components/SupplierDebts';
import { RecordsPanel } from '@/components/RecordsPanel';
import { MpesaReconcile } from '@/components/MpesaReconcile';
import { QuickActions } from '@/components/QuickActions';
import { OfflineNotice } from '@/components/OfflineNotice';
import { useOnline } from '@/hooks/useOnline';
import { resolveBusinessType } from '@/lib/businessTypes';
import { needsReordering } from '@/lib/restockTiming';
import { GlobalSearch } from '@/components/GlobalSearch';
import { Navigation, type TabType } from '@/components/Navigation';
import { Product } from '@/types/inventory';
import { PAYMENT_METHODS, methodLabel } from '@/lib/payment';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent } from '@/components/ui/tabs';

/** Screens reached from More, which get a back arrow instead of a nav slot. */
/*
 * What is inside Money, said in words rather than left to a one-word tab.
 *
 * Spending is first because it is one of the two things that were hardest to
 * find, and a list is read from the top. The descriptions are the point: on
 * the old row of tabs, "Export" could not tell anybody it held the statement
 * their bank asks for.
 */
/** Looked up by name so a shortcut cannot point at a screen that is gone. */
const DESTINATION_BY_ID = Object.fromEntries(DESTINATIONS.map((d) => [d.id, d])) as Record<string, Destination>;

const MONEY_SECTIONS: SectionRow[] = [
  {
    id: 'spending',
    label: 'Spending',
    description: 'What you paid out, and what your stock cost you',
    icon: Receipt,
  },
  {
    id: 'reports',
    label: 'Reports',
    description: 'Takings, profit and tax over any stretch of days',
    icon: BarChart3,
  },
  {
    id: 'invoices',
    label: 'Invoices',
    description: 'Bills you have raised, and who has paid them',
    icon: FileText,
  },
  {
    id: 'mpesa',
    label: 'M-Pesa',
    description: 'Check your M-Pesa messages against recorded sales',
    icon: Smartphone,
  },
  {
    id: 'export',
    label: 'Export',
    description: 'Spreadsheets, and a statement for the bank',
    icon: Download,
  },
];

const SUB_SCREENS: TabType[] = ['more', 'staff', 'activity', 'business', 'help', 'privacy', 'contact', 'about', 'alerts', 'delete-account'];

/**
 * Where the back arrow goes when nothing better is known.
 *
 * More is no longer a tab, so it cannot be the fallback for everything: from
 * More itself, and from the low stock list reached off Home, back means the
 * dashboard. Everything else used to be reachable only through More, so More
 * was a safe guess. It is not any more -- Activity is a tile on Home and
 * anything can be reached by name from the search -- so this is only the
 * fallback, and the screen you actually came from wins.
 */
const backTarget = (tab: TabType): TabType =>
  tab === 'more' || tab === 'alerts' ? 'dashboard' : 'more';


const SCREEN_TITLES: Partial<Record<TabType, string>> = {
  more: 'Account',
  staff: 'Staff',
  activity: 'Activity',
  business: 'Business Details',
  help: 'How This Works',
  privacy: 'Your Data',
  contact: 'Contact Us',
  about: 'About DukaKonnect',
  alerts: 'Running Low',
  'delete-account': 'Delete Account',
};

const Index = () => {
  const [activeTab, setActiveTab] = useState<TabType>('dashboard');
  // Controlled so Reports can send the owner to Export, where the files live.
  /*
   * null is the index. Money used to open on Reports, which meant the other
   * four screens only existed if you noticed the row of tabs above them.
   */
  const [moneyTab, setMoneyTab] = useState<string | null>(null);
  const [returnTo, setReturnTo] = useState<TabType | null>(null);
  /** Counting the shelf takes the whole screen; the item list stands down. */
  const [countingShelf, setCountingShelf] = useState(false);
  const [showSale, setShowSale] = useState(false);
  const [showQuickActions, setShowQuickActions] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  // Bumped rather than set, so asking for the expense form again while already
  // looking at the spending screen still opens it.
  const [openExpenseForm, setOpenExpenseForm] = useState(0);
  const [showShopSwitcher, setShowShopSwitcher] = useState(false);
  const [sendingInvoice, setSendingInvoice] = useState<SendableInvoice | null>(null);
  const [showProductForm, setShowProductForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [sellingProduct, setSellingProduct] = useState<Product | null>(null);
  const [restockingProduct, setRestockingProduct] = useState<Product | null>(null);
  const [deniView, setDeniView] = useState<'in' | 'out'>('in');
  const [viewDate, setViewDate] = useState(new Date());

  /*
   * Roll the day over when the app comes back to the foreground.
   *
   * An installed PWA is not reloaded between uses: it is resumed, days later,
   * with whatever state it had. viewDate was captured once at mount, so a shop
   * that never closes the app would open it in the morning still reading
   * yesterday's takings under yesterday's date.
   *
   * Whether to move has to be tracked as intent, not inferred by comparing the
   * view to now: once midnight has passed, "yesterday" and "deliberately looking
   * at yesterday" are the same date and cannot be told apart after the fact.
   */
  const [followToday, setFollowToday] = useState(true);

  useEffect(() => {
    const rollOver = () => {
      if (document.visibilityState !== 'visible' || !followToday) return;
      setViewDate((current) => (isSameDay(current, new Date()) ? current : new Date()));
    };
    document.addEventListener('visibilitychange', rollOver);
    return () => document.removeEventListener('visibilitychange', rollOver);
  }, [followToday]);
  const [loadingTimedOut, setLoadingTimedOut] = useState(false);
  const isOnline = useOnline();

  const { toast } = useToast();
  const navigate = useNavigate();
  const { route: installRoute, install, canInstall } = usePwaInstall();
  const [showInstallSheet, setShowInstallSheet] = useState(false);

  // Both install routes go through here so the caller never has to know which
  // kind of device it is on. The browser prompt is tried first; iOS has none, so
  // it falls through to the instructions.
  const startInstall = async () => {
    const handled = await install();
    if (!handled) setShowInstallSheet(true);
  };

  const { user, loading: authLoading, isOwner, can, shop, shops, shopMember, membershipResolved, signOut, pendingShopName, refreshShopData } = useAuth();

  /*
   * Held in a ref because of declaration order, not by preference.
   *
   * Draining the offline queue can land spending as well as sales, and
   * spending lives in useExpenses -- which is set up after useInventory,
   * because it needs this month's sales from it. The ref is what lets the
   * earlier hook reach the later one without making that a circle.
   */
  const expensesRefresh = useRef<() => void>(() => {});

  const {
    products, sales, allSales, stockMovements, allStockMovements, isLoading: inventoryLoading,
    addProduct, bulkImportProducts, updateProduct, deleteProduct,
    recordBasketSale, voidSale, voidRestock, restockProduct, getLowStockProducts, getStats, searchProducts,
    pendingSaleCount, drainPendingSales, linkProductsToCatalog, applyCostsToPastSales,
    salePayments
  } = useInventory(() => expensesRefresh.current());

  const {
    customers, creditSales, payments: creditPayments, addCustomer,
    refresh: refreshCredit, recordPayment, getTotalOwed, getCustomerTotalOwed,
    getPaymentsTotalForRange, getPaymentsForCredit, paymentsBetween
  } = useCredit();

  const { members, nameFor, fullNameFor } = useShopMembers();
  const { counts: tillCounts, countFor, openingFor, saveCount } = useTillCount();
  const {
    entries: mpesaEntries, isImporting: mpesaImporting,
    importEntries, forget: forgetMpesaEntry,
  } = useMpesa();
  const { takes, recordCount } = useStockTake();
  const { raiseInvoice, sendableFromRaised } = useInvoices();
  const {
    suppliers, debts: supplierDebts,
    totalOwed: totalOwedToSuppliers, addSupplier, addDebt, payDebt,
    debtsFor, owedTo, paymentsFor, supplierName,
    payments: supplierPayments,
  } = useSuppliers();

  useEffect(() => {
    // The root route decides what a signed-out visitor sees; redirecting from
    // here as well would race that decision on sign out.
  }, [user, authLoading, navigate]);

  // Signed in, but no longer a member of any shop -- i.e. the owner removed them.
  // Gated on membershipResolved so a failed lookup never signs anyone out.
  useEffect(() => {
    if (authLoading || !user || !membershipResolved || shopMember) return;
    /*
     * A shop that was signed up for and has not been created yet is a setup
     * that did not finish, not an owner removing somebody. Without this, the
     * first thing a brand new account would see is being signed out and told
     * it had been removed from a shop it never joined.
     */
    if (pendingShopName) return;
    (async () => {
      await signOut();
      navigate('/auth?removed=1', { replace: true });
    })();
  }, [authLoading, user, membershipResolved, shopMember, signOut, navigate, pendingShopName]);

  const currentMonthSales = sales
    .filter((s) => {
      const d = new Date(s.createdAt);
      const now = new Date();
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    })
    .reduce((sum, s) => sum + Number(s.totalAmount || 0), 0);

  const { expenses, addExpense, deleteExpense, quickAddTOT, refreshExpenses, getAccruedExpensesForDate, getCashSpentForDate, getExpenseTotalForRange } =
    useExpenses(currentMonthSales);

  useEffect(() => {
    expensesRefresh.current = refreshExpenses;
  }, [refreshExpenses]);

  const isAppLoading = authLoading || (inventoryLoading && !shopMember);

  useEffect(() => {
    if (!isAppLoading) {
      setLoadingTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => setLoadingTimedOut(true), 15000);
    return () => window.clearTimeout(timer);
  }, [isAppLoading]);

  if (isAppLoading) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
        {!loadingTimedOut ? (
          <>
            <Loader2 className="w-8 h-8 text-primary animate-spin mb-4" />
            <p className="text-muted-foreground">Opening your shop...</p>
          </>
        ) : (
          <div className="sheet max-w-sm text-center space-y-3">
            <p className="font-semibold">Taking Longer Than Usual</p>
            <p className="text-sm text-muted-foreground">Check your connection, then try again.</p>
            <Button className="w-full" onClick={() => window.location.reload()}>Try Again</Button>
          </div>
        )}
      </div>
    );
  }

  // Signed in, shop was asked for, shop is not there. Creating it failed, and
  // the only useful thing to offer is another go: the details are still safe in
  // their account, so nothing has been lost.
  if (membershipResolved && !shopMember && pendingShopName) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
        <div className="sheet max-w-sm text-center space-y-3">
          <p className="font-semibold">Almost There</p>
          <p className="text-sm text-muted-foreground leading-relaxed">
            We could not finish setting up {pendingShopName}. Nothing is lost.
            Check your connection and try again.
          </p>
          <Button className="w-full" onClick={() => refreshShopData()}>
            Try Again
          </Button>
          <button
            type="button"
            onClick={signOut}
            className="text-sm text-muted-foreground underline"
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  const stats = getStats();
  const isToday = isSameDay(viewDate, new Date());
  const dateLabel = isToday ? "Today's" : format(viewDate, 'MMM d');

  const daySales = sales.filter((s) => isSameDay(new Date(s.createdAt), viewDate));
  const daySalesWithVoided = allSales.filter((s) => isSameDay(new Date(s.createdAt), viewDate));
  const daySalesTotal = daySales.reduce((sum, s) => sum + Number(s.totalAmount || 0), 0);
  /*
   * Sales with no cost behind them are left out rather than counted at
   * full margin. dayProfitUnknown is how the day's figures say so.
   */
  const dayProfitTotal = totalProfit(daySales);
  const dayProfit = dayProfitTotal.known;
  const dayProfitUnknown = dayProfitTotal.unknownCount;
  const daySpent = getAccruedExpensesForDate(viewDate, { includeInventoryPurchases: false });

  // What was sold on credit today. Read from the credit book rather than from the
  // sales, because a receipt can be part paid and part on credit -- the debt is the
  // only place the unpaid share is actually written down.
  const dayCredits = creditSales.filter((c) => isSameDay(new Date(c.createdAt), viewDate));
  const dayOnDeni = dayCredits.reduce((sum, c) => sum + Number(c.amount || 0), 0);

  // How the money that did arrive arrived. One receipt can have several of
  // these, which is exactly why they are rows and not a column on the sale.
  const dayPayments = salePayments.filter((p) => isSameDay(new Date(p.createdAt), viewDate));
  const dayPaidNow = dayPayments.reduce((sum, p) => sum + p.amount, 0);
  const dayDeniPaidBack = getPaymentsTotalForRange(viewDate, viewDate);

  // Whatever is left over is takings from before payment methods were recorded.
  // It is shown as "not recorded" rather than assumed to be cash.
  const dayUnrecorded = Math.max(0, daySalesTotal - dayOnDeni - dayPaidNow);

  const receivedToday: { method: string; amount: number }[] = [
    ...dayPayments.map((p) => ({ method: p.method, amount: p.amount })),
    ...paymentsBetween(viewDate, viewDate)
      .map((p) => ({ method: p.paymentMethod || 'unknown', amount: p.amount })),
    ...(dayUnrecorded > 0 ? [{ method: 'unknown', amount: dayUnrecorded }] : []),
  ];

  const cashOf = (rows: { method: string; amount: number }[]) =>
    rows.filter((r) => r.method === 'cash').reduce((sum, r) => sum + r.amount, 0);

  const cashSales = cashOf(dayPayments.map((p) => ({ method: p.method, amount: p.amount })));
  const cashDeniPaid = cashOf(
    paymentsBetween(viewDate, viewDate).map((p) => ({ method: p.paymentMethod || 'unknown', amount: p.amount }))
  );
  // Not daySpent: that figure spreads recurring bills across the month, which is
  // right for profit and wrong for a till.
  const cashSpent = getCashSpentForDate(viewDate);

  const byMethod = [...PAYMENT_METHODS.map((m) => m.value), 'unknown']
    .map((method) => ({
      method,
      label: method === 'unknown' ? 'Not recorded' : methodLabel(method),
      amount: receivedToday
        .filter((r) => r.method === method)
        .reduce((sum, r) => sum + r.amount, 0),
    }))
    .filter((row) => row.amount > 0);

  /*
   * What to reorder, by both measures.
   *
   * The threshold list on its own misses the case that actually costs a sale:
   * twenty bottles of milk with a warn-at of five is above the line and gone by
   * Thursday. Computed once here so the count on Home and the list on the
   * reorder screen can never disagree about how many there are.
   */
  const lowStockProducts = getLowStockProducts();
  const toReorder = needsReordering(products, sales);
  const unpaidDeniCount = creditSales.filter((cs) => cs.status !== 'paid').length;
  const staffCount = members.filter((m) => m.role === 'employee').length;

  const missingCostCount = products.filter((p) => Number(p.costPrice || 0) <= 0).length;
  const missingPriceCount = products.filter((p) => Number(p.sellingPrice || 0) <= 0).length;

  const goTo = (tab: TabType) => {
    /*
     * Remember the room you were standing in before opening a door off it, so
     * back means back rather than "the menu somebody else would have used".
     */
    if (SUB_SCREENS.includes(tab)) {
      // Whatever it was -- a tab, or More itself on the way to Staff.
      if (tab !== activeTab) setReturnTo(activeTab);
    } else {
      setReturnTo(null);
    }

    // 'stock' and 'products' are now the same screen. The two names survive
    // because other places still ask for one or the other by name.
    if (tab === 'stock') {
      setActiveTab('products');
      return;
    }
    // An owner has no Spending tab: it is a section of Money. Staff have no
    // Money tab, so for them it stays a place of its own.
    if (tab === 'spending' && isOwner) {
      setMoneyTab('spending');
      setActiveTab('money');
      return;
    }
    // Money opens on its list of sections, never on whatever was read last.
    if (tab === 'money') setMoneyTab(null);
    setActiveTab(tab);
  };

  /*
   * Going straight to a screen by name, from the search box.
   *
   * goTo knows tabs; the screens inside Money are not tabs, so this is the one
   * place that knows both. Everything the search can offer has to land
   * somewhere real, or the search has told a lie.
   */
  const openDestination = (destination: Destination) => {
    if (destination.moneySection && isOwner) {
      setMoneyTab(destination.moneySection);
      setActiveTab('money');
      return;
    }
    goTo(destination.tab);
  };

  const handleSaveProduct = async (productData: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>) => {
    if (!isOwner) return;
    if (editingProduct) {
      await updateProduct(editingProduct.id, productData);
    } else {
      await addProduct(productData);
    }
    setShowProductForm(false);
    setEditingProduct(null);
  };

  // Items, payments and any credit go to the database as one call, so a basket
  // cannot end up half recorded. The customer is still resolved first: creating
  // them afterwards and failing would leave a sale nobody owed.
  const handleSell = async (
    lines: BasketLine[],
    payments: BasketPayment[],
    credit?: { customerId?: string; newCustomer?: { name: string; phone: string }; amount: number },
    options?: { invoice?: boolean }
  ) => {
    let resolvedCustomerId = credit?.customerId;

    if (credit && !resolvedCustomerId && credit.newCustomer?.name) {
      const created = await addCustomer({
        name: credit.newCustomer.name,
        phone: credit.newCustomer.phone || '',
        email: '',
      });
      resolvedCustomerId = created?.id;
    }

    if (credit && !resolvedCustomerId) {
      toast({
        title: 'Could not save the customer',
        description: 'Nothing was recorded. Check your connection and try again.',
        variant: 'destructive',
      });
      return false;
    }

    const result = await recordBasketSale(
      lines,
      payments,
      credit && resolvedCustomerId
        ? { customerId: resolvedCustomerId, amount: credit.amount }
        : undefined
    );
    if (!result) return false;

    if (credit) await refreshCredit();

    /*
     * The invoice is raised here rather than three screens later.
     *
     * Somebody putting goods on credit for a business already knows whether a
     * document is wanted. Making them finish the sale, walk to Money, find the
     * sale again and raise it there meant remembering to come back, which is
     * the step people skip.
     *
     * It is deliberately not part of the sale's own transaction: if the invoice
     * fails the sale still stands, because the goods have gone out either way
     * and a document can always be raised again.
     */
    if (options?.invoice) {
      if (!result?.out_receipt_id) {
        // Asking for an invoice and getting nothing back, with no explanation,
        // is the worst outcome here: the sale is saved and the shopkeeper is
        // left wondering whether to go and raise one by hand.
        toast({
          title: 'Sale saved, but no invoice',
          description: 'Raise it from Money, Invoices.',
          variant: 'destructive',
        });
      } else {
        const raised = await raiseInvoice(result.out_receipt_id);
        if (raised) {
          // The customer may have been created moments ago, so the list in
          // context can still be a beat behind. Falling back to what was typed
          // means the message is still addressed properly.
          const known = customers.find((c) => c.id === resolvedCustomerId);
          setSendingInvoice(
            sendableFromRaised(raised, known ?? {
              name: credit?.newCustomer?.name ?? null,
              phone: credit?.newCustomer?.phone ?? null,
              email: null,
            })
          );
        }
      }
    }

    setShowSale(false);
    setSellingProduct(null);
    return true;
  };

  const isSubScreen = SUB_SCREENS.includes(activeTab);

  return (
    <div className="min-h-screen bg-background pb-24">
      <header className="sticky top-0 z-30 bg-background border-b border-border">
        <div className="max-w-md mx-auto px-4 h-14 flex items-center gap-3">
          {isSubScreen ? (
            <>
              <button
                type="button"
                onClick={() => setActiveTab(returnTo ?? backTarget(activeTab))}
                className="-ml-2 p-2 text-muted-foreground"
                aria-label="Back"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <h1 className="text-base font-semibold truncate">{SCREEN_TITLES[activeTab]}</h1>
            </>
          ) : (
            <>
              {/* The shop name was already here, so it becomes the switcher
                  rather than adding a control. A single shop shows no chevron
                  and does not open anything, because there is nowhere to go. */}
              {shops.length > 1 ? (
                <button
                  type="button"
                  onClick={() => setShowShopSwitcher(true)}
                  className="flex items-center gap-1.5 flex-1 min-w-0 text-left -ml-1 px-1 py-1 rounded active:bg-muted transition-colors"
                >
                  <span className="text-lg font-bold truncate">{shop?.name || 'DukaKonnect'}</span>
                  <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
                </button>
              ) : (
                <h1 className="text-lg font-bold truncate flex-1 min-w-0">
                  {shop?.name || 'DukaKonnect'}
                </h1>
              )}
              {/* The brand mark used to sit here doing nothing. A control in
                  the header costs no taps to find and one to open, which is the
                  best real estate in the app, so it earns its place instead. */}
              <button
                type="button"
                onClick={() => setShowSearch(true)}
                aria-label="Search"
                className="p-2 -mr-1 text-muted-foreground active:text-foreground transition-colors"
              >
                <Search className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => goTo('more')}
                aria-label="Your account"
                className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0 active:bg-primary/20 transition-colors"
              >
                <span className="text-sm font-bold text-primary">
                  {String(user?.user_metadata?.full_name || 'You').trim().charAt(0).toUpperCase()}
                </span>
              </button>
            </>
          )}
        </div>
        <div className="max-w-md mx-auto">
          <OfflineNotice />

          {/*
            * A queue nobody can see is a queue nobody trusts.
            *
            * Somebody who records four sales in a dead spot needs to know the
            * app still has them, or they will write them in a book as well and
            * then have two sets of figures that disagree. Tappable, because the
            * first instinct on seeing it is to want it gone.
            */}
          {pendingSaleCount > 0 && (
            <button
              type="button"
              onClick={() => drainPendingSales({ manual: true })}
              className="w-full flex items-center gap-2 px-3 py-2 bg-primary/10 border-b border-primary/30 text-left active:bg-primary/20 transition-colors"
            >
              <CloudUpload className="h-4 w-4 text-primary shrink-0" />
              <p className="text-xs leading-snug flex-1">
                <span className="font-semibold">
                  {/* "Entries" rather than "sales": the queue holds spending
                      and deliveries now too, and naming only one of them is
                      how somebody concludes the other two were lost. */}
                  {pendingSaleCount} {pendingSaleCount === 1 ? 'entry' : 'entries'} waiting to send
                </span>
                <span className="text-muted-foreground">
                  {/* Telling somebody to tap while their phone has no signal is
                      advice that cannot work. Say what will happen instead. */}
                  {isOnline
                    ? ' Saved on this phone. Tap to send them now.'
                    : ' Saved on this phone. They will go as soon as you have signal.'}
                </span>
              </p>
            </button>
          )}
        </div>
      </header>

      <main className="max-w-md mx-auto px-4 py-4 space-y-4">
        {activeTab === 'dashboard' && (
          <>
            {/* "Today" belongs to the date, not to a button sitting beside it.
                With both on screen the word contradicted the date next to it the
                moment you stepped back a day, so the jump-back control now only
                appears when there is somewhere to jump back to. */}
            {isOwner && (
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-sm font-medium">
                    {isToday ? 'Today' : format(viewDate, 'EEEE')}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {' · '}{format(viewDate, 'd MMMM')}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    aria-label="Previous day"
                    onClick={() => { setFollowToday(false); setViewDate((p) => subDays(p, 1)); }}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  {!isToday && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-xs h-8 px-2"
                      onClick={() => { setFollowToday(true); setViewDate(new Date()); }}
                    >
                      Back to Today
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    aria-label="Next day"
                    onClick={() => { setFollowToday(false); setViewDate((p) => addDays(p, 1)); }}
                    disabled={isToday}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            {/*
              * The three things people do all day, at the top of the screen they
              * land on.
              *
              * The button in the middle of the nav reaches these from anywhere,
              * but it costs two taps. Here they cost one, and Home is where the
              * day starts, so this is the row that has to be above the fold. The
              * numbers sit directly underneath because you read them before you
              * act, not instead of acting.
              */}
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: 'Sale', icon: ShoppingCart, show: true, onClick: () => setShowSale(true) },
                {
                  label: 'New Expense',
                  icon: Receipt,
                  show: isOwner || can('record_expenses'),
                  onClick: () => { goTo('spending'); setOpenExpenseForm((n) => n + 1); },
                },
                {
                  label: 'Repayment',
                  icon: HandCoins,
                  show: isOwner || can('manage_deni'),
                  onClick: () => { goTo('credit'); setDeniView('in'); },
                },
              ]
                .filter((action) => action.show)
                .map((action) => {
                  const Icon = action.icon;
                  return (
                    <button
                      key={action.label}
                      type="button"
                      onClick={action.onClick}
                      className="sheet flex flex-col items-center justify-center gap-1.5 py-3 pressable"
                    >
                      <Icon className="h-5 w-5 text-primary" />
                      <span className="text-xs font-medium">{action.label}</span>
                    </button>
                  );
                })}
            </div>

            {isOwner && (missingCostCount + missingPriceCount) > 0 && (
              <button
                type="button"
                onClick={() => goTo('products')}
                className="sheet w-full text-left border-warning/50 bg-warning/5 pressable"
              >
                <p className="text-sm font-semibold">Some Items Are Missing Prices</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Without a cost price the app cannot work out your profit, so it will look better than it is.
                </p>
              </button>
            )}

            {/*
              * Not while the stock is still arriving.
              *
              * An empty array means "not loaded yet" just as often as it means
              * "nothing here", and the app stops waiting for inventory as soon
              * as membership resolves. So a shop with three hundred products
              * was being shown the first-day checklist for a moment on every
              * single sign-in.
              */}
            {isOwner && !inventoryLoading && (
              <GettingStarted
                hasProducts={products.length > 0}
                hasSales={sales.length > 0}
                onNavigate={goTo}
              />
            )}

            {isOwner && sales.length > 0 && (
              <DayBook
                dateLabel={dateLabel}
                sales={daySalesTotal}
                paidNow={dayPaidNow}
                onDeni={dayOnDeni}
                deniPaidBack={dayDeniPaidBack}
                byMethod={byMethod}
                spent={daySpent}
                takeHome={dayProfit - daySpent}
                uncostedSales={dayProfitUnknown}
                stockValue={stats.totalStockValue}
                stockRetailValue={stats.totalStockRetailValue ?? 0}
                owedToYou={getTotalOwed()}
                lowStockCount={toReorder.length}
                onNavigate={goTo}
              />
            )}

            {!isOwner && products.length === 0 && (
              <div className="sheet">
                <p className="text-sm text-muted-foreground">
                  Nothing has been added to sell yet. Ask the owner to add the products
                  you handle and they will show up here.
                </p>
              </div>
            )}

            {!isOwner && lowStockProducts.length > 0 && (
              <button
                type="button"
                onClick={() => goTo('alerts')}
                className="sheet w-full text-left pressable"
              >
                <p className="sheet-heading">Running Low</p>
                <p className="text-lg amount text-warning mt-1">
                  {lowStockProducts.length} {lowStockProducts.length === 1 ? 'item' : 'items'}
                </p>
              </button>
            )}

            {/*
              * The row above is things to do. This is things to look at.
              *
              * Both were buried in the same way: the figures are in Money, the
              * log is behind the More menu, and neither is named on the bar.
              * Putting them on the screen everybody lands on is cheaper than
              * teaching anybody where they live.
              */}
            {isOwner && (
              <div className="grid grid-cols-4 gap-2">
                {[
                  { label: 'Reports', icon: BarChart3, go: () => openDestination(DESTINATION_BY_ID.reports) },
                  { label: 'Spending', icon: Receipt, go: () => openDestination(DESTINATION_BY_ID.spending) },
                  { label: 'Stock', icon: Package, go: () => goTo('products') },
                  { label: 'Activity', icon: History, go: () => goTo('activity') },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.label}
                      type="button"
                      onClick={item.go}
                      className="sheet flex flex-col items-center justify-center gap-1.5 py-3 min-h-[64px] pressable"
                    >
                      <Icon className="h-4 w-4 text-muted-foreground" />
                      <span className="text-[11px] font-medium leading-tight text-center">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {isOwner && daySales.length > 0 && (
              <CashUp
                dateLabel={isToday ? 'today' : format(viewDate, 'MMM d')}
                cashSales={cashSales}
                cashDeniPaid={cashDeniPaid}
                cashSpent={cashSpent}
                nonCashIn={byMethod.filter((m) => m.method !== 'cash').map((m) => ({ label: m.label, amount: m.amount }))}
                openingBalance={openingFor(viewDate)}
                savedCount={countFor(viewDate)}
                onSaveCount={(countedCash, expectedCash) => saveCount(viewDate, countedCash, expectedCash)}
              />
            )}

            {(sales.length > 0 || !isOwner) && (
            <DaySales
              sales={daySalesWithVoided}
              nameFor={nameFor}
              onVoid={voidSale}
              showSeller={isOwner && staffCount > 0}
            />
            )}
          </>
        )}

        {/*
          * One screen, not two behind a toggle.
          *
          * The figures and the tools sit on top, the items themselves below.
          * Splitting them meant choosing between "what is it worth" and "what
          * is there" before you had seen either, and the toggle was the second
          * row of tabs that made Stock feel buried.
          */}
        {activeTab === 'products' && isOwner && (
          <StockPanel
            products={products}
            sales={sales}
            takes={takes}
            onRecordCount={recordCount}
            onImportProducts={bulkImportProducts}
            onLinkToCatalog={linkProductsToCatalog}
            onBusyChange={setCountingShelf}
          />
        )}

        {activeTab === 'products' && !countingShelf && (
          <ProductList
            products={products}
            onSearch={searchProducts}
            onEdit={(p) => { setEditingProduct(p); setShowProductForm(true); }}
            onDelete={deleteProduct}
            onAdd={() => { setEditingProduct(null); setShowProductForm(true); }}
            onSell={(p) => { setSellingProduct(p); setShowSale(true); }}
            onStartSale={() => { setSellingProduct(null); setShowSale(true); }}
            onRestock={isOwner || can('restock_stock') ? (p) => setRestockingProduct(p) : undefined}
            isOwner={isOwner}
          />
        )}

        {activeTab === 'credit' && isOwner && (
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              variant={deniView === 'in' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setDeniView('in')}
            >
              They Owe Me
            </Button>
            <Button
              variant={deniView === 'out' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setDeniView('out')}
            >
              I Owe
            </Button>
          </div>
        )}

        {activeTab === 'credit' && isOwner && deniView === 'out' && (
          <SupplierDebts
            suppliers={suppliers}
            totalOwed={totalOwedToSuppliers}
            debtsFor={debtsFor}
            owedTo={owedTo}
            paymentsFor={paymentsFor}
            supplierName={supplierName}
            onAddSupplier={addSupplier}
            onAddDebt={addDebt}
            onPay={payDebt}
            stockMovements={stockMovements}
            onVoidRestock={voidRestock}
          />
        )}

        {activeTab === 'credit' && (isOwner || can('manage_deni')) && (!isOwner || deniView === 'in') && (
          <CreditManager
            customers={customers}
            creditSales={creditSales}
            totalOwed={getTotalOwed()}
            onAddCustomer={(name, phone) => addCustomer({ name, phone: phone || '', email: '' })}
            onRecordPayment={recordPayment}
            getCustomerTotalOwed={getCustomerTotalOwed}
            getPaymentsForCredit={getPaymentsForCredit}
          />
        )}

        {/* Staff with the permission get Spending on its own -- Reports would
            show them cost prices and profit, which they are not meant to see. */}
        {/* Staff record spending but do not get to see the shop's total
            outgoings: that is a picture of the business, not a record of what
            they just did. */}
        {activeTab === 'spending' && !isOwner && can('record_expenses') && (
          <ExpenseManager
            openFormSignal={openExpenseForm}
            expenses={expenses}
            onAddExpense={addExpense}
            onDeleteExpense={deleteExpense}
            stockMovements={stockMovements}
            onVoidRestock={voidRestock}
            onQuickAddTOT={quickAddTOT}
            monthlySales={isOwner ? currentMonthSales : 0}
            businessCategory={resolveBusinessType(shop?.business_category)}
            showSummary={isOwner}
          />
        )}

        {activeTab === 'money' && isOwner && (
          <Tabs value={moneyTab ?? ''} onValueChange={setMoneyTab}>
            {moneyTab === null && (
              <SectionIndex
                rows={MONEY_SECTIONS}
                onOpen={(id) => setMoneyTab(id)}
              />
            )}
            {moneyTab !== null && (
              <BackTo label="Money" onBack={() => setMoneyTab(null)} />
            )}
            <TabsContent value="spending" className="pt-3">
              <ExpenseManager
                openFormSignal={openExpenseForm}
                expenses={expenses}
                onAddExpense={addExpense}
                onDeleteExpense={deleteExpense}
                stockMovements={stockMovements}
                onVoidRestock={voidRestock}
                onQuickAddTOT={quickAddTOT}
                monthlySales={currentMonthSales}
                businessCategory={resolveBusinessType(shop?.business_category)}
                showSummary
              />
            </TabsContent>
            <TabsContent value="reports" className="pt-3">
              <SalesReports
                sales={sales}
                creditSales={creditSales}
                getCreditPaymentsTotalForRange={getPaymentsTotalForRange}
                getExpenseTotalForRange={getExpenseTotalForRange}
                expenses={expenses}
                salePayments={salePayments}
                stockPurchases={stockMovements.filter((m) => m.reason === 'restock' && m.movementType === 'in')}
                businessCategory={resolveBusinessType(shop?.business_category)}
                onApplyCostsToPastSales={applyCostsToPastSales}
                onGoToExport={() => setMoneyTab('export')}
              />
            </TabsContent>
            <TabsContent value="invoices" className="pt-3">
              <InvoicesPanel
                sales={sales}
                creditSales={creditSales}
                customerName={(id) => customers.find((c) => c.id === id)?.name ?? 'Customer'}
                onGoToBusinessDetails={() => goTo('business')}
                hasPaymentDetails={Boolean(
                  shop?.mpesa_paybill || shop?.cheque_payee || shop?.bank_account
                )}
              />
            </TabsContent>
            <TabsContent value="mpesa" className="pt-3">
              <MpesaReconcile
                sales={allSales}
                salePayments={salePayments}
                entries={mpesaEntries}
                isImporting={mpesaImporting}
                onImport={importEntries}
                onForget={forgetMpesaEntry}
              />
            </TabsContent>
            <TabsContent value="export" className="pt-3">
              <RecordsPanel
                shopName={shop?.name || ''}
                salePayments={salePayments}
                ownerName={String(user?.user_metadata?.full_name || '')}
                mpesaEntries={mpesaEntries}
                getExpenseTotalForRange={getExpenseTotalForRange}
                sales={allSales}
                expenses={expenses}
                creditSales={creditSales}
                creditPayments={creditPayments}
                supplierDebts={supplierDebts}
                suppliers={suppliers}
                products={products}
                customerName={(id) => customers.find((c) => c.id === id)?.name ?? 'Customer'}
                sellerName={fullNameFor}
              />
            </TabsContent>
          </Tabs>
        )}

        {activeTab === 'more' && (
          <MoreMenu
            onNavigate={goTo}
            staffCount={staffCount}
            canInstall={canInstall}
            onInstall={startInstall}
            onOpenShops={() => setShowShopSwitcher(true)}
          />
        )}

        {activeTab === 'alerts' && (
          <LowStockAlerts
            products={products}
            sales={sales}
            onRestock={isOwner || can('restock_stock') ? (p) => setRestockingProduct(p) : undefined}
          />
        )}

        {activeTab === 'staff' && isOwner && <EmployeeManager />}
        {activeTab === 'activity' && isOwner && (
          <ActivityLog
            sales={allSales}
            salePayments={salePayments}
            creditSales={creditSales}
            creditPayments={creditPayments}
            expenses={expenses}
            stockMovements={allStockMovements}
            supplierDebts={supplierDebts}
            supplierPayments={supplierPayments}
            stockTakes={takes}
            tillCounts={tillCounts}
            nameFor={fullNameFor}
            customerName={(id) => customers.find((c) => c.id === id)?.name ?? 'Customer'}
            supplierName={supplierName}
          />
        )}
        {activeTab === 'business' && isOwner && <BusinessDetailsPanel />}
        {activeTab === 'help' && <HelpPanel />}
        {activeTab === 'privacy' && <PrivacyPanel />}
        {activeTab === 'contact' && <ContactPanel />}
        {activeTab === 'about' && <AboutPanel />}
        {activeTab === 'delete-account' && (
          <DeleteAccountPanel
            onExport={isOwner ? () => { setMoneyTab('export'); setActiveTab('money'); } : undefined}
          />
        )}
      </main>

      <Navigation
        activeTab={activeTab}
        onTabChange={goTo}
        isOwner={isOwner}
        deniCount={isOwner || can('manage_deni') ? unpaidDeniCount : 0}
        canManageDeni={can('manage_deni')}
        canRecordExpenses={can('record_expenses')}
        onPrimaryAction={() => setShowQuickActions(true)}
      />

      {showProductForm && isOwner && (
        <ProductForm
          product={editingProduct}
          onSave={handleSaveProduct}
          onClose={() => { setShowProductForm(false); setEditingProduct(null); }}
        />
      )}
      {showSale && (
        <SaleDialog
          products={products}
          customers={customers}
          initialProduct={sellingProduct}
          onSubmit={handleSell}
          onClose={() => { setShowSale(false); setSellingProduct(null); }}
          isOwner={isOwner}
          canOverridePrice={can('override_price')}
          canInvoice={isOwner}
        />
      )}
      {restockingProduct && (
        <RestockDialog
          product={restockingProduct}
          canTakeOnCredit={isOwner}
          canSetCost={isOwner}
          suppliers={suppliers}
          onAddSupplier={addSupplier}
          onRestock={async (input) => {
            await restockProduct(input);
            setRestockingProduct(null);
          }}
          onClose={() => setRestockingProduct(null)}
        />
      )}

      {/* Asked once, after the shop has recorded enough sales to have formed a
          view. Hidden entirely on a device with no way to install. */}
      <InstallNudge
        canInstall={installRoute !== 'none'}
        salesCount={sales.length}
        onInstall={startInstall}
      />
      {showInstallSheet && <InstallSheet onClose={() => setShowInstallSheet(false)} />}
      {showShopSwitcher && <ShopSwitcher onClose={() => setShowShopSwitcher(false)} />}
      {showQuickActions && (
        <QuickActions
          onClose={() => setShowQuickActions(false)}
          onRecordSale={() => setShowSale(true)}
          onRecordSpending={
            isOwner || can('record_expenses')
              ? () => { goTo('spending'); setOpenExpenseForm((n) => n + 1); }
              : undefined
          }
          onRecordRepayment={
            isOwner || can('manage_deni')
              ? () => { goTo('credit'); setDeniView('in'); }
              : undefined
          }
        />
      )}
      {showSearch && (
        <GlobalSearch
          products={products}
          customers={customers}
          onClose={() => setShowSearch(false)}
          onPickProduct={(product) => { setSellingProduct(product); setShowSale(true); }}
          onPickCustomer={() => { goTo('credit'); setDeniView('in'); }}
          onPickDestination={openDestination}
          isOwner={isOwner}
        />
      )}
      {sendingInvoice && (
        <SendInvoiceDialog invoice={sendingInvoice} onClose={() => setSendingInvoice(null)} />
      )}
    </div>
  );
};

export default Index;
