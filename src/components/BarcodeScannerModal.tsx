import { useEffect, useRef, useState } from "react";
import { Modal } from "./Modal";

type DetectedBarcode = { rawValue: string };
type BarcodeDetectorLike = { detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]> };
type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

function detectorCtor(): BarcodeDetectorCtor | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector ?? null;
}

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "qr_code"];

/**
 * Camera barcode scanning for phones and tablets.
 *
 * Uses the built-in BarcodeDetector where the browser has one. Devices without
 * it (including most desktop builds) get a clear fallback instead of a broken
 * camera preview.
 */
export function BarcodeScannerModal({
  open,
  onClose,
  onDetect,
}: {
  open: boolean;
  onClose: () => void;
  onDetect: (code: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const detectRef = useRef(onDetect);
  const closeRef = useRef(onClose);
  detectRef.current = onDetect;
  closeRef.current = onClose;

  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supported = Boolean(detectorCtor());

  useEffect(() => {
    if (!open) return;

    setError(null);
    if (!supported) return;

    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: number | null = null;
    const video = videoRef.current;

    const start = async () => {
      setStarting(true);
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera api");
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }

        const Ctor = detectorCtor();
        if (!Ctor) throw new Error("no detector");
        const detector = new Ctor({ formats: FORMATS });

        const tick = async () => {
          if (cancelled) return;
          const video = videoRef.current;
          if (video && video.readyState >= 2) {
            try {
              const found = await detector.detect(video);
              const code = found[0]?.rawValue?.trim();
              if (code) {
                detectRef.current(code);
                closeRef.current();
                return;
              }
            } catch {
              // Frame not ready yet; try again.
            }
          }
          timer = window.setTimeout(() => void tick(), 250);
        };
        timer = window.setTimeout(() => void tick(), 250);
      } catch (err) {
        if (cancelled) return;
        const denied = err instanceof Error && (err.name === "NotAllowedError" || err.name === "SecurityError");
        setError(
          denied
            ? "Camera permission was denied. Allow camera access, or use a USB/Bluetooth scanner."
            : "The camera could not be started. Use a USB/Bluetooth scanner, or type the barcode in the search box.",
        );
      } finally {
        if (!cancelled) setStarting(false);
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      if (video) video.srcObject = null;
    };
  }, [open, supported]);

  return (
    <Modal open={open} onClose={onClose} title="Scan barcode" size="sm">
      {!supported ? (
        <div className="space-y-2 text-sm text-ink-600">
          <p>Camera scanning is not supported on this device.</p>
          <p className="text-xs text-ink-500">
            Use a USB or Bluetooth scanner, or type the barcode in the register search box.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-ink-950">
            <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
            <div className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-emerald-400/90 shadow-[0_0_14px_3px_rgba(52,211,153,0.45)]" />
          </div>
          <p className="text-xs text-ink-500">
            {starting ? "Starting camera…" : "Point the camera at the barcode."}
          </p>
          {error && <p className="text-xs text-rose-600">{error}</p>}
        </div>
      )}
    </Modal>
  );
}
