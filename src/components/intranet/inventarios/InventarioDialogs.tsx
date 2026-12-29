'use client';

import { useEffect, useState, type FormEvent } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, FormControlLabel, LinearProgress, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import Modal1 from '@/components/Modal1';
import { createAmbiente, deleteInventario, listBienesTransferencia, listPersonal, transferBienes, updateInventario } from '@/lib/inventariosApi';
import type { AmbienteInventario, BienesPage, BienTransferencia, CatalogoInventario, DocenteInventario, TipoInventario } from '@/lib/inventarios';

type Props = {
  tipo: TipoInventario;
  item: AmbienteInventario | DocenteInventario;
  catalogo: CatalogoInventario;
  onClose: () => void;
  onChanged: (message: string) => void;
};

const messageOf = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;
const comparableName = (name: string) => name.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es-PE');

export function EditarInventarioDialog({ tipo, item, catalogo, onClose, onChanged, nuevo = false }: Props & { nuevo?: boolean }) {
  const ambiente = 'codigo' in item;
  const [nombre, setNombre] = useState(item.nombre);
  const [codigo, setCodigo] = useState(ambiente ? item.codigo : '');
  const [piso, setPiso] = useState(ambiente ? String(item.piso ?? 1) : '1');
  const [responsables, setResponsables] = useState<string[]>(ambiente ? [...item.responsables] : []);
  const [personal, setPersonal] = useState<string[]>([]);
  const [cargandoPersonal, setCargandoPersonal] = useState(ambiente);
  const [errorPersonal, setErrorPersonal] = useState('');
  const [recargaPersonal, setRecargaPersonal] = useState(0);
  const [ambienteIds, setAmbienteIds] = useState<string[]>(ambiente ? [] : item.ambienteIds);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const close = () => { if (!guardando) onClose(); };

  useEffect(() => {
    if (!ambiente) return;
    let activo = true;
    setCargandoPersonal(true); setErrorPersonal('');
    listPersonal().then(({ data }) => {
      if (!activo) return;
      const names = new Map<string, string>();
      const aliases = new Map<string, Set<string>>();
      for (const person of data.personal ?? []) {
        const name = person.userUsername?.trim() || person.nombreCompleto?.trim() || person.displayName?.trim();
        if (!name) continue;
        names.set(comparableName(name), name);
        for (const alias of [person.userUsername, person.nombreCompleto, person.displayName]) {
          if (!alias?.trim()) continue;
          const key = comparableName(alias);
          const matches = aliases.get(key) ?? new Set<string>();
          matches.add(name);
          aliases.set(key, matches);
        }
      }
      setPersonal([...names.values()].sort((a, b) => a.localeCompare(b, 'es')));
      // Keep old selections checked under the same name used by the Personal list.
      // Leave ambiguous aliases untouched rather than assigning another person.
      setResponsables(values => [...new Map(values.map(value => {
        const key = comparableName(value);
        const matches = aliases.get(key);
        const name = names.get(key) ?? (matches?.size === 1 ? [...matches][0] : value);
        return [comparableName(name), name];
      })).values()]);
    }).catch(e => {
      if (activo) setErrorPersonal(messageOf(e, 'No se pudo cargar la lista de Personal.'));
    }).finally(() => { if (activo) setCargandoPersonal(false); });
    return () => { activo = false; };
  }, [ambiente, recargaPersonal]);

  async function guardar(event: FormEvent) {
    event.preventDefault();
    if (guardando || (ambiente && (cargandoPersonal || errorPersonal))) return;
    setGuardando(true); setError('');
    try {
      const inventario = {
        nombre,
        ...(ambiente ? { codigo, piso: Number(piso), responsables } : { ambienteIds }),
      };
      if (nuevo) await createAmbiente({ inventarioId: item.id, inventario });
      else await updateInventario({ tipo, inventarioId: item.id, inventario });
      onChanged(nuevo ? 'Ambiente registrado.' : 'Inventario actualizado.');
      onClose();
    } catch (e) { setError(messageOf(e, 'No se pudo guardar el inventario.')); }
    finally { setGuardando(false); }
  }

  return <Modal1 open title={nuevo ? 'Registrar Ambiente' : ambiente ? 'Editar Ambiente' : 'Editar docente'} maxWidth="sm" onClose={close}>
    <Box component="form" onSubmit={guardar} sx={{ pt: 1.5 }}>
      <Stack gap={2}>
        {error && <Alert severity="error">{error}</Alert>}
        {ambiente && <TextField label="Código" value={codigo} required disabled={guardando}
          helperText={nuevo || /^A\d+-/.test(codigo) ? 'Ejemplo: A03-T01. El número indica la posición; los siguientes se ajustan automáticamente.' : undefined}
          onChange={event => setCodigo(event.target.value.toUpperCase())} slotProps={{ htmlInput: { maxLength: 40, pattern: '[A-Z0-9-]+' } }} />}
        <TextField label={ambiente ? 'Nombre del ambiente' : 'Nombre del docente'} value={nombre} required disabled={guardando}
          onChange={event => setNombre(event.target.value)} slotProps={{ htmlInput: { maxLength: 160 } }} />
        {ambiente && <TextField label="Piso" type="number" value={piso} required disabled={guardando}
          onChange={event => setPiso(event.target.value)} slotProps={{ htmlInput: { min: 1, step: 1 } }} />}
        {ambiente && errorPersonal && <Alert severity="error" action={
          <Button color="inherit" disabled={guardando || cargandoPersonal} onClick={() => setRecargaPersonal(value => value + 1)}>Reintentar</Button>
        }>{errorPersonal}</Alert>}
        {ambiente
          ? <Autocomplete multiple disableClearable disableCloseOnSelect options={personal} value={responsables} loading={cargandoPersonal}
            disabled={guardando || cargandoPersonal || Boolean(errorPersonal)}
            isOptionEqualToValue={(a, b) => comparableName(a) === comparableName(b)}
            loadingText="Cargando Personal…" noOptionsText="No hay coincidencias en Personal"
            onChange={(_, values) => setResponsables(values)}
            renderOption={(props, option, { selected }) => {
              const { key, ...optionProps } = props;
              return <li key={key} {...optionProps}>
                <Checkbox checked={selected} tabIndex={-1} disableRipple aria-hidden sx={{ mr: 1, pointerEvents: 'none' }} />
                {option}
              </li>;
            }}
            renderInput={params => <TextField {...params} label="Responsables" helperText={cargandoPersonal ? 'Cargando Personal…' : 'Selecciona los responsables de la lista de Personal'} />} />
          : <Autocomplete multiple options={catalogo.ambientes} disabled={guardando}
            value={catalogo.ambientes.filter(row => ambienteIds.includes(row.id))}
            getOptionLabel={row => `${row.codigo} · ${row.nombre}`} isOptionEqualToValue={(a, b) => a.id === b.id}
            onChange={(_, values) => setAmbienteIds(values.map(row => row.id))}
            renderInput={params => <TextField {...params} label="Ambientes vinculados" />} />}
        <Stack direction="row" justifyContent="flex-end" gap={1}>
          <Button onClick={close} disabled={guardando}>Cancelar</Button>
          <Button type="submit" variant="contained" disabled={guardando || (ambiente && (cargandoPersonal || Boolean(errorPersonal)))}>{guardando ? 'Guardando…' : 'Guardar'}</Button>
        </Stack>
      </Stack>
    </Box>
  </Modal1>;
}

