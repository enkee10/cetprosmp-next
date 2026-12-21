'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import AddIcon from '@mui/icons-material/Add';
import BusinessOutlinedIcon from '@mui/icons-material/BusinessOutlined';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import {
  Alert, Avatar, Box, Button, Chip, IconButton, LinearProgress, Link as MuiLink, Menu, MenuItem, Stack, Tab, Tabs,
  Typography,
} from '@mui/material';
import type { GridColDef, GridPaginationModel } from '@mui/x-data-grid';
import { esES } from '@mui/x-data-grid/locales';
import IntranetDataGrid from '@/components/intranet/IntranetDataGrid';
import IntranetListLayout from '@/components/intranet/IntranetListLayout';
import AutoDismissAlert from '@/components/intranet/AutoDismissAlert';
import PersonalAvatar from '@/components/intranet/PersonalAvatar';
import { useIntranetPermissions } from '@/hooks/useIntranetPermissions';
import { deleteInventario, listBienes, listCatalogo, listPersonal, saveBien } from '@/lib/inventariosApi';
import type {
  AmbienteInventario, BienesPage, BienInventario, CatalogoInventario, DocenteInventario, FichaBien, TipoInventario,
} from '@/lib/inventarios';
import FichaBienDialog from './FichaBienDialog';
import { EditarInventarioDialog, EliminarInventarioDialog, TransferirInventarioDialog } from './InventarioDialogs';

const basePath = '/intranet/inventarios';
const bienesPageSize = 20;
const emptyBienes: BienInventario[] = [];
const localeGrid = esES.components.MuiDataGrid.defaultProps.localeText;

const estadoColor = { Bueno: 'success', Regular: 'warning', Malo: 'error' } as const;

function inventoryHref(tipo: TipoInventario, id?: string) {
  const params = new URLSearchParams({ tipo });
  if (id) params.set('inventario', id);
  return `${basePath}?${params}`;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message.toLowerCase() !== 'internal' ? error.message : fallback;
}

const nombreComparable = (nombre: string) => nombre.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es-PE');
type CatalogoRow = { id: string; nombre: string; codigo: string; piso?: number; vinculados: string; avatar?: string };

