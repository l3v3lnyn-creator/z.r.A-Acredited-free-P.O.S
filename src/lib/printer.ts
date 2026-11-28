import type { PrinterSettings } from "./types";
import { supabase } from "./supabase";
import { formatDate, formatMoney } from "./money";
import { getActiveStoreId } from "./activeStore";
import { cacheConfig, readCachedConfig, settingsOffline } from "./repo/settings";
import type { DesktopPrinterInfo } from "../types/desktop";

export type { DesktopPrinterInfo } from "../types/desktop";

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  detail?: string;
  deviceId?: string;
  deviceName?: string;
  /** The receipt can still be sent through the browser/Android print dialog. */
  fallbackAvailable?: boolean;
}

export interface ReceiptPrintLine {
  description: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  vat?: string;
}

export interface ReceiptPrintData {
  invoiceId: string;
  lines: ReceiptPrintLine[];
  subtotal: number;
  taxable: number;
  tax: number;
  total: number;
  paymentMethod: string;
  tendered: number;
  change: number;
  tpin: string;
  rcptNo: number | null;
  /** Device-scoped receipt number used when ZRA is off / offline. */
  localReceiptNo?: string | null;
  /** Outstanding amount for a credit sale. */
  balanceDue?: number;
  /** True when the sale is stored locally and still waiting to sync. */
  syncPending?: boolean;
  sdcId: string | null;
  mrcNo: string | null;
  intrlData: string | null;
  rcptSign: string | null;
  resultDt: string | null;
  fiscalised: boolean;
  zraEnabled?: boolean;
  createdAt: string;
  receiptUrl?: string | null;
  serialNumber?: string | null;
  salesTaxSummary?: { tax_rate: string; tax_amount: number; taxable_amount: number }[] | null;
  saleNumber?: string | null;
  brandName?: string;
  footerText?: string;
  companyAddress?: string;
  companyPhone?: string;
  cashierName?: string;
  customerName?: string;
}

export function defaultPrinterSettings(): PrinterSettings {
  return {
    id: "",
    connection_type: "none",
    printer_name: "",
    paper_width: 80,
    ip_address: "",
    port: 9100,
    copies: 1,
    footer_text: "",
    auto_print: false,
    font_size: "medium",
    show_logo: false,
    show_cashier_name: true,
    show_tax_breakdown: true,
    show_barcode: false,
    header_alignment: "center",
    line_spacing: "normal",
    margin: 0,
    show_company_name: true,
    show_company_address: true,
    show_company_tin: true,
    show_company_phone: false,
    show_customer_name: true,
    show_payment_method: true,
    show_change: true,
    show_receipt_number: true,
    show_datetime: true,
    bluetooth_device_id: null,
    bluetooth_device_name: null,
    last_tested_at: null,
    last_test_result: null,
    header_text: "",
    beep_on_print: false,
    open_drawer: false,
    cut_paper: true,
    kitchen_printer_name: "",
    kitchen_auto_print: false,
    created_at: "",
    updated_at: "",
  };
}

// ---------------------------------------------------------------------------
// Web Bluetooth types (minimal, avoids needing DOM lib augmentation)
// ---------------------------------------------------------------------------

interface BluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: BluetoothRemoteGATTServerLike;
  addEventListener?: (type: string, listener: () => void) => void;
}

interface BluetoothRemoteGATTCharacteristicLike {
  uuid: string;
  properties?: {
    write?: boolean;
    writeWithoutResponse?: boolean;
    read?: boolean;
    notify?: boolean;
  };
  writeValue: (data: BufferSource) => Promise<void>;
  writeValueWithResponse?: (data: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
}

interface BluetoothRemoteGATTServiceLike {
  uuid: string;
  getCharacteristic?: (uuid: string) => Promise<BluetoothRemoteGATTCharacteristicLike>;
  getCharacteristics?: () => Promise<BluetoothRemoteGATTCharacteristicLike[]>;
}

interface BluetoothRemoteGATTServerLike {
  connected: boolean;
  connect: () => Promise<BluetoothRemoteGATTServerLike>;
  disconnect: () => void;
  getPrimaryService: (uuid: string) => Promise<BluetoothRemoteGATTServiceLike>;
  getPrimaryServices: () => Promise<BluetoothRemoteGATTServiceLike[]>;
}

interface RequestDeviceOptions {
  filters?: Array<{ namePrefix?: string; services?: string[] }>;
  optionalServices?: string[];
  acceptAllDevices?: boolean;
}

interface BluetoothNavLike {
  getAvailability?: () => Promise<boolean>;
  requestDevice: (opts: RequestDeviceOptions) => Promise<BluetoothDeviceLike>;
  getDevices?: () => Promise<BluetoothDeviceLike[]>;
}

/**
 * BLE printer services. Web Bluetooth will only expose services listed in
 * optionalServices, so this list deliberately covers the common ESC/POS
 * modules (Epson/Star, ISSC, Xprinter, Goojprt, etc.).
 */
const PRINTER_SERVICE_UUIDS = [
  "000018f0-0000-1000-8000-00805f9b34fb",
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "0000ffe5-0000-1000-8000-00805f9b34fb",
  "0000ff10-0000-1000-8000-00805f9b34fb",
  "0000fff0-0000-1000-8000-00805f9b34fb",
  "0000fee7-0000-1000-8000-00805f9b34fb",
  "49535343-fe7d-4ae5-8fa9-9fafd205745a",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
];

/** Known writable characteristics, ranked first when discovering services. */
const PRINTER_CHARACTERISTIC_UUIDS = new Set([
  "00002af1-0000-1000-8000-00805f9b34fb",
  "0000ff01-0000-1000-8000-00805f9b34fb",
  "0000ff02-0000-1000-8000-00805f9b34fb",
  "0000ffe1-0000-1000-8000-00805f9b34fb",
  "0000ffe9-0000-1000-8000-00805f9b34fb",
  "0000ff11-0000-1000-8000-00805f9b34fb",
  "0000fff2-0000-1000-8000-00805f9b34fb",
  "49535343-8841-43f4-a8d4-ecbe34729bb3",
  "49535343-ac8b-4a3a-8d4a-ecbe34729bb3",
  "bef8d6c9-9c21-4c9e-b632-bd58c1009f9f",
]);

const BT_DEVICE_ID_KEY = "pos.bluetooth.deviceId";
const BT_DEVICE_NAME_KEY = "pos.bluetooth.deviceName";

class BluetoothPrinterError extends Error {
  detail?: string;

