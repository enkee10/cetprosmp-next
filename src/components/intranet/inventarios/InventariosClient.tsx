'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import AddIcon from '@mui/icons-material/Add';
import BusinessOutlinedIcon from '@mui/icons-material/BusinessOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import {
  Alert, Autocomplete, Avatar, Box, Button, Chip, IconButton, LinearProgress, Link as MuiLink, Menu, MenuItem, Stack, Tab, Tabs,
  SvgIcon, TextField, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import type { GridColDef, GridColumnVisibilityModel, GridPaginationModel } from '@mui/x-data-grid';
import { esES } from '@mui/x-data-grid/locales';
import IntranetDataGrid from '@/components/intranet/IntranetDataGrid';
import IntranetListLayout from '@/components/intranet/IntranetListLayout';
import IntranetDocumentTitle from '@/components/intranet/IntranetDocumentTitle';
import AutoDismissAlert from '@/components/intranet/AutoDismissAlert';
import PersonalAvatar from '@/components/intranet/PersonalAvatar';
import { useIntranetPermissions } from '@/hooks/useIntranetPermissions';
import { useAuth } from '@/context/AuthContext';
import { useInventarioLecturas } from '@/hooks/useInventarioLecturas';
import { prepararSonidoLectura } from '@/lib/inventarioLecturas';
import { guardarVistaInventario, leerVistaInventario, vistaInventarioVacia, type EscaneoAbierto, type VistaInventario } from '@/lib/inventarioVista';
import { deleteBien, deleteInventario, listBienes, listBienesGeneral, listCatalogo, listPersonal, saveBien, quitarBien } from '@/lib/inventariosApi';
import { useInventarioSesion } from '@/hooks/useInventarioSesion';
import { useInventarioImagenes } from '@/hooks/useInventarioImagenes';
import { imagenesBienKey, type CambiosImagenesBien, type ImagenBien } from '@/lib/inventarios';
import type {
  AmbienteInventario, BienesPage, BienInstitucional, CatalogoInventario, ComunInventario, DocenteInventario, FichaBien, InventoryKey, TipoInventario,
} from '@/lib/inventarios';
import FichaBienDialog from './FichaBienDialog';
import { EditarInventarioDialog, EliminarInventarioDialog, TransferirInventarioDialog } from './InventarioDialogs';
import Comunes from './Comunes';
import InventarioScanner from './InventarioScanner';
import InventarioLecturas from './InventarioLecturas';
import TransferenciasBien from './TransferenciasBien';
import ImagenBienModal from './ImagenBienModal';

const basePath = '/intranet/inventarios';
const bienesPageSize = 100;
const emptyBienes: BienInstitucional[] = [];
const localeGrid = esES.components.MuiDataGrid.defaultProps.localeText;

const estadoColor = { Nuevo: 'info', Bueno: 'success', Regular: 'warning', Malo: 'error', Perdido: 'error', Baja: 'default' } as const;

function BarcodeScanIcon() {
  return <SvgIcon>
    <path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3"
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <path d="M6 6h1v12H6zm2 0h2v12H8zm3 0h1v12h-1zm2 0h2v12h-2zm3 0h.75v12H16zm1.75 0H19v12h-1.25z" />
    <path d="M3 12h18" fill="none" stroke="currentColor" strokeWidth="1.5" />
  </SvgIcon>;
}

function inventoryHref(tipo: TipoInventario | 'bienes', id?: string) {
  if (tipo === 'bienes') return '/intranet/bienes';
  if (tipo === 'comun') return `/intranet/comunes${id ? `?inventario=${encodeURIComponent(id)}` : ''}`;
  const params = new URLSearchParams({ tipo });
  if (id) params.set('inventario', id);
  return `${basePath}?${params}`;
}

