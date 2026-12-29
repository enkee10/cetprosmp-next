'use client';

import { useState, type FormEvent } from 'react';
import AddPhotoAlternateOutlinedIcon from '@mui/icons-material/AddPhotoAlternateOutlined';
import {
  Alert, Autocomplete, Avatar, Box, Button, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import Modal1 from '@/components/Modal1';
import { imageFileToOptimizedDataUrl } from '@/lib/imageOptimization';
import {
  estadosConservacion, type BienInventario, type FichaBien, type InventoryKey,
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
  onClose: () => void;
  onSave: (id: string, ficha: FichaBien, asignacion: InventoryKey) => Promise<void>;
};

export default function FichaBienDialog({ asignaciones, asignacionInicial, bien, soloLectura, codigoInicial = '', onClose, onSave }: Props) {
  const [id] = useState(() => bien?.id ?? crypto.randomUUID());
  const [ficha, setFicha] = useState<FichaBien>(() => bien ?? { ...fichaVacia, codigoInterno: codigoInicial });
  const [asignacion, setAsignacion] = useState(() => asignaciones.find(option =>
    option.tipo === asignacionInicial.tipo && option.inventarioId === asignacionInicial.inventarioId) ?? null);
  const [guardando, setGuardando] = useState(false);
  const [preparandoImagen, setPreparandoImagen] = useState(false);
  const [error, setError] = useState('');
  const disabled = soloLectura || guardando;
  const close = () => { if (!guardando) onClose(); };

  function change<K extends keyof FichaBien>(field: K, value: FichaBien[K]) {
    setFicha(previous => ({ ...previous, [field]: value }));
  }

  async function loadImage(file: File) {
    setPreparandoImagen(true);
    setError('');
    try {
      const miniatura = await imageFileToOptimizedDataUrl(file, 240);
      if (!miniatura.startsWith('data:image/jpeg;base64,') || miniatura.length > 128_000) {
        throw new Error('Selecciona otra imagen para la miniatura.');
      }
      change('miniatura', miniatura);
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
        { tipo: asignacion.tipo, inventarioId: asignacion.inventarioId });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar el bien.');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Modal1 open maxWidth="lg" onClose={close}
      title={bien ? (soloLectura ? 'Ficha del bien' : 'Editar bien') : 'Registrar bien'}>
      <Box component="form" onSubmit={submit} sx={{ pt: 1.5 }}>
        <Stack gap={2.5}>
          {error && <Alert severity="error">{error}</Alert>}
          <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'flex-start', sm: 'center' }} gap={2}>
            <Avatar variant="rounded" src={ficha.miniatura || undefined} alt="Miniatura del bien"
              sx={{ width: 88, height: 88, bgcolor: 'action.hover', color: 'text.secondary' }}>
              <AddPhotoAlternateOutlinedIcon />
            </Avatar>
            <Stack gap={0.5}>
              <Typography fontWeight={700}>Miniatura</Typography>
              {!soloLectura && (
                <Stack direction="row" flexWrap="wrap" gap={1}>
                  <Button component="label" variant="outlined" size="small" disabled={disabled || preparandoImagen}>
                    {preparandoImagen ? 'Preparando imagen…' : ficha.miniatura ? 'Cambiar imagen' : 'Subir imagen'}
                    <Box component="input" type="file" accept="image/*" aria-label="Miniatura del bien" disabled={disabled || preparandoImagen}
                      sx={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = '';
                        if (file) void loadImage(file);
                      }} />
                  </Button>
                  {ficha.miniatura && (
                    <Button size="small" disabled={disabled || preparandoImagen} onClick={() => change('miniatura', '')}>
                      Quitar imagen
                    </Button>
                  )}
                </Stack>
              )}
            </Stack>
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
  );
}
