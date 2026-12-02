
"use client";

import { useEffect, useRef, useState } from "react";
import { MAX_COPIES, MIN_COPIES } from "@/lib/copies";
import {
  sharePrintAdapter,
  validatePrintCopies,
} from "@/lib/print";

type Props = {
  imageUrl: string;
  onClose: () => void;
};

const BRIGHTNESS = 12;
const CONTRAST = 0.88;
const SHADOW_LIFT = 48;
const GAMMA = 0.78;

function pixelNoise(x: number, y: number): number {
  let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n ^= n >>> 16;
  return (n >>> 0) / 4294967295 * 255;
}

async function createPrintImage(sourceBlob: Blob): Promise<Blob> {
  const objectUrl = URL.createObjectURL(sourceBlob);

  try {
    const image = new Image();
    image.src = objectUrl;
    await image.decode();

    // Keep the original image dimensions.
    const width = image.naturalWidth;
    const height = image.naturalHeight;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d", {
      willReadFrequently: true,
    });

    if (!context) {
      throw new Error("Could not prepare print image.");
    }

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);

    const imageData = context.getImageData(0, 0, width, height);
    const pixels = imageData.data;

    // First pass: improve grayscale tones.
    const gray = new Float32Array(width * height);

    for (let i = 0; i < width * height; i++) {
      const index = i * 4;
      const alpha = pixels[index + 3] / 255;

      const r = pixels[index] * alpha + 255 * (1 - alpha);
      const g = pixels[index + 1] * alpha + 255 * (1 - alpha);
      const b = pixels[index + 2] * alpha + 255 * (1 - alpha);

      let value = 0.299 * r + 0.587 * g + 0.114 * b;

      value = (value - 128) * CONTRAST + 128 + BRIGHTNESS;

      const normalized = Math.max(0, Math.min(255, value)) / 255;

      value += SHADOW_LIFT * Math.pow(1 - normalized, 2);
      value = 255 * Math.pow(
        Math.max(0, Math.min(255, value)) / 255,
        GAMMA,
      );

      gray[i] = Math.max(0, Math.min(255, value));
    }

    // Second pass: create a fine, irregular black-and-white texture.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const index = i * 4;

        const value = gray[i];
        const threshold = pixelNoise(x, y);
        const output = value > threshold ? 255 : 0;

        pixels[index] = output;
        pixels[index + 1] = output;
        pixels[index + 2] = output;
        pixels[index + 3] = 255;
      }
    }

    context.putImageData(imageData, 0, 0);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Could not export print image."));
        },
        "image/png",
      );
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function PrintDialog({ imageUrl, onClose }: Props) {
  const [copiesText, setCopiesText] = useState("1");
  const [shareFile, setShareFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const leftPageRef = useRef(false);
  const parsed = validatePrintCopies(copiesText);

  useEffect(() => {
    let active = true;
    let generatedUrl: string | null = null;

    async function prepareImage() {
      setPreparing(true);
      setShareFile(null);
      setPreviewUrl(null);
      setMessage("");

      try {
        const response = await fetch(imageUrl);

        if (!response.ok) {
          throw new Error("Photo strip could not be loaded.");
        }

        const originalBlob = await response.blob();
        const processedBlob = await createPrintImage(originalBlob);

        const file = new File(
          [processedBlob],
          "kixclicks-photo-strip.png",
          { type: "image/png" },
        );

        generatedUrl = URL.createObjectURL(processedBlob);

        if (active) {
          setShareFile(file);
          setPreviewUrl(generatedUrl);
        } else {
          URL.revokeObjectURL(generatedUrl);
        }
      } catch (error) {
        if (active) {
          setMessage(
            error instanceof Error
              ? error.message
              : "Could not prepare photo strip.",
          );
        }
      } finally {
        if (active) setPreparing(false);
      }
    }

    prepareImage();

    return () => {
      active = false;
      if (generatedUrl) URL.revokeObjectURL(generatedUrl);
    };
  }, [imageUrl]);

  useEffect(() => {
    function markAway() {
      leftPageRef.current = true;
    }

    function recoverAfterReturn() {
      if (!leftPageRef.current) return;
      leftPageRef.current = false;
      setBusy(false);
      window.location.reload();
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") {
        markAway();
      } else {
        recoverAfterReturn();
      }
    }

    window.addEventListener("blur", markAway);
    window.addEventListener("focus", recoverAfterReturn);
    window.addEventListener("pagehide", markAway);
    window.addEventListener("pageshow", recoverAfterReturn);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("blur", markAway);
      window.removeEventListener("focus", recoverAfterReturn);
      window.removeEventListener("pagehide", markAway);
      window.removeEventListener("pageshow", recoverAfterReturn);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  async function onPrint() {
    if (!shareFile || busy || !parsed.ok) return;

    setBusy(true);
    setMessage("");

    try {
      const result = await sharePrintAdapter.print({
        imageUrl,
        shareFile,
        copies: parsed.copies,
        paperWidthMm: 80,
        grayscale: false,
        paperPreset: "thermal-80",
      });

      setMessage(result.message);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Printing failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="export-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="print-dialog-title"
      onClick={onClose}
    >
      <div
        className="export-modal-card print-dialog-card"
        onClick={(event) => event.stopPropagation()}
      >
        <p id="print-dialog-title" className="export-modal-title">
          Print photo strip
        </p>

        <p className="export-modal-hint">
          Preview your enhanced print before sending it.
        </p>

        {previewUrl ? (
          <img
            src={previewUrl}
            alt="Enhanced thermal print preview"
            className="export-modal-image"
          />
        ) : (
          <img
            src={imageUrl}
            alt="Original photo preview"
            className="export-modal-image"
          />
        )}

        <label className="control-label spaced" htmlFor="copies">
          Copies
        </label>

        <div className="copy-stepper">
          <button
            type="button"
            className="secondary-button"
            onClick={() =>
              parsed.ok &&
              setCopiesText(String(Math.max(MIN_COPIES, parsed.copies - 1)))
            }
            disabled={busy}
          >
            -
          </button>

          <input
            id="copies"
            inputMode="numeric"
            value={copiesText}
            onChange={(event) => setCopiesText(event.target.value)}
            aria-invalid={!parsed.ok}
          />

          <button
            type="button"
            className="secondary-button"
            onClick={() =>
              parsed.ok &&
              setCopiesText(String(Math.min(MAX_COPIES, parsed.copies + 1)))
            }
            disabled={busy}
          >
            +
          </button>
        </div>

        <p className="soft-note">
          {parsed.ok
            ? `${parsed.copies} cop${parsed.copies === 1 ? "y" : "ies"} selected. Set the same number in BR RawPrinter.`
            : parsed.error}
        </p>

        <p className="soft-note">
          Select 80 mm paper and Normal filter in BR RawPrinter.
        </p>

        {preparing && (
          <p className="soft-note" role="status">
            Preparing enhanced photo...
          </p>
        )}

        {message && (
          <p className="soft-note" role="status">
            {message}
          </p>
        )}

        <div className="export-modal-actions">
          <button
            type="button"
            className="primary-button full"
            onClick={onPrint}
            disabled={busy || preparing || !shareFile || !parsed.ok}
          >
            {preparing ? "Preparing..." : busy ? "Opening..." : "PRINT"}
          </button>

          <button
            type="button"
            className="secondary-button full"
            onClick={onClose}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
