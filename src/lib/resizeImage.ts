const MAX_LONG_EDGE = 1280;
const JPEG_QUALITY = 0.85;

/**
 * Resize/re-encode an image in the browser to control token usage and
 * latency before sending it to the AI extraction service.
 */
export async function resizeImageForUpload(file: File): Promise<File> {
  if (typeof document === "undefined") return file;
  if (!/^image\/(jpeg|png)$/.test(file.type)) {
    throw new Error("Only JPEG or PNG images are supported.");
  }

  const bitmap = await createImageBitmap(file);
  const scale = Math.min(
    1,
    MAX_LONG_EDGE / Math.max(bitmap.width, bitmap.height),
  );
  if (scale >= 1 && file.type === "image/jpeg") {
    bitmap.close?.();
    return file;
  }

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas not supported in this browser.");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY),
  );
  if (!blob) throw new Error("Could not compress the image.");
  return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", {
    type: "image/jpeg",
  });
}
