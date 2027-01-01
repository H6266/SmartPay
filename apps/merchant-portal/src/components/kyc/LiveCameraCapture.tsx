import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  CheckCircle2,
  FileText,
  RefreshCw,
  Trash2,
  Upload,
  AlertTriangle,
} from "lucide-react";

export interface CapturedEvidence {
  previewUrl: string;
  fileName: string;
  fileMimeType: string;
  fileSizeBytes: number;
  fileSha256: string;
  source: "camera" | "upload";
  qualityNote: string;
  qualityOk: boolean;
  width?: number;
  height?: number;
}

export function revokeEvidenceUrl(evidence: CapturedEvidence | null) {
  if (evidence?.previewUrl?.startsWith("blob:")) {
    URL.revokeObjectURL(evidence.previewUrl);
  }
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const ALLOWED_DOC_TYPES = [...ALLOWED_IMAGE_TYPES, "application/pdf"];

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function assessCanvasQuality(
  canvas: HTMLCanvasElement,
  mode: "document" | "selfie"
): { note: string; ok: boolean } {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { note: "Captured frame ready for review", ok: true };

  const sampleW = Math.min(120, canvas.width);
  const sampleH = Math.min(90, canvas.height);
  const off = document.createElement("canvas");
  off.width = sampleW;
  off.height = sampleH;
  const offCtx = off.getContext("2d", { willReadFrequently: true });
  if (!offCtx) return { note: "Captured frame ready for review", ok: true };

  offCtx.drawImage(canvas, 0, 0, sampleW, sampleH);
  const { data } = offCtx.getImageData(0, 0, sampleW, sampleH);

  let totalLum = 0;
  let pixelCount = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    totalLum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    pixelCount += 1;
  }

  const avgLum = pixelCount > 0 ? totalLum / pixelCount : 128;
  const minW = mode === "document" ? 480 : 360;
  const minH = mode === "document" ? 300 : 360;

  if (canvas.width < minW || canvas.height < minH) {
    return {
      note: `Low resolution (${canvas.width}×${canvas.height}) — retake closer or upload a clearer photo`,
      ok: false,
    };
  }
  if (avgLum < 55) {
    return {
      note: "Low lighting detected — move to a brighter area if details look dim",
      ok: false,
    };
  }
  if (avgLum > 235) {
    return {
      note: "Bright glare detected — tilt away from direct light if text is washed out",
      ok: false,
    };
  }
  return {
    note: `Good lighting & clear frame (${canvas.width}×${canvas.height})`,
    ok: true,
  };
}

function assessImageFile(
  file: File,
  mode: "document" | "selfie"
): Promise<{ note: string; ok: boolean; width?: number; height?: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        const res = assessCanvasQuality(canvas, mode);
        URL.revokeObjectURL(url);
        resolve({ ...res, width: img.naturalWidth, height: img.naturalHeight });
      } else {
        URL.revokeObjectURL(url);
        resolve({
          note: `Image attached (${img.naturalWidth}×${img.naturalHeight})`,
          ok: true,
          width: img.naturalWidth,
          height: img.naturalHeight,
        });
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ note: "Could not read image dimensions — verify file is readable", ok: false });
    };
    img.src = url;
  });
}

interface LiveCameraCaptureProps {
  mode: "document" | "selfie";
  captured: CapturedEvidence | null;
  onCapture: (evidence: CapturedEvidence) => void;
  onClear: () => void;
  allowPdf?: boolean;
}

const SELFIE_PROMPTS = [
  "Center your face inside the oval guide",
  "Look straight ahead with even lighting",
  "Hold still — capturing photo",
];

