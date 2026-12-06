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
      /** Raw ESC/POS over TCP 9100 or the Windows spooler. Desktop only. */
      printRaw(payload: RawPrintPayload): Promise<RawPrintResult>;
      /** TCP reachability probe for a LAN raw printer. */
      testRaw(payload: { host: string; port?: number }): Promise<RawPrintResult>;
      /** Installed Windows print queues. */
      listPrinters(): Promise<DesktopPrinterInfo[]>;
      exportDiagnostics(
        report: Record<string, unknown>,
      ): Promise<{ ok: boolean; path?: string; message?: string }>;
      /** Save the local database as a JSON file. */
      saveBackup(
        contents: string,
      ): Promise<{ ok: boolean; path?: string; canceled?: boolean; message?: string }>;
      /** Pick a backup file and return its text. */
      openBackup(): Promise<{
        ok: boolean;
        path?: string;
        contents?: string;
        canceled?: boolean;
        message?: string;
      }>;
    };
  }
}
