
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

// Custom ordered-dither matrix.
// Converts grayscale values into a controlled black-dot pattern.
const BAYER_MATRIX = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

async function createPrintImage(sourceBlob: Blob): Promise<Blob> {
  const imageUrl = URL.createObjectURL(sourceBlob);

  try {
    const image = new Image();
    image.src = imageUrl;

    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(
        new Error("Could not load photo strip."),
      );
    });

    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;

    const context = canvas.getContext("2d", {
      willReadFrequently: true,
    });

    if (!context) {
      throw new Error("Could not prepare print image.");
    }

    context.drawImage(image, 0, 0);

    const imageData = context.getImageData(
      0,
      0,
      canvas.width,
      canvas.height,
    );

    const pixels = imageData.data;

    // Brightness and contrast adjustments.
    // These are starting values and may need calibration.
    const brightness = 14;
    const contrast = 0.88;

    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const index = (y * canvas.width + x) * 4;

        const red = pixels[index];
        const green = pixels[index + 1];
        const blue = pixels[index + 2];

        // Perceived grayscale brightness.
        let gray =
          0.299 * red +
          0.587 * green +
          0.114 * blue;

        // Slightly brighten and soften contrast.
        gray = (gray - 128) * contrast + 128 + brightness;
        gray = Math.max(0, Math.min(255, gray));

        // Ordered dithering.
        const matrixValue =
          BAYER_MATRIX[y % 4][x % 4];

        const threshold =
          ((matrixValue + 0.5) / 16) * 255;

        const output = gray < threshold ? 0 : 255;

        pixels[index] = output;
        pixels[index + 1] = output;
        pixels[index + 2] = output;
        pixels[index + 3] = 255;
      }
    }

    context.putImageData(imageData, 0, 0);

    const processedBlob = await new Promise<Blob>(
      (resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(
              new Error("Could not export print image."),
            );
          }
        }, "image/png");
      },
    );

    return processedBlob;
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

export function PrintDialog({ imageUrl, onClose }: Props) {
  const [copiesText, setCopiesText] = useState("1");
  const [shareFile, setShareFile] = useState<File | null>(null);
  const [preparing, setPreparing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const leftPageRef = useRef(false);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const parsed = validatePrintCopies(copiesText);

  // Prepare a separate print-ready image.
  // The original preview remains unchanged.
  useEffect(() => {
    let active = true;

    async function prepareImage() {
      setPreparing(true);
      setShareFile(null);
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

        if (active) {
          setShareFile(file);
        }
      } catch (error) {
        if (active) {
          setMessage(
            error instanceof Error
              ? error.message
              : "Could not prepare photo strip. Please try again.",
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
    };
  }, [imageUrl]);

  // Preserve the original return-from-share-sheet behavior.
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
          Send your photo strip to BR RawPrinter to print.
        </p>

        <img
          src={imageUrl}
          alt="Print preview"
          className="export-modal-image"
        />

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
