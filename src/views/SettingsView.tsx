import { useEffect, useState } from "react";
import { supabase, FUNCTIONS_URL } from "../lib/supabase";
import type { ZraConfig, MmConfig, CompanySettings, PrinterSettings, OtherSettings, InventoryLocation } from "../lib/types";
import { testMmProvider, type MmProvider } from "../lib/mobileMoney";
import { testZraConnection } from "../lib/zra";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { Modal } from "../components/Modal";
import { testConnection, printTestReceipt, discoverBluetoothPrinter, isBluetoothSupported, isWebUSBSupported } from "../lib/printer";
import { getActiveStoreId } from "../lib/activeStore";
import { BUILT_IN_ENVS, useBusinessMode } from "../hooks/useBusinessMode";
import type { Toasts } from "../hooks/useToasts";

type Section = "environment" | "company" | "locations" | "printer" | "other" | "zra" | "mtn" | "airtel" | "zamtel" | "shared" | "tableGroups" | "kitchenDisplay" | "courses" | "modifiers" | "paymentMethods" | "itemSharing" | "";
type ZraProvider = "digitax" | "vsdc";

function hasDigitaxKey(value: string | null | undefined): boolean {
  const key = (value ?? "").trim();
  return !!key && !key.toLowerCase().startsWith("placeholder");
}

function hasVsdcKey(value: string | null | undefined): boolean {
  const key = (value ?? "").trim();
  return !!key && !key.startsWith("Mak8Tech") && !key.toLowerCase().startsWith("placeholder");
}

