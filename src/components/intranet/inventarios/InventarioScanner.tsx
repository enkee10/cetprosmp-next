'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import FlashlightOnIcon from '@mui/icons-material/FlashlightOn';
import { keyframes } from '@emotion/react';
import Modal1 from '@/components/Modal1';
import FichaBienDialog from './FichaBienDialog';
import { getBienPorCodigo, saveBien } from '@/lib/inventariosApi';
import type { BienInstitucional, InventarioSesion, InventoryKey } from '@/lib/inventarios';
import type { ColaInventario } from '@/hooks/useInventarioLecturas';
import type { LecturaInventario } from '@/lib/inventarioLecturas';
import type { CampoBorradorBien, FichaEscaneo } from '@/lib/inventarioVista';
import InventarioLecturas from './InventarioLecturas';

const scanSweep = keyframes`
  0%, 100% { transform: translate3d(0, 8%, 0); }
  50% { transform: translate3d(0, 92%, 0); }
`;

function stopCameraReader(controls?: { stop: () => void }) {
  // ZXing may attempt to turn off the torch after it has released the track.
  void Promise.resolve(controls?.stop()).catch(() => {});
}

export default function InventarioScanner({ sesion, destino, cola, jobId, fichaGuardada, omitidasGuardadas, puedeAsignar, onFichaChange, onClose }: {
  sesion: InventarioSesion; destino: InventoryKey & { label: string }; cola: ColaInventario; jobId?: string;
  fichaGuardada?: FichaEscaneo;
  omitidasGuardadas?: string[];
  puedeAsignar?: (key: InventoryKey) => boolean;
  onFichaChange?: (ficha: FichaEscaneo | undefined, omitidas: string[]) => void;
  onClose: () => void;
}) {
  const [preview, setPreview] = useState<HTMLVideoElement | null>(null);
  const last = useRef<{ code: string; seen: number } | null>(null);
  const [error, setError] = useState('');
  const [cameraError, setCameraError] = useState(''), [attempt, setAttempt] = useState(0), [cameraReady, setCameraReady] = useState(false);
  const torchControl = useRef<((on: boolean) => Promise<void>) | undefined>(undefined);
  const [torch, setTorch] = useState<{ on: boolean; pending: boolean; failed?: boolean } | null>(null);
  const [nuevo, setNuevo] = useState<LecturaInventario | null>(null);
  const [ultima, setUltima] = useState<{ codigo: string; id: string | null } | null>(null);
  const capture = useRef(0);
  const [editar, setEditar] = useState<(BienInstitucional & { inventarioNombre: string }) | null>(null);
  const [edicionGuardada, setEdicionGuardada] = useState(() => fichaGuardada?.tipo === 'edicion' ? fichaGuardada : null);
  const [cargandoFicha, setCargandoFicha] = useState(false);
  const abriendoFicha = cargandoFicha || Boolean(edicionGuardada);
  const skipped = useRef(new Set(omitidasGuardadas));
  const fichaActual = useRef(fichaGuardada);
  const controlesFicha = useRef({ puedeAsignar, onFichaChange });
  controlesFicha.current = { puedeAsignar, onFichaChange };

  const actualizarFicha = useCallback((ficha?: FichaEscaneo) => {
    fichaActual.current = ficha;
    controlesFicha.current.onFichaChange?.(ficha, [...skipped.current]);
  }, []);

  const abrirNueva = useCallback((job: LecturaInventario) => {
    if (controlesFicha.current.puedeAsignar?.(job.destino) === false) return;
    const guardada = fichaActual.current;
    if (guardada?.tipo !== 'nueva' || guardada.lecturaId !== job.id) actualizarFicha({ tipo: 'nueva', lecturaId: job.id });
    setNuevo(job);
  }, [actualizarFicha]);

  function cambiarBorrador(campo: CampoBorradorBien, valor: string) {
    const ficha = fichaActual.current;
    if (ficha) actualizarFicha({ ...ficha, borrador: { ...ficha.borrador, [campo]: valor } });
  }

  function cerrarFicha(lectura?: LecturaInventario) {
    if (lectura) { skipped.current.add(lectura.id); setNuevo(null); }
    else setEditar(null);
    actualizarFicha();
    if (last.current) last.current.seen = Date.now();
  }

  useEffect(() => {
    if (!edicionGuardada) return;
    let cancelled = false;
    void getBienPorCodigo({ codigo: edicionGuardada.codigo }).then(({ data }) => {
      if (cancelled) return;
      if (data.ruta !== edicionGuardada.ruta || controlesFicha.current.puedeAsignar?.({ tipo: data.tipoInventario, inventarioId: data.inventarioId }) === false) {
        throw new Error('La ficha guardada ya no está disponible en ese inventario.');
      }
      setEditar(data);
    }).catch(e => {
      if (cancelled) return;
      setError(e instanceof Error ? e.message : 'No se pudo volver a abrir la ficha.');
      actualizarFicha();
    }).finally(() => { if (!cancelled) setEdicionGuardada(null); });
    return () => { cancelled = true; };
  }, [edicionGuardada, actualizarFicha]);

  const enabled = sesion.activa;
  useEffect(() => {
    if (!enabled || nuevo || editar || abriendoFicha) return;
    const guardada = fichaActual.current;
    const lecturaGuardada = guardada?.tipo === 'nueva' ? guardada.lecturaId : undefined;
    const preferida = lecturaGuardada ?? jobId;
    const pendientes = cola.jobs.filter(job => job.estado === 'nuevo' && job.campaniaId === sesion.id &&
      (!skipped.current.has(job.id) || job.id === lecturaGuardada) && controlesFicha.current.puedeAsignar?.(job.destino) !== false);
    const pending = pendientes.find(job => job.id === preferida) ?? pendientes[0];
    if (pending) abrirNueva(pending);
  }, [cola.jobs, enabled, nuevo, editar, abriendoFicha, sesion.id, jobId, abrirNueva]);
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
    setTorch(null);
    if (!enabled || nuevo || editar || abriendoFicha || !preview) return;
    let cancelled = false;
    let controls: { stop: () => void } | undefined;
    setCameraError('');
    void import('@/lib/inventarioBarcodeReader').then(async ({ getCameraTorch, InventarioBarcodeReader, isExpectedBarcodeError }) => {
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
      if (cancelled) { stopCameraReader(result); return; }
      controls = result;
      const stream = preview.srcObject;
      if (!failed && stream instanceof MediaStream) {
        torchControl.current = getCameraTorch(stream.getVideoTracks()[0]);
        if (torchControl.current) setTorch({ on: false, pending: false });
      }
      setCameraReady(!failed);
    }).catch(() => { if (!cancelled) setCameraError('No se pudo abrir la cámara. Revisa el permiso de cámara y usa una conexión HTTPS o localhost.'); });
    return () => {
      cancelled = true;
      torchControl.current = undefined;
      stopCameraReader(controls);
      const stream = preview.srcObject;
      if (stream instanceof MediaStream) stream.getTracks().forEach(track => track.stop());
    };
  }, [enabled, Boolean(nuevo), Boolean(editar), abriendoFicha, attempt, preview]);

  const reading = enabled && cameraReady && !nuevo && !editar && !abriendoFicha && !cameraError;
  async function toggleTorch() {
    const switchTorch = torchControl.current;
    if (!reading || !torch || torch.pending || !switchTorch) return;
    const on = !torch.on;
    setTorch({ on: torch.on, pending: true });
    try {
      await switchTorch(on);
      if (torchControl.current === switchTorch) setTorch({ on, pending: false });
    } catch {
      if (torchControl.current === switchTorch) setTorch({ on: torch.on, pending: false, failed: true });
    }
  }
  const ultimaGuardada = ultima ? cola.jobs.find(job => job.id === ultima.id) : cola.jobs.slice().reverse().find(job => job.campaniaId === sesion.id);
  const codigoUltimo = ultima?.codigo ?? ultimaGuardada?.codigo;
  async function abrirEdicion() {
    if (!codigoUltimo || ultimaGuardada?.estado !== 'confirmado' || abriendoFicha) return;
    setCargandoFicha(true); setError('');
    try {
      const { data } = await getBienPorCodigo({ codigo: codigoUltimo });
      if (controlesFicha.current.puedeAsignar?.({ tipo: data.tipoInventario, inventarioId: data.inventarioId }) === false) {
        throw new Error('No tienes permiso para editar este bien.');
      }
      actualizarFicha({ tipo: 'edicion', codigo: codigoUltimo, ruta: data.ruta });
      setEditar(data);
    }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo abrir la ficha. Vuelve a intentarlo.'); }
    finally { setCargandoFicha(false); }
  }

  return <>
    <Modal1 open maxWidth="sm" closeOnlyWithButton disableEnforceFocus={Boolean(nuevo || editar)} title="Escanear bienes" onClose={onClose}>
      <Stack spacing={1.5}>
        <Typography fontWeight={700}>{destino.label}</Typography>
        {!enabled && <Alert severity="warning">El inventario está pausado. Puedes cerrar este escáner con la X.</Alert>}
        {error && <Alert severity="error">{error}</Alert>}
        {cameraError && <Alert severity="warning" action={<Button onClick={() => setAttempt(n => n + 1)}>Reintentar</Button>}>{cameraError}</Alert>}
        <Box sx={theme => ({
          position: 'relative', overflow: 'hidden', bgcolor: '#111', borderRadius: 1,
          [`${theme.breakpoints.down('sm')}, (hover: none) and (pointer: coarse)`]: {
            display: 'flex', alignItems: 'center', maxHeight: '45dvh',
            '& video': { aspectRatio: 'auto 4 / 3', maxHeight: 'none' },
          },
        })}>
          <Box component="video" ref={setPreview} autoPlay muted playsInline aria-label="Cámara para escanear códigos de barras"
            sx={{ display: 'block', width: '100%', aspectRatio: '4 / 3', maxHeight: '45dvh', objectFit: 'contain' }} />
          {reading && <Box aria-label="Línea de lectura automática" sx={{
            position: 'absolute', pointerEvents: 'none', inset: 0, willChange: 'transform',
            animation: `${scanSweep} 3.2s cubic-bezier(0.45, 0, 0.55, 1) infinite`,
            '&::after': { content: '""', display: 'block', width: '100%', height: '2px', bgcolor: '#ff5252', boxShadow: '0 0 8px 2px rgba(255, 82, 82, 0.65)' },
            '@media (prefers-reduced-motion: reduce)': { animation: 'none', transform: 'translate3d(0, 50%, 0)' },
          }} />}
        </Box>
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
          <Typography role="status" variant="body2" color="text.secondary">
            {reading ? 'Leyendo etiquetas automáticamente…' : cameraError ? 'Cámara no disponible.' : !enabled || nuevo || editar || abriendoFicha ? 'Lectura en pausa.' : 'Abriendo cámara…'}
          </Typography>
          {reading && torch && <Button type="button" size="small" variant={torch.on ? 'contained' : 'outlined'}
            startIcon={<FlashlightOnIcon />} aria-pressed={torch.on} disabled={torch.pending} sx={{ flexShrink: 0 }}
            onClick={() => void toggleTorch()}>Linterna</Button>}
        </Stack>
        {reading && torch?.failed && <Alert severity="warning">No se pudo cambiar la linterna. Vuelve a intentarlo.</Alert>}
        {codigoUltimo && <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} aria-label="Última lectura"
          sx={{ p: 1, border: 1, borderColor: 'divider', borderRadius: 1 }}>
          <Typography variant="body2"><strong>Última lectura: {codigoUltimo}</strong></Typography>
          <Button size="small" variant="outlined" disabled={ultimaGuardada?.estado !== 'confirmado' || abriendoFicha || Boolean(nuevo || editar)} onClick={() => { void abrirEdicion(); }}>
            {abriendoFicha ? 'Abriendo…' : 'Editar'}
          </Button>
        </Stack>}
        <Typography variant="body2" color="text.secondary">Muestra las barras completas y nítidas, con un pequeño espacio blanco a cada lado. Acerca o aleja la etiqueta hasta que la cámara enfoque.</Typography>
        <InventarioLecturas cola={cola} sesion={sesion} onComplete={abrirNueva} />
      </Stack>
    </Modal1>
    {editar && <FichaBienDialog key={editar.ruta} bien={editar} soloLectura={false}
      asignaciones={[{ tipo: editar.tipoInventario, inventarioId: editar.inventarioId, label: editar.inventarioNombre || ultimaGuardada?.destino.label || destino.label }]}
      asignacionInicial={{ tipo: editar.tipoInventario, inventarioId: editar.inventarioId }}
      borradorInicial={fichaGuardada?.tipo === 'edicion' ? fichaGuardada.borrador : undefined} onCambiarCampo={cambiarBorrador}
      onClose={() => cerrarFicha()}
      onSave={async (id, bien, asignacion, imagenes) => {
        await saveBien({ tipo: editar.tipoInventario, inventarioId: editar.inventarioId, id, bien, editar: true, asignacion, ...(imagenes ? { imagenes } : {}) });
        cerrarFicha(); cola.recargarBienes();
      }} />}
    {nuevo && <FichaBienDialog key={nuevo.id} bien={null} registroId={nuevo.bienId} codigoInicial={nuevo.codigo} soloLectura={false}
      asignaciones={[nuevo.destino]} asignacionInicial={nuevo.destino}
      borradorInicial={fichaGuardada?.tipo === 'nueva' && fichaGuardada.lecturaId === nuevo.id ? fichaGuardada.borrador : undefined} onCambiarCampo={cambiarBorrador}
      onClose={() => cerrarFicha(nuevo)}
      onSave={async (id, bien, asignacion, imagenes) => {
        await saveBien({ ...nuevo.destino, id, bien, editar: false, asignacion, ...(imagenes ? { imagenes } : {}), escaneo: { campaniaId: nuevo.campaniaId, solicitudId: nuevo.id } });
        await cola.confirmNew(nuevo, bien.denominacion); cerrarFicha(nuevo);
      }} />}
  </>;
}
