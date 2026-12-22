'use client';

import { formatDateTimeInAppTimeZone } from '@/lib/dateOnly';

import { useCurrentSemestresFilter } from '@/hooks/useCurrentSemestreFilter';
import { useAppSettings } from '@/hooks/useAppSettings';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControl,
  IconButton,
  InputLabel,
  Link,
  Menu,
  MenuItem,
  Paper,
  Select,
  Stack,
  Typography,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DescriptionIcon from '@mui/icons-material/Description';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import SchoolIcon from '@mui/icons-material/School';
import TableChartIcon from '@mui/icons-material/TableChart';
import VisibilityIcon from '@mui/icons-material/Visibility';
import { GridColDef, GridRowId, GridRowSelectionModel } from '@mui/x-data-grid';
import { httpsCallable } from 'firebase/functions';
import FormLoadingOverlay from '@/components/FormLoadingOverlay';
import AutoDismissAlert from '@/components/intranet/AutoDismissAlert';
import IntranetDocumentTitle from '@/components/intranet/IntranetDocumentTitle';
import IntranetDataGrid from '@/components/intranet/IntranetDataGrid';
import MultiSelectWithActions from '@/components/intranet/MultiSelectWithActions';
import { functions } from '@/lib/firebase';
import { useIntranetPermissions } from '@/hooks/useIntranetPermissions';

type TipoDocumento = 'certificado' | 'titulo' | 'diploma';
type DownloadFormat = 'pdf' | 'word' | 'excel';

type SemestreOption = {
  id: number;
  titulo?: string | null;
  inicio?: string | null;
  fin?: string | null;
};

type GrupoModuloOption = {
  id: number;
  nombre: string;
  semestreId?: number | null;
  semestreTitulo?: string | null;
  moduloNombre?: string | null;
};

type CertificadoTituloDocumento = {
  id: number;
  tipoDocumento: string;
  codigoInstitucional?: string | null;
  semestreCodigo?: string | null;
  grupoModuloId: number;
  moduloEstudianteId: number;
  pdfPath?: string | null;
  pdfUrl?: string | null;
  excelPath?: string | null;
  excelUrl?: string | null;
  generadoEn?: string | null;
};

type CertificadoTituloRow = {
  id: string;
  grupoModuloId: number;
  moduloEstudianteId: number;
  matriculaId: number;
  semestreId?: number | null;
  semestreTitulo?: string | null;
  semestreCodigo: string;
  estudianteNombre: string;
  dni?: string | null;
  grupoModuloNombre: string;
  moduloNombre: string;
  promedioFinal: number | null;
  codigoInstitucional: string | null;
  selectionOrder: number | null;
  documento?: CertificadoTituloDocumento | null;
  resolucion?: CertificadoTituloDocumento | null;
  generado: boolean;
  generadoEnText: string;
};

type OptionsResponse = {
  semestres?: SemestreOption[];
  grupoModulos?: GrupoModuloOption[];
  estudiantes?: Omit<CertificadoTituloRow, 'selectionOrder' | 'documento' | 'generado' | 'generadoEnText'>[];
  documentos?: CertificadoTituloDocumento[];
};

type GeneratedFile = {
  path: string;
  url: string;
  contentType: string;
};

type DownloadResponse = {
  formato: DownloadFormat;
  file: GeneratedFile;
};

const createEmptySelectionModel = (): GridRowSelectionModel => ({ type: 'include', ids: new Set<GridRowId>() });
const getRowHeight = () => 'auto' as const;

const selectMenuProps = {
  disableScrollLock: true,
  PaperProps: {
    sx: { maxHeight: 360 },
  },
};

function selectionModelToIds(model: GridRowSelectionModel) {
  return Array.from(model.ids).map((id) => String(id));
}

const formatDateTime = formatDateTimeInAppTimeZone;

function openUrl(url?: string | null) {
  if (!url) return;
  window.open(url, '_blank', 'noopener,noreferrer');
}

function hasEditableFile(documento: CertificadoTituloDocumento | null | undefined, extension: 'docx' | 'xlsx') {
  return Boolean(documento?.excelPath?.endsWith(`.${extension}`) && documento.excelUrl);
}

function renderSelectedNames(ids: number[], options: Array<{ id: number; nombre?: string | null; titulo?: string | null }>) {
  if (!ids.length) return 'Todos';
  const names = ids
    .map((id) => options.find((option) => option.id === id)?.nombre || options.find((option) => option.id === id)?.titulo)
    .filter(Boolean);
  return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
}

