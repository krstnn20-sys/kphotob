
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

// Gentle photo adjustments.
const BRIGHTNESS = 8;
const CONTRAST = 0.90;
const SHADOW_LIFT = 28;
const GAMMA = 0.90;

async function createPrintImage(sourceBlob: Blob): Promise<Blob> {
  const objectUrl = URL.createObjectURL(sourceBlob);

  try {
    const image = new Image();
    image.src = objectUrl;

    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () =>
        reject(new Error("Could not load photo strip."));
    });

    // Preserve original image dimensions.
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

    const imageData = context.getImageData(
      0,
      0,
      width,
      height,
    );

    const pixels = imageData.data;

    // Convert to grayscale and gently improve dark tones.
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3] / 255;

      const red = pixels[i] * alpha + 255 * (1 - alpha);
      const green = pixels[i + 1] * alpha + 255 * (1 - alpha);
      const blue = pixels[i + 2] * alpha + 255 * (1 - alpha);

      let gray =
        0.299 * red +
        0.587 * green +
        0.114 * blue;

      // Gentle contrast and brightness adjustment.
      gray =
        (gray - 128) * CONTRAST +
        128 +
        BRIGHTNESS;

      gray = Math.max(0, Math.min(255, gray));

      // Lift darker areas without adding random dots.
      const normalized = gray / 255;

      gray +=
        SHADOW_LIFT *
        Math.pow(1 - normalized, 2);

      // Smooth tonal adjustment.
      gray =
        255 *
        Math.pow(
          Math.max(0, Math.min(255, gray)) / 255,
          GAMMA,
        );

      gray = Math.max(0, Math.min(255, gray));

      // Keep continuous grayscale values.
      pixels[i] = gray;
      pixels[i + 1] = gray;
      pixels[i + 2] = gray;
      pixels[i + 3] = 255;
    }

    context.putImageData(imageData, 0, 0);

    const processedBlob = await new Promise<Blob>(
      (resolve, reject) => {
        canvas.toBlob(
          (blob) => {
            if (blob) {
              resolve(blob);
            } else {
              reject(
                new Error("Could not export print image."),
              );
            }
          },
          "image/png",
        );
      },
    );

    return processedBlob;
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

  // Prepare the enhanced image and preview.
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

        const processedBlob =
          await createPrintImage(originalBlob);

        const file = new File(
          [processedBlob],
          "kixclicks-photo-strip.png",
          { type: "image/png" },
        );

        generatedUrl =
          URL.createObjectURL(processedBlob);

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
        if (active) {
          setPreparing(false);
        }
      }
    }

    prepareImage();

    return () => {
      active = false;

      if (generatedUrl) {
        URL.revokeObjectURL(generatedUrl);
      }
    };
  }, [imageUrl]);

  // Preserve return-from-share-sheet behavior.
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

    document.addEventListener(
      "visibilitychange",
      handleVisibilityChange,
    );

    return () => {
      window.removeEventListener("blur", markAway);
      window.removeEventListener("focus", recoverAfterReturn);
      window.removeEventListener("pagehide", markAway);
      window.removeEventListener("pageshow", recoverAfterReturn);

      document.removeEventListener(
        "visibilitychange",
        handleVisibilityChange,
      );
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
        error instanceof Error
          ? error.message
          : "Printing failed.",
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
        <p
          id="print-dialog-title"
          className="export-modal-title"
        >
          Print photo strip
        </p>

        <p className="export-modal-hint">
          Preview your enhanced photo before sending it.
        </p>

        {previewUrl ? (
          <img
            src={previewUrl}
            alt="Enhanced grayscale photo preview"
            className="export-modal-image"
          />
        ) : (
          <img
            src={imageUrl}
            alt="Original photo preview"
            className="export-modal-image"
          />
        )}

        <label
          className="control-label spaced"
          htmlFor="copies"
        >
          Copies
        </label>

        <div className="copy-stepper">
          <button
            type="button"
            className="secondary-button"
            onClick={() =>
              parsed.ok &&
              setCopiesText(
                String(
                  Math.max(
                    MIN_COPIES,
                    parsed.copies - 1,
                  ),
                ),
              )
            }
            disabled={busy}
          >
            -
          </button>

          <input
            id="copies"
            inputMode="numeric"
            value={copiesText}
            onChange={(event) =>
              setCopiesText(event.target.value)
            }
            aria-invalid={!parsed.ok}
          />

          <button
            type="button"
            className="secondary-button"
            onClick={() =>
              parsed.ok &&
              setCopiesText(
                String(
                  Math.min(
                    MAX_COPIES,
                    parsed.copies + 1,
                  ),
                ),
              )
            }
            disabled={busy}
          >
            +
          </button>
        </div>

        <p className="soft-note">
          {parsed.ok
            ? `${parsed.copies} cop${
                parsed.copies === 1 ? "y" : "ies"
              } selected. Set the same number in BR RawPrinter.`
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
            disabled={
              busy ||
              preparing ||
              !shareFile ||
              !parsed.ok
            }
          >
            {preparing
              ? "Preparing..."
              : busy
                ? "Opening..."
                : "PRINT"}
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