export function SettingsView({ toasts }: { toasts: Toasts }) {
  const [zra, setZra] = useState<ZraConfig | null>(null);
  const [zraProvider, setZraProvider] = useState<ZraProvider>("digitax");
  const [mm, setMm] = useState<MmConfig | null>(null);
  const [company, setCompany] = useState<CompanySettings | null>(null);
  const [printer, setPrinter] = useState<PrinterSettings | null>(null);
  const [other, setOther] = useState<OtherSettings | null>(null);
  const [locations, setLocations] = useState<InventoryLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingZra, setSavingZra] = useState(false);
  const [savingZraToggle, setSavingZraToggle] = useState(false);
  const [savingMm, setSavingMm] = useState(false);
  const [testingMm, setTestingMm] = useState<MmProvider | null>(null);
  const [savingCompany, setSavingCompany] = useState(false);
  const [savingPrinter, setSavingPrinter] = useState(false);
  const [savingOther, setSavingOther] = useState(false);

  // Restaurant-specific state
  const [tableGroups, setTableGroups] = useState<{ id: string; name: string; active: boolean }[]>([]);
  const [tableGroupName, setTableGroupName] = useState("");
  const [tableGroupActive, setTableGroupActive] = useState(true);
  const [editingTableGroup, setEditingTableGroup] = useState<{ id: string; name: string; active: boolean } | null>(null);
  const [savingTableGroup, setSavingTableGroup] = useState(false);

  const [kitchenDisplays, setKitchenDisplays] = useState<{ id: string; name: string; ip: string; active: boolean; courses: string[] }[]>([]);
  const [kitchenDisplayName, setKitchenDisplayName] = useState("");
  const [kitchenDisplayIP, setKitchenDisplayIP] = useState("");
  const [kitchenDisplayActive, setKitchenDisplayActive] = useState(true);
  const [kitchenDisplayCourses, setKitchenDisplayCourses] = useState<string[]>([]);
  const [editingKitchenDisplay, setEditingKitchenDisplay] = useState<{ id: string; name: string; ip: string; active: boolean; courses: string[] } | null>(null);
  const [savingKitchenDisplay, setSavingKitchenDisplay] = useState(false);

  const [courses, setCourses] = useState<{ id: string; name: string; prepTime: number }[]>([]);
  const [courseName, setCourseName] = useState("");
  const [coursePrepTime, setCoursePrepTime] = useState(0);
  const [editingCourse, setEditingCourse] = useState<{ id: string; name: string; prepTime: number } | null>(null);
  const [savingCourse, setSavingCourse] = useState(false);

  const [modifierGroups, setModifierGroups] = useState<{ id: string; name: string; minQty: boolean; maxQty: boolean }[]>([]);
  const [modifierGroupName, setModifierGroupName] = useState("");
  const [modifierGroupMinQty, setModifierGroupMinQty] = useState(false);
  const [modifierGroupMaxQty, setModifierGroupMaxQty] = useState(false);
  const [editingModifierGroup, setEditingModifierGroup] = useState<{ id: string; name: string; minQty: boolean; maxQty: boolean } | null>(null);
  const [savingModifierGroup, setSavingModifierGroup] = useState(false);

  const [paymentMethods, setPaymentMethods] = useState<{ id: string; name: string; type: number; openDrawer: boolean; isDefault: boolean; active: boolean }[]>([]);
  const [paymentMethodName, setPaymentMethodName] = useState("");
  const [paymentMethodType, setPaymentMethodType] = useState(0);
  const [paymentMethodOpenDrawer, setPaymentMethodOpenDrawer] = useState(false);
  const [paymentMethodDefault, setPaymentMethodDefault] = useState(false);
  const [paymentMethodActive, setPaymentMethodActive] = useState(true);
  const [editingPaymentMethod, setEditingPaymentMethod] = useState<{ id: string; name: string; type: number; openDrawer: boolean; isDefault: boolean; active: boolean } | null>(null);
  const [savingPaymentMethod, setSavingPaymentMethod] = useState(false);

  const [open, setOpen] = useState<Section>("environment");
  const { mode, setMode, isRestaurant, isHospitality, isMechanic, isServices } = useBusinessMode();

  const saveBusinessMode = async (newMode: string) => {
    const { data: existing } = await supabase.from("other_settings").select("id").order("created_at", { ascending: false }).limit(1).maybeSingle();
    const row = existing as { id: string } | null;
    if (row) {
      await supabase.from("other_settings").update({ business_mode: newMode, updated_at: new Date().toISOString() }).eq("id", row.id);
    } else {
      await supabase.from("other_settings").insert({ business_mode: newMode, currency_code: "ZMW", currency_symbol: "K", tax_inclusive: true, low_stock_alerts: true });
    }
    toasts.success(`Switched to ${newMode} mode`);
  };

  const chooseMode = (next: "retail" | "restaurant" | "hospitality") => {
    if (next === mode) return;
    setMode(next);
    void saveBusinessMode(next);
  };

  const modeLabel = mode === "retail" ? "Retail" : mode === "restaurant" ? "Restaurant" : "Hospitality";

  const load = async () => {
    setLoading(true);
    const [zraRes, mmRes, coRes, prRes, otRes, locRes] = await Promise.all([
      supabase.from("zra_config").select("*").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("mobile_money_config").select("*").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("company_settings").select("*").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("printer_settings").select("*").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("other_settings").select("*").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("inventory_locations").select("*").order("name", { ascending: true }),
    ]);
    if (zraRes.error) {
      toasts.error(zraRes.error.message);
    } else {
      const saved = (zraRes.data as ZraConfig) ?? null;
      setZra(saved);
      setZraProvider(saved && hasDigitaxKey(saved.digitax_api_key) ? "digitax" : saved && hasVsdcKey(saved.api_key) ? "vsdc" : "digitax");
    }
    if (mmRes.error) toasts.error(mmRes.error.message); else setMm((mmRes.data as MmConfig) ?? null);
    if (coRes.error) toasts.error(coRes.error.message); else setCompany((coRes.data as CompanySettings) ?? null);
    if (prRes.error) toasts.error(prRes.error.message); else setPrinter((prRes.data as PrinterSettings) ?? null);
    if (otRes.error) toasts.error(otRes.error.message); else setOther((otRes.data as OtherSettings) ?? null);
    if (locRes.error) toasts.error(locRes.error.message); else setLocations((locRes.data as InventoryLocation[]) ?? []);
    setLoading(false);
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  const saveZra = async (): Promise<boolean> => {
    if (!zra) return false;
    setSavingZra(true);
    const useDigitax = zraProvider === "digitax";
    const { error } = await supabase.from("zra_config").update({
      api_key: useDigitax ? "" : zra.api_key.trim(),
      base_url: zra.base_url.trim(), tpin: zra.tpin.trim(),
      branch_id: zra.branch_id.trim(), device_id: zra.device_id.trim(),
      merchant_no: zra.merchant_no.trim(), vsdc_serial: zra.vsdc_serial.trim(),
      environment: zra.environment, timeout: zra.timeout,
      digitax_api_key: useDigitax ? zra.digitax_api_key.trim() : "",
      digitax_base_url: zra.digitax_base_url.trim(),
      digitax_environment: zra.digitax_environment,
      zra_enabled: zra.zra_enabled,
      updated_at: new Date().toISOString(),
    }).eq("id", zra.id);
    setSavingZra(false);
    if (error) {
      toasts.error(error.message);
      return false;
    }

    if (!zra.zra_enabled) {
      toasts.success("ZRA settings saved. ZRA compliance is off — sales are recorded without fiscalisation.");
      return true;
    }

    const tpinValid = /^\d{10}$/.test(zra.tpin.trim());
    if (!tpinValid) {
      toasts.error("Saved, but the TPIN must be 10 digits before ZRA can fiscalise a sale.");
      return true;
    }
    if (useDigitax && !hasDigitaxKey(zra.digitax_api_key)) {
      toasts.error("Saved, but fiscalisation is still inactive. Add your DigiTax API key.");
      return true;
    }
    if (!useDigitax && !hasVsdcKey(zra.api_key)) {
      toasts.error("Saved, but fiscalisation is still inactive. Add the VSDC Api-Key issued for your device.");
      return true;
    }
    if (!useDigitax && !zra.branch_id.trim()) {
      toasts.error("Saved, but add the ZRA branch ID for this device.");
      return true;
    }

    toasts.success("ZRA settings saved");
    return true;
  };

  const setZraEnabled = async (enabled: boolean) => {
    if (!zra) return;
    setSavingZraToggle(true);
    const { error } = await supabase.from("zra_config").update({
      zra_enabled: enabled,
      updated_at: new Date().toISOString(),
    }).eq("id", zra.id);
    setSavingZraToggle(false);
    if (error) {
      toasts.error(error.message);
      return;
    }
    setZra({ ...zra, zra_enabled: enabled });
    toasts.success(
      enabled
        ? "ZRA compliance enabled — sales will be fiscalised."
        : "ZRA compliance disabled — sales will be recorded without fiscalisation.",
    );
  };

  const saveMm = async () => {
    if (!mm) return;
    setSavingMm(true);
    const { error } = await supabase.from("mobile_money_config").update({
      mtn_subscription_key: mm.mtn_subscription_key, mtn_api_user: mm.mtn_api_user, mtn_api_key: mm.mtn_api_key,
      mtn_target_environment: mm.mtn_target_environment, mtn_base_url: mm.mtn_base_url,
      mtn_business_msisdn: mm.mtn_business_msisdn,
      airtel_client_id: mm.airtel_client_id, airtel_client_secret: mm.airtel_client_secret,
      airtel_base_url: mm.airtel_base_url, airtel_country: mm.airtel_country, airtel_currency: mm.airtel_currency,
      airtel_business_msisdn: mm.airtel_business_msisdn,
      zamtel_api_key: mm.zamtel_api_key, zamtel_base_url: mm.zamtel_base_url, zamtel_merchant_code: mm.zamtel_merchant_code,
      zamtel_business_msisdn: mm.zamtel_business_msisdn,
      callback_url: mm.callback_url, environment: mm.environment, manual_mode: mm.manual_mode, updated_at: new Date().toISOString(),
    }).eq("id", mm.id);
    setSavingMm(false);
    if (error) {
      toasts.error(error.message);
      return;
    }

    // Turning API mode on with blank keys is the exact failure that produced
    // "Airtel auth failed" at checkout. Warn before the cashier hits it.
    if (!mm.manual_mode) {
      const missing: string[] = [];
      if (!mm.mtn_api_user || !mm.mtn_api_key || !mm.mtn_subscription_key) missing.push("MTN");
      if (!mm.airtel_client_id || !mm.airtel_client_secret) missing.push("Airtel");
      if (!mm.zamtel_api_key || !mm.zamtel_merchant_code) missing.push("Zamtel");
      if (missing.length > 0) {
        toasts.error(`Saved, but API mode is on and ${missing.join(", ")} credentials are incomplete. Turn manual mode on or fill them in.`);
        return;
      }
      toasts.success("Mobile money settings saved. Press Test credentials before the first API payment.");
      return;
    }

    toasts.success("Mobile money settings saved");
  };

  /**
   * Tests the credentials that are already saved. Editing a field and testing
   * without saving would test the old value, so the UI asks the admin to save
   * first (and the hint is shown under each provider).
   */
  const testMm = async (provider: MmProvider) => {
    setTestingMm(provider);
    const result = await testMmProvider(provider);
    setTestingMm(null);
    if (result.ok) toasts.success(result.message ?? `${provider.toUpperCase()} authentication succeeded`);
    else toasts.error(result.error ?? `${provider.toUpperCase()} authentication failed`);
  };

  const saveCompany = async () => {
    if (!company) return;
    setSavingCompany(true);
    const payload = {
      company_name: company.company_name, address: company.address, city: company.city,
      country: company.country, tin: company.tin, phone: company.phone, email: company.email,
      logo_url: company.logo_url, updated_at: new Date().toISOString(),
    };
    let error;
    if (company.id) {
      ({ error } = await supabase.from("company_settings").update(payload).eq("id", company.id));
    } else {
      const { data, error: insErr } = await supabase.from("company_settings").insert(payload).select("*").maybeSingle();
      error = insErr;
      if (data) setCompany(data as CompanySettings);
    }
    setSavingCompany(false);
    if (error) toasts.error(error.message); else toasts.success("Company settings saved");
  };

  const savePrinter = async () => {
    if (!printer) return;
    setSavingPrinter(true);
    const payload = {
      connection_type: printer.connection_type, printer_name: printer.printer_name,
      paper_width: printer.paper_width, ip_address: printer.ip_address, port: printer.port,
      copies: printer.copies, footer_text: printer.footer_text, auto_print: printer.auto_print,
      font_size: printer.font_size, show_logo: printer.show_logo, show_cashier_name: printer.show_cashier_name,
      show_tax_breakdown: printer.show_tax_breakdown, show_barcode: printer.show_barcode,
      header_alignment: printer.header_alignment, line_spacing: printer.line_spacing, margin: printer.margin,
      show_company_name: printer.show_company_name, show_company_address: printer.show_company_address,
      show_company_tin: printer.show_company_tin, show_company_phone: printer.show_company_phone,
      show_customer_name: printer.show_customer_name, show_payment_method: printer.show_payment_method,
      show_change: printer.show_change, show_receipt_number: printer.show_receipt_number,
      show_datetime: printer.show_datetime,
      bluetooth_device_id: printer.bluetooth_device_id ?? null,
      bluetooth_device_name: printer.bluetooth_device_name ?? null,
      last_tested_at: printer.last_tested_at ?? null,
      last_test_result: printer.last_test_result ?? null,
      updated_at: new Date().toISOString(),
    };
    let error;
    if (printer.id) {
      ({ error } = await supabase.from("printer_settings").update(payload).eq("id", printer.id));
    } else {
      const { data, error: insErr } = await supabase.from("printer_settings").insert(payload).select("*").maybeSingle();
      error = insErr;
      if (data) setPrinter(data as PrinterSettings);
    }
    setSavingPrinter(false);
    if (error) toasts.error(error.message); else toasts.success("Printer settings saved");
  };

  const saveOther = async () => {
    if (!other) return;
    setSavingOther(true);
    const payload = {
      currency_code: other.currency_code, currency_symbol: other.currency_symbol,
      tax_inclusive: other.tax_inclusive, receipt_header: other.receipt_header,
      low_stock_alerts: other.low_stock_alerts,
      item_sharing_mode: other.item_sharing_mode || "shared",
      default_environment_for_new_items: other.default_environment_for_new_items || null,
      updated_at: new Date().toISOString(),
    };
    let error;
    if (other.id) {
      ({ error } = await supabase.from("other_settings").update(payload).eq("id", other.id));
    } else {
      const { data, error: insErr } = await supabase.from("other_settings").insert(payload).select("*").maybeSingle();
      error = insErr;
      if (data) setOther(data as OtherSettings);
    }
    setSavingOther(false);
    if (error) toasts.error(error.message); else toasts.success("Settings saved");
  };

  // Restaurant-specific save/load functions
  const loadRestaurantData = async () => {
    try {
      const [tgRes, kdRes, crRes, mgRes, pmRes] = await Promise.all([
        supabase.from("restaurant_table_groups").select("*").order("created_at", { ascending: true }),
        supabase.from("restaurant_kitchen_displays").select("*").order("created_at", { ascending: true }),
        supabase.from("restaurant_courses").select("*").order("created_at", { ascending: true }),
        supabase.from("restaurant_modifier_groups").select("*").order("created_at", { ascending: true }),
        supabase.from("restaurant_payment_methods").select("*").order("created_at", { ascending: true }),
      ]);
      if (tgRes.data) setTableGroups(tgRes.data);
      if (kdRes.data) setKitchenDisplays(kdRes.data);
      if (crRes.data) setCourses(crRes.data);
      if (mgRes.data) setModifierGroups(mgRes.data);
      if (pmRes.data) setPaymentMethods(pmRes.data);
    } catch (e) {
      console.warn("Restaurant data load failed:", e);
    }
  };

  const saveTableGroup = async () => {
    if (!tableGroupName.trim()) return;
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSavingTableGroup(true);
    try {
      if (editingTableGroup) {
        const { error } = await supabase.from("restaurant_table_groups").update({ name: tableGroupName, active: tableGroupActive, updated_at: new Date().toISOString() }).eq("id", editingTableGroup.id);
        if (error) throw error;
        setTableGroups(tableGroups.map(g => g.id === editingTableGroup.id ? { ...g, name: tableGroupName, active: tableGroupActive } : g));
      } else {
        const { data, error } = await supabase.from("restaurant_table_groups").insert({ store_id: storeId, name: tableGroupName, active: tableGroupActive }).select("*").maybeSingle();
        if (error) throw error;
        if (data) setTableGroups([...tableGroups, data]);
      }
      toasts.success(editingTableGroup ? "Table group updated" : "Table group added");
      setTableGroupName(""); setTableGroupActive(true); setEditingTableGroup(null);
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to save table group"); }
    setSavingTableGroup(false);
  };

  const deleteTableGroup = async (id: string) => {
    const { error } = await supabase.from("restaurant_table_groups").delete().eq("id", id);
    if (error) toasts.error(error.message); else { setTableGroups(tableGroups.filter(g => g.id !== id)); toasts.success("Table group deleted"); }
  };

  const saveKitchenDisplay = async () => {
    if (!kitchenDisplayName.trim()) return;
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSavingKitchenDisplay(true);
    try {
      if (editingKitchenDisplay) {
        const { error } = await supabase.from("restaurant_kitchen_displays").update({ name: kitchenDisplayName, ip: kitchenDisplayIP, active: kitchenDisplayActive, courses: kitchenDisplayCourses, updated_at: new Date().toISOString() }).eq("id", editingKitchenDisplay.id);
        if (error) throw error;
        setKitchenDisplays(kitchenDisplays.map(d => d.id === editingKitchenDisplay.id ? { ...d, name: kitchenDisplayName, ip: kitchenDisplayIP, active: kitchenDisplayActive, courses: kitchenDisplayCourses } : d));
      } else {
        const { data, error } = await supabase.from("restaurant_kitchen_displays").insert({ store_id: storeId, name: kitchenDisplayName, ip: kitchenDisplayIP, active: kitchenDisplayActive, courses: kitchenDisplayCourses }).select("*").maybeSingle();
        if (error) throw error;
        if (data) setKitchenDisplays([...kitchenDisplays, data]);
      }
      toasts.success(editingKitchenDisplay ? "Kitchen display updated" : "Kitchen display added");
      setKitchenDisplayName(""); setKitchenDisplayIP(""); setKitchenDisplayActive(true); setKitchenDisplayCourses([]); setEditingKitchenDisplay(null);
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to save kitchen display"); }
    setSavingKitchenDisplay(false);
  };

  const deleteKitchenDisplay = async (id: string) => {
    const { error } = await supabase.from("restaurant_kitchen_displays").delete().eq("id", id);
    if (error) toasts.error(error.message); else { setKitchenDisplays(kitchenDisplays.filter(d => d.id !== id)); toasts.success("Kitchen display deleted"); }
  };

  const saveCourse = async () => {
    if (!courseName.trim()) return;
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSavingCourse(true);
    try {
      if (editingCourse) {
        const { error } = await supabase.from("restaurant_courses").update({ name: courseName, prep_time: coursePrepTime, updated_at: new Date().toISOString() }).eq("id", editingCourse.id);
        if (error) throw error;
        setCourses(courses.map(c => c.id === editingCourse.id ? { ...c, name: courseName, prepTime: coursePrepTime } : c));
      } else {
        const { data, error } = await supabase.from("restaurant_courses").insert({ store_id: storeId, name: courseName, prep_time: coursePrepTime }).select("*").maybeSingle();
        if (error) throw error;
        if (data) setCourses([...courses, data]);
      }
      toasts.success(editingCourse ? "Course updated" : "Course added");
      setCourseName(""); setCoursePrepTime(0); setEditingCourse(null);
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to save course"); }
    setSavingCourse(false);
  };

  const deleteCourse = async (id: string) => {
    const { error } = await supabase.from("restaurant_courses").delete().eq("id", id);
    if (error) toasts.error(error.message); else { setCourses(courses.filter(c => c.id !== id)); toasts.success("Course deleted"); }
  };

  const saveModifierGroup = async () => {
    if (!modifierGroupName.trim()) return;
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSavingModifierGroup(true);
    try {
      if (editingModifierGroup) {
        const { error } = await supabase.from("restaurant_modifier_groups").update({ name: modifierGroupName, min_qty: modifierGroupMinQty, max_qty: modifierGroupMaxQty, updated_at: new Date().toISOString() }).eq("id", editingModifierGroup.id);
        if (error) throw error;
        setModifierGroups(modifierGroups.map(g => g.id === editingModifierGroup.id ? { ...g, name: modifierGroupName, minQty: modifierGroupMinQty, maxQty: modifierGroupMaxQty } : g));
      } else {
        const { data, error } = await supabase.from("restaurant_modifier_groups").insert({ store_id: storeId, name: modifierGroupName, min_qty: modifierGroupMinQty, max_qty: modifierGroupMaxQty }).select("*").maybeSingle();
        if (error) throw error;
        if (data) setModifierGroups([...modifierGroups, data]);
      }
      toasts.success(editingModifierGroup ? "Modifier group updated" : "Modifier group added");
      setModifierGroupName(""); setModifierGroupMinQty(false); setModifierGroupMaxQty(false); setEditingModifierGroup(null);
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to save modifier group"); }
    setSavingModifierGroup(false);
  };

  const deleteModifierGroup = async (id: string) => {
    const { error } = await supabase.from("restaurant_modifier_groups").delete().eq("id", id);
    if (error) toasts.error(error.message); else { setModifierGroups(modifierGroups.filter(g => g.id !== id)); toasts.success("Modifier group deleted"); }
  };

  const savePaymentMethod = async () => {
    if (!paymentMethodName.trim()) return;
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSavingPaymentMethod(true);
    try {
      if (editingPaymentMethod) {
        const { error } = await supabase.from("restaurant_payment_methods").update({ name: paymentMethodName, type: paymentMethodType, open_drawer: paymentMethodOpenDrawer, is_default: paymentMethodDefault, active: paymentMethodActive, updated_at: new Date().toISOString() }).eq("id", editingPaymentMethod.id);
        if (error) throw error;
        setPaymentMethods(paymentMethods.map(p => p.id === editingPaymentMethod.id ? { ...p, name: paymentMethodName, type: paymentMethodType, openDrawer: paymentMethodOpenDrawer, isDefault: paymentMethodDefault, active: paymentMethodActive } : p));
      } else {
        const { data, error } = await supabase.from("restaurant_payment_methods").insert({ store_id: storeId, name: paymentMethodName, type: paymentMethodType, open_drawer: paymentMethodOpenDrawer, is_default: paymentMethodDefault, active: paymentMethodActive }).select("*").maybeSingle();
        if (error) throw error;
        if (data) setPaymentMethods([...paymentMethods, data]);
      }
      toasts.success(editingPaymentMethod ? "Payment method updated" : "Payment method added");
      setPaymentMethodName(""); setPaymentMethodType(0); setPaymentMethodOpenDrawer(false); setPaymentMethodDefault(false); setPaymentMethodActive(true); setEditingPaymentMethod(null);
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to save payment method"); }
    setSavingPaymentMethod(false);
  };

  const deletePaymentMethod = async (id: string) => {
    const { error } = await supabase.from("restaurant_payment_methods").delete().eq("id", id);
    if (error) toasts.error(error.message); else { setPaymentMethods(paymentMethods.filter(p => p.id !== id)); toasts.success("Payment method deleted"); }
  };

  // Call loadRestaurantData after main load
  useEffect(() => { if ((isRestaurant || isHospitality || isMechanic || isServices) && !loading) loadRestaurantData(); }, [isRestaurant, isHospitality, isMechanic, isServices, loading]);

  return (
    <div className="p-4 sm:p-6">
      <div className="mx-auto max-w-2xl">
        <div className="mb-4">
          <h2 className="text-lg font-semibold text-ink-900">Settings</h2>
          <p className="mt-1 text-sm text-ink-500">Configure your company profile, locations, receipt printer, and fiscal/payment credentials.</p>
        </div>

        <div className="space-y-4 pb-8">
          {/* Environment */}
          <SectionCard title="Environment" isOpen={open === "environment"} onToggle={() => setOpen(open === "environment" ? "" : "environment")}>
            <div className="relative overflow-hidden rounded-2xl bg-ink-950 p-5 shadow-2xl ring-1 ring-white/10 sm:p-6">
              {/* Ambient light + grid: purely decorative. */}
              <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_left,rgba(47,146,105,0.22),transparent_45%),radial-gradient(circle_at_bottom_right,rgba(224,137,11,0.18),transparent_45%)]" />
              <div className="pointer-events-none absolute inset-0 opacity-[0.06] [background-image:linear-gradient(to_right,#fff_1px,transparent_1px),linear-gradient(to_bottom,#fff_1px,transparent_1px)] [background-size:28px_28px]" />
              <div className="animate-env-aurora pointer-events-none absolute -left-16 -top-24 h-56 w-56 rounded-full bg-brand-500/30 blur-3xl" />
              <div className="animate-env-aurora-slow pointer-events-none absolute -bottom-24 -right-16 h-56 w-56 rounded-full bg-accent-500/25 blur-3xl" />

              <div className="relative">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.22em] text-white/60 backdrop-blur">
                    <SparkleIcon /> Workspace experience
                  </span>
                  <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] font-medium text-white/70 backdrop-blur">
                    <span className="relative flex h-2 w-2">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                    </span>
                    Active: {modeLabel}
                  </span>
                </div>

                <h3 className="mt-4 text-2xl font-semibold tracking-tight text-white sm:text-[28px]">
                  Set the stage for your{" "}
                  <span className="bg-gradient-to-r from-brand-300 via-emerald-200 to-accent-300 bg-clip-text text-transparent">
                    perfect workflow
                  </span>
                </h3>
                <p className="mt-1.5 max-w-lg text-sm leading-relaxed text-white/60">
                  Choose the environment that matches how you sell. The register, navigation and tools adapt instantly.
                </p>

                <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <EnvironmentCard
                    selected={mode === "retail"}
                    onSelect={() => chooseMode("retail")}
                    theme="retail"
                    title="Retail"
                    subtitle="Store / shop checkout"
                    description="A fast product-first register built for busy counters."
                    features={["Barcode checkout", "Stock control", "Departments"]}
                    icon={<StoreIcon />}
                  />
                  <EnvironmentCard
                    selected={mode === "restaurant"}
                    onSelect={() => chooseMode("restaurant")}
                    theme="restaurant"
                    title="Restaurant"
                    subtitle="Table service & kitchen"
                    description="A service-first flow that keeps tables and tickets moving."
                    features={["Table service", "Kitchen display", "Course routing"]}
                    icon={<RestaurantIcon />}
                  />
                  <EnvironmentCard
                    selected={mode === "hospitality"}
                    onSelect={() => chooseMode("hospitality")}
                    theme="hospitality"
                    title="Hospitality"
                    subtitle="Hotels, lodges & venues"
                    description="A guest-first workspace with front desk, floor service, menu and kitchen."
                    features={["Front desk", "Floor service", "Menu & kitchen"]}
                    icon={<HospitalityIcon />}
                  />
                </div>

                <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 backdrop-blur">
                  <InfoIcon />
                  <p className="text-[11px] leading-relaxed text-white/60">
                    Your products, sales history and settings stay shared. Only the working environment changes.
                  </p>
                </div>

              </div>
            </div>
          </SectionCard>

          {/* Company */}
          <SectionCard title="Company" isOpen={open === "company"} onToggle={() => setOpen(open === "company" ? "" : "company")}>
            {company ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Company name" value={company.company_name} onChange={(v) => setCompany({ ...company, company_name: v })} full />
                <Field label="Address" value={company.address} onChange={(v) => setCompany({ ...company, address: v })} full />
                <Field label="City" value={company.city} onChange={(v) => setCompany({ ...company, city: v })} />
                <Field label="Country" value={company.country} onChange={(v) => setCompany({ ...company, country: v })} />
                <Field label="TIN" value={company.tin} onChange={(v) => setCompany({ ...company, tin: v })} />
                <Field label="Phone" value={company.phone} onChange={(v) => setCompany({ ...company, phone: v })} />
                <Field label="Email" value={company.email} onChange={(v) => setCompany({ ...company, email: v })} full />
                <Field label="Logo URL" value={company.logo_url ?? ""} onChange={(v) => setCompany({ ...company, logo_url: v })} full />
              </div>
            ) : (
              <EmptyState title="No company profile" description="Add your business details to appear on receipts and invoices." action={
                <button className="btn-primary" onClick={() => setCompany({ id: "", company_name: "", address: "", city: "", country: "Zambia", tin: "", phone: "", email: "", logo_url: null, created_at: "", updated_at: "" })}>Add company</button>
              } />
            )}
            {company && <div className="mt-4 flex justify-end"><button className="btn-primary" onClick={saveCompany} disabled={savingCompany}>{savingCompany ? <Spinner size={16} /> : null}Save company</button></div>}
          </SectionCard>

          {/* Locations */}
          <SectionCard title="Locations" isOpen={open === "locations"} onToggle={() => setOpen(open === "locations" ? "" : "locations")}>
            <LocationsSection locations={locations} toasts={toasts} onReload={load} />
          </SectionCard>

          {/* Printer */}
          <SectionCard title="Printer" isOpen={open === "printer"} onToggle={() => setOpen(open === "printer" ? "" : "printer")}>
            {printer ? (
              <PrinterSection printer={printer} setPrinter={setPrinter} toasts={toasts} onSave={savePrinter} saving={savingPrinter} />
            ) : (
              <EmptyState title="No printer configured" description="Set up a receipt printer to issue printed receipts." action={
                <button className="btn-primary" onClick={() => setPrinter({ id: "", connection_type: "usb", printer_name: "", paper_width: 80, ip_address: "", port: 9100, copies: 1, footer_text: "", auto_print: false, font_size: "medium", show_logo: true, show_cashier_name: true, show_tax_breakdown: true, show_barcode: false, header_alignment: "center", line_spacing: "normal", margin: 0, show_company_name: true, show_company_address: true, show_company_tin: true, show_company_phone: false, show_customer_name: true, show_payment_method: true, show_change: true, show_receipt_number: true, show_datetime: true, bluetooth_device_id: null, bluetooth_device_name: null, last_tested_at: null, last_test_result: null, created_at: "", updated_at: "" })}>Add printer</button>
              } />
            )}
          </SectionCard>

          {/* Restaurant-specific settings */}
          {(isRestaurant || isHospitality || isMechanic || isServices) && (
            <>
              {/* Table Groups / Floors */}
              <SectionCard title="Table Groups / Floors" isOpen={open === "tableGroups"} onToggle={() => setOpen(open === "tableGroups" ? "" : "tableGroups")}>
                <p className="mb-3 text-sm text-ink-500">Organize tables into groups (e.g., floors, sections, areas). Each group can have its own receipt printer.</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Group name" value={tableGroupName} onChange={(v) => setTableGroupName(v)} placeholder="e.g., Ground Floor, Terrace, VIP" />
                  <div className="sm:col-span-2">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={tableGroupActive} onChange={(e) => setTableGroupActive(e.target.checked)} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
                      <span className="text-sm text-ink-700">Active group</span>
                    </label>
                  </div>
                </div>
                <div className="mt-3 flex gap-2">
                  <button className="btn-primary" onClick={saveTableGroup} disabled={savingTableGroup || !tableGroupName.trim()}>
                    {savingTableGroup ? <Spinner size={16} /> : null} {editingTableGroup ? "Update group" : "Add group"}
                  </button>
                  {editingTableGroup && <button className="btn" onClick={() => { setEditingTableGroup(null); setTableGroupName(""); setTableGroupActive(true); }}>Cancel</button>}
                </div>
                {tableGroups.length > 0 && (
                  <div className="mt-4 space-y-2">
                    {tableGroups.map((g) => (
                      <div key={g.id} className="flex items-center justify-between p-3 rounded-lg border border-ink-200 bg-white">
                        <div>
                          <p className="font-medium">{g.name}</p>
                          <p className="text-xs text-ink-500">{g.active ? "Active" : "Inactive"}</p>
                        </div>
                        <div className="flex gap-2">
                          <button className="btn btn-sm" onClick={() => { setEditingTableGroup(g); setTableGroupName(g.name); setTableGroupActive(g.active); }}>Edit</button>
                          <button className="btn btn-sm border-red-300 text-red-600 hover:bg-red-50" onClick={() => deleteTableGroup(g.id)}>Delete</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>

              {/* Kitchen Display */}
              <SectionCard title="Kitchen Display" isOpen={open === "kitchenDisplay"} onToggle={() => setOpen(open === "kitchenDisplay" ? "" : "kitchenDisplay")}>
                <p className="mb-3 text-sm text-ink-500">Configure kitchen display screens (KDS) for order routing. Each display can show specific courses.</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Display name" value={kitchenDisplayName} onChange={(v) => setKitchenDisplayName(v)} placeholder="e.g., Hot Kitchen, Cold Kitchen, Bar" />
                  <Field label="IP address" value={kitchenDisplayIP} onChange={(v) => setKitchenDisplayIP(v)} placeholder="192.168.1.x" />
                  <div className="sm:col-span-2">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={kitchenDisplayActive} onChange={(e) => setKitchenDisplayActive(e.target.checked)} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
                      <span className="text-sm text-ink-700">Active display</span>
                    </label>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="label">Courses to show</span>
                    <div className="flex flex-wrap gap-2 mt-1">
                      {courses.map((c) => (
                        <label key={c.id} className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-ink-200 text-sm">
                          <input type="checkbox" checked={kitchenDisplayCourses.includes(c.id)} onChange={(e) => e.target.checked ? setKitchenDisplayCourses([...kitchenDisplayCourses, c.id]) : setKitchenDisplayCourses(kitchenDisplayCourses.filter((id) => id !== c.id))} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
                          {c.name}
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="mt-3 flex gap-2">
                  <button className="btn-primary" onClick={saveKitchenDisplay} disabled={savingKitchenDisplay || !kitchenDisplayName.trim()}>
                    {savingKitchenDisplay ? <Spinner size={16} /> : null} {editingKitchenDisplay ? "Update display" : "Add display"}
                  </button>
                  {editingKitchenDisplay && <button className="btn" onClick={() => { setEditingKitchenDisplay(null); setKitchenDisplayName(""); setKitchenDisplayIP(""); setKitchenDisplayActive(true); setKitchenDisplayCourses([]); }}>Cancel</button>}
                </div>
                {kitchenDisplays.length > 0 && (
                  <div className="mt-4 space-y-2">
                    {kitchenDisplays.map((d) => (
                      <div key={d.id} className="flex items-center justify-between p-3 rounded-lg border border-ink-200 bg-white">
                        <div>
                          <p className="font-medium">{d.name}</p>
                          <p className="text-xs text-ink-500">IP: {d.ip || "Not set"} · Courses: {d.courses?.join(", ") || "All"}</p>
                        </div>
                        <div className="flex gap-2">
                          <button className="btn btn-sm" onClick={() => { setEditingKitchenDisplay(d); setKitchenDisplayName(d.name); setKitchenDisplayIP(d.ip || ""); setKitchenDisplayActive(d.active); setKitchenDisplayCourses(d.courses || []); }}>Edit</button>
                          <button className="btn btn-sm border-red-300 text-red-600 hover:bg-red-50" onClick={() => deleteKitchenDisplay(d.id)}>Delete</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>

              {/* Courses */}
              <SectionCard title="Course Routing" isOpen={open === "courses"} onToggle={() => setOpen(open === "courses" ? "" : "courses")}>
                <p className="mb-3 text-sm text-ink-500">Define course sequences for kitchen ticket routing (e.g., Starters → Mains → Desserts). Each course can route to specific kitchen displays.</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Course name" value={courseName} onChange={(v) => setCourseName(v)} placeholder="e.g., Starters, Mains, Desserts, Drinks" />
                  <Field label="Prep time (min)" value={String(coursePrepTime)} onChange={(v) => setCoursePrepTime(Number(v) || 0)} />
                </div>
                <div className="mt-3 flex gap-2">
                  <button className="btn-primary" onClick={saveCourse} disabled={savingCourse || !courseName.trim()}>
                    {savingCourse ? <Spinner size={16} /> : null} {editingCourse ? "Update course" : "Add course"}
                  </button>
                  {editingCourse && <button className="btn" onClick={() => { setEditingCourse(null); setCourseName(""); setCoursePrepTime(0); }}>Cancel</button>}
                </div>
                {courses.length > 0 && (
                  <div className="mt-4 space-y-2">
                    {courses.map((c) => (
                      <div key={c.id} className="flex items-center justify-between p-3 rounded-lg border border-ink-200 bg-white">
                        <div>
                          <p className="font-medium">{c.name}</p>
                          <p className="text-xs text-ink-500">Prep time: {c.prepTime} min</p>
                        </div>
                        <div className="flex gap-2">
                          <button className="btn btn-sm" onClick={() => { setEditingCourse(c); setCourseName(c.name); setCoursePrepTime(c.prepTime); }}>Edit</button>
                          <button className="btn btn-sm border-red-300 text-red-600 hover:bg-red-50" onClick={() => deleteCourse(c.id)}>Delete</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>

              {/* Modifiers */}
              <SectionCard title="Modifiers & Add-ons" isOpen={open === "modifiers"} onToggle={() => setOpen(open === "modifiers" ? "" : "modifiers")}>
                <p className="mb-3 text-sm text-ink-500">Create modifier groups (e.g., Drink options, Toppings) with required/optional selections and price adjustments.</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Group name" value={modifierGroupName} onChange={(v) => setModifierGroupName(v)} placeholder="e.g., Drink options, Pizza toppings" />
                  <div className="sm:col-span-2 flex flex-wrap gap-2">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={modifierGroupMinQty} onChange={(e) => setModifierGroupMinQty(e.target.checked)} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
                      <span className="text-sm text-ink-700">Require min 1 selection</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={modifierGroupMaxQty} onChange={(e) => setModifierGroupMaxQty(e.target.checked)} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
                      <span className="text-sm text-ink-700">Limit to max 1 selection</span>
                    </label>
                  </div>
                </div>
                <div className="mt-3 flex gap-2">
                  <button className="btn-primary" onClick={saveModifierGroup} disabled={savingModifierGroup || !modifierGroupName.trim()}>
                    {savingModifierGroup ? <Spinner size={16} /> : null} {editingModifierGroup ? "Update group" : "Add group"}
                  </button>
                  {editingModifierGroup && <button className="btn" onClick={() => { setEditingModifierGroup(null); setModifierGroupName(""); setModifierGroupMinQty(false); setModifierGroupMaxQty(false); }}>Cancel</button>}
                </div>
                {modifierGroups.length > 0 && (
                  <div className="mt-4 space-y-2">
                    {modifierGroups.map((g) => (
                      <div key={g.id} className="flex items-center justify-between p-3 rounded-lg border border-ink-200 bg-white">
                        <div>
                          <p className="font-medium">{g.name}</p>
                          <p className="text-xs text-ink-500">{g.minQty ? "Min 1" : "Optional"} · {g.maxQty ? "Max 1" : "Multiple"}</p>
                        </div>
                        <div className="flex gap-2">
                          <button className="btn btn-sm" onClick={() => { setEditingModifierGroup(g); setModifierGroupName(g.name); setModifierGroupMinQty(g.minQty); setModifierGroupMaxQty(g.maxQty); }}>Edit</button>
                          <button className="btn btn-sm border-red-300 text-red-600 hover:bg-red-50" onClick={() => deleteModifierGroup(g.id)}>Delete</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>

              {/* Payment Methods */}
              <SectionCard title="Payment Methods" isOpen={open === "paymentMethods"} onToggle={() => setOpen(open === "paymentMethods" ? "" : "paymentMethods")}>
                <p className="mb-3 text-sm text-ink-500">Configure payment types with drawer control, rounding, and default selection.</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Name" value={paymentMethodName} onChange={(v) => setPaymentMethodName(v)} placeholder="e.g., Cash, Card, Mobile Money, Voucher" />
                  <div>
                    <span className="label">Type</span>
                    <select className="input" value={paymentMethodType} onChange={(e) => setPaymentMethodType(Number(e.target.value))}>
                      <option value={0}>Cash</option>
                      <option value={1}>Card</option>
                      <option value={2}>Cheque</option>
                      <option value={3}>Bank Transfer</option>
                      <option value={4}>Gift Card</option>
                      <option value={5}>Member/Loyalty</option>
                      <option value={6}>Other</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2 flex flex-wrap gap-2">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={paymentMethodOpenDrawer} onChange={(e) => setPaymentMethodOpenDrawer(e.target.checked)} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
                      <span className="text-sm text-ink-700">Open drawer</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={paymentMethodDefault} onChange={(e) => setPaymentMethodDefault(e.target.checked)} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
                      <span className="text-sm text-ink-700">Default</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={paymentMethodActive} onChange={(e) => setPaymentMethodActive(e.target.checked)} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
                      <span className="text-sm text-ink-700">Active</span>
                    </label>
                  </div>
                </div>
                <div className="mt-3 flex gap-2">
                  <button className="btn-primary" onClick={savePaymentMethod} disabled={savingPaymentMethod || !paymentMethodName.trim()}>
                    {savingPaymentMethod ? <Spinner size={16} /> : null} {editingPaymentMethod ? "Update method" : "Add method"}
                  </button>
                  {editingPaymentMethod && <button className="btn" onClick={() => { setEditingPaymentMethod(null); setPaymentMethodName(""); setPaymentMethodType(0); setPaymentMethodOpenDrawer(false); setPaymentMethodDefault(false); setPaymentMethodActive(true); }}>Cancel</button>}
                </div>
                {paymentMethods.length > 0 && (
                  <div className="mt-4 space-y-2">
                    {paymentMethods.map((p) => (
                      <div key={p.id} className="flex items-center justify-between p-3 rounded-lg border border-ink-200 bg-white">
                        <div>
                          <p className="font-medium">{p.name}</p>
                          <p className="text-xs text-ink-500">Type: {["Cash","Card","Cheque","Bank Transfer","Gift Card","Member","Other"][p.type] || p.type} · {p.openDrawer ? "Opens drawer" : "No drawer"} · {p.isDefault ? "Default" : ""}</p>
                        </div>
                        <div className="flex gap-2">
                          <button className="btn btn-sm" onClick={() => { setEditingPaymentMethod(p); setPaymentMethodName(p.name); setPaymentMethodType(p.type); setPaymentMethodOpenDrawer(p.openDrawer); setPaymentMethodDefault(p.isDefault); setPaymentMethodActive(p.active); }}>Edit</button>
                          <button className="btn btn-sm border-red-300 text-red-600 hover:bg-red-50" onClick={() => deletePaymentMethod(p.id)}>Delete</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>
            </>
          )}

          {/* Item Sharing & Environment Isolation */}
          <SectionCard title="Item Sharing & Environment Isolation" isOpen={open === "itemSharing"} onToggle={() => setOpen(open === "itemSharing" ? "" : "itemSharing")}>
            <p className="mb-4 text-sm text-ink-500">
              Control how products/menu items are shared across different business environments (Retail, Restaurant, Hospitality, etc.).
            </p>

            <div className="space-y-4">
              {/* Sharing Mode Selector */}
              <div className="rounded-xl border border-ink-200 bg-white p-4">
                <h4 className="mb-3 font-semibold text-ink-900">Sharing Mode</h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className={`relative flex items-center gap-3 rounded-xl border-2 p-4 cursor-pointer transition-all duration-300 ${
                    other?.item_sharing_mode === "shared"
                      ? "border-brand-500 bg-brand-50 ring-2 ring-brand-200"
                      : "border-ink-200 hover:border-brand-300 hover:bg-brand-50/50"
                  }`}>
                    <input type="radio" name="itemSharingMode" value="shared" checked={other?.item_sharing_mode === "shared"} onChange={(e) => setOther({ ...other!, item_sharing_mode: "shared" })} className="h-4 w-4 text-brand-600 focus:ring-brand-500" />
                    <div>
                      <p className="font-semibold text-ink-900">Shared Across All</p>
                      <p className="text-sm text-ink-500">All environments see the same products. Best for single business with multiple views.</p>
                    </div>
                  </label>
                  <label className={`relative flex items-center gap-3 rounded-xl border-2 p-4 cursor-pointer transition-all duration-300 ${
                    other?.item_sharing_mode === "isolated"
                      ? "border-amber-500 bg-amber-50 ring-2 ring-amber-200"
                      : "border-ink-200 hover:border-brand-300 hover:bg-amber-50/50"
                  }`}>
                    <input type="radio" name="itemSharingMode" value="isolated" checked={other?.item_sharing_mode === "isolated"} onChange={(e) => setOther({ ...other!, item_sharing_mode: "isolated" })} className="h-4 w-4 text-amber-600 focus:ring-amber-500" />
                    <div>
                      <p className="font-semibold text-ink-900">Isolated Per Environment</p>
                      <p className="text-sm text-ink-500">Each environment has its own product catalog. Products are completely separate.</p>
                    </div>
                  </label>
                  <label className={`relative flex items-center gap-3 rounded-xl border-2 p-4 cursor-pointer transition-all duration-300 ${
                    other?.item_sharing_mode === "selective"
                      ? "border-violet-500 bg-violet-50 ring-2 ring-violet-200"
                      : "border-ink-200 hover:border-brand-300 hover:bg-violet-50/50"
                  }`}>
                    <input type="radio" name="itemSharingMode" value="selective" checked={other?.item_sharing_mode === "selective"} onChange={(e) => setOther({ ...other!, item_sharing_mode: "selective" })} className="h-4 w-4 text-violet-600 focus:ring-violet-500" />
                    <div>
                      <p className="font-semibold text-ink-900">Selective Sharing</p>
                      <p className="text-sm text-ink-500">Assign each product to specific environments. Mix of shared and isolated.</p>
                    </div>
                  </label>
                </div>
              </div>

              {/* Default Environment for New Items */}
              <div className="rounded-xl border border-ink-200 bg-white p-4">
                <h4 className="mb-3 font-semibold text-ink-900">Default Environment for New Items</h4>
                <p className="mb-3 text-sm text-ink-500">When creating new products, which environment should they be assigned to by default?</p>
                <select className="input" value={other?.default_environment_for_new_items || ""} onChange={(e) => setOther({ ...other!, default_environment_for_new_items: e.target.value || null })}>
                  <option value="">Use current active environment</option>
                  {BUILT_IN_ENVS && Object.values(BUILT_IN_ENVS).map((env) => (
                    <option key={env.id} value={env.id}>{env.name}</option>
                  ))}
                </select>
              </div>

              {/* Current Item Statistics */}
              {other && (
                <div className="rounded-xl border border-ink-200 bg-ink-50 p-4">
                  <h4 className="mb-3 font-semibold text-ink-900">Item Distribution Preview</h4>
                  <p className="text-sm text-ink-500">
                    Current sharing mode: <span className="font-semibold capitalize">{other.item_sharing_mode}</span>
                    {other.item_sharing_mode !== "shared" && other.default_environment_for_new_items && (
                      <> · Default environment: <span className="font-semibold">{(BUILT_IN_ENVS as Record<string, { name: string }>)?.[other.default_environment_for_new_items]?.name || other.default_environment_for_new_items}</span></>
                    )}
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                    <div className="flex justify-between"><span className="text-ink-500">Shared items:</span><span className="font-medium">—</span></div>
                    <div className="flex justify-between"><span className="text-ink-500">Isolated items:</span><span className="font-medium">—</span></div>
                    <div className="flex justify-between"><span className="text-ink-500">Environments configured:</span><span className="font-medium">{BUILT_IN_ENVS ? Object.keys(BUILT_IN_ENVS).length : 0}</span></div>
                  </div>
                  <p className="mt-2 text-xs text-ink-400">Detailed per-environment item counts will appear here after migration.</p>
                </div>
              )}

              {/* Migration Helper */}
              <div className="rounded-xl border-2 border-dashed border-ink-200 bg-white p-4">
                <h4 className="mb-2 font-semibold text-ink-900">Need to Migrate Existing Items?</h4>
                <p className="mb-3 text-sm text-ink-500">
                  Changing the sharing mode affects how existing products are visible across environments.
                  Run the migration to re-assign items based on the new mode.
                </p>
                <div className="flex gap-2">
                  <button className="btn-primary" onClick={async () => { toasts.info("Migration started — check console for progress"); console.log("Run migration script"); }}>
                    Run Migration
                  </button>
                  <button className="btn" onClick={() => { console.log("Preview mode"); }}>Preview Changes</button>
                </div>
              </div>
            </div>
          </SectionCard>

          {/* Other */}
          <SectionCard title="Other" isOpen={open === "other"} onToggle={() => setOpen(open === "other" ? "" : "other")}>
            {other ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Currency code" value={other.currency_code} onChange={(v) => setOther({ ...other, currency_code: v })} />
                <Field label="Currency symbol" value={other.currency_symbol} onChange={(v) => setOther({ ...other, currency_symbol: v })} />
                <Field label="Receipt header" value={other.receipt_header} onChange={(v) => setOther({ ...other, receipt_header: v })} full />
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={other.tax_inclusive} onChange={(e) => setOther({ ...other, tax_inclusive: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
                  <span className="text-sm text-ink-700">Prices include tax</span>
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={other.low_stock_alerts} onChange={(e) => setOther({ ...other, low_stock_alerts: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
                  <span className="text-sm text-ink-700">Show low-stock alerts</span>
                </label>
              </div>
            ) : (
              <EmptyState title="No other settings" description="Configure currency, tax, receipt preferences, and item sharing across environments." action={
                <button className="btn-primary" onClick={() => setOther({ id: "", currency_code: "ZMW", currency_symbol: "K", tax_inclusive: true, receipt_header: "", low_stock_alerts: true, business_mode: null, item_sharing_mode: "shared", default_environment_for_new_items: null, created_at: "", updated_at: "" })}>Add settings</button>
              } />
            )}
            {other && <div className="mt-4 flex justify-end"><button className="btn-primary" onClick={saveOther} disabled={savingOther}>{savingOther ? <Spinner size={16} /> : null}Save settings</button></div>}
          </SectionCard>

          {/* ZRA */}
          <SectionCard title="ZRA Smart Invoice" isOpen={open === "zra"} onToggle={() => setOpen(open === "zra" ? "" : "zra")}>
            {zra ? (
              <ZraSection zra={zra} setZra={setZra} toasts={toasts} onSave={saveZra} saving={savingZra} provider={zraProvider} setProvider={setZraProvider} onToggleEnabled={setZraEnabled} savingToggle={savingZraToggle} />
            ) : (
              <EmptyState title="No ZRA configuration" description="Add your TPIN and DigiTax API key to enable Smart Invoice fiscalisation." action={
                <button className="btn-primary" onClick={async () => {
                  const { data, error } = await supabase.from("zra_config").insert({ tpin: "", branch_id: "001", currency: "ZMW", environment: "production", timeout: 30, digitax_environment: "production" }).select("*").maybeSingle();
                  if (error) toasts.error(error.message); else setZra((data as ZraConfig) ?? null);
                }}>Create config</button>
              } />
            )}
          </SectionCard>

          {/* MTN */}
          <SectionCard title="MTN MoMo" isOpen={open === "mtn"} onToggle={() => setOpen(open === "mtn" ? "" : "mtn")}>
            {mm ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2 rounded-lg bg-brand-50 px-3 py-2">
                  <p className="text-xs text-brand-700">
                    These are the same credentials the mobile-money service uses: <span className="font-mono">MTN_API_KEY</span> is the
                    API user UUID, <span className="font-mono">MTN_API_SECRET</span> is the API key, plus the subscription key and
                    target environment. The repo's database, Redis, Stellar and JWT settings are not used by this POS.
                  </p>
                </div>
                <Field label="API User (UUID)" hint="Repo: MTN_API_KEY" value={mm.mtn_api_user} onChange={(v) => setMm({ ...mm, mtn_api_user: v })} />
                <Field label="API Key" hint="Repo: MTN_API_SECRET" value={mm.mtn_api_key} onChange={(v) => setMm({ ...mm, mtn_api_key: v })} secret />
                <Field label="Subscription Key" hint="Repo: MTN_SUBSCRIPTION_KEY" value={mm.mtn_subscription_key} onChange={(v) => setMm({ ...mm, mtn_subscription_key: v })} secret />
                <Field label="Target Environment" hint="mtnzambia for live, sandbox for testing" value={mm.mtn_target_environment} onChange={(v) => setMm({ ...mm, mtn_target_environment: v })} />
                <Field label="Base URL" hint="Repo: MTN_BASE_URL. Live: https://proxy.momoapi.mtn.com" value={mm.mtn_base_url} onChange={(v) => setMm({ ...mm, mtn_base_url: v })} full />
                <div className="sm:col-span-2 border-t border-ink-200 pt-3"><p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Manual fallback</p></div>
                <Field label="Business phone number" value={mm.mtn_business_msisdn} onChange={(v) => setMm({ ...mm, mtn_business_msisdn: v })} placeholder="e.g. 0961234567" />
                <div className="sm:col-span-2 rounded-lg bg-brand-50 px-3 py-2"><p className="text-xs text-brand-700">Used only in manual mode. Customers send money to this number and the cashier confirms.</p></div>
                <TestCredentials provider="mtn" testing={testingMm === "mtn"} saving={savingMm} onTest={() => testMm("mtn")} onSave={saveMm} />
              </div>
            ) : <CreateMmConfig toasts={toasts} onCreate={setMm} />}
          </SectionCard>

          {/* Airtel */}
          <SectionCard title="Airtel Money" isOpen={open === "airtel"} onToggle={() => setOpen(open === "airtel" ? "" : "airtel")}>
            {mm ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2 rounded-lg bg-brand-50 px-3 py-2">
                  <p className="text-xs text-brand-700">
                    The mobile-money service calls these <span className="font-mono">AIRTEL_API_KEY</span> and
                    <span className="font-mono"> AIRTEL_API_SECRET</span>. In Airtel's developer portal they are the OAuth
                    <span className="font-mono"> client_id</span> and <span className="font-mono">client_secret</span>.
                    The function tries both JSON and Basic authentication, so a valid pair works either way.
                  </p>
                </div>
                <Field label="Client ID / API Key" hint="Repo: AIRTEL_API_KEY" value={mm.airtel_client_id} onChange={(v) => setMm({ ...mm, airtel_client_id: v })} />
                <Field label="Client Secret / API Secret" hint="Repo: AIRTEL_API_SECRET" value={mm.airtel_client_secret} onChange={(v) => setMm({ ...mm, airtel_client_secret: v })} secret />
                <Field label="Country" hint="Repo: AIRTEL_COUNTRY (ZM)" value={mm.airtel_country} onChange={(v) => setMm({ ...mm, airtel_country: v })} />
                <Field label="Currency" hint="Repo: AIRTEL_CURRENCY (ZMW)" value={mm.airtel_currency} onChange={(v) => setMm({ ...mm, airtel_currency: v })} />
                <Field label="Base URL" hint="Repo: AIRTEL_BASE_URL. Live: https://openapi.airtel.africa" value={mm.airtel_base_url} onChange={(v) => setMm({ ...mm, airtel_base_url: v })} full />
                <div className="sm:col-span-2 border-t border-ink-200 pt-3"><p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Manual fallback</p></div>
                <Field label="Business phone number" value={mm.airtel_business_msisdn} onChange={(v) => setMm({ ...mm, airtel_business_msisdn: v })} placeholder="e.g. 0977123456" />
                <div className="sm:col-span-2 rounded-lg bg-brand-50 px-3 py-2"><p className="text-xs text-brand-700">Used only in manual mode. Customers send money to this number and the cashier confirms.</p></div>
                <TestCredentials provider="airtel" testing={testingMm === "airtel"} saving={savingMm} onTest={() => testMm("airtel")} onSave={saveMm} />
              </div>
            ) : <CreateMmConfig toasts={toasts} onCreate={setMm} />}
          </SectionCard>

          {/* Zamtel */}
          <SectionCard title="Zamtel Kwacha" isOpen={open === "zamtel"} onToggle={() => setOpen(open === "zamtel" ? "" : "zamtel")}>
            {mm ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2 rounded-lg bg-brand-50 px-3 py-2">
                  <p className="text-xs text-brand-700">
                    Zamtel is POS-specific; the mobile-money repo does not implement it. Manual mode works with the business
                    number below. API mode needs the merchant API key and merchant code from Zamtel.
                  </p>
                </div>
                <Field label="Business phone number" value={mm.zamtel_business_msisdn} onChange={(v) => setMm({ ...mm, zamtel_business_msisdn: v })} placeholder="e.g. 0955123456" />
                <div className="sm:col-span-2 rounded-lg bg-brand-50 px-3 py-2"><p className="text-xs text-brand-700">Used only in manual mode. Customers send money to this number and the cashier confirms.</p></div>
                <div className="sm:col-span-2 border-t border-ink-200 pt-3"><p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Zamtel API (optional)</p></div>
                <Field label="API Key" value={mm.zamtel_api_key} onChange={(v) => setMm({ ...mm, zamtel_api_key: v })} secret />
                <Field label="Merchant Code" value={mm.zamtel_merchant_code} onChange={(v) => setMm({ ...mm, zamtel_merchant_code: v })} />
                <Field label="Base URL" value={mm.zamtel_base_url} onChange={(v) => setMm({ ...mm, zamtel_base_url: v })} full />
                <Field label="Callback URL" hint="Where Zamtel should post the payment result" value={mm.callback_url} onChange={(v) => setMm({ ...mm, callback_url: v })} full />
                <div className="sm:col-span-2 flex justify-end">
                  <button type="button" className="btn-primary text-xs" onClick={saveMm} disabled={savingMm}>{savingMm ? <Spinner size={14} /> : null}Save</button>
                </div>
              </div>
            ) : <CreateMmConfig toasts={toasts} onCreate={setMm} />}
          </SectionCard>

          {/* Shared */}
          {mm && (
            <SectionCard title="Payment mode & callbacks" isOpen={open === "shared"} onToggle={() => setOpen(open === "shared" ? "" : "shared")}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex items-center gap-2 sm:col-span-2 rounded-lg bg-brand-50 px-3 py-2.5">
                  <input type="checkbox" checked={mm.manual_mode} onChange={(e) => setMm({ ...mm, manual_mode: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
                  <div>
                    <span className="text-sm font-medium text-ink-800">Manual mode</span>
                    <p className="text-xs text-ink-500">When on, the cashier confirms payments manually after receiving money. Turn it off once API credentials are set to send USSD prompts automatically.</p>
                  </div>
                </label>
                <div className="sm:col-span-2 rounded-lg bg-brand-50 px-3 py-2">
                  <p className="text-xs text-brand-700">
                    Register this URL with each provider (MTN/Airtel portals). MTN callbacks are verified with the
                    <span className="font-mono"> MTN_CALLBACK_SECRET</span> function secret; Airtel/Zamtel callbacks require the
                    <span className="font-mono"> MM_CALLBACK_TOKEN</span> in the URL:
                  </p>
                  <code className="mt-1 block break-all text-[11px] text-brand-800">
                    {`${FUNCTIONS_URL}/mobile-money?action=callback&provider=<mtn|airtel|zamtel>&token=<MM_CALLBACK_TOKEN>`}
                  </code>
                </div>
              </div>
              <div className="mt-4 flex justify-end"><button className="btn-primary" onClick={saveMm} disabled={savingMm}>{savingMm ? <Spinner size={16} /> : null}Save mobile money settings</button></div>
            </SectionCard>
          )}
        </div>
      </div>
    </div>
  );
}

function ZraSection({ zra, setZra, toasts, onSave, saving, provider, setProvider, onToggleEnabled, savingToggle }: {
  zra: ZraConfig;
  setZra: (z: ZraConfig) => void;
  toasts: Toasts;
  onSave: () => Promise<boolean>;
  saving: boolean;
  provider: ZraProvider;
  setProvider: (provider: ZraProvider) => void;
  onToggleEnabled: (enabled: boolean) => void;
  savingToggle: boolean;
}) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const digitaxMissing = !hasDigitaxKey(zra.digitax_api_key);
  const vsdcMissing = !hasVsdcKey(zra.api_key);
  const tpinValid = /^\d{10}$/.test(zra.tpin.trim());
  const branchValid = zra.branch_id.trim().length > 0;
  const ready = tpinValid && (provider === "digitax" ? !digitaxMissing : !vsdcMissing && branchValid);
  const enabled = zra.zra_enabled;

  const statusTone = !enabled ? "off" : ready ? "ready" : "warning";
  const statusTitle = !enabled
    ? "ZRA compliance is off"
    : ready
      ? "ZRA compliance is on — ready to fiscalise"
      : "ZRA compliance is on, but fiscalisation is not ready";
  const statusReason = !enabled
    ? "Sales will complete normally, use a local receipt number, and will not be submitted to ZRA."
    : !tpinValid
      ? "Enter your 10-digit TPIN."
      : provider === "digitax" && digitaxMissing
        ? "Add the DigiTax API key for this business."
        : provider === "vsdc" && vsdcMissing
          ? "Add the VSDC Api-Key issued for your registered device."
          : provider === "vsdc" && !branchValid
            ? "Add the ZRA branch ID for this device."
            : provider === "digitax"
              ? "Sales will be submitted through DigiTax, which queues and retries them with ZRA and returns the fiscal receipt."
              : "Sales will be submitted to ZRA Smart Invoice and a fiscal receipt will be issued.";

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    const saved = await onSave();
    if (!saved) {
      setTesting(false);
      return;
    }
    const result = await testZraConnection();
    const message = result.ok
      ? `${provider === "digitax" ? "DigiTax" : "ZRA"} accepted the saved credentials. The connection is ready.`
      : `${provider === "digitax" ? "DigiTax" : "ZRA"} connection failed: ${result.error ?? "unknown error"}`;
    setTestResult({ ok: result.ok, message });
    if (result.ok) toasts.success(message);
    else toasts.error(message);
    setTesting(false);
  }

  return (
    <div className="space-y-4">
      <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition ${enabled ? "border-brand-300 bg-brand-50/70" : "border-ink-200 bg-white hover:border-ink-300"}`}>
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => onToggleEnabled(e.target.checked)}
          disabled={savingToggle}
          className="mt-0.5 h-5 w-5 rounded border-ink-300 text-brand-600 focus:ring-brand-500"
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-ink-900">Use ZRA Smart Invoice compliance</span>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${enabled ? "bg-brand-100 text-brand-700" : "bg-ink-100 text-ink-600"}`}>
              {enabled ? "ON" : "OFF"}
            </span>
            {savingToggle && <Spinner size={13} />}
          </span>
          <span className="mt-1 block text-xs leading-relaxed text-ink-500">
            ON: every sale is submitted to ZRA/DigiTax and a fiscal receipt is issued.
            OFF: sales complete normally with a local receipt number and are not submitted to ZRA.
            You can switch this at any time without changing your products or sales history.
          </span>
        </span>
      </label>

      <div className={`rounded-2xl border p-3.5 ${statusTone === "ready" ? "border-emerald-200 bg-emerald-50" : statusTone === "warning" ? "border-amber-200 bg-amber-50" : "border-ink-200 bg-ink-50"}`}>
        <div className="flex items-start gap-2.5">
          <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${statusTone === "ready" ? "bg-emerald-100 text-emerald-700" : statusTone === "warning" ? "bg-amber-100 text-amber-700" : "bg-ink-200 text-ink-600"}`}>
            {statusTone === "ready" ? <CheckIcon /> : statusTone === "warning" ? <AlertIcon /> : (
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            )}
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className={`text-sm font-semibold ${statusTone === "ready" ? "text-emerald-900" : statusTone === "warning" ? "text-amber-900" : "text-ink-800"}`}>
                {statusTitle}
              </p>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${statusTone === "ready" ? "bg-emerald-100 text-emerald-700" : statusTone === "warning" ? "bg-amber-100 text-amber-700" : "bg-ink-200 text-ink-600"}`}>
                {statusTone === "ready" ? "Connected" : statusTone === "warning" ? "Action needed" : "Not required"}
              </span>
            </div>
            <p className={`mt-1 text-xs leading-relaxed ${statusTone === "ready" ? "text-emerald-800" : statusTone === "warning" ? "text-amber-800" : "text-ink-600"}`}>
              {statusReason}
            </p>
          </div>
        </div>
        {enabled && (
          <p className={`mt-3 border-t pt-2.5 text-[11px] leading-relaxed ${statusTone === "ready" ? "border-emerald-200 text-emerald-800" : "border-amber-200 text-amber-800"}`}>
            <span className="font-semibold">TPIN alone cannot fiscalise a sale.</span>{" "}
            {provider === "digitax"
              ? "DigiTax also needs the API key for your onboarded business."
              : "ZRA also requires the VSDC Api-Key issued for your registered device."}{" "}
            Without it, sales stay pending.
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => setProvider("digitax")}
          className={`rounded-xl border p-3 text-left transition ${provider === "digitax" ? "border-brand-400 bg-brand-50 ring-1 ring-brand-300" : "border-ink-200 bg-white hover:border-ink-300"}`}
        >
          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-900">
            DigiTax
            <span className="rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-brand-700">Recommended</span>
          </span>
          <span className="mt-1 block text-[11px] leading-relaxed text-ink-500">
            TPIN + DigiTax API key. Handles ZRA queueing, retries and receipts.
          </span>
        </button>
        <button
          type="button"
          onClick={() => setProvider("vsdc")}
          className={`rounded-xl border p-3 text-left transition ${provider === "vsdc" ? "border-brand-400 bg-brand-50 ring-1 ring-brand-300" : "border-ink-200 bg-white hover:border-ink-300"}`}
        >
          <span className="block text-sm font-semibold text-ink-900">Direct VSDC</span>
          <span className="mt-1 block text-[11px] leading-relaxed text-ink-500">
            Use a device Api-Key and branch ID from your VSDC provider.
          </span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field
          label="TPIN *"
          value={zra.tpin}
          onChange={(v) => setZra({ ...zra, tpin: v })}
          placeholder="e.g. 1012345678"
          hint="10-digit taxpayer identification number."
          maxLength={10}
        />
        {provider === "digitax" ? (
          <Field
            label="DigiTax API Key *"
            value={zra.digitax_api_key}
            onChange={(v) => setZra({ ...zra, digitax_api_key: v })}
            placeholder="Paste the X-API-Key from DigiTax"
            hint="Found in your DigiTax business dashboard. This is not your TPIN."
            secret
            full
          />
        ) : (
          <>
            <Field
              label="Branch ID *"
              value={zra.branch_id}
              onChange={(v) => setZra({ ...zra, branch_id: v })}
              placeholder="e.g. 001"
              hint="Branch code registered with ZRA."
              maxLength={3}
            />
            <Field
              label="VSDC Api-Key *"
              value={zra.api_key}
              onChange={(v) => setZra({ ...zra, api_key: v })}
              placeholder="Paste the Api-Key from ZRA"
              hint="Issued when your VSDC/device is registered. This is not your TPIN."
              secret
              full
            />
            <div className="sm:col-span-2 rounded-xl border border-ink-200 bg-ink-50 px-3 py-2.5">
              <p className="text-xs font-semibold text-ink-700">Where do I get the Api-Key?</p>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-500">
                Register the POS/VSDC device with ZRA, then copy the Api-Key issued for that device. If a VSDC provider
                manages your fiscal device, ask them for the device Api-Key and branch details.
              </p>
            </div>
          </>
        )}
      </div>
      <p className="text-[11px] leading-relaxed text-ink-400">
        Saving a provider clears the other provider&apos;s key, so the POS never submits a sale to the wrong endpoint.
      </p>

      <div>
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 hover:text-brand-800"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={`transition-transform ${showAdvanced ? "rotate-180" : ""}`} aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
          {showAdvanced ? "Hide advanced settings" : "Advanced settings"}
        </button>

        {showAdvanced && (
          <div className="mt-3 grid grid-cols-1 gap-3 rounded-xl border border-ink-200 bg-ink-50 p-3 sm:grid-cols-2">
            {provider === "digitax" ? (
              <>
                <Field label="DigiTax Base URL" value={zra.digitax_base_url} onChange={(v) => setZra({ ...zra, digitax_base_url: v })} full />
                <div>
                  <span className="label">DigiTax Environment</span>
                  <select className="input" value={zra.digitax_environment} onChange={(e) => setZra({ ...zra, digitax_environment: e.target.value })}>
                    <option value="production">Production</option>
                    <option value="sandbox">Sandbox</option>
                  </select>
                </div>
              </>
            ) : (
              <>
                <Field label="Base URL" value={zra.base_url} onChange={(v) => setZra({ ...zra, base_url: v })} full />
                <div>
                  <span className="label">Environment</span>
                  <select className="input" value={zra.environment} onChange={(e) => setZra({ ...zra, environment: e.target.value })}>
                    <option value="production">Production</option>
                    <option value="sandbox">Sandbox</option>
                  </select>
                </div>
                <Field label="Device ID" value={zra.device_id} onChange={(v) => setZra({ ...zra, device_id: v })} />
                <Field label="Merchant No" value={zra.merchant_no} onChange={(v) => setZra({ ...zra, merchant_no: v })} />
                <Field label="VSDC serial" value={zra.vsdc_serial} onChange={(v) => setZra({ ...zra, vsdc_serial: v })} />
              </>
            )}
            <div>
              <span className="label">Timeout (seconds)</span>
              <input className="input" type="number" value={zra.timeout} onChange={(e) => setZra({ ...zra, timeout: Number(e.target.value) || 30 })} />
            </div>
          </div>
        )}
      </div>

      {testResult && (
        <div className={`rounded-xl border px-3 py-2.5 text-xs leading-relaxed ${testResult.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"}`}>
          {testResult.message}
        </div>
      )}

      <div className="flex flex-col gap-2 border-t border-ink-200 pt-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[11px] leading-relaxed text-ink-400">
          The connection test is read-only and does not create an invoice or change stock.
        </p>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          <button
            type="button"
            className="btn-outline whitespace-nowrap text-xs"
            onClick={handleTest}
            disabled={testing || saving || !ready}
          >
            {testing ? <Spinner size={14} /> : null}
            {testing ? "Testing..." : "Test connection"}
          </button>
          <button className="btn-primary whitespace-nowrap" onClick={onSave} disabled={saving}>
            {saving ? <Spinner size={16} /> : null}
            Save ZRA settings
          </button>
        </div>
      </div>
    </div>
  );
}

function AlertIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 9v4M12 17h.01" />
      <path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
    </svg>
  );
}

function EnvironmentCard({ selected, onSelect, theme, title, subtitle, description, features, icon }: {
  selected: boolean;
  onSelect: () => void;
  theme: keyof typeof environmentThemes;
  title: string;
  subtitle: string;
  description: string;
  features: string[];
  icon: React.ReactNode;
}) {
  const t = environmentThemes[theme];
  const [hovered, setHovered] = useState(false);
  const [particles, setParticles] = useState<Array<{ x: number; y: number; delay: number }>>([]);

  useEffect(() => {
    if (hovered || selected) {
      const newParticles = Array.from({ length: 12 }, (_, i) => ({
        x: Math.random() * 100,
        y: Math.random() * 100,
        delay: Math.random() * 2,
      }));
      setParticles(newParticles);
    } else {
      setParticles([]);
    }
  }, [hovered, selected]);

  return (
    <button
      type="button"
      onClick={onSelect}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      aria-pressed={selected}
      className={`group relative overflow-hidden rounded-2xl border p-4 text-left transition-all duration-700 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-950 ${
        selected
          ? `border-white/30 shadow-2xl ring-2 ${t.ring} animate-env-card-select scale-[1.02]`
          : hovered
          ? "border-white/30 bg-white/10 hover:-translate-y-1 hover:border-white/40 hover:bg-white/15 shadow-xl"
          : "border-white/10 bg-white/5 hover:-translate-y-0.5 hover:border-white/20 hover:bg-white/10"
      }`}
      style={{
        boxShadow: selected || hovered
          ? `0 25px 50px -12px ${t.cssVars["--env-glow"]}, 0 0 0 1px ${t.cssVars["--env-ring"]}`
          : undefined,
      }}
    >
      {/* Animated gradient background */}
      <div
        className={`pointer-events-none absolute inset-0 bg-gradient-to-br transition-all duration-700 ease-out ${
          selected ? "opacity-100" : hovered ? "opacity-50" : "opacity-0"
        }`}
        style={{
          background: selected || hovered ? t.gradientHover : t.gradient,
        }}
      />
      
      {/* Dark overlay */}
      <div
        className={`pointer-events-none absolute inset-0 bg-gradient-to-t from-ink-950/80 via-ink-950/20 to-ink-950/10 transition-opacity duration-700 ease-out ${
          selected ? "opacity-100" : hovered ? "opacity-60" : "opacity-0"
        }`}
      />
      
      {/* Glowing orb */}
      <div
        className={`pointer-events-none absolute -right-10 -top-12 h-32 w-32 rounded-full blur-3xl transition-all duration-700 ease-out ${t.glow} ${
          selected ? "opacity-100 scale-110" : hovered ? "opacity-80 scale-105" : "opacity-0 scale-90"
        }`}
      />
      
      {/* Shimmer sweep */}
      <div
        className={`pointer-events-none absolute inset-y-0 left-0 w-1/3 -translate-x-[180%] -skew-x-12 bg-gradient-to-r from-transparent via-white/30 to-transparent transition-transform duration-1000 ease-out ${
          hovered ? "translate-x-[380%]" : "translate-x-[-180%]"
        }`}
      />
      
      {/* Floating particles */}
      {particles.map((p, i) => (
        <div
          key={i}
          className="pointer-events-none absolute rounded-full transition-all duration-3000 ease-out"
          style={{
            left: `${p.x}%`,
            top: `${p.y}%`,
            width: `${4 + Math.random() * 8}px`,
            height: `${4 + Math.random() * 8}px`,
            background: `linear-gradient(135deg, ${t.cssVars["--env-primary-light"]}, ${t.cssVars["--env-primary"]})`,
            opacity: selected || hovered ? 0.6 : 0,
            transform: `translate(${Math.sin(Date.now() / 1000 + i) * 20}px, ${Math.cos(Date.now() / 1000 + i) * 20}px) scale(${selected || hovered ? 1 : 0})`,
            animationDelay: `${p.delay}s`,
            pointerEvents: "none",
          }}
        />
      ))}
      
      {/* Border accent line */}
      <div
        className={`pointer-events-none absolute bottom-0 left-0 right-0 h-1 bg-gradient-to-r transition-all duration-500 ${t.gradientHover} ${
          selected ? "opacity-100 scale-x-100" : hovered ? "opacity-80 scale-x-75" : "opacity-0 scale-x-0"
        }`}
        style={{ transformOrigin: "center" }}
      />

      <div className="relative z-10">
        <div className="flex items-start justify-between gap-3">
          <div
            className={`flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-white/20 shadow-xl backdrop-blur transition-all duration-500 ${
              selected
                ? `${t.iconSelected} ring-2 ${t.ring} scale-110`
                : hovered
                ? `${t.iconHover} ring-2 ${t.ring} scale-105`
                : "bg-white/10 text-white ring-1 ring-white/10"
            }`}
          >
            {icon}
          </div>
          {selected ? (
            <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider ${t.check} animate-pop`}>
              <CheckIcon /> Active
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-white/50 transition-all duration-300 group-hover:border-white/30 group-hover:bg-white/10 group-hover:text-white">
              Choose
            </span>
          )}
        </div>

        <p className="mt-4 text-lg font-semibold text-white tracking-tight">{title}</p>
        <p className="mt-1 text-[11px] font-medium uppercase tracking-wider text-white/50">{subtitle}</p>
        <p className="mt-3 text-sm leading-relaxed text-white/80">{description}</p>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {features.map((feature) => (
            <span key={feature} className={`rounded-full border px-3 py-1 text-[10px] font-medium transition-all duration-300 ${t.chip} hover:border-white/30 hover:bg-white/20`}>
              {feature}
            </span>
          ))}
        </div>

        <div className="mt-5 flex items-center justify-between">
          <span className="text-[10px] font-medium uppercase tracking-wider text-white/40">
            {selected ? "Active environment" : "Tap to activate"}
          </span>
          <span className={`flex h-6 w-6 items-center justify-center rounded-full border transition-all duration-500 ${selected ? `border-transparent ${t.check}` : "border-white/25 text-transparent"}`}>
            <CheckIcon />
          </span>
        </div>
      </div>
    </button>
  );
}


export const environmentThemes = {
  retail: {
    name: "Retail & Grocery",
    gradient: "from-emerald-400 via-green-500 to-emerald-700",
    gradientHover: "from-emerald-300 via-green-400 to-emerald-600",
    ring: "ring-emerald-200/40",
    glow: "bg-emerald-400/35",
    iconSelected: "bg-white text-emerald-700",
    iconHover: "bg-emerald-100 text-emerald-800",
    chip: "border-emerald-200/20 bg-emerald-50/10 text-emerald-50/90",
    check: "bg-emerald-300 text-emerald-950",
    primary: "emerald",
    cssVars: {
      "--env-primary": "#10b981",
      "--env-primary-light": "#34d399",
      "--env-primary-dark": "#059669",
      "--env-gradient": "linear-gradient(135deg, #10b981 0%, #059669 100%)",
      "--env-glow": "rgba(16, 185, 129, 0.4)",
      "--env-ring": "rgba(16, 185, 129, 0.3)",
    },
  },
  restaurant: {
    name: "Restaurant & Dining",
    gradient: "from-amber-400 via-orange-500 to-rose-500",
    gradientHover: "from-amber-300 via-orange-400 to-rose-400",
    ring: "ring-amber-200/40",
    glow: "bg-amber-400/35",
    iconSelected: "bg-white text-amber-700",
    iconHover: "bg-amber-100 text-amber-800",
    chip: "border-amber-200/20 bg-amber-50/10 text-amber-50/90",
    check: "bg-amber-300 text-amber-950",
    primary: "amber",
    cssVars: {
      "--env-primary": "#f59e0b",
      "--env-primary-light": "#fbbf24",
      "--env-primary-dark": "#d97706",
      "--env-gradient": "linear-gradient(135deg, #f59e0b 0%, #fb923c 50%, #f43f5e 100%)",
      "--env-glow": "rgba(245, 158, 11, 0.4)",
      "--env-ring": "rgba(245, 158, 11, 0.3)",
    },
  },
  hospitality: {
    name: "Hospitality & Lodging",
    gradient: "from-sky-400 via-cyan-500 to-blue-700",
    gradientHover: "from-sky-300 via-cyan-400 to-blue-600",
    ring: "ring-sky-200/40",
    glow: "bg-sky-400/35",
    iconSelected: "bg-white text-sky-700",
    iconHover: "bg-sky-100 text-sky-800",
    chip: "border-sky-200/20 bg-sky-50/10 text-sky-50/90",
    check: "bg-sky-300 text-sky-950",
    primary: "sky",
    cssVars: {
      "--env-primary": "#0ea5e9",
      "--env-primary-light": "#38bdf8",
      "--env-primary-dark": "#0284c7",
      "--env-gradient": "linear-gradient(135deg, #0ea5e9 0%, #06b6d4 50%, #1e40af 100%)",
      "--env-glow": "rgba(14, 165, 233, 0.4)",
      "--env-ring": "rgba(14, 165, 233, 0.3)",
    },
  },
  pharmacy: {
    name: "Pharmacy & Medical",
    gradient: "from-teal-400 via-emerald-500 to-green-700",
    gradientHover: "from-teal-300 via-emerald-400 to-green-600",
    ring: "ring-teal-200/40",
    glow: "bg-teal-400/35",
    iconSelected: "bg-white text-teal-700",
    iconHover: "bg-teal-100 text-teal-800",
    chip: "border-teal-200/20 bg-teal-50/10 text-teal-50/90",
    check: "bg-teal-300 text-teal-950",
    primary: "teal",
    cssVars: {
      "--env-primary": "#14b8a6",
      "--env-primary-light": "#2dd4bf",
      "--env-primary-dark": "#0d9488",
      "--env-gradient": "linear-gradient(135deg, #14b8a6 0%, #10b981 50%, #15803d 100%)",
      "--env-glow": "rgba(20, 184, 166, 0.4)",
      "--env-ring": "rgba(20, 184, 166, 0.3)",
    },
  },
  mechanic: {
    name: "Auto Repair & Workshop",
    gradient: "from-slate-500 via-gray-600 to-slate-800",
    gradientHover: "from-slate-400 via-gray-500 to-slate-700",
    ring: "ring-slate-300/40",
    glow: "bg-slate-400/35",
    iconSelected: "bg-white text-slate-700",
    iconHover: "bg-slate-100 text-slate-800",
    chip: "border-slate-200/20 bg-slate-50/10 text-slate-50/90",
    check: "bg-slate-300 text-slate-950",
    primary: "slate",
    cssVars: {
      "--env-primary": "#64748b",
      "--env-primary-light": "#94a3b8",
      "--env-primary-dark": "#475569",
      "--env-gradient": "linear-gradient(135deg, #64748b 0%, #475569 50%, #1e293b 100%)",
      "--env-glow": "rgba(100, 116, 139, 0.4)",
      "--env-ring": "rgba(100, 116, 139, 0.3)",
    },
  },
  services: {
    name: "Salon & Professional Services",
    gradient: "from-violet-400 via-purple-500 to-indigo-700",
    gradientHover: "from-violet-300 via-purple-400 to-indigo-600",
    ring: "ring-violet-200/40",
    glow: "bg-violet-400/35",
    iconSelected: "bg-white text-violet-700",
    iconHover: "bg-violet-100 text-violet-800",
    chip: "border-violet-200/20 bg-violet-50/10 text-violet-50/90",
    check: "bg-violet-300 text-violet-950",
    primary: "violet",
    cssVars: {
      "--env-primary": "#a855f7",
      "--env-primary-light": "#c084fc",
      "--env-primary-dark": "#7e22ce",
      "--env-gradient": "linear-gradient(135deg, #a855f7 0%, #d946ef 50%, #4f46e5 100%)",
      "--env-glow": "rgba(168, 85, 247, 0.4)",
      "--env-ring": "rgba(168, 85, 247, 0.3)",
    },
  },
} as const;

function SparkleIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.5l1.8 5.4 5.7 1.8-5.7 1.8L12 16.9l-1.8-5.4-5.7-1.8 5.7-1.8L12 2.5z" />
      <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z" opacity="0.7" />
    </svg>
  );
}

function StoreIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13 5.4 5M7 13l-2 6h12" />
      <circle cx="9" cy="20" r="1.5" />
      <circle cx="17" cy="20" r="1.5" />
    </svg>
  );
}

function RestaurantIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 2v7c0 1.1.9 2 2 2h0a2 2 0 0 0 2-2V2M5 11v11M19 2v20M19 2h-3a3 3 0 0 0-3 3v4a3 3 0 0 0 3 3h3" />
    </svg>
  );
}

function HospitalityIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 20V9M21 20v-6a3 3 0 0 0-3-3H8v6M3 17h18M7 11V8a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v3" />
    </svg>
  );
}

function PharmacyIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z" />
      <path d="m8.5 8.5 7 7" />
    </svg>
  );
}

function MechanicIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.77 3.77Z" />
    </svg>
  );
}

function ServicesIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function InfoIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="mt-0.5 shrink-0 text-white/40">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 12 4 4L19 6" />
    </svg>
  );
}

function SectionCard({ title, isOpen, onToggle, children }: { title: string; isOpen: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <div className="card overflow-hidden">
      <button onClick={onToggle} className="flex w-full items-center justify-between px-4 py-3 text-left">
        <h3 className="text-sm font-semibold text-ink-900">{title}</h3>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={`text-ink-400 transition-transform ${isOpen ? "rotate-180" : ""}`}><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {isOpen && <div className="border-t border-ink-200 p-4">{children}</div>}
    </div>
  );
}

function CreateMmConfig({ toasts, onCreate }: { toasts: Toasts; onCreate: (c: MmConfig) => void }) {
  return (
    <EmptyState
      title="No mobile money configuration"
      description="Create a config to enable USSD push payments."
      action={<button className="btn-primary" onClick={async () => {
        const { data, error } = await supabase.from("mobile_money_config").insert({ environment: "production" }).select("*").maybeSingle();
        if (error) toasts.error(error.message); else onCreate((data as MmConfig) ?? null);
      }}>Create config</button>}
    />
  );
}

function TestCredentials({ provider, testing, saving, onTest, onSave }: { provider: MmProvider; testing: boolean; saving: boolean; onTest: () => void; onSave: () => void }) {
  return (
    <div className="sm:col-span-2 flex flex-col gap-2 rounded-lg border border-ink-200 bg-ink-50 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-xs text-ink-500">
        Tests the saved {provider.toUpperCase()} credentials without creating a payment. Save first if you just changed them.
      </p>
      <div className="flex shrink-0 gap-2">
        <button type="button" className="btn-primary whitespace-nowrap text-xs" onClick={onSave} disabled={saving}>
          {saving ? <Spinner size={14} /> : null}
          Save
        </button>
        <button type="button" className="btn-outline whitespace-nowrap text-xs" onClick={onTest} disabled={testing}>
          {testing ? <Spinner size={14} /> : null}
          {testing ? "Testing…" : "Test credentials"}
        </button>
      </div>
    </div>
  );
}

function Field({ label, value, onChange, full, secret, placeholder, hint, maxLength }: { label: string; value: string; onChange: (v: string) => void; full?: boolean; secret?: boolean; placeholder?: string; hint?: string; maxLength?: number }) {
  return (
    <div className={full ? "sm:col-span-2" : ""}>
      <span className="label">{label}</span>
      <input className="input" type={secret ? "password" : "text"} value={value} placeholder={placeholder} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} />
      {hint && <p className="mt-1 text-[11px] text-ink-400">{hint}</p>}
    </div>
  );
}

function LocationsSection({ locations, toasts, onReload }: { locations: InventoryLocation[]; toasts: Toasts; onReload: () => void }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [address, setAddress] = useState("");
  const [saving, setSaving] = useState(false);

  const add = async () => {
    if (!name.trim() || !code.trim()) { toasts.error("Name and code are required"); return; }
    setSaving(true);
    const { error } = await supabase.from("inventory_locations").insert({ name: name.trim(), code: code.trim().toUpperCase(), address: address.trim() || null });
    setSaving(false);
    if (error) { toasts.error(error.message); return; }
    toasts.success("Location added");
    setName(""); setCode(""); setAddress(""); setAdding(false); onReload();
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <span className="text-xs text-ink-400">{locations.length} location{locations.length === 1 ? "" : "s"}</span>
        <button className="btn-primary" onClick={() => setAdding(true)}>Add location</button>
      </div>
      {locations.length === 0 ? (
        <EmptyState title="No locations yet" description="Add a store, warehouse, or back room to track stock across locations." />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {locations.map((l) => (
            <div key={l.id} className="rounded-xl border border-ink-200 p-3">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" /></svg>
                </div>
                <div><p className="text-sm font-semibold text-ink-900">{l.name}</p><p className="font-mono text-xs text-ink-400">{l.code}</p></div>
                {!l.is_active && <span className="ml-auto chip bg-ink-100 text-ink-500">Inactive</span>}
              </div>
              {l.address && <p className="mt-2 text-xs text-ink-500">{l.address}</p>}
            </div>
          ))}
        </div>
      )}
      {adding && (
        <Modal open onClose={() => setAdding(false)} title="Add location" size="sm">
          <div className="space-y-3">
            <div><span className="label">Name *</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Back Room" /></div>
            <div><span className="label">Code *</span><input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. BACK" /></div>
            <div><span className="label">Address</span><input className="input" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Optional" /></div>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn-ghost" onClick={() => setAdding(false)} disabled={saving}>Cancel</button>
            <button className="btn-primary" onClick={add} disabled={saving}>{saving ? <Spinner size={16} /> : null}Add location</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function PrinterSection({ printer, setPrinter, toasts, onSave, saving }: {
  printer: PrinterSettings;
  setPrinter: (p: PrinterSettings) => void;
  toasts: Toasts;
  onSave: () => void;
  saving: boolean;
}) {
  const [testing, setTesting] = useState(false);
  const [printingTest, setPrintingTest] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; detail?: string } | null>(null);

  const btSupported = isBluetoothSupported();
  const usbSupported = isWebUSBSupported();

  async function handleTestConnection() {
    setTesting(true);
    setTestResult(null);
    const result = await testConnection(printer);
    setTestResult(result);
    setPrinter({
      ...printer,
      last_tested_at: new Date().toISOString(),
      last_test_result: result.ok ? "success" : result.message,
      ...(result.deviceId ? { bluetooth_device_id: result.deviceId } : {}),
      ...(result.deviceName ? { bluetooth_device_name: result.deviceName } : {}),
    });
    if (result.ok) toasts.success(result.message);
    else toasts.error(result.message);
    setTesting(false);
  }

  async function handlePrintTest() {
    setPrintingTest(true);
    setTestResult(null);
    const result = await printTestReceipt(printer);
    setTestResult(result);
    if (result.ok) {
      toasts.success(result.message);
    } else {
      toasts.error(result.message);
    }
    if (result.deviceId || result.deviceName) {
      setPrinter({
        ...printer,
        ...(result.deviceId ? { bluetooth_device_id: result.deviceId } : {}),
        ...(result.deviceName ? { bluetooth_device_name: result.deviceName } : {}),
      });
    }
    setPrintingTest(false);
  }

  async function handlePairBluetooth() {
    setPairing(true);
    const result = await discoverBluetoothPrinter();
    if (result && "id" in result) {
      setPrinter({ ...printer, connection_type: "bluetooth", bluetooth_device_id: result.id, bluetooth_device_name: result.name });
      toasts.success(`Paired with ${result.name}. Tap Save printer to remember it.`);
    } else if (result && "error" in result) {
      toasts.error(result.error);
    } else {
      toasts.error("Bluetooth pairing failed — no device selected");
    }
    setPairing(false);
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <span className="label">Connection type</span>
          <select className="input" value={printer.connection_type} onChange={(e) => setPrinter({ ...printer, connection_type: e.target.value })}>
            <option value="usb">USB</option>
            <option value="network">Network (LAN)</option>
            <option value="bluetooth">Bluetooth</option>
            <option value="none">None</option>
          </select>
        </div>
        <Field label="Printer name" value={printer.printer_name} onChange={(v) => setPrinter({ ...printer, printer_name: v })} />

        {printer.connection_type === "bluetooth" && (
          <div className="sm:col-span-2 rounded-lg border border-blue-200 bg-blue-50 p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-blue-900">Bluetooth printer</p>
                {printer.bluetooth_device_name ? (
                  <p className="mt-0.5 text-xs text-blue-700">Paired: <span className="font-medium">{printer.bluetooth_device_name}</span></p>
                ) : (
                  <p className="mt-0.5 text-xs text-blue-600">No device paired yet. Tap "Pair device" to discover Bluetooth printers nearby.</p>
                )}
              </div>
              <button onClick={handlePairBluetooth} disabled={pairing || !btSupported} className="btn flex-shrink-0 border border-blue-300 bg-white px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50">
                {pairing ? <Spinner size={14} /> : null}
                {printer.bluetooth_device_name ? "Re-pair" : "Pair device"}
              </button>
            </div>
            <p className="mt-2 text-xs text-blue-700/80">
              Use a Bluetooth Low Energy (BLE) ESC/POS printer. Bluetooth Classic (SPP) printers cannot be reached by a web browser — if yours is Classic-only, use the Android print dialog or the printer maker's app.
            </p>
            {!btSupported && (
              <p className="mt-2 text-xs text-amber-700">Web Bluetooth is not supported in this browser. Use Chrome or Edge on desktop/Android to pair Bluetooth thermal printers. iOS Safari is not supported.</p>
            )}
          </div>
        )}

        {printer.connection_type === "usb" && !usbSupported && (
          <div className="sm:col-span-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
            <p className="text-xs text-amber-700">WebUSB is not supported in this browser. Use Chrome or Edge on desktop to connect USB thermal printers. On mobile, switch to Bluetooth or Network connection.</p>
          </div>
        )}

        {printer.connection_type === "network" && (
          <>
            <Field label="IP address" value={printer.ip_address} onChange={(v) => setPrinter({ ...printer, ip_address: v })} />
            <Field label="Port" value={String(printer.port)} onChange={(v) => setPrinter({ ...printer, port: Number(v) || 9100 })} />
          </>
        )}

        <div>
          <span className="label">Paper width (mm)</span>
          <select className="input" value={printer.paper_width} onChange={(e) => setPrinter({ ...printer, paper_width: Number(e.target.value) })}>
            <option value={58}>58mm</option>
            <option value={80}>80mm</option>
          </select>
        </div>
        <Field label="Copies" value={String(printer.copies)} onChange={(v) => setPrinter({ ...printer, copies: Number(v) || 1 })} />
        <Field label="Footer text" value={printer.footer_text} onChange={(v) => setPrinter({ ...printer, footer_text: v })} full />
        <label className="flex items-center gap-2 sm:col-span-2">
          <input type="checkbox" checked={printer.auto_print} onChange={(e) => setPrinter({ ...printer, auto_print: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
          <span className="text-sm text-ink-700">Automatically print receipt after each sale</span>
        </label>
      </div>

      {/* Connection & Printer Test */}
      <div className="rounded-lg border border-ink-200 bg-ink-50 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Diagnostics</p>
          {printer.last_tested_at && (
            <span className="text-xs text-ink-400">
              Last tested: {new Date(printer.last_tested_at).toLocaleString()}
              {printer.last_test_result === "success" && <span className="ml-1 text-emerald-600">— passed</span>}
            </span>
          )}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {printer.connection_type !== "network" && (
            <button onClick={handleTestConnection} disabled={testing || printer.connection_type === "none"} className="btn border border-ink-200 bg-white px-3 py-1.5 text-xs font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50">
              {testing ? <><Spinner size={14} /> Testing…</> : "Test connection"}
            </button>
          )}
          <button onClick={handlePrintTest} disabled={printingTest || printer.connection_type === "none"} className="btn-primary px-3 py-1.5 text-xs font-medium disabled:opacity-50">
            {printingTest ? <><Spinner size={14} /> Printing…</> : "Print test receipt"}
          </button>
        </div>
        {printer.connection_type === "network" && (
          <p className="mt-2 text-[11px] text-ink-500">Network printers are sent through the Android/browser print service. Use <span className="font-medium">Print test receipt</span> to verify the queue.</p>
        )}
        {testResult && (
          <div className={`mt-2 rounded-md p-2 text-xs ${testResult.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
            <p className="font-medium">{testResult.ok ? "Connection successful" : "Connection failed"}</p>
            <p className="mt-0.5">{testResult.message}</p>
            {testResult.detail && <p className="mt-0.5 text-ink-500">{testResult.detail}</p>}
          </div>
        )}
      </div>

      {/* Print layout */}
      <div className="border-t border-ink-200 pt-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Print layout</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <span className="label">Font size</span>
          <select className="input" value={printer.font_size} onChange={(e) => setPrinter({ ...printer, font_size: e.target.value })}>
            <option value="small">Small</option>
            <option value="medium">Medium</option>
            <option value="large">Large</option>
          </select>
        </div>
        <div>
          <span className="label">Header alignment</span>
          <select className="input" value={printer.header_alignment} onChange={(e) => setPrinter({ ...printer, header_alignment: e.target.value })}>
            <option value="left">Left</option>
            <option value="center">Center</option>
            <option value="right">Right</option>
          </select>
        </div>
        <div>
          <span className="label">Line spacing</span>
          <select className="input" value={printer.line_spacing} onChange={(e) => setPrinter({ ...printer, line_spacing: e.target.value })}>
            <option value="compact">Compact</option>
            <option value="normal">Normal</option>
            <option value="spacious">Spacious</option>
          </select>
        </div>
        <div>
          <span className="label">Side margin (mm)</span>
          <input className="input" type="number" min={0} max={10} value={printer.margin} onChange={(e) => setPrinter({ ...printer, margin: Number(e.target.value) || 0 })} />
        </div>
        <div className="sm:col-span-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={printer.show_logo} onChange={(e) => setPrinter({ ...printer, show_logo: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
            <span className="text-sm text-ink-700">Show company logo</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={printer.show_cashier_name} onChange={(e) => setPrinter({ ...printer, show_cashier_name: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
            <span className="text-sm text-ink-700">Show cashier name</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={printer.show_tax_breakdown} onChange={(e) => setPrinter({ ...printer, show_tax_breakdown: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
            <span className="text-sm text-ink-700">Show tax breakdown</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={printer.show_barcode} onChange={(e) => setPrinter({ ...printer, show_barcode: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
            <span className="text-sm text-ink-700">Print barcode / QR</span>
          </label>
        </div>
      </div>

      {/* Show on receipt */}
      <div className="border-t border-ink-200 pt-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Show on receipt</p>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={printer.show_company_name} onChange={(e) => setPrinter({ ...printer, show_company_name: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
          <span className="text-sm text-ink-700">Company name</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={printer.show_company_address} onChange={(e) => setPrinter({ ...printer, show_company_address: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
          <span className="text-sm text-ink-700">Company address</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={printer.show_company_tin} onChange={(e) => setPrinter({ ...printer, show_company_tin: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
          <span className="text-sm text-ink-700">Company TIN</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={printer.show_company_phone} onChange={(e) => setPrinter({ ...printer, show_company_phone: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
          <span className="text-sm text-ink-700">Company phone</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={printer.show_customer_name} onChange={(e) => setPrinter({ ...printer, show_customer_name: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
          <span className="text-sm text-ink-700">Customer name</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={printer.show_payment_method} onChange={(e) => setPrinter({ ...printer, show_payment_method: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
          <span className="text-sm text-ink-700">Payment method</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={printer.show_change} onChange={(e) => setPrinter({ ...printer, show_change: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
          <span className="text-sm text-ink-700">Change given</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={printer.show_receipt_number} onChange={(e) => setPrinter({ ...printer, show_receipt_number: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
          <span className="text-sm text-ink-700">Receipt number</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={printer.show_datetime} onChange={(e) => setPrinter({ ...printer, show_datetime: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
          <span className="text-sm text-ink-700">Date &amp; time</span>
        </label>
      </div>

      <div className="flex justify-end">
        <button className="btn-primary" onClick={onSave} disabled={saving}>{saving ? <Spinner size={16} /> : null}Save printer</button>
      </div>
    </div>
  );
}
