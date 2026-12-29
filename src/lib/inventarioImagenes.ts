import type { ImagenBien } from './inventarios';
export type ImagenBienPendiente = ImagenBien & { contenido?: string };

export async function prepararImagenBien(file: File): Promise<ImagenBienPendiente> {
  if (!file.type.startsWith('image/') || file.size > 20 * 1024 * 1024) throw Error('Selecciona una imagen de hasta 20 MB.');
  const source = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = source; await image.decode();
    const alto = Math.max(1, Math.round(image.naturalHeight * 700 / image.naturalWidth));
    if (alto > 7000) throw Error('La imagen es demasiado alta para su ancho.');
    const canvas = document.createElement('canvas'); canvas.width = 700; canvas.height = alto;
    const context = canvas.getContext('2d'); if (!context) throw Error('No se pudo preparar la imagen.');
    context.fillStyle = '#fff'; context.fillRect(0, 0, 700, alto); context.drawImage(image, 0, 0, 700, alto);
    const contenido = canvas.toDataURL('image/jpeg', 0.9);
    if (contenido.length > 2_800_000) throw Error('La imagen supera el tamaño permitido. Elige otra fotografía.');
    const ratio = Math.min(160 / 700, 160 / alto);
    const thumb = document.createElement('canvas'); thumb.width = Math.max(1, Math.round(700 * ratio)); thumb.height = Math.max(1, Math.round(alto * ratio));
    thumb.getContext('2d')!.drawImage(canvas, 0, 0, thumb.width, thumb.height);
    return { id: crypto.randomUUID(), url: contenido, miniaturaUrl: thumb.toDataURL('image/jpeg', 0.8), ancho: 700, alto, contenido };
  } finally { URL.revokeObjectURL(source); }
}
