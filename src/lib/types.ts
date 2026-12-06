export type VatCategory = "STANDARD_RATED" | "ZERO_RATED" | "EXEMPT" | "NOT_TAXABLE";

export interface ZraProduct {
  id: string; localid: string | null; plu: string; name: string; type: string;
  vat_cat: VatCategory; selling_incl: number; department: string | null;
  country_of_origin: string; archive: boolean; zra_registered: boolean;
  created_at: string; updated_at: string; item_cd: string | null; item_cls_cd: string | null;
  item_ty_cd: string; pkg_unit_cd: string; qty_unit_cd: string; tax_ty_cd: string;
  bcd: string | null; item_expr_dt: string | null; use_yn: string;
  digitax_id: string | null; item_number: string | null; item_status: string;
  stock_quantity: number; bar_code: string | null; recommended_retail_price: number | null;
  ipl_category_code: string | null; tl_category_code: string | null;
  excise_category_code: string | null; tot_category_code: string | null; insurable: boolean;
  reorder_point: number; min_stock: number; max_stock: number;
  cost_price: number; last_count_date: string | null; image_url: string | null;
  environment_id: string | null; is_shared: boolean;
}

export interface InventoryLocation {
  id: string; name: string; code: string; address: string | null;
  is_active: boolean; created_at: string; updated_at: string;
}

export interface StockLevel {
  id: string; product_id: string; location_id: string; quantity: number;
  created_at: string; updated_at: string;
}

export type PurchaseOrderStatus = "draft" | "sent" | "partially_received" | "received" | "cancelled";

export interface PurchaseOrder {
  id: string; po_number: string; supplier_id: string | null;
  location_id: string | null; status: PurchaseOrderStatus; total: number;
  notes: string | null; expected_date: string | null;
  created_at: string; updated_at: string;
}

export interface PurchaseOrderItem {
  id: string; purchase_order_id: string; product_id: string;
  quantity_ordered: number; quantity_received: number; unit_cost: number;
  created_at: string;
}

export type AdjustmentReasonCode =
  | "restock" | "damaged" | "theft" | "spoilage" | "count_correction"
  | "transfer_in" | "transfer_out" | "return" | "promotion" | "other";

export interface StockAdjustment {
  id: string; product_id: string; location_id: string | null;
  quantity_change: number; resulting_quantity: number | null;
  reason_code: AdjustmentReasonCode; notes: string | null;
  reference: string | null; created_at: string;
}

export interface InvoiceLine {
  plu: string; qty: number; description?: string; lineTotal?: number;
  discountPercent?: number; recommendedRetail?: number; expire?: string; newQty?: number;
  /** Price actually charged per unit after a discount or price override. */
  unitPrice?: number;
  /** Captured at sale time so a later return can restore the right stock row. */
  productId?: string; vatCat?: VatCategory;
}

export type SalePaymentMethod = "cash" | "card" | "mobile_money" | "credit";

/** One tender line. A sale with more than one is a split payment. */
export interface SalePayment {
  method: SalePaymentMethod;
  amount: number;
  reference?: string | null;
}

export interface ZraInvoice {
  id: string; localid: string; invoice_number: string | null; tpin: string;
  user_name: string; lines: InvoiceLine[]; rcpt_no: number | null;
  intrl_data: string | null; rcpt_sign: string | null; tot_rcpt_no: number | null;
  vsdc_rcpt_pbct_date: string | null; sdc_id: string | null; mrc_no: string | null;
  result_code: string | null; result_message: string | null; processed: boolean;
  created_at: string; invc_no: string | null; tot_item_cnt: number | null;
  tot_taxbl_amt: number | null; tot_tax_amt: number | null; tot_amt: number | null;
  sales_lines: unknown; result_dt: string | null; sales_type: string;
  digitax_id: string | null; sale_number: string | null; receipt_url: string | null;
  serial_number: string | null; sales_tax_summary: unknown; queue_status: string | null;
  sale_status: string; kind: string; customer_id: string | null;
  exchange_rate: number | null; destination_country_code: string | null;
  retry_count: number; last_retry_at: string | null; next_retry_at: string | null;
  refund: boolean; refund_number: number | null;
  refund_reason: string | null; original_invoice_id: string | null;
  location_id: string | null;
  local_receipt_no?: string | null;
  customer_name?: string | null;
  payment_status: string; balance_due: number;
  payments?: SalePayment[] | null;
}

export interface ZraCustomer {
  id: string; digitax_id: string | null; customer_name: string;
  customer_tpin: string | null; email: string | null; phone: string | null;
  address: string | null; is_lpo: boolean;
  sync_status: string; last_sync_error: string | null; synced_at: string | null;
  created_at: string; updated_at: string;
}

export interface ZraStockMovement {
  id: string; item_id: string; item_code: string | null;
  quantity: number; action: string; movement_type: string;
  resulting_stock: number | null; status: string; result_message: string | null;
  reported_at: string | null; created_at: string;
}

export interface ZraConfig {
  id: string; api_key: string; base_url: string; tpin: string; branch_id: string;
  device_id: string; merchant_no: string; currency: string; vsdc_serial: string;
  environment: string; timeout: number; digitax_api_key: string;
  digitax_base_url: string; digitax_environment: string;
  zra_enabled: boolean;
}

