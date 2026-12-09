import { useEffect, useState } from "react";
import { supabase, FUNCTIONS_URL } from "../lib/supabase";
import type { ZraConfig, MmConfig, CompanySettings, PrinterSettings, OtherSettings, InventoryLocation } from "../lib/types";
import { testMmProvider, type MmProvider } from "../lib/mobileMoney";
import { testZraConnection } from "../lib/zra";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { Modal } from "../components/Modal";
import { testConnection, printTestReceipt, discoverBluetoothPrinter, isBluetoothSupported, isWebUSBSupported, isDesktopRawSupported, listDesktopPrinters, defaultPrinterSettings } from "../lib/printer";
import type { DesktopPrinterInfo } from "../lib/printer";
import { getActiveStoreId } from "../lib/activeStore";
import {
  readCachedConfig,
  cacheConfig,
  saveConfigRow,
  readCachedLocations,
  withoutTimestamps,
  type ConfigTable,
} from "../lib/repo/config";
import { buildDiagnosticsReport } from "../lib/diagnostics";
import { queueListDelete, queueListSave, refreshListRows } from "../lib/repo/lists";
import { queueLocationSave } from "../lib/repo/catalog";
import { listOpenConflicts, resolveKeepLocal, resolveUseServer } from "../lib/repo/conflicts";
import { buildBackup, parseBackup, restoreBackup, summarizeBackup, recordBackup, type BackupFile, type BackupSummary } from "../lib/repo/backup";
import { logAudit } from "../lib/audit";
import { newId } from "../lib/db";
import type { ConflictRow } from "../lib/db";
import { BUILT_IN_ENVS, useBusinessMode } from "../hooks/useBusinessMode";
import type { Toasts } from "../hooks/useToasts";