export function EliminarInventarioDialog({ tipo, item, onClose, onChanged }: Props) {
  const [eliminando, setEliminando] = useState(false);
  const [error, setError] = useState('');
  const close = () => { if (!eliminando) onClose(); };
  async function eliminar(event: FormEvent) {
    event.preventDefault();
    if (eliminando) return;
    setEliminando(true); setError('');
    try {
      await deleteInventario({ tipo, inventarioId: item.id });
      onChanged('Inventario eliminado.'); onClose();
    } catch (e) { setError(messageOf(e, 'No se pudo eliminar el inventario.')); }
    finally { setEliminando(false); }
  }
  return <Modal1 open title="Eliminar inventario" maxWidth="sm" onClose={close}>
    <Box component="form" onSubmit={eliminar}>
      <Stack gap={2}>
        {error && <Alert severity="error">{error}</Alert>}
        <Typography>¿Eliminar el inventario de <strong>{item.nombre}</strong>?</Typography>
        <Typography variant="body2" color="text.secondary">Si tiene bienes asignados, transfiérelos primero a otro ambiente.</Typography>
        <Stack direction="row" justifyContent="flex-end" gap={1}>
          <Button onClick={close} disabled={eliminando}>Cerrar</Button>
          <Button type="submit" color="error" variant="contained" disabled={eliminando}>{eliminando ? 'Eliminando…' : 'Eliminar'}</Button>
        </Stack>
      </Stack>
    </Box>
  </Modal1>;
}

