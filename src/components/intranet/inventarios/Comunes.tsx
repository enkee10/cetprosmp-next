'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert, Autocomplete, Box, Button, IconButton, LinearProgress, Link, Menu, MenuItem, Stack, TextField } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import type { GridColDef } from '@mui/x-data-grid';
import Modal1 from '@/components/Modal1';
import IntranetListLayout from '@/components/intranet/IntranetListLayout';
import IntranetDataGrid from '@/components/intranet/IntranetDataGrid';
import AutoDismissAlert from '@/components/intranet/AutoDismissAlert';
import { useIntranetPermissions } from '@/hooks/useIntranetPermissions';
import { createComun, deleteInventario, listPersonalInventarios, updateInventario } from '@/lib/inventariosApi';
import type { CatalogoInventario, ComunInventario, PersonalInventario } from '@/lib/inventarios';

const baseColumns: GridColDef<ComunInventario>[] = [
  { field: 'nombre', headerName: 'Común', minWidth: 220, flex: 1,
    renderCell: ({ row, tabIndex }) => <Link href={`/intranet/comunes?inventario=${encodeURIComponent(row.id)}`}
      color="text.primary" underline="hover" tabIndex={tabIndex}>{row.nombre}</Link> },
  { field: 'integrantes', headerName: 'Docentes', minWidth: 300, flex: 2,
    valueGetter: (_value, row) => row.integrantes.map(person => person.nombre).join(' - ') || 'Sin asignar' },
];

