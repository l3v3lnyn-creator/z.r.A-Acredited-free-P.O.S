import { db, newId, type LocalInvoice } from "../db";
import { getDeviceId, nextReceiptNo } from "../device";
import { noteLocalWrite } from "../sync/engine";
import { makeOp, enqueueOps } from "../sync/queue";
import { postSaleJournal, postRefundJournal, postJournal, ensureChartOfAccounts, listAccounts } from "../accounting";
import { lineTax, lineTaxable } from "../money";
import type { InvoiceLine, SalePayment, SalePaymentMethod, VatCategory } from "../types";
import { logAudit } from "../audit";

export interface SaleLine {
  productId: string;
  plu: string;
  name: string;
  qty: number;
  unitPrice: number;
  vatCat: VatCategory;
  lineTotal: number;
  discountPercent?: number;
  /** List price before a discount or override; keeps refunds and reports honest. */
  recommendedRetail?: number;
}

export type PaymentMethod = SalePaymentMethod;
export type { SalePayment };

export interface CreateSaleInput {
  storeId: string;
  cashierName: string;
  lines: SaleLine[];
  totals: { gross: number; taxable: number; tax: number };
  paymentMethod: PaymentMethod;
  tendered?: number;
  /** Split tender. When present this is the authoritative payment breakdown. */
  payments?: SalePayment[];
  zraEnabled: boolean;
  locationId?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  deposit?: number;
  note?: string | null;
  /** Menu sales have no stock ledger; set false to skip stock movements. */
  trackStock?: boolean;
}

export interface CreateSaleResult {
  invoice: LocalInvoice;
  localReceiptNo: string;
  offline: boolean;
  balanceDue: number;
}