type Section = "environment" | "company" | "locations" | "printer" | "other" | "backup" | "sync" | "zra" | "mtn" | "airtel" | "zamtel" | "shared" | "tableGroups" | "kitchenDisplay" | "courses" | "modifiers" | "paymentMethods" | "itemSharing" | "";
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
  const [exportingDiagnostics, setExportingDiagnostics] = useState(false);
  const [conflicts, setConflicts] = useState<ConflictRow[]>([]);
  const [resolvingConflict, setResolvingConflict] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState<"export" | "restore" | null>(null);
  const [restoreCandidate, setRestoreCandidate] = useState<{ file: BackupFile; summary: BackupSummary } | null>(null);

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
    const storeId = getActiveStoreId();
    if (!storeId) return;
    const cached = await readCachedConfig<OtherSettings>(storeId, "other_settings");
    const base: OtherSettings = cached ?? {
      id: "",
      currency_code: "ZMW",
      currency_symbol: "K",
      tax_inclusive: true,
      receipt_header: "",
      low_stock_alerts: true,
      business_mode: null,
      item_sharing_mode: "shared",
      default_environment_for_new_items: null,
      created_at: "",
      updated_at: "",
    };
    const saved = await saveConfigRow(storeId, "other_settings", {
      ...withoutTimestamps(base),
      business_mode: newMode,
    });
    setOther((prev) => (prev ? { ...prev, business_mode: newMode } : (saved as unknown as OtherSettings)));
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
    const storeId = getActiveStoreId();
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;

    const applyZra = (saved: ZraConfig | null) => {
      setZra(saved);
      setZraProvider(saved && hasDigitaxKey(saved.digitax_api_key) ? "digitax" : saved && hasVsdcKey(saved.api_key) ? "vsdc" : "digitax");
    };

    if (offline) {
      if (storeId) {
        const [zraC, mmC, coC, prC, otC, locsC] = await Promise.all([
          readCachedConfig<ZraConfig>(storeId, "zra_config"),
          readCachedConfig<MmConfig>(storeId, "mobile_money_config"),
          readCachedConfig<CompanySettings>(storeId, "company_settings"),
          readCachedConfig<PrinterSettings>(storeId, "printer_settings"),
          readCachedConfig<OtherSettings>(storeId, "other_settings"),
          readCachedLocations(storeId),
        ]);
        applyZra(zraC);
        setMm(mmC);
        setCompany(coC);
        setPrinter(prC);
        setOther(otC);
        setLocations(locsC);
        setConflicts(await listOpenConflicts(storeId));
      }
      setLoading(false);
      return;
    }

    const [zraRes, mmRes, coRes, prRes, otRes, locRes] = await Promise.all([
      supabase.from("zra_config").select("*").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("mobile_money_config").select("*").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("company_settings").select("*").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("printer_settings").select("*").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("other_settings").select("*").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("inventory_locations").select("*").order("name", { ascending: true }),
    ]);

    const resolve = async <T,>(
      res: { data: unknown; error: { message: string } | null },
      table: ConfigTable,
    ): Promise<T | null> => {
      if (!res.error && res.data) {
        if (storeId) await cacheConfig(storeId, table, res.data);
        return res.data as T;
      }
      const cached = storeId ? await readCachedConfig<T>(storeId, table) : null;
      if (!cached && res.error) toasts.error(res.error.message);
      return cached;
    };

    applyZra(await resolve<ZraConfig>(zraRes, "zra_config"));
    setMm(await resolve<MmConfig>(mmRes, "mobile_money_config"));
    setCompany(await resolve<CompanySettings>(coRes, "company_settings"));
    setPrinter(await resolve<PrinterSettings>(prRes, "printer_settings"));
    setOther(await resolve<OtherSettings>(otRes, "other_settings"));
    if (locRes.error) {
      setLocations(storeId ? await readCachedLocations(storeId) : []);
    } else {
      setLocations((locRes.data as InventoryLocation[]) ?? []);
    }
    if (storeId) setConflicts(await listOpenConflicts(storeId));
    setLoading(false);
  };

  const resolveConflict = async (conflict: ConflictRow, choice: "local" | "server") => {
    setResolvingConflict(conflict.id);
    try {
      if (choice === "local") await resolveKeepLocal(conflict);
      else await resolveUseServer(conflict);
      const storeId = getActiveStoreId();
      if (storeId) setConflicts(await listOpenConflicts(storeId));
      toasts.success(choice === "local" ? "Kept this till's version" : "Took the server version");
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not resolve the conflict");
    } finally {
      setResolvingConflict(null);
    }
  };

  const exportBackup = async () => {
    setBackupBusy("export");
    try {
      const backup = await buildBackup();
      const text = JSON.stringify(backup);
      let saved = false;
      if (window.pos?.saveBackup) {
        const result = await window.pos.saveBackup(text);
        if (result.ok) {
          saved = true;
          toasts.success(result.path ? `Backup saved to ${result.path}` : "Backup saved");
        } else if (!result.canceled) toasts.error(result.message ?? "Could not save the backup");
      } else {
        const blob = new Blob([text], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `lusaka-pos-backup-${backup.exportedAt.replace(/[:.]/g, "-")}.json`;
        anchor.click();
        URL.revokeObjectURL(url);
        saved = true;
        toasts.success("Backup downloaded");
      }
      if (saved) {
        await recordBackup(backup.exportedAt);
        await logAudit({
          action: "backup.export",
          entity: "backup",
          summary: `Saved backup from ${backup.exportedAt}`,
        });
      }
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not build the backup");
    } finally {
      setBackupBusy(null);
    }
  };

  const chooseBackup = async () => {
    try {
      let text: string | null = null;
      if (window.pos?.openBackup) {
        const result = await window.pos.openBackup();
        if (!result.ok) {
          if (!result.canceled) toasts.error(result.message ?? "Could not open the backup");
          return;
        }
        text = result.contents ?? null;
      } else {
        text = await new Promise<string | null>((resolve) => {
          const input = document.createElement("input");
          input.type = "file";
          input.accept = ".json,application/json";
          input.onchange = async () => {
            const file = input.files?.[0];
            resolve(file ? await file.text() : null);
          };
          input.click();
        });
      }
      if (!text) return;
      const file = parseBackup(text);
      setRestoreCandidate({ file, summary: summarizeBackup(file) });
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not read the backup");
    }
  };

  const confirmRestore = async () => {
    if (!restoreCandidate) return;
    setBackupBusy("restore");
    try {
      await restoreBackup(restoreCandidate.file);
      await logAudit({
        action: "backup.restore",
        entity: "backup",
        summary: `Restored backup from ${restoreCandidate.file.exportedAt}`,
        details: { ...restoreCandidate.summary },
      });
      setRestoreCandidate(null);
      toasts.success("Backup restored. Reloading…");
      window.setTimeout(() => window.location.reload(), 900);
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not restore the backup");
      setBackupBusy(null);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  useEffect(() => {
    if (open !== "sync") return;
    const storeId = getActiveStoreId();
    if (storeId) void listOpenConflicts(storeId).then(setConflicts);
  }, [open]);

  const saveZra = async (): Promise<boolean> => {
    if (!zra) return false;
    setSavingZra(true);
    const useDigitax = zraProvider === "digitax";
    const storeId = getActiveStoreId();
    if (!storeId) {
      toasts.error("No active store");
      return false;
    }
    const saved = await saveConfigRow(storeId, "zra_config", {
      id: zra.id || null,
      api_key: useDigitax ? "" : zra.api_key.trim(),
      base_url: zra.base_url.trim(), tpin: zra.tpin.trim(),
      branch_id: zra.branch_id.trim(), device_id: zra.device_id.trim(),
      merchant_no: zra.merchant_no.trim(), vsdc_serial: zra.vsdc_serial.trim(),
      environment: zra.environment, timeout: zra.timeout,
      digitax_api_key: useDigitax ? zra.digitax_api_key.trim() : "",
      digitax_base_url: zra.digitax_base_url.trim(),
      digitax_environment: zra.digitax_environment,
      zra_enabled: zra.zra_enabled,
    });
    setZra(saved as unknown as ZraConfig);
    setSavingZra(false);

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
    const storeId = getActiveStoreId();
    if (!storeId) return;
    setSavingZraToggle(true);
    const saved = await saveConfigRow(storeId, "zra_config", {
      ...withoutTimestamps(zra),
      id: zra.id || null,
      zra_enabled: enabled,
    });
    setSavingZraToggle(false);
    setZra(saved as unknown as ZraConfig);
    toasts.success(
      enabled
        ? "ZRA compliance enabled — sales will be fiscalised."
        : "ZRA compliance disabled — sales will be recorded without fiscalisation.",
    );
  };

  const saveMm = async () => {
    if (!mm) return;
    const storeId = getActiveStoreId();
    if (!storeId) {
      toasts.error("No active store");
      return;
    }
    setSavingMm(true);
    const saved = await saveConfigRow(storeId, "mobile_money_config", {
      ...withoutTimestamps(mm),
      id: mm.id || null,
    });
    setMm(saved as unknown as MmConfig);
    setSavingMm(false);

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
    const storeId = getActiveStoreId();
    if (!storeId) {
      toasts.error("No active store");
      return;
    }
    setSavingCompany(true);
    const saved = await saveConfigRow(storeId, "company_settings", {
      ...withoutTimestamps(company),
      id: company.id || null,
    });
    setCompany(saved as unknown as CompanySettings);
    setSavingCompany(false);
    toasts.success("Company settings saved");
  };

  const savePrinter = async () => {
    if (!printer) return;
    const storeId = getActiveStoreId();
    if (!storeId) {
      toasts.error("No active store");
      return;
    }
    setSavingPrinter(true);
    const saved = await saveConfigRow(storeId, "printer_settings", {
      ...withoutTimestamps(printer),
      id: printer.id || null,
    });
    setPrinter(saved as unknown as PrinterSettings);
    setSavingPrinter(false);
    toasts.success("Printer settings saved");
  };

  const saveOther = async () => {
    if (!other) return;
    const storeId = getActiveStoreId();
    if (!storeId) {
      toasts.error("No active store");
      return;
    }
    setSavingOther(true);
    const saved = await saveConfigRow(storeId, "other_settings", {
      ...withoutTimestamps(other),
      id: other.id || null,
      item_sharing_mode: other.item_sharing_mode || "shared",
      default_environment_for_new_items: other.default_environment_for_new_items || null,
    });
    setOther(saved as unknown as OtherSettings);
    setSavingOther(false);
    toasts.success("Settings saved");
  };

  const exportDiagnostics = async () => {
    setExportingDiagnostics(true);
    try {
      const report = await buildDiagnosticsReport();
      if (window.pos?.exportDiagnostics) {
        const result = await window.pos.exportDiagnostics(report);
        if (result.ok) toasts.success(result.path ? `Diagnostics saved to ${result.path}` : "Diagnostics exported");
        else toasts.error(result.message ?? "Could not export diagnostics");
        return;
      }
      // Browser build: download the report as a JSON file instead.
      const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `lusaka-pos-diagnostics-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
      link.click();
      URL.revokeObjectURL(url);
      toasts.success("Diagnostics downloaded");
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not export diagnostics");
    } finally {
      setExportingDiagnostics(false);
    }
  };

  // Restaurant-specific save/load functions. Every list is cached in Dexie and
  // edited through the outbox, so Settings works on a till with no network.
  const loadRestaurantData = async () => {
    const storeId = getActiveStoreId();
    if (!storeId) return;
    try {
      const [tg, kd, cr, mg, pm] = await Promise.all([
        refreshListRows(storeId, "restaurant_table_groups"),
        refreshListRows(storeId, "restaurant_kitchen_displays"),
        refreshListRows(storeId, "restaurant_courses"),
        refreshListRows(storeId, "restaurant_modifier_groups"),
        refreshListRows(storeId, "restaurant_payment_methods"),
      ]);
      setTableGroups(tg.map((g) => ({ id: g.id, name: String(g.name ?? ""), active: g.active !== false })));
      setKitchenDisplays(
        kd.map((d) => ({
          id: d.id,
          name: String(d.name ?? ""),
          ip: String(d.ip ?? ""),
          active: d.active !== false,
          courses: Array.isArray(d.courses) ? (d.courses as string[]) : [],
        })),
      );
      setCourses(cr.map((c) => ({ id: c.id, name: String(c.name ?? ""), prepTime: Number(c.prep_time) || 0 })));
      setModifierGroups(
        mg.map((g) => ({ id: g.id, name: String(g.name ?? ""), minQty: !!g.min_qty, maxQty: !!g.max_qty })),
      );
      setPaymentMethods(
        pm.map((p) => ({
          id: p.id,
          name: String(p.name ?? ""),
          type: Number(p.type) || 0,
          openDrawer: !!p.open_drawer,
          isDefault: !!p.is_default,
          active: p.active !== false,
        })),
      );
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
      const saved = await queueListSave(storeId, "restaurant_table_groups", {
        id: editingTableGroup?.id ?? null,
        name: tableGroupName,
        active: tableGroupActive,
      });
      const row = { id: saved.id, name: tableGroupName, active: tableGroupActive };
      if (editingTableGroup) setTableGroups(tableGroups.map((g) => (g.id === saved.id ? row : g)));
      else setTableGroups([...tableGroups, row]);
      toasts.success(editingTableGroup ? "Table group updated" : "Table group added");
      setTableGroupName(""); setTableGroupActive(true); setEditingTableGroup(null);
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to save table group"); }
    setSavingTableGroup(false);
  };

  const deleteTableGroup = async (id: string) => {
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    try {
      await queueListDelete(storeId, "restaurant_table_groups", id);
      setTableGroups(tableGroups.filter((g) => g.id !== id));
      toasts.success("Table group deleted");
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to delete table group"); }
  };

  const saveKitchenDisplay = async () => {
    if (!kitchenDisplayName.trim()) return;
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSavingKitchenDisplay(true);
    try {
      const saved = await queueListSave(storeId, "restaurant_kitchen_displays", {
        id: editingKitchenDisplay?.id ?? null,
        name: kitchenDisplayName,
        ip: kitchenDisplayIP,
        active: kitchenDisplayActive,
        courses: kitchenDisplayCourses,
      });
      const row = {
        id: saved.id,
        name: kitchenDisplayName,
        ip: kitchenDisplayIP,
        active: kitchenDisplayActive,
        courses: kitchenDisplayCourses,
      };
      if (editingKitchenDisplay) setKitchenDisplays(kitchenDisplays.map((d) => (d.id === saved.id ? row : d)));
      else setKitchenDisplays([...kitchenDisplays, row]);
      toasts.success(editingKitchenDisplay ? "Kitchen display updated" : "Kitchen display added");
      setKitchenDisplayName(""); setKitchenDisplayIP(""); setKitchenDisplayActive(true); setKitchenDisplayCourses([]); setEditingKitchenDisplay(null);
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to save kitchen display"); }
    setSavingKitchenDisplay(false);
  };

  const deleteKitchenDisplay = async (id: string) => {
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    try {
      await queueListDelete(storeId, "restaurant_kitchen_displays", id);
      setKitchenDisplays(kitchenDisplays.filter((d) => d.id !== id));
      toasts.success("Kitchen display deleted");
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to delete kitchen display"); }
  };

  const saveCourse = async () => {
    if (!courseName.trim()) return;
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSavingCourse(true);
    try {
      const saved = await queueListSave(storeId, "restaurant_courses", {
        id: editingCourse?.id ?? null,
        name: courseName,
        prep_time: coursePrepTime,
      });
      const row = { id: saved.id, name: courseName, prepTime: coursePrepTime };
      if (editingCourse) setCourses(courses.map((c) => (c.id === saved.id ? row : c)));
      else setCourses([...courses, row]);
      toasts.success(editingCourse ? "Course updated" : "Course added");
      setCourseName(""); setCoursePrepTime(0); setEditingCourse(null);
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to save course"); }
    setSavingCourse(false);
  };

  const deleteCourse = async (id: string) => {
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    try {
      await queueListDelete(storeId, "restaurant_courses", id);
      setCourses(courses.filter((c) => c.id !== id));
      toasts.success("Course deleted");
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to delete course"); }
  };

  const saveModifierGroup = async () => {
    if (!modifierGroupName.trim()) return;
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSavingModifierGroup(true);
    try {
      const saved = await queueListSave(storeId, "restaurant_modifier_groups", {
        id: editingModifierGroup?.id ?? null,
        name: modifierGroupName,
        min_qty: modifierGroupMinQty,
        max_qty: modifierGroupMaxQty,
      });
      const row = {
        id: saved.id,
        name: modifierGroupName,
        minQty: modifierGroupMinQty,
        maxQty: modifierGroupMaxQty,
      };
      if (editingModifierGroup) setModifierGroups(modifierGroups.map((g) => (g.id === saved.id ? row : g)));
      else setModifierGroups([...modifierGroups, row]);
      toasts.success(editingModifierGroup ? "Modifier group updated" : "Modifier group added");
      setModifierGroupName(""); setModifierGroupMinQty(false); setModifierGroupMaxQty(false); setEditingModifierGroup(null);
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to save modifier group"); }
    setSavingModifierGroup(false);
  };

  const deleteModifierGroup = async (id: string) => {
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    try {
      await queueListDelete(storeId, "restaurant_modifier_groups", id);
      setModifierGroups(modifierGroups.filter((g) => g.id !== id));
      toasts.success("Modifier group deleted");
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to delete modifier group"); }
  };

  const savePaymentMethod = async () => {
    if (!paymentMethodName.trim()) return;
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSavingPaymentMethod(true);
    try {
      const saved = await queueListSave(storeId, "restaurant_payment_methods", {
        id: editingPaymentMethod?.id ?? null,
        name: paymentMethodName,
        type: paymentMethodType,
        open_drawer: paymentMethodOpenDrawer,
        is_default: paymentMethodDefault,
        active: paymentMethodActive,
      });
      const row = {
        id: saved.id,
        name: paymentMethodName,
        type: paymentMethodType,
        openDrawer: paymentMethodOpenDrawer,
        isDefault: paymentMethodDefault,
        active: paymentMethodActive,
      };
      if (editingPaymentMethod) setPaymentMethods(paymentMethods.map((p) => (p.id === saved.id ? row : p)));
      else setPaymentMethods([...paymentMethods, row]);
      toasts.success(editingPaymentMethod ? "Payment method updated" : "Payment method added");
      setPaymentMethodName(""); setPaymentMethodType(0); setPaymentMethodOpenDrawer(false); setPaymentMethodDefault(false); setPaymentMethodActive(true); setEditingPaymentMethod(null);
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to save payment method"); }
    setSavingPaymentMethod(false);
  };

  const deletePaymentMethod = async (id: string) => {
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    try {
      await queueListDelete(storeId, "restaurant_payment_methods", id);
      setPaymentMethods(paymentMethods.filter((p) => p.id !== id));
      toasts.success("Payment method deleted");
    } catch (err) { toasts.error(err instanceof Error ? err.message : "Failed to delete payment method"); }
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
                <button className="btn-primary" onClick={() => setPrinter(defaultPrinterSettings())}>Add printer</button>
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

              {/* Current configuration summary */}
              {other && (
                <div className="rounded-xl border border-ink-200 bg-ink-50 p-4">
                  <h4 className="mb-2 font-semibold text-ink-900">Current Configuration</h4>
                  <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                    <div className="flex justify-between gap-4">
                      <dt className="text-ink-500">Sharing mode</dt>
                      <dd className="font-medium capitalize text-ink-900">{other.item_sharing_mode}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-ink-500">Default environment</dt>
                      <dd className="font-medium text-ink-900">
                        {other.default_environment_for_new_items
                          ? (BUILT_IN_ENVS as Record<string, { name: string }>)[other.default_environment_for_new_items]?.name
                            || other.default_environment_for_new_items
                          : "Active environment"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-ink-500">Built-in environments</dt>
                      <dd className="font-medium text-ink-900">{Object.keys(BUILT_IN_ENVS).length}</dd>
                    </div>
                  </dl>
                  <p className="mt-3 text-xs text-ink-400">
                    The mode is applied to new items immediately and to existing items after the next sync.
                  </p>
                </div>
              )}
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

            <div className="mt-5 rounded-xl border border-ink-200 bg-ink-50/60 p-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-ink-800">Diagnostics</p>
                  <p className="text-xs text-ink-500">
                    Bundles the app version, local data counts, the sync queue and the recent log into one file you can send to support.
                  </p>
                </div>
                <button className="btn-outline shrink-0" onClick={exportDiagnostics} disabled={exportingDiagnostics}>
                  {exportingDiagnostics ? <Spinner size={16} /> : null}Export diagnostics
                </button>
              </div>
            </div>
          </SectionCard>

          {/* Backup */}
          <SectionCard title="Backup" isOpen={open === "backup"} onToggle={() => setOpen(open === "backup" ? "" : "backup")}>
            <div className="space-y-3">
              <p className="text-sm text-ink-600">
                Download a complete copy of this till's data — sales, products, customers, payments, shifts and
                anything still waiting to sync. Keep it somewhere safe. Restoring replaces everything on this till.
              </p>
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary" onClick={() => void exportBackup()} disabled={backupBusy !== null}>
                  {backupBusy === "export" ? <Spinner size={16} /> : null} Download backup
                </button>
                <button className="btn-outline" onClick={() => void chooseBackup()} disabled={backupBusy !== null}>
                  Restore from backup
                </button>
              </div>
              <p className="text-xs text-ink-400">
                Do this before reinstalling or moving to a new PC. The file contains customer and payment data, so
                store it privately.
              </p>
            </div>
          </SectionCard>

          {/* Sync */}
          <SectionCard title="Sync" isOpen={open === "sync"} onToggle={() => setOpen(open === "sync" ? "" : "sync")}>
            <div className="space-y-3">
              <p className="text-sm text-ink-600">
                Sales and settings are queued on this till and uploaded when the connection is available. If another
                device changed the same record first, it waits here until you choose which version to keep.
              </p>
              {conflicts.length === 0 ? (
                <div className="rounded-xl border border-ink-200 bg-ink-50/60 p-3 text-sm text-ink-500">
                  No conflicts. Everything is merged.
                </div>
              ) : (
                conflicts.map((conflict) => (
                  <div key={conflict.id} className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <p className="text-sm font-semibold text-ink-800">
                          {conflict.entity} changed on another till
                        </p>
                        <p className="text-xs text-ink-600">{conflict.reason}</p>
                        <p className="mt-1 text-xs text-ink-400">
                          {new Date(conflict.created_at).toLocaleString()}
                        </p>
                      </div>
                      <div className="flex flex-shrink-0 gap-2">
                        <button
                          className="btn-outline text-xs"
                          disabled={resolvingConflict === conflict.id}
                          onClick={() => void resolveConflict(conflict, "server")}
                        >
                          Use server
                        </button>
                        <button
                          className="btn-primary text-xs"
                          disabled={resolvingConflict === conflict.id}
                          onClick={() => void resolveConflict(conflict, "local")}
                        >
                          Keep mine
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </SectionCard>

          {/* ZRA */}
          <SectionCard title="ZRA Smart Invoice" isOpen={open === "zra"} onToggle={() => setOpen(open === "zra" ? "" : "zra")}>
            {zra ? (
              <ZraSection zra={zra} setZra={setZra} toasts={toasts} onSave={saveZra} saving={savingZra} provider={zraProvider} setProvider={setZraProvider} onToggleEnabled={setZraEnabled} savingToggle={savingZraToggle} />
            ) : (
              <EmptyState title="No ZRA configuration" description="Add your TPIN and DigiTax API key to enable Smart Invoice fiscalisation." action={
                <button className="btn-primary" onClick={async () => {
                  const storeId = getActiveStoreId();
                  if (!storeId) { toasts.error("No active store"); return; }
                  try {
                    const saved = await saveConfigRow(storeId, "zra_config", {
                      id: null,
                      tpin: "", branch_id: "001", currency: "ZMW", environment: "production",
                      timeout: 30, digitax_environment: "production",
                    });
                    setZra(saved as unknown as ZraConfig);
                  } catch (err) {
                    toasts.error(err instanceof Error ? err.message : "Could not create config");
                  }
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

      <Modal
        open={!!restoreCandidate}
        onClose={() => { if (backupBusy !== "restore") setRestoreCandidate(null); }}
        title="Restore backup"
        size="sm"
      >
        {restoreCandidate && (
          <div className="space-y-3">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-ink-700">
              This replaces everything on this till with the backup. Sales made after the backup was taken will be
              lost.
            </div>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <div><dt className="text-ink-500">Backup date</dt><dd className="font-medium text-ink-800">{new Date(restoreCandidate.summary.exportedAt).toLocaleString()}</dd></div>
              <div><dt className="text-ink-500">Sales</dt><dd className="font-medium text-ink-800">{restoreCandidate.summary.invoices}</dd></div>
              <div><dt className="text-ink-500">Products</dt><dd className="font-medium text-ink-800">{restoreCandidate.summary.products}</dd></div>
              <div><dt className="text-ink-500">Customers</dt><dd className="font-medium text-ink-800">{restoreCandidate.summary.customers}</dd></div>
              <div><dt className="text-ink-500">Payments</dt><dd className="font-medium text-ink-800">{restoreCandidate.summary.payments}</dd></div>
              <div><dt className="text-ink-500">Pending uploads</dt><dd className="font-medium text-ink-800">{restoreCandidate.summary.pending}</dd></div>
            </dl>
            <div className="flex justify-end gap-2">
              <button className="btn-outline" onClick={() => setRestoreCandidate(null)} disabled={backupBusy === "restore"}>Cancel</button>
              <button className="btn-primary" onClick={() => void confirmRestore()} disabled={backupBusy === "restore"}>
                {backupBusy === "restore" ? <Spinner size={16} /> : null} Restore
              </button>
            </div>
          </div>
        )}
      </Modal>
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
        const storeId = getActiveStoreId();
        if (!storeId) { toasts.error("No active store"); return; }
        try {
          const saved = await saveConfigRow(storeId, "mobile_money_config", { id: null, environment: "production" });
          onCreate(saved as unknown as MmConfig);
        } catch (err) {
          toasts.error(err instanceof Error ? err.message : "Could not create config");
        }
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
      <input className="input" aria-label={label} type={secret ? "password" : "text"} value={value} placeholder={placeholder} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} />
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
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSaving(true);
    try {
      await queueLocationSave(storeId, {
        id: newId(),
        name: name.trim(),
        code: code.trim().toUpperCase(),
        address: address.trim() || null,
      });
      toasts.success("Location added");
      setName(""); setCode(""); setAddress(""); setAdding(false); onReload();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not add location");
    } finally {
      setSaving(false);
    }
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

type PrinterTab = "connection" | "layout" | "commands" | "kitchen" | "display" | "margins";

const PRINTER_TABS: { id: PrinterTab; label: string }[] = [
  { id: "connection", label: "Connection" },
  { id: "layout", label: "Layout" },
  { id: "commands", label: "ESC/POS" },
  { id: "kitchen", label: "Kitchen" },
  { id: "display", label: "Display" },
  { id: "margins", label: "Margins" },
];

function PrinterCheck({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2.5 rounded-lg border border-ink-200 bg-white px-3 py-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500"
      />
      <span className="min-w-0">
        <span className="block text-sm text-ink-700">{label}</span>
        {hint && <span className="mt-0.5 block text-[11px] leading-snug text-ink-400">{hint}</span>}
      </span>
    </label>
  );
}

function PrinterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <span className="label">{label}</span>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </div>
  );
}

function PrinterNumber({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <span className="label">{label}</span>
      <input
        className="input"
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value) || 0)}
      />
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
  const [tab, setTab] = useState<PrinterTab>("connection");
  const [testing, setTesting] = useState(false);
  const [printingTest, setPrintingTest] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; detail?: string } | null>(null);
  const [queues, setQueues] = useState<DesktopPrinterInfo[]>([]);

  const btSupported = isBluetoothSupported();
  const usbSupported = isWebUSBSupported();
  const rawSupported = isDesktopRawSupported();

  // Desktop USB printing goes through the Windows spooler, so the picker lists
  // real installed print queues instead of asking for a device name.
  useEffect(() => {
    if (!rawSupported) return;
    let cancelled = false;
    void listDesktopPrinters().then((printers) => {
      if (!cancelled) setQueues(printers);
    });
    return () => {
      cancelled = true;
    };
  }, [rawSupported]);

  function patch(part: Partial<PrinterSettings>) {
    setPrinter({ ...printer, ...part });
  }

  function setConnectionType(value: string) {
    const connType = value === "usb" ? 0 : value === "network" ? 1 : value === "bluetooth" ? 2 : 3;
    patch({ connection_type: value, conn_type: connType });
  }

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
    if (result.ok) toasts.success(result.message);
    else toasts.error(result.message);
    if (result.deviceId || result.deviceName) {
      patch({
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
      patch({ connection_type: "bluetooth", conn_type: 2, bluetooth_device_id: result.id, bluetooth_device_name: result.name });
      toasts.success(`Paired with ${result.name}. Save the printer to remember it.`);
    } else if (result && "error" in result) {
      toasts.error(result.error);
    } else {
      toasts.error("Bluetooth pairing failed — no device selected");
    }
    setPairing(false);
  }

  return (
    <div className="space-y-4">
      {/* Tab bar */}
      <div className="flex flex-wrap gap-1 rounded-xl bg-ink-100 p-1">
        {PRINTER_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              tab === t.id
                ? "bg-white text-ink-900 shadow-sm"
                : "text-ink-500 hover:bg-white/60 hover:text-ink-700"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "connection" && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <PrinterSelect
              label="Connection type"
              value={printer.connection_type}
              onChange={setConnectionType}
              options={[
                { value: "usb", label: "USB" },
                { value: "network", label: "Network (LAN)" },
                { value: "bluetooth", label: "Bluetooth" },
                { value: "none", label: "None" },
              ]}
            />
            <Field label="Printer name" value={printer.printer_name} onChange={(v) => patch({ printer_name: v })} placeholder="e.g. Front counter" />
            <Field label="Model" value={printer.model} onChange={(v) => patch({ model: v })} placeholder="TM-T88V, T20II, T82II…" />
            <PrinterSelect
              label="Print job type"
              value={String(printer.print_type)}
              onChange={(v) => patch({ print_type: Number(v) })}
              options={[
                { value: "1", label: "Receipt" },
                { value: "2", label: "Kitchen ticket" },
                { value: "3", label: "Label" },
              ]}
            />
            <PrinterSelect
              label="Paper width (mm)"
              value={String(printer.paper_width)}
              onChange={(v) => patch({ paper_width: Number(v) })}
              options={[
                { value: "58", label: "58mm" },
                { value: "80", label: "80mm" },
              ]}
            />
            <PrinterNumber label="Paper height (mm, 0 = continuous)" value={printer.paper_height} min={0} onChange={(v) => patch({ paper_height: v })} />
          </div>

          {printer.connection_type === "network" && (
            <div className="grid grid-cols-1 gap-3 rounded-lg border border-ink-200 bg-ink-50 p-3 sm:grid-cols-2">
              <Field label="IP address" value={printer.ip_address} onChange={(v) => patch({ ip_address: v })} placeholder="192.168.1.50" />
              <PrinterNumber label="Port" value={printer.port} min={1} max={65535} onChange={(v) => patch({ port: v || 9100 })} />
              <Field label="Hosting IP (cloud print)" value={printer.hosting_ip} onChange={(v) => patch({ hosting_ip: v })} />
              <Field label="Service name" value={printer.service_name} onChange={(v) => patch({ service_name: v })} />
            </div>
          )}

          {printer.connection_type === "usb" && (
            <div className="space-y-3 rounded-lg border border-ink-200 bg-ink-50 p-3">
              {rawSupported ? (
                <>
                  <PrinterSelect
                    label="Windows printer queue"
                    value={printer.printer_name}
                    onChange={(v) => patch({ printer_name: v, usb_name: v })}
                    options={[
                      { value: "", label: queues.length === 0 ? "No printers installed" : "Select a printer…" },
                      ...queues.map((q) => ({ value: q.name, label: `${q.displayName}${q.isDefault ? " (default)" : ""}` })),
                    ]}
                  />
                  <p className="text-xs text-ink-500">
                    Raw ESC/POS is sent straight to the queue, so paper cuts, drawer kicks and beeps work.
                  </p>
                </>
              ) : (
                <Field label="USB device name" value={printer.usb_name} onChange={(v) => patch({ usb_name: v })} placeholder="Auto-detected on connect" />
              )}
              {!usbSupported && !rawSupported && (
                <p className="text-xs text-amber-700">
                  WebUSB is not available in this browser. Use Chrome or Edge on desktop, or switch to Bluetooth or Network.
                </p>
              )}
            </div>
          )}

          {printer.connection_type === "bluetooth" && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-blue-900">Bluetooth printer</p>
                  {printer.bluetooth_device_name ? (
                    <p className="mt-0.5 text-xs text-blue-700">Paired: <span className="font-medium">{printer.bluetooth_device_name}</span></p>
                  ) : (
                    <p className="mt-0.5 text-xs text-blue-600">No device paired yet. Pair a nearby BLE ESC/POS printer.</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handlePairBluetooth}
                  disabled={pairing || !btSupported}
                  className="btn flex-shrink-0 border border-blue-300 bg-white px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                >
                  {pairing ? <Spinner size={14} /> : null}
                  {printer.bluetooth_device_name ? "Re-pair" : "Pair device"}
                </button>
              </div>
              <div className="mt-3">
                <Field label="Bluetooth device name" value={printer.bt_name} onChange={(v) => patch({ bt_name: v })} />
              </div>
              <p className="mt-2 text-xs text-blue-700/80">
                BLE ESC/POS only. Bluetooth Classic (SPP) printers cannot be reached by a browser — use the Android print dialog instead.
              </p>
              {!btSupported && (
                <p className="mt-2 text-xs text-amber-700">Web Bluetooth is not supported here. Use Chrome or Edge on desktop/Android.</p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <PrinterCheck label="Enable this printer" hint="Disabled printers are skipped when printing." checked={printer.enable} onChange={(v) => patch({ enable: v })} />
            <PrinterCheck label="Auto-print after each sale" hint="Send the receipt as soon as a sale completes." checked={printer.auto_print} onChange={(v) => patch({ auto_print: v })} />
          </div>

          {/* Diagnostics */}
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
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testing || printer.connection_type === "none"}
                className="btn border border-ink-200 bg-white px-3 py-1.5 text-xs font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50"
              >
                {testing ? <><Spinner size={14} /> Testing…</> : "Test connection"}
              </button>
              <button
                type="button"
                onClick={handlePrintTest}
                disabled={printingTest || printer.connection_type === "none"}
                className="btn-primary px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              >
                {printingTest ? <><Spinner size={14} /> Printing…</> : "Print test receipt"}
              </button>
            </div>
            {printer.connection_type === "network" && (
              <p className="mt-2 text-[11px] text-ink-500">
                Network printers are sent directly to the printer over TCP. Use <span className="font-medium">Print test receipt</span> to verify the queue.
              </p>
            )}
            {testResult && (
              <div className={`mt-2 rounded-md p-2 text-xs ${testResult.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
                <p className="font-medium">{testResult.ok ? "Connection successful" : "Connection failed"}</p>
                <p className="mt-0.5">{testResult.message}</p>
                {testResult.detail && <p className="mt-0.5 text-ink-500">{testResult.detail}</p>}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "layout" && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <PrinterSelect
              label="Font size"
              value={printer.font_size}
              onChange={(v) => patch({ font_size: v })}
              options={[
                { value: "small", label: "Small" },
                { value: "medium", label: "Medium" },
                { value: "large", label: "Large" },
              ]}
            />
            <PrinterSelect
              label="Header alignment"
              value={printer.header_alignment}
              onChange={(v) => patch({ header_alignment: v })}
              options={[
                { value: "left", label: "Left" },
                { value: "center", label: "Center" },
                { value: "right", label: "Right" },
              ]}
            />
            <PrinterSelect
              label="Line spacing"
              value={printer.line_spacing}
              onChange={(v) => patch({ line_spacing: v })}
              options={[
                { value: "compact", label: "Compact" },
                { value: "normal", label: "Normal" },
                { value: "spacious", label: "Spacious" },
              ]}
            />
            <PrinterNumber label="Font size (dots)" value={printer.font_size_wn} min={8} max={48} onChange={(v) => patch({ font_size_wn: v })} />
            <PrinterSelect
              label="Label format"
              value={String(printer.label_format)}
              onChange={(v) => patch({ label_format: Number(v) })}
              options={[
                { value: "0", label: "Receipt" },
                { value: "1", label: "Label" },
                { value: "2", label: "Shelf label" },
              ]}
            />
            <PrinterSelect
              label="Language"
              value={printer.lang}
              onChange={(v) => patch({ lang: v })}
              options={[
                { value: "0", label: "English" },
                { value: "1", label: "French" },
                { value: "2", label: "Portuguese" },
                { value: "3", label: "Chinese" },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 gap-3">
            <Field label="Header text (above company name)" value={printer.header_text} onChange={(v) => patch({ header_text: v })} full />
            <Field label="Receipt header" value={printer.header} onChange={(v) => patch({ header: v })} full />
            <Field label="Receipt footer" value={printer.footer_text} onChange={(v) => patch({ footer: v })} full />
            <Field label="Logo file name" value={printer.logo_name} onChange={(v) => patch({ logo_name: v })} placeholder="logo.png" />
            <Field label="Bottom image file name" value={printer.bottom_image_name} onChange={(v) => patch({ bottom_image_name: v })} placeholder="footer.png" />
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <PrinterCheck label="Show company logo" checked={printer.show_logo} onChange={(v) => patch({ show_logo: v })} />
            <PrinterCheck label="Print logo as raster image" hint="Slower but works on printers without native logo support." checked={printer.is_raster_image} onChange={(v) => patch({ is_raster_image: v })} />
          </div>
        </div>
      )}

      {tab === "commands" && (
        <div className="space-y-3">
          <p className="text-xs text-ink-500">
            Raw ESC/POS commands sent to the printer. Values are comma-separated hex bytes, exactly as used by the WnO printer engine.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Initialization" value={printer.comm_initial} onChange={(v) => patch({ comm_initial: v })} placeholder="1b,40" />
            <Field label="Title size" value={printer.comm_title_size} onChange={(v) => patch({ comm_title_size: v })} placeholder="1b,21,00" />
            <Field label="Cut paper" value={printer.comm_cut} onChange={(v) => patch({ comm_cut: v })} placeholder="1d,56,00" />
            <Field label="Drawer kick" value={printer.comm_drawer} onChange={(v) => patch({ comm_drawer: v })} placeholder="1b,70,00,19,fa" />
            <Field label="Beep" value={printer.comm_beep} onChange={(v) => patch({ comm_beep: v })} placeholder="1b,42,03,03" />
            <PrinterNumber label="Copies per job" value={printer.print_num} min={1} max={10} onChange={(v) => patch({ print_num: v || 1 })} />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <PrinterCheck label="Cut paper after printing" checked={printer.cut_paper} onChange={(v) => patch({ cut_paper: v })} />
            <PrinterCheck label="Open cash drawer after cash sale" checked={printer.open_drawer} onChange={(v) => patch({ open_drawer: v })} />
            <PrinterCheck label="Beep before printing" checked={printer.beep_on_print} onChange={(v) => patch({ beep_on_print: v })} />
            <PrinterCheck label="Enable printer beep" checked={printer.enable_beep} onChange={(v) => patch({ enable_beep: v })} />
            <PrinterCheck label="Enable cash drawer" checked={printer.enable_drawer} onChange={(v) => patch({ enable_drawer: v })} />
            <PrinterCheck label="Print items separately" hint="Print each line as its own ticket." checked={printer.print_separate} onChange={(v) => patch({ print_separate: v })} />
          </div>
        </div>
      )}

      {tab === "kitchen" && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Kitchen printer queue" value={printer.kitchen_printer_name} onChange={(v) => patch({ kitchen_printer_name: v })} placeholder="Windows print queue name" />
            <PrinterNumber label="Kitchen copies" value={printer.copies} min={1} max={10} onChange={(v) => patch({ copies: v || 1 })} />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <PrinterCheck label="Auto-print kitchen ticket on order send" checked={printer.kitchen_auto_print} onChange={(v) => patch({ kitchen_auto_print: v })} />
            <PrinterCheck label="Show table name" checked={printer.display_table_name} onChange={(v) => patch({ display_table_name: v })} />
            <PrinterCheck label="Show guest number" checked={printer.display_guest_number} onChange={(v) => patch({ display_guest_number: v })} />
            <PrinterCheck label="Show both item and kitchen names" checked={printer.display_both_names} onChange={(v) => patch({ display_both_names: v })} />
            <PrinterCheck label="Show category name" checked={printer.display_category_name} onChange={(v) => patch({ display_category_name: v })} />
            <PrinterCheck label="Show cancelled items" checked={printer.show_cancel_item} onChange={(v) => patch({ show_cancel_item: v })} />
            <PrinterCheck label="Show zero-price items" checked={printer.display_item_zero_price} onChange={(v) => patch({ display_item_zero_price: v })} />
            <PrinterCheck label="Show customer info" checked={printer.display_customer_info} onChange={(v) => patch({ display_customer_info: v })} />
          </div>
        </div>
      )}

      {tab === "display" && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <PrinterCheck label="Company name" checked={printer.show_company_name} onChange={(v) => patch({ show_company_name: v })} />
            <PrinterCheck label="Company address" checked={printer.show_company_address} onChange={(v) => patch({ show_company_address: v })} />
            <PrinterCheck label="Company TIN" checked={printer.show_company_tin} onChange={(v) => patch({ show_company_tin: v })} />
            <PrinterCheck label="Company phone" checked={printer.show_company_phone} onChange={(v) => patch({ show_company_phone: v })} />
            <PrinterCheck label="Company logo" checked={printer.show_company_logo} onChange={(v) => patch({ show_company_logo: v })} />
            <PrinterCheck label="Customer name" checked={printer.show_customer_name} onChange={(v) => patch({ show_customer_name: v })} />
            <PrinterCheck label="Payment method" checked={printer.show_payment_method} onChange={(v) => patch({ show_payment_method: v })} />
            <PrinterCheck label="Change given" checked={printer.show_change} onChange={(v) => patch({ show_change: v })} />
            <PrinterCheck label="Receipt number" checked={printer.show_receipt_number} onChange={(v) => patch({ show_receipt_number: v })} />
            <PrinterCheck label="Date & time" checked={printer.show_datetime} onChange={(v) => patch({ show_datetime: v })} />
            <PrinterCheck label="Tax breakdown" checked={printer.show_tax_breakdown} onChange={(v) => patch({ show_tax_breakdown: v })} />
            <PrinterCheck label="Cashier name" checked={printer.show_cashier_name} onChange={(v) => patch({ show_cashier_name: v })} />
            <PrinterCheck label="Barcode / QR" checked={printer.show_barcode} onChange={(v) => patch({ show_barcode: v })} />
          </div>
          <div className="border-t border-ink-200 pt-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-500">Order fields</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <PrinterCheck label="Staff name" checked={printer.display_staff_name} onChange={(v) => patch({ display_staff_name: v })} />
              <PrinterCheck label="Order number" checked={printer.display_order_number} onChange={(v) => patch({ display_order_number: v })} />
              <PrinterCheck label="Invoice number" checked={printer.display_invoice_number} onChange={(v) => patch({ display_invoice_number: v })} />
              <PrinterCheck label="Order time" checked={printer.display_order_time} onChange={(v) => patch({ display_order_time: v })} />
              <PrinterCheck label="Tax number" checked={printer.display_tax_number} onChange={(v) => patch({ display_tax_number: v })} />
              <PrinterCheck label="Tip guide" checked={printer.enable_tip_guide} onChange={(v) => patch({ enable_tip_guide: v })} />
            </div>
          </div>
        </div>
      )}

      {tab === "margins" && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <PrinterNumber label="Top (mm)" value={printer.margin_top} min={0} max={50} onChange={(v) => patch({ margin_top: v })} />
            <PrinterNumber label="Bottom (mm)" value={printer.margin_bottom} min={0} max={50} onChange={(v) => patch({ margin_bottom: v })} />
            <PrinterNumber label="Left (mm)" value={printer.margin_left} min={0} max={50} onChange={(v) => patch({ margin_left: v })} />
            <PrinterNumber label="Right (mm)" value={printer.margin_right} min={0} max={50} onChange={(v) => patch({ margin_right: v })} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <PrinterNumber label="Legacy side margin (mm)" value={printer.margin} min={0} max={10} onChange={(v) => patch({ margin: v })} />
            <Field label="POS device ID" value={printer.pos_device_id} onChange={(v) => patch({ pos_device_id: v })} placeholder="Optional terminal identifier" />
          </div>
          <p className="text-xs text-ink-500">
            Margins are applied as blank feed lines around the receipt. Set 0 to use the printer's default.
          </p>
        </div>
      )}

      <div className="flex items-center justify-between border-t border-ink-200 pt-3">
        <p className="text-[11px] text-ink-400">
          {printer.connection_type === "none" ? "No printer selected" : `${printer.connection_type.toUpperCase()} · ${printer.paper_width}mm`}
        </p>
        <button className="btn-primary" onClick={onSave} disabled={saving}>
          {saving ? <Spinner size={16} /> : null}Save printer
        </button>
      </div>
    </div>
  );
}

