import InventariosClient from '@/components/intranet/inventarios/InventariosClient';
import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  title: 'Bienes', applicationName: 'Bienes - CETPRO SMP', manifest: '/bienes/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'Bienes', statusBarStyle: 'default' },
  icons: { icon: '/bienes/icons/icon-192.png', apple: '/bienes/icons/icon-192.png' },
};
export const viewport: Viewport = { themeColor: '#164863' };

export default function BienesPage() {
  return <InventariosClient bienesInstitucion />;
}
