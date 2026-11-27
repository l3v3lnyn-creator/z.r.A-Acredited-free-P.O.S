export {};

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
    };
  }
}
