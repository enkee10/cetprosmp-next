'use client';
import { useCallback, useEffect, useState } from 'react';
import { getInventarioSesion } from '@/lib/inventariosApi';
import type { InventarioSesion } from '@/lib/inventarios';

export function useInventarioSesion() {
  const [sesion, setSesion] = useState<InventarioSesion | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try { const { data } = await getInventarioSesion(); setSesion(data); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo consultar el inventario.'); }
  }, []);
  useEffect(() => {
    void reload();
    const refresh = () => { if (document.visibilityState === 'visible') void reload(); };
    const interval = window.setInterval(refresh, 15000);
    window.addEventListener('focus', refresh); document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(interval); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [reload]);
  return { sesion, setSesion, reload, error };
}