export function TransferirInventarioDialog({ tipo, item, catalogo, onClose, onChanged }: Props) {
  const [bienes, setBienes] = useState<BienTransferencia[]>([]);
  const [seleccionados, setSeleccionados] = useState<Set<string>>(new Set());
  const [destinoId, setDestinoId] = useState('');
  const [cargando, setCargando] = useState(true);
  const [transfiriendo, setTransfiriendo] = useState(false);
  const [error, setError] = useState('');
  const [recarga, setRecarga] = useState(0);
  const destinos = catalogo.ambientes.filter(row => tipo !== 'ambiente' || row.id !== item.id);
  const close = () => { if (!transfiriendo) onClose(); };

  useEffect(() => {
    let activo = true;
    async function cargar() {
      setCargando(true); setError('');
      setBienes([]); setSeleccionados(new Set());
      try {
        const todos = new Map<string, BienTransferencia>();
        const cursores = new Set<string>();
        let despuesDe: string | null = null;
        do {
          const { data }: { data: BienesPage<BienTransferencia> } = await listBienesTransferencia({ tipo, inventarioId: item.id, despuesDe, resumen: true });
          if (!activo) return;
          data.bienes.forEach(bien => todos.set(bien.id, bien));
          despuesDe = data.siguiente;
          if (despuesDe && cursores.has(despuesDe)) throw Error('La lista cambió. Vuelve a cargar los bienes.');
          if (despuesDe) cursores.add(despuesDe);
        } while (despuesDe);
        setBienes([...todos.values()]); setSeleccionados(new Set());
      } catch (e) { if (activo) setError(messageOf(e, 'No se pudieron cargar los bienes.')); }
      finally { if (activo) setCargando(false); }
    }
    void cargar();
    return () => { activo = false; };
  }, [tipo, item.id, recarga]);

  async function transferir(event: FormEvent) {
    event.preventDefault();
    if (transfiriendo || cargando || !destinoId || !seleccionados.size || seleccionados.size > 200) return;
    setTransfiriendo(true); setError('');
    try {
      const { data } = await transferBienes({ tipo, inventarioId: item.id, ambienteId: destinoId, bienIds: [...seleccionados] });
      const destino = destinos.find(row => row.id === destinoId);
      const message = `${data.transferidos} ${data.transferidos === 1 ? 'bien transferido' : 'bienes transferidos'} a ${destino?.nombre ?? 'otro ambiente'}.`;
      onChanged(message);
      onClose();
    } catch (e) { setError(messageOf(e, 'No se pudieron transferir los bienes.')); }
    finally { setTransfiriendo(false); }
  }

  return <Modal1 open title="Transferir Bienes" maxWidth="md" onClose={close}>
    <Box component="form" onSubmit={transferir} sx={{ mt: '15px' }}>
      <Stack gap={2}>
        <Typography variant="body2">Origen: <strong>{item.nombre}</strong></Typography>
        {error && <Alert severity="error" action={<Button color="inherit" disabled={transfiriendo || cargando} onClick={() => setRecarga(value => value + 1)}>Recargar bienes</Button>}>{error}</Alert>}
        {cargando ? <LinearProgress aria-label="Cargando bienes para transferir" /> : <>
          <Box sx={{ maxHeight: 320, overflowY: 'auto', border: '1px solid', borderColor: 'divider', borderRadius: 1, p: 1 }}>
            {!!bienes.length && <FormControlLabel label="Todo" sx={{ display: 'flex', m: 0, py: 0.25 }} control={<Checkbox
              checked={seleccionados.size === bienes.length} indeterminate={seleccionados.size > 0 && seleccionados.size < bienes.length}
              disabled={transfiriendo} onChange={(_, checked) => setSeleccionados(new Set(checked ? bienes.map(bien => bien.id) : []))} />} />}
            {bienes.length ? bienes.map(bien => <FormControlLabel key={bien.id} sx={{ display: 'flex', m: 0, py: 0.25 }}
              label={`${bien.codigoInterno || bien.codigoSaa || 'Sin código'} · ${bien.denominacion}`} control={<Checkbox checked={seleccionados.has(bien.id)} disabled={transfiriendo}
                onChange={(_, checked) => setSeleccionados(current => {
                  const next = new Set(current); if (checked) next.add(bien.id); else next.delete(bien.id); return next;
                })} />} />)
              : <Typography color="text.secondary" sx={{ p: 1 }}>No hay bienes disponibles para transferir.</Typography>}
          </Box>
        </>}
        <TextField select label="Ambiente de destino" required value={destinoId} disabled={transfiriendo || cargando || !destinos.length}
          onChange={event => setDestinoId(event.target.value)}>
          {destinos.map(row => <MenuItem key={row.id} value={row.id}>{row.codigo} · {row.nombre}</MenuItem>)}
        </TextField>
        {!destinos.length && <Alert severity="info">No hay otro ambiente disponible para recibir los bienes.</Alert>}
        {seleccionados.size > 200 && <Alert severity="info">Selecciona hasta 200 bienes por transferencia.</Alert>}
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
          <Typography variant="body2" color="text.secondary">{seleccionados.size} seleccionados</Typography>
          <Stack direction="row" gap={1}>
            <Button onClick={close} disabled={transfiriendo}>Cancelar</Button>
            <Button type="submit" variant="contained" disabled={cargando || transfiriendo || !destinoId || !seleccionados.size || seleccionados.size > 200}>
              {transfiriendo ? 'Transfiriendo…' : 'Aceptar'}
            </Button>
          </Stack>
        </Stack>
      </Stack>
    </Box>
  </Modal1>;
}
