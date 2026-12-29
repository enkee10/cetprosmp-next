import { BrowserMultiFormatOneDReader } from '@zxing/browser';
import { BarcodeFormat, BinaryBitmap, ChecksumException, DecodeHintType, FormatException, HybridBinarizer, NotFoundException, RGBLuminanceSource } from '@zxing/library';

export const isExpectedBarcodeError = (error: unknown) => error instanceof NotFoundException || error instanceof ChecksumException || error instanceof FormatException;

export class InventarioBarcodeReader extends BrowserMultiFormatOneDReader {
  constructor() {
    super(new Map<DecodeHintType, unknown>([
      [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]],
      [DecodeHintType.TRY_HARDER, true],
    ]), { delayBetweenScanAttempts: 200, delayBetweenScanSuccess: 500 });
  }

  override decodeFromCanvas(canvas: HTMLCanvasElement) {
    const { width, height } = canvas;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('No se pudo procesar la imagen de la cámara.');
    const pixels = context.getImageData(0, 0, width, height).data;
    const luminance = new Uint8ClampedArray(width * height);
    for (let i = 0; i < luminance.length; i++) {
      const offset = i * 4;
      luminance[i] = pixels[offset + 3] === 0 ? 255 : (pixels[offset] + 2 * pixels[offset + 1] + pixels[offset + 2]) / 4;
    }
    const decode = (data: Uint8ClampedArray, w: number, h: number) => this.decodeBitmap(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(data, w, h))));
    try {
      return decode(luminance, width, height);
    } catch (error) {
      if (!(error instanceof NotFoundException)) throw error;
    }
    // Rotate the pixels explicitly: the browser canvas luminance source in ZXing
    // cannot reliably rotate a frame after a failed TRY_HARDER attempt.
    const rotated = new Uint8ClampedArray(luminance.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      rotated[(width - x - 1) * height + y] = luminance[y * width + x];
    }
    return decode(rotated, height, width);
  }
}