function Catalogo({ catalogo, tipo, error, onChanged }: {
  catalogo: CatalogoInventario; tipo: TipoInventario; error: string; onChanged: () => void;
}) {
  const { can } = useIntranetPermissions();
  const [mensaje, setMensaje] = useState('');
  const [errorAccion, setErrorAccion] = useState('');
  const [eliminando, setEliminando] = useState<string | null>(null);
  const [nuevoAmbiente, setNuevoAmbiente] = useState<AmbienteInventario | null>(null);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; id: string } | null>(null);
  const [dialogo, setDialogo] = useState<{
    accion: 'editar' | 'eliminar' | 'transferir'; item: AmbienteInventario | DocenteInventario;
  } | null>(null);
  const [pagination, setPagination] = useState<GridPaginationModel>({ page: 0, pageSize: tipo === 'ambiente' ? 50 : 30 });
  const ambientes = tipo === 'ambiente';
  const [avatares, setAvatares] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (ambientes) return;
    let activo = true;
    listPersonal().then(({ data }) => {
      if (!activo) return;
      const coincidencias = new Map<string, Map<number, string>>();
      for (const person of data.personal ?? []) {
        for (const nombre of [person.userUsername, person.nombreCompleto, person.displayName]) {
          if (!nombre?.trim()) continue;
          const key = nombreComparable(nombre);
          const personas = coincidencias.get(key) ?? new Map<number, string>();
          personas.set(person.id, person.avatar?.trim() ?? '');
          coincidencias.set(key, personas);
        }
      }
      setAvatares(new Map([...coincidencias].map(([nombre, personas]) => [nombre, personas.size === 1 ? [...personas.values()][0] : ''])));
    }).catch(() => { if (activo) setAvatares(new Map()); });
    return () => { activo = false; };
  }, [ambientes]);
  const rows = useMemo<CatalogoRow[]>(() => {
    const ambienteNombre = new Map(catalogo.ambientes.map(({ id, nombre }) => [id, nombre]));
    return (ambientes ? catalogo.ambientes : catalogo.docentes).map(item => {
      const codigo = 'codigo' in item ? item.codigo : '';
      const ubicaciones = 'codigo' in item
        ? item.responsables
        : item.ambienteIds.map(id => ambienteNombre.get(id) ?? '').filter(Boolean);
      return { id: item.id, nombre: item.nombre, codigo, piso: 'codigo' in item ? (item.piso ?? 1) : undefined, vinculados: ubicaciones.join(', '), avatar: avatares.get(nombreComparable(item.nombre)) };
    });
  }, [ambientes, catalogo, avatares]);
  const columns = useMemo<GridColDef<CatalogoRow>[]>(() => {
    const codigo: GridColDef<CatalogoRow> = { field: 'codigo', headerName: 'Código', width: 110 };
    const piso: GridColDef<CatalogoRow> = { field: 'piso', headerName: 'Piso', width: 72, type: 'number', align: 'center', headerAlign: 'center' };
    const avatar: GridColDef<CatalogoRow> = {
      field: 'avatar', headerName: 'Avatar', width: 68, minWidth: 68, maxWidth: 68, sortable: false, filterable: false,
      renderCell: ({ row }) => <PersonalAvatar src={row.avatar} nombre={row.nombre} />,
    };
    return [
      ...(ambientes ? [codigo] : [avatar]),
      {
        field: 'nombre', headerName: ambientes ? 'Ambiente' : 'Docente', minWidth: 150, flex: 1,
        renderCell: ({ row, tabIndex }) => (
          <MuiLink href={inventoryHref(tipo, row.id)} target="_blank" rel="noopener"
            title="Abrir bienes en una pestaña nueva" underline="hover" tabIndex={tabIndex}>
            {row.nombre}
          </MuiLink>
        ),
      },
      ...(ambientes ? [piso] : []),
      {
        field: 'vinculados', headerName: ambientes ? 'Responsables' : 'Ambientes vinculados', minWidth: 170, flex: 1,
        valueFormatter: (value: string) => value || (ambientes ? 'Sin responsable asignado' : 'Sin ambiente vinculado'),
      },
      {
        field: 'actions', headerName: 'Campos', width: 56, align: 'center', sortable: false, filterable: false,
        renderCell: ({ row }) => <IconButton size="small" disabled={Boolean(eliminando)} aria-label={`Opciones de ${row.nombre}`}
          onClick={event => setMenu({ anchor: event.currentTarget, id: row.id })}><MoreHorizIcon /></IconButton>,
      },
    ];
  }, [ambientes, tipo, eliminando]);

  async function abrir(accion: 'editar' | 'eliminar' | 'transferir') {
    if (eliminando) return;
    const item = (ambientes ? catalogo.ambientes : catalogo.docentes).find(row => row.id === menu?.id);
    setMenu(null);
    if (!item) return;
    setMensaje(''); setErrorAccion('');
    if (accion === 'eliminar' && ambientes) {
      if (!window.confirm(`¿Eliminar el ambiente «${item.nombre}»?\n\nSi tiene bienes, se transferirán automáticamente a Patio Principal.`)) return;
      setEliminando(item.id);
      try {
        const { data } = await deleteInventario({ tipo, inventarioId: item.id });
        setMensaje(data.transferidos
          ? `Ambiente eliminado. ${data.transferidos === 1 ? '1 bien transferido' : `${data.transferidos} bienes transferidos`} a Patio Principal.`
          : 'Ambiente eliminado.');
        onChanged();
      } catch (e) { setErrorAccion(errorMessage(e, 'No se pudo eliminar el ambiente.')); }
      finally { setEliminando(null); }
      return;
    }
    setDialogo({ accion, item });
  }
  const dialogProps = dialogo ? {
    tipo, item: dialogo.item, catalogo, onClose: () => setDialogo(null),
    onChanged: (message: string) => { setMensaje(message); onChanged(); },
  } : null;

  return (
    <IntranetListLayout title="Ambientes" commands={
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'stretch', sm: 'center' }} gap={1.5} useFlexGap flexWrap="wrap">
        <Tabs value={tipo} aria-label="Tipos de inventario" variant="scrollable" scrollButtons={false}>
          <Tab value="ambiente" label={`Ambientes (${catalogo.ambientes.length})`} component={Link} href={inventoryHref('ambiente')}
            icon={<BusinessOutlinedIcon fontSize="small" />} iconPosition="start" sx={{ textTransform: 'none' }} />
          <Tab value="docente" label={`Docentes (${catalogo.docentes.length})`} component={Link} href={inventoryHref('docente')}
            icon={<PersonOutlineIcon fontSize="small" />} iconPosition="start" sx={{ textTransform: 'none' }} />
        </Tabs>
        {ambientes && can('inventarios', 'create') && <Button variant="outlined" startIcon={<AddIcon />} onClick={() => {
          const siguiente = catalogo.ambientes.filter(item => /^A\d+-/.test(item.codigo)).length + 1;
          setMensaje('');
          setNuevoAmbiente({ id: crypto.randomUUID(), codigo: `A${String(siguiente).padStart(2, '0')}-`, nombre: '', piso: 1, responsables: [] });
        }}>Registrar ambiente</Button>}
      </Stack>
    }>
      {mensaje && <AutoDismissAlert severity="success" onClose={() => setMensaje('')} sx={{ mb: 1.5 }}>{mensaje}</AutoDismissAlert>}
      {errorAccion && <Alert severity="error" onClose={() => setErrorAccion('')} sx={{ mb: 1.5 }}>{errorAccion}</Alert>}
      {eliminando && <LinearProgress aria-label="Eliminando ambiente" sx={{ mb: 1.5 }} />}
      {error && <Alert severity="error" action={<Button color="inherit" onClick={onChanged}>Recargar</Button>} sx={{ mb: 1.5 }}>{error}</Alert>}
      <IntranetDataGrid
        aria-label={ambientes ? 'Inventarios por ambiente' : 'Inventarios por docente'}
        rows={rows}
        columns={columns}
        ignoreDiacritics
        paginationModel={pagination}
        onPaginationModelChange={setPagination}
        localeText={{ ...localeGrid, noRowsLabel: 'El catálogo aún no tiene registros.' }}
      />
      <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={() => setMenu(null)} disableScrollLock>
        <MenuItem disabled={!can('inventarios', 'edit')} onClick={() => abrir('editar')}>Editar</MenuItem>
        <MenuItem disabled={!can('inventarios', 'delete')} onClick={() => abrir('eliminar')}>Eliminar</MenuItem>
        <MenuItem disabled={!can('inventarios', 'edit')} onClick={() => abrir('transferir')}>Transferir</MenuItem>
      </Menu>
      {dialogProps && dialogo?.accion === 'editar' && <EditarInventarioDialog {...dialogProps} />}
      {dialogProps && dialogo?.accion === 'eliminar' && <EliminarInventarioDialog {...dialogProps} />}
      {dialogProps && dialogo?.accion === 'transferir' && <TransferirInventarioDialog {...dialogProps} />}
      {nuevoAmbiente && <EditarInventarioDialog nuevo tipo="ambiente" item={nuevoAmbiente} catalogo={catalogo}
        onClose={() => setNuevoAmbiente(null)} onChanged={message => { setMensaje(message); onChanged(); }} />}
    </IntranetListLayout>
  );
}