export async function createSale(input: CreateSaleInput): Promise<CreateSaleResult> {
  const storeId = input.storeId;
  const deviceId = getDeviceId();
  const localid = newId();
  const invoiceId = newId();
  const localReceiptNo = await nextReceiptNo(storeId);
  const now = new Date().toISOString();

  const gross = Number(input.totals.gross.toFixed(2));
  const deposit = Math.max(0, Math.min(Number(input.deposit ?? 0), gross));
  const balanceDue = input.paymentMethod === "credit" ? Number((gross - deposit).toFixed(2)) : 0;
  const paymentStatus = balanceDue > 0 ? "credit" : "paid";
  const saleStatus = input.zraEnabled ? "pending" : "not_required";
  const paidNow = input.paymentMethod === "credit" ? deposit : gross;
  const payments = input.payments && input.payments.length > 0
    ? input.payments.map((payment) => ({
        method: payment.method,
        amount: Number(payment.amount.toFixed(2)),
        ...(payment.reference ? { reference: payment.reference } : {}),
      }))
    : paidNow > 0
      ? [{
          method: input.paymentMethod === "credit" ? ("cash" as const) : input.paymentMethod,
          amount: Number(paidNow.toFixed(2)),
        }]
      : null;

  const invoiceLines: InvoiceLine[] = input.lines.map((l) => ({
    plu: l.plu,
    qty: l.qty,
    description: l.name,
    unitPrice: Number(l.unitPrice.toFixed(2)),
    lineTotal: Number(l.lineTotal.toFixed(2)),
    discountPercent: Number(l.discountPercent ?? 0),
    recommendedRetail: Number((l.recommendedRetail ?? l.unitPrice).toFixed(2)),
    newQty: 0,
    productId: l.productId,
    vatCat: l.vatCat,
  }));

  const invoice: LocalInvoice = {
    id: invoiceId,
    store_id: storeId,
    localid,
    local_receipt_no: localReceiptNo,
    device_id: deviceId,
    tpin: "",
    user_name: input.cashierName,
    lines: invoiceLines,
    rcpt_no: null,
    refund: false,
    processed: false,
    sale_status: saleStatus,
    kind: "NORMAL",
    sales_type: "N",
    tot_item_cnt: input.lines.reduce((s, l) => s + l.qty, 0),
    tot_taxbl_amt: Number(input.totals.taxable.toFixed(2)),
    tot_tax_amt: Number(input.totals.tax.toFixed(2)),
    tot_amt: gross,
    location_id: input.locationId ?? null,
    payment_status: paymentStatus,
    balance_due: balanceDue,
    payments,
    pos_customer_id: input.customerId ?? null,
    customer_name: input.customerName ?? null,
    receipt_note: input.note ?? null,
    created_at: now,
    updated_at: now,
    sync_state: "pending",
  };

  const invoiceOp = makeOp({
    storeId,
    deviceId,
    entity: "invoice",
    entityId: invoiceId,
    op: "insert",
    payload: {
      id: invoiceId,
      localid,
      local_receipt_no: localReceiptNo,
      device_id: deviceId,
      tpin: "",
      user_name: input.cashierName,
      lines: invoiceLines,
      refund: false,
      processed: false,
      sale_status: saleStatus,
      kind: "NORMAL",
      sales_type: "N",
      tot_item_cnt: invoice.tot_item_cnt,
      tot_taxbl_amt: invoice.tot_taxbl_amt,
      tot_tax_amt: invoice.tot_tax_amt,
      tot_amt: gross,
      location_id: input.locationId ?? null,
      payment_status: paymentStatus,
      balance_due: balanceDue,
      payments,
      pos_customer_id: input.customerId ?? null,
      receipt_note: input.note ?? null,
      created_at_client: now,
    },
  });

  const ops = [invoiceOp];

  const trackStock = input.trackStock !== false;
  if (trackStock) {
    for (const line of input.lines) {
      // The movement id must be stable across retries (idempotency key) and must
      // be present in the payload: the server uses it as the ledger primary key.
      const movementId = newId();
      ops.push(
        makeOp({
          storeId,
          deviceId,
          entity: "stock_movement",
          entityId: movementId,
          op: "insert",
          payload: {
            id: movementId,
            product_id: line.productId,
            location_id: input.locationId ?? null,
            delta: -line.qty,
            reason: "sale",
            invoice_localid: localid,
            device_id: deviceId,
          },
          dependsOn: [invoiceOp.op_id],
        }),
      );
    }
  }

  if (input.payments && input.payments.length > 0) {
    // Split tender: one payment row per method so the server sees the breakdown.
    for (const payment of input.payments) {
      const amount = Number(payment.amount.toFixed(2));
      if (amount <= 0) continue;
      ops.push(
        makeOp({
          storeId,
          deviceId,
          entity: "payment",
          entityId: newId(),
          op: "insert",
          payload: {
            invoice_id: invoiceId,
            invoice_localid: localid,
            amount,
            method: payment.method,
            adjust_balance: false,
            created_at_client: now,
          },
          dependsOn: [invoiceOp.op_id],
        }),
      );
    }
  } else if (paidNow > 0) {
    ops.push(
      makeOp({
        storeId,
        deviceId,
        entity: "payment",
        entityId: newId(),
        op: "insert",
        payload: {
          invoice_id: invoiceId,
          invoice_localid: localid,
          amount: Number(paidNow.toFixed(2)),
          method: input.paymentMethod === "credit" ? "credit_deposit" : input.paymentMethod,
          adjust_balance: false,
          created_at_client: now,
        },
        dependsOn: [invoiceOp.op_id],
      }),
    );
  }

  await db.transaction("rw", db.invoices, db.outbox, db.products, db.customers, async () => {
    await db.invoices.put(invoice);
    await enqueueOps(ops);

    for (const line of input.lines) {
      if (!trackStock) break;
      const product = await db.products.get(line.productId);
      if (product) {
        await db.products.update(line.productId, {
          stock_quantity: Math.max(0, Number(product.stock_quantity) - line.qty),
        });
      }
    }

    if (input.customerId && balanceDue > 0) {
      const customer = await db.customers.get(input.customerId);
      if (customer) {
        await db.customers.update(input.customerId, {
          balance: Number(customer.balance ?? 0) + balanceDue,
          updated_at: now,
        });
      }
    }
  });

  const offline = typeof navigator !== "undefined" && navigator.onLine === false;

  // Post the sale to the ledger (debits cash/AR, credits revenue + VAT, COGS).
  // Accounting failures never block the sale itself.
  let costOfGoods = 0;
  for (const line of input.lines) {
    const product = await db.products.get(line.productId);
    costOfGoods += Number(product?.cost_price ?? 0) * line.qty;
  }
  await postSaleJournal(storeId, {
    invoiceId,
    date: now.slice(0, 10),
    gross,
    taxable: Number(input.totals.taxable.toFixed(2)),
    tax: Number(input.totals.tax.toFixed(2)),
    paymentMethod: input.paymentMethod === "mobile_money" ? "mobile_money" : input.paymentMethod,
    paidNow,
    balanceDue,
    costOfGoods: Number(costOfGoods.toFixed(2)),
    customerName: input.customerName ?? null,
    receiptNo: localReceiptNo,
  });

  void noteLocalWrite(storeId);

  const discounted = input.lines.filter((line) => (line.discountPercent ?? 0) > 0.0001);
  if (discounted.length > 0) {
    await logAudit({
      storeId,
      action: "sale.discount",
      entity: "invoice",
      entityId: invoiceId,
      summary: `Sale ${localReceiptNo ?? localid.slice(0, 8)} discounted on ${discounted.length} line(s)`,
      details: {
        gross,
        lines: discounted.map((line) => ({
          product: line.name,
          discountPercent: line.discountPercent,
          unitPrice: line.unitPrice,
        })),
      },
    });
  }

  return { invoice, localReceiptNo, offline, balanceDue };
}

