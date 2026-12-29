'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import AddPhotoAlternateOutlinedIcon from '@mui/icons-material/AddPhotoAlternateOutlined';
import {
  Alert, Autocomplete, Avatar, Box, Button, Chip, IconButton, LinearProgress, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import Modal1 from '@/components/Modal1';
import { prepararImagenBien, type ImagenBienPendiente } from '@/lib/inventarioImagenes';
import type { BorradorBien, CampoBorradorBien } from '@/lib/inventarioVista';
import { useInventarioImagenes } from '@/hooks/useInventarioImagenes';
import ImagenBienModal from './ImagenBienModal';
import {
  estadosConservacion, imagenesBienKey, type BienInventario, type CambiosImagenesBien, type FichaBien, type ImagenBien, type InventoryKey,
} from '@/lib/inventarios';

const atributos = [
  ['marca', 'Marca'], ['modelo', 'Modelo'], ['tipo', 'Tipo'], ['color', 'Color'],
  ['serie', 'Serie'], ['dimensiones', 'Dimensiones'], ['situacion', 'Situación'],
] as const;

const fichaVacia: FichaBien = {
  miniatura: '', codigoPatrimonial: '', codigoInterno: '', codigoSaa: '', cantidad: '1', denominacion: '', marca: '',
  modelo: '', tipo: '', color: '', serie: '', dimensiones: '', situacion: '',
  estado: '', observacion: '', ambienteId: '',
};

type Props = {
  asignaciones: (InventoryKey & { label: string })[];
  asignacionInicial: InventoryKey;
  bien: BienInventario | null;
  soloLectura: boolean;
  codigoInicial?: string;
  registroId?: string;
  borradorInicial?: BorradorBien;
  onCambiarCampo?: (campo: CampoBorradorBien, valor: string) => void;
  onClose: () => void;
  onSave: (id: string, ficha: FichaBien, asignacion: InventoryKey, imagenes?: CambiosImagenesBien) => Promise<void>;
};

export default function FichaBienDialog({ asignaciones, asignacionInicial, bien, soloLectura, codigoInicial = '', registroId, borradorInicial, onCambiarCampo, onClose, onSave }: Props) {
  const [id] = useState(() => bien?.id ?? registroId ?? crypto.randomUUID());
  const [ficha, setFicha] = useState<FichaBien>(() => ({ ...(bien ?? { ...fichaVacia, codigoInterno: codigoInicial }), ...borradorInicial }));
  const [asignacion, setAsignacion] = useState(() => asignaciones.find(option =>
    option.tipo === asignacionInicial.tipo && option.inventarioId === asignacionInicial.inventarioId) ?? null);
  const [guardando, setGuardando] = useState(false);
  const [preparandoImagen, setPreparandoImagen] = useState(false);
  const [imagenes, setImagenes] = useState<ImagenBienPendiente[]>([]), [imagenAbierta, setImagenAbierta] = useState<ImagenBien | null>(null);
  const [imagenesModificadas, setImagenesModificadas] = useState(false);
  const solicitudImagenes = useRef(crypto.randomUUID());
  const { datos: imagenesCargadas, loading: cargandoImagenes, error: errorImagenes, reload: recargarImagenes } = useInventarioImagenes(bien ? [{ ...asignacionInicial, id: bien.id }] : [], Boolean(bien));
  const imagenesGuardadas = imagenesCargadas[imagenesBienKey({ ...asignacionInicial, id })];
  useEffect(() => {
    if (imagenesGuardadas) { setImagenes(imagenesGuardadas.imagenes); setImagenesModificadas(false); }
  }, [imagenesGuardadas]);
  const [error, setError] = useState('');
  const disabled = soloLectura || guardando;
  const agregarImagenDeshabilitado = disabled || preparandoImagen || cargandoImagenes || Boolean(errorImagenes) || imagenes.length >= 3;
  const close = () => { if (!guardando) onClose(); };

  function change<K extends CampoBorradorBien>(field: K, value: NonNullable<FichaBien[K]>) {
    setFicha(previous => ({ ...previous, [field]: value }));
    onCambiarCampo?.(field, value);
  }

  function cambiarImagenes(fotos: ImagenBienPendiente[]) {
    setImagenes(fotos); setImagenesModificadas(true); solicitudImagenes.current = crypto.randomUUID();
  }

  async function loadImages(files: File[]) {
    if (files.length + imagenes.length > 3) { setError('Puedes guardar hasta tres imágenes por bien.'); return; }
    setPreparandoImagen(true);
    setError('');
    try {
      const fotos = await Promise.all(files.map(prepararImagenBien));
      cambiarImagenes([...imagenes, ...fotos]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo abrir la imagen.');
    } finally {
      setPreparandoImagen(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || preparandoImagen) return;
    setError('');
    if (!asignacion) { setError('Selecciona un ambiente, docente o común.'); return; }
    setGuardando(true);
    try {
      await onSave(id, { ...ficha, ambienteId: asignacion.tipo === 'ambiente' ? asignacion.inventarioId : '' },
        { tipo: asignacion.tipo, inventarioId: asignacion.inventarioId }, imagenesModificadas ? {
          version: imagenesGuardadas?.version ?? '', solicitudId: solicitudImagenes.current,
          fotos: imagenes.map(({ id: fotoId, contenido }) => ({ id: fotoId, ...(contenido ? { contenido } : {}) })),
        } : undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar el bien.');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <><Modal1 open maxWidth="lg" onClose={close} disableEnforceFocus={Boolean(imagenAbierta)}
      title={bien ? (soloLectura ? 'Ficha del bien' : 'Editar bien') : 'Registrar bien'}>
      <Box component="form" onSubmit={submit} sx={{ pt: 1.5 }}>
        <Stack gap={2.5}>
          {error && <Alert severity="error">{error}</Alert>}
          <Stack gap={1}>
            <Typography fontWeight={700}>Imágenes ({imagenes.length}/3)</Typography>
            {cargandoImagenes && <LinearProgress aria-label="Cargando miniaturas del bien" />}
            {errorImagenes && <Alert severity="warning" action={<Button onClick={recargarImagenes}>Reintentar</Button>}>{errorImagenes}</Alert>}
            <Stack direction="row" gap={2} flexWrap="wrap">
              {imagenes.map((foto, index) => <Stack key={foto.id} gap={0.5} sx={{ width: 88 }}>
                <Box sx={{ position: 'relative' }}>
                  <Box component="button" type="button" aria-label={`Ver imagen ${index + 1} del bien`} onClick={() => setImagenAbierta(foto)}
                    sx={{ p: 0, border: 0, bgcolor: 'transparent', cursor: 'zoom-in', borderRadius: 1 }}>
                    <Avatar variant="rounded" src={foto.miniaturaUrl} alt={`Imagen ${index + 1}`} slotProps={{ img: { loading: 'lazy', decoding: 'async' } }} sx={{ width: 88, height: 88 }} />
                  </Box>
                  {!soloLectura && <IconButton size="small" aria-label={`Quitar imagen ${index + 1}`} disabled={disabled || preparandoImagen || cargandoImagenes}
                    onClick={() => cambiarImagenes(imagenes.filter(f => f.id !== foto.id))} sx={{ position: 'absolute', top: -8, right: -8, bgcolor: 'background.paper', boxShadow: 1 }}><CloseIcon fontSize="small" /></IconButton>}
                </Box>
                {index === 0 ? <Chip label="Principal" size="small" /> : !soloLectura && <Button size="small" disabled={disabled || preparandoImagen || cargandoImagenes}
                  sx={{ fontSize: 11, lineHeight: 1.2 }} onClick={() => cambiarImagenes([foto, ...imagenes.filter(f => f.id !== foto.id)])}>Usar como principal</Button>}
              </Stack>)}
              {!imagenes.length && !cargandoImagenes && <Avatar variant="rounded" sx={{ width: 88, height: 88, bgcolor: 'action.hover', color: 'text.secondary' }}><AddPhotoAlternateOutlinedIcon /></Avatar>}
            </Stack>
            {!soloLectura && <Button component="label" variant="outlined" size="small" sx={{ alignSelf: 'flex-start' }}
              disabled={agregarImagenDeshabilitado}>
              {preparandoImagen ? 'Preparando imágenes…' : 'Agregar imagen'}
              <Box component="input" type="file" multiple accept="image/*" aria-label="Imágenes del bien" disabled={agregarImagenDeshabilitado}
                sx={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}
                onClick={event => {
                  // En Android, el filtro de fotos puede abrir solo la galería del navegador.
                  if (/Android/i.test(navigator.userAgent)) event.currentTarget.removeAttribute('accept');
                }}
                onChange={event => {
                  const files = Array.from(event.currentTarget.files ?? []);
                  event.currentTarget.value = '';
                  if (files.length) void loadImages(files);
                }} />
            </Button>}
          </Stack>
          <Box sx={{
            display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' },
          }}>
            <TextField label="Descripción" required fullWidth disabled={disabled} value={ficha.denominacion}
              onChange={event => change('denominacion', event.target.value)} slotProps={{ htmlInput: { maxLength: 160 } }}
              sx={{ gridColumn: '1 / -1' }} />
            <TextField label="Cod. Saa" disabled={disabled} value={ficha.codigoSaa ?? ''}
              onChange={event => change('codigoSaa', event.target.value)} slotProps={{ htmlInput: { maxLength: 100 } }} />
            <TextField label="Cant." disabled={disabled} value={ficha.cantidad ?? ''}
              onChange={event => change('cantidad', event.target.value)} slotProps={{ htmlInput: { maxLength: 40 } }} />
            <TextField label="Código interno" disabled={disabled || Boolean(codigoInicial)} value={ficha.codigoInterno}
              onChange={event => change('codigoInterno', event.target.value.replace(/\D/g, '').slice(0, 6))}
              helperText="6 dígitos, si corresponde" slotProps={{ htmlInput: { inputMode: 'numeric', pattern: '[0-9]{6}' } }} />
            <TextField label="Cod. Patr." disabled={disabled} value={ficha.codigoPatrimonial}
              onChange={event => change('codigoPatrimonial', event.target.value)}
              helperText="Admite letras, números y sufijos como -1, si corresponde"
              slotProps={{ htmlInput: { maxLength: 100, pattern: '[A-Za-z0-9]+(-[1-9][0-9]*)?' } }} />
            {atributos.map(([field, label]) => (
              <TextField key={field} label={label} disabled={disabled} value={ficha[field]}
                onChange={event => change(field, event.target.value)} slotProps={{ htmlInput: { maxLength: 100 } }} />
            ))}
            <TextField select label="Estado de conservación" required disabled={disabled} value={ficha.estado}
              onChange={event => change('estado', event.target.value as FichaBien['estado'])}>
              {estadosConservacion.map(estado => <MenuItem key={estado} value={estado}>{estado}</MenuItem>)}
            </TextField>
            <Autocomplete options={asignaciones} value={asignacion} disabled={disabled}
              openText="Abrir" closeText="Cerrar" clearText="Limpiar" noOptionsText="Sin coincidencias"
              getOptionKey={option => `${option.tipo}:${option.inventarioId}`}
              isOptionEqualToValue={(a, b) => a.tipo === b.tipo && a.inventarioId === b.inventarioId}
              onChange={(_, value) => setAsignacion(value)} sx={{ gridColumn: '1 / -1' }}
              renderInput={params => <TextField {...params} label="Ambiente/Docente" required />} />
            <TextField label="Observación" multiline minRows={2} maxRows={6} disabled={disabled} value={ficha.observacion}
              onChange={event => change('observacion', event.target.value)} slotProps={{ htmlInput: { maxLength: 1200 } }}
              sx={{ gridColumn: '1 / -1' }} />
          </Box>
        </Stack>
        <Stack direction="row" justifyContent="flex-end" gap={1} sx={{ mt: 2.5 }}>
          <Button onClick={close} disabled={guardando}>{soloLectura ? 'Cerrar' : 'Cancelar'}</Button>
          {!soloLectura && (
            <Button type="submit" variant="contained" disabled={guardando || preparandoImagen}>
              {guardando ? 'Guardando…' : 'Guardar bien'}
            </Button>
          )}
        </Stack>
      </Box>
    </Modal1>
    {imagenAbierta && <ImagenBienModal imagen={imagenAbierta} descripcion={ficha.denominacion} onClose={() => setImagenAbierta(null)} />}</>
  );
}