function Inventario({ tipo, item, ambientes }: {
  tipo: TipoInventario; item: AmbienteInventario | DocenteInventario; ambientes: AmbienteInventario[];
}) {
  const { can } = useIntranetPermissions();
  const [pagina, setPagina] = useState<BienesPage | null>(null);
  const [cursores, setCursores] = useState<(string | null)[]>([null]);
  const [recarga, setRecarga] = useState(0);
  const [rowCount, setRowCount] = useState(-1);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [mensaje, setMensaje] = useState('');
  const [ficha, setFicha] = useState<{ bien: BienInventario | null } | null>(null);
  const page = cursores.length - 1;
  const cursor = cursores[page];
  const esAmbiente = 'codigo' in item;
  const inventarioId = item.id;

  useEffect(() => {
    let activo = true;
    listBienes({ tipo, inventarioId, despuesDe: cursor }).then(
      ({ data }) => {
        if (!activo) return;
        setPagina(data);
        setRowCount(data.siguiente ? -1 : page * bienesPageSize + data.bienes.length);
      },
      e => {
        if (activo) {
          setPagina(null);
          setError(errorMessage(e, 'No se pudieron cargar los bienes.'));
        }
      },
    ).finally(() => { if (activo) setCargando(false); });
    return () => { activo = false; };
  }, [tipo, inventarioId, cursor, page, recarga]);

  function cambiarPagina(siguiente: (string | null)[]) {
    setCargando(true);
    setError('');
    setCursores(siguiente);
    setRecarga(previous => previous + 1);
  }

  function paginar({ page: siguiente }: GridPaginationModel) {
    if (cargando) return;
    if (siguiente < page) cambiarPagina(cursores.slice(0, siguiente + 1));
    if (siguiente === page + 1 && pagina?.siguiente) cambiarPagina([...cursores, pagina.siguiente]);
  }

  async function guardar(id: string, bien: FichaBien) {
    const { data } = await saveBien({ tipo, inventarioId, id, bien, editar: Boolean(ficha?.bien) });
    setFicha(null);
    const ambiente = ambientes.find(row => row.id === data.inventarioId);
    setMensaje(data.inventarioId !== inventarioId && ambiente
      ? `Bien trasladado a ${ambiente.nombre}.`
      : 'Bien guardado.');
    cambiarPagina([null]);
  }

  const columns = useMemo<GridColDef<BienInventario>[]>(() => [
    {
      field: 'miniatura', headerName: 'Miniatura', width: 88,
      renderCell: ({ row }) => (
        <Avatar variant="rounded" src={row.miniatura || undefined} alt={row.miniatura ? row.denominacion : undefined}
          sx={{ width: 36, height: 36, bgcolor: 'action.hover', color: 'text.secondary' }}>
          <ImageOutlinedIcon fontSize="small" />
        </Avatar>
      ),
    },
    { field: 'codigoInterno', headerName: 'Código interno', width: 126 },
    {
      field: 'denominacion', headerName: 'Descripción', minWidth: 220, flex: 1,
      renderCell: ({ row, tabIndex }) => (
        <Button size="small" tabIndex={tabIndex} disabled={cargando}
          onClick={() => { setMensaje(''); setFicha({ bien: row }); }}
          sx={{ px: 0, textAlign: 'left', textTransform: 'none' }}>
          {row.denominacion}
        </Button>
      ),
    },
    { field: 'marca', headerName: 'Marca', width: 120 },
    { field: 'modelo', headerName: 'Modelo', width: 120 },
    { field: 'dimensiones', headerName: 'Dimensiones', width: 130 },
    { field: 'serie', headerName: 'Serie', width: 130 },
    { field: 'color', headerName: 'Color', width: 100 },
    {
      field: 'estado', headerName: 'Estado', width: 98,
      renderCell: ({ row }) => row.estado && (
        <Chip label={row.estado} size="small" color={estadoColor[row.estado]} variant="outlined" />
      ),
    },
    {
      field: 'observacion', headerName: 'Observación', minWidth: 150, flex: 1,
      renderCell: ({ row }) => (
        <Box className="MuiDataGrid-cellContent" title={row.observacion || undefined}>
          {row.observacion || '—'}
        </Box>
      ),
    },
  ], [cargando]);

  return (
    <IntranetListLayout title={`Bienes · ${item.nombre}${esAmbiente ? ` (${item.codigo})` : ''}`} commands={
      <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1.5} useFlexGap flexWrap="wrap">
        <Stack gap={0.5} alignItems="flex-start">
          <MuiLink component={Link} href={inventoryHref(tipo)} underline="hover" variant="body2">
            Volver a Ambientes
          </MuiLink>
          <Typography variant="body2" color="text.secondary">
            {esAmbiente
              ? (item.responsables.length ? `Responsables · ${item.responsables.join(', ')}` : 'Sin responsable asignado')
              : 'Inventario por docente'}
          </Typography>
        </Stack>
        {can('inventarios', 'create') && (
          <Button variant="outlined" startIcon={<AddIcon />} onClick={() => { setMensaje(''); setFicha({ bien: null }); }}>
            Nuevo bien
          </Button>
        )}
      </Stack>
    }>
      <Stack gap={1.5}>
        {mensaje && <AutoDismissAlert severity="success" onClose={() => setMensaje('')}>{mensaje}</AutoDismissAlert>}
        {error && (
          <Alert severity="error" action={<Button color="inherit" onClick={() => cambiarPagina([null])}>Recargar bienes</Button>}>
            {error}
          </Alert>
        )}
        <IntranetDataGrid
          aria-label="Bienes asignados"
          rows={pagina?.bienes ?? emptyBienes}
          columns={columns}
          loading={cargando}
          sx={{ minHeight: 180 }}
          paginationMode="server"
          paginationModel={{ page, pageSize: bienesPageSize }}
          onPaginationModelChange={paginar}
          rowCount={rowCount}
          pageSizeOptions={[bienesPageSize]}
          disableColumnSorting
          disableColumnFilter
          localeText={{ ...localeGrid, noRowsLabel: error ? 'No se pudieron cargar los bienes.' : 'Aún no hay bienes asignados a este inventario.' }}
        />
        {ficha && (
          <FichaBienDialog ambientes={ambientes} ambienteInicial={esAmbiente ? item.id : ''} bien={ficha.bien}
            soloLectura={Boolean(ficha.bien) && !can('inventarios', 'edit')} onClose={() => setFicha(null)} onSave={guardar} />
        )}
      </Stack>
    </IntranetListLayout>
  );
}

