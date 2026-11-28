export {};

export interface DesktopPrinterInfo {
  name: string;
  displayName: string;
  description: string;
  isDefault: boolean;
  status?: number;
}

export interface RawPrintResult {
  ok: boolean;
  message: string;
  detail?: string;
}

export interface RawPrintPayload {
  transport: "network" | "usb";
  host?: string;
  port?: number;
  printerName?: string;
  /** Base64-encoded ESC/POS bytes. */
  data: string;
}

declare global {
  interface Window {
    pos?: {
      isDesktop: boolean;
      platform: string;
      getVersion(): Promise<string>;
      printHtml(
        html: string,
        options?: {
          silent?: boolean;
          deviceName?: string;
          pageSize?: string | { width: number; height: number };
        },
      ): Promise<{ ok: boolean; message?: string }>;
      printRaw(payload: RawPrintPayload): Promise<RawPrintResult>;
      testRaw(payload: { host?: string; port?: number }): Promise<RawPrintResult>;
      listPrinters(): Promise<DesktopPrinterInfo[]>;
    };
  }
}
