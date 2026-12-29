import type { Metadata } from 'next';
import EtiquetasPreview from '@/components/intranet/inventarios/EtiquetasPreview';

export const metadata: Metadata = { title: 'Etiquetas' };
export const dynamic = 'force-dynamic';

export default function EtiquetasPage() {
  const year = Number(new Intl.DateTimeFormat('en', { timeZone: 'America/Lima', year: 'numeric' }).format(new Date()));
  return <EtiquetasPreview year={year} />;
}
