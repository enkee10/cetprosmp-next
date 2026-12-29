'use client';
import { Alert, Box, Button, LinearProgress, Stack, Typography } from '@mui/material';
import type { ColaInventario } from '@/hooks/useInventarioLecturas';
import type { InventarioSesion } from '@/lib/inventarios';
import type { LecturaInventario } from '@/lib/inventarioLecturas';

const estados = { pendiente: 'Pendiente', enviando: 'Registrando', confirmado: 'Confirmado', error: 'Error', nuevo: 'Falta completar ficha' };

export default function InventarioLecturas({ cola, sesion, onComplete }: {
  cola: ColaInventario; sesion: InventarioSesion | null; onComplete: (job: LecturaInventario) => void;
}) {
  const pendientes = cola.jobs.filter(job => job.estado === 'pendiente' || job.estado === 'enviando').length;
  const errores = cola.jobs.filter(job => job.estado === 'error').length;
  const nuevos = cola.jobs.filter(job => job.estado === 'nuevo').length;
  const confirmados = cola.jobs.filter(job => job.estado === 'confirmado');
  const visibles = cola.jobs.filter(job => job.estado !== 'confirmado' || confirmados.slice(-5).includes(job));
  return <Stack gap={0.5} aria-label="Cola de lecturas">
    {cola.error && <Alert severity="error">{cola.error}</Alert>}
    {visibles.length > 0 && <>
      <Typography role="status" variant="body2">{pendientes} pendientes · {confirmados.length} confirmadas · {nuevos} por completar · {errores} con error</Typography>
      {!sesion?.activa && pendientes > 0 && <Typography variant="body2">Las lecturas pendientes continuarán al reanudar el inventario.</Typography>}
      {cola.jobs.some(job => job.estado === 'enviando') && <LinearProgress aria-label="Registrando lecturas en cola" />}
      <Box sx={{ maxHeight: 180, overflowY: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
        {visibles.slice().reverse().map(job => <Stack key={job.id} direction="row" alignItems="center" gap={1}
          sx={{ p: 0.75, borderBottom: 1, borderColor: 'divider' }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="body2" fontWeight={700}>{job.codigo} · {estados[job.estado]}</Typography>
            <Typography variant="caption" sx={{ overflowWrap: 'anywhere' }}>{job.mensaje || job.destino.label}</Typography>
          </Box>
          {job.estado === 'error' && <Button size="small" disabled={!sesion?.activa || sesion.id !== job.campaniaId}
            onClick={() => { void cola.retry(job.id).catch(() => {}); }}>Reintentar</Button>}
          {job.estado === 'nuevo' && <Button size="small" disabled={!sesion?.activa || sesion.id !== job.campaniaId} onClick={() => onComplete(job)}>Completar ficha</Button>}
        </Stack>)}
      </Box>
    </>}
  </Stack>;
}
