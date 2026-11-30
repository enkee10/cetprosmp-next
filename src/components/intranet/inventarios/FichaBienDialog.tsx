'use client';

import { useState, type FormEvent } from 'react';
import AddPhotoAlternateOutlinedIcon from '@mui/icons-material/AddPhotoAlternateOutlined';
import {
  Alert, Avatar, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle,
  MenuItem, Stack, TextField, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import { imageFileToOptimizedDataUrl } from '@/lib/imageOptimization';
import {
  estadosConservacion, type AmbienteInventario, type BienInventario, type FichaBien,
} from '@/lib/inventarios';

const atributos = [
  ['marca', 'Marca'], ['modelo', 'Modelo'], ['tipo', 'Tipo'], ['color', 'Color'],
  ['serie', 'Serie'], ['dimensiones', 'Dimensiones'], ['situacion', 'Situación'],
] as const;

const fichaVacia: FichaBien = {
  miniatura: '', codigoPatrimonial: '', codigoInterno: '', denominacion: '', marca: '',
  modelo: '', tipo: '', color: '', serie: '', dimensiones: '', situacion: '',
  estado: '', observacion: '', ambienteId: '',
};

type Props = {
  ambientes: AmbienteInventario[];
  ambienteInicial: string;
  bien: BienInventario | null;
  soloLectura: boolean;
  onClose: () => void;
  onSave: (id: string, ficha: FichaBien) => Promise<void>;
};

export default function FichaBienDialog({ ambientes, ambienteInicial, bien, soloLectura, onClose, onSave }: Props) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const [id] = useState(() => bien?.id ?? crypto.randomUUID());
  const [ficha, setFicha] = useState<FichaBien>(() => bien ?? { ...fichaVacia, ambienteId: ambienteInicial });
  const [guardando, setGuardando] = useState(false);
  const [preparandoImagen, setPreparandoImagen] = useState(false);
  const [error, setError] = useState('');
  const disabled = soloLectura || guardando;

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
    setGuardando(true);
    try {
      await onSave(id, ficha);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar el bien.');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Dialog open fullWidth maxWidth="md" fullScreen={fullScreen} onClose={guardando ? undefined : onClose}
      aria-labelledby="inventarios-ficha-titulo">
      <Box component="form" onSubmit={submit} sx={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <DialogTitle id="inventarios-ficha-titulo" sx={{ fontWeight: 750 }}>
          {bien ? (soloLectura ? 'Ficha del bien' : 'Editar bien') : 'Registrar bien'}
        </DialogTitle>
        <DialogContent dividers>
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
              <TextField label="Denominación" required fullWidth disabled={disabled} value={ficha.denominacion}
                onChange={event => change('denominacion', event.target.value)} slotProps={{ htmlInput: { maxLength: 160 } }}
                sx={{ gridColumn: '1 / -1' }} />
              <TextField label="Código interno" required disabled={disabled} value={ficha.codigoInterno}
                onChange={event => change('codigoInterno', event.target.value.replace(/\D/g, '').slice(0, 6))}
                helperText="6 dígitos" slotProps={{ htmlInput: { inputMode: 'numeric', pattern: '[0-9]{6}' } }} />
              <TextField label="Código patrimonial" disabled={disabled} value={ficha.codigoPatrimonial}
                onChange={event => change('codigoPatrimonial', event.target.value.replace(/\D/g, '').slice(0, 12))}
                helperText="12 dígitos, si corresponde" slotProps={{ htmlInput: { inputMode: 'numeric', pattern: '[0-9]{12}' } }} />
              {atributos.map(([field, label]) => (
                <TextField key={field} label={label} disabled={disabled} value={ficha[field]}
                  onChange={event => change(field, event.target.value)} slotProps={{ htmlInput: { maxLength: 100 } }} />
              ))}
              <TextField select label="Estado de conservación" required disabled={disabled} value={ficha.estado}
                onChange={event => change('estado', event.target.value as FichaBien['estado'])}>
                {estadosConservacion.map(estado => <MenuItem key={estado} value={estado}>{estado}</MenuItem>)}
              </TextField>
              <TextField select label="Ambiente" required disabled={disabled || (!bien && Boolean(ambienteInicial))}
                value={ficha.ambienteId} onChange={event => change('ambienteId', event.target.value)} sx={{ gridColumn: '1 / -1' }}>
                {ambientes.map(ambiente => (
                  <MenuItem key={ambiente.id} value={ambiente.id}>{ambiente.codigo} · {ambiente.nombre}</MenuItem>
                ))}
              </TextField>
              <TextField label="Observación" multiline minRows={2} maxRows={6} disabled={disabled} value={ficha.observacion}
                onChange={event => change('observacion', event.target.value)} slotProps={{ htmlInput: { maxLength: 1200 } }}
                sx={{ gridColumn: '1 / -1' }} />
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={onClose} disabled={guardando}>{soloLectura ? 'Cerrar' : 'Cancelar'}</Button>
          {!soloLectura && (
            <Button type="submit" variant="contained" disabled={guardando || preparandoImagen}>
              {guardando ? 'Guardando…' : 'Guardar bien'}
            </Button>
          )}
        </DialogActions>
      </Box>
    </Dialog>
  );
}