function InventarioTabs({ tipo, catalogo }: { tipo: TipoInventario | 'bienes'; catalogo: CatalogoInventario }) {
  return <Tabs value={tipo} aria-label="Tipos de inventario" variant="scrollable" scrollButtons={false}>
    <Tab value="ambiente" label={`Ambientes (${catalogo.ambientes.length})`} component={Link} href={inventoryHref('ambiente')}
      icon={<BusinessOutlinedIcon fontSize="small" />} iconPosition="start" sx={{ textTransform: 'none' }} />
    <Tab value="comun" label={`Comunes (${catalogo.comunes.length})`} component={Link} href={inventoryHref('comun')}
      sx={{ textTransform: 'none' }} />
    <Tab value="docente" label={`Docentes (${catalogo.docentes.length})`} component={Link} href={inventoryHref('docente')}
      icon={<PersonOutlineIcon fontSize="small" />} iconPosition="start" sx={{ textTransform: 'none' }} />
    <Tab value="bienes" label="Bienes" component={Link} href={inventoryHref('bienes')}
      icon={<Inventory2OutlinedIcon fontSize="small" />} iconPosition="start" sx={{ textTransform: 'none' }} />
  </Tabs>;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message.toLowerCase() !== 'internal' ? error.message : fallback;
}

const nombreComparable = (nombre: string) => nombre.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es-PE');
type CatalogoRow = { id: string; nombre: string; codigo: string; piso?: number; vinculados: string; avatar?: string };

