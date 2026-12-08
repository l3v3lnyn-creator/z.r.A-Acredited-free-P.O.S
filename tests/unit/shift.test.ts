import { describe, it, expect } from "vitest";
import { shiftCashTotals, varianceLabel, invoiceCash } from "@/lib/shift";

describe("shift cash", () => {
  describe("shiftCashTotals", () => {
    it("adds float and cash sales and subtracts pay-outs and expenses", () => {
      const t = shiftCashTotals({ openingFloat: 100, cashSales: 50, payIn: 10, payOut: 5, expenses: 15, countedCash: 140 });
      // 100 + 50 + 10 - 5 - 15 = 140
      expect(t.expectedCash).toBe(140);
      expect(t.variance).toBe(0);
      expect(t.overShort).toBe("balanced");
    });

    it("reports an over drawer as a positive variance", () => {
      const t = shiftCashTotals({ openingFloat: 0, cashSales: 10, payIn: 0, payOut: 0, expenses: 0, countedCash: 13 });
      expect(t.variance).toBe(3);
      expect(t.overShort).toBe("over");
    });

    it("reports a short drawer as a negative variance", () => {
      const t = shiftCashTotals({ openingFloat: 0, cashSales: 10, payIn: 0, payOut: 0, expenses: 0, countedCash: 7 });
      expect(t.variance).toBe(-3);
      expect(t.overShort).toBe("short");
    });

    it("treats sub-half-cent differences as balanced", () => {
      const t = shiftCashTotals({ openingFloat: 0, cashSales: 10, payIn: 0, payOut: 0, expenses: 0, countedCash: 10.004 });
      expect(t.overShort).toBe("balanced");
    });
  });

  describe("varianceLabel", () => {
    it("labels over, short and balanced", () => {
      expect(varianceLabel(1)).toBe("OVER");
      expect(varianceLabel(-1)).toBe("SHORT");
      expect(varianceLabel(0)).toBe("BALANCED");
      expect(varianceLabel(0.004)).toBe("BALANCED");
    });
  });

  describe("invoiceCash", () => {
    it("uses the cash tender from a payment breakdown", () => {
      expect(invoiceCash({ payments: [{ method: "cash", amount: 30 }, { method: "card", amount: 20 }], tot_amt: 50, refund: false } as never)).toBe(30);
    });

    it("treats a legacy sale without a breakdown as all cash", () => {
      expect(invoiceCash({ payments: null, tot_amt: 50, refund: false } as never)).toBe(50);
    });

    it("negates a cash refund", () => {
      expect(invoiceCash({ payments: [{ method: "cash", amount: 20 }], tot_amt: 20, refund: true } as never)).toBe(-20);
    });

    it("ignores non-cash refunds", () => {
      expect(invoiceCash({ payments: [{ method: "card", amount: 20 }], tot_amt: 20, refund: true } as never)).toBe(0);
    });
  });
});
