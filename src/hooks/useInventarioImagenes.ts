'use client';
import { useEffect, useState } from 'react';
import { getImagenesBienes } from '@/lib/inventariosApi';
import type { BienKey, ImagenesBienResult } from '@/lib/inventarios';

export function useInventarioImagenes(bienes: BienKey[], habilitado = true, soloPrimera = false) {
  const [datos, setDatos] = useState<Record<string, ImagenesBienResult>>({});
  const [loading, setLoading] = useState(habilitado && bienes.length > 0), [error, setError] = useState(''), [revision, setRevision] = useState(0);
  const key = JSON.stringify(bienes);
  useEffect(() => {
    let active = true;
    setDatos({}); setError(''); setLoading(habilitado && bienes.length > 0);
    if (!habilitado || key === '[]') return;
    const timer = window.setTimeout(() => {
      void getImagenesBienes({ bienes: JSON.parse(key), soloPrimera }).then(({ data }) => {
        if (active) setDatos(data.imagenes);
      }).catch(() => { if (active) setError('No se pudieron cargar las imágenes.'); }).finally(() => { if (active) setLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [key, habilitado, soloPrimera, revision]);
  return { datos, loading, error, reload: () => setRevision(n => n + 1) };
}
