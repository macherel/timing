/**
 * A photo chosen for the portrait of a finalist, made smaller before it is sent: a JPEG at most PORTRAIT_SIZE pixels
 * high or wide, whatever the size of the photo of a phone. Its proportions are kept: the live page crops it.
 */
export const PORTRAIT_SIZE = 900;

export async function portraitImage(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, PORTRAIT_SIZE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d')!;
    // A transparent PNG on white, as JPEG has no transparency
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('JPEG'))), 'image/jpeg', 0.86));
  } finally {
    bitmap.close();
  }
}
