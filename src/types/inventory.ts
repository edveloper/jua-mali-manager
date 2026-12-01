export interface Product {
  id: string;
  name: string;
  durationMinutes?: number;
  costPrice: number;
  sellingPrice: number;
  /** Owner-set floor for negotiated prices. null = unbounded. */
  minPrice?: number | null;
  /** Owner-set ceiling for negotiated prices. null = unbounded. */
  maxPrice?: number | null;
  quantity: number;
  lowStockThreshold: number;
  category?: string;
  /*
   * The shared catalogue entry this is a copy of, when we know it. Null is
   * ordinary and permanent for anything a shop sells that nobody else does.
   */
  canonicalId?: string | null;
  /** 'chosen' means a person tapped it. 'matched' means we guessed. */
  canonicalSource?: 'chosen' | 'matched' | null;
  /*
   * How many sellable units come in one pack, when the shop buys by the pack
   * and sells by the unit. Null means it is bought the same way it is sold.
   */
  unitsPerPack?: number | null;
  /** What that pack is called here: crate, carton, bale, dozen. */
  packLabel?: string | null;
  /** The number printed on the packet. Unique within a shop when set. */
  barcode?: string | null;
  /*
   * Whether this thing sits on a shelf.
   *
   * False for a haircut, a plate of pilau, a car wash. Those have a price
   * and no quantity, and every stock figure the app would show for them is
   * invented. Defaults true, because almost everything is a thing.
   */
  tracksStock?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * One delivery, said either way.
 *
 * `quantity`/`unitCost` and `packCount`/`unitsPerPack`/`packCost` are two
 * descriptions of the same event, never a mixture. An object rather than nine
 * positional arguments, which is what it had grown to and where the next
 * argument would have gone in silently wrong.
 */
export interface RestockInput {
  productId: string;
  happenedAt: string;
  allocationMode: 'cash' | 'accrual';
  notes?: string;
  paidNow: boolean;
  supplierId?: string;
  paymentMethod?: string;
  quantity?: number;
  unitCost?: number;
  packCount?: number;
  unitsPerPack?: number;
  packCost?: number;
}

export interface Service {
  id: string;
  name: string;
  category?: string;
  costPrice: number;
  sellingPrice: number;
  quantity: number;
  lowStockThreshold: number;
  durationMinutes?: number;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface ServiceSale {
  id: string;
  serviceId: string;
  serviceName: string;
  quantity: number;
  totalAmount: number;
  profit: number;
  staffName?: string;
  sessionTime?: string;
  notes?: string;
  status?: 'completed' | 'scheduled' | 'cancelled';
  createdAt: Date | string;
}

export interface Sale {
  id: string;
  /** Groups the lines a customer bought in one go. Its own id for older sales. */
  receiptId: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  costPrice: number;
  /** What the catalog price was at the time, so premium/discount is reportable. */
  listPriceAtSale?: number;
  priceSource?: 'list' | 'override';
  soldBy?: string | null;
  /** null means the sale predates payment-method tracking, not that it was cash. */
  paymentMethod?: string | null;
  /** M-Pesa or bank code captured at the till, for later reconciliation. */
  paymentReference?: string | null;
  /** Set when the sale was cancelled. Voided sales are excluded from all totals. */
  voidedAt?: string | null;
  voidedBy?: string | null;
  totalAmount: number;
  /*
   * null when nobody recorded what the item cost, which is not the same as
   * zero.
   *
   * It used to be a number always, worked out as price minus cost. With no
   * cost on file that is price minus nothing, so the app reported a hundred
   * per cent margin and quietly folded it into take-home. Somebody who forgot
   * to fill in one field was told their batteries were their best product.
   *
   * A genuine zero still exists and is still a number: a haircut costs the
   * barber nothing in materials, and its profit really is the whole price.
   * The difference between that and an unanswered question is the whole point
   * of this being nullable.
   */
  profit: number | null;
  isCredit?: boolean;
  customerId?: string;
  createdAt: Date;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email?: string;
  createdAt: string;
}

export interface CreditSale {
  id: string;
  customerId: string;
  saleId: string;
  /** Set when the debt is the unpaid part of a whole receipt. */
  receiptId?: string | null;
  productName: string;
  quantity: number;
  amount: number;
  balance: number; 
  status: 'pending' | 'partially_paid' | 'paid';
  createdAt: string;
}

/**
 * One way a receipt was settled. A receipt paid part in cash and part by M-Pesa
 * has two of these; an ordinary cash sale has one. This -- not
 * `Sale.paymentMethod` -- is the answer to "how did the money arrive", because
 * a sale line cannot describe a payment that was split across several lines.
 */
export interface SalePayment {
  id: string;
  receiptId: string;
  amount: number;
  method: string;
  reference?: string | null;
  createdAt: string;
}

export interface CreditPayment {
  id: string;
  creditSaleId: string;
  customerId: string;
  amount: number;
  /** When the money actually came in. This is the date reports use. */
  paidAt: string;
  paymentMethod?: string | null;
  notes?: string;
  createdAt: string;
  recordedBy?: string | null;
}

export interface DashboardStats {
  totalProducts: number;
  lowStockCount: number;
  /** Inventory on hand valued at what it cost you. This is the asset figure. */
  totalStockValue: number;
  /** What that same stock would bring in if it all sold at list price. */
  totalStockRetailValue?: number;
  /** Services only: remaining capacity valued at service price. Not an asset. */
  totalCapacityValue?: number;
  todaySales: number;
  todayProfit: number;
  totalCreditOwed?: number;
}

export interface Expense {
  id: string;
  category: string;
  description: string;
  amount: number;
  date: string;
  expenseType: 'one_off' | 'variable' | 'recurring';
  recurrenceUnit: 'none' | 'daily' | 'weekly' | 'monthly' | 'annual';
  allocationMode: 'cash' | 'accrual';
  /**
   * 'restock' means the Restock flow created it, so its cost is already carried
   * as COGS and it must not be counted again as an operating expense.
   */
  source: 'manual' | 'restock';
  /*
   * Whether this is the cost of making the thing, or the cost of keeping the
   * doors open. Ingredients for a restaurant are the first; rent is the second.
   * Never true on restock spend, which already counts through the sale.
   */
  isCostOfSales?: boolean;

  /** null on older rows and on restock spend; treated as cash when closing the till. */
  paymentMethod?: string | null;
  /** null on anything recorded before the column existed. */
  recordedBy?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  createdAt: string;
}

export interface ExpenseDraft {
  category: string;
  description: string;
  amount: number;
  date: string;
  expenseType: 'one_off' | 'variable' | 'recurring';
  recurrenceUnit: 'none' | 'daily' | 'weekly' | 'monthly' | 'annual';
  allocationMode: 'cash' | 'accrual';
  isCostOfSales?: boolean;
  paymentMethod?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
}

export interface StockMovement {
  id: string;
  productId: string;
  productName: string;
  movementType: 'in' | 'out' | 'adjustment';
  reason: 'restock' | 'sale' | 'damage' | 'return' | 'manual_adjustment';
  quantity: number;
  unitCost: number;
  totalCost: number;
  notes?: string;
  happenedAt: string;
  expenseId?: string | null;
  createdBy?: string | null;
  voidedAt?: string | null;
  voidedBy?: string | null;
  voidReason?: string | null;
  previousCostPrice?: number | null;
}