export default function InventariosClient() {
  const params = useSearchParams();
  const tipo = params.get('tipo') === 'docente' ? 'docente' : 'ambiente';
  const seleccionado = params.get('inventario');
  const { can, loading } = useIntranetPermissions();
  const puedeVer = can('inventarios', 'view');
  const [catalogo, setCatalogo] = useState<CatalogoInventario | null>(null);
  const [error, setError] = useState('');
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    if (!puedeVer) return;
    let activo = true;
    setError('');
    listCatalogo().then(
      ({ data }) => { if (activo) setCatalogo(data); },
      e => { if (activo) setError(errorMessage(e, 'No se pudo cargar el catálogo de inventarios.')); },
    );
    return () => { activo = false; };
  }, [puedeVer, recarga]);

  const item = (tipo === 'ambiente' ? catalogo?.ambientes : catalogo?.docentes)?.find(row => row.id === seleccionado);

  if (loading || !puedeVer || !catalogo) {
    return (
      <IntranetListLayout title={seleccionado ? 'Bienes' : 'Ambientes'} showToolbar={false}>
        {loading || (puedeVer && !error) ? (
          <LinearProgress aria-label={loading ? 'Cargando permisos' : 'Cargando catálogo'} />
        ) : !puedeVer ? (
          <Alert severity="warning">Tu rol no tiene permiso para ver Ambientes.</Alert>
        ) : (
          <Alert severity="error" action={
            <Button color="inherit" onClick={() => { setError(''); setRecarga(previous => previous + 1); }}>Reintentar</Button>
          }>
            {error}
          </Alert>
        )}
      </IntranetListLayout>
    );
  }

  if (item) {
    return <Inventario key={`${tipo}:${item.id}`} tipo={tipo} item={item} ambientes={catalogo.ambientes} />;
  }

  if (seleccionado) {
    return (
      <IntranetListLayout title="Bienes" commands={
        <MuiLink component={Link} href={inventoryHref(tipo)} underline="hover" variant="body2">
          Volver a Ambientes
        </MuiLink>
      }>
        <Alert severity="warning">El inventario seleccionado no existe.</Alert>
      </IntranetListLayout>
    );
  }

  return <Catalogo key={tipo} tipo={tipo} catalogo={catalogo} error={error} onChanged={() => setRecarga(value => value + 1)} />;
}
