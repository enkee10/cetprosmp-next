'use client';
import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, LinearProgress, Stack, Typography } from '@mui/material';
import { keyframes } from '@emotion/react';
import Modal1 from '@/components/Modal1';
import FichaBienDialog from './FichaBienDialog';
import { saveBien, scanBien } from '@/lib/inventariosApi';
import type { InventarioSesion, InventoryKey } from '@/lib/inventarios';

const scanSweep = keyframes`
  0%, 100% { transform: translate3d(0, 8%, 0); }
  50% { transform: translate3d(0, 92%, 0); }
`;

export default function InventarioScanner({ sesion, destino, onClose, onChanged }: {
  sesion: InventarioSesion; destino: InventoryKey & { label: string }; onClose: () => void; onChanged: () => void;
}) {
  const [preview, setPreview] = useState<HTMLVideoElement | null>(null);
  const busy = useRef(false);
  const last = useRef<{ code: string; seen: number } | null>(null);
  const [processing, setProcessing] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  const [cameraError, setCameraError] = useState(''), [attempt, setAttempt] = useState(0), [cameraReady, setCameraReady] = useState(false);
  const [nuevo, setNuevo] = useState<{ codigo: string; solicitudId: string } | null>(null);
  const enabled = sesion.activa;
  async function process(code: string) {
    if (!enabled || busy.current || nuevo) return;
    if (!/^\d{6}$/.test(code)) return;
    if (last.current?.code === code) { last.current.seen = Date.now(); return; }
    last.current = { code, seen: Date.now() }; busy.current = true; setProcessing(true); setError(''); setMessage('');
    try {
      const { data } = await scanBien({ codigo: code, asignacion: destino, campaniaId: sesion.id, solicitudId: crypto.randomUUID() });
      if (!data.encontrado) setNuevo({ codigo: code, solicitudId: crypto.randomUUID() });
      else { setMessage(`${code} · ${data.descripcion} · ${data.transferido ? 'Ingresó a' : 'Verificado en'} ${destino.label}`); onChanged(); navigator.vibrate?.(80); }
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo registrar la lectura. Puedes volver a intentarlo.'); }
    finally { busy.current = false; setProcessing(false); }
  }
  const read = useRef(process); read.current = process;
  useEffect(() => {
    setCameraReady(false);
    if (!enabled || nuevo || !preview) return;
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
  }, [enabled, Boolean(nuevo), attempt, preview]);

  const reading = enabled && cameraReady && !nuevo && !cameraError && !processing;

  return <>
    <Modal1 open maxWidth="sm" closeOnlyWithButton disableEnforceFocus={Boolean(nuevo)} title="Escanear bienes" onClose={() => { if (!busy.current) onClose(); }}>
      <Stack spacing={1.5}>
        <Typography fontWeight={700}>{destino.label}</Typography>
        {!enabled && <Alert severity="warning">El inventario está pausado. Puedes cerrar este escáner con la X.</Alert>}
        {message && <Alert severity="success">{message}</Alert>}
        {error && <Alert severity="error">{error}</Alert>}
        {cameraError && <Alert severity="warning" action={<Button onClick={() => setAttempt(n => n + 1)}>Reintentar</Button>}>{cameraError}</Alert>}
        {processing && <LinearProgress aria-label="Registrando lectura" />}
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
          {processing ? 'Registrando lectura…' : reading ? 'Leyendo etiquetas automáticamente…' : cameraError ? 'Cámara no disponible.' : !enabled || nuevo ? 'Lectura en pausa.' : 'Abriendo cámara…'}
        </Typography>
        <Typography variant="body2" color="text.secondary">Muestra las barras completas y nítidas, con un pequeño espacio blanco a cada lado. Acerca o aleja la etiqueta hasta que la cámara enfoque.</Typography>
      </Stack>
    </Modal1>
    {nuevo && <FichaBienDialog key={nuevo.codigo} bien={null} codigoInicial={nuevo.codigo} soloLectura={false}
      asignaciones={[destino]} asignacionInicial={destino} onClose={() => { setNuevo(null); if (last.current) last.current.seen = Date.now(); }}
      onSave={async (id, bien, asignacion, imagenes) => {
        await saveBien({ ...destino, id, bien, editar: false, asignacion, ...(imagenes ? { imagenes } : {}), escaneo: { campaniaId: sesion.id, solicitudId: nuevo.solicitudId } });
        setMessage(`${nuevo.codigo} · ${bien.denominacion} · Registrado en ${destino.label}`); setNuevo(null);
        if (last.current) last.current.seen = Date.now(); onChanged();
      }} />}
  </>;
}