  constructor(message: string, detail?: string) {
    super(message);
    this.name = "BluetoothPrinterError";
    this.detail = detail;
  }
}

function getBluetoothNav(): BluetoothNavLike | null {
  if (typeof navigator === "undefined" || !("bluetooth" in navigator)) return null;
  return (navigator as unknown as { bluetooth: BluetoothNavLike }).bluetooth;
}

function hasBluetoothAPI(): boolean {
  return getBluetoothNav() !== null;
}

function normalizeUuid(uuid: string): string {
  return uuid.trim().toLowerCase();
}

async function checkBluetoothAvailable(): Promise<{ ok: boolean; message?: string; detail?: string }> {
  const bt = getBluetoothNav();
  if (!bt) {
    return {
      ok: false,
      message: "Web Bluetooth is not available in this browser.",
      detail: "Use Chrome or Edge on Android (or Chrome/Edge on desktop). iOS Safari does not support Web Bluetooth.",
    };
  }

  if (typeof window !== "undefined" && !window.isSecureContext) {
    return {
      ok: false,
      message: "Bluetooth printing requires a secure connection.",
      detail: "Open the app over HTTPS (or localhost) so the browser can allow Bluetooth access.",
    };
  }

  if (typeof bt.getAvailability === "function") {
    try {
      const available = await bt.getAvailability();
      if (!available) {
        return {
          ok: false,
          message: "Bluetooth is turned off or unavailable on this device.",
          detail: "Turn Bluetooth on, then try again. Some devices also need location permission before Bluetooth scanning works.",
        };
      }
    } catch {
      // getAvailability is optional; continue and let requestDevice report the
      // real error if Bluetooth is unavailable.
    }
  }

  return { ok: true };
}

function describeBluetoothError(err: unknown): string {
  if (err instanceof DOMException) {
    switch (err.name) {
      case "NotFoundError":
        return "No printer was selected, or no compatible printer was found nearby. Make sure the printer is powered on, in pairing mode, and within range.";
      case "SecurityError":
        return "Bluetooth access was blocked. Check that the page is served over HTTPS and that Bluetooth permission is allowed for this site.";
      case "NotAllowedError":
        return "Bluetooth permission was denied. Allow Bluetooth access for this site in the browser settings, then try again.";
      case "AbortError":
        return "The Bluetooth device picker was closed before a printer was selected.";
      case "NetworkError":
        return "The printer connection was lost. Keep the printer close to the device, switch it off and on, then try again.";
      case "InvalidStateError":
        return "The Bluetooth adapter is not ready. Turn Bluetooth off and on, then try again.";
      default:
        return `${err.name}: ${err.message}`;
    }
  }
  if (err instanceof BluetoothPrinterError) return err.message;
  return err instanceof Error ? err.message : String(err);
}

function describeBluetoothDetail(err: unknown): string | undefined {
  if (err instanceof BluetoothPrinterError) return err.detail;
  if (err instanceof DOMException && err.name === "NotFoundError") {
    return "If your printer is a Bluetooth Classic (SPP) model, it will not appear in Web Bluetooth. Use a BLE printer or print through the Android print dialog / the printer manufacturer's app.";
  }
  return undefined;
}

async function findRememberedDevice(printer?: PrinterSettings | null): Promise<BluetoothDeviceLike | null> {
  const bt = getBluetoothNav();
  if (!bt?.getDevices) return null;

  const savedId = printer?.bluetooth_device_id || safeStorageGet(BT_DEVICE_ID_KEY);
  const savedName = printer?.bluetooth_device_name || safeStorageGet(BT_DEVICE_NAME_KEY);
  if (!savedId && !savedName) return null;

  try {
    const devices = await bt.getDevices();
    return devices.find((d) => (savedId && d.id === savedId) || (savedName && d.name === savedName)) ?? null;
  } catch {
    return null;
  }
}

async function requestBluetoothDevice(): Promise<BluetoothDeviceLike> {
  const bt = getBluetoothNav();
  if (!bt) throw new BluetoothPrinterError("Web Bluetooth is not available in this browser.");

  try {
    // One picker with every allowed service is much friendlier than trying a
    // series of name filters, and it avoids multiple permission prompts.
    return await bt.requestDevice({
      acceptAllDevices: true,
      optionalServices: PRINTER_SERVICE_UUIDS,
    });
  } catch (err) {
    throw new BluetoothPrinterError(describeBluetoothError(err), describeBluetoothDetail(err));
  }
}

function safeStorageGet(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {
    // Storage can be disabled in private browsing. Printing still works.
  }
}

function rememberBluetoothDevice(device: BluetoothDeviceLike): void {
  safeStorageSet(BT_DEVICE_ID_KEY, device.id);
  if (device.name) safeStorageSet(BT_DEVICE_NAME_KEY, device.name);
}

async function resolveBluetoothDevice(printer?: PrinterSettings | null): Promise<BluetoothDeviceLike> {
  const remembered = await findRememberedDevice(printer);
  if (remembered) {
    rememberBluetoothDevice(remembered);
    return remembered;
  }

  const device = await requestBluetoothDevice();
  rememberBluetoothDevice(device);
  return device;
}

async function getDeviceServices(server: BluetoothRemoteGATTServerLike): Promise<BluetoothRemoteGATTServiceLike[]> {
  const found: BluetoothRemoteGATTServiceLike[] = [];
  const seen = new Set<string>();

  try {
    const services = await server.getPrimaryServices();
    for (const service of services) {
      const uuid = normalizeUuid(service.uuid);
      if (!seen.has(uuid)) {
        seen.add(uuid);
        found.push(service);
      }
    }
  } catch {
    // Some implementations only expose known services through
    // getPrimaryService(). Fall through to that path.
  }

  for (const uuid of PRINTER_SERVICE_UUIDS) {
    if (seen.has(uuid)) continue;
    try {
      const service = await server.getPrimaryService(uuid);
      seen.add(uuid);
      found.push(service);
    } catch {
      // Service not present on this printer.
    }
  }

  return found;
}

async function getServiceCharacteristics(service: BluetoothRemoteGATTServiceLike): Promise<BluetoothRemoteGATTCharacteristicLike[]> {
  if (typeof service.getCharacteristics === "function") {
    try {
      return await service.getCharacteristics();
    } catch {
      // Fall back to the known UUID list below.
    }
  }

  const chars: BluetoothRemoteGATTCharacteristicLike[] = [];
  for (const uuid of PRINTER_CHARACTERISTIC_UUIDS) {
    try {
      if (service.getCharacteristic) {
        chars.push(await service.getCharacteristic(uuid));
      }
    } catch {
      // Characteristic not present.
    }
  }
  return chars;
}

function characteristicScore(
  service: BluetoothRemoteGATTServiceLike,
  characteristic: BluetoothRemoteGATTCharacteristicLike,
): number {
  const properties = characteristic.properties ?? {};
  if (!properties.write && !properties.writeWithoutResponse) return -1;

  let score = 0;
  if (PRINTER_CHARACTERISTIC_UUIDS.has(normalizeUuid(characteristic.uuid))) score += 100;
  if (PRINTER_SERVICE_UUIDS.includes(normalizeUuid(service.uuid))) score += 25;
  if (properties.write) score += 10;
  if (properties.writeWithoutResponse) score += 5;
  return score;
}

async function findWritableCharacteristic(
  server: BluetoothRemoteGATTServerLike,
): Promise<BluetoothRemoteGATTCharacteristicLike | null> {
  const services = await getDeviceServices(server);
  let best: BluetoothRemoteGATTCharacteristicLike | null = null;
  let bestScore = 0;

  for (const service of services) {
    const chars = await getServiceCharacteristics(service);
    for (const characteristic of chars) {
      const score = characteristicScore(service, characteristic);
      if (score > bestScore) {
        best = characteristic;
        bestScore = score;
      }
    }
  }

  return best;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function writeCharacteristicData(
  characteristic: BluetoothRemoteGATTCharacteristicLike,
  data: Uint8Array,
): Promise<void> {
  const properties = characteristic.properties ?? {};
  const useWithoutResponse = !!properties.writeWithoutResponse && !properties.write;

  // BLE's default ATT payload is 20 bytes. Chunking is slower than a large
  // write, but it works with the widest range of inexpensive printers.
  const chunkSize = 20;
  for (let offset = 0; offset < data.length; offset += chunkSize) {
    const chunk = data.slice(offset, Math.min(offset + chunkSize, data.length));

    if (useWithoutResponse && typeof characteristic.writeValueWithoutResponse === "function") {
      await characteristic.writeValueWithoutResponse(chunk);
      await sleep(25);
    } else if (typeof characteristic.writeValueWithResponse === "function") {
      try {
        await characteristic.writeValueWithResponse(chunk);
      } catch {
        // A few printers advertise write-with-response but only accept the
        // default write method. writeValue() chooses a supported method.
        await characteristic.writeValue(chunk);
      }
      await sleep(8);
    } else {
      await characteristic.writeValue(chunk);
      await sleep(20);
    }
  }
}

let bluetoothQueue: Promise<void> = Promise.resolve();

function withBluetoothLock<T>(task: () => Promise<T>): Promise<T> {
  const run = bluetoothQueue.then(task, task);
  bluetoothQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function loadPrinterSettings(): Promise<PrinterSettings | null> {
  const storeId = getActiveStoreId();
  if (!storeId) return null;

  // Cache-first so receipt printing keeps its settings when offline.
  const cached = await readCachedConfig<PrinterSettings>(storeId, "printer_settings");
  if (settingsOffline()) return cached;

  try {
    const { data, error } = await supabase
      .from("printer_settings")
      .select("*")
      .eq("store_id", storeId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) return cached;
    if (data) {
      await cacheConfig(storeId, "printer_settings", data);
      return data as PrinterSettings;
    }
    return cached;
  } catch {
    return cached;
  }
}

// ---------------------------------------------------------------------------
// Desktop raw ESC/POS transport
// ---------------------------------------------------------------------------
//
// The desktop shell can write raw ESC/POS bytes straight to a LAN printer
// (TCP 9100) or to a Windows print queue (RAW datatype). That is the same
// transport the WnO POS driver layer uses, and it is what makes thermal
// receipt printing work without going through the system print dialog.

function desktopBridge() {
  return typeof window !== "undefined" ? window.pos : undefined;
}

export function isDesktopRawSupported(): boolean {
  return Boolean(desktopBridge()?.printRaw);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

/** Installed Windows print queues, for the USB printer picker. */
export async function listDesktopPrinters(): Promise<DesktopPrinterInfo[]> {
  const bridge = desktopBridge();
  if (!bridge?.listPrinters) return [];
  try {
    return await bridge.listPrinters();
  } catch {
    return [];
  }
}

async function printViaDesktopRaw(
  printer: PrinterSettings,
  label: string,
  bytes: Uint8Array,
): Promise<ConnectionTestResult | null> {
  const bridge = desktopBridge();
  if (!bridge?.printRaw) return null;

  const isNetwork = printer.connection_type === "network";
  const printerName = printer.printer_name.trim();

  if (isNetwork && !printer.ip_address.trim()) {
    return { ok: false, message: "Enter the printer IP address first" };
  }
  if (!isNetwork && !printerName) {
    return {
      ok: false,
      message: "Choose an installed printer first",
      detail: "Open Settings → Printer and pick the Windows print queue for this printer.",
    };
  }

  try {
    const result = await bridge.printRaw({
      transport: isNetwork ? "network" : "usb",
      host: isNetwork ? printer.ip_address.trim() : undefined,
      port: isNetwork ? printer.port || 9100 : undefined,
      printerName: isNetwork ? undefined : printerName,
      data: bytesToBase64(bytes),
    });

    if (!result.ok) {
      return {
        ok: false,
        message: result.message,
        detail: result.detail,
        fallbackAvailable: true,
      };
    }

    return {
      ok: true,
      message: `Printed ${label} via ${isNetwork ? "network" : "USB"}`,
      detail: result.message,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Raw printing failed",
      fallbackAvailable: true,
    };
  }
}

// ---------------------------------------------------------------------------
// Connection tests
// ---------------------------------------------------------------------------

export async function testConnection(printer: PrinterSettings): Promise<ConnectionTestResult> {
  switch (printer.connection_type) {
    case "usb":
      return testUSB(printer);
    case "network":
      return testNetwork(printer);
    case "bluetooth":
      return testBluetooth(printer);
    case "none":
      return { ok: false, message: "No printer connection type selected" };
    default:
      return { ok: false, message: `Unknown connection type: ${printer.connection_type}` };
  }
}

async function testUSB(printer: PrinterSettings): Promise<ConnectionTestResult> {
  const bridge = desktopBridge();

  // Desktop: a USB thermal printer is an installed Windows queue. Sending raw
  // bytes through the spooler is far more reliable than the WebUSB path.
  if (bridge?.listPrinters) {
    const name = printer.printer_name.trim();
    if (!name) {
      return {
        ok: false,
        message: "Choose an installed printer first",
        detail: "Pick the printer from the list, then test again.",
      };
    }
    const printers = await listDesktopPrinters();
    const match = printers.find(
      (p) => p.name.toLowerCase() === name.toLowerCase() || p.displayName.toLowerCase() === name.toLowerCase(),
    );
    if (!match) {
      return {
        ok: false,
        message: `"${name}" is not installed on this computer`,
        detail: "Install the printer driver in Windows, then refresh the printer list.",
      };
    }
    return {
      ok: true,
      message: `Windows printer found: ${match.displayName}`,
      detail: "Print a test receipt to verify the paper width and ESC/POS settings.",
    };
  }

  if (typeof navigator === "undefined" || !("usb" in navigator)) {
    return {
      ok: false,
      message: "WebUSB is not available in this browser.",
      detail: "On Android, use a Bluetooth (BLE) printer, a network printer, or the Android print dialog. WebUSB is primarily available in desktop Chrome/Edge.",
    };
  }

  try {
    const usbNav = navigator as unknown as {
      usb: { requestDevice: (opts: { filters: unknown[] }) => Promise<unknown> };
    };
    await usbNav.usb.requestDevice({
      filters: [{ classCode: 7 }],
    });
    return {
      ok: true,
      message: "USB printer selected",
      detail: `Device ready${printer.printer_name ? `: ${printer.printer_name}` : ""}. The system print dialog will handle the job.`,
    };
  } catch (err) {
    return {
      ok: false,
      message: "USB printer selection was cancelled or failed.",
      detail: describeBluetoothError(err),
    };
  }
}

async function testNetwork(printer: PrinterSettings): Promise<ConnectionTestResult> {
  const ip = printer.ip_address.trim();
  const port = printer.port || 9100;
  if (!ip) return { ok: false, message: "Enter the printer IP address first" };

  const bridge = desktopBridge();
  if (bridge?.testRaw) {
    try {
      const result = await bridge.testRaw({ host: ip, port });
      return {
        ok: result.ok,
        message: result.message,
        detail: result.ok
          ? "The raw printing port is reachable. Print a test receipt to verify the paper width and ESC/POS settings."
          : result.detail ?? "Check that the printer is powered on, on the same network, and that raw port 9100 is enabled.",
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Could not reach the printer" };
    }
  }

  // Browser fallback: an HTTP probe only proves the host is up; it cannot
  // prove raw port 9100 printing works.
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    await fetch(`http://${ip}:${port}`, { mode: "no-cors", signal: controller.signal });
    clearTimeout(timeout);
    return {
      ok: true,
      message: `Network printer reachable at ${ip}:${port}`,
      detail: "The printer responded on the network. Print receipts through the system print dialog to that queue.",
    };
  } catch {
    return {
      ok: false,
      message: `Could not reach ${ip}:${port}`,
      detail: "Check that the printer is powered on, the IP address is correct, and both devices are on the same network. Browsers cannot send raw port 9100 jobs directly.",
    };
  }
}

async function testBluetooth(printer: PrinterSettings): Promise<ConnectionTestResult> {
  const available = await checkBluetoothAvailable();
  if (!available.ok) {
    return { ok: false, message: available.message ?? "Bluetooth is unavailable" };
  }

  return withBluetoothLock(async () => {
    let server: BluetoothRemoteGATTServerLike | undefined;
    try {
      const device = await resolveBluetoothDevice(printer);
      if (!device.gatt) {
        return {
          ok: false,
          message: "This device does not expose a BLE printer service.",
          detail: `"${device.name ?? "Unknown device"}" may be a Bluetooth Classic (SPP) printer. Web Bluetooth only supports Bluetooth Low Energy printers.`,
        };
      }

      server = device.gatt.connected ? device.gatt : await device.gatt.connect();
      const characteristic = await findWritableCharacteristic(server);
      if (!characteristic) {
        return {
          ok: false,
          message: "Connected, but no writable printer characteristic was found.",
          detail: "This is usually a Bluetooth Classic printer or a proprietary protocol. Try a BLE/ESC-POS printer, or use the Android print dialog.",
        };
      }

      return {
        ok: true,
        message: `Bluetooth printer connected${device.name ? `: ${device.name}` : ""}`,
        detail: `Writable channel found (${characteristic.uuid}). Print a test receipt to verify the paper and language settings.`,
        deviceId: device.id,
        deviceName: device.name,
      };
    } catch (err) {
      return {
        ok: false,
        message: describeBluetoothError(err),
        detail: describeBluetoothDetail(err),
      };
    } finally {
      try {
        if (server?.connected) server.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Device discovery
// ---------------------------------------------------------------------------

export async function discoverBluetoothPrinter(): Promise<{ id: string; name: string } | { error: string } | null> {
  const available = await checkBluetoothAvailable();
  if (!available.ok) return { error: available.message ?? "Bluetooth is unavailable" };

  try {
    const device = await requestBluetoothDevice();
    rememberBluetoothDevice(device);
    return { id: device.id, name: device.name ?? "Unknown printer" };
  } catch (err) {
    return { error: describeBluetoothError(err) };
  }
}

// ---------------------------------------------------------------------------
// ESC/POS receipt rendering
// ---------------------------------------------------------------------------

function resolvedPrinter(printer?: PrinterSettings | null): PrinterSettings {
  return printer ?? defaultPrinterSettings();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function methodLabel(method: string): string {
  if (method === "mobile_money") return "Mobile Money";
  if (!method) return "Paid";
  return method.charAt(0).toUpperCase() + method.slice(1);
}

function paperMillimetres(printer: PrinterSettings): 58 | 80 {
  return Number(printer.paper_width) === 58 ? 58 : 80;
}

function charactersPerLine(printer: PrinterSettings): number {
  return paperMillimetres(printer) === 58 ? 32 : 48;
}

function receiptFooter(data: ReceiptPrintData, printer: PrinterSettings): string {
  return printer.footer_text?.trim() || data.footerText || "Thank you for shopping with us!";
}

function receiptBrand(data: ReceiptPrintData): string {
  return data.brandName?.trim() || "LUSAKA RETAIL";
}

function htmlFontSize(printer: PrinterSettings): string {
  if (printer.font_size === "small") return "10px";
  if (printer.font_size === "large") return "14px";
  return "12px";
}

function htmlLineHeight(printer: PrinterSettings): string {
  if (printer.line_spacing === "compact") return "1.15";
  if (printer.line_spacing === "spacious") return "1.6";
  return "1.35";
}

export function buildReceiptHTML(
  data: ReceiptPrintData,
  printerInput: PrinterSettings | null | undefined,
  qrDataUrl?: string | null,
): string {
  const printer = resolvedPrinter(printerInput);
  const width = paperMillimetres(printer);
  const margin = Math.max(0, Math.min(10, Number(printer.margin) || 0));
  const align = ["left", "center", "right"].includes(printer.header_alignment)
    ? printer.header_alignment
    : "center";
  const brand = receiptBrand(data);
  const footer = receiptFooter(data, printer);
  const fontSize = htmlFontSize(printer);
  const lineHeight = htmlLineHeight(printer);
  const cashier = data.cashierName?.trim() || "Unknown";

  const itemRows = data.lines
    .map(
      (line) => `<tr>
        <td class="desc">${escapeHtml(line.description)}<br><span class="unit">@ ${formatMoney(line.unitPrice)} × ${line.qty}</span></td>
        <td class="qty">${line.qty}</td>
        <td class="amt">${formatMoney(line.lineTotal)}</td>
      </tr>`,
    )
    .join("");

  const taxBreakdown = printer.show_tax_breakdown && data.salesTaxSummary && data.salesTaxSummary.length > 0
    ? data.salesTaxSummary
        .map(
          (tax) =>
            `<div class="row"><span>VAT ${escapeHtml(tax.tax_rate)}:</span><span>${formatMoney(tax.tax_amount)}</span></div>`,
        )
        .join("")
    : `<div class="row"><span>VAT:</span><span>${formatMoney(data.tax)}</span></div>`;

  const qrBlock = qrDataUrl && data.zraEnabled !== false
    ? `<div class="center qr"><img src="${qrDataUrl}" width="150" height="150" alt="ZRA QR code" /></div>`
    : "";

  const fiscalBlock = data.zraEnabled === false
    ? `<div class="center pending">Not fiscalised (ZRA compliance off)</div>`
    : data.fiscalised
      ? `<div class="fiscal">
         ${data.serialNumber ? `<div>Serial: ${escapeHtml(data.serialNumber)}</div>` : ""}
         <div>SDC ID: ${data.sdcId ?? "—"}</div>
         <div>MRC No: ${data.mrcNo ?? "—"}</div>
         ${data.intrlData ? `<div>Internal: ${escapeHtml(data.intrlData)}</div>` : ""}
         ${data.rcptSign ? `<div>Sign: ${escapeHtml(data.rcptSign)}</div>` : ""}
         <div class="center bold">*** Fiscalised ***</div>
       </div>`
      : `<div class="center pending">ZRA fiscalisation pending</div>`;

  const cashBlock =
    printer.show_change && data.paymentMethod === "cash" && data.tendered > 0
      ? `<div class="row"><span>Tendered:</span><span>${formatMoney(data.tendered)}</span></div>
         <div class="row"><span>Change:</span><span>${formatMoney(data.change)}</span></div>`
      : "";

  const customerBlock =
    printer.show_customer_name && data.customerName
      ? `<div class="row"><span>Customer:</span><span>${escapeHtml(data.customerName)}</span></div>`
      : "";

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Receipt ${data.rcptNo ?? ""}</title>
  <style>
    @page { size: ${width}mm auto; margin: 0; }
    * { margin: 0; padding: 0; box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body { background: #fff; }
    body { width: ${width}mm; margin: 0 auto; padding: 3mm ${4 + margin}mm; font-family: 'Courier New', 'Monaco', monospace; font-size: ${fontSize}; color: #000; line-height: ${lineHeight}; }
    .center { text-align: center; }
    .right { text-align: right; }
    .bold { font-weight: 700; }
    .lg { font-size: 1.35em; }
    .sm { font-size: 0.82em; }
    .dashed { border-top: 1px dashed #000; margin: 5px 0; }
    table { width: 100%; border-collapse: collapse; }
    td { padding: 1px 0; vertical-align: top; }
    .desc { width: 55%; }
    .qty { width: 15%; text-align: center; }
    .amt { width: 30%; text-align: right; }
    .unit { font-size: 0.82em; color: #333; }
    .row { display: flex; justify-content: space-between; gap: 8px; }
    .fiscal { font-size: 0.82em; overflow-wrap: anywhere; }
    .fiscal div { margin: 1px 0; }
    .pending { font-size: 0.82em; margin: 4px 0; }
    .qr { margin: 6px 0; }
    .qr img { width: 38mm; height: 38mm; image-rendering: pixelated; }
    .header { text-align: ${align}; }
    @media print { html, body { width: ${width}mm; } body { padding: 3mm ${4 + margin}mm; } }
  </style></head><body>
    <div class="header">
      ${printer.header_text?.trim() ? `<div class="sm">${escapeHtml(printer.header_text.trim())}</div>` : ""}
      ${printer.show_company_name ? `<div class="bold lg">${escapeHtml(brand)}</div>` : ""}
      ${printer.show_company_address ? `<div class="sm">${escapeHtml(data.companyAddress || "Lusaka, Zambia")}</div>` : ""}
      ${printer.show_company_phone && data.companyPhone ? `<div class="sm">Tel: ${escapeHtml(data.companyPhone)}</div>` : ""}
      ${printer.show_company_tin ? `<div class="sm">TPIN: ${escapeHtml(data.tpin || "—")}</div>` : ""}
    </div>
    <div class="dashed"></div>
    ${printer.show_receipt_number ? `<div class="row"><span>Receipt #:</span><span>${escapeHtml(data.localReceiptNo || (data.rcptNo != null ? String(data.rcptNo) : "Pending"))}</span></div>` : ""}
    ${printer.show_datetime ? `<div class="row"><span>Date:</span><span>${formatDate(data.createdAt)}</span></div>` : ""}
    ${printer.show_cashier_name ? `<div class="row"><span>Cashier:</span><span>${escapeHtml(cashier)}</span></div>` : ""}
    ${customerBlock}
    <div class="dashed"></div>
    <table><thead><tr class="bold"><td>Item</td><td class="qty">Qty</td><td class="amt">Amount</td></tr></thead><tbody>${itemRows}</tbody></table>
    <div class="dashed"></div>
    <div class="row"><span>Subtotal:</span><span>${formatMoney(data.subtotal)}</span></div>
    <div class="row"><span>Taxable:</span><span>${formatMoney(data.taxable)}</span></div>
    ${taxBreakdown}
    <div class="dashed"></div>
    <div class="row bold lg"><span>TOTAL:</span><span>${formatMoney(data.total)}</span></div>
    ${printer.show_payment_method ? `<div class="row"><span>Payment:</span><span>${methodLabel(data.paymentMethod)}</span></div>` : ""}
    ${cashBlock}
    <div class="dashed"></div>
    ${qrBlock}
    ${fiscalBlock}
    <div class="dashed"></div>
    <div class="center sm">${escapeHtml(footer)}</div>
  </body></html>`;
}

function sanitizeEscPosText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/[^\x20-\x7e\n]/g, "?");
}

function moneyPlain(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toFixed(2);
}

function wrapText(text: string, width: number): string[] {
  const clean = sanitizeEscPosText(text).replace(/\s+/g, " ").trim();
  if (!clean) return [""];
  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
      continue;
    }
    if (current.length + 1 + word.length <= width) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function encodeText(value: string): Uint8Array {
  return new TextEncoder().encode(sanitizeEscPosText(value));
}

interface EscPosBuilder {
  chunks: Uint8Array[];
  push: (bytes: number[] | Uint8Array) => void;
  text: (value: string) => void;
  line: (value?: string) => void;
  row: (left: string, right: string) => void;
  divider: () => void;
  align: (value: "left" | "center" | "right") => void;
  bold: (value: boolean) => void;
  doubleHeight: (value: boolean) => void;
  feed: (lines?: number) => void;
  cut: () => void;
  beep: () => void;
  drawer: () => void;
  raster: (raster: RasterImage) => void;
}

interface RasterImage {
  width: number;
  height: number;
  widthBytes: number;
  data: Uint8Array;
}

function createEscPosBuilder(printer: PrinterSettings): EscPosBuilder {
  const chunks: Uint8Array[] = [];
  const width = charactersPerLine(printer);

  const push = (bytes: number[] | Uint8Array) => {
    chunks.push(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  };
  const text = (value: string) => push(encodeText(value));
  const line = (value = "") => text(`${value}\n`);
  const row = (left: string, right: string) => {
    const safeLeft = sanitizeEscPosText(left);
    const safeRight = sanitizeEscPosText(right);
    const gap = Math.max(1, width - safeLeft.length - safeRight.length);
    line(`${safeLeft}${" ".repeat(gap)}${safeRight}`);
  };
  const divider = () => line("-".repeat(width));
  const align = (value: "left" | "center" | "right") => {
    push([0x1b, 0x61, value === "center" ? 1 : value === "right" ? 2 : 0]);
  };
  const bold = (value: boolean) => push([0x1b, 0x45, value ? 1 : 0]);
  const doubleHeight = (value: boolean) => push([0x1b, 0x21, value ? 0x10 : 0x00]);
  const feed = (lines = 1) => push([0x1b, 0x64, Math.max(0, Math.min(255, lines))]);
  const cut = () => {
    feed(3);
    push([0x1d, 0x56, 0x00]);
  };
  // ESC B n t: buzzer command supported by the generic ESC/POS controllers
  // (and ignored harmlessly by printers that do not have one).
  const beep = () => push([0x1b, 0x42, 0x03, 0x02]);
  // ESC p m t1 t2: cash drawer kick on pin 2.
  const drawer = () => push([0x1b, 0x70, 0x00, 0x19, 0xfa]);
  const raster = (image: RasterImage) => {
    push([
      0x1d,
      0x76,
      0x30,
      0x00,
      image.widthBytes & 0xff,
      (image.widthBytes >> 8) & 0xff,
      image.height & 0xff,
      (image.height >> 8) & 0xff,
    ]);
    push(image.data);
  };

  return { chunks, push, text, line, row, divider, align, bold, doubleHeight, feed, cut, beep, drawer, raster };
}

function buildReceiptBody(
  data: ReceiptPrintData,
  printer: PrinterSettings,
  builder: EscPosBuilder,
  qrRaster: RasterImage | null,
): void {
  const width = charactersPerLine(printer);
  const brand = receiptBrand(data);
  const cashier = data.cashierName?.trim() || "Unknown";

  builder.push([0x1b, 0x40]); // Initialise printer.
  builder.push([0x1b, 0x74, 0x00]); // PC437 code page.
  builder.push([0x1b, 0x33, printer.line_spacing === "compact" ? 24 : printer.line_spacing === "spacious" ? 40 : 30]);
  if (printer.beep_on_print) builder.beep();
  builder.align(printer.header_alignment === "left" || printer.header_alignment === "right" ? printer.header_alignment : "center");
  if (printer.header_text?.trim()) {
    for (const headerLine of wrapText(printer.header_text, width)) builder.line(headerLine);
  }
  if (printer.show_company_name) {
    builder.bold(true);
    builder.doubleHeight(true);
    builder.line(brand);
    builder.doubleHeight(false);
    builder.bold(false);
  }
  if (printer.show_company_address) builder.line(data.companyAddress || "Lusaka, Zambia");
  if (printer.show_company_phone && data.companyPhone) builder.line(`Tel: ${data.companyPhone}`);
  if (printer.show_company_tin) builder.line(`TPIN: ${data.tpin || "-"}`);

  builder.align("left");
  builder.divider();
  if (printer.show_receipt_number) builder.row("Receipt #:", String(data.localReceiptNo || (data.rcptNo != null ? data.rcptNo : "Pending")));
  if (printer.show_datetime) builder.row("Date:", formatDate(data.createdAt));
  if (printer.show_cashier_name) builder.row("Cashier:", cashier);
  if (printer.show_customer_name && data.customerName) builder.row("Customer:", data.customerName);
  builder.divider();

  for (const item of data.lines) {
    const amount = moneyPlain(item.lineTotal);
    const label = `${item.qty} x ${item.description}`;
    const wrapped = wrapText(label, Math.max(8, width - amount.length - 1));
    builder.row(wrapped[0] ?? "", amount);
    for (let i = 1; i < wrapped.length; i++) builder.line(`   ${wrapped[i]}`);
    if (Number(item.unitPrice) > 0 && Number(item.qty) > 0) {
      builder.line(`   @ ${moneyPlain(item.unitPrice)}`);
    }
  }

  builder.divider();
  builder.row("Subtotal:", moneyPlain(data.subtotal));
  builder.row("Taxable:", moneyPlain(data.taxable));
  if (printer.show_tax_breakdown && data.salesTaxSummary && data.salesTaxSummary.length > 0) {
    for (const tax of data.salesTaxSummary) {
      builder.row(`VAT ${tax.tax_rate}:`, moneyPlain(tax.tax_amount));
    }
  } else {
    builder.row("VAT:", moneyPlain(data.tax));
  }
  builder.divider();
  builder.bold(true);
  builder.row("TOTAL:", `ZMW ${moneyPlain(data.total)}`);
  builder.bold(false);
  if (printer.show_payment_method) builder.row("Payment:", methodLabel(data.paymentMethod));
  if (printer.show_change && data.paymentMethod === "cash" && data.tendered > 0) {
    builder.row("Tendered:", moneyPlain(data.tendered));
    builder.row("Change:", moneyPlain(data.change));
  }

  if (qrRaster && data.zraEnabled !== false) {
    builder.feed(1);
    builder.align("center");
    builder.raster(qrRaster);
    builder.feed(1);
    builder.align("left");
  }

  if (data.zraEnabled === false) {
    builder.align("center");
    builder.line("Not fiscalised (ZRA compliance off)");
  } else if (data.fiscalised) {
    builder.divider();
    if (data.serialNumber) builder.line(`Serial: ${data.serialNumber}`);
    builder.line(`SDC ID: ${data.sdcId || "-"}`);
    builder.line(`MRC No: ${data.mrcNo || "-"}`);
    if (data.intrlData) builder.line(`Internal: ${data.intrlData}`);
    if (data.rcptSign) builder.line(`Sign: ${data.rcptSign}`);
    builder.align("center");
    builder.bold(true);
    builder.line("*** Fiscalised ***");
    builder.bold(false);
  } else {
    builder.align("center");
    builder.line("ZRA fiscalisation pending");
  }

  builder.align("center");
  builder.divider();
  for (const footerLine of wrapText(receiptFooter(data, printer), width)) {
    builder.line(footerLine);
  }
  builder.feed(2);
  if (printer.open_drawer && data.paymentMethod === "cash") builder.drawer();
  if (printer.cut_paper !== false) builder.cut();
}

async function qrDataUrlToRaster(dataUrl: string, printer: PrinterSettings): Promise<RasterImage | null> {
  if (typeof document === "undefined") return null;

  try {
    const image = await loadImage(dataUrl);
    const maxWidth = paperMillimetres(printer) === 58 ? 256 : 320;
    const sourceWidth = Math.max(1, image.naturalWidth || image.width || 160);
    const target = Math.max(64, Math.min(maxWidth, sourceWidth));
    // Raster width is stored in bytes, so keep the image width divisible by 8.
    const width = Math.max(8, Math.floor(target / 8) * 8);
    const height = width;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingEnabled = false;
    context.drawImage(image, 0, 0, width, height);

    const pixels = context.getImageData(0, 0, width, height).data;
    const widthBytes = Math.ceil(width / 8);
    const data = new Uint8Array(widthBytes * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = (y * width + x) * 4;
        const alpha = pixels[index + 3] / 255;
        const luminance = (pixels[index] * 0.299 + pixels[index + 1] * 0.587 + pixels[index + 2] * 0.114) * alpha + 255 * (1 - alpha);
        if (luminance < 150) {
          const byteIndex = y * widthBytes + (x >> 3);
          data[byteIndex] |= 0x80 >> (x & 7);
        }
      }
    }

    return { width, height, widthBytes, data };
  } catch {
    return null;
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not load QR image"));
    image.src = src;
  });
}

export function buildReceiptEscPos(
  data: ReceiptPrintData,
  printerInput: PrinterSettings | null | undefined,
  qrRaster: RasterImage | null = null,
): Uint8Array {
  const printer = resolvedPrinter(printerInput);
  const copies = Math.max(1, Math.min(5, Number(printer.copies) || 1));
  const parts: Uint8Array[] = [];

  for (let copy = 0; copy < copies; copy++) {
    const builder = createEscPosBuilder(printer);
    buildReceiptBody(data, printer, builder, qrRaster);
    parts.push(...builder.chunks);
  }

  return concatBytes(parts);
}

function buildTestReceiptEscPos(printer: PrinterSettings): Uint8Array {
  const width = charactersPerLine(printer);
  const builder = createEscPosBuilder(printer);
  const now = new Date();
  const connLabel =
    printer.connection_type === "usb"
      ? "USB"
      : printer.connection_type === "network"
        ? `Network ${printer.ip_address}:${printer.port}`
        : printer.connection_type === "bluetooth"
          ? "Bluetooth"
          : "None";

  builder.push([0x1b, 0x40]);
  builder.push([0x1b, 0x74, 0x00]);
  builder.align("center");
  builder.bold(true);
  builder.doubleHeight(true);
  builder.line("PRINTER TEST");
  builder.doubleHeight(false);
  builder.bold(false);
  builder.line(now.toLocaleString("en-GB"));
  builder.align("left");
  builder.line("-".repeat(width));
  builder.row("Connection:", connLabel);
  builder.row("Paper width:", `${paperMillimetres(printer)}mm`);
  builder.row("Font size:", printer.font_size);
  builder.row("Copies:", String(printer.copies));
  builder.line("-".repeat(width));
  builder.align("center");
  builder.bold(true);
  builder.line("If you can read this,");
  builder.line("your printer is working!");
  builder.bold(false);
  builder.line("-".repeat(width));
  builder.line("Retail POS Printer Test");
  builder.line(now.toISOString().slice(0, 19));
  builder.feed(3);
  builder.cut();

  return concatBytes(builder.chunks);
}

function buildTestReceiptHTML(printer: PrinterSettings): string {
  const now = new Date();
  const width = paperMillimetres(printer);
  const connLabel =
    printer.connection_type === "usb"
      ? "USB"
      : printer.connection_type === "network"
        ? `Network ${printer.ip_address}:${printer.port}`
        : printer.connection_type === "bluetooth"
          ? "Bluetooth"
          : "None";

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Printer Test</title>
  <style>
    @page { size: ${width}mm auto; margin: 0; }
    * { margin: 0; padding: 0; box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { width: ${width}mm; margin: 0; padding: 3mm 4mm; font-family: 'Courier New', monospace; font-size: 12px; color: #000; line-height: 1.4; }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .lg { font-size: 16px; }
    .sm { font-size: 10px; }
    .dashed { border-top: 1px dashed #000; margin: 6px 0; }
    .row { display: flex; justify-content: space-between; }
  </style></head><body>
    <div class="center bold lg">PRINTER TEST</div>
    <div class="center sm">${escapeHtml(now.toLocaleString("en-GB"))}</div>
    <div class="dashed"></div>
    <div class="row"><span>Connection:</span><span>${escapeHtml(connLabel)}</span></div>
    <div class="row"><span>Paper width:</span><span>${width}mm</span></div>
    <div class="row"><span>Font size:</span><span>${escapeHtml(printer.font_size)}</span></div>
    <div class="row"><span>Copies:</span><span>${printer.copies}</span></div>
    <div class="dashed"></div>
    <div class="center bold">If you can read this,</div>
    <div class="center bold">your printer is working!</div>
    <div class="dashed"></div>
    <div class="center sm">Retail POS Printer Test</div>
    <div class="center sm">${now.toISOString().slice(0, 19)}</div>
  </body></html>`;
}

// ---------------------------------------------------------------------------
// Print routing
// ---------------------------------------------------------------------------

export async function printReceipt(
  data: ReceiptPrintData,
  printerInput: PrinterSettings | null | undefined,
  options: { qrDataUrl?: string | null; forceBrowser?: boolean } = {},
): Promise<ConnectionTestResult> {
  const printer = resolvedPrinter(printerInput);

  if (printer.connection_type === "bluetooth" && !options.forceBrowser) {
    return printViaBluetooth(printer, "receipt", async () => {
      const qrRaster = options.qrDataUrl ? await qrDataUrlToRaster(options.qrDataUrl, printer) : null;
      return buildReceiptEscPos(data, printer, qrRaster);
    });
  }

  if (!options.forceBrowser && (printer.connection_type === "usb" || printer.connection_type === "network")) {
    const qrRaster = options.qrDataUrl ? await qrDataUrlToRaster(options.qrDataUrl, printer) : null;
    const bytes = buildReceiptEscPos(data, printer, qrRaster);
    const raw = await printViaDesktopRaw(printer, "receipt", bytes);
    if (raw) return raw;
  }

  return printViaBrowser(buildReceiptHTML(data, printer, options.qrDataUrl));
}

export async function printTestReceipt(printer: PrinterSettings): Promise<ConnectionTestResult> {
  if (printer.connection_type === "bluetooth") {
    return printViaBluetooth(printer, "test receipt", () => buildTestReceiptEscPos(printer));
  }

  if (printer.connection_type === "none") {
    return { ok: false, message: "Select a printer connection type first." };
  }

  if (printer.connection_type === "usb" || printer.connection_type === "network") {
    const raw = await printViaDesktopRaw(printer, "test receipt", buildTestReceiptEscPos(printer));
    if (raw) return raw;
  }

  return printViaBrowser(buildTestReceiptHTML(printer));
}

// ---------------------------------------------------------------------------
// Kitchen tickets (WnO printType 2)
// ---------------------------------------------------------------------------

export interface KitchenTicketData {
  orderNumber: string;
  tableLabel?: string | null;
  serverName?: string | null;
  station?: string | null;
  createdAt: string;
  items: { qty: number; description: string; notes?: string | null }[];
}

function buildKitchenTicketEscPos(data: KitchenTicketData, printer: PrinterSettings): Uint8Array {
  const builder = createEscPosBuilder(printer);
  const width = charactersPerLine(printer);

  builder.push([0x1b, 0x40]);
  builder.push([0x1b, 0x74, 0x00]);
  if (printer.beep_on_print) builder.beep();
  builder.align("center");
  builder.bold(true);
  builder.doubleHeight(true);
  builder.line(data.station ? `${data.station.toUpperCase()} TICKET` : "KITCHEN TICKET");
  builder.doubleHeight(false);
  builder.bold(false);
  builder.align("left");
  builder.divider();
  builder.row("Order:", data.orderNumber);
  if (data.tableLabel) builder.row("Table:", data.tableLabel);
  if (data.serverName) builder.row("Server:", data.serverName);
  builder.row("Time:", formatDate(data.createdAt));
  builder.divider();
  for (const item of data.items) {
    const label = `${item.qty} x ${item.description}`;
    for (const line of wrapText(label, width)) builder.line(line);
    if (item.notes?.trim()) {
      for (const noteLine of wrapText(`   > ${item.notes.trim()}`, width)) builder.line(noteLine);
    }
  }
  builder.divider();
  builder.feed(2);
  if (printer.cut_paper !== false) builder.cut();
  return concatBytes(builder.chunks);
}

function buildKitchenTicketHTML(data: KitchenTicketData, printer: PrinterSettings): string {
  const width = paperMillimetres(printer);
  const items = data.items
    .map(
      (item) =>
        `<div class="item"><div class="bold">${item.qty} × ${escapeHtml(item.description)}</div>${
          item.notes?.trim() ? `<div class="note">&gt; ${escapeHtml(item.notes.trim())}</div>` : ""
        }</div>`,
    )
    .join("");

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Kitchen ticket ${escapeHtml(data.orderNumber)}</title>
  <style>
    @page { size: ${width}mm auto; margin: 0; }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { width: ${width}mm; padding: 3mm 4mm; font-family: 'Courier New', monospace; font-size: 13px; color: #000; }
    .center { text-align: center; } .bold { font-weight: 700; } .lg { font-size: 1.5em; }
    .row { display: flex; justify-content: space-between; gap: 8px; }
    .dashed { border-top: 1px dashed #000; margin: 5px 0; }
    .item { margin: 4px 0; }
    .note { padding-left: 12px; font-style: italic; }
  </style></head><body>
    <div class="center bold lg">${escapeHtml(data.station ? `${data.station.toUpperCase()} TICKET` : "KITCHEN TICKET")}</div>
    <div class="dashed"></div>
    <div class="row"><span>Order:</span><span>${escapeHtml(data.orderNumber)}</span></div>
    ${data.tableLabel ? `<div class="row"><span>Table:</span><span>${escapeHtml(data.tableLabel)}</span></div>` : ""}
    ${data.serverName ? `<div class="row"><span>Server:</span><span>${escapeHtml(data.serverName)}</span></div>` : ""}
    <div class="row"><span>Time:</span><span>${escapeHtml(formatDate(data.createdAt))}</span></div>
    <div class="dashed"></div>
    ${items}
    <div class="dashed"></div>
  </body></html>`;
}

export async function printKitchenTicket(
  data: KitchenTicketData,
  printerInput: PrinterSettings | null | undefined,
): Promise<ConnectionTestResult> {
  const printer = resolvedPrinter(printerInput);
  const queueName = printer.kitchen_printer_name?.trim() || printer.printer_name.trim();
  const kitchenPrinter: PrinterSettings = {
    ...printer,
    printer_name: queueName,
    connection_type: printer.connection_type === "bluetooth" ? "bluetooth" : printer.connection_type,
  };

  if (printer.connection_type === "bluetooth") {
    return printViaBluetooth(kitchenPrinter, "kitchen ticket", () => buildKitchenTicketEscPos(data, printer));
  }

  if (printer.connection_type === "usb" || printer.connection_type === "network") {
    const raw = await printViaDesktopRaw(kitchenPrinter, "kitchen ticket", buildKitchenTicketEscPos(data, printer));
    if (raw) return raw;
  }

  return printViaBrowser(buildKitchenTicketHTML(data, printer));
}

export async function printHTML(html: string, printer: PrinterSettings): Promise<ConnectionTestResult> {
  if (printer.connection_type === "bluetooth") {
    return {
      ok: false,
      message: "HTML cannot be sent over Bluetooth.",
      detail: "Use printReceipt() so the receipt is converted to ESC/POS commands.",
    };
  }
  return printViaBrowser(html);
}

async function printViaBluetooth(
  printer: PrinterSettings,
  label: string,
  buildBytes: () => Promise<Uint8Array> | Uint8Array,
): Promise<ConnectionTestResult> {
  const available = await checkBluetoothAvailable();
  if (!available.ok) {
    return {
      ok: false,
      message: available.message ?? "Bluetooth is unavailable",
      detail: available.detail,
      fallbackAvailable: true,
    };
  }

  return withBluetoothLock(async () => {
    let server: BluetoothRemoteGATTServerLike | undefined;
    try {
      const device = await resolveBluetoothDevice(printer);
      if (!device.gatt) {
        return {
          ok: false,
          message: "This device does not expose a BLE printer service.",
          detail: `"${device.name ?? "Unknown device"}" may be a Bluetooth Classic (SPP) printer. Web Bluetooth only supports Bluetooth Low Energy printers. Use the system print dialog or a BLE printer instead.`,
          deviceId: device.id,
          deviceName: device.name,
          fallbackAvailable: true,
        };
      }

      server = device.gatt.connected ? device.gatt : await device.gatt.connect();
      const characteristic = await findWritableCharacteristic(server);
      if (!characteristic) {
        return {
          ok: false,
          message: "No writable printer channel was found.",
          detail: "The printer may use a Bluetooth Classic or proprietary protocol. Try a BLE/ESC-POS printer, or use the system print dialog.",
          deviceId: device.id,
          deviceName: device.name,
          fallbackAvailable: true,
        };
      }

      const bytes = await buildBytes();
      await writeCharacteristicData(characteristic, bytes);
      rememberBluetoothDevice(device);

      return {
        ok: true,
        message: `Printed ${label} via Bluetooth${device.name ? ` to ${device.name}` : ""}`,
        detail: `${bytes.length} bytes sent successfully.`,
        deviceId: device.id,
        deviceName: device.name,
      };
    } catch (err) {
      return {
        ok: false,
        message: describeBluetoothError(err),
        detail: describeBluetoothDetail(err),
        fallbackAvailable: true,
      };
    } finally {
      try {
        if (server?.connected) server.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
    }
  });
}

async function printViaBrowser(html: string): Promise<ConnectionTestResult> {
  // In the desktop shell, hand the HTML to the main process. This opens the
  // native Windows print dialog and avoids iframe/afterprint quirks.
  if (typeof window !== "undefined" && window.pos?.printHtml) {
    try {
      const result = await window.pos.printHtml(html, { silent: false });
      return {
        ok: result.ok,
        message: result.ok ? "Print dialog closed" : result.message ?? "Print failed",
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Print failed" };
    }
  }

  return new Promise((resolve) => {
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.left = "-9999px";
    iframe.style.top = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "none";
    iframe.setAttribute("aria-hidden", "true");
    document.body.appendChild(iframe);

    let resolved = false;
    const finish = (ok: boolean, message: string) => {
      if (resolved) return;
      resolved = true;
      window.setTimeout(() => {
        try {
          iframe.remove();
        } catch {
          // Already removed.
        }
      }, 250);
      resolve({ ok, message });
    };

    const doc = iframe.contentWindow?.document;
    if (!doc) {
      finish(false, "Could not open the print dialog");
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    const printWindow = iframe.contentWindow;
    if (!printWindow) {
      finish(false, "Could not open the print dialog");
      return;
    }

    const onAfterPrint = () => {
      printWindow.removeEventListener("afterprint", onAfterPrint);
      finish(true, "Print dialog closed");
    };
    printWindow.addEventListener("afterprint", onAfterPrint);

    window.setTimeout(() => {
      try {
        printWindow.focus();
        printWindow.print();
      } catch {
        finish(false, "The print dialog could not be opened");
      }
      // Some Android print spoolers never fire afterprint. Do not leave the
      // iframe in the document indefinitely.
      window.setTimeout(() => finish(true, "Print dialog opened"), 5000);
    }, 250);
  });
}

// ---------------------------------------------------------------------------
// Helpers exported for UI
// ---------------------------------------------------------------------------

export function isBluetoothSupported(): boolean {
  return hasBluetoothAPI();
}

export function isWebUSBSupported(): boolean {
  return typeof navigator !== "undefined" && "usb" in navigator;
}

export function getConnectionLabel(type: string): string {
  switch (type) {
    case "usb":
      return "USB";
    case "network":
      return "Network (LAN)";
    case "bluetooth":
      return "Bluetooth";
    case "none":
      return "None";
    default:
      return type;
  }
}