function Catalogo({ catalogo, tipo, error, onChanged }: {
  catalogo: CatalogoInventario; tipo: Exclude<TipoInventario, 'comun'>; error: string; onChanged: () => void;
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
          <MuiLink href={inventoryHref(tipo, row.id)} color="text.primary"
            title="Abrir bienes" underline="hover" tabIndex={tabIndex}>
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
        <InventarioTabs tipo={tipo} catalogo={catalogo} />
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

function Inventario({ inventario, catalogo }: {
  inventario?: { tipo: TipoInventario; item: AmbienteInventario | DocenteInventario | ComunInventario }; catalogo: CatalogoInventario;
}) {
  const { can } = useIntranetPermissions();
  const { sesion, error: sessionError, reload: reloadSesion } = useInventarioSesion();
  const { user } = useAuth();
  const cola = useInventarioLecturas(user?.uid, sesion, () => cambiarPagina([null]));
  const uidVista = inventario ? undefined : user?.uid;
  const [vista, setVista] = useState(() => uidVista ? leerVistaInventario(uidVista) : vistaInventarioVacia);
  const vistaActual = useRef(vista);
  function guardarVista(siguiente: VistaInventario) {
    vistaActual.current = siguiente;
    setVista(siguiente);
    if (uidVista) guardarVistaInventario(uidVista, siguiente);
  }
  const [historial, setHistorial] = useState<BienInstitucional | null>(null);
  const puedeAsignar = (key: InventoryKey) => !catalogo.acceso || catalogo.acceso.general || catalogo.acceso.inventarios.some(item => item.tipo === key.tipo && item.inventarioId === key.inventarioId);
  const puedeEditarBien = (bien: BienInstitucional) => can('inventarios', 'edit') && puedeAsignar({ tipo: bien.tipoInventario, inventarioId: bien.inventarioId });
  const theme = useTheme();
  const smartphone = useMediaQuery(theme.breakpoints.down('sm'));
  const tableRef = useRef<HTMLDivElement>(null);
  const [tableWidth, setTableWidth] = useState(0);
  const [visibility, setVisibility] = useState<GridColumnVisibilityModel>({ codigoSaa: false });
  const columnVisibility = useMemo(() => smartphone ? { ...visibility, codigoInterno: false } : visibility, [smartphone, visibility]);
  const [pagina, setPagina] = useState<BienesPage<BienInstitucional> | null>(null);
  const [imagenAbierta, setImagenAbierta] = useState<{ imagen: ImagenBien; descripcion: string } | null>(null);
  const [cursores, setCursores] = useState<(string | null)[]>([null]);
  const [recarga, setRecarga] = useState(0);
  const [rowCount, setRowCount] = useState(0);
  const [pageSize, setPageSize] = useState(bienesPageSize);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [mensaje, setMensaje] = useState('');
  const [ficha, setFicha] = useState<{ bien: BienInstitucional | null } | null>(null);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; bien: BienInstitucional } | null>(null);
  const [eliminando, setEliminando] = useState(false);
  const page = cursores.length - 1;
  const cursor = cursores[page];
  const individual = Boolean(inventario);
  const item = inventario?.item;
  const ambiente = item && 'codigo' in item ? item : null;
  const tipo = inventario?.tipo;
  const inventarioId = item?.id;
  const imageKeys = useMemo(() => (pagina?.bienes ?? []).map(row => ({ tipo: row.tipoInventario, inventarioId: row.inventarioId, id: row.id })), [pagina]);
  const { datos: fotosPagina, error: errorFotos, reload: recargarFotos } = useInventarioImagenes(imageKeys, !cargando && columnVisibility.miniatura !== false, true);
  const opciones = useMemo(() => [
    ...catalogo.ambientes.map(row => ({ tipo: 'ambiente' as const, inventarioId: row.id, label: `${row.codigo.split('-')[0]} · ${row.nombre}` })),
    ...catalogo.comunes.map(row => ({ tipo: 'comun' as const, inventarioId: row.id, label: row.nombre })),
    ...catalogo.docentes.map(row => ({ tipo: 'docente' as const, inventarioId: row.id, label: row.nombre })),
  ], [catalogo]);
  const opcionGuardada = (key: InventoryKey | null) => key && opciones.find(option =>
    option.tipo === key.tipo && option.inventarioId === key.inventarioId);
  const filtro = opcionGuardada(vista.filtro) ?? null;
  const escaneo = vista.escaneo;
  const destinoEscaneo = escaneo && sesion?.id === escaneo.campaniaId && can('inventarios', 'edit') && puedeAsignar(escaneo.destino)
    ? opcionGuardada(escaneo.destino) : null;

  function abrirScanner(escaneo: EscaneoAbierto) {
    prepararSonidoLectura();
    guardarVista({ filtro: vistaActual.current.filtro, escaneo });
  }

  useEffect(() => {
    const table = tableRef.current;
    if (!smartphone || !table) return;
    const scroller = table.querySelector('.MuiDataGrid-virtualScroller');
    if (scroller) scroller.scrollLeft = 0;
    setTableWidth(table.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => setTableWidth(entry.contentRect.width));
    observer.observe(table);
    return () => observer.disconnect();
  }, [smartphone]);

  useEffect(() => {
    let activo = true;
    const consulta = individual && tipo && inventarioId
      ? listBienes({ tipo, inventarioId, despuesDe: cursor, incluirTotal: cursor === null, pageSize }).then(({ data }) => ({ data: {
        ...data, bienes: data.bienes.map(bien => ({ ...bien, tipoInventario: tipo, inventarioId, ruta: `${tipo}:${inventarioId}:${bien.id}` })),
      } }))
      : listBienesGeneral({ general: true, ...(filtro ? { tipo: filtro.tipo, inventarioId: filtro.inventarioId } : {}), despuesDe: cursor, incluirTotal: cursor === null, pageSize });
    consulta.then(
      ({ data }) => {
        if (!activo) return;
        setPagina(data);
        if (data.total !== undefined) setRowCount(data.total);
      },
      e => {
        if (activo) {
          setPagina(null);
          setError(errorMessage(e, 'No se pudieron cargar los bienes.'));
        }
      },
    ).finally(() => { if (activo) setCargando(false); });
    return () => { activo = false; };
  }, [individual, tipo, inventarioId, filtro, cursor, page, pageSize, recarga]);

  function cambiarPagina(siguiente: (string | null)[]) {
    setCargando(true);
    setError('');
    setCursores(siguiente);
    setRecarga(previous => previous + 1);
  }

  function paginar({ page: siguiente, pageSize: cantidad }: GridPaginationModel) {
    if (cargando || eliminando) return;
    if (cantidad !== pageSize) {
      setPageSize(cantidad);
      setPagina(null);
      cambiarPagina([null]);
      return;
    }
    if (siguiente < page) cambiarPagina(cursores.slice(0, siguiente + 1));
    if (siguiente === page + 1 && pagina?.siguiente) cambiarPagina([...cursores, pagina.siguiente]);
  }

  async function guardar(id: string, bien: FichaBien, asignacion: InventoryKey, imagenes?: CambiosImagenesBien) {
    const origen = ficha?.bien ? { tipo: ficha.bien.tipoInventario, inventarioId: ficha.bien.inventarioId }
      : tipo && inventarioId ? { tipo, inventarioId } : filtro;
    if (!origen) throw new Error('Selecciona un ambiente o docente.');
    const { data } = await saveBien({ ...origen, id, bien, asignacion, editar: Boolean(ficha?.bien), ...(imagenes ? { imagenes } : {}) });
    setFicha(null);
    const destino = opciones.find(row => row.tipo === data.tipoInventario && row.inventarioId === data.inventarioId);
    setMensaje((data.tipoInventario !== origen.tipo || data.inventarioId !== origen.inventarioId) && destino
      ? `Bien asignado a ${destino.label}.`
      : 'Bien guardado.');
    cambiarPagina([null]);
  }

  async function eliminar(bien: BienInstitucional) {
    setMenu(null);
    if (cargando || eliminando || !can('inventarios', 'delete')) return;
    if (!window.confirm(`¿Eliminar el bien «${bien.denominacion}»?\n\nEsta acción elimina el registro del inventario.`)) return;
    setMensaje(''); setError(''); setEliminando(true);
    try {
      await deleteBien({ tipo: bien.tipoInventario, inventarioId: bien.inventarioId, id: bien.id });
      setMensaje('Bien eliminado.');
      cambiarPagina([null]);
    } catch (e) { setError(errorMessage(e, 'No se pudo eliminar el bien.')); }
    finally { setEliminando(false); }
  }

  async function quitar(bien: BienInstitucional) {
    setMenu(null);
    if (!window.confirm(`¿Quitar «${bien.denominacion}» de este inventario y trasladarlo a Patio Principal?`)) return;
    setEliminando(true); setMensaje(''); setError('');
    try { await quitarBien({ tipo: bien.tipoInventario, inventarioId: bien.inventarioId, id: bien.id, solicitudId: crypto.randomUUID() }); setMensaje('Bien trasladado a Patio Principal.'); cambiarPagina([null]); }
    catch (e) { setError(errorMessage(e, 'No se pudo trasladar el bien.')); }
    finally { setEliminando(false); }
  }

  const columns = useMemo<GridColDef<BienInstitucional>[]>(() => {
    const fields: GridColDef<BienInstitucional>[] = [
      {
        field: 'miniatura', headerName: 'Pic.', width: 52, minWidth: 52, maxWidth: 52, resizable: false,
        renderCell: ({ row, tabIndex }) => {
          const foto = fotosPagina[imagenesBienKey({ tipo: row.tipoInventario, inventarioId: row.inventarioId, id: row.id })]?.imagenes[0];
          const avatar = <Avatar variant="rounded" src={foto?.miniaturaUrl} alt={foto ? row.denominacion : undefined} slotProps={{ img: { loading: 'lazy', decoding: 'async' } }}
            sx={{ width: 46, height: 46, flexShrink: 0, bgcolor: 'action.hover', color: 'text.secondary' }}><ImageOutlinedIcon fontSize="small" /></Avatar>;
          return foto ? <Box component="button" type="button" aria-label={`Ver imagen de ${row.denominacion}`} tabIndex={tabIndex}
            onClick={() => setImagenAbierta({ imagen: foto, descripcion: row.denominacion })}
            sx={{ display: 'flex', p: 0, border: 0, bgcolor: 'transparent', borderRadius: 1, cursor: 'zoom-in' }}>{avatar}</Box> : avatar;
        },
      },
      { field: 'codigoInterno', headerName: 'Cod. Int.', width: 100, minWidth: 80, maxWidth: 100, hideable: !smartphone },
      { field: 'codigoPatrimonial', headerName: 'Cod. Patr.', width: 160 },
      { field: 'codigoSaa', headerName: 'Cod. Saa', width: 160 },
      {
        field: 'denominacion', headerName: 'Descripción',
        ...(smartphone ? { width: Math.max(100, tableWidth - 52 - 46), minWidth: 100, resizable: false } : { minWidth: 220, flex: 1 }),
        renderCell: ({ row, tabIndex }) => (
          <MuiLink component="button" type="button" color="text.primary" underline="hover" tabIndex={tabIndex}
            disabled={cargando || eliminando} className="MuiDataGrid-cellContent"
            title={smartphone && row.codigoInterno ? `${row.codigoInterno} - ${row.denominacion}` : row.denominacion}
            onClick={() => { setMensaje(''); setFicha({ bien: row }); }}
            sx={{ textAlign: 'left', fontSize: 'inherit', lineHeight: 'inherit' }}>
            {smartphone && row.codigoInterno && <><Box component="strong">{row.codigoInterno}</Box>{' - '}</>}
            <Box component="span">{row.denominacion}</Box>
          </MuiLink>
        ),
      },
      { field: 'cantidad', headerName: 'Cant.', width: 54, minWidth: 54, maxWidth: 54 },
      { field: 'marca', headerName: 'Marca', width: 120 },
      { field: 'modelo', headerName: 'Modelo', width: 120 },
      { field: 'dimensiones', headerName: 'Dimensiones', width: 130 },
      { field: 'serie', headerName: 'Serie', width: 100, minWidth: 80, maxWidth: 100 },
      { field: 'color', headerName: 'Color', width: 100 },
      {
        field: 'estado', headerName: 'Estado', width: 90, minWidth: 80, maxWidth: 90,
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
      {
        field: 'actions', headerName: 'Campos', width: 46, minWidth: 46, maxWidth: 46, resizable: false,
        align: 'center', sortable: false, filterable: false,
        renderCell: ({ row, tabIndex }) => (
          <IconButton size="small" tabIndex={tabIndex} disabled={cargando || eliminando}
            aria-label={`Opciones de ${row.denominacion}`}
            onClick={event => setMenu({ anchor: event.currentTarget, bien: row })}>
            <MoreHorizIcon />
          </IconButton>
        ),
      },
    ];
    if (!smartphone) return fields;
    return [
      ...fields.filter(column => column.field === 'miniatura' || column.field === 'denominacion'),
      ...fields.filter(column => column.field !== 'miniatura' && column.field !== 'denominacion'),
    ];
  }, [cargando, eliminando, smartphone, tableWidth, fotosPagina]);

  const titulo = item ? `Bienes · ${item.nombre}${ambiente ? ` (${ambiente.codigo})` : ''}` : 'Bienes';
  const scanButton = <IconButton type="button" color="primary" aria-label="Escanear código de barras" title={!sesion?.activa ? 'El inventario está pausado' : !filtro ? 'Selecciona un ambiente o docente' : 'Escanear código de barras'}
    disabled={!sesion?.activa || !filtro || !puedeAsignar(filtro) || !can('inventarios', 'edit') || eliminando}
    onClick={() => { if (filtro && sesion?.activa) abrirScanner({ destino: filtro, campaniaId: sesion.id }); }}
    sx={{
      flexShrink: 0, width: 40, height: 40, borderRadius: 1, border: 1, borderColor: 'divider',
      bgcolor: 'background.paper', boxShadow: 1,
      '&:hover': { bgcolor: 'action.hover', boxShadow: 2 },
      '&:active': { boxShadow: 0 },
    }}><BarcodeScanIcon /></IconButton>;

  return (
    <IntranetListLayout titleActions={!individual && smartphone ? <Stack direction="row" gap={1}>
      {can('inventarios', 'create') && <IconButton aria-label="Nuevo bien" title="Nuevo bien"
        disabled={cargando || eliminando || !filtro || !puedeAsignar(filtro)}
        onClick={() => { setMensaje(''); setFicha({ bien: null }); }}
        sx={{ flexShrink: 0, width: 40, height: 40, borderRadius: 1, border: 1, borderColor: 'divider', bgcolor: 'background.paper', boxShadow: 1,
          '&:hover': { bgcolor: 'action.hover', boxShadow: 2 }, '&:active': { boxShadow: 0 } }}><AddIcon /></IconButton>}
      {scanButton}
    </Stack> : undefined} title={ambiente ? (
      <Stack direction="row" alignItems="center" gap={2} useFlexGap flexWrap="wrap">
        <IntranetDocumentTitle title={titulo} />
        <Typography variant="h4" component="h1" sx={{ lineHeight: 1.1 }}>
          {titulo}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ display: 'none', '@media (min-width: 900px)': { display: 'block' } }}>
          {ambiente.responsables.length ? `Responsables · ${ambiente.responsables.join(', ')}` : 'Sin responsable asignado'}
        </Typography>
      </Stack>
    ) : titulo} commands={
      <Stack direction="row" alignItems="center" gap={1.5} useFlexGap flexWrap="wrap">
        {!individual && <Autocomplete
            options={opciones} value={filtro} disabled={eliminando} clearText="Todos" openText="Abrir" closeText="Cerrar" noOptionsText="Sin coincidencias"
            getOptionKey={option => `${option.tipo}:${option.inventarioId}`}
            isOptionEqualToValue={(a, b) => a.tipo === b.tipo && a.inventarioId === b.inventarioId}
            onChange={(_, value) => {
              guardarVista({ filtro: value, escaneo: null });
              setPagina(null); setRowCount(0); cambiarPagina([null]);
            }}
            sx={{ width: { xs: '100%', sm: 470 }, maxWidth: { xs: '100%', sm: 'calc(100% - 52px)' }, minWidth: 0 }}
            renderInput={params => <TextField {...params} label="Ambiente/Docente" placeholder="Todos" size="small" />} />}
        {!individual && !smartphone && scanButton}
        {!individual && !smartphone && filtro && puedeAsignar(filtro) && can('inventarios', 'create') && <Button variant="outlined" disabled={cargando || eliminando} startIcon={<AddIcon />} onClick={() => { setMensaje(''); setFicha({ bien: null }); }}>Nuevo bien</Button>}
        {individual && can('inventarios', 'create') && tipo && inventarioId && (
          <Button variant="outlined" disabled={cargando || eliminando} startIcon={<AddIcon />} onClick={() => { setMensaje(''); setFicha({ bien: null }); }}>
            Nuevo bien
          </Button>
        )}
      </Stack>
    }>
      <Stack gap={1.5}>
        {sessionError && <Alert severity="warning" action={<Button onClick={() => void reloadSesion()}>Reintentar</Button>}>{sessionError}</Alert>}
        {errorFotos && <Alert severity="warning" action={<Button onClick={recargarFotos}>Reintentar</Button>}>{errorFotos}</Alert>}
        {sesion?.id && <Typography variant="body2" color="text.secondary" sx={{ px: 1 }}>Inventario {sesion.numero} · {sesion.activa ? 'En curso' : 'Pausado'} · Los bienes en gris están pendientes de verificar.</Typography>}
        {mensaje && <AutoDismissAlert severity="success" onClose={() => setMensaje('')}>{mensaje}</AutoDismissAlert>}
        {eliminando && <LinearProgress aria-label="Eliminando bien" />}
        {error && (
          <Alert severity="error" action={<Button color="inherit" onClick={() => cambiarPagina([null])}>Recargar bienes</Button>}>
            {error}
          </Alert>
        )}
        <Box ref={tableRef} sx={{ width: '100%', minWidth: 0 }}>
          <IntranetDataGrid
            aria-label="Bienes asignados"
            rows={pagina?.bienes ?? emptyBienes}
            getRowId={row => individual ? row.id : row.ruta}
            columns={columns}
            loading={cargando}
            columnVisibilityModel={columnVisibility}
            onColumnVisibilityModelChange={model => setVisibility(previous => ({
              ...model, codigoInterno: smartphone ? previous.codigoInterno !== false : model.codigoInterno !== false,
            }))}
            disableVirtualization={smartphone}
            rowHeight={48}
            getRowClassName={({ row }) => sesion?.id && row.inventarioCampaniaId !== sesion.id ? 'inventario-pendiente' : ''}
            sx={{
              minHeight: 180,
              '& .inventario-pendiente': { opacity: 0.45 },
              '& .MuiDataGrid-cell[data-field="denominacion"]': { alignItems: 'flex-start', ...(smartphone ? { py: '1px' } : {}) },
              '& .MuiDataGrid-cell[data-field="miniatura"]': { padding: '1px 3px 1px 2px' },
              '& .MuiDataGrid-columnHeader[data-field="miniatura"]': { pl: '2px', pr: '3px' },
              '& .MuiDataGrid-cell[data-field="actions"]': { px: '5px' },
              ...(smartphone ? {
                '& .MuiDataGrid-cell[data-field="denominacion"], & .MuiDataGrid-columnHeader[data-field="denominacion"]': { px: '5px' },
                '& .MuiDataGrid-cell[data-field="denominacion"] .MuiDataGrid-cellContent': {
                  fontSize: '13px', lineHeight: '15px', WebkitLineClamp: 3, maxHeight: '45px',
                },
                '& .MuiDataGrid-cell[data-field="actions"], & .MuiDataGrid-columnHeader[data-field="actions"]': {
                  position: 'sticky', right: 0, zIndex: 2, px: '5px', bgcolor: 'background.paper', boxShadow: '-3px 0 6px rgba(0, 0, 0, 0.12)',
                },
                '& .MuiDataGrid-columnHeader[data-field="actions"]': { zIndex: 3 },
              } : {}),
            }}
            paginationMode="server"
            paginationModel={{ page, pageSize }}
            onPaginationModelChange={paginar}
            rowCount={rowCount}
            disableColumnSorting
            disableColumnFilter
            localeText={{ ...localeGrid, noRowsLabel: error ? 'No se pudieron cargar los bienes.' : 'Aún no hay bienes asignados.' }}
          />
        </Box>
        <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={() => setMenu(null)} disableScrollLock>
          <MenuItem disabled={cargando || eliminando || !menu || !puedeEditarBien(menu.bien)} onClick={() => {
            if (!menu || cargando || eliminando || !can('inventarios', 'edit')) return;
            setMensaje(''); setFicha({ bien: menu.bien }); setMenu(null);
          }}>Editar</MenuItem>
          <MenuItem disabled={cargando || eliminando || !menu || !puedeEditarBien(menu.bien)} onClick={() => { if (menu) void quitar(menu.bien); }}>Quitar del ambiente</MenuItem>
          <MenuItem onClick={() => { if (menu) setHistorial(menu.bien); setMenu(null); }}>Transferencias de salida y entrada</MenuItem>
          <MenuItem disabled={cargando || eliminando || !can('inventarios', 'delete') || Boolean(catalogo.acceso?.soloBienes)} onClick={() => {
            if (menu) void eliminar(menu.bien);
          }}>Eliminar</MenuItem>
        </Menu>
        {!destinoEscaneo && <InventarioLecturas cola={cola} sesion={sesion} onComplete={job => {
          if (can('inventarios', 'edit') && opcionGuardada(job.destino) && puedeAsignar(job.destino)) {
            abrirScanner({ destino: job.destino, campaniaId: job.campaniaId, jobId: job.id });
          }
        }} />}
        {destinoEscaneo && sesion && escaneo && <InventarioScanner
          key={`${escaneo.campaniaId}:${destinoEscaneo.tipo}:${destinoEscaneo.inventarioId}:${escaneo.jobId ?? ''}`}
          destino={destinoEscaneo} cola={cola} jobId={escaneo.jobId} sesion={sesion} puedeAsignar={puedeAsignar}
          fichaGuardada={vista.ficha} omitidasGuardadas={vista.omitidas}
          onFichaChange={(ficha, omitidas) => {
            const actual = vistaActual.current;
            if (actual.escaneo === escaneo) guardarVista({ ...actual, ficha, omitidas });
          }}
          onClose={() => guardarVista({ filtro: vistaActual.current.filtro, escaneo: null })} />}
        {historial && <TransferenciasBien bien={historial} onClose={() => setHistorial(null)} />}
        {imagenAbierta && <ImagenBienModal imagen={imagenAbierta.imagen} descripcion={imagenAbierta.descripcion} onClose={() => setImagenAbierta(null)} />}
        {ficha && (
          <FichaBienDialog asignaciones={ficha.bien && !puedeEditarBien(ficha.bien) ? opciones : opciones.filter(puedeAsignar)} asignacionInicial={{ tipo: ficha.bien?.tipoInventario ?? tipo ?? filtro!.tipo, inventarioId: ficha.bien?.inventarioId ?? inventarioId ?? filtro!.inventarioId }} bien={ficha.bien}
            soloLectura={Boolean(ficha.bien) && !puedeEditarBien(ficha.bien!)} onClose={() => setFicha(null)} onSave={guardar} />
        )}
      </Stack>
    </IntranetListLayout>
  );
}

