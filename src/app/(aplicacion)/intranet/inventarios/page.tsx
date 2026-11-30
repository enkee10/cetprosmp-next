import { notFound } from 'next/navigation';
import InventariosClient from '@/components/intranet/inventarios/InventariosClient';
import { inventariosLocalesHabilitados } from '@/lib/inventarios';

export default function InventariosPage() {
  if (!inventariosLocalesHabilitados()) notFound();
  return <InventariosClient />;
}
