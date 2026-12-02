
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

// Target width for a typical 80mm, 203 DPI thermal printer.
const PRINT_WIDTH = 576;

// Photo tone adjustments.
const BRIGHTNESS = 22;
const CONTRAST = 0.82;
const SHADOW_LIFT = 55;
const GAMMA = 0.78;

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

    // Resize to the intended thermal print width first.
    const width = PRINT_WIDTH;
    const height = Math.max(
      1,
      Math.round(
        image.naturalHeight *
        (width / image.naturalWidth),
      ),
    );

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
    const gray = new Float32Array(width * height);

    // Step 1: Convert to grayscale and lift dark tones.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = (y * width + x) * 4;

        const red = pixels[index];
        const green = pixels[index + 1];
        const blue = pixels[index + 2];
        const alpha = pixels[index + 3] / 255;

        // Blend transparency against white.
        const r = red * alpha + 255 * (1 - alpha);
        const g = green * alpha + 255 * (1 - alpha);
        const b = blue * alpha + 255 * (1 - alpha);

        let value =
          0.299 * r +
          0.587 * g +
          0.114 * b;

        // Soften overall contrast.
        value =
          (value - 128) * CONTRAST +
          128 +
          BRIGHTNESS;

        value = Math.max(0, Math.min(255, value));

        // Lift shadows without excessively brightening highlights.
        const normalized = value / 255;
        const shadow =
          SHADOW_LIFT *
          Math.pow(1 - normalized, 2);

        value = Math.min(255, value + shadow);

        // Lift darker and middle tones.
        value =
          255 * Math.pow(value / 255, GAMMA);

        gray[y * width + x] =
          Math.max(0, Math.min(255, value));
      }
    }

    // Step 2: Floyd-Steinberg error diffusion.
    // Serpentine scanning reduces directional artifacts.
    const output = new Uint8ClampedArray(
      width * height * 4,
    );

    const threshold = 128;

    for (let y = 0; y < height; y++) {
      const leftToRight = y % 2 === 0;

      const start = leftToRight ? 0 : width - 1;
      const end = leftToRight ? width : -1;
      const step = leftToRight ? 1 : -1;

      for (
        let x = start;
        x !== end;
        x += step
      ) {
        const index = y * width + x;

        const oldValue = Math.max(
          0,
          Math.min(255, gray[index]),
        );

        // 0 = black, 255 = white.
        const newValue =
          oldValue < threshold ? 0 : 255;

        const error = oldValue - newValue;

        gray[index] = newValue;

        const forwardX = x + step;
        const backX = x - step;

        // 7/16 to the next pixel in the current row.
        if (forwardX >= 0 && forwardX < width) {
          gray[y * width + forwardX] +=
            error * (7 / 16);
        }

        if (y + 1 < height) {
          // 3/16 to the lower backward pixel.
          if (backX >= 0 && backX < width) {
            gray[(y + 1) * width + backX] +=
              error * (3 / 16);
          }

          // 5/16 to the pixel directly below.
          gray[(y + 1) * width + x] +=
            error * (5 / 16);

          // 1/16 to the lower forward pixel.
          if (forwardX >= 0 && forwardX < width) {
            gray[(y + 1) * width + forwardX] +=
              error * (1 / 16);
          }
        }
      }
    }

    // Step 3: Create the final monochrome PNG.
    for (let i = 0; i < gray.length; i++) {
      const value = gray[i] < 128 ? 0 : 255;
      const index = i * 4;

      output[index] = value;
      output[index + 1] = value;
      output[index + 2] = value;
      output[index + 3] = 255;
    }

    imageData.data.set(output);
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
  const [printPreviewUrl, setPrintPreviewUrl] =
    useState<string | null>(null);
  const [preparing, setPreparing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const leftPageRef = useRef(false);
  const parsed = validatePrintCopies(copiesText);

  // Prepare the actual print image and its preview.
  useEffect(() => {
    let active = true;
    let generatedPreviewUrl: string | null = null;

    async function prepareImage() {
      setPreparing(true);
      setShareFile(null);
      setPrintPreviewUrl(null);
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

        generatedPreviewUrl =
          URL.createObjectURL(processedBlob);

        if (active) {
          setShareFile(file);
          setPrintPreviewUrl(generatedPreviewUrl);
        } else {
          URL.revokeObjectURL(generatedPreviewUrl);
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

      if (generatedPreviewUrl) {
        URL.revokeObjectURL(generatedPreviewUrl);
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
          Preview your print-ready photo before sending it.
        </p>

        {printPreviewUrl ? (
          <>
            <p className="soft-note">
              Actual thermal print preview
            </p>

            <img
              src={printPreviewUrl}
              alt="Processed thermal print preview"
              className="export-modal-image"
            />
          </>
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
          Select 80 mm paper in BR RawPrinter.
        </p>

        {preparing && (
          <p className="soft-note" role="status">
            Preparing print-ready photo...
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