export default function InventariosClient({ bienesInstitucion = false, comunes = false }: { bienesInstitucion?: boolean; comunes?: boolean }) {
  useEffect(() => {
    if (!bienesInstitucion) return;
    const preventInstallPrompt = (event: Event) => event.preventDefault();
    window.addEventListener('beforeinstallprompt', preventInstallPrompt);
    return () => window.removeEventListener('beforeinstallprompt', preventInstallPrompt);
  }, [bienesInstitucion]);
  const params = useSearchParams();
  const tipo = comunes ? 'comun' : params.get('tipo') === 'docente' ? 'docente' : 'ambiente';
  const seleccionado = params.get('inventario');
  const { can, loading } = useIntranetPermissions();
  const { user } = useAuth();
  const uid = user?.uid;
  const puedeVer = can('inventarios', 'view');
  const [catalogoCargado, setCatalogo] = useState<{ uid: string | undefined; data: CatalogoInventario } | null>(null);
  const catalogo = catalogoCargado?.uid === uid ? catalogoCargado?.data : undefined;
  const [error, setError] = useState('');
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    if (!puedeVer) return;
    let activo = true;
    setError('');
    listCatalogo().then(
      ({ data }) => { if (activo) setCatalogo({ uid, data: { ...data, comunes: data.comunes ?? [] } }); },
      e => { if (activo) setError(errorMessage(e, 'No se pudo cargar el catálogo de inventarios.')); },
    );
    return () => { activo = false; };
  }, [puedeVer, recarga, uid]);

  const item = (tipo === 'ambiente' ? catalogo?.ambientes : tipo === 'comun' ? catalogo?.comunes : catalogo?.docentes)?.find(row => row.id === seleccionado);

  if (loading || !puedeVer || !catalogo) {
    return (
      <IntranetListLayout title={bienesInstitucion || seleccionado ? 'Bienes' : comunes ? 'Comunes' : 'Ambientes'} showToolbar={false}>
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

  if (bienesInstitucion) return <Inventario key={`bienes-institucion:${uid ?? ''}`} catalogo={catalogo} />;
  if (catalogo.acceso?.soloBienes) return <IntranetListLayout title="Inventarios" showToolbar={false}><Alert severity="info" action={<Button component={Link} href="/intranet/bienes">Abrir Bienes</Button>}>Administra el inventario desde la vista Bienes.</Alert></IntranetListLayout>;

  if (item) {
    return <Inventario key={`${tipo}:${item.id}`} inventario={{ tipo, item }} catalogo={catalogo} />;
  }

  if (seleccionado) {
    return (
      <IntranetListLayout title="Bienes">
        <Alert severity="warning">El inventario seleccionado no existe.</Alert>
      </IntranetListLayout>
    );
  }

  if (tipo === 'comun') return <Comunes catalogo={catalogo} onChanged={() => setRecarga(value => value + 1)} />;

  return <Catalogo key={tipo} tipo={tipo} catalogo={catalogo} error={error} onChanged={() => setRecarga(value => value + 1)} />;
}