export interface RefundLineInput {
  plu: string;
  productId?: string;
  description?: string;
  qty: number;
  unitPrice: number;
  vatCat: VatCategory;
}

export interface CreateRefundInput {
  storeId: string;
  original: LocalInvoice;
  lines: RefundLineInput[];
  reason: string;
  cashierName: string;
  zraEnabled: boolean;
  refundMethod: PaymentMethod;
}

export interface CreateRefundResult {
  invoice: LocalInvoice;
  localReceiptNo: string;
}

/**
 * Return stock and money for a completed sale without touching the original
 * receipt. The credit note is a normal invoice row with `refund = true` and a
 * link back to the sale, so reports can net it off and the sync engine can push
 * it exactly like a sale.
 */
export async function createRefund(input: CreateRefundInput): Promise<CreateRefundResult> {
  const storeId = input.storeId;
  const original = input.original;
  const deviceId = getDeviceId();
  const localid = newId();
  const invoiceId = newId();
  const localReceiptNo = await nextReceiptNo(storeId);
  const now = new Date().toISOString();

  const requested = input.lines.filter((l) => Number(l.qty) > 0);
  if (requested.length === 0) throw new Error("Select at least one item to refund.");

  // Resolve each line to a product so the stock movement can be queued even
  // for sales taken before productId was stored on the invoice line.
  const resolved = [] as Array<RefundLineInput & { productId?: string; costPrice: number }>;
  for (const line of requested) {
    const product = line.productId
      ? await db.products.get(line.productId)
      : await db.products.where({ store_id: storeId, plu: line.plu }).first();
    resolved.push({
      ...line,
      qty: Number(line.qty),
      unitPrice: Number(line.unitPrice),
      productId: product?.id ?? line.productId,
      vatCat: line.vatCat ?? (product?.vat_cat as VatCategory | undefined) ?? "STANDARD_RATED",
      costPrice: Number(product?.cost_price ?? 0),
    });
  }

  let gross = 0;
  let taxable = 0;
  let tax = 0;
  let itemCount = 0;

  const invoiceLines: InvoiceLine[] = resolved.map((line) => {
    const lineTotal = Number((line.unitPrice * line.qty).toFixed(2));
    gross += lineTotal;
    taxable += lineTaxable(line.unitPrice, line.qty, line.vatCat);
    tax += lineTax(line.unitPrice, line.qty, line.vatCat);
    itemCount += line.qty;
    return {
      plu: line.plu,
      qty: line.qty,
      description: line.description,
      lineTotal,
      discountPercent: 0,
      recommendedRetail: Number(line.unitPrice.toFixed(2)),
      newQty: 0,
      productId: line.productId,
      vatCat: line.vatCat,
    };
  });

  gross = Number(gross.toFixed(2));
  taxable = Number(taxable.toFixed(2));
  tax = Number(tax.toFixed(2));

  const invoice: LocalInvoice = {
    id: invoiceId,
    store_id: storeId,
    localid,
    local_receipt_no: localReceiptNo,
    device_id: deviceId,
    tpin: original.tpin ?? "",
    user_name: input.cashierName,
    lines: invoiceLines,
    rcpt_no: null,
    refund: true,
    refund_reason: input.reason,
    original_invoice_id: original.id,
    processed: false,
    sale_status: input.zraEnabled ? "pending" : "not_required",
    kind: "CREDIT_NOTE",
    sales_type: "N",
    tot_item_cnt: itemCount,
    tot_taxbl_amt: taxable,
    tot_tax_amt: tax,
    tot_amt: gross,
    location_id: original.location_id ?? null,
    payment_status: "paid",
    balance_due: 0,
    pos_customer_id: original.pos_customer_id ?? null,
    customer_name: original.customer_name ?? null,
    created_at: now,
    updated_at: now,
    sync_state: "pending",
  };

  const invoiceOp = makeOp({
    storeId,
    deviceId,
    entity: "invoice",
    entityId: invoiceId,
    op: "insert",
    payload: {
      id: invoiceId,
      localid,
      local_receipt_no: localReceiptNo,
      device_id: deviceId,
      tpin: original.tpin ?? "",
      user_name: input.cashierName,
      lines: invoiceLines,
      refund: true,
      refund_reason: input.reason,
      original_invoice_id: original.id,
      processed: false,
      sale_status: invoice.sale_status,
      kind: "CREDIT_NOTE",
      sales_type: "N",
      tot_item_cnt: itemCount,
      tot_taxbl_amt: taxable,
      tot_tax_amt: tax,
      tot_amt: gross,
      location_id: original.location_id ?? null,
      payment_status: "paid",
      balance_due: 0,
      pos_customer_id: original.pos_customer_id ?? null,
      customer_name: original.customer_name ?? null,
      created_at_client: now,
    },
  });

  const ops = [invoiceOp];

  for (const line of resolved) {
    if (!line.productId) continue;
    const movementId = newId();
    ops.push(
      makeOp({
        storeId,
        deviceId,
        entity: "stock_movement",
        entityId: movementId,
        op: "insert",
        payload: {
          id: movementId,
          product_id: line.productId,
          location_id: original.location_id ?? null,
          delta: line.qty,
          reason: "return",
          invoice_localid: localid,
          reference: original.local_receipt_no ?? original.localid,
          device_id: deviceId,
        },
        dependsOn: [invoiceOp.op_id],
      }),
    );
  }

  await db.transaction(
    "rw",
    [db.invoices, db.outbox, db.products, db.stock_levels, db.customers],
    async () => {
      await db.invoices.put(invoice);
      await enqueueOps(ops);

      for (const line of resolved) {
        if (!line.productId) continue;
        const product = await db.products.get(line.productId);
        if (!product) continue;
        await db.products.update(line.productId, {
          stock_quantity: Number(product.stock_quantity ?? 0) + line.qty,
          updated_at: now,
        });

        if (original.location_id) {
          const level = await db.stock_levels
            .where({ store_id: storeId, product_id: line.productId, location_id: original.location_id })
            .first();
          if (level?.id) {
            await db.stock_levels.update(level.id, {
              quantity: Number(level.quantity ?? 0) + line.qty,
              updated_at: now,
            });
          }
        }
      }

      // A return against a credit sale reduces what the customer still owes.
      if (original.pos_customer_id && original.payment_status === "credit") {
        const customer = await db.customers.get(original.pos_customer_id);
        if (customer) {
          await db.customers.update(customer.id, {
            balance: Math.max(0, Number(customer.balance ?? 0) - gross),
            updated_at: now,
          });
        }
      }
    },
  );

  const costOfGoods = Number(
    resolved.reduce((sum, line) => sum + line.costPrice * line.qty, 0).toFixed(2),
  );

  await postRefundJournal(storeId, {
    invoiceId,
    date: now.slice(0, 10),
    gross,
    taxable,
    tax,
    paymentMethod: input.refundMethod,
    costOfGoods,
    customerName: original.customer_name ?? null,
    receiptNo: localReceiptNo,
  });

  void noteLocalWrite(storeId);

  await logAudit({
    storeId,
    action: "sale.refund",
    entity: "invoice",
    entityId: invoice.id,
    summary: `Refund ${localReceiptNo ?? invoice.localid.slice(0, 8)} · ${input.reason}`,
    details: { gross, tax, paymentMethod: input.refundMethod, items: resolved.length },
  });

  return { invoice, localReceiptNo };
}

