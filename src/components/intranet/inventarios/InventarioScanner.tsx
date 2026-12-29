'use client';
import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { keyframes } from '@emotion/react';
import Modal1 from '@/components/Modal1';
import FichaBienDialog from './FichaBienDialog';
import { getBienPorCodigo, saveBien } from '@/lib/inventariosApi';
import type { BienInstitucional, InventarioSesion, InventoryKey } from '@/lib/inventarios';
import type { ColaInventario } from '@/hooks/useInventarioLecturas';
import type { LecturaInventario } from '@/lib/inventarioLecturas';
import InventarioLecturas from './InventarioLecturas';

const scanSweep = keyframes`
  0%, 100% { transform: translate3d(0, 8%, 0); }
  50% { transform: translate3d(0, 92%, 0); }
`;

export default function InventarioScanner({ sesion, destino, cola, jobId, onClose }: {
  sesion: InventarioSesion; destino: InventoryKey & { label: string }; cola: ColaInventario; jobId?: string; onClose: () => void;
}) {
  const [preview, setPreview] = useState<HTMLVideoElement | null>(null);
  const last = useRef<{ code: string; seen: number } | null>(null);
  const [error, setError] = useState('');
  const [cameraError, setCameraError] = useState(''), [attempt, setAttempt] = useState(0), [cameraReady, setCameraReady] = useState(false);
  const [nuevo, setNuevo] = useState<LecturaInventario | null>(null);
  const [ultima, setUltima] = useState<{ codigo: string; id: string | null } | null>(null);
  const capture = useRef(0);
  const [editar, setEditar] = useState<(BienInstitucional & { inventarioNombre: string }) | null>(null), [abriendoFicha, setAbriendoFicha] = useState(false);
  const skipped = useRef(new Set<string>());
  const enabled = sesion.activa;
  useEffect(() => {
    if (!enabled || nuevo || editar || abriendoFicha) return;
    const pending = cola.jobs.find(job => job.id === jobId && job.estado === 'nuevo' && !skipped.current.has(job.id)) ?? cola.jobs.find(job =>
      job.estado === 'nuevo' && job.campaniaId === sesion.id && !skipped.current.has(job.id));
    if (pending) setNuevo(pending);
  }, [cola.jobs, enabled, nuevo, editar, abriendoFicha, sesion.id, jobId]);
  async function process(code: string) {
    if (!enabled || nuevo || editar || abriendoFicha) return;
    if (!/^\d{6}$/.test(code)) return;
    if (last.current?.code === code) { last.current.seen = Date.now(); return; }
    last.current = { code, seen: Date.now() }; setError('');
    const readingId = ++capture.current;
    setUltima({ codigo: code, id: null });
    try {
      const id = await cola.enqueue(code, destino, sesion.id);
      if (capture.current === readingId) setUltima({ codigo: code, id });
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo registrar la lectura. Puedes volver a intentarlo.'); }
  }
  const read = useRef(process); read.current = process;
  useEffect(() => {
    setCameraReady(false);
    if (!enabled || nuevo || editar || abriendoFicha || !preview) return;
    let cancelled = false;
    let controls: { stop: () => void } | undefined;
    setCameraError('');
    void import('@/lib/inventarioBarcodeReader').then(async ({ InventarioBarcodeReader, isExpectedBarcodeError }) => {
      if (cancelled) return;
      const reader = new InventarioBarcodeReader();
      let failed = false;
      const result = await reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }, preview, (result, readError) => {
        if (cancelled) return;
        if (readError && !isExpectedBarcodeError(readError)) {
          failed = true; setCameraReady(false); setCameraError('La lectura se interrumpió. Pulsa Reintentar para volver a abrir la cámara.'); return;
        }
        if (result) void read.current(result.getText().trim());
        else if (last.current && Date.now() - last.current.seen > 1500) last.current = null;
      });
      if (cancelled) result.stop(); else { controls = result; setCameraReady(!failed); }
    }).catch(() => { if (!cancelled) setCameraError('No se pudo abrir la cámara. Revisa el permiso de cámara y usa una conexión HTTPS o localhost.'); });
    return () => {
      cancelled = true; controls?.stop();
      const stream = preview.srcObject;
      if (stream instanceof MediaStream) stream.getTracks().forEach(track => track.stop());
    };
  }, [enabled, Boolean(nuevo), Boolean(editar), abriendoFicha, attempt, preview]);

  const reading = enabled && cameraReady && !nuevo && !editar && !abriendoFicha && !cameraError;
  const ultimaGuardada = ultima ? cola.jobs.find(job => job.id === ultima.id) : cola.jobs.slice().reverse().find(job => job.campaniaId === sesion.id);
  const codigoUltimo = ultima?.codigo ?? ultimaGuardada?.codigo;
  async function abrirEdicion() {
    if (!codigoUltimo || ultimaGuardada?.estado !== 'confirmado' || abriendoFicha) return;
    setAbriendoFicha(true); setError('');
    try { const { data } = await getBienPorCodigo({ codigo: codigoUltimo }); setEditar(data); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo abrir la ficha. Vuelve a intentarlo.'); }
    finally { setAbriendoFicha(false); }
  }

  return <>
    <Modal1 open maxWidth="sm" closeOnlyWithButton disableEnforceFocus={Boolean(nuevo || editar)} title="Escanear bienes" onClose={onClose}>
      <Stack spacing={1.5}>
        <Typography fontWeight={700}>{destino.label}</Typography>
        {!enabled && <Alert severity="warning">El inventario está pausado. Puedes cerrar este escáner con la X.</Alert>}
        {error && <Alert severity="error">{error}</Alert>}
        {cameraError && <Alert severity="warning" action={<Button onClick={() => setAttempt(n => n + 1)}>Reintentar</Button>}>{cameraError}</Alert>}
        <Box sx={{ position: 'relative', overflow: 'hidden', bgcolor: '#111', borderRadius: 1 }}>
          <Box component="video" ref={setPreview} autoPlay muted playsInline aria-label="Cámara para escanear códigos de barras"
            sx={{ display: 'block', width: '100%', aspectRatio: '4 / 3', maxHeight: '45dvh', objectFit: 'contain' }} />
          {reading && <Box aria-label="Línea de lectura automática" sx={{
            position: 'absolute', pointerEvents: 'none', inset: 0, willChange: 'transform',
            animation: `${scanSweep} 3.2s cubic-bezier(0.45, 0, 0.55, 1) infinite`,
            '&::after': { content: '""', display: 'block', width: '100%', height: '2px', bgcolor: '#ff5252', boxShadow: '0 0 8px 2px rgba(255, 82, 82, 0.65)' },
            '@media (prefers-reduced-motion: reduce)': { animation: 'none', transform: 'translate3d(0, 50%, 0)' },
          }} />}
        </Box>
        <Typography role="status" variant="body2" color="text.secondary">
          {reading ? 'Leyendo etiquetas automáticamente…' : cameraError ? 'Cámara no disponible.' : !enabled || nuevo || editar || abriendoFicha ? 'Lectura en pausa.' : 'Abriendo cámara…'}
        </Typography>
        {codigoUltimo && <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} aria-label="Última lectura"
          sx={{ p: 1, border: 1, borderColor: 'divider', borderRadius: 1 }}>
          <Typography variant="body2"><strong>Última lectura: {codigoUltimo}</strong></Typography>
          <Button size="small" variant="outlined" disabled={ultimaGuardada?.estado !== 'confirmado' || abriendoFicha || Boolean(nuevo || editar)} onClick={() => { void abrirEdicion(); }}>
            {abriendoFicha ? 'Abriendo…' : 'Editar'}
          </Button>
        </Stack>}
        <Typography variant="body2" color="text.secondary">Muestra las barras completas y nítidas, con un pequeño espacio blanco a cada lado. Acerca o aleja la etiqueta hasta que la cámara enfoque.</Typography>
        <InventarioLecturas cola={cola} sesion={sesion} onComplete={setNuevo} />
      </Stack>
    </Modal1>
    {editar && <FichaBienDialog key={editar.ruta} bien={editar} soloLectura={false}
      asignaciones={[{ tipo: editar.tipoInventario, inventarioId: editar.inventarioId, label: editar.inventarioNombre || ultimaGuardada?.destino.label || destino.label }]}
      asignacionInicial={{ tipo: editar.tipoInventario, inventarioId: editar.inventarioId }}
      onClose={() => { setEditar(null); if (last.current) last.current.seen = Date.now(); }}
      onSave={async (id, bien, asignacion, imagenes) => {
        await saveBien({ tipo: editar.tipoInventario, inventarioId: editar.inventarioId, id, bien, editar: true, asignacion, ...(imagenes ? { imagenes } : {}) });
        setEditar(null); cola.recargarBienes();
        if (last.current) last.current.seen = Date.now();
      }} />}
    {nuevo && <FichaBienDialog key={nuevo.id} bien={null} registroId={nuevo.bienId} codigoInicial={nuevo.codigo} soloLectura={false}
      asignaciones={[nuevo.destino]} asignacionInicial={nuevo.destino} onClose={() => { skipped.current.add(nuevo.id); setNuevo(null); if (last.current) last.current.seen = Date.now(); }}
      onSave={async (id, bien, asignacion, imagenes) => {
        await saveBien({ ...nuevo.destino, id, bien, editar: false, asignacion, ...(imagenes ? { imagenes } : {}), escaneo: { campaniaId: nuevo.campaniaId, solicitudId: nuevo.id } });
        await cola.confirmNew(nuevo, bien.denominacion); skipped.current.add(nuevo.id); setNuevo(null);
        if (last.current) last.current.seen = Date.now();
      }} />}
  </>;
}
