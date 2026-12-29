import JsBarcode from 'jsbarcode';

export const etiquetaInicio = 207000;
export const etiquetaCantidad = 500;
export const etiquetaFin = etiquetaInicio + etiquetaCantidad - 1;
export const etiquetaAnchoMm = 99;
export const etiquetaAltoMm = 38.1;
export const etiquetasPorFila = 2;
export const codigosPorEtiqueta = 2;

export type EtiquetaInventario = { codigo: string; barras: string; anchoBarras: number };

export function generarEtiquetasInventario(): EtiquetaInventario[] {
  return Array.from({ length: etiquetaCantidad }, (_, index) => {
    const codigo = String(etiquetaInicio + index);
    const barcode: { encodings?: { data: string }[] } = {};
    JsBarcode(barcode, codigo, { format: 'CODE128', displayValue: false, margin: 0 });
    const bits = barcode.encodings!.map(encoding => encoding.data).join('');
    // Ten empty modules on each side keep the barcode readable by a scanner.
    const quietZone = 10;
    const barras = Array.from(bits.matchAll(/1+/g), match => {
      const x = quietZone + match.index!, width = match[0].length;
      return `M${x} 0h${width}v40h-${width}z`;
    }).join('');
    return { codigo, barras, anchoBarras: bits.length + quietZone * 2 };
  });
}