export async function listInvoices(
  storeId: string,
  opts: { locationId?: string | null; limit?: number; includeDeleted?: boolean } = {},
): Promise<LocalInvoice[]> {
  let rows = await db.invoices.where({ store_id: storeId }).toArray();

  if (!opts.includeDeleted) rows = rows.filter((r) => !r.deleted_at);
  if (opts.locationId) rows = rows.filter((r) => r.location_id === opts.locationId);

  rows.sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));

  return typeof opts.limit === "number" ? rows.slice(0, opts.limit) : rows;
}

export async function markInvoicePaid(
  storeId: string,
  invoice: Pick<LocalInvoice, "id" | "localid" | "balance_due" | "tot_amt">,
  method = "cash",
  amountInput?: number,
): Promise<void> {
  const due = Number(invoice.balance_due ?? invoice.tot_amt ?? 0);
  // A part payment leaves the rest on the customer's account.
  const amount = Number(Math.min(due, Math.max(0, Number(amountInput ?? due))).toFixed(2));
  if (amount <= 0) return;

  const now = new Date().toISOString();
  const deviceId = getDeviceId();
  const remaining = Number(Math.max(0, due - amount).toFixed(2));
  const settled = remaining <= 0.005;

  const op = makeOp({
    storeId,
    deviceId,
    entity: "payment",
    entityId: newId(),
    op: "insert",
    payload: {
      invoice_id: invoice.id,
      invoice_localid: invoice.localid,
      amount,
      method,
      adjust_balance: true,
      created_at_client: now,
    },
  });

  await db.transaction("rw", db.invoices, db.outbox, db.customers, async () => {
    const current = await db.invoices.get(invoice.id);
    await db.invoices.update(invoice.id, {
      payment_status: settled ? "paid" : "credit",
      balance_due: settled ? 0 : remaining,
      sync_state: "pending",
      updated_at: now,
    });
    await enqueueOps([op]);

    const customerId = current?.pos_customer_id;
    if (customerId) {
      const customer = await db.customers.get(customerId);
      if (customer) {
        await db.customers.update(customerId, {
          balance: Math.max(0, Number(customer.balance ?? 0) - amount),
          updated_at: now,
        });
      }
    }
  });

  // Settle the receivable in the ledger: debit cash/bank, credit AR.
  try {
    await ensureChartOfAccounts(storeId);
    const accounts = await listAccounts(storeId);
    const byCode = new Map(accounts.map((a) => [a.code, a]));
    const cashCode = method === "card" ? "1010" : method === "mobile_money" ? "1020" : "1000";
    const cash = byCode.get(cashCode) ?? byCode.get("1000");
    const ar = byCode.get("1100");
    if (cash && ar) {
      await postJournal(storeId, {
        date: now.slice(0, 10),
        memo: `Receipt for ${invoice.localid.slice(0, 8)}`,
        reference: invoice.localid,
        source: "payment",
        sourceId: op.op_id,
        lines: [
          { accountId: cash.id, debit: amount },
          { accountId: ar.id, credit: amount },
        ],
      });
    }
  } catch (err) {
    console.warn("Could not post payment journal:", err);
  }

  void noteLocalWrite(storeId);

  await logAudit({
    storeId,
    action: "sale.payment",
    entity: "invoice",
    entityId: invoice.id,
    summary: `Payment ${invoice.localid.slice(0, 8)} · ${amount.toFixed(2)} via ${method}`,
    details: { amount, method, remaining },
  });
}