function FichaComun({ item, onClose, onSaved }: { item?: ComunInventario; onClose: () => void; onSaved: () => void }) {
  const [personal, setPersonal] = useState<PersonalInventario[]>([]);
  const [seleccionados, setSeleccionados] = useState<PersonalInventario[]>(item?.integrantes ?? []);
  const [nombrePersonalizado, setNombrePersonalizado] = useState<string | null>(() =>
    item && item.nombre !== item.integrantes.map(person => person.nickName || person.nombre).join(' - ') ? item.nombre : null);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const [errorPersonal, setErrorPersonal] = useState('');
  const [recarga, setRecarga] = useState(0);
  const nombre = nombrePersonalizado ?? seleccionados.map(person => person.nickName || person.nombre).join(' - ');
  const personalPendiente = seleccionados.length > 0 && (cargando || Boolean(errorPersonal));

  useEffect(() => {
    let activo = true;
    setCargando(true); setErrorPersonal('');
    listPersonalInventarios().then(({ data }) => {
      if (!activo) return;
      setPersonal(data.personal);
      setSeleccionados(values => values.map(person => data.personal.find(row => row.personalId === person.personalId) ?? person));
    },
      e => { if (activo) setErrorPersonal(e instanceof Error ? e.message : 'No se pudo cargar Personal.'); })
      .finally(() => { if (activo) setCargando(false); });
    return () => { activo = false; };
  }, [recarga]);

  async function guardar(event: FormEvent) {
    event.preventDefault();
    if (guardando || personalPendiente || !nombre.trim()) return;
    setGuardando(true); setError('');
    try {
      const personalIds = seleccionados.map(person => person.personalId);
      if (item) await updateInventario({ tipo: 'comun', inventarioId: item.id, inventario: {
        nombre, personalIds,
      } });
      else await createComun({ personalIds, nombre });
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar el inventario común.'); }
    finally { setGuardando(false); }
  }

  return <Modal1 open title={item ? 'Editar común' : 'Registrar común'} maxWidth="md" onClose={() => { if (!guardando) onClose(); }}>
    <Box component="form" onSubmit={guardar} sx={{ pt: 1.5 }}>
      <Stack gap={2}>
        {cargando && <LinearProgress aria-label="Cargando Personal" />}
        {errorPersonal && <Alert severity="error" action={<Button color="inherit" onClick={() => setRecarga(value => value + 1)}>Reintentar</Button>}>{errorPersonal}</Alert>}
        {error && <Alert severity="error">{error}</Alert>}
        <Autocomplete multiple options={personal} value={seleccionados} disabled={cargando || guardando || Boolean(errorPersonal)}
          getOptionLabel={person => person.nombre} getOptionKey={person => person.personalId}
          isOptionEqualToValue={(a, b) => a.personalId === b.personalId} noOptionsText="Sin coincidencias en Personal"
          onChange={(_, value) => setSeleccionados(value)}
          renderInput={params => <TextField {...params} label="Docentes" helperText="Opcional. Déjalo vacío para bienes en tránsito o sin asignar." />} />
        <TextField label="Nombre del común" value={nombre} required disabled={guardando}
          onChange={event => setNombrePersonalizado(event.target.value)} slotProps={{ htmlInput: { maxLength: 160 } }} />
        <Stack direction="row" justifyContent="flex-end" gap={1}>
          <Button onClick={onClose} disabled={guardando}>Cancelar</Button>
          <Button type="submit" variant="contained" disabled={guardando || personalPendiente || !nombre.trim()}>
            {guardando ? 'Guardando…' : 'Guardar'}
          </Button>
        </Stack>
      </Stack>
    </Box>
  </Modal1>;
}

export default function Comunes({ catalogo, onChanged }: { catalogo: CatalogoInventario; onChanged: () => void }) {
  const { can } = useIntranetPermissions();
  const [ficha, setFicha] = useState<{ item?: ComunInventario } | null>(null);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; item: ComunInventario } | null>(null);
  const [eliminando, setEliminando] = useState(false);
  const [error, setError] = useState('');
  const [mensaje, setMensaje] = useState('');
  const [pagination, setPagination] = useState({ page: 0, pageSize: 30 });
  const columns = useMemo<GridColDef<ComunInventario>[]>(() => [
    { field: 'numero', headerName: 'N°', width: 64, align: 'center', headerAlign: 'center', sortable: false, filterable: false,
      renderCell: params => pagination.page * pagination.pageSize + params.api.getRowIndexRelativeToVisibleRows(params.id) + 1 },
    ...baseColumns,
    { field: 'actions', headerName: 'Campos', width: 56, align: 'center', sortable: false, filterable: false,
      renderCell: ({ row }) => <IconButton size="small" disabled={eliminando} aria-label={`Opciones de ${row.nombre}`}
        onClick={event => setMenu({ anchor: event.currentTarget, item: row })}><MoreHorizIcon /></IconButton> },
  ], [pagination, eliminando]);

  async function eliminar() {
    const item = menu?.item;
    setMenu(null);
    if (!item || eliminando || !window.confirm(`¿Eliminar el común «${item.nombre}»?\n\nSus bienes se transferirán automáticamente a Patio Principal.`)) return;
    setEliminando(true); setError(''); setMensaje('');
    try {
      const { data } = await deleteInventario({ tipo: 'comun', inventarioId: item.id });
      setMensaje(data.transferidos
        ? `Común eliminado. ${data.transferidos === 1 ? '1 bien transferido' : `${data.transferidos} bienes transferidos`} a Patio Principal.`
        : 'Común eliminado.');
      onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo eliminar el común.'); }
    finally { setEliminando(false); }
  }

  return <IntranetListLayout title="Comunes" commands={can('inventarios', 'create') &&
    <Button variant="outlined" startIcon={<AddIcon />} disabled={eliminando} onClick={() => { setError(''); setFicha({}); }}>Registrar común</Button>}>
    {mensaje && <AutoDismissAlert severity="success" onClose={() => setMensaje('')} sx={{ mb: 1.5 }}>{mensaje}</AutoDismissAlert>}
    {error && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 1.5 }}>{error}</Alert>}
    {eliminando && <LinearProgress aria-label="Eliminando común" sx={{ mb: 1.5 }} />}
    <IntranetDataGrid aria-label="Inventarios comunes" rows={catalogo.comunes} columns={columns} ignoreDiacritics
      paginationModel={pagination} onPaginationModelChange={setPagination}
      localeText={{ noRowsLabel: 'Aún no hay inventarios comunes.' }} />
    <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={() => setMenu(null)} disableScrollLock>
      <MenuItem disabled={!can('inventarios', 'edit')} onClick={() => {
        if (menu) { setError(''); setFicha({ item: menu.item }); }
        setMenu(null);
      }}>Editar</MenuItem>
      <MenuItem disabled={!can('inventarios', 'delete')} onClick={eliminar}>Eliminar</MenuItem>
    </Menu>
    {ficha && <FichaComun item={ficha.item} onClose={() => setFicha(null)} onSaved={() => {
      setFicha(null); setMensaje(ficha.item ? 'Inventario común actualizado.' : 'Inventario común registrado.'); onChanged();
    }} />}
  </IntranetListLayout>;
}
