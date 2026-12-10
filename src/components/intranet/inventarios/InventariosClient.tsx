'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import AddIcon from '@mui/icons-material/Add';
import BusinessOutlinedIcon from '@mui/icons-material/BusinessOutlined';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import SearchIcon from '@mui/icons-material/Search';
import {
  Alert, Avatar, Box, Button, Chip, InputAdornment, LinearProgress, Link as MuiLink, Stack, Tab, Tabs,
  TextField, Typography,
} from '@mui/material';
import type { GridColDef, GridPaginationModel } from '@mui/x-data-grid';
import { esES } from '@mui/x-data-grid/locales';
import { httpsCallable } from 'firebase/functions';
import IntranetDataGrid from '@/components/intranet/IntranetDataGrid';
import IntranetListLayout from '@/components/intranet/IntranetListLayout';
import { useIntranetPermissions } from '@/hooks/useIntranetPermissions';
import { functions } from '@/lib/firebase';
import type {
  AmbienteInventario, BienInventario, CatalogoInventario, DocenteInventario, FichaBien, TipoInventario,
} from '@/lib/inventarios';
import FichaBienDialog from './FichaBienDialog';

const basePath = '/intranet/inventarios';
const bienesPageSize = 20;
const emptyBienes: BienInventario[] = [];
const localeGrid = esES.components.MuiDataGrid.defaultProps.localeText;
const listCatalogo = httpsCallable<undefined, CatalogoInventario>(functions, 'listInventarioCatalogo');
type InventoryKey = { tipo: TipoInventario; inventarioId: string };
type BienesPage = { bienes: BienInventario[]; siguiente: string | null };
const listBienes = httpsCallable<InventoryKey & { despuesDe: string | null }, BienesPage>(functions, 'listInventarioBienes');
const saveBien = httpsCallable<InventoryKey & {
  id: string; bien: FichaBien; editar: boolean;
}, { id: string; inventarioId: string }>(functions, 'saveInventarioBien');

const estadoColor = { Bueno: 'success', Regular: 'warning', Malo: 'error' } as const;

function inventoryHref(tipo: TipoInventario, id?: string) {
  const params = new URLSearchParams({ tipo });
  if (id) params.set('inventario', id);
  return `${basePath}?${params}`;
}

function findText(text: string) {
  return text.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message.toLowerCase() !== 'internal' ? error.message : fallback;
}

type CatalogoRow = { id: string; nombre: string; codigo: string; vinculados: string };

