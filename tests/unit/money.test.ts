import { describe, it, expect } from "vitest";
import { round2, addZmw, mulZmw, divZmw, allocZmw } from "@/lib/money";
import { sumLines, computeTotals, cartUnitPrice, cartDiscountPercent } from "@/lib/cart";
import type { ZraProduct } from "@/lib/types";

type CartLine = {
  product: ZraProduct;
  qty: number;
  price?: number;
  discountPercent?: number;
};

describe("money utilities", () => {
  describe("round2", () => {
    it("rounds to 2 decimal places", () => {
      expect(round2(1.005)).toBe(1.01);
      expect(round2(1.004)).toBe(1);
      expect(round2(1)).toBe(1);
      expect(round2("1.005")).toBe(1.01);
      expect(round2(0)).toBe(0);
      // JavaScript's Math.round uses "round half away from zero" for positive,
      // but "round half toward positive infinity" for negative (-100.5 -> -100)
      expect(round2(-1.005)).toBe(-1);
    });
  });

  describe("addZmw", () => {
    it("adds monetary amounts correctly", () => {
      expect(addZmw(1.1, 2.2)).toBe(3.3);
      expect(addZmw(0.1, 0.2)).toBe(0.3);
      expect(addZmw(100, 0.01)).toBe(100.01);
      expect(addZmw(-1, 1)).toBe(0);
    });
  });

  describe("mulZmw", () => {
    it("multiplies monetary amounts correctly", () => {
      expect(mulZmw(10, 2)).toBe(20);
      expect(mulZmw(0.1, 0.2)).toBe(0.02);
      expect(mulZmw(33.33, 3)).toBe(99.99);
      expect(mulZmw(10, 0)).toBe(0);
    });
  });

  describe("divZmw", () => {
    it("divides monetary amounts correctly", () => {
      expect(divZmw(10, 2)).toBe(5);
      expect(divZmw(1, 3)).toBe(0.33);
      expect(divZmw(0.01, 2)).toBe(0.01); // rounds to smallest unit
    });
  });

  describe("allocZmw", () => {
    it("allocates an amount proportionally without losing cents", () => {
      const result = allocZmw(100, [1, 1, 1]);
      // The remainder cent goes to the first item (all weights equal)
      expect(result).toEqual([33.34, 33.33, 33.33]);
      expect(result.reduce((a, b) => a + b, 0)).toBe(100);
    });

    it("handles zero total weight", () => {
      expect(allocZmw(100, [0, 0, 0])).toEqual([0, 0, 0]);
    });

    it("handles single item", () => {
      expect(allocZmw(100, [1])).toEqual([100]);
    });
  });
});

