'use client';

import { formatDateTimeInAppTimeZone } from '@/lib/dateOnly';

import { useCurrentSemestresFilter } from '@/hooks/useCurrentSemestreFilter';
import { useAppSettings } from '@/hooks/useAppSettings';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControl,
  FormControlLabel,
  IconButton,
  InputLabel,
  Link,
  Menu,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DescriptionIcon from '@mui/icons-material/Description';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import TableChartIcon from '@mui/icons-material/TableChart';
import VisibilityIcon from '@mui/icons-material/Visibility';
import { GridColDef, GridRowId, GridRowSelectionModel } from '@mui/x-data-grid';
import { httpsCallable } from 'firebase/functions';
import FormLoadingOverlay from '@/components/FormLoadingOverlay';
import AutoDismissAlert from '@/components/intranet/AutoDismissAlert';
import IntranetListLayout from '@/components/intranet/IntranetListLayout';
import IntranetDataGrid from '@/components/intranet/IntranetDataGrid';
import MultiSelectWithActions from '@/components/intranet/MultiSelectWithActions';
import { functions } from '@/lib/firebase';
import { useIntranetPermissions } from '@/hooks/useIntranetPermissions';

type TipoDocumento = 'certificado' | 'titulo' | 'diploma';
type DownloadFormat = 'pdf' | 'word' | 'excel';
type DownloadDocumentType = TipoDocumento | 'resolucion-expedito';

const titleBatchDownloads = [
  { formato: 'pdf', tipoDocumento: 'titulo', label: 'Ver PDF unido Títulos' },
  { formato: 'pdf', tipoDocumento: 'resolucion-expedito', label: 'Ver PDF unido resoluciones' },
  { formato: 'word', tipoDocumento: 'titulo', label: 'Descargar Word unido Títulos' },
  { formato: 'word', tipoDocumento: 'resolucion-expedito', label: 'Descargar Word unido Resoluciones' },
] as const;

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
  registroTituloAsignado?: string | null;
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
  programaNombre?: string;
  programaPlanNombre?: string;
  programaSemestreNombre?: string;
  tituloAnterior?: boolean;
  semestreIds?: number[];
  documentoKey?: string;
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
  nextRegistrationNumber?: number | null;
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

function renderSelectedNames<T extends string | number>(ids: T[], options: Array<{ id: T; nombre?: string | null; titulo?: string | null }>) {
  if (!ids.length) return 'Todos';
  const names = ids
    .map((id) => options.find((option) => option.id === id)?.nombre || options.find((option) => option.id === id)?.titulo)
    .filter(Boolean);
  return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
}

function getTitlePlanId(rowId: string) {
  // El listado de títulos identifica cada fila como titulo:<estudiante>:<plan>.
  return rowId.split(':')[2];
}