export async function deleteInvoice(storeId: string, invoiceId: string): Promise<void> {
  const now = new Date().toISOString();
  const deviceId = getDeviceId();
  const invoice = await db.invoices.get(invoiceId);
  if (!invoice) return;

  const op = makeOp({
    storeId,
    deviceId,
    entity: "invoice",
    entityId: invoiceId,
    op: "delete",
    payload: { id: invoiceId, localid: invoice.localid },
  });

  await db.transaction("rw", db.invoices, db.outbox, async () => {
    await db.invoices.update(invoiceId, {
      deleted_at: now,
      sync_state: "pending",
      updated_at: now,
    });
    await enqueueOps([op]);
  });

  await logAudit({
    storeId,
    action: "sale.void",
    entity: "invoice",
    entityId: invoiceId,
    summary: `Voided sale ${invoice.localid.slice(0, 8)} (${Number(invoice.tot_amt ?? 0).toFixed(2)})`,
    details: { total: invoice.tot_amt, receipt: invoice.local_receipt_no ?? null },
  });

  void noteLocalWrite(storeId);
}

export async function updateReceiptMeta(
  storeId: string,
  invoiceId: string,
  patch: { user_name?: string; receipt_note?: string | null },
): Promise<void> {
  const now = new Date().toISOString();
  const deviceId = getDeviceId();
  const invoice = await db.invoices.get(invoiceId);
  if (!invoice) return;

  const op = makeOp({
    storeId,
    deviceId,
    entity: "invoice",
    entityId: invoiceId,
    op: "update",
    payload: {
      id: invoiceId,
      localid: invoice.localid,
      user_name: patch.user_name,
      receipt_note: patch.receipt_note,
    },
  });

  await db.transaction("rw", db.invoices, db.outbox, async () => {
    await db.invoices.update(invoiceId, {
      ...(patch.user_name !== undefined ? { user_name: patch.user_name } : {}),
      ...(patch.receipt_note !== undefined ? { receipt_note: patch.receipt_note } : {}),
      sync_state: "pending",
      updated_at: now,
    });
    await enqueueOps([op]);
  });

  void noteLocalWrite(storeId);
}