function Catalogo({ catalogo, tipo }: { catalogo: CatalogoInventario; tipo: TipoInventario }) {
  const [query, setQuery] = useState('');
  const [pagination, setPagination] = useState<GridPaginationModel>({ page: 0, pageSize: 30 });
  const ambientes = tipo === 'ambiente';
  const rows = useMemo<CatalogoRow[]>(() => {
    const ambienteNombre = new Map(catalogo.ambientes.map(({ id, nombre }) => [id, nombre]));
    const filtro = findText(query);
    return (ambientes ? catalogo.ambientes : catalogo.docentes).flatMap(item => {
      const codigo = 'codigo' in item ? item.codigo : '';
      const ubicaciones = 'codigo' in item
        ? item.responsables
        : item.ambienteIds.map(id => ambienteNombre.get(id) ?? '').filter(Boolean);
      if (!findText([item.nombre, codigo, ...ubicaciones].join(' ')).includes(filtro)) return [];
      return [{ id: item.id, nombre: item.nombre, codigo, vinculados: ubicaciones.join(', ') }];
    });
  }, [ambientes, catalogo, query]);
  const columns = useMemo<GridColDef<CatalogoRow>[]>(() => {
    const codigo: GridColDef<CatalogoRow> = { field: 'codigo', headerName: 'Código', width: 110 };
    return [
      ...(ambientes ? [codigo] : []),
      {
        field: 'nombre', headerName: ambientes ? 'Ambiente' : 'Docente', minWidth: 150, flex: 1,
        renderCell: ({ row, tabIndex }) => (
          <MuiLink href={inventoryHref(tipo, row.id)} target="_blank" rel="noopener"
            title="Abrir bienes en una pestaña nueva" underline="hover" tabIndex={tabIndex}>
            {row.nombre}
          </MuiLink>
        ),
      },
      {
        field: 'vinculados', headerName: ambientes ? 'Responsables' : 'Ambientes vinculados', minWidth: 170, flex: 1,
        valueFormatter: (value: string) => value || (ambientes ? 'Sin responsable asignado' : 'Sin ambiente vinculado'),
      },
    ];
  }, [ambientes, tipo]);

  return (
    <IntranetListLayout title="Inventarios" commands={
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'stretch', sm: 'center' }} gap={1.5}>
        <Tabs value={tipo} aria-label="Tipos de inventario" variant="scrollable" scrollButtons={false}>
          <Tab value="ambiente" label={`Ambientes (${catalogo.ambientes.length})`} component={Link} href={inventoryHref('ambiente')}
            icon={<BusinessOutlinedIcon fontSize="small" />} iconPosition="start" sx={{ textTransform: 'none' }} />
          <Tab value="docente" label={`Docentes (${catalogo.docentes.length})`} component={Link} href={inventoryHref('docente')}
            icon={<PersonOutlineIcon fontSize="small" />} iconPosition="start" sx={{ textTransform: 'none' }} />
        </Tabs>
        <TextField label={ambientes ? 'Buscar ambiente o responsable' : 'Buscar docente o ambiente'}
          size="small" value={query} onChange={event => {
            setQuery(event.target.value);
            setPagination(previous => ({ ...previous, page: 0 }));
          }}
          sx={{ width: { xs: '100%', sm: 320 } }}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }} />
      </Stack>
    }>
      <IntranetDataGrid
        aria-label={ambientes ? 'Inventarios por ambiente' : 'Inventarios por docente'}
        rows={rows}
        columns={columns}
        ignoreDiacritics
        paginationModel={pagination}
        onPaginationModelChange={setPagination}
        localeText={{ ...localeGrid, noRowsLabel: query ? 'No hay coincidencias con la búsqueda.' : 'El catálogo aún no tiene registros.' }}
      />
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
      field: 'denominacion', headerName: 'Denominación', minWidth: 148, flex: 1,
      renderCell: ({ row, tabIndex }) => (
        <Button size="small" tabIndex={tabIndex} disabled={cargando}
          onClick={() => { setMensaje(''); setFicha({ bien: row }); }}
          sx={{ px: 0, textAlign: 'left', textTransform: 'none' }}>
          {row.denominacion}
        </Button>
      ),
    },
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
            Volver a Inventarios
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
        {mensaje && <Alert severity="success" onClose={() => setMensaje('')}>{mensaje}</Alert>}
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
    listCatalogo().then(
      ({ data }) => { if (activo) setCatalogo(data); },
      e => { if (activo) setError(errorMessage(e, 'No se pudo cargar el catálogo de inventarios.')); },
    );
    return () => { activo = false; };
  }, [puedeVer, recarga]);

  const item = (tipo === 'ambiente' ? catalogo?.ambientes : catalogo?.docentes)?.find(row => row.id === seleccionado);

  if (loading || !puedeVer || !catalogo) {
    return (
      <IntranetListLayout title={seleccionado ? 'Bienes' : 'Inventarios'} showToolbar={false}>
        {loading || (puedeVer && !error) ? (
          <LinearProgress aria-label={loading ? 'Cargando permisos' : 'Cargando catálogo'} />
        ) : !puedeVer ? (
          <Alert severity="warning">Tu rol no tiene permiso para ver Inventarios.</Alert>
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
          Volver a Inventarios
        </MuiLink>
      }>
        <Alert severity="warning">El inventario seleccionado no existe.</Alert>
      </IntranetListLayout>
    );
  }

  return <Catalogo key={tipo} tipo={tipo} catalogo={catalogo} />;
}