function normalizeSemestreTitulo(value?: string | null) {
  return (value ?? '').trim().replace(/^(\d{2})-([12])$/, '20$1-$2');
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
  const titleRegistrationSuggestion = useRef<number | null>(null);
  const [semestreIds, setCurrentSemestreIds] = useCurrentSemestresFilter();
  const [mostrarTitulosAnteriores, setMostrarTitulosAnteriores] = useState(false);
  const [grupoModuloIds, setGrupoModuloIds] = useState<number[]>([]);
  const [planIds, setPlanIds] = useState<string[]>([]);
  const [selectionModel, setSelectionModel] = useState<GridRowSelectionModel>(createEmptySelectionModel);
  const [selectionOrder, setSelectionOrder] = useState<string[]>([]);
  const [rowMenuAnchor, setRowMenuAnchor] = useState<HTMLElement | null>(null);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const [toolbarDownloadAnchor, setToolbarDownloadAnchor] = useState<HTMLElement | null>(null);
  const [certificateToDelete, setCertificateToDelete] = useState<CertificadoTituloRow | null>(null);
  const [deletingCertificate, setDeletingCertificate] = useState(false);
  const [registrationEdit, setRegistrationEdit] = useState<{ rowId: string; draft: string } | null>(null);
  const [savingRegistration, setSavingRegistration] = useState(false);
  const registrationSaving = useRef(false);

  const canView = can(permission, 'view');
  const canGenerate = can(permission, 'create');
  const canEdit = can(permission, 'edit');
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
          .flatMap((item) => item.semestreIds ?? (typeof item.semestreId === 'number' ? [item.semestreId] : [])),
      );
      const nextSemestres = (result.data.semestres || []).filter((semestre) => semestreIdsConRegistros.has(semestre.id) || semestre.id === currentSemestreId);
      setSemestres(nextSemestres);
      setGrupoModulos(result.data.grupoModulos || []);
      setEstudiantes(nextEstudiantes);
      setDocumentos(result.data.documentos || []);
      if (tipoDocumento === 'titulo') titleRegistrationSuggestion.current = result.data.nextRegistrationNumber ?? null;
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
    setRegistrationEdit(null);
  }, [tipoDocumento, semestreIds, grupoModuloIds, planIds, mostrarTitulosAnteriores]);

  const filteredGrupoModulos = useMemo(() => {
    if (!semestreIds.length) return grupoModulos;
    return grupoModulos.filter((item) => item.semestreId && semestreIds.includes(item.semestreId));
  }, [grupoModulos, semestreIds]);

  const studentsInSemesters = useMemo(() => (loadedTipoDocumento === tipoDocumento ? estudiantes ?? [] : [])
    .filter(item => tipoDocumento === 'titulo' || !semestreIds.length || (item.semestreIds ?? [item.semestreId]).some(id => id != null && semestreIds.includes(id))),
  [estudiantes, loadedTipoDocumento, semestreIds, tipoDocumento]);

  const programOptions = useMemo(() => {
    const plans = new Map<string, string>();
    if (tipoDocumento === 'titulo') {
      for (const row of studentsInSemesters) {
        const planId = getTitlePlanId(row.id);
        if (planId && row.programaPlanNombre) plans.set(planId, row.programaPlanNombre);
      }
    }
    return Array.from(plans, ([id, nombre]) => ({ id, nombre }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true }));
  }, [studentsInSemesters, tipoDocumento]);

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
    const semestreById = new Map(semestres.map(semestre => [semestre.id, semestre]));
    const grupoModuloById = new Map(grupoModulos.map(grupo => [grupo.id, grupo]));
    const semestreActualTitulo = normalizeSemestreTitulo(semestreById.get(currentSemestreId ?? 0)?.titulo);
    return studentsInSemesters
      .filter(item => tipoDocumento === 'titulo'
        ? !planIds.length || planIds.includes(getTitlePlanId(item.id))
        : !grupoModuloIds.length || grupoModuloIds.includes(item.grupoModuloId))
      .map((item) => {
        const documentKey = item.documentoKey ?? item.id;
        const documento = documentoByKey.get(documentKey) ?? null;
        const resolucion = tipoDocumento === 'titulo' ? resolucionByKey.get(documentKey) ?? null : null;
        const tituloGenerado = tipoDocumento === 'titulo' && Boolean(documento?.generadoEn
          || documento?.pdfUrl || documento?.pdfPath || documento?.excelUrl || documento?.excelPath);
        const semestreId = (tituloGenerado && documento ? grupoModuloById.get(documento.grupoModuloId)?.semestreId : null) ?? item.semestreId;
        const semestreTitulo = normalizeSemestreTitulo((tituloGenerado ? documento?.semestreCodigo : null)
          || semestreById.get(semestreId ?? 0)?.titulo || item.semestreTitulo || item.semestreCodigo);
        const tituloSemestreActual = semestreActualTitulo && semestreTitulo
          ? semestreTitulo === semestreActualTitulo : semestreId === currentSemestreId;
        const tituloAnterior = tituloGenerado && Boolean(semestreActualTitulo && semestreTitulo
          && semestreTitulo.localeCompare(semestreActualTitulo, 'es', { numeric: true }) < 0);
        return {
          ...item,
          programaSemestreNombre: [item.programaNombre || item.programaPlanNombre || item.moduloNombre, semestreTitulo].filter(Boolean).join(' - '),
          tituloGenerado,
          tituloSemestreActual,
          tituloAnterior,
          selectionOrder: orderById.get(item.id) ?? null,
          documento,
          resolucion,
          codigoInstitucional: documento
            ? (tipoDocumento === 'certificado' ? item.codigoInstitucional : documento.registroTituloAsignado)
              ?? documento.codigoInstitucional ?? null
            : null,
          generado: Boolean(documento?.pdfUrl && documento?.excelUrl && (tipoDocumento !== 'titulo' || (resolucion?.pdfUrl && resolucion?.excelUrl))),
          generadoEnText: formatDateTime(documento?.generadoEn),
        };
      })
      .filter(row => tipoDocumento !== 'titulo' || !row.tituloGenerado || row.tituloSemestreActual
        || (mostrarTitulosAnteriores && row.tituloAnterior));
  }, [currentSemestreId, documentoByKey, grupoModuloIds, grupoModulos, mostrarTitulosAnteriores, planIds, resolucionByKey, selectionOrder, semestres, studentsInSemesters, tipoDocumento]);

  const selectedRows = useMemo(
    () => selectionOrder.map((id) => rows.find((row) => row.id === id)).filter((row): row is CertificadoTituloRow => Boolean(row)),
    [rows, selectionOrder],
  );
  const singleSelectedRow = selectedRows.length === 1 ? selectedRows[0] : null;
  const selectedHasMissingDocuments = selectedRows.some((row) => !row.generado);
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
    if (!items.length || !canGenerate || registrationSaving.current) return;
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
      if (tipoDocumento === 'titulo' && items.length > 1) await loadOptions();
      setMessage((err as { message?: string } | null)?.message || 'No se pudo generar el documento.');
      setMessageSeverity('error');
    } finally {
      setGeneratingIds(new Set());
      setRowMenuAnchor(null);
    }
  }, [canGenerate, loadOptions, selectedItems, tipoDocumento]);

  const handleDownloadSelected = useCallback(async (formato: DownloadFormat, target: DownloadDocumentType = tipoDocumento) => {
    if (!selectedRows.length) return;
    setToolbarDownloadAnchor(null);
    if (selectedHasMissingDocuments) {
      setMessage('Todos los estudiantes seleccionados deben tener documento generado.');
      setMessageSeverity('info');
      return;
    }
    const documents = selectedRows.map(row => target === 'resolucion-expedito' ? row.resolucion : row.documento);
    const titleBatch = target === 'titulo' || target === 'resolucion-expedito';
    if (formato === 'word' && documents.some(documento => !hasEditableFile(documento, 'docx'))) {
      setMessage(titleBatch
        ? 'Todos los documentos seleccionados deben tener una versión en Word.'
        : 'Usa Generar para preparar en Word los certificados seleccionados que todavía están en Excel.');
      setMessageSeverity('info');
      return;
    }

    const preview = titleBatch && formato === 'pdf' ? window.open('about:blank', '_blank') : null;
    if (preview) preview.opener = null;
    setDownloading(true);
    setMessage('');
    try {
      const descargarCertificadosTitulosSeleccionados = httpsCallable<
        { tipoDocumento: DownloadDocumentType; items: Array<{ grupoModuloId: number; moduloEstudianteId: number }>; formato: DownloadFormat },
        DownloadResponse
      >(functions, 'descargarCertificadosTitulosSeleccionados', { timeout: 180000 });
      const result = await descargarCertificadosTitulosSeleccionados({
        tipoDocumento: target,
        items: selectedRows.map((row, index) => ({
          grupoModuloId: documents[index]?.grupoModuloId ?? row.grupoModuloId,
          moduloEstudianteId: documents[index]?.moduloEstudianteId ?? row.moduloEstudianteId,
        })),
        formato,
      });
      const url = result.data.file?.url;
      if (!url) throw new Error('No se recibió el archivo para descargar.');
      if (preview) {
        if (!preview.closed) preview.location.replace(url);
      } else if (titleBatch || (formato === 'word' && selectedRows.length > 1)) {
        window.location.assign(url);
      } else {
        openUrl(url);
      }
    } catch (err) {
      preview?.close();
      console.error('Error downloading certificados y titulos:', err);
      setMessage((err as { message?: string } | null)?.message || 'No se pudo preparar la descarga.');
      setMessageSeverity('error');
    } finally {
      setDownloading(false);
    }
  }, [selectedHasMissingDocuments, selectedRows, tipoDocumento]);

  const handleDeleteCertificate = async () => {
    const documento = certificateToDelete?.documento ?? certificateToDelete?.resolucion;
    if (!canDelete || !documento || deletingCertificate) return;
    setDeletingCertificate(true);
    setMessage('');
    try {
      const deleteDocument = httpsCallable<
        { grupoModuloId: number; moduloEstudianteId: number; documentoId: number; generadoEn: string | null },
        { reusable: boolean; filesRemoved: boolean; nextRegistrationNumber?: number | null }
      >(functions, diplomas ? 'deleteDiploma' : documento.tipoDocumento === 'certificado' ? 'deleteCertificado' : 'deleteTitulo', { timeout: 180000 });
      const { data } = await deleteDocument({
        grupoModuloId: documento.grupoModuloId,
        moduloEstudianteId: documento.moduloEstudianteId,
        documentoId: documento.id,
        generadoEn: documento.generadoEn ?? null,
      });
      const isTitle = documento.tipoDocumento === 'titulo' || documento.tipoDocumento === 'resolucion-expedito';
      if (isTitle && data.nextRegistrationNumber !== undefined) titleRegistrationSuggestion.current = data.nextRegistrationNumber;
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

  const saveRegistration = useCallback(async (row: CertificadoTituloRow, draft: string | null) => {
    const documento = row.documento;
    if (!canEdit || registrationSaving.current) return;
    const value = draft?.trim() ?? '';
    const original = row.codigoInstitucional?.match(/^\d+/)?.[0] ?? '';
    if (draft !== null && (value === original || (original && Number(original) === Number(value) && /^\d+$/.test(value)))) {
      setRegistrationEdit(null);
      return;
    }
    const number = draft === null ? null : Number(value);
    if (number !== null && (!/^\d+$/.test(value) || number < 1 || number > 2_147_483_646)) {
      setMessage('Ingresa un correlativo entero positivo.');
      setMessageSeverity('error');
      setRegistrationEdit(null);
      return;
    }
    registrationSaving.current = true;
    setSavingRegistration(true);
    setMessage('');
    try {
      const saveTitleRegistration = httpsCallable<{
        grupoModuloId: number; moduloEstudianteId: number; documentoId: number | null; previousCode: string | null; number: number | null;
      }, (CertificadoTituloDocumento | { id: number; removed: true }) & { nextRegistrationNumber?: number | null }>(
        functions, 'saveTitleRegistration', { timeout: 180000 },
      );
      const { data } = await saveTitleRegistration({
        grupoModuloId: documento?.grupoModuloId ?? row.grupoModuloId,
        moduloEstudianteId: documento?.moduloEstudianteId ?? row.moduloEstudianteId, documentoId: documento?.id ?? null,
        previousCode: row.codigoInstitucional, number,
      });
      const { nextRegistrationNumber, ...saved } = data;
      if (nextRegistrationNumber !== undefined) titleRegistrationSuggestion.current = nextRegistrationNumber;
      setDocumentos((current) => {
        const remaining = current.filter(item => item.id !== saved.id);
        return 'removed' in saved ? remaining : [...remaining, saved];
      });
    } catch (error) {
      const failure = error as { message?: string; details?: { nextRegistrationNumber?: number | null } };
      if (failure.details?.nextRegistrationNumber !== undefined) {
        titleRegistrationSuggestion.current = failure.details.nextRegistrationNumber;
      }
      setMessage(failure.message || 'No se pudo guardar el correlativo.');
      setMessageSeverity('error');
    } finally {
      registrationSaving.current = false;
      setRegistrationEdit(null);
      setSavingRegistration(false);
    }
  }, [canEdit]);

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
    ...(!diplomas ? [{
      field: 'dni', headerName: 'DNI',
      width: 100,
      minWidth: 100,
      maxWidth: 100,
      resizable: false,
    }] : []),
    {
      field: tipoDocumento === 'titulo' ? 'programaSemestreNombre' : 'grupoModuloNombre',
      headerName: tipoDocumento === 'titulo' ? 'Programa - Semestre' : 'Grupo-modulo',
      minWidth: 300,
      flex: 1,
      renderCell: (params) => (
        <Typography variant="body2" sx={{ py: 1, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
          {params.value}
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
      width: tipoDocumento === 'titulo' ? 120 : 175,
      minWidth: tipoDocumento === 'titulo' ? 120 : undefined,
      maxWidth: tipoDocumento === 'titulo' ? 120 : undefined,
      resizable: tipoDocumento === 'titulo' ? false : undefined,
      valueFormatter: (value: string | null, row: CertificadoTituloRow) =>
        value ?? (row.documento ? 'Sin código registrado' : ''),
      renderCell: ({ row, formattedValue }: { row: CertificadoTituloRow; formattedValue?: string }) => {
        if (tipoDocumento !== 'titulo') return formattedValue;
        const fixedPart = row.codigoInstitucional?.replace(/^\d+/, '');
        const pending = Boolean(row.documento?.registroTituloAsignado && row.documento.registroTituloAsignado !== row.documento.codigoInstitucional);
        if (canEdit && registrationEdit?.rowId === row.id) {
          return <Stack direction="row" spacing={0.25} alignItems="center" onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) void saveRegistration(row, registrationEdit.draft);
          }}>
            <TextField autoFocus size="small" disabled={savingRegistration} value={registrationEdit.draft}
              onFocus={(event) => event.target.select()}
              onChange={(event) => setRegistrationEdit({ rowId: row.id, draft: event.target.value })}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'Enter') void saveRegistration(row, registrationEdit.draft);
                if (event.key === 'Escape' && !registrationSaving.current) setRegistrationEdit(null);
              }}
              slotProps={{ htmlInput: { 'aria-label': 'Correlativo del título', inputMode: 'numeric', maxLength: 10 } }}
              sx={{ width: 70, '& input': { px: 0.75 } }}
            />
            {fixedPart && <Typography variant="caption">{fixedPart}</Typography>}
            <IconButton aria-label="Guardar correlativo" title="Guardar correlativo" size="small" disabled={savingRegistration}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void saveRegistration(row, registrationEdit.draft)}>
              {savingRegistration ? <CircularProgress size={16} /> : <CheckIcon fontSize="small" />}
            </IconButton>
            <IconButton aria-label="Cancelar edición" title="Cancelar edición" size="small" disabled={savingRegistration}
              onMouseDown={(event) => event.preventDefault()} onClick={() => setRegistrationEdit(null)}>
              <CloseIcon fontSize="small" />
            </IconButton>
          </Stack>;
        }
        const title = [pending && (row.documento?.generadoEn ? 'Pendiente de regenerar' : 'Pendiente de generar'),
          canEdit && 'Doble clic para editar el correlativo'].filter(Boolean).join('. ');
        const canRemoveDraft = canEdit && pending && !row.documento?.generadoEn && !row.documento?.pdfPath && !row.documento?.excelPath;
        return <Stack direction="row" spacing={0.25} alignItems="center">
          <Box component="span" title={title || undefined} sx={pending ? { color: 'error.main', fontWeight: 600 } : undefined}>
            {formattedValue || (canEdit ? '—' : '')}
          </Box>
          {canRemoveDraft && <IconButton aria-label="Retirar correlativo guardado" title="Retirar correlativo guardado"
            size="small" disabled={savingRegistration || generationInProgress} onClick={(event) => {
              event.stopPropagation();
              void saveRegistration(row, null);
            }}>
            <DeleteOutlineIcon fontSize="small" />
          </IconButton>}
        </Stack>;
      },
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
  ], [canEdit, diplomas, generationInProgress, registrationEdit, saveRegistration, savingRegistration, tipoDocumento]);

  if (!permissionsLoading && !canView) {
    return (
      <IntranetListLayout title={pageTitle} showToolbar={false}>
        <AutoDismissAlert severity="info">No tienes permiso para ver este apartado.</AutoDismissAlert>
      </IntranetListLayout>
    );
  }

  return (
    <IntranetListLayout title={pageTitle} message={message} messageSeverity={messageSeverity} commands={
      <Stack spacing={1.25}>
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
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

          {tipoDocumento === 'titulo' ? <FormControlLabel
            label="Anteriores"
            control={<Checkbox checked={mostrarTitulosAnteriores}
              onChange={event => setMostrarTitulosAnteriores(event.target.checked)}
              disabled={loadingOptions || generationInProgress || savingRegistration} />}
          /> : <MultiSelectWithActions
            label="Semestres"
            labelId="semestres-label"
            value={semestreIds}
            onChange={(nextIds) => {
              setCurrentSemestreIds(nextIds);
              setGrupoModuloIds([]);
              setPlanIds([]);
            }}
            options={semestres.map((semestre) => ({
              value: semestre.id,
              label: semestre.titulo || `Semestre ${semestre.id}`,
            }))}
            renderValue={(selected) => renderSelectedNames(selected, semestres)}
            disabled={loadingOptions}
            sx={{ width: 100, minWidth: 100, maxWidth: 100 }}
            MenuProps={selectMenuProps}
          />}

          {tipoDocumento === 'titulo' ? <MultiSelectWithActions
            label="Programa"
            labelId="programas-label"
            value={planIds}
            onChange={setPlanIds}
            options={programOptions.map(({ id, nombre }) => ({ value: id, label: nombre }))}
            renderValue={(selected) => renderSelectedNames(selected, programOptions)}
            disabled={loadingOptions}
            sx={{ width: { xs: '100%', md: 470 }, minWidth: 0, maxWidth: '100%' }}
            MenuProps={selectMenuProps}
          /> : <MultiSelectWithActions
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
            sx={{ width: { xs: '100%', md: 470 }, minWidth: 0, maxWidth: '100%' }}
            MenuProps={selectMenuProps}
          />}

          <Button variant="outlined" startIcon={<VisibilityIcon />} disabled={!singleSelectedRow?.documento?.pdfUrl} onClick={() => openUrl(singleSelectedRow?.documento?.pdfUrl)}>
            Visualizar
          </Button>
          <Button
            variant="contained"
            startIcon={<PlayArrowIcon />}
            disabled={!canGenerate || loadingOptions || generationInProgress || savingRegistration || selectedRows.length === 0}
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
            {tipoDocumento === 'titulo'
              ? titleBatchDownloads.map(({ formato, tipoDocumento: target, label }) => (
                <MenuItem key={label} onClick={() => void handleDownloadSelected(formato, target)}>
                  {formato === 'pdf'
                    ? <PictureAsPdfIcon fontSize="small" sx={{ mr: 1 }} />
                    : <DescriptionIcon fontSize="small" sx={{ mr: 1 }} />}
                  {label}
                </MenuItem>
              ))
              : [
                <MenuItem key="pdf" onClick={() => void handleDownloadSelected('pdf')}>
                  <PictureAsPdfIcon fontSize="small" sx={{ mr: 1 }} />
                  PDF unido
                </MenuItem>,
                <MenuItem key="word" onClick={() => void handleDownloadSelected('word')}>
                  <DescriptionIcon fontSize="small" sx={{ mr: 1 }} />
                  Word unido
                </MenuItem>,
                selectedAllExcel && (
                  <MenuItem key="excel" onClick={() => void handleDownloadSelected('excel')}>
                    <TableChartIcon fontSize="small" sx={{ mr: 1 }} />
                    Excel con hojas
                  </MenuItem>
                ),
              ]}
          </Menu>
        </Stack>

        <Typography variant="caption" color="text.secondary">
          {rows.length} estudiantes aprobados
          {!diplomas && selectedRows.length > 0 && (
            <> · {selectedRows.length} {selectedRows.length === 1 ? 'seleccionado' : 'seleccionados'}</>
          )}
        </Typography>
      </Stack>
    }>
      {selectedHasMissingDocuments && selectedRows.length > 0 ? (
        <AutoDismissAlert severity="info" containerSx={{ px: 2, py: 1 }}>La descarga multiple se habilita solo cuando todos los seleccionados ya tienen documento generado.</AutoDismissAlert>
      ) : null}

      <IntranetDataGrid
        rows={rows}
        columns={columns}
        getRowClassName={({ row }) => row.tituloAnterior ? 'titulo-semestre-anterior' : ''}
        sx={{ '& .titulo-semestre-anterior': { color: 'primary.main' } }}
        getRowHeight={getRowHeight}
        checkboxSelection
        keepNonExistentRowsSelected={!diplomas}
        disableRowSelectionExcludeModel={!diplomas}
        loading={loadingOptions}
        rowSelectionModel={selectionModel}
        onRowSelectionModelChange={handleSelectionChange}
        onCellDoubleClick={({ field, row }) => {
          if (field !== 'codigoInstitucional' || tipoDocumento !== 'titulo' || !canEdit
            || savingRegistration || generationInProgress || deletingCertificate || registrationEdit?.rowId === row.id) return;
          const previous = row.codigoInstitucional?.match(/^\d+/)?.[0];
          const draft = previous && Number(previous) > 0 ? previous : String(titleRegistrationSuggestion.current ?? '');
          setRegistrationEdit({ rowId: row.id, draft });
        }}
        getRowId={(row) => row.id}
        initialState={{ pagination: { paginationModel: { page: 0, pageSize: 30 } } }}
      />

      <Menu anchorEl={rowMenuAnchor} open={Boolean(rowMenuAnchor)} onClose={() => setRowMenuAnchor(null)} disableScrollLock>
        <MenuItem disabled={!canGenerate || !activeRow || generationInProgress || savingRegistration} onClick={() => activeRow && void handleGenerate([activeRow])}>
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
    </IntranetListLayout>
  );
}