describe("cart math", () => {
  const makeProduct = (over: Partial<ZraProduct> = {}): ZraProduct => ({
    id: "p1",
    localid: null,
    plu: "123",
    name: "Test",
    type: "product",
    vat_cat: "STANDARD_RATED",
    selling_incl: 100,
    department: null,
    country_of_origin: "ZM",
    archive: false,
    zra_registered: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    item_cd: null,
    item_cls_cd: null,
    item_ty_cd: "P",
    pkg_unit_cd: "PC",
    qty_unit_cd: "PC",
    tax_ty_cd: "VAT",
    bcd: null,
    item_expr_dt: null,
    use_yn: "Y",
    digitax_id: null,
    item_number: null,
    item_status: "A",
    stock_quantity: 10,
    bar_code: null,
    recommended_retail_price: null,
    ipl_category_code: null,
    tl_category_code: null,
    excise_category_code: null,
    tot_category_code: null,
    insurable: false,
    reorder_point: 0,
    min_stock: 0,
    max_stock: 0,
    cost_price: 50,
    last_count_date: null,
    image_url: null,
    environment_id: null,
    is_shared: false,
    ...over,
  });

  const makeLine = (over: Partial<CartLine> = {}): CartLine => ({
    product: makeProduct(),
    qty: 1,
    ...over,
  });

  describe("cartUnitPrice", () => {
    it("returns list price when no discount or override", () => {
      const line = makeLine();
      expect(cartUnitPrice(line)).toBe(100);
    });

    it("applies percentage discount to list price", () => {
      const line = makeLine({ discountPercent: 10 });
      expect(cartUnitPrice(line)).toBe(90);
    });

    it("uses manual price override when set", () => {
      const line = makeLine({ price: 80 });
      expect(cartUnitPrice(line)).toBe(80);
    });

    it("applies discount to manual price override", () => {
      const line = makeLine({ price: 80, discountPercent: 10 });
      expect(cartUnitPrice(line)).toBe(72);
    });

    it("clamps discount to 0-100", () => {
      expect(cartUnitPrice(makeLine({ discountPercent: 150 }))).toBe(0);
      expect(cartUnitPrice(makeLine({ discountPercent: -10 }))).toBe(100);
    });
  });

  describe("cartDiscountPercent", () => {
    it("returns 0 when no discount", () => {
      expect(cartDiscountPercent(makeLine())).toBe(0);
    });

    it("calculates discount from list price", () => {
      expect(cartDiscountPercent(makeLine({ discountPercent: 10 }))).toBe(10);
    });

    it("calculates discount from manual price override", () => {
      // 80 is 20% off 100
      expect(cartDiscountPercent(makeLine({ price: 80 }))).toBe(20);
    });

    it("calculates combined discount from override + discount%", () => {
      // 80 * 0.9 = 72, which is 28% off 100
      expect(cartDiscountPercent(makeLine({ price: 80, discountPercent: 10 }))).toBe(28);
    });
  });

  describe("computeTotals", () => {
    it("sums line totals correctly", () => {
      const lines = [makeLine({ qty: 2, product: makeProduct({ selling_incl: 10 }) })];
      const totals = computeTotals(lines);
      expect(totals.gross).toBe(20);
      expect(totals.listGross).toBe(20);
      expect(totals.savings).toBe(0);
    });

    it("calculates savings from discounts", () => {
      const lines = [
        makeLine({ qty: 1, discountPercent: 10 }), // 90
        makeLine({ qty: 2 }), // 200
      ];
      const totals = computeTotals(lines);
      expect(totals.gross).toBe(290);
      expect(totals.listGross).toBe(300);
      expect(totals.savings).toBe(10);
    });

    it("calculates tax correctly for standard rated items", () => {
      const lines = [makeLine({ qty: 1, product: makeProduct({ selling_incl: 116, vat_cat: "STANDARD_RATED" }) })];
      // 116 / 1.16 = 100 taxable, tax = 16
      const totals = computeTotals(lines);
      expect(totals.taxable).toBeCloseTo(100, 1);
      expect(totals.tax).toBeCloseTo(16, 1);
      expect(totals.gross).toBe(116);
    });

    it("calculates tax correctly for zero rated items", () => {
      const lines = [makeLine({ qty: 1, product: makeProduct({ selling_incl: 100, vat_cat: "ZERO_RATED" }) })];
      const totals = computeTotals(lines);
      expect(totals.taxable).toBe(100);
      expect(totals.tax).toBe(0);
      expect(totals.gross).toBe(100);
    });

    it("calculates tax correctly for exempt items", () => {
      const lines = [makeLine({ qty: 1, product: makeProduct({ selling_incl: 100, vat_cat: "EXEMPT" }) })];
      const totals = computeTotals(lines);
      expect(totals.taxable).toBe(100);
      expect(totals.tax).toBe(0);
      expect(totals.gross).toBe(100);
    });

    it("handles mixed VAT categories", () => {
      const lines = [
        makeLine({ qty: 1, product: makeProduct({ selling_incl: 116, vat_cat: "STANDARD_RATED" }) }),
        makeLine({ qty: 1, product: makeProduct({ selling_incl: 100, vat_cat: "ZERO_RATED" }) }),
      ];
      const totals = computeTotals(lines);
      expect(totals.taxable).toBeCloseTo(200, 1); // 100 + 100
      expect(totals.tax).toBeCloseTo(16, 1);
      expect(totals.gross).toBe(216);
    });
  });

  describe("sumLines (invoice totals)", () => {
    it("sums line totals correctly", () => {
      const lines = [{ unit_price: 10, qty: 2, vat_cat: "STANDARD_RATED" }];
      const totals = sumLines(lines);
      expect(totals.subtotal).toBe(20);
    });

    it("calculates tax from stored unit prices", () => {
      const lines = [
        { unit_price: 116, qty: 1, vat_cat: "STANDARD_RATED" },
        { unit_price: 100, qty: 1, vat_cat: "ZERO_RATED" },
      ];
      const totals = sumLines(lines);
      expect(totals.subtotal).toBe(216);
      expect(totals.tax).toBeCloseTo(16, 1);
      expect(totals.taxable).toBeCloseTo(200, 1);
      expect(totals.total).toBe(216);
    });
  });
});
