import { describe, it, expect } from "vitest";
import { cartUnitPrice, cartDiscountPercent, computeTotals, type CartLine } from "@/lib/cart";
import type { ZraProduct } from "@/lib/types";

function makeLine(over: Partial<CartLine> = {}, product: Partial<ZraProduct> = {}): CartLine {
  return {
    product: {
      id: "p1",
      name: "Bread",
      plu: "P1",
      selling_incl: 10,
      vat_cat: "STANDARD_RATED",
      ...product,
    } as ZraProduct,
    qty: 1,
    ...over,
  };
}

describe("cart discounts", () => {
  describe("cartUnitPrice", () => {
    it("uses the list price when no discount is set", () => {
      expect(cartUnitPrice(makeLine())).toBe(10);
    });

    it("applies a line percentage discount", () => {
      expect(cartUnitPrice(makeLine({ discountPercent: 10 }))).toBe(9);
    });

    it("applies a whole-sale percentage discount", () => {
      expect(cartUnitPrice(makeLine(), 10)).toBe(9);
    });

    it("stacks the line and sale discounts", () => {
      const line = makeLine({ discountPercent: 10 }, { selling_incl: 100 });
      expect(cartUnitPrice(line, 10)).toBe(81);
    });

    it("applies a manual price before the sale discount", () => {
      const line = makeLine({ price: 20 }, { selling_incl: 100 });
      expect(cartUnitPrice(line, 25)).toBe(15);
    });

    it("clamps percentages to 0–100", () => {
      expect(cartUnitPrice(makeLine({ discountPercent: 150 }))).toBe(0);
      expect(cartUnitPrice(makeLine({ discountPercent: -10 }))).toBe(10);
      expect(cartUnitPrice(makeLine(), -5)).toBe(10);
      expect(cartUnitPrice(makeLine(), 150)).toBe(0);
    });
  });

  describe("cartDiscountPercent", () => {
    it("reports the combined reduction from the list price", () => {
      const line = makeLine({ discountPercent: 10 }, { selling_incl: 100 });
      expect(cartDiscountPercent(line, 10)).toBe(19);
    });

    it("is zero without any discount", () => {
      expect(cartDiscountPercent(makeLine())).toBe(0);
    });

    it("never drops below zero when the price is overridden upwards", () => {
      const line = makeLine({ price: 15 });
      expect(cartDiscountPercent(line)).toBe(0);
    });
  });

  describe("computeTotals", () => {
    it("takes the sale discount off every line", () => {
      const cart = [makeLine({ qty: 2 }), makeLine({ qty: 1 }, { id: "p2", selling_incl: 20 })];
      const totals = computeTotals(cart, 10);
      // (2 x 10 + 20) x 0.9 = 36
      expect(totals.gross).toBe(36);
      expect(totals.listGross).toBe(40);
      expect(totals.savings).toBe(4);
    });

    it("keeps VAT consistent with the discounted gross", () => {
      const totals = computeTotals([makeLine({ qty: 2 })], 10);
      expect(totals.gross).toBe(18);
      expect(totals.taxable).toBe(15.52);
      expect(totals.tax).toBe(2.48);
    });

    it("charges no VAT on zero-rated goods", () => {
      const line = makeLine({ qty: 1 }, { vat_cat: "ZERO_RATED", selling_incl: 50 });
      const totals = computeTotals([line], 10);
      expect(totals.gross).toBe(45);
      expect(totals.taxable).toBe(45);
      expect(totals.tax).toBe(0);
    });

    it("matches the undiscounted totals when the sale discount is zero", () => {
      const cart = [makeLine({ qty: 3 })];
      expect(computeTotals(cart, 0)).toEqual(computeTotals(cart));
    });
  });
});