export interface MmConfig {
  id: string;
  mtn_subscription_key: string; mtn_api_user: string; mtn_api_key: string;
  mtn_target_environment: string; mtn_base_url: string;
  mtn_business_msisdn: string;
  airtel_client_id: string; airtel_client_secret: string; airtel_base_url: string;
  airtel_country: string; airtel_currency: string;
  airtel_business_msisdn: string;
  zamtel_api_key: string; zamtel_base_url: string; zamtel_merchant_code: string;
  zamtel_business_msisdn: string;
  callback_url: string; environment: string;
  manual_mode: boolean;
  created_at: string; updated_at: string;
}

export interface CompanySettings {
  id: string;
  company_name: string; address: string; city: string; country: string;
  tin: string; phone: string; email: string; logo_url: string | null;
  created_at: string; updated_at: string;
}

export interface PrinterSettings {
  id: string;
  connection_type: string; printer_name: string; paper_width: number;
  ip_address: string; port: number; copies: number;
  footer_text: string; auto_print: boolean;
  font_size: string; show_logo: boolean; show_cashier_name: boolean;
  show_tax_breakdown: boolean; show_barcode: boolean; header_alignment: string;
  line_spacing: string; margin: number;
  show_company_name: boolean; show_company_address: boolean; show_company_tin: boolean;
  show_company_phone: boolean; show_customer_name: boolean; show_payment_method: boolean;
  show_change: boolean; show_receipt_number: boolean; show_datetime: boolean;
  /** Show company logo on receipt (uses logo_url from company_settings). */
  show_company_logo: boolean;
  /** Base64 or URL of company logo to print. Cached from company_settings.logo_url. */
  company_logo_url: string | null;
  bluetooth_device_id: string | null; bluetooth_device_name: string | null;
  last_tested_at: string | null; last_test_result: string | null;
  // WnO POS printer settings
  header_text: string; beep_on_print: boolean; open_drawer: boolean; cut_paper: boolean;
  kitchen_printer_name: string; kitchen_auto_print: boolean;
  // WnO POS advanced settings
  comm_initial: string; comm_title_size: string; comm_cut: string; comm_drawer: string; comm_beep: string;
  print_num: number; display_table_name: boolean; display_staff_name: boolean; display_order_number: boolean;
  display_invoice_number: boolean; display_order_time: boolean; display_tax_number: boolean;
  enable: boolean; enable_tip_guide: boolean; display_barcode: boolean; show_cancel_item: boolean;
  enable_beep: boolean; enable_drawer: boolean; is_raster_image: boolean; label_format: number;
  print_separate: boolean; display_guest_number: boolean; display_both_names: boolean;
  display_category_name: boolean; display_customer_info: boolean; display_item_zero_price: boolean;
  logo_name: string; header: string; footer: string; font_size_wn: number;
  margin_top: number; margin_bottom: number; margin_left: number; margin_right: number;
  printer_type: number; lang: string; pos_device_id: string; bottom_image_name: string;
  // Hosting/Network
  hosting_ip: string; service_name: string; bt_name: string; usb_name: string; model: string;
  conn_type: number; print_type: number; paper_height: number;
  created_at: string; updated_at: string;
}

export type CashTxType = "pay_in" | "pay_out" | "expense";

export interface CashTransaction {
  id: string;
  type: CashTxType;
  amount: number;
  category: string;
  description: string;
  reference: string | null;
  location_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface OtherSettings {
  id: string;
  currency_code: string; currency_symbol: string; tax_inclusive: boolean;
  receipt_header: string; low_stock_alerts: boolean;
  business_mode: string | null;
  item_sharing_mode: "shared" | "isolated" | "selective";
  default_environment_for_new_items: string | null;
  created_at: string; updated_at: string;
}

export interface MenuCategory {
  id: string;
  name: string;
  sort_order: number;
  is_active: boolean;
  location_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface MenuItem {
  id: string;
  name: string;
  description: string | null;
  price: number;
  cost_price: number;
  category_id: string | null;
  vat_cat: VatCategory;
  plu: string;
  bar_code: string | null;
  image_url: string | null;
  prep_time_mins: number;
  default_course: OrderCourse;
  allergens: string | null;
  calories: number | null;
  is_available: boolean;
  sort_order: number;
  location_id: string | null;
  zra_product_id: string | null;
  created_at: string;
  updated_at: string;
}

export type TableStatus = "available" | "occupied" | "reserved" | "cleaning";

export interface RestaurantTable {
  id: string;
  table_number: string;
  seats: number;
  section: string | null;
  status: TableStatus;
  is_active: boolean;
  location_id: string | null;
  created_at: string;
  updated_at: string;
}

export type OrderStatus = "open" | "sent" | "preparing" | "ready" | "served" | "paid" | "cancelled";
export type OrderCourse = "starter" | "main" | "dessert" | "drinks" | "side" | "none";

export interface OrderItem {
  id: string;
  order_id: string;
  product_id: string;
  product_name: string;
  plu: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  vat_cat: VatCategory;
  course: OrderCourse;
  notes: string | null;
  status: "pending" | "preparing" | "ready" | "served" | "cancelled";
  created_at: string;
  updated_at: string;
}

export interface RestaurantOrder {
  id: string;
  order_number: string;
  table_id: string | null;
  table_number: string | null;
  status: OrderStatus;
  party_size: number;
  server_name: string | null;
  invoice_id: string | null;
  subtotal: number;
  tax: number;
  total: number;
  service_charge: number;
  location_id: string | null;
  created_at: string;
  updated_at: string;
  items?: OrderItem[];
}