export default function DocumentosEstudiantesPage({ diplomas = false }: { diplomas?: boolean }) {
  const pageTitle = diplomas ? 'Diplomas' : 'Certificados y Titulos';
  const permission = diplomas ? 'diplomas' : 'certificados-titulos';
  const { settings } = useAppSettings();
  const currentSemestreId = settings.general.semestreActualId;
  const { can, loading: permissionsLoading } = useIntranetPermissions();
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [generatingIds, setGeneratingIds] = useState<Set<string>>(new Set());
  const [downloading, setDownloading] = useState(false);
  const [message, setMessage] = useState('');
  const [messageSeverity, setMessageSeverity] = useState<'success' | 'error' | 'info'>('info');
  const [semestres, setSemestres] = useState<SemestreOption[]>([]);
  const [grupoModulos, setGrupoModulos] = useState<GrupoModuloOption[]>([]);
  const [estudiantes, setEstudiantes] = useState<OptionsResponse['estudiantes']>([]);
  const [documentos, setDocumentos] = useState<CertificadoTituloDocumento[]>([]);
  const [tipoDocumento, setTipoDocumento] = useState<TipoDocumento>(diplomas ? 'diploma' : 'certificado');
  const [loadedTipoDocumento, setLoadedTipoDocumento] = useState<TipoDocumento | null>(null);
  const optionsRequest = useRef(0);
  const [semestreIds, setSemestreIds] = useCurrentSemestresFilter();
  const [grupoModuloIds, setGrupoModuloIds] = useState<number[]>([]);
  const [selectionModel, setSelectionModel] = useState<GridRowSelectionModel>(createEmptySelectionModel);
  const [selectionOrder, setSelectionOrder] = useState<string[]>([]);
  const [rowMenuAnchor, setRowMenuAnchor] = useState<HTMLElement | null>(null);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const [toolbarDownloadAnchor, setToolbarDownloadAnchor] = useState<HTMLElement | null>(null);
  const [certificateToDelete, setCertificateToDelete] = useState<CertificadoTituloRow | null>(null);
  const [deletingCertificate, setDeletingCertificate] = useState(false);

  const canView = can(permission, 'view');
  const canGenerate = can(permission, 'create');
  const canDelete = can(permission, 'delete');
  const refreshForEfsrtSetting = !diplomas && settings.general.mostrarCertificadosSinEfsrt;

  const loadOptions = useCallback(async () => {
    const request = ++optionsRequest.current;
    setLoadingOptions(true);
    setLoadedTipoDocumento(null);
    setMessage('');
    try {
      const listCertificadosTitulosOptions = httpsCallable<{ tipoDocumento: TipoDocumento }, OptionsResponse>(
        functions,
        'listCertificadosTitulosOptions',
        { timeout: 180000 },
      );
      const result = await listCertificadosTitulosOptions({ tipoDocumento });
      if (request !== optionsRequest.current) return;
      const nextEstudiantes = result.data.estudiantes || [];
      const semestreIdsConRegistros = new Set(
        nextEstudiantes
          .map((item) => item.semestreId)
          .filter((id): id is number => typeof id === 'number'),
      );
      const nextSemestres = (result.data.semestres || []).filter((semestre) => semestreIdsConRegistros.has(semestre.id) || semestre.id === currentSemestreId);
      setSemestres(nextSemestres);
      setGrupoModulos(result.data.grupoModulos || []);
      setEstudiantes(nextEstudiantes);
      setDocumentos(result.data.documentos || []);
      setLoadedTipoDocumento(tipoDocumento);

    } catch (err) {
      if (request !== optionsRequest.current) return;
      console.error('Error loading certificados y titulos:', err);
      setMessage(diplomas ? 'No se pudieron cargar los diplomas.' : 'No se pudieron cargar los certificados y titulos.');
      setMessageSeverity('error');
    } finally {
      if (request === optionsRequest.current) setLoadingOptions(false);
    }
  // La configuración de EFSRT actualiza únicamente el listado de certificados y títulos.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSemestreId, diplomas, refreshForEfsrtSetting, tipoDocumento]);

  useEffect(() => {
    if (permissionsLoading) return;
    if (!canView) {
      setLoadingOptions(false);
      return;
    }
    void loadOptions();
  }, [canView, loadOptions, permissionsLoading]);

  useEffect(() => {
    setSelectionModel(createEmptySelectionModel());
    setSelectionOrder([]);
  }, [tipoDocumento, semestreIds, grupoModuloIds]);

  const filteredGrupoModulos = useMemo(() => {
    if (!semestreIds.length) return grupoModulos;
    return grupoModulos.filter((item) => item.semestreId && semestreIds.includes(item.semestreId));
  }, [grupoModulos, semestreIds]);

  const documentoByKey = useMemo(() => {
    const map = new Map<string, CertificadoTituloDocumento>();
    documentos
      .filter((documento) => documento.tipoDocumento === tipoDocumento)
      .forEach((documento) => map.set(`${documento.grupoModuloId}:${documento.moduloEstudianteId}`, documento));
    return map;
  }, [documentos, tipoDocumento]);

  const resolucionByKey = useMemo(() => new Map(documentos
    .filter(documento => documento.tipoDocumento === 'resolucion-expedito')
    .map(documento => [`${documento.grupoModuloId}:${documento.moduloEstudianteId}`, documento])), [documentos]);

  const rows = useMemo<CertificadoTituloRow[]>(() => {
    const orderById = new Map(selectionOrder.map((id, index) => [id, index + 1]));
    return (loadedTipoDocumento === tipoDocumento ? estudiantes || [] : [])
      .filter((item) => !semestreIds.length || (item.semestreId && semestreIds.includes(item.semestreId)))
      .filter((item) => !grupoModuloIds.length || grupoModuloIds.includes(item.grupoModuloId))
      .map((item) => {
        const documento = documentoByKey.get(item.id) ?? null;
        const resolucion = tipoDocumento === 'titulo' ? resolucionByKey.get(item.id) ?? null : null;
        return {
          ...item,
          selectionOrder: orderById.get(item.id) ?? null,
          documento,
          resolucion,
          codigoInstitucional: documento
            ? (tipoDocumento === 'certificado' ? item.codigoInstitucional : null) ?? documento.codigoInstitucional ?? null
            : null,
          generado: Boolean(documento?.pdfUrl && documento?.excelUrl && (tipoDocumento !== 'titulo' || (resolucion?.pdfUrl && resolucion?.excelUrl))),
          generadoEnText: formatDateTime(documento?.generadoEn),
        };
      });
  }, [documentoByKey, estudiantes, grupoModuloIds, loadedTipoDocumento, resolucionByKey, selectionOrder, semestreIds, tipoDocumento]);

  const selectedRows = useMemo(
    () => selectionOrder.map((id) => rows.find((row) => row.id === id)).filter((row): row is CertificadoTituloRow => Boolean(row)),
    [rows, selectionOrder],
  );
  const singleSelectedRow = selectedRows.length === 1 ? selectedRows[0] : null;
  const selectedHasMissingDocuments = selectedRows.some((row) => !row.generado);
  const selectedAllWord = selectedRows.length > 0 && selectedRows.every((row) => hasEditableFile(row.documento, 'docx'));
  const selectedAllExcel = selectedRows.length > 0 && selectedRows.every((row) => hasEditableFile(row.documento, 'xlsx'));
  const activeRow = activeRowId ? rows.find((row) => row.id === activeRowId) ?? null : null;
  const generationInProgress = generatingIds.size > 0;

  const handleSelectionChange = useCallback((model: GridRowSelectionModel) => {
    const selectedIds = selectionModelToIds(model);
    setSelectionModel(model);
    setSelectionOrder((current) => {
      const kept = current.filter((id) => selectedIds.includes(id));
      const added = selectedIds.filter((id) => !kept.includes(id));
      return [...kept, ...added];
    });
  }, []);

  const selectedItems = useCallback((items: CertificadoTituloRow[]) => items.map((row) => ({
    grupoModuloId: row.grupoModuloId,
    moduloEstudianteId: row.moduloEstudianteId,
  })), []);

  const handleGenerate = useCallback(async (items: CertificadoTituloRow[]) => {
    if (!items.length || !canGenerate) return;
    setGeneratingIds(new Set(items.map((item) => item.id)));
    setMessage('');
    try {
      const generateCertificadosTitulos = httpsCallable<
        { tipoDocumento: TipoDocumento; items: Array<{ grupoModuloId: number; moduloEstudianteId: number }> },
        { total: number }
      >(functions, 'generateCertificadosTitulos', { timeout: 180000 });
      await generateCertificadosTitulos({ tipoDocumento, items: selectedItems(items) });
      await loadOptions();
      setMessage(tipoDocumento === 'titulo' ? 'Título y resolución generados.' : items.length === 1 ? 'Documento generado.' : 'Documentos generados.');
      setMessageSeverity('success');
    } catch (err) {
      console.error('Error generating certificados y titulos:', err);
      setMessage((err as { message?: string } | null)?.message || 'No se pudo generar el documento.');
      setMessageSeverity('error');
    } finally {
      setGeneratingIds(new Set());
      setRowMenuAnchor(null);
    }
  }, [canGenerate, loadOptions, selectedItems, tipoDocumento]);

  const handleDownloadSelected = useCallback(async (formato: DownloadFormat) => {
    if (!selectedRows.length) return;
    setToolbarDownloadAnchor(null);
    if (selectedHasMissingDocuments) {
      setMessage('Todos los estudiantes seleccionados deben tener documento generado.');
      setMessageSeverity('info');
      return;
    }
    if (formato === 'word' && !selectedAllWord) {
      setMessage('Usa Generar para preparar en Word los certificados seleccionados que todavía están en Excel.');
      setMessageSeverity('info');
      return;
    }

    setDownloading(true);
    setMessage('');
    try {
      const descargarCertificadosTitulosSeleccionados = httpsCallable<
        { tipoDocumento: TipoDocumento; items: Array<{ grupoModuloId: number; moduloEstudianteId: number }>; formato: DownloadFormat },
        DownloadResponse
      >(functions, 'descargarCertificadosTitulosSeleccionados', { timeout: 180000 });
      const result = await descargarCertificadosTitulosSeleccionados({
        tipoDocumento,
        items: selectedItems(selectedRows),
        formato,
      });
      const url = result.data.file?.url;
      if (!url) throw new Error('No se recibió el archivo para descargar.');
      if (formato === 'word' && selectedRows.length > 1) {
        window.location.assign(url);
      } else {
        openUrl(url);
      }
    } catch (err) {
      console.error('Error downloading certificados y titulos:', err);
      setMessage((err as { message?: string } | null)?.message || 'No se pudo preparar la descarga.');
      setMessageSeverity('error');
    } finally {
      setDownloading(false);
    }
  }, [selectedAllWord, selectedHasMissingDocuments, selectedItems, selectedRows, tipoDocumento]);

  const handleDeleteCertificate = async () => {
    const documento = certificateToDelete?.documento ?? certificateToDelete?.resolucion;
    if (!canDelete || !documento || deletingCertificate) return;
    setDeletingCertificate(true);
    setMessage('');
    try {
      const deleteDocument = httpsCallable<
        { grupoModuloId: number; moduloEstudianteId: number; documentoId: number; generadoEn: string | null },
        { reusable: boolean; filesRemoved: boolean }
      >(functions, diplomas ? 'deleteDiploma' : documento.tipoDocumento === 'certificado' ? 'deleteCertificado' : 'deleteTitulo', { timeout: 180000 });
      const { data } = await deleteDocument({
        grupoModuloId: documento.grupoModuloId,
        moduloEstudianteId: documento.moduloEstudianteId,
        documentoId: documento.id,
        generadoEn: documento.generadoEn ?? null,
      });
      const isTitle = documento.tipoDocumento === 'titulo' || documento.tipoDocumento === 'resolucion-expedito';
      setDocumentos(current => current.filter(item => isTitle
        ? !(item.grupoModuloId === documento.grupoModuloId && item.moduloEstudianteId === documento.moduloEstudianteId && ['titulo', 'resolucion-expedito'].includes(item.tipoDocumento))
        : item.id !== documento.id));
      setMessage(data.filesRemoved
        ? diplomas ? 'Diploma eliminado.' : isTitle ? 'Título y resolución eliminados.' : 'Certificado eliminado.'
        : 'Se eliminaron los registros. Quedaron archivos pendientes de retirar.');
      setMessageSeverity(data.filesRemoved ? 'success' : 'info');
    } catch (error) {
      const result = error as { code?: string; message?: string };
      if (result.code === 'functions/aborted' || result.code === 'functions/not-found') await loadOptions();
      setMessage(result.message || (diplomas ? 'No se pudo eliminar el diploma.' : 'No se pudo eliminar el certificado.'));
      setMessageSeverity('error');
    } finally {
      setDeletingCertificate(false);
      setCertificateToDelete(null);
    }
  };

  const columns = useMemo<GridColDef<CertificadoTituloRow>[]>(() => [
    {
      field: 'estudianteNombre',
      headerName: 'Estudiante',
      flex: 1,
      minWidth: 280,
      renderCell: (params) => (
        params.row.documento?.pdfUrl ? (
          <Link
            component="button"
            underline="hover"
            onClick={() => openUrl(params.row.documento?.pdfUrl)}
            sx={{ textAlign: 'left', color: 'inherit', fontWeight: 600 }}
          >
            {params.row.estudianteNombre}
          </Link>
        ) : (
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {params.row.estudianteNombre}
          </Typography>
        )
      ),
    },
    ...(!diplomas ? [{ field: 'dni', headerName: 'DNI', width: 110 }] : []),
    {
      field: 'grupoModuloNombre',
      headerName: 'Grupo-modulo',
      minWidth: 300,
      flex: 1,
      renderCell: (params) => (
        <Typography variant="body2" sx={{ py: 1, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
          {params.row.grupoModuloNombre}
        </Typography>
      ),
    },
    {
      field: 'selectionOrder',
      headerName: 'Orden',
      width: 72,
      align: 'center',
      headerAlign: 'center',
      sortable: false,
      filterable: false,
      valueGetter: (_value, row) => row.selectionOrder ?? '',
    },
    ...(!diplomas ? [{
      field: 'codigoInstitucional',
      headerName: 'Registro',
      width: 175,
      valueFormatter: (value: string | null, row: CertificadoTituloRow) =>
        value ?? (row.documento ? 'Sin código registrado' : ''),
    }] : []),
    {
      field: 'generadoEnText',
      headerName: 'Fecha generacion',
      width: 170,
    },
    {
      field: 'actions',
      headerName: '',
      width: 56,
      sortable: false,
      filterable: false,
      disableColumnMenu: true,
      align: 'center',
      renderCell: (params) => (
        <IconButton
          size="small"
          onClick={(event) => {
            setActiveRowId(params.row.id);
            setRowMenuAnchor(event.currentTarget);
          }}
        >
          <MoreHorizIcon fontSize="small" />
        </IconButton>
      ),
    },
  ], [diplomas]);

  if (!permissionsLoading && !canView) {
    return (
      <Box sx={{ maxWidth: 1100, mx: 'auto' }}>
        <AutoDismissAlert severity="info">No tienes permiso para ver este apartado.</AutoDismissAlert>
      </Box>
    );
  }

  return (
    <Box sx={{ maxWidth: 1240, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
      <IntranetDocumentTitle title={pageTitle} />
      <Stack direction="row" spacing={1.25} alignItems="center">
        <SchoolIcon color="primary" />
        <Typography variant="h5" sx={{ fontWeight: 700 }}>
          {pageTitle}
        </Typography>
      </Stack>

      <AutoDismissAlert message={message} severity={messageSeverity} />
      {selectedHasMissingDocuments && selectedRows.length > 0 ? (
        <AutoDismissAlert severity="info">La descarga multiple se habilita solo cuando todos los seleccionados ya tienen documento generado.</AutoDismissAlert>
      ) : null}

      <Paper elevation={0} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, p: 2, bgcolor: 'background.paper' }}>
        <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', lg: 'center' }}>
          {!diplomas && <FormControl size="small" sx={{ minWidth: 170 }}>
            <InputLabel id="tipo-documento-label">Documento</InputLabel>
            <Select
              labelId="tipo-documento-label"
              label="Documento"
              value={tipoDocumento}
              MenuProps={selectMenuProps}
              onChange={(event) => setTipoDocumento(event.target.value as TipoDocumento)}
            >
              <MenuItem value="certificado">Certificado</MenuItem>
              <MenuItem value="titulo">Titulo</MenuItem>
            </Select>
          </FormControl>}

          <MultiSelectWithActions
            label="Semestres"
            labelId="semestres-label"
            value={semestreIds}
            onChange={(nextIds) => {
              setSemestreIds(nextIds);
              setGrupoModuloIds([]);
            }}
            options={semestres.map((semestre) => ({
              value: semestre.id,
              label: semestre.titulo || `Semestre ${semestre.id}`,
            }))}
            renderValue={(selected) => renderSelectedNames(selected, semestres.map((item) => ({ id: item.id, titulo: item.titulo })))}
            disabled={loadingOptions}
            sx={{ width: 100, minWidth: 100, maxWidth: 100 }}
            MenuProps={selectMenuProps}
          />

          <MultiSelectWithActions
            label="Grupo-modulo"
            labelId="grupo-modulos-label"
            value={grupoModuloIds}
            onChange={setGrupoModuloIds}
            options={filteredGrupoModulos.map((grupoModulo) => ({
              value: grupoModulo.id,
              label: grupoModulo.nombre,
            }))}
            renderValue={(selected) => renderSelectedNames(selected, filteredGrupoModulos)}
            disabled={loadingOptions}
            sx={{ minWidth: 280, flex: 1 }}
            MenuProps={selectMenuProps}
          />

          <Button variant="outlined" startIcon={<VisibilityIcon />} disabled={!singleSelectedRow?.documento?.pdfUrl} onClick={() => openUrl(singleSelectedRow?.documento?.pdfUrl)}>
            Visualizar
          </Button>
          <Button
            variant="contained"
            startIcon={<PlayArrowIcon />}
            disabled={!canGenerate || loadingOptions || generationInProgress || selectedRows.length === 0}
            onClick={() => void handleGenerate(selectedRows)}
          >
            Generar
          </Button>
          <Button
            variant="outlined"
            startIcon={downloading ? <CircularProgress size={18} color="inherit" /> : <DownloadIcon />}
            aria-busy={downloading}
            disabled={downloading || selectedRows.length === 0 || selectedHasMissingDocuments}
            onClick={(event) => setToolbarDownloadAnchor(event.currentTarget)}
          >
            {downloading ? 'Preparando descarga…' : 'Descargar'}
          </Button>
          <Menu anchorEl={toolbarDownloadAnchor} open={Boolean(toolbarDownloadAnchor)} onClose={() => setToolbarDownloadAnchor(null)} disableScrollLock>
            <MenuItem onClick={() => void handleDownloadSelected('pdf')}>
              <PictureAsPdfIcon fontSize="small" sx={{ mr: 1 }} />
              PDF unido
            </MenuItem>
            <MenuItem onClick={() => void handleDownloadSelected('word')}>
              <DescriptionIcon fontSize="small" sx={{ mr: 1 }} />
              Word unido
            </MenuItem>
            {selectedAllExcel && (
              <MenuItem onClick={() => void handleDownloadSelected('excel')}>
                <TableChartIcon fontSize="small" sx={{ mr: 1 }} />
                Excel con hojas
              </MenuItem>
            )}
          </Menu>
        </Stack>

        <Typography variant="caption" sx={{ display: 'block', mt: 1.25, color: 'text.secondary' }}>
          {rows.length} estudiantes aprobados
          {!diplomas && selectedRows.length > 0 && (
            <> · {selectedRows.length} {selectedRows.length === 1 ? 'seleccionado' : 'seleccionados'}</>
          )}
        </Typography>
      </Paper>

      <Paper elevation={0} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, bgcolor: 'background.paper', overflow: 'hidden' }}>
        <IntranetDataGrid
          rows={rows}
          columns={columns}
          getRowHeight={getRowHeight}
          checkboxSelection
          keepNonExistentRowsSelected={!diplomas}
          disableRowSelectionExcludeModel={!diplomas}
          loading={loadingOptions}
          rowSelectionModel={selectionModel}
          onRowSelectionModelChange={handleSelectionChange}
          getRowId={(row) => row.id}
          initialState={{ pagination: { paginationModel: { page: 0, pageSize: 30 } } }}
        />
      </Paper>

      <Menu anchorEl={rowMenuAnchor} open={Boolean(rowMenuAnchor)} onClose={() => setRowMenuAnchor(null)} disableScrollLock>
        <MenuItem disabled={!canGenerate || !activeRow || generationInProgress} onClick={() => activeRow && void handleGenerate([activeRow])}>
          <PlayArrowIcon fontSize="small" sx={{ mr: 1 }} />
          Generar
        </MenuItem>
        <MenuItem disabled={!activeRow?.documento?.pdfUrl} onClick={() => { openUrl(activeRow?.documento?.pdfUrl); setRowMenuAnchor(null); }}>
          <VisibilityIcon fontSize="small" sx={{ mr: 1 }} />
          {tipoDocumento === 'titulo' ? 'Ver título' : 'Visualizar'}
        </MenuItem>
        {tipoDocumento === 'titulo' && <MenuItem disabled={!activeRow?.resolucion?.pdfUrl} onClick={() => { openUrl(activeRow?.resolucion?.pdfUrl); setRowMenuAnchor(null); }}>
          <VisibilityIcon fontSize="small" sx={{ mr: 1 }} />
          Ver resolución
        </MenuItem>}
        {tipoDocumento !== 'titulo' && <MenuItem disabled={!activeRow?.documento?.pdfUrl} onClick={() => { openUrl(activeRow?.documento?.pdfUrl); setRowMenuAnchor(null); }}>
          <PictureAsPdfIcon fontSize="small" sx={{ mr: 1 }} />
          Descargar PDF
        </MenuItem>}
        {(tipoDocumento === 'titulo' || hasEditableFile(activeRow?.documento, 'docx')) && (
          <MenuItem disabled={!hasEditableFile(activeRow?.documento, 'docx')} onClick={() => { openUrl(activeRow?.documento?.excelUrl); setRowMenuAnchor(null); }}>
            <DescriptionIcon fontSize="small" sx={{ mr: 1 }} />
            {tipoDocumento === 'titulo' ? 'Descargar título' : 'Descargar Word'}
          </MenuItem>
        )}
        {tipoDocumento === 'titulo' && <MenuItem disabled={!hasEditableFile(activeRow?.resolucion, 'docx')} onClick={() => { openUrl(activeRow?.resolucion?.excelUrl); setRowMenuAnchor(null); }}>
          <DescriptionIcon fontSize="small" sx={{ mr: 1 }} />
          Descargar resolución
        </MenuItem>}
        {tipoDocumento === 'certificado' && hasEditableFile(activeRow?.documento, 'xlsx') && (
          <MenuItem onClick={() => { openUrl(activeRow?.documento?.excelUrl); setRowMenuAnchor(null); }}>
            <TableChartIcon fontSize="small" sx={{ mr: 1 }} />
            Descargar Excel
          </MenuItem>
        )}
        {(tipoDocumento === 'titulo' || canDelete) && (
          <MenuItem
            disabled={!canDelete || !(activeRow?.documento || activeRow?.resolucion) || generationInProgress || deletingCertificate}
            onClick={() => {
              setCertificateToDelete(activeRow);
              setRowMenuAnchor(null);
            }}
            sx={{ color: 'error.main' }}
          >
            <DeleteOutlineIcon fontSize="small" sx={{ mr: 1 }} />
            Eliminar
          </MenuItem>
        )}
      </Menu>
      <Dialog open={Boolean(certificateToDelete)} onClose={() => { if (!deletingCertificate) setCertificateToDelete(null); }}>
        <DialogTitle>{diplomas ? 'Eliminar diploma' : certificateToDelete?.resolucion || certificateToDelete?.documento?.tipoDocumento === 'titulo' ? 'Eliminar título y resolución' : 'Eliminar certificado'}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {certificateToDelete?.resolucion || certificateToDelete?.documento?.tipoDocumento === 'titulo'
              ? `Se eliminarán el título y la resolución de ${certificateToDelete?.estudianteNombre}, junto con sus registros de generación. Podrás volver a generarlos.`
              : `Se eliminará el ${diplomas ? 'diploma' : 'certificado'} de ${certificateToDelete?.estudianteNombre}. Podrás volver a generarlo.`}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button autoFocus disabled={deletingCertificate} onClick={() => setCertificateToDelete(null)}>Cancelar</Button>
          <Button color="error" variant="contained" disabled={deletingCertificate} onClick={() => void handleDeleteCertificate()}>
            {deletingCertificate ? 'Eliminando…' : 'Eliminar'}
          </Button>
        </DialogActions>
      </Dialog>
      <FormLoadingOverlay
        open={generationInProgress}
        message={diplomas ? 'Generando diplomas...' : tipoDocumento === 'certificado' ? 'Generando certificado...' : 'Generando título y resolución...'}
        variant="fullscreen"
      />
    </Box>
  );
}
