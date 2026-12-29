'use client';
import { useState } from 'react';
import { Alert, Box, LinearProgress } from '@mui/material';
import Modal1 from '@/components/Modal1';
import type { ImagenBien } from '@/lib/inventarios';

export default function ImagenBienModal({ imagen, descripcion, onClose }: { imagen: ImagenBien; descripcion: string; onClose: () => void }) {
  const [loading, setLoading] = useState(true), [error, setError] = useState(false);
  return <Modal1 open maxWidth={740} title={`Imagen · ${descripcion || 'Bien'}`} onClose={onClose}>
    {loading && <LinearProgress aria-label="Cargando imagen del bien" />}
    {error && <Alert severity="error">No se pudo abrir la imagen.</Alert>}
    <Box component="img" src={imagen.url} alt={descripcion || 'Imagen del bien'} loading="lazy" decoding="async"
      onLoad={() => setLoading(false)} onError={() => { setLoading(false); setError(true); }}
      sx={{ display: error ? 'none' : 'block', width: imagen.ancho, maxWidth: '100%', height: 'auto', mx: 'auto' }} />
  </Modal1>;
}
