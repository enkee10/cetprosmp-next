'use client';
import { useState } from 'react';
import { Alert, Button, Divider, Stack, Typography } from '@mui/material';
import Modal1 from '@/components/Modal1';
import { useInventarioSesion } from '@/hooks/useInventarioSesion';
import { setInventarioSesion } from '@/lib/inventariosApi';

export default function InventarioSettings({ canEdit }: { canEdit: boolean }) {
  const { sesion, setSesion, error: loadError, reload } = useInventarioSesion();
  const [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function change(accion: 'nuevo' | 'pausar' | 'reanudar') {
    if (!sesion || busy) return;
    setBusy(true); setError('');
    try { const { data } = await setInventarioSesion({ accion, campaniaId: sesion.id, solicitudId: crypto.randomUUID() }); setSesion(data); setConfirm(false); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo cambiar el inventario.'); void reload(); }
    finally { setBusy(false); }
  }
  return <Stack spacing={1.5}>
    <Typography variant="h6" component="h2">Inventario</Typography><Divider />
    {(error || loadError) && <Alert severity="error" action={<Button onClick={() => void reload()}>Reintentar</Button>}>{error || loadError}</Alert>}
    <Typography>{sesion?.id ? `Inventario ${sesion.numero} · ${sesion.activa ? 'En curso' : 'Pausado'}` : 'Sin inventario iniciado'}</Typography>
    <Stack direction="row" gap={1} flexWrap="wrap">
      {sesion?.id && <Button variant="outlined" disabled={!canEdit || busy} onClick={() => void change(sesion.activa ? 'pausar' : 'reanudar')}>{sesion.activa ? 'Pausar inventario' : 'Reanudar inventario'}</Button>}
      <Button variant="outlined" disabled={!canEdit || busy || !sesion} onClick={() => setConfirm(true)}>Comenzar nuevo inventario</Button>
    </Stack>
    <Modal1 open={confirm} maxWidth="sm" title="Comenzar nuevo inventario" onClose={() => { if (!busy) setConfirm(false); }}>
      <Typography>Todos los bienes volverán a mostrarse como pendientes de verificación. Se conservarán sus asignaciones actuales y el historial de transferencias.</Typography>
      <Stack direction="row" gap={1} justifyContent="flex-end" sx={{ mt: 2 }}><Button disabled={busy} onClick={() => setConfirm(false)}>Cancelar</Button><Button variant="contained" disabled={busy} onClick={() => void change('nuevo')}>{busy ? 'Comenzando…' : 'Confirmar nuevo inventario'}</Button></Stack>
    </Modal1>
  </Stack>;
}