export function LiveCameraCapture({
  mode,
  captured,
  onCapture,
  onClear,
  allowPdf = false,
}: LiveCameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [processing, setProcessing] = useState(false);

  const isSelfie = mode === "selfie";
  const acceptedTypes = allowPdf ? ALLOWED_DOC_TYPES : ALLOWED_IMAGE_TYPES;
  const acceptAttr = allowPdf
    ? "image/png,image/jpeg,image/webp,application/pdf"
    : "image/png,image/jpeg,image/webp";

  const stopCountdown = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdown(null);
  }, []);

  const stopCamera = useCallback(() => {
    stopCountdown();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraStarting(false);
  }, [stopCountdown]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera, mode]);

  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {
        // Autoplay handled by muted + playsInline attributes
      });
    }
  }, [cameraActive]);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    setUploadError(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        "Camera access is not available in this browser or context. Use file upload below instead."
      );
      return;
    }

    setCameraStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: isSelfie ? "user" : { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      setCameraStarting(false);
    } catch (err) {
      stopCamera();
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setCameraError(
          "Camera permission was denied. Allow camera access in your browser settings, or upload a file below."
        );
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        setCameraError(
          "No camera was detected on this device. Upload a clear photo or scan below instead."
        );
      } else {
        setCameraError(
          "Could not start the camera right now. You can upload a file directly below."
        );
      }
    }
  }, [isSelfie, stopCamera]);

  const captureFrame = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;

    setProcessing(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      // Capture natural un-mirrored orientation for compliance legibility
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const quality = assessCanvasQuality(canvas, mode);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/jpeg", 0.9)
      );
      if (!blob) return;

      const arrayBuffer = await blob.arrayBuffer();
      const sha256 = await computeSha256Hex(arrayBuffer);
      const previewUrl = URL.createObjectURL(blob);

      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const fileName = isSelfie ? `live-selfie-${stamp}.jpg` : `id-scan-${stamp}.jpg`;

      stopCamera();
      if (captured) revokeEvidenceUrl(captured);

      onCapture({
        previewUrl,
        fileName,
        fileMimeType: "image/jpeg",
        fileSizeBytes: blob.size,
        fileSha256: sha256,
        source: "camera",
        qualityNote: quality.note,
        qualityOk: quality.ok,
        width: canvas.width,
        height: canvas.height,
      });
    } finally {
      setProcessing(false);
    }
  }, [captured, isSelfie, mode, onCapture, stopCamera]);

  const startSelfieCountdown = useCallback(() => {
    if (countdown !== null || !cameraActive) return;
    setCountdown(3);
    let remaining = 3;
    countdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        stopCountdown();
        void captureFrame();
      } else {
        setCountdown(remaining);
      }
    }, 1000);
  }, [cameraActive, captureFrame, countdown, stopCountdown]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    setCameraError(null);
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (!acceptedTypes.includes(file.type)) {
      setUploadError(
        allowPdf
          ? "Unsupported format. Upload a PNG, JPEG, WebP image, or PDF document."
          : "Unsupported format. Upload a clear PNG, JPEG, or WebP photo."
      );
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setUploadError("File exceeds the 10 MB limit. Compress or resize the file and try again.");
      return;
    }

    setProcessing(true);
    try {
      stopCamera();
      const buffer = await file.arrayBuffer();
      const sha256 = await computeSha256Hex(buffer);

      let qualityNote = "PDF attached and checksum verified";
      let qualityOk = true;
      let width: number | undefined;
      let height: number | undefined;

      if (file.type.startsWith("image/")) {
        const res = await assessImageFile(file, mode);
        qualityNote = res.note;
        qualityOk = res.ok;
        width = res.width;
        height = res.height;
      }

      if (captured) revokeEvidenceUrl(captured);
      const previewUrl = file.type.startsWith("image/") ? URL.createObjectURL(file) : "";

      onCapture({
        previewUrl,
        fileName: file.name,
        fileMimeType: file.type,
        fileSizeBytes: file.size,
        fileSha256: sha256,
        source: "upload",
        qualityNote,
        qualityOk,
        width,
        height,
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleRetake = async () => {
    if (captured) revokeEvidenceUrl(captured);
    onClear();
    await startCamera();
  };

  const handleRemove = () => {
    if (captured) revokeEvidenceUrl(captured);
    onClear();
  };

  // Captured state preview
  if (captured) {
    const isPdf = captured.fileMimeType === "application/pdf";
    return (
      <div className="space-y-4">
        <div
          className={`relative overflow-hidden rounded-xl border border-slate-200 bg-slate-950 dark:border-slate-700 ${
            isSelfie ? "mx-auto max-w-md aspect-[4/3]" : "aspect-[1.586/1] max-w-xl"
          }`}
        >
          {isPdf ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 bg-slate-100 p-6 text-center dark:bg-slate-800/80">
              <FileText className="h-10 w-10 text-slate-600 dark:text-slate-300" />
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {captured.fileName}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  PDF Document · {formatBytes(captured.fileSizeBytes)}
                </p>
              </div>
            </div>
          ) : (
            <img
              src={captured.previewUrl}
              alt={isSelfie ? "Captured live selfie" : "Captured identity document"}
              className="h-full w-full object-contain"
            />
          )}
        </div>

        <div className="flex flex-wrap items-start justify-between gap-3 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
              {captured.qualityOk ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              )}
              <span>{captured.qualityNote}</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {captured.source === "camera" ? "Live camera" : "Uploaded file"} ·{" "}
              {formatBytes(captured.fileSizeBytes)} · SHA-256{" "}
              {captured.fileSha256.slice(0, 12)}…
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRetake}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retake
            </button>
            <button
              type="button"
              onClick={handleRemove}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-red-200 hover:text-red-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 dark:hover:border-red-900/60 dark:hover:text-red-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove
            </button>
          </div>
        </div>
      </div>
    );
  }

  const promptIndex = countdown === null ? 0 : countdown === 3 ? 0 : countdown === 2 ? 1 : 2;

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept={acceptAttr}
        onChange={handleFileChange}
        className="hidden"
        aria-label={isSelfie ? "Upload selfie image" : "Upload identity document"}
      />

      {/* Camera stage */}
      {cameraActive ? (
        <div className="space-y-3">
          <div
            className={`relative overflow-hidden rounded-xl border border-slate-300 bg-slate-950 dark:border-slate-700 ${
              isSelfie ? "mx-auto max-w-md aspect-[4/3]" : "aspect-[1.586/1] max-w-xl"
            }`}
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`h-full w-full object-cover ${isSelfie ? "scale-x-[-1]" : ""}`}
            />

            {/* Framing overlay */}
            {isSelfie ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <svg
                  viewBox="0 0 400 300"
                  className="h-full w-full"
                  aria-hidden="true"
                >
                  <defs>
                    <mask id="selfie-oval-mask">
                      <rect x="0" y="0" width="400" height="300" fill="white" />
                      <ellipse cx="200" cy="145" rx="82" ry="104" fill="black" />
                    </mask>
                  </defs>
                  <rect
                    x="0"
                    y="0"
                    width="400"
                    height="300"
                    fill="rgba(2, 6, 23, 0.52)"
                    mask="url(#selfie-oval-mask)"
                  />
                  <ellipse
                    cx="200"
                    cy="145"
                    rx="82"
                    ry="104"
                    fill="none"
                    stroke={countdown !== null ? "#10b981" : "rgba(255,255,255,0.85)"}
                    strokeWidth="2.5"
                    strokeDasharray={countdown !== null ? "none" : "6 5"}
                  />
                </svg>

                {countdown !== null && (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="text-6xl font-semibold text-white drop-shadow-md tabular-nums">
                      {countdown}
                    </span>
                  </div>
                )}

                <div className="absolute inset-x-0 bottom-3 px-4 text-center">
                  <span className="inline-block rounded-md bg-slate-950/75 px-3 py-1 text-xs font-medium text-white backdrop-blur-sm">
                    {SELFIE_PROMPTS[promptIndex]}
                  </span>
                </div>
              </div>
            ) : (
              <div className="pointer-events-none absolute inset-0 p-5 sm:p-7">
                <div className="relative h-full w-full rounded-lg border border-white/30">
                  <span className="absolute -left-px -top-px h-6 w-6 rounded-tl-lg border-l-2 border-t-2 border-emerald-400" />
                  <span className="absolute -right-px -top-px h-6 w-6 rounded-tr-lg border-r-2 border-t-2 border-emerald-400" />
                  <span className="absolute -bottom-px -left-px h-6 w-6 rounded-bl-lg border-b-2 border-l-2 border-emerald-400" />
                  <span className="absolute -bottom-px -right-px h-6 w-6 rounded-br-lg border-b-2 border-r-2 border-emerald-400" />
                </div>
                <div className="absolute inset-x-0 bottom-2 text-center">
                  <span className="inline-block rounded-md bg-slate-950/75 px-3 py-1 text-xs font-medium text-white backdrop-blur-sm">
                    Fit all four corners inside the frame, avoid glare
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3">
            {isSelfie ? (
              <button
                type="button"
                disabled={countdown !== null || processing}
                onClick={startSelfieCountdown}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500"
              >
                <Camera className="h-4 w-4" />
                {countdown !== null
                  ? `Capturing in ${countdown}…`
                  : processing
                    ? "Checking frame…"
                    : "Start live capture"}
              </button>
            ) : (
              <button
                type="button"
                disabled={processing}
                onClick={() => void captureFrame()}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500"
              >
                <Camera className="h-4 w-4" />
                {processing ? "Processing scan…" : "Capture ID"}
              </button>
            )}

            <button
              type="button"
              onClick={stopCamera}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <CameraOff className="h-4 w-4" />
              Close camera
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center dark:border-slate-700 dark:bg-slate-900/50">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-700 ring-1 ring-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700">
            <Camera className="h-5 w-5" />
          </div>
          <h4 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
            {isSelfie
              ? "Take a live selfie with your camera"
              : "Scan your identity document with your camera"}
          </h4>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-600 dark:text-slate-400">
            {isSelfie
              ? "We guide you with an oval frame and check lighting & resolution directly in your browser. Photos stay in memory until submitted."
              : "Use your camera to frame all four corners in good lighting, or upload a crisp PNG, JPEG, WebP, or PDF file (max 10 MB)."}
          </p>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              disabled={cameraStarting || processing}
              onClick={() => void startCamera()}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500"
            >
              <Camera className="h-4 w-4" />
              {cameraStarting
                ? "Starting camera…"
                : isSelfie
                  ? "Open camera"
                  : "Scan with camera"}
            </button>

            <button
              type="button"
              disabled={processing}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Upload className="h-4 w-4" />
              {allowPdf ? "Upload image or PDF" : "Upload photo instead"}
            </button>
          </div>
        </div>
      )}

      {(cameraError || uploadError) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="space-y-1">
            <p>{cameraError || uploadError}</p>
            {cameraError && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="font-medium underline underline-offset-2 hover:text-amber-950 dark:hover:text-white"
              >
                Choose a file to upload instead
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
