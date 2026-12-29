'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Box, Button, Typography } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PrintDocumentViewer, {
  cmToMm, getA4PageSizeMm, getPrintContentHeightMm, getPrintContentWidthMm,
  type PrintMarginsCm, type PrintOrientation,
} from '@/components/print/PrintDocumentViewer';
import { useAuth } from '@/context/AuthContext';
import { useIntranetPermissions } from '@/hooks/useIntranetPermissions';
import {
  codigosPorEtiqueta, etiquetaAltoMm, etiquetaAnchoMm, etiquetaCantidad, etiquetaFin, etiquetaInicio, etiquetasPorFila,
  generarEtiquetasInventario,
} from '@/lib/inventarioEtiquetas';

const margenVerticalInicialCm = Number(((getA4PageSizeMm('portrait').height - 7 * etiquetaAltoMm) / 20).toFixed(3));

export default function EtiquetasPreview({ year }: { year: number }) {
  const { user, loading: authLoading } = useAuth();
  const { can, loading: permissionLoading } = useIntranetPermissions();
  const [orientation, setOrientation] = useState<PrintOrientation>('portrait');
  const [margins, setMargins] = useState<PrintMarginsCm>({ top: margenVerticalInicialCm, bottom: margenVerticalInicialCm, left: 0.5, right: 0.5 });
  const [showOverflow, setShowOverflow] = useState(false);
  const etiquetas = useMemo(() => {
    const codigos = generarEtiquetasInventario();
    return Array.from({ length: Math.ceil(codigos.length / codigosPorEtiqueta) }, (_, index) =>
      codigos.slice(index * codigosPorEtiqueta, (index + 1) * codigosPorEtiqueta));
  }, []);
  const paper = getA4PageSizeMm(orientation);
  const width = getPrintContentWidthMm(paper, margins), height = getPrintContentHeightMm(paper, margins);
  const gap = width - etiquetasPorFila * etiquetaAnchoMm;
  const filas = Math.floor((height + 0.0001) / etiquetaAltoMm);
  const porHoja = filas * etiquetasPorFila;
  const pages = useMemo(() => {
    if (porHoja < 1 || gap < 0) return [];
    return Array.from({ length: Math.ceil(etiquetas.length / porHoja) }, (_, index) => etiquetas.slice(index * porHoja, (index + 1) * porHoja));
  }, [etiquetas, porHoja, gap]);
  const loading = authLoading || permissionLoading;
  const allowed = Boolean(user) && can('inventarios', 'view');
  const error = !loading && !allowed ? 'Necesitas iniciar sesión con permiso de Inventarios para ver las etiquetas.'
    : gap < 0 || filas < 1 ? 'Los márgenes seleccionados no permiten colocar las etiquetas. Reduce los márgenes en Configurar.' : null;

  return <PrintDocumentViewer title="Etiquetas" orientation={orientation} onOrientationChange={setOrientation}
    margins={margins} onMarginsChange={setMargins} showPageOverflow={showOverflow} onShowPageOverflowChange={setShowOverflow}
    loading={loading} error={error} canPrint={allowed && !error && pages.length > 0} pageSizeMm={paper} backgroundColor="transparent"
    filters={<>
      <Typography variant="body2">{etiquetaCantidad} códigos · {etiquetas.length} etiquetas · {etiquetaInicio}–{etiquetaFin} · {pages.length} hojas</Typography>
      <Button component={Link} href="/intranet/inventarios" size="small" startIcon={<ArrowBackIcon />}>Inventarios</Button>
    </>}
    globalStyles={{
      '.inventario-etiquetas-page': {
        padding: `${cmToMm(margins.top)}mm ${cmToMm(margins.right)}mm ${cmToMm(margins.bottom)}mm ${cmToMm(margins.left)}mm`,
        marginBottom: '18px', background: '#fff', boxShadow: '0 8px 24px rgba(15, 23, 42, 0.18)',
        overflow: showOverflow ? 'visible' : 'hidden',
        '@media print': {
          width: `${width}mm !important`, height: `${height}mm !important`, padding: '0 !important',
          margin: '0 !important', boxShadow: 'none !important', breakAfter: 'page',
          '&:last-child': { breakAfter: 'auto' },
        },
      },
      '.inventario-etiquetas-grid': {
        display: 'grid', gridTemplateColumns: `repeat(${etiquetasPorFila}, ${etiquetaAnchoMm}mm)`,
        gridAutoRows: `${etiquetaAltoMm}mm`, columnGap: `${Math.max(0, gap)}mm`, rowGap: 0,
        alignContent: 'start',
      },
      '.inventario-etiqueta': {
        width: `${etiquetaAnchoMm}mm`, height: `${etiquetaAltoMm}mm`, boxSizing: 'border-box',
        border: '1px solid #ddd', borderRadius: '7px', position: 'relative',
        display: 'grid', gridTemplateColumns: `repeat(${codigosPorEtiqueta}, minmax(0, 1fr))`,
        overflow: 'hidden', breakInside: 'avoid',
        fontFamily: 'Arial, Helvetica, sans-serif', fontWeight: 700, color: '#000', background: '#fff',
        '&::after': {
          content: '""', position: 'absolute', left: '50%', top: 0, bottom: 0,
          borderLeft: '1px solid #ddd', transform: 'translateX(-50%)', pointerEvents: 'none',
        },
        '@media print': { borderColor: 'transparent !important', '&::after': { borderColor: 'transparent !important' } },
      },
      '.inventario-etiqueta-mitad': {
        minWidth: 0, height: '100%', boxSizing: 'border-box', padding: '1mm 2mm',
        display: 'grid', gridTemplateRows: '4mm 4mm minmax(0, 1fr) 4.5mm',
        justifyItems: 'center', alignItems: 'center', overflow: 'hidden',
      },
      '.inventario-etiqueta-institucion': { fontSize: '12pt', lineHeight: 1, whiteSpace: 'nowrap' },
      '.inventario-etiqueta-anio': { fontSize: '11pt', lineHeight: 1, whiteSpace: 'nowrap' },
      '.inventario-etiqueta-barras': { display: 'block', width: '45mm', maxWidth: '100%', height: '100%' },
      '.inventario-etiqueta-codigo': { fontSize: '13pt', lineHeight: 1, letterSpacing: '0.25mm' },
    }}>
    {allowed && pages.map((page, index) => <Box className="print-page inventario-etiquetas-page" key={index}
      component="section" aria-label={`Hoja ${index + 1} de ${pages.length}`}>
      <Box className="inventario-etiquetas-grid">
        {page.map(pareja => <Box className="inventario-etiqueta" key={pareja[0].codigo}>
          {pareja.map(etiqueta => <Box className="inventario-etiqueta-mitad" key={etiqueta.codigo} data-codigo={etiqueta.codigo}>
          <span className="inventario-etiqueta-institucion">CETPRO SMP</span>
          <span className="inventario-etiqueta-anio">INVENTARIO: {year}</span>
          <svg className="inventario-etiqueta-barras" viewBox={`0 0 ${etiqueta.anchoBarras} 40`}
            preserveAspectRatio="none" shapeRendering="crispEdges" role="img" aria-label={`Código de barras ${etiqueta.codigo}`}>
            <path fill="#000" d={etiqueta.barras} />
          </svg>
          <span className="inventario-etiqueta-codigo">{etiqueta.codigo}</span>
          </Box>)}
        </Box>)}
      </Box>
    </Box>)}
  </PrintDocumentViewer>;
}
