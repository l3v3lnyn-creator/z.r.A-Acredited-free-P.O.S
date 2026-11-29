/**
 * Supabase Database Types
 * 
 * Generated from local src/lib/types.ts
 * For full generation run: npx supabase gen types typescript --remote=xphsiaksleeqvnaysmsv
 */
export type Database = {
  public: {
    Tables: {
      products: { Row: import('./../lib/types').ZraProduct };
      printer_settings: { Row: import('./../lib/types').PrinterSettings };
      company_settings: { Row: import('./../lib/types').CompanySettings };
      menu_items: { Row: import('./../lib/types').MenuItem };
      menu_categories: { Row: import('./../lib/types').MenuCategory };
      restaurant_tables: { Row: import('./../lib/types').RestaurantTable };
      invoices: { Row: import('./../lib/types').ZraInvoice };
      settings: { Row: import('./../lib/types').LocalSetting };
      zra_config: { Row: import('./../lib/types').ZraConfig };
      mobile_money_config: { Row: import('./../lib/types').MmConfig };
      other_settings: { Row: import('./../lib/types').OtherSettings };
      cash_transactions: { Row: import('./../lib/types').CashTransaction };
      customer: { Row: import('./../lib/types').ZraCustomer };
      inventory_location: { Row: import('./../lib/types').InventoryLocation };
      stock_level: { Row: import('./../lib/types').StockLevel };
      purchase_order: { Row: import('./../lib/types').PurchaseOrder };
      purchase_order_item: { Row: import('./../lib/types').PurchaseOrderItem };
      stock_adjustment: { Row: import('./../lib/types').StockAdjustment };
      local_location: { Row: import('./../lib/types').LocalLocation };
      menu_category: { Row: import('./../lib/types').MenuCategory };
      member: { Row: import('./../lib/types').LocalMember };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: {
      vat_category: import('./../lib/types').VatCategory;
      cash_tx_type: import('./../lib/types').CashTxType;
      table_status: import('./../lib/types').TableStatus;
      order_status: import('./../lib/types').OrderStatus;
      order_course: import('./../lib/types').OrderCourse;
      purchase_order_status: import('./../lib/types').PurchaseOrderStatus;
      adjustment_reason_code: import('./../lib/types').AdjustmentReasonCode;
    };
  };
};
