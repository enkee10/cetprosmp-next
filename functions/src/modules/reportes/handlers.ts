import { approvedCertificateCandidates, CERTIFICATES_WITHOUT_EFSRT_KEY } from "./certificateEligibility.js";
import { approvedTitleCandidates } from "./titleEligibility.js";
import { nombreConTransitabilidad, nombreSinMarcaTransitabilidad } from '../core/transitabilidad.js';
import { dayInAppTimeZone, getDateOnlyParts, toDateOnlyInputValue, ageInAppTimeZone } from "../../shared/appDateTime.js";
import { nombreGrupoDocumento, nombreTurnoDocumento } from "../../shared/turnoDocumento.js";
import { randomUUID } from "crypto";
import { execFile } from "child_process";
import { mkdtemp, readFile, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { basename, join } from "path";
import { pathToFileURL } from "url";
import { promisify } from "util";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { getStorage } from "firebase-admin/storage";
import { https, runWith } from "firebase-functions/v1";
import { dataConnect } from "../core/dataConnectCore.js";
import { curricularUnitIdsInOrder as buildUnidadIds } from "../academico/curricularUnitOrder.js";
import { applyPeriodSelection } from "../planes/periodSelection.js";
import { getDatosGeneralesGlobales } from "../datos-generales/service.js";
import { requirePermission } from "../core/permissions.js";
import { getConfiguredExpeditoReportNumber, getConfiguredSemestreConsultaIds, getConfiguredTitleIssueDate } from "../settings/handlers.js";
import { combineCertificateWordDocuments, combineTitleWordDocuments, fillCertificateWord, WORD_CONTENT_TYPE, type CertificateUnitTableRow } from "./certificateWord.js";
import {
  CERTIFICATE_DOCUMENT_CHANGED, CERTIFICATE_SEQUENCE_ATTEMPTS, deleteCertificateRecords,
  certificateNumberToIssue, insertCertificateWithSequence, isCertificateSequenceConflict, readCertificateSequence,
} from "./certificateSequence.js";
import { getIdFromKeyOutput } from "../core/userMappers.js";
import { buildCurriculumDescendantCodes } from "../planes/curriculumCodes.js";
import { readCurriculumGraph } from "../planes/curriculumGraph.js";
import { fillWordTemplate } from "./wordTemplate.js";
import { buildTitleTokens, programmeResolutionNumber } from "./titleTokens.js";
import { deleteTitleDocumentRecords, editTitleRegistration, readTitleDocuments, readTitlePlanDocuments, removeTitleRegistrationDraft, saveTitleDocuments,
  titlePlanKey, titleRegistrationYear, TITLE_DOCUMENT_CHANGED, TITLE_DOCUMENT_TYPES, type TitleDocument } from "./titleDocuments.js";
import { isTitleSequenceConflict, isValidTitleNumber, occupiedTitleNumbers, readTitleSequence, titleNumberSettings, titleRegistrationParts,
  titleSequenceAdvance, titleYear, TITLE_SEQUENCE_ATTEMPTS } from "./titleSequence.js";

type ReportDocumentType = "acta" | "nomina";

const SHOW_STUDENT_AVATAR_IN_CERTIFICATES_KEY =
  "visualizaciones.visualizarAvatarEstudianteCertificados";
const SHOW_STUDENT_AVATAR_IN_TITLES_KEY =
  "visualizaciones.visualizarAvatarEstudianteTitulos";
const TITLE_HISTORY_FIRST_SEMESTER = "2025-1";

type ReportInput = {
  tipoDocumento?: unknown;
  semestreId?: unknown;
  grupoModuloId?: unknown;
  pdfProvider?: unknown;
};

type DownloadRegistrosAcademicosInput = {
  tipoDocumento?: unknown;
  grupoModuloIds?: unknown;
  formato?: unknown;
};

type CertificadoTituloItemInput = {
  grupoModuloId?: unknown;
  moduloEstudianteId?: unknown;
};

type CertificadoTituloInput = {
  tipoDocumento?: unknown;
  items?: unknown;
  pdfProvider?: unknown;
};

type DownloadCertificadosTitulosInput = {
  tipoDocumento?: unknown;
  items?: unknown;
  formato?: unknown;
};

type ReporteSemestre = {
  id: number;
  titulo?: string | null;
  inicio?: string | null;
  fin?: string | null;
  fechaActa?: string | null;
  fechaCertificado?: string | null;
  fechaNomina?: string | null;
  director?: ReportePersonal | null;
  coordinador1?: ReportePersonal | null;
};

type ReportePersonal = {
  id?: number | null;
  displayName?: string | null;
  user?: {
    username?: string | null;
    nombre?: string | null;
    apellidoPaterno?: string | null;
    apellidoMaterno?: string | null;
  } | null;
};

type ReporteGrupoModuloOption = {
  id: number;
  transitabilidad?: boolean | null;
  numeroTransitabilidad?: number | null;
  nombre?: string | null;
  orden?: number | null;
  inicio?: string | null;
  fin?: string | null;
  grupoId: number;
  moduloId: number;
  grupo?: {
    id: number;
    nombreDisplay?: string | null;
    turnoNombre?: string | null;
    semestreId?: number | null;
    semestre?: { id: number; titulo?: string | null } | null;
    personal?: ReportePersonal | null;
    turno?: { nombre?: string | null } | null;
    horario?: { nombre?: string | null; diasSemana?: string | null } | null;
  } | null;
  modulo?: {
    id: number;
    orden?: number | null;
    titulo?: string | null;
    tituloComercial?: string | null;
    competencias?: Array<{ id: number; nombre: string; tipo: string }>;
    horas?: number | null;
    creditos?: number | null;
    duracionEfsrt?: number | null;
    creditosEfsrt?: number | null;
    plan?: {
      id?: number;
      planEstudio?: string | null;
      periodoVigencia?: { titulo?: string | null } | null;
      version?: { titulo?: string | null } | null;
      resolucionTipo?: string | null;
      nro?: string | null;
      anio?: number | null;
      genera?: string | null;
      carrera?: {
        id?: number | null;
        nombre?: string | null;
        titulo?: string | null;
        tituloComercial?: string | null;
        codigoLag?: number | null;
        nivel?: string | null;
        ciclo?: string | null;
        tipoCarrera?: { nombre?: string | null } | null;
        especialidad?: { titulo?: string | null; tituloComercial?: string | null } | null;
      } | null;
    } | null;
  } | null;
};

type ReporteUnidad = {
  id: number;
  nombre?: string | null;
  sigla?: string | null;
  duracion?: number | null;
  creditos?: number | null;
  competencia?: { id: number; nombre: string; tipo: string; orden?: number | null } | null;
};

type ReporteCapacidad = {
  id: number;
  descripcion?: string | null;
  sigla?: string | null;
  orden?: number | null;
  unidadDidacticaId?: number | null;
};

type ReporteEstudiante = {
  id: number;
  promedio?: number | null;
  puntaje?: number | null;
  matriculaId: number;
  moduloId: number;
  grupoId?: number | null;
  grupoModuloId?: number | null;
  matricula?: {
    id: number;
    codigoInscripcion?: string | null;
    archivado?: boolean | null;
    user?: {
      id: number;
      username?: string | null;
      nombre?: string | null;
      apellidos?: string | null;
      apellidoPaterno?: string | null;
      apellidoMaterno?: string | null;
      dni?: string | null;
      sexo?: string | null;
      fechaNacimiento?: string | null;
      avatar?: string | null;
    } | null;
  } | null;
};

type ReportePromedioUnidad = {
  promedio?: number | null;
  matriculaId: number;
  unidadDidacticaId?: number | null;
};

type ReportePromedioCapacidad = {
  promedio?: number | null;
  matriculaId: number;
  capacidadTerminalId?: number | null;
};

type ReporteEfsrt = {
  promedioFinal?: number | null;
  grupoModuloId: number;
  moduloEstudianteId: number;
};

type ReporteDetalleData = {
  grupoModulo: ReporteGrupoModuloOption | null;
  grupoModuloUnidadesDidacticas: Array<{ orden?: number | null; unidadDidacticaId: number }>;
  competenciaUnidadesDidacticas: Array<{ orden?: number | null; unidadDidacticaId: number; competenciaId: number; competenciaContinuacionId?: number | null; competencia: NonNullable<ReporteUnidad["competencia"]> }>;
  unidadesDidacticas: ReporteUnidad[];
  capacidadesTerminales: ReporteCapacidad[];
  indicadoresCapacidad: Array<{ id: number; orden?: number | null; capacidadTerminalId?: number | null }>;
  indicadorCapacidadEstudiantes: Array<{ matriculaId: number; indicadorCapacidadId: number; promedio?: number | null }>;
  modulosEstudiantesByGrupoModulo: ReporteEstudiante[];
  modulosEstudiantesLegacy: ReporteEstudiante[];
  unidadesDidacticasEstudiantes: ReportePromedioUnidad[];
  capacidadesTerminalesEstudiantes: ReportePromedioCapacidad[];
  efsrtPppEstudiantes: ReporteEfsrt[];
};

type ReporteDocumentoData = {
  grupoModulo: ReporteGrupoModuloOption;
  semestre: ReporteSemestre | null;
  unidades: ReporteUnidad[];
  capacidades: ReporteCapacidad[];
  estudiantes: ReporteEstudiante[];
  promediosUnidad: ReportePromedioUnidad[];
  promediosCapacidad: ReportePromedioCapacidad[];
  promediosEfsrt: ReporteEfsrt[];
  seccion: string;
  opcionOcupacional: boolean;
};

type SpreadsheetUpdate = {
  range: string;
  values: Array<Array<string | number>>;
};

type TemplateTokenReplacements = Record<string, string | number | null | undefined>;

type RegistroAcademicoDocumento = {
  id: number;
  tipoDocumento: string;
  grupoModuloId: number;
  pdfPath?: string | null;
  pdfUrl?: string | null;
  excelPath?: string | null;
  excelUrl?: string | null;
  generadoEn?: string | null;
};

type CertificadoTituloTipo = "certificado" | "titulo" | "diploma";
type CertificadoTituloDownloadTipo = CertificadoTituloTipo | "resolucion-expedito";

type CertificadoTituloDocumento = {
  id: number;
  tipoDocumento: string;
  codigoInstitucional?: string | null;
  registroTituloAsignado?: string | null;
  claveTituloPlan?: string | null;
  grupoModulo?: { modulo?: { planId?: number | null } | null } | null;
  moduloEstudiante?: { matricula?: { userId?: number | null } | null } | null;
  semestreCodigo?: string | null;
  grupoModuloId: number;
  moduloEstudianteId: number;
  pdfPath?: string | null;
  pdfUrl?: string | null;
  excelPath?: string | null;
  excelUrl?: string | null;
  generadoEn?: string | null;
};

type CertificadoRegistro = {
  id: number;
  codigoInstitucional: string;
  correlativo: number;
  codigoLag?: number | null;
  periodoNumero?: number | null;
  anio?: number | null;
  semestreId: number;
  estudianteId?: number | null;
  matriculaId: number;
  grupoModuloId: number;
  moduloEstudianteId: number;
  docenteId?: number | null;
  carreraId?: number | null;
  generadoEn?: string | null;
  creadoEn?: string | null;
  actualizadoEn?: string | null;
};

type CertificadoTituloRow = {
  id: string;
  grupoModuloId: number;
  moduloEstudianteId: number;
  matriculaId: number;
  semestreId: number | null;
  semestreTitulo: string | null;
  semestreCodigo: string;
  estudianteNombre: string;
  apellidoPaterno: string;
  dni: string;
  grupoModuloNombre: string;
  moduloNombre: string;
  programaPlanNombre?: string;
  semestreIds?: number[];
  grupoModuloIds?: number[];
  documentoKey?: string;
  promedioFinal: number | null;
  codigoInstitucional: string | null;
};

type ReportStudentOption = Pick<ReporteEstudiante, "id" | "matriculaId" | "matricula"> & {
  registros?: Array<{ grupoModuloId: number; codigoInstitucional: string }>;
};

type ReportStudentCandidate = {
  promedioFinal?: number | null;
  grupoModuloId: number;
  moduloEstudianteId: number;
  grupoModulo: ReporteGrupoModuloOption | null;
  moduloEstudiante: ReportStudentOption | null;
};

type SharedStringWriter = (value: string) => number;

type ReportPdfProvider = "office";

const FONT_XML_REGEX = /<font\b[^>]*\/>|<font\b[^>]*>[\s\S]*?<\/font>/gi;
const XF_XML_REGEX = /<xf\b[^>]*\/>|<xf\b[^>]*>[\s\S]*?<\/xf>/gi;

type ReportTemplate = {
  name: string;
  storageName: string;
  worksheetName?: string;
  hideOtherWorksheets?: boolean;
};

const execFileAsync = promisify(execFile);

const TEMPLATES = {
  actaOpcion: {
    name: "Acta - Opcion Ocupacional",
    storageName: "acta-opcion-ocupacional",
  },
  actaPrograma: {
    name: "Acta - Programa de Estudios",
    storageName: "acta-programa-estudios",
  },
  nominaPrograma: {
    name: "Nomina - Programa de Estudios",
    storageName: "nomina-programa-estudios",
    worksheetName: "nomina",
  },
  nominaOpcion: {
    name: "Nomina - Opcion Ocupacional",
    storageName: "nomina-opcion-ocupacional",
    worksheetName: "nomina",
  },
};

const CERTIFICATE_WORD_TEMPLATE = join(__dirname, "../../../assets/reportes/certificados-plan-estudio.docx");
const DIPLOMA_WORD_TEMPLATE = join(__dirname, "../../../assets/reportes/diploma-de-honor.docx");
const DIPLOMA_DOCUMENT_CHANGED = "El diploma cambió. Actualiza la lista y vuelve a intentarlo.";
const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const REPORTE_OPTIONS_QUERY = `
  query ReporteDocumentosOptions {
    semestres(limit: 200) {
      id
      titulo
      inicio
      fin
      fechaActa
      fechaCertificado
      fechaNomina
      archivado
    }
    grupoModulos(limit: 5000) {
      id
      transitabilidad
      numeroTransitabilidad
      nombre
      orden
      inicio
      fin
      grupoId
      moduloId
      grupo {
        id
        nombreDisplay
        turnoNombre
        semestreId
        semestre { id titulo }
        personal {
          id
          displayName
          user { username nombre apellidoPaterno apellidoMaterno }
        }
        turno { nombre }
        horario { nombre diasSemana }
      }
      modulo {
        id
        titulo
        tituloComercial
        competencias: competencias_on_modulo { id nombre tipo }
        horas
        creditos
        duracionEfsrt
        creditosEfsrt
        plan {
          planEstudio
          resolucionTipo
          nro
          anio
          genera
          carrera {
            id
            nombre
            titulo
            tituloComercial
            codigoLag
            nivel
            ciclo
            tipoCarrera { nombre }
            especialidad { titulo tituloComercial }
          }
        }
      }
    }
  }
`;

const REPORTE_DETALLE_QUERY = `
  query ReporteDocumentoDetalle($grupoModuloId: Int!, $grupoId: Int!, $moduloId: Int!, $semestreId: Int!) {
    grupoModulo(id: $grupoModuloId) {
      id
      transitabilidad
      numeroTransitabilidad
      nombre
      orden
      inicio
      fin
      grupoId
      moduloId
      grupo {
        id
        nombreDisplay
        turnoNombre
        semestreId
        semestre {
          id
          titulo
          inicio
          fin
          fechaActa
          fechaCertificado
          fechaNomina
          director {
            displayName
            user { username nombre apellidoPaterno apellidoMaterno }
          }
          coordinador1 {
            displayName
            user { username nombre apellidoPaterno apellidoMaterno }
          }
        }
        personal {
          id
          displayName
          user { username nombre apellidoPaterno apellidoMaterno }
        }
        turno { nombre }
        horario { nombre diasSemana }
      }
      modulo {
        id
        orden
        titulo
        tituloComercial
        competencias: competencias_on_modulo { id nombre tipo }
        horas
        creditos
        duracionEfsrt
        creditosEfsrt
        plan {
          id
          planEstudio
          resolucionTipo
          nro
          anio
          genera
          carrera {
            id
            nombre
            titulo
            tituloComercial
            codigoLag
            nivel
            ciclo
            tipoCarrera { nombre }
            especialidad { titulo tituloComercial }
          }
        }
      }
    }
    grupoModulos(limit: 5000) {
      id
      transitabilidad
      numeroTransitabilidad
      nombre
      orden
      grupoId
      moduloId
      grupo {
        id
        nombreDisplay
        turnoNombre
        semestreId
        personal {
          id
          displayName
          user { username nombre apellidoPaterno apellidoMaterno }
        }
        turno { nombre }
      }
    }
    grupoModuloUnidadesDidacticas(where: { grupoModuloId: { eq: $grupoModuloId } }, limit: 500) {
      orden
      unidadDidacticaId
    }
    competenciaUnidadesDidacticas(where: { _or: [
      { competencia: { moduloId: { eq: $moduloId } }, competenciaContinuacionId: { isNull: true } },
      { competenciaContinuacion: { planModulo: { moduloId: { eq: $moduloId } } } }
    ] }, limit: 500) {
      orden
      unidadDidacticaId
      competenciaId
      competenciaContinuacionId
      competencia { id nombre tipo moduloId orden }
    }
    unidadesDidacticas(limit: 50000) {
      id
      nombre
      sigla
      duracion
      creditos
    }
    capacidadesTerminales(limit: 50000) {
      id
      descripcion
      sigla
      orden
      unidadDidacticaId
    }
    modulosEstudiantesByGrupoModulo: modulosEstudiantes(where: { grupoModuloId: { eq: $grupoModuloId } }, limit: 1000) {
      id
      promedio
      puntaje
      matriculaId
      moduloId
      grupoId
      grupoModuloId
      matricula {
        id
        codigoInscripcion
        archivado
        user {
          id
          username
          nombre
          apellidos
          apellidoPaterno
          apellidoMaterno
          dni
          sexo
          fechaNacimiento
          avatar
        }
      }
    }
    modulosEstudiantesLegacy: modulosEstudiantes(where: { grupoId: { eq: $grupoId }, moduloId: { eq: $moduloId } }, limit: 1000) {
      id
      promedio
      puntaje
      matriculaId
      moduloId
      grupoId
      grupoModuloId
      matricula {
        id
        codigoInscripcion
        archivado
        user {
          id
          username
          nombre
          apellidos
          apellidoPaterno
          apellidoMaterno
          dni
          sexo
          fechaNacimiento
          avatar
        }
      }
    }
    unidadesDidacticasEstudiantes(limit: 200000) {
      promedio
      matriculaId
      unidadDidacticaId
    }
    indicadoresCapacidad(limit: 100000) { id orden capacidadTerminalId }
    indicadorCapacidadEstudiantes: indicadoresCapacidadEstudiantes(limit: 200000) { matriculaId indicadorCapacidadId promedio }
    capacidadesTerminalesEstudiantes(limit: 200000) {
      promedio
      matriculaId
      capacidadTerminalId
    }
    efsrtPppEstudiantes(where: { grupoModuloId: { eq: $grupoModuloId } }, limit: 2000) {
      promedioFinal
      grupoModuloId
      moduloEstudianteId
    }
    semestres(where: { id: { eq: $semestreId } }, limit: 1) {
      id
      titulo
      inicio
      fin
      fechaActa
      fechaCertificado
      fechaNomina
      director {
        displayName
        user { username nombre apellidoPaterno apellidoMaterno }
      }
      coordinador1 {
        displayName
        user { username nombre apellidoPaterno apellidoMaterno }
      }
    }
  }
`;

const LIST_REGISTROS_ACADEMICOS_DOCUMENTOS_QUERY = `
  query ListRegistrosAcademicosDocumentosManual {
    registroAcademicoDocumentos(limit: 10000) {
      id
      tipoDocumento
      grupoModuloId
      pdfPath
      pdfUrl
      excelPath
      excelUrl
      generadoEn
    }
  }
`;

const GET_REGISTRO_ACADEMICO_DOCUMENTO_QUERY = `
  query GetRegistroAcademicoDocumentoManual($tipoDocumento: String!, $grupoModuloId: Int!) {
    registroAcademicoDocumentos(where: { tipoDocumento: { eq: $tipoDocumento }, grupoModuloId: { eq: $grupoModuloId } }, limit: 1) {
      id
      tipoDocumento
      grupoModuloId
      pdfPath
      pdfUrl
      excelPath
      excelUrl
      generadoEn
    }
  }
`;

const INSERT_REGISTRO_ACADEMICO_DOCUMENTO_MUTATION = `
  mutation InsertRegistroAcademicoDocumento($data: RegistroAcademicoDocumento_Data! @allow(fields: "tipoDocumento grupoModuloId pdfPath pdfUrl excelPath excelUrl generadoEn")) {
    registroAcademicoDocumento_insert(data: $data)
  }
`;

const UPDATE_REGISTRO_ACADEMICO_DOCUMENTO_MUTATION = `
  mutation UpdateRegistroAcademicoDocumento($id: Int!, $data: RegistroAcademicoDocumento_Data! @allow(fields: "pdfPath pdfUrl excelPath excelUrl generadoEn")) {
    registroAcademicoDocumento_update(id: $id, data: $data)
  }
`;

const certificateOptionsQuery = () => `
  query CertificadosTitulosOptions($sinEfsrt: Boolean!, $titulo: Boolean!) {
    semestres(limit: 200) {
      id
      titulo
      inicio
      fin
      fechaActa
      fechaCertificado
      fechaNomina
      archivado
    }
    efsrtPppEstudiantes(limit: 20000) {
      promedioFinal
      grupoModuloId
      moduloEstudianteId
      grupoModulo { ...CertificateOptionGroup }
      moduloEstudiante {
        ...CertificateOptionStudent
        registros: certificados_on_moduloEstudiante { grupoModuloId codigoInstitucional }
      }
    }
    modulosEstudiantes(limit:20000) @include(if:$sinEfsrt) {
      ...CertificateOptionStudent
      registros: certificados_on_moduloEstudiante { grupoModuloId codigoInstitucional }
      grupoModuloId
      grupoModulo { ...CertificateOptionGroup }
    }
    certificadoTituloDocumentos(where: { tipoDocumento: { ne: "diploma" } }, limit: 20000) {
      id
      tipoDocumento
      codigoInstitucional
      registroTituloAsignado
      claveTituloPlan @include(if:$titulo)
      grupoModulo @include(if:$titulo) { modulo { planId } }
      moduloEstudiante @include(if:$titulo) { matricula { userId } }
      semestreCodigo
      grupoModuloId
      moduloEstudianteId
      pdfPath
      pdfUrl
      excelPath
      excelUrl
      generadoEn
    }
  }
  ${REPORT_GROUP_FRAGMENT}
  ${REPORT_STUDENT_FRAGMENT}
`;

const REPORT_GROUP_FRAGMENT = `
  fragment CertificateOptionGroup on GrupoModulo {
        id
        grupoId
        moduloId
        inicio
        fin
        transitabilidad
        numeroTransitabilidad
        nombre
        grupo {
          id
          nombreDisplay
          turnoNombre
          semestreId
          semestre { id titulo }
          personal {
            id
            displayName
            user { username nombre apellidoPaterno apellidoMaterno }
          }
          turno { nombre }
          horario { nombre diasSemana }
        }
        modulo {
          id
          titulo
          tituloComercial
          plan {
            id
            planEstudio
            periodoVigencia { titulo }
            version { titulo }
            carrera {
              id
              nombre
              titulo
              tituloComercial
              codigoLag
              tipoCarrera { nombre }
              especialidad { titulo tituloComercial }
            }
          }
        }
  }
`;

const REPORT_STUDENT_FRAGMENT = `
  fragment CertificateOptionStudent on ModuloEstudiante {
        id
        matriculaId
        matricula {
          id
          archivado
          codigoInscripcion
          user {
            id
            username
            nombre
            apellidos
            apellidoPaterno
            apellidoMaterno
            dni
          }
        }
  }
`;

const GET_CERTIFICADO_TITULO_DOCUMENTO_QUERY = `
  query GetCertificadoTituloDocumentoManual($tipoDocumento: String!, $grupoModuloId: Int!, $moduloEstudianteId: Int!) {
    certificadoTituloDocumentos(
      where: {
        tipoDocumento: { eq: $tipoDocumento },
        grupoModuloId: { eq: $grupoModuloId },
        moduloEstudianteId: { eq: $moduloEstudianteId }
      },
      limit: 1
    ) {
      id
      tipoDocumento
      semestreCodigo
      grupoModuloId
      moduloEstudianteId
      pdfPath
      pdfUrl
      excelPath
      excelUrl
      generadoEn
    }
  }
`;

const LIST_CERTIFICADO_TITULO_DOCUMENTOS_QUERY = `
  query ListCertificadoTituloDocumentosManual($tipoDocumento: String!) {
    certificadoTituloDocumentos(where: { tipoDocumento: { eq: $tipoDocumento } }, limit: 20000) {
      id
      tipoDocumento
      semestreCodigo
      grupoModuloId
      moduloEstudianteId
      pdfPath
      pdfUrl
      excelPath
      excelUrl
      generadoEn
    }
  }
`;

const KEEP_CERTIFICATE_REGISTRY = `
    certificado_updateMany(where: {
      id: { eq: $certificadoId }, codigoInstitucional: { eq: $codigoInstitucional }
    }, data: { actualizadoEn: $now })
      @check(expr: "this == 1", message: "${CERTIFICATE_DOCUMENT_CHANGED}")
`;

const INSERT_CERTIFICADO_TITULO_DOCUMENTO_MUTATION = `
  mutation InsertCertificadoTituloDocumento(
    $certificadoId: Int!, $codigoInstitucional: String!, $now: Timestamp!,
    $data: CertificadoTituloDocumento_Data! @allow(fields: "tipoDocumento semestreCodigo grupoModuloId moduloEstudianteId pdfPath pdfUrl excelPath excelUrl generadoEn")
  ) @transaction {
    ${KEEP_CERTIFICATE_REGISTRY}
    certificadoTituloDocumento_insert(data: $data)
  }
`;

const UPDATE_CERTIFICADO_TITULO_DOCUMENTO_MUTATION = `
  mutation UpdateCertificadoTituloDocumento(
    $certificadoId: Int!, $codigoInstitucional: String!, $now: Timestamp!, $id: Int!, $previousPdf: String, $previousEditable: String,
    $data: CertificadoTituloDocumento_Data! @allow(fields: "semestreCodigo pdfPath pdfUrl excelPath excelUrl generadoEn")
  ) @transaction {
    ${KEEP_CERTIFICATE_REGISTRY}
    certificadoTituloDocumento_updateMany(where: {
      id: { eq: $id }, pdfPath: { eq: $previousPdf }, excelPath: { eq: $previousEditable }
    }, data: $data) @check(expr: "this == 1", message: "${CERTIFICATE_DOCUMENT_CHANGED}")
  }
`;

const GET_CERTIFICADO_REGISTRO_QUERY = `
  query GetCertificadoRegistroManual($grupoModuloId: Int!, $moduloEstudianteId: Int!) {
    certificados(
      where: {
        grupoModuloId: { eq: $grupoModuloId },
        moduloEstudianteId: { eq: $moduloEstudianteId }
      },
      limit: 1
    ) {
      id
      codigoInstitucional
      correlativo
      codigoLag
      periodoNumero
      anio
      semestreId
      estudianteId
      matriculaId
      grupoModuloId
      moduloEstudianteId
      docenteId
      carreraId
      generadoEn
      creadoEn
      actualizadoEn
    }
  }
`;

const GET_BOOLEAN_APP_SETTING_QUERY = `
  query GetBooleanAppSettingManual($settingKey: String!) {
    appSettings(where: { settingKey: { eq: $settingKey } }, limit: 1) {
      boolValue
    }
  }
`;

function toNumber(value: unknown, fallback = 0) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function normalizeText(value: unknown) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function usesOpcionOcupacionalRules(value: unknown) {
  const normalized = normalizeText(value);
  return normalized.includes("opcion ocupacional") || normalized.includes("modulo ocupacional");
}

function averageGrades(values: Array<number | null | undefined>) {
  const valid = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (valid.length === 0 || valid.length !== values.length) return null;
  return Math.round(valid.reduce((sum, value) => sum + value, 0) / valid.length);
}

function sumGrades(values: Array<number | null | undefined>) {
  const valid = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (valid.length === 0) return null;
  return Math.round(valid.reduce((total, value) => total + value, 0) * 100) / 100;
}

function cleanText(value: unknown) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function upperText(value: unknown) {
  return cleanText(value).toLocaleUpperCase("es-PE");
}

async function getBooleanAppSetting(settingKey: string, defaultValue = false) {
  try {
    const response = await dataConnect.executeGraphql<
      { appSettings: Array<{ boolValue?: boolean | null }> },
      { settingKey: string }
    >(
      GET_BOOLEAN_APP_SETTING_QUERY,
      { variables: { settingKey } },
    );
    const value = response.data.appSettings?.[0]?.boolValue;
    return typeof value === "boolean" ? value : defaultValue;
  } catch (error) {
    console.warn("No se pudo leer una configuracion de la app.", {
      settingKey,
      message: String((error as { message?: string } | null)?.message || error),
    });
    return defaultValue;
  }
}

function toTitleCase(value: string | null | undefined) {
  return cleanText(value)
    .toLocaleLowerCase("es-PE")
    .replace(/(^|[^\p{L}\p{N}])(\p{L})/gu, (match, prefix: string, letter: string) =>
      `${prefix}${letter.toLocaleUpperCase("es-PE")}`,
    );
}

function getPersonalName(personal?: ReportePersonal | null) {
  const user = personal?.user;
  const userFullName = [user?.nombre, user?.apellidoPaterno, user?.apellidoMaterno]
    .map((value) => cleanText(value))
    .filter(Boolean)
    .join(" ");
  return cleanText(
    userFullName
      || user?.username
      || personal?.displayName
      || "",
  );
}

function getStudentName(student: ReporteEstudiante) {
  const user = student.matricula?.user;
  const apellidos = [user?.apellidoPaterno, user?.apellidoMaterno].filter(Boolean).join(" ");
  const nombres = cleanText(user?.nombre || user?.apellidos || user?.username || "");
  if (apellidos && nombres) return `${cleanText(apellidos).toLocaleUpperCase("es-PE")}, ${toTitleCase(nombres)}`;
  if (apellidos) return cleanText(apellidos).toLocaleUpperCase("es-PE");
  if (nombres) return toTitleCase(nombres);
  return `Matricula ${student.matriculaId}`;
}

function getUserDisplayName(user?: {
  username?: string | null;
  nombre?: string | null;
  apellidos?: string | null;
  apellidoPaterno?: string | null;
  apellidoMaterno?: string | null;
} | null) {
  const apellidos = [user?.apellidoPaterno, user?.apellidoMaterno].filter(Boolean).join(" ");
  const nombres = cleanText(user?.nombre || user?.apellidos || user?.username || "");
  if (apellidos && nombres) return `${cleanText(apellidos).toLocaleUpperCase("es-PE")}, ${toTitleCase(nombres)}`;
  if (apellidos) return cleanText(apellidos).toLocaleUpperCase("es-PE");
  if (nombres) return toTitleCase(nombres);
  return "";
}

function semestreCodigo(value?: string | null) {
  const text = cleanText(value);
  return text.length > 4 ? text.slice(-4) : text;
}

const ROMAN_DIGIT_SUFFIX: Record<string, string> = {
  "1": "I",
  "2": "II",
  "3": "III",
  "4": "IV",
  "5": "V",
  "6": "VI",
  "7": "VII",
  "8": "VIII",
  "9": "IX",
};

function semestreTitulo(data: ReporteDocumentoData) {
  return cleanText(data.semestre?.titulo || data.grupoModulo.grupo?.semestre?.titulo || "");
}

function semestreConSufijoRomano(value?: string | null) {
  const text = cleanText(value);
  const match = text.match(/(\d)\s*$/);
  if (!match) return text;
  const roman = ROMAN_DIGIT_SUFFIX[match[1]];
  return roman ? `${text.slice(0, match.index)}${roman}` : text;
}

function semestreUltimoDigitoRomano(value?: string | null) {
  const match = cleanText(value).match(/(\d)\s*$/);
  if (!match) return "";
  return ROMAN_DIGIT_SUFFIX[match[1]] ?? match[1];
}

function grupoModuloDisplayName(grupoModulo: ReporteGrupoModuloOption) {
  return cleanText(nombreGrupoDocumento(grupoModulo.nombre) || getModuloDisplayName(grupoModulo) || `Grupo-modulo ${grupoModulo.id}`);
}

function registroAcademicoFileName(tipoDocumento: ReportDocumentType, data: ReporteDocumentoData) {
  const nombre = cleanText([semestreTitulo(data).slice(-4), grupoModuloDisplayName(data.grupoModulo)].filter(Boolean).join(" ")
    .replace(/_/g, " ")
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, " "))
    .replace(/[. ]+$/, "");
  return `${tipoDocumento === "acta" ? "Acta" : "Nomina"}-${nombre}`;
}

function certificadoGrupoModuloLabel(grupoModulo: ReporteGrupoModuloOption) {
  const codigo = semestreCodigo(grupoModulo.grupo?.semestre?.titulo);
  return cleanText([codigo, grupoModuloDisplayName(grupoModulo)].filter(Boolean).join(" "));
}

function certificadoFileName(data: ReporteDocumentoData, student: ReporteEstudiante) {
  const group = [semestreCodigo(semestreTitulo(data)), grupoModuloDisplayName(data.grupoModulo)].filter(Boolean).join(" ");
  return cleanText(`certificado ${group} - ${getStudentName(student)}`.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, " "))
    .replace(/[. ]+$/, "");
}

function certificadoSheetName(value: { apellidoPaterno?: string | null; dni?: string | null }, used: Set<string>) {
  const apellido = cleanText(value.apellidoPaterno || "Estudiante").split(/\s+/)[0] || "Estudiante";
  const dni = cleanText(value.dni);
  const baseRaw = [apellido, dni].filter(Boolean).join("-");
  const base = baseRaw
    .replace(/[:\\/?*[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31) || "Estudiante";
  let name = base;
  let index = 2;
  while (used.has(name.toLocaleLowerCase("es-PE"))) {
    const suffix = `${index}`;
    const prefix = apellido.slice(0, Math.max(1, 31 - suffix.length - (dni ? dni.length + 1 : 0)));
    name = [prefix ? `${prefix}${suffix}` : `Estudiante${suffix}`, dni].filter(Boolean).join("-").slice(0, 31);
    index += 1;
  }
  used.add(name.toLocaleLowerCase("es-PE"));
  return name;
}

function getModuloName(grupoModulo: ReporteGrupoModuloOption) {
  return cleanText(grupoModulo.nombre || grupoModulo.modulo?.titulo || grupoModulo.modulo?.tituloComercial || "");
}

function getModuloTitle(grupoModulo: ReporteGrupoModuloOption) {
  return grupoModulo.modulo?.titulo || grupoModulo.modulo?.tituloComercial || nombreGrupoDocumento(grupoModulo.nombre);
}

function getModuloDisplayName(grupoModulo: ReporteGrupoModuloOption) {
  return nombreConTransitabilidad(cleanText(getModuloTitle(grupoModulo)), grupoModulo.transitabilidad, grupoModulo.numeroTransitabilidad);
}

function getModuloDocumentName(grupoModulo: ReporteGrupoModuloOption, uppercase = false) {
  const titulo = nombreSinMarcaTransitabilidad(getModuloTitle(grupoModulo));
  return uppercase ? titulo.toLocaleUpperCase("es-PE") : titulo;
}

function getTurnoDocumentName(grupoModulo: ReporteGrupoModuloOption) {
  return nombreTurnoDocumento(grupoModulo.grupo?.turno?.nombre) || nombreTurnoDocumento(grupoModulo.grupo?.turnoNombre);
}

function getCarreraName(grupoModulo: ReporteGrupoModuloOption) {
  const carrera = grupoModulo.modulo?.plan?.carrera;
  return nombreSinMarcaTransitabilidad(carrera?.nombre || carrera?.titulo || carrera?.tituloComercial || carrera?.especialidad?.tituloComercial || carrera?.especialidad?.titulo);
}

function getDateValue(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function getCalendarDateParts(value: string | null | undefined) {
  return getDateOnlyParts(toDateOnlyInputValue(value));
}

function formatDate(value: string | null | undefined) {
  const calendarDate = getCalendarDateParts(value);
  if (calendarDate) {
    return new Intl.DateTimeFormat("es-PE").format(
      new Date(calendarDate.year, calendarDate.month - 1, calendarDate.day),
    );
  }
  const date = getDateValue(value);
  return date ? date.toLocaleDateString("es-PE", { timeZone: "America/Lima" }) : "";
}

function formatMonthName(value: string | null | undefined) {
  const calendarDate = getCalendarDateParts(value);
  return calendarDate ? MONTH_NAMES_ES_PE[calendarDate.month - 1] ?? "" : "";
}

function formatCertificateModuleDate(value: string | null | undefined, includeYear: boolean) {
  const date = getCalendarDateParts(value);
  if (!date) return "";
  const month = MONTH_NAMES_ES_PE[date.month - 1];
  return includeYear ? `${date.day} de ${month} de ${date.year}` : `${date.day} ${month}`;
}

function getReportYear(data: ReporteDocumentoData) {
  const inicio = getCalendarDateParts(data.grupoModulo.inicio || data.semestre?.inicio);
  if (inicio) return String(inicio.year);
  const semestreYear = semestreTitulo(data).match(/\b(19|20)\d{2}\b/)?.[0];
  return semestreYear ?? "";
}

function getCertificadoSemestreParts(data: ReporteDocumentoData) {
  const title = semestreTitulo(data);
  const compactTitle = cleanText(title);
  const titleMatch = compactTitle.match(/\b((?:19|20)?\d{2})\D+(\d)\b/);
  const periodMatch = compactTitle.match(/(\d)\D*$/);
  const fourDigitYear = compactTitle.match(/\b(19|20)\d{2}\b/)?.[0];
  const rawYear = fourDigitYear || titleMatch?.[1] || "";
  const parsedYear = Number(rawYear);
  const anio = rawYear.length === 2
    ? 2000 + parsedYear
    : parsedYear;
  const periodoNumero = Number(titleMatch?.[2] || periodMatch?.[1] || 0);
  const inicio = getCalendarDateParts(data.semestre?.inicio || data.grupoModulo.inicio);
  return {
    anio: Number.isFinite(anio) && anio > 0 ? anio : inicio?.year ?? null,
    periodoNumero: Number.isFinite(periodoNumero) && periodoNumero > 0 ? periodoNumero : null,
  };
}

function getCertificadoCodigoLag(data: ReporteDocumentoData) {
  const codigoLag = Number(data.grupoModulo.modulo?.plan?.carrera?.codigoLag);
  return Number.isInteger(codigoLag) && codigoLag > 0 ? codigoLag : null;
}

function formatCodigoInstitucionalCertificado(input: {
  correlativo: number;
  codigoLag: number;
  numeroModulo: number;
  anio: number;
}) {
  return `${String(input.correlativo).padStart(4, "0")}-${input.codigoLag}CM${input.numeroModulo}-${input.anio}`;
}

function getCivilDatePartsFromValue(value: string | Date | null | undefined) {
  const calendarDate = typeof value === "string" ? getCalendarDateParts(value) : null;
  if (calendarDate) return calendarDate;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return getDateOnlyParts(dayInAppTimeZone(value));
  }
  return null;
}

const MONTH_NAMES_ES_PE = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

function formatDateLong(value: string | Date | null | undefined = new Date()) {
  const date = getCivilDatePartsFromValue(value);
  if (date) {
    return `${date.day} de ${MONTH_NAMES_ES_PE[date.month - 1] ?? ""} del ${date.year}`;
  }
  return new Date().toLocaleDateString("es-PE", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "America/Lima",
  }).replace(" de ", " de ").replace(/ de (\d{4})$/, " del $1");
}

function getDocumentDateLong(data: ReporteDocumentoData, type: "acta" | "certificado" | "nomina") {
  if (type === "certificado") {
    const issueDate = toDateOnlyInputValue(data.semestre?.fechaCertificado ?? data.semestre?.fin);
    return issueDate ? formatDateLong(issueDate) : "";
  }
  const configuredDate = type === "acta"
    ? data.semestre?.fechaActa
    : data.semestre?.fechaNomina;
  return formatDateLong(configuredDate);
}

function calculateAge(dateValue?: string | null, at = new Date()) {
  const age = ageInAppTimeZone(dateValue, at);
  return age !== null && age < 130 ? age : "";
}

function normalizeSex(value?: string | null) {
  const text = cleanText(value).toLocaleUpperCase("es-PE");
  if (!text) return "";
  if (text.startsWith("M")) return "M";
  if (text.startsWith("F")) return "F";
  return text.slice(0, 1);
}

function studentSex(student: ReporteEstudiante) {
  return normalizeSex(student.matricula?.user?.sexo);
}

function formatGrade(value: number | null | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  return Math.round(value);
}

function formatHoras(value: unknown) {
  const text = cleanText(value);
  if (!text) return "";
  return normalizeText(text).includes("hora") ? text : `${text} horas`;
}

function formatPlanResolucion(plan?: {
  resolucionTipo?: string | null;
  nro?: string | null;
  anio?: number | null;
  genera?: string | null;
} | null) {
  if (!plan) return "";
  return [
    cleanText(plan.resolucionTipo),
    cleanText(plan.nro),
    plan.anio != null ? String(plan.anio) : "",
    cleanText(plan.genera),
  ].filter(Boolean).join("_");
}

function formatDocumentoResolucion(plan?: {
  resolucionTipo?: string | null;
  nro?: string | null;
  anio?: number | null;
} | null) {
  if (!plan) return "";
  const tipo = cleanText(plan.resolucionTipo);
  const nro = cleanText(plan.nro);
  const anio = plan.anio != null ? String(plan.anio) : "";
  if (!nro && !anio) return tipo;

  const numero = nro && anio && !new RegExp(`-${anio}$`).test(nro)
    ? `${nro}-${anio}`
    : nro || anio;
  return [tipo, "N°", numero].filter(Boolean).join(" ");
}

function formatActaOpcionResolucion(value: unknown) {
  const text = cleanText(value);
  if (!text) return "";
  const parts = text.split("_");
  if (parts.length === 1) return text;
  if (parts.length === 2) return `${parts[0]} N° ${parts[1]}`.trim();
  return `${parts[0]} N° ${parts[1]}-${parts[2]}`.trim();
}

function getCondition(promedio: number | null | undefined) {
  if (typeof promedio !== "number" || !Number.isFinite(promedio)) return "";
  return promedio >= 13 ? "A" : "D";
}

function hasFiniteGrade(values: Array<number | null | undefined>) {
  return values.some((value) => typeof value === "number" && Number.isFinite(value));
}

function countGradeResults(values: Array<number | null | undefined>) {
  let approved = 0;
  let disapproved = 0;
  for (const value of values) {
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (value >= 13) approved += 1;
    else disapproved += 1;
  }
  return { approved, disapproved };
}

function getAcademicOrder(item: { id: number; orden?: number | null }) {
  return item.orden ?? item.id;
}

function mergeReporteEstudiantesForGrupoModulo(
  grupoModuloId: number,
  primary: ReporteEstudiante[] = [],
  legacy: ReporteEstudiante[] = [],
) {
  const byId = new Map<number, ReporteEstudiante>();
  for (const item of primary) {
    byId.set(item.id, item);
  }
  for (const item of legacy) {
    if (byId.has(item.id)) continue;
    if (item.grupoModuloId && item.grupoModuloId !== grupoModuloId) continue;
    byId.set(item.id, item);
  }
  return Array.from(byId.values());
}

function turnoRank(value: string | null | undefined) {
  const normalized = normalizeText(value);
  if (normalized.includes("manana") || normalized.includes("mañana")) return 1;
  if (normalized.includes("tarde")) return 2;
  if (normalized.includes("noche")) return 3;
  return 9;
}

function computeSection(item: ReporteGrupoModuloOption, allItems: ReporteGrupoModuloOption[]) {
  const semestreId = item.grupo?.semestreId;
  const uniqueGroups = new Map<number, ReporteGrupoModuloOption>();
  for (const candidate of allItems) {
    if (candidate.grupo?.semestreId !== semestreId || candidate.moduloId !== item.moduloId) continue;
    if (!uniqueGroups.has(candidate.grupoId)) uniqueGroups.set(candidate.grupoId, candidate);
  }
  if (uniqueGroups.size <= 1) return "Unica";
  const ordered = Array.from(uniqueGroups.values()).sort((a, b) =>
    turnoRank(a.grupo?.turno?.nombre || a.grupo?.turnoNombre) - turnoRank(b.grupo?.turno?.nombre || b.grupo?.turnoNombre)
    || cleanText(a.grupo?.nombreDisplay).localeCompare(cleanText(b.grupo?.nombreDisplay), "es", { numeric: true })
    || a.grupoId - b.grupoId,
  );
  const index = Math.max(0, ordered.findIndex((candidate) => candidate.grupoId === item.grupoId));
  return String.fromCharCode("A".charCodeAt(0) + index);
}

function storageUrl(bucketName: string, path: string, token: string) {
  const emulatorHost = String(process.env.FIREBASE_STORAGE_EMULATOR_HOST || "").trim();
  if (emulatorHost) {
    const normalizedHost = emulatorHost.startsWith("http://") || emulatorHost.startsWith("https://")
      ? emulatorHost
      : `http://${emulatorHost}`;
    return `${normalizedHost}/v0/b/${bucketName}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
  }
  return `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
}

async function uploadBuffer(
  path: string,
  buffer: Buffer,
  contentType: string,
  fileName?: string,
  disposition: "inline" | "attachment" = "inline",
) {
  const token = randomUUID();
  const bucket = getStorage().bucket();
  const asciiName = fileName?.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]|["\\]/g, "-");
  const encodedName = fileName && encodeURIComponent(fileName).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  await bucket.file(path).save(buffer, {
    contentType,
    metadata: {
      ...(fileName ? { contentDisposition: `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodedName}` } : {}),
      metadata: { firebaseStorageDownloadTokens: token },
    },
  });
  return {
    path,
    url: storageUrl(bucket.name, path, token),
    contentType,
  };
}

async function downloadStorageBuffer(path: string) {
  const [buffer] = await getStorage().bucket().file(path).download();
  return buffer;
}

async function listRegistrosAcademicosDocumentos() {
  const response = await dataConnect.executeGraphql<{
    registroAcademicoDocumentos: RegistroAcademicoDocumento[];
  }, Record<string, never>>(LIST_REGISTROS_ACADEMICOS_DOCUMENTOS_QUERY);
  return response.data.registroAcademicoDocumentos ?? [];
}

async function upsertRegistroAcademicoDocumento(input: {
  tipoDocumento: ReportDocumentType;
  grupoModuloId: number;
  pdf: { path: string; url: string };
  excel: { path: string; url: string };
  generadoEn: string;
}) {
  const existing = await dataConnect.executeGraphql<{
    registroAcademicoDocumentos: RegistroAcademicoDocumento[];
  }, { tipoDocumento: string; grupoModuloId: number }>(
    GET_REGISTRO_ACADEMICO_DOCUMENTO_QUERY,
    { variables: { tipoDocumento: input.tipoDocumento, grupoModuloId: input.grupoModuloId } },
  );
  const current = existing.data.registroAcademicoDocumentos?.[0] ?? null;
  const data = {
    pdfPath: input.pdf.path,
    pdfUrl: input.pdf.url,
    excelPath: input.excel.path,
    excelUrl: input.excel.url,
    generadoEn: input.generadoEn,
  };

  if (current?.id) {
    await dataConnect.executeGraphql<
      { registroAcademicoDocumento_update: unknown },
      { id: number; data: typeof data }
    >(
      UPDATE_REGISTRO_ACADEMICO_DOCUMENTO_MUTATION,
      { variables: { id: current.id, data } },
    );
    return { ...current, ...data } satisfies RegistroAcademicoDocumento;
  }

  const insertData = {
    tipoDocumento: input.tipoDocumento,
    grupoModuloId: input.grupoModuloId,
    ...data,
  };
  const inserted = await dataConnect.executeGraphql<
    { registroAcademicoDocumento_insert: unknown },
    { data: typeof insertData }
  >(
    INSERT_REGISTRO_ACADEMICO_DOCUMENTO_MUTATION,
    { variables: { data: insertData } },
  );
  return {
    id: Number((inserted.data.registroAcademicoDocumento_insert as { id?: number } | null)?.id ?? 0),
    ...insertData,
  } satisfies RegistroAcademicoDocumento;
}

async function findCertificadoTituloDocumento(
  grupoModuloId: number,
  moduloEstudianteId: number,
  tipoDocumento: CertificadoTituloTipo = "certificado",
) {
  const existing = await dataConnect.executeGraphql<{
    certificadoTituloDocumentos: CertificadoTituloDocumento[];
  }, { tipoDocumento: string; grupoModuloId: number; moduloEstudianteId: number }>(
    GET_CERTIFICADO_TITULO_DOCUMENTO_QUERY,
    {
      variables: {
        tipoDocumento,
        grupoModuloId,
        moduloEstudianteId,
      },
    },
  );
  return existing.data.certificadoTituloDocumentos?.[0] ?? null;
}

async function upsertCertificadoTituloDocumento(input: {
  certificadoId: number;
  codigoInstitucional: string;
  tipoDocumento: CertificadoTituloTipo;
  semestreCodigo: string;
  grupoModuloId: number;
  moduloEstudianteId: number;
  pdf: { path: string; url: string };
  editable: { path: string; url: string };
  generadoEn: string;
}, current: CertificadoTituloDocumento | null) {
  const data = {
    semestreCodigo: input.semestreCodigo,
    pdfPath: input.pdf.path,
    pdfUrl: input.pdf.url,
    // These existing columns also hold the editable Word file for new certificates.
    excelPath: input.editable.path,
    excelUrl: input.editable.url,
    generadoEn: input.generadoEn,
  };

  const guard = { certificadoId: input.certificadoId, codigoInstitucional: input.codigoInstitucional, now: input.generadoEn };
  if (current?.id) {
    await dataConnect.executeGraphql(UPDATE_CERTIFICADO_TITULO_DOCUMENTO_MUTATION, { variables: {
      ...guard, id: current.id, data, previousPdf: current.pdfPath ?? null, previousEditable: current.excelPath ?? null,
    } });
    return { ...current, ...data } satisfies CertificadoTituloDocumento;
  }

  const insertData = {
    tipoDocumento: input.tipoDocumento,
    grupoModuloId: input.grupoModuloId,
    moduloEstudianteId: input.moduloEstudianteId,
    ...data,
  };
  const inserted = await dataConnect.executeGraphql<
    { certificadoTituloDocumento_insert: unknown },
    typeof guard & { data: typeof insertData }
  >(
    INSERT_CERTIFICADO_TITULO_DOCUMENTO_MUTATION,
    { variables: { ...guard, data: insertData } },
  );
  return {
    id: getIdFromKeyOutput(inserted.data.certificadoTituloDocumento_insert) ?? 0,
    ...insertData,
  } satisfies CertificadoTituloDocumento;
}

async function deleteCertificateFiles(paths: Array<string | null | undefined>) {
  let pending = Array.from(new Set(paths.filter((path): path is string => Boolean(path))));
  const bucket = getStorage().bucket();
  for (let attempt = 0; pending.length && attempt < 2; attempt++) {
    const results = await Promise.allSettled(pending.map(path => bucket.file(path).delete({ ignoreNotFound: true })));
    pending = pending.filter((_path, index) => results[index].status === "rejected");
  }
  if (pending.length) console.warn("No se pudieron retirar archivos de certificados.", { paths: pending });
  return pending.length === 0;
}

async function findCertificadoRegistro(grupoModuloId: number, moduloEstudianteId: number) {
  const response = await dataConnect.executeGraphql<{
    certificados: CertificadoRegistro[];
  }, { grupoModuloId: number; moduloEstudianteId: number }>(
    GET_CERTIFICADO_REGISTRO_QUERY,
    { variables: { grupoModuloId, moduloEstudianteId } },
  );
  return response.data.certificados?.[0] ?? null;
}

async function ensureCertificadoRegistro(data: ReporteDocumentoData, student: ReporteEstudiante, generadoEn: string) {
  const grupoModuloId = data.grupoModulo.id;
  const moduloEstudianteId = student.id;
  const existing = await findCertificadoRegistro(grupoModuloId, moduloEstudianteId);
  if (existing) return existing;

  const semestreId = data.semestre?.id ?? data.grupoModulo.grupo?.semestreId ?? null;
  const matriculaId = student.matriculaId;
  const estudianteId = student.matricula?.user?.id ?? null;
  const docenteId = data.grupoModulo.grupo?.personal?.id ?? null;
  const carreraId = data.grupoModulo.modulo?.plan?.carrera?.id ?? null;
  const codigoLag = getCertificadoCodigoLag(data);
  const numeroModulo = data.grupoModulo.modulo?.orden;
  const { periodoNumero, anio } = getCertificadoSemestreParts(data);

  if (!semestreId) {
    throw new https.HttpsError("failed-precondition", "El grupo-modulo no tiene semestre para generar el codigo institucional.");
  }
  if (!codigoLag) {
    throw new https.HttpsError("failed-precondition", "La carrera no tiene codigo LAG configurado.");
  }
  if (!numeroModulo || !Number.isInteger(numeroModulo) || numeroModulo < 1) {
    throw new https.HttpsError("failed-precondition", "El módulo no tiene un número de orden válido en el programa de estudios.");
  }
  if (!periodoNumero || !anio) {
    throw new https.HttpsError("failed-precondition", "No se pudo determinar el periodo y anio del semestre.");
  }

  for (let attempt = 0; attempt < CERTIFICATE_SEQUENCE_ATTEMPTS; attempt++) {
    const sequence = await readCertificateSequence();
    const correlativo = certificateNumberToIssue(sequence);
    const insertData = {
      codigoInstitucional: formatCodigoInstitucionalCertificado({ correlativo, codigoLag, numeroModulo, anio }),
      correlativo,
      codigoLag,
      periodoNumero,
      anio,
      semestreId,
      estudianteId,
      matriculaId,
      grupoModuloId,
      moduloEstudianteId,
      docenteId,
      carreraId,
      generadoEn,
      creadoEn: generadoEn,
      actualizadoEn: generadoEn,
    };

    try {
      return await insertCertificateWithSequence(sequence, insertData);
    } catch (error) {
      if (!isCertificateSequenceConflict(error)) throw error;
      const concurrentlyCreated = await findCertificadoRegistro(grupoModuloId, moduloEstudianteId);
      if (concurrentlyCreated) return concurrentlyCreated;
    }
  }

  throw new https.HttpsError("aborted", "El consecutivo cambió mientras se generaba el certificado. Vuelve a intentarlo.");
}

function templateStoragePath(template: ReportTemplate) {
  return `documentos/${template.storageName}.xlsx`;
}

async function ensureTemplateInStorage(template: ReportTemplate) {
  const path = templateStoragePath(template);
  const file = getStorage().bucket().file(path);
  const [exists] = await file.exists();
  if (exists) {
    const [buffer] = await file.download();
    return { path, buffer };
  }

  throw new https.HttpsError(
    "failed-precondition",
    `No se encontro la plantilla ${path} en Storage. Sube el archivo Excel antes de generar reportes.`,
  );
}

async function ensureAllTemplatesInStorage() {
  await Promise.all([
    ensureTemplateInStorage(TEMPLATES.actaOpcion),
    ensureTemplateInStorage(TEMPLATES.actaPrograma),
    ensureTemplateInStorage(TEMPLATES.nominaPrograma),
    ensureTemplateInStorage(TEMPLATES.nominaOpcion),
  ]);
}

function quoteSheetName(sheetName: string) {
  return `'${sheetName.replace(/'/g, "''")}'`;
}

function cellRange(sheetName: string, cell: string) {
  return `${quoteSheetName(sheetName)}!${cell}`;
}

function addCell(updates: SpreadsheetUpdate[], sheetName: string, cell: string, value: string | number | null | undefined) {
  updates.push({
    range: cellRange(sheetName, cell),
    values: [[value === null || value === undefined ? "" : value]],
  });
}

function xmlEscape(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function replaceTemplateTokens(xml: string, tokens: TemplateTokenReplacements) {
  let nextXml = xml;
  for (const [token, value] of Object.entries(tokens)) {
    if (!token) continue;
    nextXml = nextXml.split(token).join(xmlEscape(value === null || value === undefined ? "" : String(value)));
  }
  return nextXml;
}

async function replaceTemplateTokensInWorkbook(zip: JSZip, tokens: TemplateTokenReplacements) {
  const entries = Object.entries(tokens).filter(([token]) => token);
  if (entries.length === 0) return;
  const replacements = Object.fromEntries(entries);
  const xmlFiles = Object.keys(zip.files).filter((path) =>
    path === "xl/sharedStrings.xml" || /^xl\/worksheets\/sheet\d+\.xml$/i.test(path),
  );

  await Promise.all(
    xmlFiles.map(async (path) => {
      const file = zip.file(path);
      const xml = await file?.async("string");
      if (!file || !xml) return;
      const nextXml = replaceTemplateTokens(xml, replacements);
      if (nextXml !== xml) zip.file(path, nextXml);
    }),
  );
}

function columnIndex(column: string) {
  return column
    .toUpperCase()
    .split("")
    .reduce((total, char) => total * 26 + char.charCodeAt(0) - 64, 0);
}

function cellParts(ref: string) {
  const match = /^([A-Z]+)(\d+)$/i.exec(ref);
  if (!match) throw new Error(`Referencia de celda invalida: ${ref}`);
  return { column: match[1].toUpperCase(), row: Number(match[2]) };
}

const cellXmlRegex = /<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/gi;

function cellRefFromCellXml(cellXml: string) {
  const tag = cellXml.match(/^<c\b[^>]*>/i)?.[0] ?? "";
  return parseAttributes(tag).get("r") ?? "";
}

function cellAttributesWithoutValueAttrs(cellXml: string, ref: string) {
  const tag = cellXml.match(/^<c\b[^>]*>/i)?.[0] ?? `<c r="${ref}">`;
  const attrs = parseAttributes(tag);
  attrs.set("r", ref);
  attrs.delete("t");
  const attrText = Array.from(attrs.entries())
    .map(([key, value]) => ` ${key}="${xmlEscape(value)}"`)
    .join("");
  return attrText || ` r="${ref}"`;
}

function buildCellXml(ref: string, value: string | number, attributes = ` r="${ref}"`, sharedStringWriter?: SharedStringWriter) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return `<c${attributes}><v>${value}</v></c>`;
  }
  const text = String(value ?? "");
  if (sharedStringWriter) {
    return `<c${attributes} t="s"><v>${sharedStringWriter(text)}</v></c>`;
  }
  const space = /^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : "";
  return `<c${attributes} t="inlineStr"><is><t${space}>${xmlEscape(text)}</t></is></c>`;
}

function insertCellIntoRow(rowXml: string, ref: string, value: string | number, sharedStringWriter?: SharedStringWriter) {
  const { column } = cellParts(ref);
  const newColumnIndex = columnIndex(column);
  const cellRegex = new RegExp(cellXmlRegex.source, "gi");
  let insertAt = -1;
  let match: RegExpExecArray | null;
  while ((match = cellRegex.exec(rowXml))) {
    const cellRef = cellRefFromCellXml(match[0]);
    const cellColumn = /^([A-Z]+)/i.exec(cellRef)?.[1];
    if (cellColumn && columnIndex(cellColumn) > newColumnIndex) {
      insertAt = match.index;
      break;
    }
  }
  const newCell = buildCellXml(ref, value, undefined, sharedStringWriter);
  if (insertAt >= 0) {
    return `${rowXml.slice(0, insertAt)}${newCell}${rowXml.slice(insertAt)}`;
  }
  return rowXml.replace(/<\/row>$/, `${newCell}</row>`);
}

function setSheetCellValue(xml: string, ref: string, value: string | number, sharedStringWriter?: SharedStringWriter) {
  const { row } = cellParts(ref);
  const cellRegex = new RegExp(cellXmlRegex.source, "gi");
  let match: RegExpExecArray | null;
  while ((match = cellRegex.exec(xml))) {
    const existingCell = match[0];
    if (cellRefFromCellXml(existingCell).toUpperCase() !== ref.toUpperCase()) continue;
    return `${xml.slice(0, match.index)}${buildCellXml(ref, value, cellAttributesWithoutValueAttrs(existingCell, ref), sharedStringWriter)}${xml.slice(match.index + existingCell.length)}`;
  }

  const rowRegex = new RegExp(`<row\\b[^>]*\\br="${row}"[^>]*(?:/>|>[\\s\\S]*?</row>)`, "i");
  const existingRow = xml.match(rowRegex)?.[0];
  if (existingRow) {
    const nextRow = existingRow.endsWith("/>")
      ? existingRow.replace(/\/>$/, `>${buildCellXml(ref, value, undefined, sharedStringWriter)}</row>`)
      : insertCellIntoRow(existingRow, ref, value, sharedStringWriter);
    return xml.replace(rowRegex, nextRow);
  }

  const newRow = `<row r="${row}">${buildCellXml(ref, value, undefined, sharedStringWriter)}</row>`;
  return xml.replace(/<\/sheetData>/, `${newRow}</sheetData>`);
}

function getCellStyle(xml: string, ref: string) {
  const cellRegex = new RegExp(cellXmlRegex.source, "gi");
  let match: RegExpExecArray | null;
  while ((match = cellRegex.exec(xml))) {
    const cell = match[0];
    if (cellRefFromCellXml(cell).toUpperCase() !== ref.toUpperCase()) continue;
    const style = parseAttributes(cell.match(/^<c\b[^>]*>/i)?.[0] ?? "").get("s");
    return style ? Number(style) : null;
  }
  return null;
}

function setCellStyle(xml: string, ref: string, styleIndex: number) {
  const cellRegex = new RegExp(cellXmlRegex.source, "gi");
  let match: RegExpExecArray | null;
  while ((match = cellRegex.exec(xml))) {
    const cell = match[0];
    if (cellRefFromCellXml(cell).toUpperCase() !== ref.toUpperCase()) continue;
    const tag = cell.match(/^<c\b[^>]*>/i)?.[0] ?? "";
    const nextTag = setXmlAttribute(tag, "s", String(styleIndex));
    const nextCell = cell.replace(/^<c\b[^>]*>/i, nextTag);
    return `${xml.slice(0, match.index)}${nextCell}${xml.slice(match.index + cell.length)}`;
  }
  return xml;
}

function parseAttributes(xml: string) {
  const attrs = new Map<string, string>();
  const attrRegex = /([\w:]+)="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(xml))) {
    attrs.set(match[1], match[2]);
  }
  return attrs;
}

function normalizeZipPath(basePath: string, target: string) {
  const normalizedTarget = target.startsWith("/") ? target.slice(1) : target;
  if (normalizedTarget.startsWith("xl/")) return normalizedTarget;
  const baseDir = basePath.includes("/") ? basePath.slice(0, basePath.lastIndexOf("/") + 1) : "";
  const parts: string[] = [];
  for (const part of `${baseDir}${normalizedTarget}`.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join("/");
}

async function getFirstVisibleWorksheet(zip: JSZip, preferredName?: string) {
  const workbookXml = await zip.file("xl/workbook.xml")?.async("string");
  const relsXml = await zip.file("xl/_rels/workbook.xml.rels")?.async("string");
  if (!workbookXml || !relsXml) throw new Error("La plantilla Excel no tiene workbook.xml valido.");

  const rels = new Map<string, string>();
  const relRegex = /<Relationship\b[^>]*>/g;
  for (const rel of relsXml.match(relRegex) ?? []) {
    const attrs = parseAttributes(rel);
    const id = attrs.get("Id");
    const target = attrs.get("Target");
    if (id && target) rels.set(id, normalizeZipPath("xl/workbook.xml", target));
  }

  const worksheets: Array<{ name: string; path: string; state?: string }> = [];
  const sheetRegex = /<sheet\b[^>]*>/g;
  for (const sheet of workbookXml.match(sheetRegex) ?? []) {
    const attrs = parseAttributes(sheet);
    const name = attrs.get("name");
    const relId = attrs.get("r:id");
    const path = relId ? rels.get(relId) : undefined;
    if (name && path) worksheets.push({ name, path, state: attrs.get("state") });
  }

  const normalizedPreferredName = cleanText(preferredName).toLocaleLowerCase("es-PE");
  if (normalizedPreferredName) {
    const preferred = worksheets.find((worksheet) =>
      worksheet.name.toLocaleLowerCase("es-PE") === normalizedPreferredName,
    );
    if (preferred) return { name: preferred.name, path: preferred.path };
  }

  const visible = worksheets.find((worksheet) =>
    worksheet.state !== "hidden" && worksheet.state !== "veryHidden",
  );
  if (visible) {
    return { name: visible.name, path: visible.path };
  }
  throw new Error("La plantilla Excel no tiene hojas visibles.");
}

async function hideNonSelectedWorksheets(zip: JSZip, selectedName: string) {
  const workbookFile = zip.file("xl/workbook.xml");
  const workbookXml = await workbookFile?.async("string");
  if (!workbookFile || !workbookXml) return;

  let selectedSheetIndex = 0;
  let sheetIndex = 0;
  const nextWorkbookXml = workbookXml
    .replace(/<sheet\b[^>]*>/g, (sheetTag) => {
      const attrs = parseAttributes(sheetTag);
      const isSelected = attrs.get("name") === selectedName;
      if (isSelected) selectedSheetIndex = sheetIndex;
      sheetIndex += 1;
      return isSelected
        ? removeXmlAttribute(sheetTag, "state")
        : setXmlAttribute(sheetTag, "state", "hidden");
    })
    .replace(/<workbookView\b[^>]*>/i, (tag) =>
      setXmlAttribute(tag, "activeTab", String(selectedSheetIndex)),
    );

  zip.file("xl/workbook.xml", nextWorkbookXml);
}

function a1CellFromRange(range: string) {
  const cell = range.includes("!") ? range.slice(range.lastIndexOf("!") + 1) : range;
  return cell.replace(/\$/g, "");
}

function setXmlAttribute(tag: string, name: string, value: string) {
  const attrRegex = new RegExp(`\\s${name}="[^"]*"`, "i");
  if (attrRegex.test(tag)) return tag.replace(attrRegex, ` ${name}="${xmlEscape(value)}"`);
  return tag.replace(/\/?>$/, (end) => ` ${name}="${xmlEscape(value)}"${end}`);
}

function removeXmlAttribute(tag: string, name: string) {
  return tag.replace(new RegExp(`\\s${name}="[^"]*"`, "gi"), "");
}

function ensureWorksheetFitToPagePr(xml: string) {
  const pageSetupPrTag = '<pageSetUpPr fitToPage="1"/>';
  if (/<pageSetUpPr\b[^>]*(?:\/>|>[\s\S]*?<\/pageSetUpPr>)/i.test(xml)) {
    return xml.replace(
      /<pageSetUpPr\b[^>]*(?:\/>|>[\s\S]*?<\/pageSetUpPr>)/i,
      (tag) => setXmlAttribute(tag, "fitToPage", "1"),
    );
  }
  if (/<sheetPr\b[^>]*\/>/i.test(xml)) {
    return xml.replace(/<sheetPr\b[^>]*\/>/i, (tag) => `${tag.replace(/\/>\s*$/i, ">")}${pageSetupPrTag}</sheetPr>`);
  }
  if (/<sheetPr\b[^>]*>[\s\S]*?<\/sheetPr>/i.test(xml)) {
    return xml.replace(/<\/sheetPr>/i, `${pageSetupPrTag}</sheetPr>`);
  }
  if (/<dimension\b/i.test(xml)) {
    return xml.replace(/<dimension\b/i, `<sheetPr>${pageSetupPrTag}</sheetPr><dimension`);
  }
  return xml.replace(/<worksheet\b[^>]*>/i, (tag) => `${tag}<sheetPr>${pageSetupPrTag}</sheetPr>`);
}

function ensureWorksheetPrintSetup(
  xml: string,
  scale = 83,
  orientation?: "landscape" | "portrait",
  forceScale = false,
  paperSize = "9",
  fitToPageWidth = false,
) {
  const nextXml = fitToPageWidth ? ensureWorksheetFitToPagePr(xml) : xml;
  const setupRegex = /<pageSetup\b[^>]*(?:\/>|>[\s\S]*?<\/pageSetup>)/i;
  if (setupRegex.test(nextXml)) {
    return nextXml.replace(setupRegex, (tag) => {
      if (fitToPageWidth) {
        const withoutScale = removeXmlAttribute(tag, "scale");
        const withPaper = setXmlAttribute(withoutScale, "paperSize", paperSize);
        const withFit = setXmlAttribute(setXmlAttribute(withPaper, "fitToWidth", "1"), "fitToHeight", "0");
        return orientation ? setXmlAttribute(withFit, "orientation", orientation) : withFit;
      }
      const attrs = parseAttributes(tag);
      const currentScale = forceScale ? NaN : Number(attrs.get("scale"));
      const nextScale = Number.isFinite(currentScale) && currentScale > 0
        ? Math.min(currentScale, scale)
        : scale;
      const withoutFit = removeXmlAttribute(removeXmlAttribute(tag, "fitToWidth"), "fitToHeight");
      const withScale = setXmlAttribute(setXmlAttribute(withoutFit, "scale", String(nextScale)), "paperSize", paperSize);
      return orientation ? setXmlAttribute(withScale, "orientation", orientation) : withScale;
    });
  }

  const orientationAttr = orientation ? ` orientation="${orientation}"` : "";
  const pageSetup = fitToPageWidth
    ? `<pageSetup paperSize="${xmlEscape(paperSize)}" fitToWidth="1" fitToHeight="0"${orientationAttr}/>`
    : `<pageSetup paperSize="${xmlEscape(paperSize)}" scale="${scale}"${orientationAttr}/>`;
  if (/<pageMargins\b/i.test(nextXml)) {
    return nextXml.replace(/(<pageMargins\b[^>]*(?:\/>|>[\s\S]*?<\/pageMargins>))/i, `$1${pageSetup}`);
  }
  return nextXml.replace(/<\/worksheet>$/i, `${pageSetup}</worksheet>`);
}

function printableScaleForDocument(tipoDocumento: ReportDocumentType) {
  return tipoDocumento === "nomina" ? 93 : 83;
}

function mergeRangeExists(xml: string, range: string) {
  const normalizedRange = range.toUpperCase();
  for (const merge of xml.match(/<mergeCell\b[^>]*>/g) ?? []) {
    if ((parseAttributes(merge).get("ref") || "").toUpperCase() === normalizedRange) return true;
  }
  return false;
}

function addWorksheetMergeRange(xml: string, range: string) {
  if (mergeRangeExists(xml, range)) return xml;

  const mergeCell = `<mergeCell ref="${xmlEscape(range.toUpperCase())}"/>`;
  const mergeCellsRegex = /<mergeCells\b[^>]*>[\s\S]*?<\/mergeCells>/i;
  const mergeCellsMatch = xml.match(mergeCellsRegex);
  if (mergeCellsMatch?.[0]) {
    const currentCount = mergeCellsMatch[0].match(/<mergeCell\b[^>]*>/g)?.length ?? 0;
    const nextMergeCells = mergeCellsMatch[0]
      .replace(/<mergeCells\b[^>]*>/i, (tag) => setXmlAttribute(tag, "count", String(currentCount + 1)))
      .replace(/<\/mergeCells>\s*$/i, `${mergeCell}</mergeCells>`);
    return `${xml.slice(0, mergeCellsMatch.index)}${nextMergeCells}${xml.slice((mergeCellsMatch.index ?? 0) + mergeCellsMatch[0].length)}`;
  }

  const mergeCells = `<mergeCells count="1">${mergeCell}</mergeCells>`;
  if (/<\/sheetData>/i.test(xml)) {
    return xml.replace(/<\/sheetData>/i, `</sheetData>${mergeCells}`);
  }
  return xml.replace(/<\/worksheet>$/i, `${mergeCells}</worksheet>`);
}

function drawingMarkerXml(kind: "from" | "to", marker: { col: number; colOff: number; row: number; rowOff: number }) {
  return `<xdr:${kind}><xdr:col>${marker.col}</xdr:col><xdr:colOff>${marker.colOff}</xdr:colOff><xdr:row>${marker.row}</xdr:row><xdr:rowOff>${marker.rowOff}</xdr:rowOff></xdr:${kind}>`;
}

function replaceDrawingMarker(anchorXml: string, kind: "from" | "to", marker: { col: number; colOff: number; row: number; rowOff: number }) {
  const regex = new RegExp(`<xdr:${kind}>[\\s\\S]*?<\\/xdr:${kind}>`, "i");
  return anchorXml.replace(regex, drawingMarkerXml(kind, marker));
}

type ActaClosureLineConfig = {
  name?: string;
  detectTemplateGroup?: boolean;
  maxStudents: number;
  firstPageLimit: number;
  firstPageStartRow: number;
  secondPageStartRow: number;
  firstPageEndRow: number;
  secondPageEndRow: number;
  firstPageRowHeightPx: number;
  secondPageRowHeightPx: number;
  firstPageRowMiddleAdjustmentPx?: number;
  secondPageRowMiddleAdjustmentPx?: number;
  fromCol: number;
  fromColOff: number;
  toCol: number;
  toColOff: number;
};

type ActaClosureLineAdjustment = {
  kind: "programa" | "opcion" | "nominaPrograma" | "nominaOpcion";
  studentCount: number;
};

const ACTA_CLOSURE_LINE_CONFIGS: Record<ActaClosureLineAdjustment["kind"], ActaClosureLineConfig> = {
  programa: {
    name: "Grupo 8",
    maxStudents: 40,
    firstPageLimit: 20,
    firstPageStartRow: 14,
    secondPageStartRow: 43,
    firstPageEndRow: 33,
    secondPageEndRow: 62,
    firstPageRowHeightPx: 38,
    secondPageRowHeightPx: 27,
    secondPageRowMiddleAdjustmentPx: 3,
    fromCol: 1,
    fromColOff: 7620,
    toCol: 47,
    toColOff: 0,
  },
  opcion: {
    detectTemplateGroup: true,
    maxStudents: 30,
    firstPageLimit: 20,
    firstPageStartRow: 20,
    secondPageStartRow: 55,
    firstPageEndRow: 39,
    secondPageEndRow: 64,
    firstPageRowHeightPx: 27,
    secondPageRowHeightPx: 28,
    firstPageRowMiddleAdjustmentPx: 5,
    secondPageRowMiddleAdjustmentPx: 5,
    fromCol: 2,
    fromColOff: 0,
    toCol: 37,
    toColOff: 0,
  },
  nominaPrograma: {
    name: "Grupo 12",
    maxStudents: 30,
    firstPageLimit: 30,
    firstPageStartRow: 17,
    secondPageStartRow: 17,
    firstPageEndRow: 46,
    secondPageEndRow: 46,
    firstPageRowHeightPx: 20.8,
    secondPageRowHeightPx: 20.8,
    fromCol: 1,
    fromColOff: 0,
    toCol: 11,
    toColOff: 0,
  },
  nominaOpcion: {
    name: "Grupo 5",
    maxStudents: 30,
    firstPageLimit: 30,
    firstPageStartRow: 15,
    secondPageStartRow: 15,
    firstPageEndRow: 44,
    secondPageEndRow: 44,
    firstPageRowHeightPx: 19.2,
    secondPageRowHeightPx: 19.2,
    fromCol: 1,
    fromColOff: 0,
    toCol: 23,
    toColOff: 0,
  },
};

function isActaClosureLineAnchor(anchor: string, config: ActaClosureLineConfig) {
  if (config.name) {
    return new RegExp(`<xdr:cNvPr\\b[^>]*\\bname="${config.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`, "i").test(anchor);
  }
  if (!config.detectTemplateGroup) return false;
  return /<xdr:grpSp\b/i.test(anchor) && (anchor.match(/<xdr:cxnSp\b/gi)?.length ?? 0) >= 2;
}

function removeActaClosureLineAnchor(xml: string, config: ActaClosureLineConfig) {
  return xml.replace(/<xdr:(?:twoCellAnchor|oneCellAnchor|absoluteAnchor)>[\s\S]*?<\/xdr:(?:twoCellAnchor|oneCellAnchor|absoluteAnchor)>/gi, (anchor) =>
    isActaClosureLineAnchor(anchor, config) ? "" : anchor,
  );
}

function adjustActaStudentClosureLineAnchor(xml: string, studentCount: number, config: ActaClosureLineConfig) {
  const count = Math.min(Math.max(0, studentCount), config.maxStudents);
  if (count <= 0 || count === config.firstPageLimit || count === config.maxStudents) {
    return removeActaClosureLineAnchor(xml, config);
  }

  const firstPage = count < config.firstPageLimit;
  const nextStudentRow = firstPage
    ? config.firstPageStartRow + count
    : config.secondPageStartRow + (count - config.firstPageLimit);
  const pageEndRow = firstPage ? config.firstPageEndRow : config.secondPageEndRow;
  const rowHeightPx = firstPage ? config.firstPageRowHeightPx : config.secondPageRowHeightPx;
  const rowMiddleAdjustmentPx = firstPage
    ? config.firstPageRowMiddleAdjustmentPx ?? 0
    : config.secondPageRowMiddleAdjustmentPx ?? 0;
  const rowMiddleOff = Math.round(((rowHeightPx / 2) - rowMiddleAdjustmentPx) * 9525);
  const from = { col: config.fromCol, colOff: config.fromColOff, row: nextStudentRow - 1, rowOff: rowMiddleOff };
  const to = { col: config.toCol, colOff: config.toColOff, row: pageEndRow, rowOff: 0 };

  let adjusted = false;
  return xml.replace(/<xdr:twoCellAnchor>[\s\S]*?<\/xdr:twoCellAnchor>/gi, (anchor) => {
    if (adjusted || !isActaClosureLineAnchor(anchor, config)) return anchor;
    adjusted = true;
    return replaceDrawingMarker(replaceDrawingMarker(anchor, "from", from), "to", to);
  });
}

async function adjustActaStudentClosureLine(zip: JSZip, adjustment?: ActaClosureLineAdjustment | null) {
  if (!adjustment || typeof adjustment.studentCount !== "number" || !Number.isFinite(adjustment.studentCount)) return;
  const config = ACTA_CLOSURE_LINE_CONFIGS[adjustment.kind];
  const drawingPaths = Object.keys(zip.files).filter((path) => /^xl\/drawings\/drawing\d+\.xml$/i.test(path));
  for (const drawingPath of drawingPaths) {
    const file = zip.file(drawingPath);
    const xml = await file?.async("string");
    if (!file || !xml || !/<xdr:twoCellAnchor>/i.test(xml)) continue;
    const nextXml = adjustActaStudentClosureLineAnchor(xml, adjustment.studentCount, config);
    if (nextXml !== xml) zip.file(drawingPath, nextXml);
  }
}

function retiredStudentMergeRange(cell: string) {
  const { column, row } = cellParts(cell);
  if (column === "X") return `X${row}:AC${row}`;
  return `L${row}:Q${row}`;
}

function colTag(attrs: Map<string, string>) {
  return `<col${Array.from(attrs.entries()).map(([key, value]) => ` ${key}="${xmlEscape(value)}"`).join("")}/>`;
}

function columnWidth(xml: string, column: number) {
  for (const tag of xml.match(/<col\b[^>]*\/>/g) ?? []) {
    const attrs = parseAttributes(tag);
    const min = Number(attrs.get("min"));
    const max = Number(attrs.get("max"));
    if (column >= min && column <= max) {
      const width = Number(attrs.get("width"));
      return Number.isFinite(width) && width > 0 ? width : 8.43;
    }
  }
  return 8.43;
}

function setColumnWidth(xml: string, column: number, width: number) {
  const colRegex = /<col\b[^>]*\/>/g;
  let match: RegExpExecArray | null;
  while ((match = colRegex.exec(xml))) {
    const attrs = parseAttributes(match[0]);
    const min = Number(attrs.get("min"));
    const max = Number(attrs.get("max"));
    if (column < min || column > max) continue;

    const replacement: string[] = [];
    if (min < column) {
      const before = new Map(attrs);
      before.set("max", String(column - 1));
      replacement.push(colTag(before));
    }

    const current = new Map(attrs);
    current.set("min", String(column));
    current.set("max", String(column));
    current.set("width", width.toFixed(2).replace(/\.?0+$/, ""));
    current.set("customWidth", "1");
    current.delete("bestFit");
    replacement.push(colTag(current));

    if (column < max) {
      const after = new Map(attrs);
      after.set("min", String(column + 1));
      replacement.push(colTag(after));
    }

    return `${xml.slice(0, match.index)}${replacement.join("")}${xml.slice(match.index + match[0].length)}`;
  }

  const newCol = `<col min="${column}" max="${column}" width="${width.toFixed(2).replace(/\.?0+$/, "")}" customWidth="1"/>`;
  if (/<cols>[\s\S]*?<\/cols>/.test(xml)) {
    return xml.replace(/<\/cols>/, `${newCol}</cols>`);
  }
  return xml.replace(/<sheetData\b/, `<cols>${newCol}</cols><sheetData`);
}

function programUnitHeaderColumnWidth(cell: string, value: string, currentWidth: number) {
  const { column, row } = cellParts(cell);
  const currentColumn = columnIndex(column);
  const isProgramUnitHeader = (row === 6 || row === 35)
    && currentColumn >= columnIndex("X")
    && currentColumn <= columnIndex("AG");
  const isOpcionCapacidadHeader = (row === 7 || row === 41)
    && currentColumn >= columnIndex("L")
    && currentColumn <= columnIndex("U");
  if (!isProgramUnitHeader && !isOpcionCapacidadHeader) return null;

  const normalized = cleanText(value);
  if (!normalized) return currentWidth;
  const longestWord = normalized.split(/\s+/).reduce((max, word) => Math.max(max, word.length), 0);
  const pressure = Math.max(
    0,
    (normalized.length - 68) / 48,
    (longestWord - 16) / 10,
  );
  if (pressure <= 0) return currentWidth;

  const extraWidth = Math.min(1.2, pressure * 0.7);
  return Math.min(5.9, Math.max(currentWidth, currentWidth + extraWidth));
}

function adjustProgramUnitHeaderColumns(xml: string, textUpdates: Array<{ cell: string; value: string }>) {
  let nextXml = xml;
  for (const update of textUpdates) {
    const { column } = cellParts(update.cell);
    const columnNumber = columnIndex(column);
    const currentWidth = columnWidth(nextXml, columnNumber);
    const nextWidth = programUnitHeaderColumnWidth(update.cell, update.value, currentWidth);
    if (nextWidth !== null && nextWidth > currentWidth + 0.05) {
      nextXml = setColumnWidth(nextXml, columnNumber, nextWidth);
    }
  }
  return nextXml;
}

function normalizeProgramaActaStudentStyles(xml: string) {
  const columns = ["B", "F", "X", "Y", "Z", "AA", "AB", "AC", "AF", "AG", "AH", "AI", "AJ", "AK", "AM", "AO"];
  let nextXml = xml;
  for (const column of columns) {
    const sourceStyle = getCellStyle(nextXml, `${column}14`);
    if (sourceStyle === null) continue;
    for (let row = 24; row <= 33; row += 1) {
      nextXml = setCellStyle(nextXml, `${column}${row}`, sourceStyle);
    }
  }
  return nextXml;
}

async function createSharedStringWriter(zip: JSZip) {
  const sharedStringsFile = zip.file("xl/sharedStrings.xml");
  const originalXml = await sharedStringsFile?.async("string");
  if (!sharedStringsFile || !originalXml) {
    return {
      add: undefined as SharedStringWriter | undefined,
      save: () => undefined,
    };
  }

  const existingCount = (originalXml.match(/<si\b/g) ?? []).length;
  const sstTag = originalXml.match(/<sst\b[^>]*>/i)?.[0] ?? "";
  const count = Number(parseAttributes(sstTag).get("count") ?? existingCount);
  const uniqueCount = Number(parseAttributes(sstTag).get("uniqueCount") ?? existingCount);
  const additions: string[] = [];

  const add: SharedStringWriter = (value: string) => {
    const space = /^\s|\s$|\n/.test(value) ? ' xml:space="preserve"' : "";
    additions.push(`<si><t${space}>${xmlEscape(value)}</t></si>`);
    return existingCount + additions.length - 1;
  };

  const save = () => {
    if (additions.length === 0) return;
    const nextXml = originalXml
      .replace(/<sst\b[^>]*>/i, (tag: string) =>
        setXmlAttribute(
          setXmlAttribute(tag, "count", String(count + additions.length)),
          "uniqueCount",
          String(uniqueCount + additions.length),
        ),
      )
      .replace(/<\/sst>\s*$/i, `${additions.join("")}</sst>`);
    zip.file("xl/sharedStrings.xml", nextXml);
  };

  return { add, save };
}

async function fetchImageBuffer(url: string) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`No se pudo descargar la imagen. HTTP ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

async function prepareContainedPng(buffer: Buffer, widthPx: number, heightPx: number) {
  return sharp(buffer)
    .rotate()
    .resize(widthPx, heightPx, {
      fit: "contain",
      background: { r: 255, g: 255, b: 255, alpha: 0 },
    })
    .png()
    .toBuffer();
}

async function prepareCertificateAvatar(url: string) {
  if (!url) return undefined;
  try {
    return await prepareContainedPng(await fetchImageBuffer(url), 190, 224);
  } catch (error) {
    console.warn("No se pudo preparar el avatar del certificado.", { message: String(error) });
    return undefined;
  }
}

async function applyExcelUpdates(
  templateBuffer: Buffer,
  updates: SpreadsheetUpdate[],
  printScale = 83,
  normalizeProgramaStyles = false,
  printOrientation?: "landscape" | "portrait",
  forcePrintScale = false,
  paperSize = "9",
  fitToPageWidth = false,
  adjustProgramUnitHeaders = false,
  preservePageLayout = false,
  tokenReplacements: TemplateTokenReplacements = {},
  actaClosureLineAdjustment?: ActaClosureLineAdjustment | null,
  worksheetName?: string,
  hideOtherWorksheetTabs = false,
) {
  const zip = await JSZip.loadAsync(templateBuffer);
  await replaceTemplateTokensInWorkbook(zip, tokenReplacements);
  await adjustActaStudentClosureLine(zip, actaClosureLineAdjustment);
  const worksheet = await getFirstVisibleWorksheet(zip, worksheetName);
  const sharedStrings = await createSharedStringWriter(zip);
  const sheetFile = zip.file(worksheet.path);
  const originalXml = await sheetFile?.async("string");
  if (!sheetFile || !originalXml) throw new Error(`No se pudo leer la hoja ${worksheet.path}.`);

  let nextXml = originalXml;
  const textUpdates: Array<{ cell: string; value: string }> = [];
  const retiredStudentCells: string[] = [];
  for (const update of updates) {
    const cell = a1CellFromRange(update.range);
    const value = update.values[0]?.[0] ?? "";
    nextXml = setSheetCellValue(nextXml, cell, value, sharedStrings.add);
    if (typeof value === "string" && cleanText(value)) {
      textUpdates.push({ cell, value });
      if (normalizeText(value) === "retirado por inasistencia") {
        retiredStudentCells.push(cell);
      }
    }
  }
  if (adjustProgramUnitHeaders) {
    nextXml = adjustProgramUnitHeaderColumns(nextXml, textUpdates);
  }
  if (normalizeProgramaStyles) {
    nextXml = normalizeProgramaActaStudentStyles(nextXml);
  }
  for (const cell of retiredStudentCells) {
    nextXml = addWorksheetMergeRange(nextXml, retiredStudentMergeRange(cell));
  }
  if (!preservePageLayout) {
    nextXml = ensureWorksheetPrintSetup(nextXml, printScale, printOrientation, forcePrintScale, paperSize, fitToPageWidth);
  }
  zip.file(worksheet.path, nextXml);
  if (hideOtherWorksheetTabs) {
    await hideNonSelectedWorksheets(zip, worksheet.name);
  }
  sharedStrings.save();
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

function officeBinaryCandidates() {
  return [
    String(process.env.REPORTES_OFFICE_BIN || "").trim(),
    "soffice",
    "libreoffice",
    "openoffice",
    "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
    "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
    "C:\\Program Files\\OpenOffice 4\\program\\soffice.exe",
    "C:\\Program Files (x86)\\OpenOffice 4\\program\\soffice.exe",
  ].filter(Boolean);
}

function reportesOfficeConverterUrl() {
  return String(process.env.REPORTES_OFFICE_CONVERTER_URL || "").trim().replace(/\/+$/, "");
}

function reportesOfficeConverterUsesIam() {
  return ["1", "true", "yes", "on"].includes(
    String(process.env.REPORTES_OFFICE_CONVERTER_IAM || "").trim().toLowerCase(),
  );
}

function reportesPdfProvider(input?: unknown): ReportPdfProvider {
  void input;
  return "office";
}

async function getIdentityToken(audience: string) {
  if (process.env.FUNCTIONS_EMULATOR === "true") {
    const { google } = await import("googleapis");
    const clientEmail = process.env.GOOGLE_CLIENT_EMAIL;
    const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");
    const auth = new google.auth.GoogleAuth({
      ...(clientEmail && privateKey ? { credentials: { client_email: clientEmail, private_key: privateKey } } : {}),
    });
    const client = await auth.getIdTokenClient(audience);
    return client.idTokenProvider.fetchIdToken(audience);
  }
  const metadataUrl = `http://metadata/computeMetadata/v1/instance/service-accounts/default/identity?audience=${encodeURIComponent(audience)}`;
  const response = await fetch(metadataUrl, {
    headers: { "Metadata-Flavor": "Google" },
  });
  if (!response.ok) {
    const message = await response.text().catch(() => "");
    throw new Error(`No se pudo obtener identity token para Cloud Run. HTTP ${response.status}: ${message}`);
  }
  return response.text();
}

type OfficeFormat = "xlsx" | "docx";

async function convertOfficeToPdfWithService(buffer: Buffer, baseName: string, format: OfficeFormat, converterUrl: string) {
  const headers: Record<string, string> = {
    "Content-Type": format === "docx" ? WORD_CONTENT_TYPE : XLSX_CONTENT_TYPE,
    "X-Report-Name": baseName,
  };
  const token = String(process.env.REPORTES_OFFICE_CONVERTER_TOKEN || "").trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else if (reportesOfficeConverterUsesIam()) {
    headers.Authorization = `Bearer ${await getIdentityToken(converterUrl)}`;
  }

  const response = await fetch(`${converterUrl}/convert`, {
    method: "POST",
    headers,
    body: buffer as unknown as BodyInit,
  });
  if (!response.ok) {
    const message = await response.text().catch(() => "");
    throw new Error(`No se pudo convertir el archivo ${format.toUpperCase()} a PDF en Cloud Run. HTTP ${response.status}: ${message}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

async function convertOfficeToPdf(buffer: Buffer, baseName: string, format: OfficeFormat, providerInput?: unknown) {
  reportesPdfProvider(providerInput);
  const converterUrl = reportesOfficeConverterUrl();
  if (converterUrl) {
    return convertOfficeToPdfWithService(buffer, baseName, format, converterUrl);
  }

  const dir = await mkdtemp(join(tmpdir(), "reportes-"));
  const inputPath = join(dir, `${baseName}.${format}`);
  const pdfPath = join(dir, `${baseName}.pdf`);

  const errors: string[] = [];
  try {
    await writeFile(inputPath, buffer);
    for (const binary of officeBinaryCandidates()) {
      try {
        await execFileAsync(binary, [
          "--headless",
          `-env:UserInstallation=${pathToFileURL(join(dir, "profile")).href}`,
          "--convert-to",
          "pdf",
          "--outdir",
          dir,
          inputPath,
        ], { timeout: 180000 });
        return await readFile(pdfPath);
      } catch (error) {
        errors.push(`${basename(binary)}: ${String((error as { message?: string } | null)?.message || error)}`);
      }
    }
    throw new Error(`No se pudo convertir el archivo ${format.toUpperCase()} a PDF con LibreOffice/OpenOffice. ${errors.join(" | ")}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function unidadPromedioMap(data: ReporteDocumentoData) {
  const map = new Map<string, number | null>();
  for (const promedio of data.promediosUnidad) {
    if (!promedio.unidadDidacticaId) continue;
    map.set(`${promedio.matriculaId}:${promedio.unidadDidacticaId}`, promedio.promedio ?? null);
  }
  return map;
}

function capacidadPromedioMap(data: ReporteDocumentoData) {
  const map = new Map<string, number | null>();
  for (const promedio of data.promediosCapacidad) {
    if (!promedio.capacidadTerminalId) continue;
    map.set(`${promedio.matriculaId}:${promedio.capacidadTerminalId}`, promedio.promedio ?? null);
  }
  return map;
}

function efsrtPromedioMap(data: ReporteDocumentoData) {
  const map = new Map<number, number | null>();
  for (const promedio of data.promediosEfsrt) {
    map.set(promedio.moduloEstudianteId, promedio.promedioFinal ?? null);
  }
  return map;
}

function fillInstitutionHeader(updates: SpreadsheetUpdate[], sheetName: string, data: ReporteDocumentoData, mode: ReportDocumentType) {
  const datos = dataHelpers.datosGenerales;
  const carrera = getCarreraName(data.grupoModulo);
  const modulo = getModuloDocumentName(data.grupoModulo, true);
  const docente = getPersonalName(data.grupoModulo.grupo?.personal);
  const director = getPersonalName(data.semestre?.director);
  const coordinador = getPersonalName(data.semestre?.coordinador1);
  const inicio = data.grupoModulo.inicio || data.semestre?.inicio || null;
  const fin = data.grupoModulo.fin || data.semestre?.fin || null;
  const turno = getTurnoDocumentName(data.grupoModulo);
  const nivel = cleanText(data.grupoModulo.modulo?.plan?.carrera?.nivel || "");
  const ciclo = cleanText(data.grupoModulo.modulo?.plan?.carrera?.ciclo || nivel);
  const semestre = semestreTitulo(data);
  const resolucion = formatPlanResolucion(data.grupoModulo.modulo?.plan) || cleanText(datos.rd || "");
  const resolucionDocumento = formatDocumentoResolucion(data.grupoModulo.modulo?.plan) || resolucion;
  const horas = data.grupoModulo.modulo?.horas ?? "";
  const creditos = data.grupoModulo.modulo?.creditos ?? "";
  const codigoModular = cleanText(datos.codigoModular || "");
  const docenteUpper = docente.toLocaleUpperCase("es-PE");
  const directorUpper = director.toLocaleUpperCase("es-PE");
  const coordinadorUpper = coordinador.toLocaleUpperCase("es-PE");

  if (mode === "nomina") {
    if (!data.opcionOcupacional) {
      addCell(updates, sheetName, "A11", "PLAN DE ESTUDIO");
      addCell(updates, sheetName, "Y7", "NUMERO DOCUMENTO");
    }
    addCell(updates, sheetName, "F12", modulo);
    addCell(updates, sheetName, "AB12", resolucionDocumento);
    addCell(updates, sheetName, "R11", upperText(carrera));
    addCell(updates, sheetName, "AJ12", nivel ? nivel.replace(/\s+/g, "\n").toLocaleUpperCase("es-PE") : "");
    addCell(updates, sheetName, "I13", formatDate(inicio));
    addCell(updates, sheetName, "T13", formatDate(fin));
    addCell(updates, sheetName, "Y13", horas);
    addCell(updates, sheetName, "AD13", upperText(turno));
    addCell(updates, sheetName, "AJ13", data.seccion);
    addCell(updates, sheetName, "T54", coordinador);
    addCell(updates, sheetName, "AC54", director);
    return;
  }

  if (data.opcionOcupacional) {
    addCell(updates, sheetName, "Y6", carrera.toLocaleUpperCase("es-PE"));
    addCell(updates, sheetName, "AE7", ciclo.toLocaleUpperCase("es-PE"));
    addCell(updates, sheetName, "AE8", modulo);
    addCell(updates, sheetName, "Z12", formatActaOpcionResolucion(resolucion));
    addCell(updates, sheetName, "AF13", turno);
    addCell(updates, sheetName, "AF14", data.seccion);
    addCell(updates, sheetName, "AF15", formatHoras(horas));
    addCell(updates, sheetName, "AF16", formatDate(inicio));
    addCell(updates, sheetName, "AJ16", formatDate(fin));
    addCell(updates, sheetName, "B68", modulo);
    addCell(updates, sheetName, "J68", docenteUpper);
    addCell(updates, sheetName, "L81", docenteUpper ? `LIC. ${docenteUpper}` : "LIC. ");
    addCell(updates, sheetName, "W81", directorUpper ? `LIC. ${directorUpper}` : "LIC. ");
    return;
  }

  addCell(updates, sheetName, "F6", codigoModular);
  addCell(updates, sheetName, "AO5", carrera.toLocaleUpperCase("es-PE"));
  addCell(updates, sheetName, "AO6", modulo);
  addCell(updates, sheetName, "AO7", nivel.toLocaleUpperCase("es-PE"));
  addCell(updates, sheetName, "AO8", semestreUltimoDigitoRomano(semestre));
  addCell(updates, sheetName, "AO9", data.seccion);
  addCell(updates, sheetName, "AO10", turno.toLocaleUpperCase("es-PE"));
  addCell(updates, sheetName, "AO11", formatDate(inicio));
  addCell(updates, sheetName, "AO12", formatDate(fin));
  addCell(updates, sheetName, "W41", creditos);
  addCell(updates, sheetName, "W42", horas);
  addCell(updates, sheetName, "AH12", data.grupoModulo.modulo?.creditosEfsrt ?? "");
  addCell(updates, sheetName, "AH13", data.grupoModulo.modulo?.duracionEfsrt ?? "");
  addCell(updates, sheetName, "AH41", data.grupoModulo.modulo?.creditosEfsrt ?? "");
  addCell(updates, sheetName, "AH42", data.grupoModulo.modulo?.duracionEfsrt ?? "");
  addCell(updates, sheetName, "C74", directorUpper ? `LIC. ${directorUpper}\nDIRECTOR` : "LIC. \nDIRECTOR");
  addCell(updates, sheetName, "R74", coordinadorUpper ? `LIC. ${coordinadorUpper}\nCOORDINADORA` : "LIC. \nCOORDINADORA");
  addCell(updates, sheetName, "AI74", docenteUpper ? `LIC. ${docenteUpper}` : "LIC. ");
}

const dataHelpers: { datosGenerales: Awaited<ReturnType<typeof getDatosGeneralesGlobales>> } = {
  datosGenerales: {} as Awaited<ReturnType<typeof getDatosGeneralesGlobales>>,
};

function fillNomina(updates: SpreadsheetUpdate[], sheetName: string, data: ReporteDocumentoData) {
  const students = data.estudiantes.slice(0, 30);
  const studentStartRow = data.opcionOcupacional ? 15 : 17;
  const codeColumn = "B";
  const nameColumn = data.opcionOcupacional ? "F" : "D";
  const sexColumn = data.opcionOcupacional ? "O" : "H";
  const ageColumn = data.opcionOcupacional ? "Q" : "I";
  const conditionColumn = data.opcionOcupacional ? "S" : "J";
  const studentCode = (student: ReporteEstudiante) =>
    data.opcionOcupacional
      ? cleanText(student.matricula?.codigoInscripcion) || cleanText(student.matricula?.user?.dni)
      : cleanText(student.matricula?.user?.dni) || cleanText(student.matricula?.codigoInscripcion);

  let men = 0;
  let women = 0;
  for (let index = 0; index < 30; index += 1) {
    const row = studentStartRow + index;
    addCell(updates, sheetName, `A${row}`, index + 1);
    addCell(updates, sheetName, `${codeColumn}${row}`, "");
    addCell(updates, sheetName, `${nameColumn}${row}`, "");
    addCell(updates, sheetName, `${sexColumn}${row}`, "");
    addCell(updates, sheetName, `${ageColumn}${row}`, "");
    addCell(updates, sheetName, `${conditionColumn}${row}`, "");
  }

  students.forEach((student, index) => {
    const row = studentStartRow + index;
    const sex = studentSex(student);
    if (sex === "M") men += 1;
    if (sex === "F") women += 1;
    addCell(updates, sheetName, `A${row}`, index + 1);
    addCell(updates, sheetName, `${codeColumn}${row}`, studentCode(student));
    addCell(updates, sheetName, `${nameColumn}${row}`, getStudentName(student));
    addCell(updates, sheetName, `${sexColumn}${row}`, sex);
    addCell(updates, sheetName, `${ageColumn}${row}`, calculateAge(student.matricula?.user?.fechaNacimiento));
    addCell(updates, sheetName, `${conditionColumn}${row}`, "G");
  });

  if (data.opcionOcupacional) {
    addCell(updates, sheetName, "A48", men);
    addCell(updates, sheetName, "C48", women);
    addCell(updates, sheetName, "E48", students.length);
    addCell(updates, sheetName, "I48", students.length);
    addCell(updates, sheetName, "K48", 0);
    addCell(updates, sheetName, "M48", 0);
    addCell(updates, sheetName, "O48", students.length);
    addCell(updates, sheetName, "C50", `SMP, ${getDocumentDateLong(data, "nomina")}`);
    return;
  }

  addCell(updates, sheetName, "A49", men);
  addCell(updates, sheetName, "C49", women);
  addCell(updates, sheetName, "D49", students.length);
  addCell(updates, sheetName, "G49", students.length);
  addCell(updates, sheetName, "H49", 0);
  addCell(updates, sheetName, "I49", 0);
  addCell(updates, sheetName, "A51", `SMP, ${getDocumentDateLong(data, "nomina")}`);
}

function fillProgramaActa(updates: SpreadsheetUpdate[], sheetName: string, data: ReporteDocumentoData) {
  fillInstitutionHeader(updates, sheetName, data, "acta");
  const unitColumns = ["X", "Y", "Z", "AA", "AB", "AC", "AD"];
  const unitMap = unidadPromedioMap(data);
  const efsrtMap = efsrtPromedioMap(data);
  const units = data.unidades.slice(0, unitColumns.length);
  const unusedUnitColumns = unitColumns.slice(units.length);
  for (const column of unusedUnitColumns) {
    for (const row of [6, 12, 13, 35, 41, 42, 65, 66, 67]) addCell(updates, sheetName, `${column}${row}`, "");
  }
  const clearStudentRow = (row: number) => {
    ["B", "F", ...unitColumns, "AF", "AG", "AH", "AI", "AJ", "AK", "AM", "AO"].forEach((column) => {
      addCell(updates, sheetName, `${column}${row}`, "");
    });
  };

  units.forEach((unit, index) => {
    const column = unitColumns[index];
    addCell(updates, sheetName, `${column}6`, cleanText(unit.nombre || unit.sigla || "").toLocaleUpperCase("es-PE"));
    addCell(updates, sheetName, `${column}12`, unit.creditos ?? "");
    addCell(updates, sheetName, `${column}13`, unit.duracion ?? "");
    addCell(updates, sheetName, `${column}35`, cleanText(unit.nombre || unit.sigla || "").toLocaleUpperCase("es-PE"));
    addCell(updates, sheetName, `${column}41`, unit.creditos ?? "");
    addCell(updates, sheetName, `${column}42`, unit.duracion ?? "");
  });

  const students = data.estudiantes.slice(0, 40);
  const getStudentUnitGrades = (student: ReporteEstudiante) => units.map((unit) => unitMap.get(`${student.matriculaId}:${unit.id}`));
  const hasStudentAnyGrade = (student: ReporteEstudiante) => {
    const unitGrades = getStudentUnitGrades(student);
    const efsrt = efsrtMap.get(student.id);
    return hasFiniteGrade(unitGrades) || (typeof efsrt === "number" && Number.isFinite(efsrt));
  };
  students.forEach((student, index) => {
    const row = index < 20 ? 14 + index : 43 + (index - 20);
    for (const column of unusedUnitColumns) addCell(updates, sheetName, `${column}${row}`, "");
    addCell(updates, sheetName, `B${row}`, student.matricula?.user?.dni || student.matricula?.codigoInscripcion || "");
    addCell(updates, sheetName, `F${row}`, getStudentName(student));
    const efsrt = efsrtMap.get(student.id);
    const unitGrades = getStudentUnitGrades(student);
    const hasAnyGrade = hasStudentAnyGrade(student);
    units.forEach((_unit, unitIndex) => {
      const column = unitColumns[unitIndex];
      if (!hasAnyGrade && unitIndex === 0) {
        addCell(updates, sheetName, `${column}${row}`, "RETIRADO POR INASISTENCIA");
        return;
      }
      addCell(updates, sheetName, `${column}${row}`, hasAnyGrade ? formatGrade(unitGrades[unitIndex]) : "");
    });
    addCell(updates, sheetName, `AF${row}`, "");
    addCell(updates, sheetName, `AG${row}`, "");
    addCell(updates, sheetName, `AH${row}`, hasAnyGrade ? formatGrade(efsrt) : "");
    const { approved: approvedUnits, disapproved: disapprovedUnits } = countGradeResults(unitGrades);
    addCell(updates, sheetName, `AI${row}`, approvedUnits);
    addCell(updates, sheetName, `AJ${row}`, disapprovedUnits);
    const allUnitResults = countGradeResults(data.unidades.map((unit) => unitMap.get(`${student.matriculaId}:${unit.id}`)));
    const hasAllUnitGrades = data.unidades.length > 0
      && allUnitResults.approved + allUnitResults.disapproved === data.unidades.length;
    const condition: string = !hasAnyGrade ? "R" : !hasAllUnitGrades ? "" : allUnitResults.disapproved > 0 ? "D" : "A";
    addCell(updates, sheetName, `AK${row}`, condition === "A" ? "X" : "");
    addCell(updates, sheetName, `AM${row}`, condition === "D" ? "X" : "");
    addCell(updates, sheetName, `AO${row}`, condition === "R" ? "X" : "");
  });

  for (let index = students.length; index < 40; index += 1) {
    const row = index < 20 ? 14 + index : 43 + (index - 20);
    clearStudentRow(row);
  }

  const retiredStudents = students.filter((student) => !hasStudentAnyGrade(student)).length;
  units.forEach((unit, unitIndex) => {
    const column = unitColumns[unitIndex];
    const results = countGradeResults(students.map((student) => unitMap.get(`${student.matriculaId}:${unit.id}`)));
    addCell(updates, sheetName, `${column}65`, results.approved);
    addCell(updates, sheetName, `${column}66`, results.disapproved);
    addCell(updates, sheetName, `${column}67`, retiredStudents);
  });
}

function fillOpcionActa(updates: SpreadsheetUpdate[], sheetName: string, data: ReporteDocumentoData) {
  fillInstitutionHeader(updates, sheetName, data, "acta");
  const capacidadColumns = ["L", "M", "N", "O", "P", "Q", "R", "S", "T", "U"];
  const capacidadMap = capacidadPromedioMap(data);
  const unidadMap = unidadPromedioMap(data);
  const capacidades = data.capacidades.slice(0, capacidadColumns.length);
  const unusedCapacityColumns = capacidadColumns.slice(capacidades.length);
  for (const column of unusedCapacityColumns) {
    for (const row of [7, 42]) addCell(updates, sheetName, `${column}${row}`, "");
  }
  const studentResults = new Map<number, { puntaje: number | null; promedio: number | null }>();
  const getStudentCapacidadGrades = (student: ReporteEstudiante) => (
    capacidades.map((capacidad) => capacidadMap.get(`${student.matriculaId}:${capacidad.id}`))
  );
  const getStudentCondition = (student: ReporteEstudiante) => {
    const notas = getStudentCapacidadGrades(student);
    if (!hasFiniteGrade(notas)) return "R";
    return getCondition(studentResults.get(student.id)?.promedio);
  };

  for (const student of data.estudiantes) {
    const unitGrades = data.unidades.map((unit) => unidadMap.get(`${student.matriculaId}:${unit.id}`));
    studentResults.set(student.id, {
      puntaje: sumGrades(unitGrades),
      promedio: averageGrades(unitGrades),
    });
  }

  capacidades.forEach((capacidad, index) => {
    const value = cleanText(capacidad.sigla || capacidad.descripcion || "");
    addCell(updates, sheetName, `${capacidadColumns[index]}7`, value);
    addCell(updates, sheetName, `${capacidadColumns[index]}42`, value);
  });

  const students = data.estudiantes.slice(0, 30);
  students.forEach((student, index) => {
    const row = index < 20 ? 20 + index : 55 + (index - 20);
    for (const column of unusedCapacityColumns) addCell(updates, sheetName, `${column}${row}`, "");
    addCell(updates, sheetName, `B${row}`, index + 1);
    addCell(updates, sheetName, `C${row}`, "G");
    addCell(updates, sheetName, `D${row}`, student.matricula?.codigoInscripcion || "");
    addCell(updates, sheetName, `G${row}`, getStudentName(student));
    const notas = getStudentCapacidadGrades(student);
    const hasNotas = hasFiniteGrade(notas);
    capacidades.forEach((_capacidad, capacidadIndex) => {
      const column = capacidadColumns[capacidadIndex];
      if (!hasNotas && capacidadIndex === 0) {
        addCell(updates, sheetName, `${column}${row}`, "RETIRADO POR INASISTENCIA");
        return;
      }
      addCell(updates, sheetName, `${column}${row}`, hasNotas ? formatGrade(notas[capacidadIndex]) : "");
    });
    const result = studentResults.get(student.id);
    addCell(updates, sheetName, `V${row}`, formatGrade(result?.puntaje));
    addCell(updates, sheetName, `W${row}`, formatGrade(result?.promedio));
    const condition = getStudentCondition(student);
    addCell(updates, sheetName, `X${row}`, condition === "A" ? "X" : "");
    addCell(updates, sheetName, `Z${row}`, condition === "D" ? "X" : "");
    addCell(updates, sheetName, `AC${row}`, condition === "R" ? "X" : "");
  });
  for (let index = students.length; index < 30; index += 1) {
    const row = index < 20 ? 20 + index : 55 + (index - 20);
    ["C", "D", "G", ...capacidadColumns, "V", "W", "X", "Z", "AC"].forEach((column) => {
      addCell(updates, sheetName, `${column}${row}`, "");
    });
  }
  addCell(updates, sheetName, "AH43", students.length);
  addCell(updates, sheetName, "AH45", students.filter((student) => getStudentCondition(student) === "A").length);
  addCell(updates, sheetName, "AH47", students.filter((student) => getStudentCondition(student) === "D").length);
  addCell(updates, sheetName, "AH49", students.filter((student) => getStudentCondition(student) === "R").length);
}

function fillReporte(updates: SpreadsheetUpdate[], sheetName: string, tipoDocumento: ReportDocumentType, data: ReporteDocumentoData) {
  if (tipoDocumento === "nomina") {
    fillNomina(updates, sheetName, data);
  } else if (data.opcionOcupacional) {
    fillOpcionActa(updates, sheetName, data);
  } else {
    fillProgramaActa(updates, sheetName, data);
  }
}

function certificadoTituloTipo(input?: unknown): CertificadoTituloTipo {
  const tipo = String(input || "certificado").toLowerCase();
  return tipo === "titulo" || tipo === "diploma" ? tipo : "certificado";
}

function certificadoItemKey(item: { grupoModuloId: number; moduloEstudianteId: number }) {
  return `${item.grupoModuloId}:${item.moduloEstudianteId}`;
}

function certificadoTituloStorageBase(tipoDocumento: CertificadoTituloTipo, grupoModuloId: number, moduloEstudianteId: number) {
  return `documentos/certificados-titulos/${tipoDocumento}-${grupoModuloId}-${moduloEstudianteId}`;
}

function certificadoTituloAvatarSettingKey(tipoDocumento: CertificadoTituloTipo) {
  return tipoDocumento === "titulo"
    ? SHOW_STUDENT_AVATAR_IN_TITLES_KEY
    : SHOW_STUDENT_AVATAR_IN_CERTIFICATES_KEY;
}

function certificateTechnicalCompetencyText(data: ReporteDocumentoData) {
  const names = data.unidades
    .map(unit => unit.competencia)
    .filter((competencia): competencia is NonNullable<ReporteUnidad["competencia"]> => competencia?.tipo === "TECNICA")
    .map(competencia => cleanText(competencia.nombre))
    .filter(Boolean);
  const unique = [...new Set(names)];
  if (unique.length) return unique.join("\n\n");
  return (data.grupoModulo.modulo?.competencias ?? [])
    .filter(competencia => competencia.tipo === "TECNICA")
    .map(competencia => cleanText(competencia.nombre))
    .filter(Boolean)
    .join("\n\n");
}

function buildCertificateUnitRows(data: ReporteDocumentoData, student: ReporteEstudiante,
  codes?: Pick<ReturnType<typeof buildCurriculumDescendantCodes>, "competencias" | "capacidades">,
): CertificateUnitTableRow[] {
  const unitMap = unidadPromedioMap(data);
  const capacitiesByUnit = new Map<number, string[]>();
  const competencyByUnit = new Map(data.unidades.map(unit => [unit.id, unit.competencia?.id]));
  for (const capacidad of data.capacidades) {
    if (!capacidad.unidadDidacticaId) continue;
    const current = capacitiesByUnit.get(capacidad.unidadDidacticaId) ?? [];
    const description = cleanText(capacidad.descripcion || capacidad.sigla || "");
    const competenciaId = competencyByUnit.get(capacidad.unidadDidacticaId);
    const prefix = [codes?.competencias.get(competenciaId ?? -1), codes?.capacidades.get(capacidad.id)].filter(Boolean).join(" ");
    if (description) current.push([prefix, description].filter(Boolean).join(" "));
    capacitiesByUnit.set(capacidad.unidadDidacticaId, current);
  }

  const competencia = certificateTechnicalCompetencyText(data);
  const rows = data.unidades.map((unit) => ({
    competencia: [codes?.competencias.get(unit.competencia?.id ?? -1), cleanText(unit.competencia?.nombre ?? competencia)].filter(Boolean).join(" "),
    unidad: cleanText(unit.nombre || unit.sigla || "").toLocaleUpperCase("es-PE"),
    creditos: unit.creditos ?? "",
    horas: unit.duracion ?? "",
    capacidades: (capacitiesByUnit.get(unit.id) ?? []).join("\n\n"),
    nota: formatGrade(unitMap.get(`${student.matriculaId}:${unit.id}`)),
  }));
  if (rows.length === 0) {
    throw new https.HttpsError("failed-precondition", "El grupo-módulo no tiene unidades didácticas para certificar.");
  }
  const missingGrades = rows.flatMap((row, index) => row.nota === "" ? [`${index + 1}. ${row.unidad}`] : []);
  if (missingGrades.length > 0) {
    throw new https.HttpsError(
      "failed-precondition",
      `Faltan calificaciones en el Registro Auxiliar de ${getStudentName(student)} para las unidades ${missingGrades.join(", ")}.`,
    );
  }
  return rows;
}

function buildCertificateTokens(
  data: ReporteDocumentoData,
  student: ReporteEstudiante,
  codigoInstitucional: string,
  notaEfsrt: number | null | undefined,
) {
  const turno = getTurnoDocumentName(data.grupoModulo);
  const finModulo = semestreTitulo(data) === "2026-2"
    ? data.semestre?.fin || data.grupoModulo.fin
    : data.grupoModulo.fin || data.semestre?.fin;

  return {
    "[APELLIDO PATERNO APELLIDO MATERNO, NOMBRES]": upperText(getStudentName(student)),
    "[codigo inscripcion]": cleanText(codigoInstitucional),
    "[NOMBRE MODULO]": getModuloDocumentName(data.grupoModulo, true),
    "[turno]": turno,
    "[TURNO]": upperText(turno),
    "[CARRERA]": upperText(getCarreraName(data.grupoModulo)),
    "[INICIO MODULO]": formatCertificateModuleDate(data.grupoModulo.inicio || data.semestre?.inicio, false),
    "[FIN MODULO]": formatCertificateModuleDate(finModulo, true),
    "[CREDITOS MODULO]": data.grupoModulo.modulo?.creditos ?? "",
    "[HORAS MODULO]": data.grupoModulo.modulo?.horas ?? "",
    "[fecha actual larga]": getDocumentDateLong(data, "certificado"),
    "[director]": getPersonalName(data.semestre?.director),
    "[creditos EFSRT]": data.grupoModulo.modulo?.creditosEfsrt ?? "",
    "[horas EFSRT]": data.grupoModulo.modulo?.duracionEfsrt ?? "",
    "[nota EFSRT]": formatGrade(notaEfsrt),
  };
}

async function buildCertificadoTituloRows(titulo = false) {
  const sinEfsrt = !titulo && await getBooleanAppSetting(CERTIFICATES_WITHOUT_EFSRT_KEY, false);
  const [response, semestreConsultaIds] = await Promise.all([
    dataConnect.executeGraphql<{
      semestres: ReporteSemestre[];
      efsrtPppEstudiantes: ReportStudentCandidate[];
      certificadoTituloDocumentos: CertificadoTituloDocumento[];
      modulosEstudiantes?: Array<ReportStudentOption & {
        grupoModuloId?: number | null;
        grupoModulo: ReporteGrupoModuloOption | null;
      }>;
    }, { sinEfsrt: boolean; titulo: boolean }>(certificateOptionsQuery(), { variables: { sinEfsrt, titulo } }),
    getConfiguredSemestreConsultaIds(),
  ]);
  const semestres = response.data.semestres ?? [];
  const allowedSemestreIds = semestreConsultaIds.length > 0 ? new Set(semestreConsultaIds) : null;
  if (titulo && allowedSemestreIds) {
    const periods = semestres
      .map(semestre => ({ id: semestre.id, title: cleanText(semestre.titulo) }))
      .filter(period => /^\d{4}-[12]$/.test(period.title));
    const firstConfiguredPeriod = periods
      .filter(period => allowedSemestreIds.has(period.id))
      .map(period => period.title)
      .sort()[0];
    for (const period of periods) {
      if (firstConfiguredPeriod && period.title >= TITLE_HISTORY_FIRST_SEMESTER && period.title < firstConfiguredPeriod) {
        allowedSemestreIds.add(period.id);
      }
    }
  }

  const candidates = [...(response.data.efsrtPppEstudiantes ?? [])];
  const existingPairs = new Set(candidates.map(item => `${item.grupoModuloId}:${item.moduloEstudianteId}`));
  for (const student of response.data.modulosEstudiantes ?? []) {
    if (!student.grupoModuloId || !student.grupoModulo || existingPairs.has(`${student.grupoModuloId}:${student.id}`)) continue;
    candidates.push({ promedioFinal: null, grupoModuloId: student.grupoModuloId, moduloEstudianteId: student.id,
      grupoModulo: student.grupoModulo, moduloEstudiante: student });
  }
  const eligibleCandidates = candidates.filter(item => {
    if (!item.grupoModulo?.modulo || !item.moduloEstudiante || item.moduloEstudiante.matricula?.archivado) return false;
    if (!item.grupoModulo.grupo?.semestreId) return false;
    if (allowedSemestreIds && !allowedSemestreIds.has(Number(item.grupoModulo.grupo?.semestreId))) return false;
    return sinEfsrt || (typeof item.promedioFinal === "number" && Number.isFinite(item.promedioFinal) && item.promedioFinal >= 13);
  });
  const approvedCandidates = titulo
    ? await filterApprovedTitleStudents(eligibleCandidates)
    : await filterApprovedDocumentStudents(eligibleCandidates);
  return formatDocumentOptions(
    approvedCandidates,
    semestres.filter(semestre => !allowedSemestreIds || allowedSemestreIds.has(semestre.id)),
    response.data.certificadoTituloDocumentos ?? [],
    titulo,
  );
}

type EligibleDocumentStudent = ReportStudentCandidate & {
  grupoModulo: ReporteGrupoModuloOption;
  moduloEstudiante: ReportStudentOption;
};

async function filterApprovedTitleStudents(candidates: ReportStudentCandidate[]) {
  const complete = candidates.filter((item): item is EligibleDocumentStudent => Boolean(
    item.grupoModulo?.modulo?.plan?.id && item.grupoModulo.grupo?.semestreId
    && item.moduloEstudiante?.matricula?.user?.id && !item.moduloEstudiante.matricula.archivado
    && !usesOpcionOcupacionalRules(item.grupoModulo.modulo.plan.carrera?.tipoCarrera?.nombre),
  ));
  const approved = await approvedTitleCandidates(complete.map(item => ({
    grupoModuloId: item.grupoModuloId, moduloId: item.grupoModulo.modulo!.id,
    matriculaId: item.moduloEstudiante.matriculaId, planId: item.grupoModulo.modulo!.plan!.id!,
    userId: item.moduloEstudiante.matricula!.user!.id,
  })));
  return complete.filter(item => approved.has(`${item.grupoModuloId}:${item.moduloEstudiante.matriculaId}`));
}

async function filterApprovedDocumentStudents(candidates: ReportStudentCandidate[]) {
  const complete = candidates.filter((item): item is EligibleDocumentStudent =>
    Boolean(item.grupoModulo?.modulo && item.grupoModulo.grupo?.semestreId && item.moduloEstudiante),
  );
  const approved = await approvedCertificateCandidates(complete.map(item => ({
    grupoModuloId: item.grupoModuloId, moduloId: item.grupoModulo.modulo!.id,
    semestreId: item.grupoModulo.grupo!.semestreId!, matriculaId: item.moduloEstudiante.matriculaId,
    occupational: usesOpcionOcupacionalRules(item.grupoModulo.modulo?.plan?.carrera?.tipoCarrera?.nombre),
  })));
  return complete.filter(item => approved.has(`${item.grupoModuloId}:${item.moduloEstudiante.matriculaId}`));
}

function groupTitleRows(rows: CertificadoTituloRow[], candidates: EligibleDocumentStudent[], documentos: CertificadoTituloDocumento[]) {
  const documentsByPlan = new Map<string, CertificadoTituloDocumento>();
  for (const document of documentos) {
    if (document.tipoDocumento !== "titulo") continue;
    const userId = document.moduloEstudiante?.matricula?.userId;
    const planId = document.grupoModulo?.modulo?.planId;
    const key = document.claveTituloPlan ?? (userId && planId ? titlePlanKey(userId, planId) : null);
    if (!key) continue;
    const current = documentsByPlan.get(key);
    if (!current || (!current.claveTituloPlan && (document.claveTituloPlan || document.id < current.id))) {
      documentsByPlan.set(key, document);
    }
  }
  const compare = new Intl.Collator("es", { numeric: true });
  const plans = new Map<string, { row: CertificadoTituloRow; semesters: Set<number>; groups: Set<number> }>();
  for (const [index, row] of rows.entries()) {
    const { grupoModulo, moduloEstudiante } = candidates[index];
    const plan = grupoModulo.modulo?.plan;
    const userId = moduloEstudiante.matricula?.user?.id;
    if (!plan?.id || !userId || row.semestreId === null) continue;
    const key = titlePlanKey(userId, plan.id);
    const period = cleanText(plan.periodoVigencia?.titulo || plan.version?.titulo);
    const planName = cleanText(plan.planEstudio) || `Plan ${period || plan.id}`;
    const programmeName = getCarreraName(grupoModulo) || "Programa de estudios";
    const group = plans.get(key) ?? { row, semesters: new Set<number>(), groups: new Set<number>() };
    group.semesters.add(row.semestreId);
    group.groups.add(row.grupoModuloId);
    const latest = compare.compare(row.semestreTitulo ?? "", group.row.semestreTitulo ?? "");
    if (!plans.has(key) || latest > 0 || (latest === 0 && row.grupoModuloId < group.row.grupoModuloId)) {
      group.row = { ...row, programaPlanNombre: `${programmeName} - ${planName}` };
    }
    plans.set(key, group);
  }
  return [...plans].map(([key, { row, semesters, groups }]) => {
    const document = documentsByPlan.get(key);
    return { ...row, id: `titulo:${key}`, semestreIds: [...semesters], grupoModuloIds: [...groups],
      documentoKey: document ? certificadoItemKey(document) : row.id };
  }).sort((a, b) => compare.compare(a.programaPlanNombre ?? "", b.programaPlanNombre ?? "")
    || compare.compare(a.estudianteNombre, b.estudianteNombre));
}

function formatDocumentOptions(candidates: EligibleDocumentStudent[], semestres: ReporteSemestre[], documentos: CertificadoTituloDocumento[], titulo = false) {
  const rows: CertificadoTituloRow[] = [];
  const grupoModuloById = new Map<number, {
    id: number;
    nombre: string;
    semestreId: number | null;
    semestreTitulo: string | null;
    moduloNombre: string;
  }>();
  for (const item of candidates) {
    const promedioFinal = item.promedioFinal ?? null;
    const grupoModulo = item.grupoModulo;
    const semestreId = grupoModulo.grupo?.semestreId ?? null;
    const semestreTitulo = grupoModulo.grupo?.semestre?.titulo ?? null;
    const codigo = semestreCodigo(semestreTitulo);
    const user = item.moduloEstudiante.matricula?.user ?? null;
    const moduloNombre = getModuloDisplayName(grupoModulo);
    const grupoNombre = certificadoGrupoModuloLabel(grupoModulo);
    grupoModuloById.set(grupoModulo.id, {
      id: grupoModulo.id,
      nombre: grupoNombre,
      semestreId: grupoModulo.grupo?.semestreId ?? null,
      semestreTitulo,
      moduloNombre,
    });
    rows.push({
      id: certificadoItemKey({ grupoModuloId: item.grupoModuloId, moduloEstudianteId: item.moduloEstudianteId }),
      grupoModuloId: item.grupoModuloId,
      moduloEstudianteId: item.moduloEstudianteId,
      matriculaId: item.moduloEstudiante.matriculaId,
      semestreId,
      semestreTitulo,
      semestreCodigo: codigo,
      estudianteNombre: getUserDisplayName(user) || `Matricula ${item.moduloEstudiante.matriculaId}`,
      apellidoPaterno: cleanText(user?.apellidoPaterno),
      dni: cleanText(user?.dni),
      grupoModuloNombre: grupoNombre,
      moduloNombre,
      promedioFinal,
      codigoInstitucional: item.moduloEstudiante.registros
        ?.find(registro => registro.grupoModuloId === item.grupoModuloId)?.codigoInstitucional ?? null,
    });
  }

  const estudiantes = titulo ? groupTitleRows(rows, candidates, documentos) : rows.sort((a, b) =>
    cleanText(a.semestreTitulo).localeCompare(cleanText(b.semestreTitulo), "es", { numeric: true })
    || cleanText(a.grupoModuloNombre).localeCompare(cleanText(b.grupoModuloNombre), "es", { numeric: true })
    || cleanText(a.estudianteNombre).localeCompare(cleanText(b.estudianteNombre), "es", { numeric: true }),
  );

  return {
    semestres,
    grupoModulos: Array.from(grupoModuloById.values()).sort((a, b) =>
      cleanText(a.semestreTitulo).localeCompare(cleanText(b.semestreTitulo), "es", { numeric: true })
      || cleanText(a.nombre).localeCompare(cleanText(b.nombre), "es", { numeric: true }),
    ),
    estudiantes,
    documentos,
  };
}

async function readDiplomaStudents(studentIds?: number[]) {
  const [{ data: { tiposCarrera, semestres } }, allowedSemestreIds] = await Promise.all([
    dataConnect.executeGraphqlRead<{
      tiposCarrera: Array<{ id: number; nombre: string | null }>;
      semestres: ReporteSemestre[];
    }, Record<string, never>>(`
      query DiplomaPeriodsAndCourseTypes {
        tiposCarrera: tipoCarreras(limit: 200) { id nombre }
        semestres(limit: 200) { id titulo inicio fin fechaCertificado }
      }
    `),
    getConfiguredSemestreConsultaIds(),
  ]);
  const allowed = new Set(allowedSemestreIds);
  const periods = semestres.filter(semestre => !allowed.size || allowed.has(semestre.id));
  const courseTypeIds = tiposCarrera.filter(tipo => usesOpcionOcupacionalRules(tipo.nombre)).map(tipo => tipo.id);
  if (!courseTypeIds.length || !periods.length) return { candidates: [], periods };

  const { data: { grupoModulos } } = await dataConnect.executeGraphqlRead<{
    grupoModulos: ReporteGrupoModuloOption[];
  }, { tipos: number[]; semestres: number[] }>(`
    query DiplomaGroups($tipos: [Int!]!, $semestres: [Int!]!) {
      grupoModulos(where: {
        grupo: { semestreId: { in: $semestres } },
        modulo: { plan: { carrera: { tipoCarreraId: { in: $tipos } } } }
      }, limit: 20000) { ...CertificateOptionGroup }
    }
    ${REPORT_GROUP_FRAGMENT}
  `, { variables: { tipos: courseTypeIds, semestres: periods.map(period => period.id) } });
  if (!grupoModulos.length) return { candidates: [], periods };

  const byId = new Map(grupoModulos.map(grupo => [grupo.id, grupo]));
  const legacyGroups = new Map<string, ReporteGrupoModuloOption | null>();
  for (const grupo of grupoModulos) {
    const key = `${grupo.grupoId}:${grupo.moduloId}`;
    legacyGroups.set(key, legacyGroups.has(key) ? null : grupo);
  }
  const students: Array<ReportStudentOption & Pick<ReporteEstudiante, "grupoModuloId" | "grupoId" | "moduloId">> = [];
  const pageSize = 5000;
  const groupFilter = `{ _or: [
    { grupoModuloId: { in: $grupos } },
    { grupoModuloId: { isNull: true }, grupoId: { in: $gruposLegacy }, moduloId: { in: $modulos } }
  ] }`;
  const studentFilter = studentIds ? `{ _and: [{ id: { in: $estudiantes } }, ${groupFilter}] }` : groupFilter;
  for (let offset = 0; ; offset += pageSize) {
    const { data } = await dataConnect.executeGraphqlRead<{
      modulosEstudiantes: typeof students;
    }, { grupos: number[]; gruposLegacy: number[]; modulos: number[]; offset: number; estudiantes?: number[] }>(`
      query DiplomaEnrollments($grupos: [Int!]!, $gruposLegacy: [Int!]!, $modulos: [Int!]!, $offset: Int!${studentIds ? ", $estudiantes: [Int!]!" : ""}) {
        modulosEstudiantes(where: ${studentFilter}, orderBy: [{ id: ASC }], limit: ${pageSize}, offset: $offset) {
          ...CertificateOptionStudent
          grupoModuloId grupoId moduloId
        }
      }
      ${REPORT_STUDENT_FRAGMENT}
    `, {
      variables: {
        grupos: [...byId.keys()],
        gruposLegacy: [...new Set(grupoModulos.map(grupo => grupo.grupoId))],
        modulos: [...new Set(grupoModulos.map(grupo => grupo.moduloId))],
        offset,
        ...(studentIds ? { estudiantes: studentIds } : {}),
      },
    });
    students.push(...data.modulosEstudiantes);
    if (data.modulosEstudiantes.length < pageSize) break;
  }
  const eligible = students.flatMap(student => {
    const grupoModulo = student.grupoModuloId
      ? byId.get(student.grupoModuloId)
      : legacyGroups.get(`${student.grupoId}:${student.moduloId}`);
    if (!grupoModulo || !student.matricula?.user || student.matricula.archivado) return [];
    return [{ grupoModulo, grupoModuloId: grupoModulo.id, moduloEstudiante: student, moduloEstudianteId: student.id }];
  });
  return { candidates: await filterApprovedDocumentStudents(eligible), periods };
}

async function listDiplomaOptions() {
  const [{ candidates, periods }, documentos] = await Promise.all([
    readDiplomaStudents(),
    listCertificadoTituloDocumentos("diploma"),
  ]);
  return formatDocumentOptions(candidates, periods, documentos);
}

async function listCertificadoTituloDocumentos(tipoDocumento: CertificadoTituloDownloadTipo) {
  const { data } = await dataConnect.executeGraphqlRead<
    { certificadoTituloDocumentos: CertificadoTituloDocumento[] },
    { tipoDocumento: CertificadoTituloDownloadTipo }
  >(LIST_CERTIFICADO_TITULO_DOCUMENTOS_QUERY, { variables: { tipoDocumento } });
  return data.certificadoTituloDocumentos ?? [];
}

const DIPLOMA_DOCUMENT_VERSION = "id: { eq: $id }, generadoEn: { eq: $gen }, pdfPath: { eq: $pdf }, excelPath: { eq: $word }";
const DIPLOMA_VERSION_DEFINITIONS = "$id: Int!, $gen: Timestamp, $pdf: String, $word: String";
const DIPLOMA_FILE_DEFINITIONS = "$semestreCodigo: String!, $generadoEn: Timestamp!, $excelPath: String!, $excelUrl: String!, $pdfPath: String!, $pdfUrl: String!";
const DIPLOMA_FILE_FIELDS = "semestreCodigo: $semestreCodigo, generadoEn: $generadoEn, excelPath: $excelPath, excelUrl: $excelUrl, pdfPath: $pdfPath, pdfUrl: $pdfUrl";
const diplomaDocumentVersion = (document: CertificadoTituloDocumento) => ({
  id: document.id,
  gen: document.generadoEn ?? null,
  pdf: document.pdfPath ?? null,
  word: document.excelPath ?? null,
});

async function generateDiplomas(items: ReturnType<typeof parseCertificadoTituloItems>, pdfProvider: ReportPdfProvider) {
  const [{ candidates, periods }, template] = await Promise.all([
    readDiplomaStudents([...new Set(items.map(item => item.moduloEstudianteId))]),
    readFile(DIPLOMA_WORD_TEMPLATE),
  ]);
  const byKey = new Map(candidates.map(item => [certificadoItemKey(item), item]));
  const byPeriod = new Map(periods.map(period => [period.id, period]));
  const generatedAt = new Date();
  const selected = items.map(item => {
    const candidate = byKey.get(certificadoItemKey(item));
    if (!candidate) {
      throw new https.HttpsError("failed-precondition", "El estudiante debe pertenecer a un módulo ocupacional y haber aprobado todas sus unidades didácticas.");
    }
    const { grupoModulo, moduloEstudiante } = candidate;
    const estudiante = getUserDisplayName(moduloEstudiante.matricula?.user);
    const docente = getPersonalName(grupoModulo.grupo?.personal);
    if (!estudiante || !docente) {
      throw new https.HttpsError("failed-precondition", `Completa el nombre del estudiante y del docente asignado en ${certificadoGrupoModuloLabel(grupoModulo)}.`);
    }
    return { ...item, grupoModulo, estudiante, docente };
  });
  const documentos: CertificadoTituloDocumento[] = [];

  for (const item of selected) {
    const { grupoModulo, grupoModuloId, moduloEstudianteId, estudiante, docente } = item;
    const period = byPeriod.get(grupoModulo.grupo!.semestreId!);
    const current = await findCertificadoTituloDocumento(grupoModuloId, moduloEstudianteId, "diploma");
    const inicio = formatCertificateModuleDate(grupoModulo.inicio || period?.inicio, false);
    const fin = formatCertificateModuleDate(grupoModulo.fin || period?.fin, true);
    const fechaEmision = toDateOnlyInputValue(period?.fechaCertificado ?? period?.fin);
    const modulo = getModuloDocumentName(grupoModulo, true);
    const carrera = upperText(getCarreraName(grupoModulo));
    const word = await fillWordTemplate(template, {
      "[estudiante]": upperText(estudiante),
      "[modulo]": modulo,
      "[carrera]": carrera !== modulo ? carrera || " " : " ",
      "[periodo]": inicio && fin ? `Desarrollado del ${inicio} al ${fin}.` : " ",
      "[fecha]": formatDateLong(fechaEmision || generatedAt),
      "[docente]": docente,
    });
    const pdf = await convertOfficeToPdf(word, "diploma-de-honor", "docx", pdfProvider);
    if ((await PDFDocument.load(pdf)).getPageCount() !== 1) {
      throw new https.HttpsError("failed-precondition", "El diploma supera una página. Revisa la longitud de los nombres del estudiante y del módulo.");
    }
    const base = `${certificadoTituloStorageBase("diploma", grupoModuloId, moduloEstudianteId)}-${randomUUID()}`;
    const paths = [`${base}.docx`, `${base}.pdf`];
    const name = cleanText(`diploma ${certificadoGrupoModuloLabel(grupoModulo)} - ${estudiante}`.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, " ")).replace(/[. ]+$/, "");
    try {
      const editable = await uploadBuffer(paths[0], word, WORD_CONTENT_TYPE, `${name}.docx`, "attachment");
      const view = await uploadBuffer(paths[1], pdf, "application/pdf", `${name}.pdf`);
      const files = {
        semestreCodigo: semestreCodigo(period?.titulo), generadoEn: generatedAt.toISOString(),
        excelPath: editable.path, excelUrl: editable.url, pdfPath: view.path, pdfUrl: view.url,
      };
      const document = { tipoDocumento: "diploma", grupoModuloId, moduloEstudianteId, ...files };
      if (current) {
        await dataConnect.executeGraphql(`
          mutation ReplaceDiploma(${DIPLOMA_VERSION_DEFINITIONS}, ${DIPLOMA_FILE_DEFINITIONS}) {
            certificadoTituloDocumento_updateMany(where: { ${DIPLOMA_DOCUMENT_VERSION} }, data: { ${DIPLOMA_FILE_FIELDS} })
              @check(expr: "this == 1", message: "${DIPLOMA_DOCUMENT_CHANGED}")
          }
        `, { variables: { ...diplomaDocumentVersion(current), ...files } });
        documentos.push({ ...document, id: current.id });
      } else {
        const { data } = await dataConnect.executeGraphql<{
          certificadoTituloDocumento_insert: unknown;
        }, typeof files & { grupoModuloId: number; moduloEstudianteId: number }>(`
          mutation InsertDiploma($grupoModuloId: Int!, $moduloEstudianteId: Int!, ${DIPLOMA_FILE_DEFINITIONS}) {
            certificadoTituloDocumento_insert(data: {
              tipoDocumento: "diploma", grupoModuloId: $grupoModuloId, moduloEstudianteId: $moduloEstudianteId, ${DIPLOMA_FILE_FIELDS}
            })
          }
        `, { variables: { grupoModuloId, moduloEstudianteId, ...files } });
        const id = getIdFromKeyOutput(data.certificadoTituloDocumento_insert);
        if (id === null) throw new Error("No se pudo leer el identificador del diploma guardado.");
        documentos.push({ ...document, id });
      }
    } catch (error) {
      const saved = await findCertificadoTituloDocumento(grupoModuloId, moduloEstudianteId, "diploma").catch(() => undefined);
      if (saved?.pdfPath === paths[1] && saved.excelPath === paths[0]) {
        documentos.push(saved);
      } else {
        if (saved !== undefined) await deleteCertificateFiles(paths);
        if (String(error).includes(DIPLOMA_DOCUMENT_CHANGED) || (saved && saved.pdfPath !== current?.pdfPath)) {
          throw new https.HttpsError("aborted", DIPLOMA_DOCUMENT_CHANGED);
        }
        throw error;
      }
    }
    if (current) await deleteCertificateFiles([current.pdfPath, current.excelPath]);
  }
  return documentos;
}

async function generateCertificadoPlanEstudios(templateBuffer: Buffer, input: {
  grupoModuloId: number;
  moduloEstudianteId: number;
  pdfProvider?: ReportPdfProvider;
}) {
  dataHelpers.datosGenerales = await getDatosGeneralesGlobales();
  const data = await buildReporteData(input.grupoModuloId);
  if (data.opcionOcupacional) {
    throw new https.HttpsError("failed-precondition", "Por ahora el certificado esta configurado para Programas de Estudios.");
  }
  const student = data.estudiantes.find((item) => item.id === input.moduloEstudianteId);
  if (!student) {
    throw new https.HttpsError("not-found", "No se encontro el estudiante en el grupo-modulo.");
  }
  const promedioFinal = efsrtPromedioMap(data).get(input.moduloEstudianteId);
  const sinEfsrt = await getBooleanAppSetting(CERTIFICATES_WITHOUT_EFSRT_KEY, false);
  if (!sinEfsrt && (typeof promedioFinal !== "number" || !Number.isFinite(promedioFinal) || promedioFinal < 13)) {
    throw new https.HttpsError("failed-precondition", "El estudiante no tiene promedio aprobatorio para generar certificado.");
  }

  const approved = await approvedCertificateCandidates([{
    grupoModuloId: input.grupoModuloId, moduloId: data.grupoModulo.moduloId,
    semestreId: data.grupoModulo.grupo?.semestreId ?? 0, matriculaId: student.matriculaId, occupational: data.opcionOcupacional,
  }]);
  if (!approved.has(`${input.grupoModuloId}:${student.matriculaId}`)) {
    throw new https.HttpsError("failed-precondition", "El estudiante debe tener todas las notas completas y promedio de 13 o más en cada unidad didáctica.");
  }

  const planId = data.grupoModulo.modulo?.plan?.id;
  if (!planId) throw new https.HttpsError("failed-precondition", "El modulo necesita un plan para numerar sus competencias y capacidades.");
  const curricularCodes = buildCurriculumDescendantCodes(await readCurriculumGraph(planId));
  const unitRows = buildCertificateUnitRows(data, student, curricularCodes);
  const useAvatars = await getBooleanAppSetting(certificadoTituloAvatarSettingKey("certificado"), true);
  const avatarUrl = useAvatars ? cleanText(student.matricula?.user?.avatar || "") : "";
  const generatedAt = new Date().toISOString();
  const certificado = await ensureCertificadoRegistro(data, student, generatedAt);
  const wordBuffer = await fillCertificateWord(
    templateBuffer,
    buildCertificateTokens(data, student, certificado.codigoInstitucional, promedioFinal),
    unitRows,
    await prepareCertificateAvatar(avatarUrl),
  );

  const baseName = `certificado-${input.grupoModuloId}-${input.moduloEstudianteId}`;
  const fileName = certificadoFileName(data, student);
  const pdfBuffer = await convertOfficeToPdf(wordBuffer, baseName, "docx", input.pdfProvider);
  const current = await findCertificadoTituloDocumento(input.grupoModuloId, input.moduloEstudianteId);
  const storageBase = `${certificadoTituloStorageBase("certificado", input.grupoModuloId, input.moduloEstudianteId)}-${randomUUID()}`;
  const wordPath = `${storageBase}.docx`;
  const pdfPath = `${storageBase}.pdf`;
  let documento: CertificadoTituloDocumento;
  try {
    const editable = await uploadBuffer(wordPath, wordBuffer, WORD_CONTENT_TYPE, `${fileName}.docx`);
    const pdf = await uploadBuffer(pdfPath, pdfBuffer, "application/pdf", `${fileName}.pdf`);
    documento = await upsertCertificadoTituloDocumento({
      certificadoId: certificado.id,
      codigoInstitucional: certificado.codigoInstitucional,
      tipoDocumento: "certificado",
      semestreCodigo: semestreCodigo(data.semestre?.titulo || data.grupoModulo.grupo?.semestre?.titulo),
      grupoModuloId: input.grupoModuloId,
      moduloEstudianteId: input.moduloEstudianteId,
      pdf,
      editable,
      generadoEn: generatedAt,
    }, current);
  } catch (error) {
    const saved = await findCertificadoTituloDocumento(input.grupoModuloId, input.moduloEstudianteId).catch(() => undefined);
    if (saved?.pdfPath === pdfPath && saved.excelPath === wordPath) return saved;
    if (saved !== undefined) await deleteCertificateFiles([pdfPath, wordPath]);
    if (String(error).includes(CERTIFICATE_DOCUMENT_CHANGED) || isCertificateSequenceConflict(error)) {
      throw new https.HttpsError("aborted", CERTIFICATE_DOCUMENT_CHANGED);
    }
    throw error;
  }
  if (current) await deleteCertificateFiles([current.pdfPath, current.excelPath]);
  return documento;
}

async function generateTituloPrograma(templates: Buffer[], input: {
  grupoModuloId: number; moduloEstudianteId: number; pdfProvider?: ReportPdfProvider;
  generatedAt: Date; tituloAnio?: string | null; titleIssueDate: string | null; reportNumber: number;
  reissueExisting?: boolean;
  keepPreviousFiles?: boolean;
}, processedPlans: Set<string>) {
  const data = await buildReporteData(input.grupoModuloId);
  if (data.opcionOcupacional) throw new https.HttpsError("failed-precondition", "Las plantillas de títulos corresponden a Programas de Estudios.");
  const student = data.estudiantes.find(row => row.id === input.moduloEstudianteId);
  if (!student) throw new https.HttpsError("not-found", "No se encontró al estudiante en el grupo-módulo.");
  const planId = data.grupoModulo.modulo?.plan?.id;
  const userId = student.matricula?.user?.id;
  if (!planId || !userId || student.matricula?.archivado) {
    throw new https.HttpsError("failed-precondition", "El estudiante debe tener una matrícula vigente y un programa de estudios registrado.");
  }
  const claveTituloPlan = titlePlanKey(userId, planId);
  if (processedPlans.has(claveTituloPlan)) return null;
  const approved = await approvedTitleCandidates([{
    grupoModuloId: input.grupoModuloId, moduloId: data.grupoModulo.moduloId,
    matriculaId: student.matriculaId, planId, userId,
  }]);
  if (!approved.has(`${input.grupoModuloId}:${student.matriculaId}`) &&
    !(input.reissueExisting && (await readTitlePlanDocuments(userId, planId))?.some(row =>
      row.tipoDocumento === "titulo" && row.generadoEn && row.pdfPath && row.excelPath))) {
    throw new https.HttpsError("failed-precondition", "El estudiante debe aprobar todas las unidades y EFSRT/PPP de todos los módulos del programa de estudios.");
  }
  const moduleCatalog = planId ? await dataConnect.executeGraphql<{
    planModulos: Array<{ orden?: number | null; modulo: { id: number; orden?: number | null; titulo?: string | null; horas?: number | null } }>;
    modulos: Array<{ id: number; orden?: number | null; titulo?: string | null; horas?: number | null }>;
  }, { planId: number }>(`query TitlePlanModules($planId:Int!){
    planModulos(where:{planId:{eq:$planId}},orderBy:[{orden:ASC},{id:ASC}],limit:100){orden modulo{id orden titulo horas}}
    modulos(where:{planId:{eq:$planId}},orderBy:[{orden:ASC},{id:ASC}],limit:100){id orden titulo horas}
  }`, { variables: { planId } }) : null;
  const modulos = moduleCatalog?.data.planModulos.length
    ? moduleCatalog.data.planModulos.map(row => row.modulo)
    : moduleCatalog?.data.modulos ?? [data.grupoModulo.modulo ?? {}];
  const { generatedAt, tituloAnio } = input;
  const user = student.matricula?.user;
  const tokenInput = {
    nombres: user?.nombre, apellidoPaterno: user?.apellidoPaterno, apellidoMaterno: user?.apellidoMaterno,
    nombreCompleto: user?.username, programa: getCarreraName(data.grupoModulo),
    directora: getPersonalName(data.semestre?.director), modulos, generatedAt, tituloAnio,
    titleIssueDate: input.titleIssueDate,
  };
  const resolutionNumber = programmeResolutionNumber(tokenInput.programa);
  if (resolutionNumber === undefined) throw new https.HttpsError("failed-precondition", "Falta el número de resolución del programa de estudios.");
  const fileName = certificadoFileName(data, student);
  const semestre = semestreCodigo(semestreTitulo(data));
  for (let attempt = 0; attempt < TITLE_SEQUENCE_ATTEMPTS; attempt++) {
    const previous = await readTitlePlanDocuments(userId, planId)
      ?? await readTitleDocuments(input.grupoModuloId, input.moduloEstudianteId);
    const previousTitle = previous.find(row => row.tipoDocumento === "titulo");
    if (previousTitle?.claveTituloPlan && previousTitle.claveTituloPlan !== claveTituloPlan) {
      throw new https.HttpsError("failed-precondition", "El grupo-módulo está vinculado a un título de otro plan.");
    }
    const anchor = previousTitle ?? previous[0] ?? input;
    const assigned = titleRegistrationParts(previousTitle?.registroTituloAsignado);
    const registration = assigned ?? titleRegistrationParts(previousTitle?.codigoInstitucional);
    const dni = registration?.dni ?? cleanText(user?.dni);
    if (!dni) throw new https.HttpsError("failed-precondition", "El estudiante debe tener un DNI registrado para generar el título.");
    const previousNumber = isValidTitleNumber(previousTitle?.numeroTitulo) ? previousTitle.numeroTitulo : null;
    const registrationYear = titleRegistrationYear(previousTitle) || titleYear(generatedAt);
    const previousResolution = previous.find(row => row.tipoDocumento === "resolucion-expedito");
    const previousExpedito = isValidTitleNumber(previousResolution?.numeroExpedito) ? previousResolution.numeroExpedito : null;
    const anioExpedito = previousResolution?.anioExpedito ?? getDateOnlyParts(input.titleIssueDate)?.year ?? titleYear(generatedAt);
    const [counter, expeditoCounter] = await Promise.all([readTitleSequence(), readTitleSequence("expedito")]);
    const expeditoEnabled = titleNumberSettings(expeditoCounter, anioExpedito, undefined, "expedito").enabled;
    const [occupied, occupiedExpedito] = await Promise.all([
      counter?.boolValue && previousNumber === null ? occupiedTitleNumbers(registrationYear) : new Set<number>(),
      expeditoEnabled && previousExpedito === null ? occupiedTitleNumbers(anioExpedito, "expedito") : new Set<number>(),
    ]);
    const settings = titleNumberSettings(counter, registrationYear, occupied);
    const advance = titleSequenceAdvance(counter, previousNumber, registrationYear, occupied);
    const numeroTitulo = assigned?.number ?? (settings.enabled ? previousNumber ?? settings.nextNumber : null);
    const expedienteNumber = expeditoEnabled
      ? previousExpedito ?? titleNumberSettings(expeditoCounter, anioExpedito, occupiedExpedito, "expedito").nextNumber : null;
    const advanceExpedito = titleSequenceAdvance(expeditoCounter, previousExpedito, anioExpedito, occupiedExpedito, "expedito");
    const tokens = buildTitleTokens({ ...tokenInput, dni, registrationYear, numeroTitulo, resolutionNumber,
      expedienteNumber, reportNumber: input.reportNumber });
    try {
      const documents = await publishTitleDocuments(templates, tokens, {
        ...input, grupoModuloId: anchor.grupoModuloId, moduloEstudianteId: anchor.moduloEstudianteId,
      }, previous, {
        numeroTitulo: previousNumber ?? numeroTitulo, registrationYear, claveTituloPlan,
        registroTituloAsignado: previousTitle?.registroTituloAsignado ?? null, fileName,
        semestre: previousTitle?.semestreCodigo ?? semestre, advance, advanceExpedito, anioExpedito,
        numeroExpedito: previousExpedito ?? expedienteNumber,
      });
      processedPlans.add(claveTituloPlan);
      return documents;
    } catch (error) {
      if (!isTitleSequenceConflict(error)) throw error;
    }
  }
  throw new https.HttpsError("aborted", "El siguiente número de título cambió. Vuelve a generar el título.");
}

async function publishTitleDocuments(templates: Buffer[], tokens: ReturnType<typeof buildTitleTokens>, input: {
  grupoModuloId: number; moduloEstudianteId: number; pdfProvider?: ReportPdfProvider; generatedAt: Date; keepPreviousFiles?: boolean;
}, previous: TitleDocument[], details: {
  numeroTitulo: number | null; registrationYear: number; registroTituloAsignado: string | null; claveTituloPlan: string;
  numeroExpedito: number | null; anioExpedito: number;
  fileName: string; semestre: string; advance: ReturnType<typeof titleSequenceAdvance>; advanceExpedito: ReturnType<typeof titleSequenceAdvance>;
}) {
  const storageBase = `${certificadoTituloStorageBase("titulo", input.grupoModuloId, input.moduloEstudianteId)}-${randomUUID()}`;
  const prepared: Omit<TitleDocument, "id">[] = [];
  const paths: string[] = [];
  try {
    for (const [index, tipoDocumento] of TITLE_DOCUMENT_TYPES.entries()) {
      const word = await fillWordTemplate(templates[index], tokens[tipoDocumento]);
      const base = `${storageBase}-${tipoDocumento}`;
      const pdfBuffer = await convertOfficeToPdf(word, tipoDocumento, "docx", input.pdfProvider);
      const fileName = details.fileName.replace(/^certificado /, `${tipoDocumento} `);
      paths.push(`${base}.docx`, `${base}.pdf`);
      const editable = await uploadBuffer(`${base}.docx`, word, WORD_CONTENT_TYPE, `${fileName}.docx`);
      const pdf = await uploadBuffer(`${base}.pdf`, pdfBuffer, "application/pdf", `${fileName}.pdf`);
      prepared.push({ tipoDocumento, grupoModuloId: input.grupoModuloId, moduloEstudianteId: input.moduloEstudianteId,
        ...(tipoDocumento === "titulo" ? {
          numeroTitulo: details.numeroTitulo,
          anioRegistroTitulo: details.registrationYear,
          registroTituloAsignado: details.registroTituloAsignado,
          claveTituloPlan: details.claveTituloPlan,
          codigoInstitucional: tokens.titulo["[codigo registro institucional]"] ?? null,
        } : { numeroExpedito: details.numeroExpedito, anioExpedito: details.anioExpedito }),
        semestreCodigo: details.semestre, generadoEn: input.generatedAt.toISOString(),
        pdfPath: pdf.path, pdfUrl: pdf.url, excelPath: editable.path, excelUrl: editable.url });
    }
    await saveTitleDocuments(prepared, previous, details.advance, details.advanceExpedito);
  } catch (error) {
    const saved = await readTitleDocuments(input.grupoModuloId, input.moduloEstudianteId).catch(() => undefined);
    if (saved?.length === 2 && prepared.length === 2 && prepared.every(row => saved.some(current => current.pdfPath === row.pdfPath && current.excelPath === row.excelPath))) return saved;
    if (saved !== undefined) await deleteCertificateFiles(paths);
    if (isTitleSequenceConflict(error)) throw error;
    if (String(error).includes(TITLE_DOCUMENT_CHANGED) || isCertificateSequenceConflict(error)) throw new https.HttpsError("aborted", TITLE_DOCUMENT_CHANGED);
    throw error;
  }
  if (!input.keepPreviousFiles) await deleteCertificateFiles(previous.flatMap(row => [row.pdfPath, row.excelPath]));
  return readTitleDocuments(input.grupoModuloId, input.moduloEstudianteId);
}

async function buildReporteData(grupoModuloId: number) {
  const contextResponse = await dataConnect.executeGraphql<{
    grupoModulo: Pick<ReporteGrupoModuloOption, "id" | "grupoId" | "moduloId" | "grupo"> | null;
  }, { grupoModuloId: number }>(
    `query ReporteGrupoModuloSeed($grupoModuloId: Int!) {
      grupoModulo(id: $grupoModuloId) {
        id
        transitabilidad
        numeroTransitabilidad
        grupoId
        moduloId
        grupo { semestreId }
      }
    }`,
    { variables: { grupoModuloId } },
  );
  const seed = contextResponse.data.grupoModulo;
  if (!seed?.grupoId || !seed.moduloId || !seed.grupo?.semestreId) {
    throw new https.HttpsError("not-found", "No se encontro el grupo-modulo solicitado.");
  }

  const response = await dataConnect.executeGraphql<
    ReporteDetalleData & {
      grupoModulos: ReporteGrupoModuloOption[];
      semestres: ReporteSemestre[];
    },
    { grupoModuloId: number; grupoId: number; moduloId: number; semestreId: number }
  >(
    REPORTE_DETALLE_QUERY,
    {
      variables: {
        grupoModuloId,
        grupoId: seed.grupoId,
        moduloId: seed.moduloId,
        semestreId: seed.grupo.semestreId,
      },
    },
  );

  const grupoModulo = response.data.grupoModulo;
  if (!grupoModulo) throw new https.HttpsError("not-found", "No se encontro el grupo-modulo solicitado.");
  await applyPeriodSelection(response.data, seed.moduloId, seed.grupo.semestreId, usesOpcionOcupacionalRules(grupoModulo.modulo?.plan?.carrera?.tipoCarrera?.nombre));
  const unidadIds = buildUnidadIds(response.data);
  const unidadIdSet = new Set(unidadIds);
  const unidadesById = new Map((response.data.unidadesDidacticas ?? []).map((unidad) => [unidad.id, unidad]));
  const unidades = unidadIds
    .map((id) => unidadesById.get(id))
    .filter((unidad): unidad is ReporteUnidad => Boolean(unidad))
    .map((unidad) => ({ ...unidad, competencia: response.data.competenciaUnidadesDidacticas.find((link) => link.unidadDidacticaId === unidad.id)?.competencia }));
  const capacidades = (response.data.capacidadesTerminales ?? [])
    .filter((capacidad) => capacidad.unidadDidacticaId && unidadIdSet.has(capacidad.unidadDidacticaId))
    .sort((a, b) =>
      unidadIds.indexOf(a.unidadDidacticaId ?? -1) - unidadIds.indexOf(b.unidadDidacticaId ?? -1) ||
      getAcademicOrder(a) - getAcademicOrder(b) ||
      a.id - b.id,
    );
  const estudiantes = mergeReporteEstudiantesForGrupoModulo(
    grupoModuloId,
    response.data.modulosEstudiantesByGrupoModulo ?? [],
    response.data.modulosEstudiantesLegacy ?? [],
  )
    .filter((student) => !student.matricula?.archivado)
    .sort((a, b) => getStudentName(a).localeCompare(getStudentName(b), "es", { numeric: true }));
  const matriculaIds = new Set(estudiantes.map((student) => student.matriculaId));
  const moduloEstudianteIds = new Set(estudiantes.map((student) => student.id));
  const capacidadIds = new Set(capacidades.map((capacidad) => capacidad.id));

  return {
    grupoModulo,
    semestre: response.data.semestres?.[0] ?? grupoModulo.grupo?.semestre ?? null,
    unidades,
    capacidades,
    estudiantes,
    promediosUnidad: (response.data.unidadesDidacticasEstudiantes ?? [])
      .filter((item) => item.unidadDidacticaId && unidadIdSet.has(item.unidadDidacticaId) && matriculaIds.has(item.matriculaId)),
    promediosCapacidad: (response.data.capacidadesTerminalesEstudiantes ?? [])
      .filter((item) => item.capacidadTerminalId && capacidadIds.has(item.capacidadTerminalId) && matriculaIds.has(item.matriculaId)),
    promediosEfsrt: (response.data.efsrtPppEstudiantes ?? [])
      .filter((item) => moduloEstudianteIds.has(item.moduloEstudianteId)),
    seccion: computeSection(grupoModulo, response.data.grupoModulos ?? []),
    opcionOcupacional: usesOpcionOcupacionalRules(grupoModulo.modulo?.plan?.carrera?.tipoCarrera?.nombre),
  } satisfies ReporteDocumentoData;
}

async function getGrupoModuloIdsForSemestre(semestreId: number) {
  const response = await dataConnect.executeGraphql<{
    grupoModulos: ReporteGrupoModuloOption[];
  }, { semestreId: number }>(
    `query ReporteGrupoModulosBySemestre($semestreId: Int!) {
      grupoModulos(limit: 5000) {
        id
        transitabilidad
        numeroTransitabilidad
        nombre
        orden
        grupoId
        moduloId
        grupo { semestreId turnoNombre turno { nombre } nombreDisplay }
        modulo { titulo tituloComercial }
      }
    }`,
    { variables: { semestreId } },
  );
  return (response.data.grupoModulos ?? [])
    .filter((item) => item.grupo?.semestreId === semestreId)
    .sort((a, b) =>
      turnoRank(a.grupo?.turno?.nombre || a.grupo?.turnoNombre) - turnoRank(b.grupo?.turno?.nombre || b.grupo?.turnoNombre)
      || getModuloName(a).localeCompare(getModuloName(b), "es", { numeric: true })
      || a.id - b.id,
    )
    .map((item) => item.id);
}

function selectTemplate(tipoDocumento: ReportDocumentType, reportes: ReporteDocumentoData[]): ReportTemplate {
  const first = reportes[0];
  if (tipoDocumento === "nomina") {
    return first?.opcionOcupacional ? TEMPLATES.nominaOpcion : TEMPLATES.nominaPrograma;
  }
  return first?.opcionOcupacional ? TEMPLATES.actaOpcion : TEMPLATES.actaPrograma;
}

function safeWorksheetName(value: string, used: Set<string>) {
  const firstName = cleanText(value || "Docente").split(/\s+/)[0] || "Docente";
  const base = firstName
    .replace(/[:\\/?*[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31) || "Docente";
  let name = base;
  let index = 2;
  while (used.has(name.toLocaleLowerCase("es-PE"))) {
    const suffix = `${index}`;
    name = `${base.slice(0, Math.max(1, 31 - suffix.length))}${suffix}`;
    index += 1;
  }
  used.add(name.toLocaleLowerCase("es-PE"));
  return name;
}

async function docenteNameByGrupoModuloId() {
  const response = await dataConnect.executeGraphql<{
    grupoModulos: ReporteGrupoModuloOption[];
  }, Record<string, never>>(
    `query ReporteGrupoModuloDocentesManual {
      grupoModulos(limit: 10000) {
        id
        transitabilidad
        numeroTransitabilidad
        grupo {
          personal {
            id
            displayName
            user { username nombre apellidoPaterno apellidoMaterno }
          }
        }
      }
    }`,
    {},
  );
  return new Map((response.data.grupoModulos ?? []).map((item) => [item.id, getPersonalName(item.grupo?.personal) || "Docente"]));
}

async function combinePdfBuffers(buffers: Buffer[]) {
  const target = await PDFDocument.create();
  for (const buffer of buffers) {
    const source = await PDFDocument.load(buffer);
    const pages = await target.copyPages(source, source.getPageIndices());
    pages.forEach((page) => target.addPage(page));
  }
  return Buffer.from(await target.save());
}

function replaceXmlPart(xml: string, partRegex: RegExp, nextPart: string) {
  const match = xml.match(partRegex);
  if (!match?.[0]) return xml;
  return `${xml.slice(0, match.index)}${nextPart}${xml.slice((match.index ?? 0) + match[0].length)}`;
}

function updateXmlCountTag(sectionXml: string, count: number) {
  return sectionXml.replace(/^<\w+\b[^>]*>/i, (tag) => setXmlAttribute(tag, "count", String(count)));
}

function childTags(sectionXml: string, regex: RegExp) {
  return sectionXml.match(new RegExp(regex.source, "gi")) ?? [];
}

function parseSharedStringItems(xml: string | undefined): string[] {
  if (!xml) return [];
  return xml.match(/<si\b[^>]*>[\s\S]*?<\/si>/gi) ?? [];
}

function writeSharedStringItems(zip: JSZip, items: string[]) {
  const current = zip.file("xl/sharedStrings.xml");
  const content = current
    ? undefined
    : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="0" uniqueCount="0"></sst>';

  return (async () => {
    const originalXml = await current?.async("string") ?? content ?? "";
    const nextXml = originalXml
      .replace(/<sst\b[^>]*>/i, (tag) =>
        setXmlAttribute(setXmlAttribute(tag, "count", String(items.length)), "uniqueCount", String(items.length)),
      )
      .replace(/<si\b[^>]*>[\s\S]*?<\/si>/gi, "")
      .replace(/<\/sst>\s*$/i, `${items.join("")}</sst>`);
    zip.file("xl/sharedStrings.xml", nextXml);
  })();
}

function remapSharedStringIndexes(sheetXml: string, indexMap: Map<number, number>) {
  return sheetXml.replace(/(<c\b[^>]*\bt="s"[^>]*>[\s\S]*?<v>)(\d+)(<\/v>[\s\S]*?<\/c>)/gi, (_match, start, rawIndex, end) => {
    const nextIndex = indexMap.get(Number(rawIndex));
    return `${start}${nextIndex ?? rawIndex}${end}`;
  });
}

function nextWorkbookRelId(relsXml: string) {
  let max = 0;
  for (const rel of relsXml.match(/<Relationship\b[^>]*>/g) ?? []) {
    const id = parseAttributes(rel).get("Id") ?? "";
    const numeric = Number(/^rId(\d+)$/i.exec(id)?.[1] ?? 0);
    if (numeric > max) max = numeric;
  }
  return `rId${max + 1}`;
}

function nextWorksheetNumber(zip: JSZip) {
  let max = 0;
  for (const path of Object.keys(zip.files)) {
    const numeric = Number(/^xl\/worksheets\/sheet(\d+)\.xml$/i.exec(path)?.[1] ?? 0);
    if (numeric > max) max = numeric;
  }
  return max + 1;
}

function maxSheetId(workbookXml: string) {
  let max = 0;
  for (const sheet of workbookXml.match(/<sheet\b[^>]*>/g) ?? []) {
    const numeric = Number(parseAttributes(sheet).get("sheetId") ?? 0);
    if (numeric > max) max = numeric;
  }
  return max;
}

function sheetCount(workbookXml: string) {
  return workbookXml.match(/<sheet\b[^>]*>/g)?.length ?? 0;
}

function xmlUnescape(value: string) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function definedNameRangeOnly(formula: string) {
  const cleanFormula = xmlUnescape(formula).trim();
  const separatorIndex = cleanFormula.indexOf("!");
  return separatorIndex >= 0 ? cleanFormula.slice(separatorIndex + 1) : cleanFormula;
}

function getWorkbookPrintArea(workbookXml: string) {
  for (const definedName of workbookXml.match(/<definedName\b[^>]*>[\s\S]*?<\/definedName>/gi) ?? []) {
    const startTag = definedName.match(/^<definedName\b[^>]*>/i)?.[0] ?? "";
    const attrs = parseAttributes(startTag);
    if (attrs.get("name") !== "_xlnm.Print_Area") continue;
    const value = definedName.replace(/^<definedName\b[^>]*>/i, "").replace(/<\/definedName>\s*$/i, "");
    return definedNameRangeOnly(value);
  }
  return "";
}

function upsertWorkbookPrintArea(workbookXml: string, sheetName: string, localSheetId: number, printAreaRange: string) {
  if (!printAreaRange) return workbookXml;
  const formula = `${quoteSheetName(sheetName)}!${printAreaRange}`;
  const entry = `<definedName name="_xlnm.Print_Area" localSheetId="${localSheetId}">${xmlEscape(formula)}</definedName>`;
  let replaced = false;
  const nextXml = workbookXml.replace(/<definedName\b[^>]*>[\s\S]*?<\/definedName>/gi, (definedName) => {
    const startTag = definedName.match(/^<definedName\b[^>]*>/i)?.[0] ?? "";
    const attrs = parseAttributes(startTag);
    const currentLocalSheetId = attrs.get("localSheetId") ?? "0";
    if (attrs.get("name") !== "_xlnm.Print_Area" || currentLocalSheetId !== String(localSheetId)) return definedName;
    replaced = true;
    return entry;
  });
  if (replaced) return nextXml;
  if (/<definedNames\b[^>]*>/i.test(workbookXml)) {
    return workbookXml.replace(/<\/definedNames>/i, `${entry}</definedNames>`);
  }
  return workbookXml.replace(/<\/sheets>/i, `</sheets><definedNames>${entry}</definedNames>`);
}

function ensureWorksheetContentType(contentTypesXml: string, sheetPath: string) {
  const partName = `/${sheetPath}`;
  if (contentTypesXml.includes(`PartName="${partName}"`)) return contentTypesXml;
  const override = `<Override PartName="${xmlEscape(partName)}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`;
  return contentTypesXml.replace(/<\/Types>\s*$/i, `${override}</Types>`);
}

function contentTypeForPart(contentTypesXml: string, path: string) {
  const partName = `/${path}`;
  for (const override of contentTypesXml.match(/<Override\b[^>]*>/g) ?? []) {
    const attrs = parseAttributes(override);
    if (attrs.get("PartName") === partName) return { contentType: attrs.get("ContentType") ?? "", override: true };
  }
  const extension = path.includes(".") ? path.slice(path.lastIndexOf(".") + 1).toLowerCase() : "";
  for (const defaultType of contentTypesXml.match(/<Default\b[^>]*>/g) ?? []) {
    const attrs = parseAttributes(defaultType);
    if ((attrs.get("Extension") ?? "").toLowerCase() === extension) return { contentType: attrs.get("ContentType") ?? "", override: false };
  }
  return null;
}

function ensurePartContentType(contentTypesXml: string, path: string, sourceInfo: { contentType: string; override: boolean } | null) {
  if (!sourceInfo?.contentType) return contentTypesXml;
  const partName = `/${path}`;
  if (contentTypesXml.includes(`PartName="${partName}"`)) return contentTypesXml;
  if (!sourceInfo.override) {
    const extension = path.includes(".") ? path.slice(path.lastIndexOf(".") + 1).toLowerCase() : "";
    const hasDefault = (contentTypesXml.match(/<Default\b[^>]*>/g) ?? []).some((defaultType) =>
      (parseAttributes(defaultType).get("Extension") ?? "").toLowerCase() === extension,
    );
    if (hasDefault) return contentTypesXml;
    const defaultType = `<Default Extension="${xmlEscape(extension)}" ContentType="${xmlEscape(sourceInfo.contentType)}"/>`;
    return contentTypesXml.replace(/<Override\b/i, `${defaultType}<Override`);
  }
  const override = `<Override PartName="${xmlEscape(partName)}" ContentType="${xmlEscape(sourceInfo.contentType)}"/>`;
  return contentTypesXml.replace(/<\/Types>\s*$/i, `${override}</Types>`);
}

function getRelationTargets(relsXml: string, relsPath: string) {
  const targets: Array<{ id: string; target: string; normalized: string }> = [];
  for (const rel of relsXml.match(/<Relationship\b[^>]*>/g) ?? []) {
    const attrs = parseAttributes(rel);
    const id = attrs.get("Id");
    const target = attrs.get("Target");
    if (!id || !target || target.startsWith("http://") || target.startsWith("https://")) continue;
    targets.push({ id, target, normalized: normalizeZipPath(relsPath.replace("/_rels/", "/").replace(/\.rels$/i, ""), target) });
  }
  return targets;
}

function remapWorksheetStyleIndexes(sheetXml: string, styleMap: Map<number, number>) {
  return sheetXml.replace(/<c\b[^>]*>/gi, (tag) => {
    const attrs = parseAttributes(tag);
    const style = attrs.get("s");
    if (style === undefined) return tag;
    const nextStyle = styleMap.get(Number(style));
    return nextStyle === undefined ? tag : setXmlAttribute(tag, "s", String(nextStyle));
  });
}

function xmlSection(xml: string, name: string) {
  return xml.match(new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?<\\/${name}>`, "i"))?.[0] ?? "";
}

function appendStyleSection(
  targetStylesXml: string,
  sourceStylesXml: string,
  sectionName: string,
  tagRegex: RegExp,
  transform: (tag: string, index: number) => string = (tag) => tag,
) {
  const targetSection = xmlSection(targetStylesXml, sectionName);
  const sourceSection = xmlSection(sourceStylesXml, sectionName);
  const targetTags = childTags(targetSection, tagRegex);
  const sourceTags = childTags(sourceSection, tagRegex);
  const offset = targetTags.length;
  const map = new Map<number, number>();
  sourceTags.forEach((_tag, index) => map.set(index, offset + index));
  if (!targetSection || sourceTags.length === 0) return { xml: targetStylesXml, map };
  const additions = sourceTags.map(transform).join("");
  const nextSection = updateXmlCountTag(
    targetSection.replace(new RegExp(`</${sectionName}>\\s*$`, "i"), `${additions}</${sectionName}>`),
    targetTags.length + sourceTags.length,
  );
  return { xml: replaceXmlPart(targetStylesXml, new RegExp(`<${sectionName}\\b[^>]*>[\\s\\S]*?<\\/${sectionName}>`, "i"), nextSection), map };
}

function appendNumFmts(targetStylesXml: string, sourceStylesXml: string) {
  const targetSection = xmlSection(targetStylesXml, "numFmts");
  const sourceSection = xmlSection(sourceStylesXml, "numFmts");
  const targetTags = targetSection.match(/<numFmt\b[^>]*\/>/gi) ?? [];
  const sourceTags = sourceSection.match(/<numFmt\b[^>]*\/>/gi) ?? [];
  const formatByCode = new Map<string, number>();
  let maxId = 163;
  for (const tag of targetTags) {
    const attrs = parseAttributes(tag);
    const id = Number(attrs.get("numFmtId") ?? 0);
    const code = attrs.get("formatCode") ?? "";
    if (id > maxId) maxId = id;
    if (code) formatByCode.set(code, id);
  }
  const map = new Map<number, number>();
  const additions: string[] = [];
  for (const tag of sourceTags) {
    const attrs = parseAttributes(tag);
    const oldId = Number(attrs.get("numFmtId") ?? 0);
    const code = attrs.get("formatCode") ?? "";
    if (!oldId || !code) continue;
    const existing = formatByCode.get(code);
    if (existing) {
      map.set(oldId, existing);
      continue;
    }
    maxId += 1;
    map.set(oldId, maxId);
    formatByCode.set(code, maxId);
    additions.push(setXmlAttribute(tag, "numFmtId", String(maxId)));
  }
  if (additions.length === 0) return { xml: targetStylesXml, map };
  if (!targetSection) {
    const section = `<numFmts count="${additions.length}">${additions.join("")}</numFmts>`;
    return { xml: targetStylesXml.replace(/<fonts\b/i, `${section}<fonts`), map };
  }
  const nextSection = updateXmlCountTag(
    targetSection.replace(/<\/numFmts>\s*$/i, `${additions.join("")}</numFmts>`),
    targetTags.length + additions.length,
  );
  return { xml: replaceXmlPart(targetStylesXml, /<numFmts\b[^>]*>[\s\S]*?<\/numFmts>/i, nextSection), map };
}

async function mergeWorkbookStyles(targetZip: JSZip, sourceZip: JSZip) {
  let targetStylesXml = await targetZip.file("xl/styles.xml")?.async("string");
  const sourceStylesXml = await sourceZip.file("xl/styles.xml")?.async("string");
  if (!targetStylesXml || !sourceStylesXml) return new Map<number, number>();

  const numFmtResult = appendNumFmts(targetStylesXml, sourceStylesXml);
  targetStylesXml = numFmtResult.xml;

  const fonts = appendStyleSection(targetStylesXml, sourceStylesXml, "fonts", FONT_XML_REGEX);
  targetStylesXml = fonts.xml;
  const fills = appendStyleSection(targetStylesXml, sourceStylesXml, "fills", /<fill\b[^>]*\/>|<fill\b[^>]*>[\s\S]*?<\/fill>/gi);
  targetStylesXml = fills.xml;
  const borders = appendStyleSection(targetStylesXml, sourceStylesXml, "borders", /<border\b[^>]*\/>|<border\b[^>]*>[\s\S]*?<\/border>/gi);
  targetStylesXml = borders.xml;
  const cellStyleXfs = appendStyleSection(targetStylesXml, sourceStylesXml, "cellStyleXfs", XF_XML_REGEX);
  targetStylesXml = cellStyleXfs.xml;

  const cellXfs = appendStyleSection(targetStylesXml, sourceStylesXml, "cellXfs", XF_XML_REGEX, (xf) => {
    let nextXf = xf;
    const attrs = parseAttributes(xf.match(/^<xf\b[^>]*>/i)?.[0] ?? xf);
    const fontId = attrs.get("fontId");
    const fillId = attrs.get("fillId");
    const borderId = attrs.get("borderId");
    const xfId = attrs.get("xfId");
    const numFmtId = attrs.get("numFmtId");
    if (fontId !== undefined) nextXf = setXmlAttribute(nextXf, "fontId", String(fonts.map.get(Number(fontId)) ?? fontId));
    if (fillId !== undefined) nextXf = setXmlAttribute(nextXf, "fillId", String(fills.map.get(Number(fillId)) ?? fillId));
    if (borderId !== undefined) nextXf = setXmlAttribute(nextXf, "borderId", String(borders.map.get(Number(borderId)) ?? borderId));
    if (xfId !== undefined) nextXf = setXmlAttribute(nextXf, "xfId", String(cellStyleXfs.map.get(Number(xfId)) ?? xfId));
    if (numFmtId !== undefined) nextXf = setXmlAttribute(nextXf, "numFmtId", String(numFmtResult.map.get(Number(numFmtId)) ?? numFmtId));
    return nextXf;
  });
  targetStylesXml = cellXfs.xml;
  targetZip.file("xl/styles.xml", targetStylesXml);
  return cellXfs.map;
}

async function copyWorksheetRels(
  targetZip: JSZip,
  sourceZip: JSZip,
  sourceSheetPath: string,
  targetSheetPath: string,
  targetSheetNumber: number,
  contentTypesXml: string,
) {
  const sourceRelsPath = sourceSheetPath.replace("xl/worksheets/", "xl/worksheets/_rels/") + ".rels";
  const sourceRelsXml = await sourceZip.file(sourceRelsPath)?.async("string");
  if (!sourceRelsXml) return contentTypesXml;
  const sourceContentTypesXml = await sourceZip.file("[Content_Types].xml")?.async("string") ?? "";

  let nextRelsXml = sourceRelsXml;
  for (const relation of getRelationTargets(sourceRelsXml, sourceRelsPath)) {
    const sourceFile = sourceZip.file(relation.normalized);
    const sourceBuffer = await sourceFile?.async("nodebuffer");
    if (!sourceFile || !sourceBuffer) continue;

    const extension = relation.normalized.includes(".") ? relation.normalized.slice(relation.normalized.lastIndexOf(".")) : "";
    let targetPath = relation.normalized;
    if (/^xl\/drawings\/drawing\d+\.xml$/i.test(relation.normalized)) {
      targetPath = `xl/drawings/drawing${targetSheetNumber}${extension}`;
    } else if (/^xl\/printerSettings\/printerSettings\d+\.bin$/i.test(relation.normalized)) {
      targetPath = `xl/printerSettings/printerSettings${targetSheetNumber}${extension}`;
    } else if (/^xl\/media\/image\d+\./i.test(relation.normalized)) {
      targetPath = `xl/media/image${targetSheetNumber}-${basename(relation.normalized)}`;
    }
    targetZip.file(targetPath, sourceBuffer);
    contentTypesXml = ensurePartContentType(contentTypesXml, targetPath, contentTypeForPart(sourceContentTypesXml, relation.normalized));
    nextRelsXml = nextRelsXml.replace(`Target="${relation.target}"`, `Target="${targetPath.startsWith("xl/") ? `../${targetPath.slice(3)}` : targetPath}"`);

    const nestedRelsPath = relation.normalized.replace(/\/([^/]+)$/i, "/_rels/$1.rels");
    const nestedRelsXml = await sourceZip.file(nestedRelsPath)?.async("string");
    if (nestedRelsXml) {
      let nextNestedRelsXml = nestedRelsXml;
      for (const nestedRelation of getRelationTargets(nestedRelsXml, nestedRelsPath)) {
        const nestedSourceFile = sourceZip.file(nestedRelation.normalized);
        const nestedSourceBuffer = await nestedSourceFile?.async("nodebuffer");
        if (!nestedSourceFile || !nestedSourceBuffer) continue;
        const nestedTargetPath = /^xl\/media\/image\d+\./i.test(nestedRelation.normalized)
          ? `xl/media/image${targetSheetNumber}-${basename(nestedRelation.normalized)}`
          : nestedRelation.normalized;
        targetZip.file(nestedTargetPath, nestedSourceBuffer);
        contentTypesXml = ensurePartContentType(contentTypesXml, nestedTargetPath, contentTypeForPart(sourceContentTypesXml, nestedRelation.normalized));
        nextNestedRelsXml = nextNestedRelsXml.replace(
          `Target="${nestedRelation.target}"`,
          `Target="${nestedTargetPath.startsWith("xl/") ? `../${nestedTargetPath.slice(3)}` : nestedTargetPath}"`,
        );
      }
      const targetNestedRelsPath = targetPath.replace(/\/([^/]+)$/i, "/_rels/$1.rels");
      targetZip.file(targetNestedRelsPath, nextNestedRelsXml);
    }
  }

  const targetRelsPath = targetSheetPath.replace("xl/worksheets/", "xl/worksheets/_rels/") + ".rels";
  targetZip.file(targetRelsPath, nextRelsXml);
  return contentTypesXml;
}

async function combineExcelBuffers(items: Array<{ buffer: Buffer; sheetName: string }>) {
  if (items.length === 0) {
    throw new https.HttpsError("invalid-argument", "No hay archivos Excel para combinar.");
  }

  const target = await JSZip.loadAsync(items[0].buffer);
  const usedNames = new Set<string>();
  const targetSharedStrings: string[] = parseSharedStringItems(await target.file("xl/sharedStrings.xml")?.async("string"));
  let workbookXml = await target.file("xl/workbook.xml")?.async("string");
  let workbookRelsXml = await target.file("xl/_rels/workbook.xml.rels")?.async("string");
  let contentTypesXml = await target.file("[Content_Types].xml")?.async("string");
  if (!workbookXml || !workbookRelsXml || !contentTypesXml) {
    throw new Error("El Excel base no tiene estructura valida.");
  }

  const firstName = safeWorksheetName(items[0].sheetName, usedNames);
  const firstPrintArea = getWorkbookPrintArea(workbookXml);
  workbookXml = workbookXml.replace(/<sheet\b[^>]*>/i, (sheetTag) => setXmlAttribute(sheetTag, "name", firstName));
  workbookXml = upsertWorkbookPrintArea(workbookXml, firstName, 0, firstPrintArea);

  for (const item of items.slice(1)) {
    const source = await JSZip.loadAsync(item.buffer);
    const sourceSheet = await getFirstVisibleWorksheet(source);
    const sourceSheetXml = await source.file(sourceSheet.path)?.async("string");
    if (!sourceSheetXml) continue;
    const sourceWorkbookXml = await source.file("xl/workbook.xml")?.async("string");
    const sourcePrintArea = sourceWorkbookXml ? getWorkbookPrintArea(sourceWorkbookXml) : "";

    const sourceSharedStrings = parseSharedStringItems(await source.file("xl/sharedStrings.xml")?.async("string"));
    const sharedStringMap = new Map<number, number>();
    sourceSharedStrings.forEach((sharedString, index) => {
      sharedStringMap.set(index, targetSharedStrings.length);
      targetSharedStrings.push(sharedString);
    });

    const styleMap = await mergeWorkbookStyles(target, source);
    const sheetNumber: number = nextWorksheetNumber(target);
    const sheetPath: string = `xl/worksheets/sheet${sheetNumber}.xml`;
    const sheetRelId: string = nextWorkbookRelId(workbookRelsXml);
    const sheetId: number = maxSheetId(workbookXml) + 1;
    const localSheetId: number = sheetCount(workbookXml);
    const sheetName: string = safeWorksheetName(item.sheetName, usedNames);
    const nextSheetXml: string = remapWorksheetStyleIndexes(remapSharedStringIndexes(sourceSheetXml, sharedStringMap), styleMap);

    target.file(sheetPath, nextSheetXml);
    contentTypesXml = await copyWorksheetRels(target, source, sourceSheet.path, sheetPath, sheetNumber, contentTypesXml);

    const sheetEntry: string = `<sheet name="${xmlEscape(sheetName)}" sheetId="${sheetId}" r:id="${sheetRelId}"/>`;
    workbookXml = workbookXml.replace(/<\/sheets>/i, `${sheetEntry}</sheets>`);
    workbookXml = upsertWorkbookPrintArea(workbookXml, sheetName, localSheetId, sourcePrintArea);
    const relEntry = `<Relationship Id="${sheetRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetNumber}.xml"/>`;
    workbookRelsXml = workbookRelsXml.replace(/<\/Relationships>\s*$/i, `${relEntry}</Relationships>`);
    contentTypesXml = ensureWorksheetContentType(contentTypesXml, sheetPath);
  }

  target.file("xl/workbook.xml", workbookXml);
  target.file("xl/_rels/workbook.xml.rels", workbookRelsXml);
  target.file("[Content_Types].xml", contentTypesXml);
  if (targetSharedStrings.length > 0) await writeSharedStringItems(target, targetSharedStrings);

  return target.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

async function generateReporteDocumentoInternal(input: {
  tipoDocumento: ReportDocumentType;
  semestreId?: number;
  grupoModuloId?: number;
  pdfProvider?: ReportPdfProvider;
}) {
  const grupoModuloIds = input.grupoModuloId
    ? [input.grupoModuloId]
    : input.semestreId
      ? await getGrupoModuloIdsForSemestre(input.semestreId)
      : [];
  if (grupoModuloIds.length === 0) {
    throw new https.HttpsError("invalid-argument", "Selecciona un modulo o un semestre con grupos-modulo.");
  }

  const reportes: ReporteDocumentoData[] = [];
  for (const id of grupoModuloIds) {
    reportes.push(await buildReporteData(id));
  }

  const hasPrograma = reportes.some((reporte) => !reporte.opcionOcupacional);
  const hasOpcion = reportes.some((reporte) => reporte.opcionOcupacional);
  if (reportes.length > 1) {
    throw new https.HttpsError(
      "failed-precondition",
      "Con la generacion por LibreOffice/OpenOffice, genera por grupo-modulo para conservar la plantilla y la vista de impresion.",
    );
  }
  if (input.tipoDocumento === "acta" && hasPrograma && hasOpcion) {
    throw new https.HttpsError(
      "failed-precondition",
      "El semestre contiene actas de Programa de Estudios y Opcion Ocupacional. Genera el acta por grupo-modulo para conservar su plantilla correcta.",
    );
  }

  dataHelpers.datosGenerales = await getDatosGeneralesGlobales();
  const template = selectTemplate(input.tipoDocumento, reportes);
  const { buffer: templateBuffer } = await ensureTemplateInStorage(template);

  const generatedAt = new Date().toISOString();
  const updates: SpreadsheetUpdate[] = [];
  fillReporte(updates, "Hoja1", input.tipoDocumento, reportes[0]);
  const isActaOpcion = input.tipoDocumento === "acta" && reportes[0].opcionOcupacional;
  const isActaPrograma = input.tipoDocumento === "acta" && !reportes[0].opcionOcupacional;
  const isNomina = input.tipoDocumento === "nomina";
  const reporte = reportes[0];
  const inicioModulo = reporte.grupoModulo.inicio || reporte.semestre?.inicio || null;
  const finModulo = reporte.grupoModulo.fin || reporte.semestre?.fin || null;
  const carreraNombre = getCarreraName(reporte.grupoModulo);
  const moduloNombre = getModuloDocumentName(reporte.grupoModulo);
  const carrera = reporte.grupoModulo.modulo?.plan?.carrera;
  const nivel = cleanText(carrera?.nivel || "");
  const ciclo = cleanText(carrera?.ciclo || nivel);
  const turno = getTurnoDocumentName(reporte.grupoModulo);
  const resolucionPlan = formatPlanResolucion(reporte.grupoModulo.modulo?.plan) || cleanText(dataHelpers.datosGenerales.rd || "");
  const resolucionDocumento = formatDocumentoResolucion(reporte.grupoModulo.modulo?.plan) || resolucionPlan;
  const directorNombre = getPersonalName(reporte.semestre?.director).toLocaleUpperCase("es-PE");
  const coordinadorNombre = getPersonalName(reporte.semestre?.coordinador1).toLocaleUpperCase("es-PE");
  const docenteNombre = getPersonalName(reporte.grupoModulo.grupo?.personal).toLocaleUpperCase("es-PE");
  const semestreTexto = isActaPrograma
    ? semestreConSufijoRomano(semestreTitulo(reporte))
    : semestreTitulo(reporte);
  const carreraNombreToken = isNomina ? upperText(carreraNombre) : carreraNombre;
  const moduloNombreToken = isNomina ? getModuloDocumentName(reporte.grupoModulo, true) : moduloNombre;
  const nivelToken = isNomina ? upperText(nivel) : nivel;
  const cicloToken = isNomina ? upperText(ciclo) : ciclo;
  const turnoToken = isNomina ? upperText(turno) : turno;
  const resolucionToken = isNomina ? resolucionDocumento : resolucionPlan;
  const tokenReplacements: TemplateTokenReplacements = {
    "[Nombre Carrera]": carreraNombre,
    "[Nombre Modulo]": moduloNombre,
    "[ciclo]": cicloToken,
    "[semestre]": semestreTexto,
    "[fecha larga]": getDocumentDateLong(reporte, input.tipoDocumento === "nomina" ? "nomina" : "acta"),
    "[Director]": directorNombre,
    "[director]": directorNombre,
    "[Coordinador1]": coordinadorNombre,
    "[coordinador1]": coordinadorNombre,
    "[Docente]": docenteNombre,
    "[docente]": docenteNombre,
    "[programa de estudios]": carreraNombreToken,
    "[opcion ocupacional]": carreraNombreToken,
    "[modulo]": moduloNombreToken,
    "[nivel]": nivelToken,
    "[turno]": turnoToken,
    "[TURNO]": upperText(turno),
    "[seccion]": reporte.seccion,
    "[resolucion del programa]": resolucionToken,
    "[resolucion modulo]": resolucionToken,
    "[creditos modulo]": reporte.grupoModulo.modulo?.creditos ?? "",
    "[duracion horas]": reporte.grupoModulo.modulo?.horas ?? "",
    "[duracion modulo]": reporte.grupoModulo.modulo?.horas ?? "",
    "[fecha inicio]": formatDate(inicioModulo),
    "[fecha termino]": formatDate(finModulo),
    "[inicio modulo]": formatDate(inicioModulo),
    "[fin modulo]": formatDate(finModulo),
    "[mes inicio]": formatMonthName(inicioModulo).toLocaleUpperCase("es-PE"),
    "[mes fin]": formatMonthName(finModulo).toLocaleUpperCase("es-PE"),
    "[año]": getReportYear(reporte),
  };
  const closureLineAdjustment: ActaClosureLineAdjustment | null = isActaPrograma
    ? { kind: "programa", studentCount: Math.min(reporte.estudiantes.length, 40) }
    : isActaOpcion
      ? { kind: "opcion", studentCount: Math.min(reporte.estudiantes.length, 30) }
      : isNomina
        ? {
          kind: reporte.opcionOcupacional ? "nominaOpcion" : "nominaPrograma",
          studentCount: Math.min(reporte.estudiantes.length, 30),
        }
        : null;

  const xlsxBuffer = await applyExcelUpdates(
    templateBuffer,
    updates,
    printableScaleForDocument(input.tipoDocumento),
    input.tipoDocumento === "acta" && !reporte.opcionOcupacional,
    undefined,
    false,
    "9",
    false,
    isActaPrograma || isActaOpcion,
    isActaPrograma,
    tokenReplacements,
    closureLineAdjustment,
    template.worksheetName,
    Boolean(template.hideOtherWorksheets),
  );
  const grupoModuloId = reportes[0].grupoModulo.id;
  const semestreTitle = cleanText(reportes[0].semestre?.titulo || String(input.semestreId || ""));
  const baseName = `${input.tipoDocumento}-${semestreTitle}-${grupoModuloId}`
    .replace(/[^\w.-]+/g, "-")
    .toLowerCase();
  const pdfBuffer = await convertOfficeToPdf(xlsxBuffer, baseName, "xlsx", input.pdfProvider);
  const fileName = registroAcademicoFileName(input.tipoDocumento, reporte);
  const pdf = await uploadBuffer(`documentos/registros-academicos/${input.tipoDocumento}-${grupoModuloId}.pdf`, pdfBuffer, "application/pdf", `${fileName}.pdf`);
  const excel = await uploadBuffer(
    `documentos/registros-academicos/${input.tipoDocumento}-${grupoModuloId}.xlsx`,
    xlsxBuffer,
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    `${fileName}.xlsx`,
  );
  const documento = await upsertRegistroAcademicoDocumento({
    tipoDocumento: input.tipoDocumento,
    grupoModuloId,
    pdf,
    excel,
    generadoEn: generatedAt,
  });

  return {
    tipoDocumento: input.tipoDocumento,
    semestreId: input.semestreId ?? reportes[0].grupoModulo.grupo?.semestreId ?? null,
    grupoModuloId,
    totalReportes: reportes.length,
    pdf,
    excel,
    documento,
  };
}

function getReporteGenerationErrorMessage(error: unknown) {
  const message = String((error as { message?: string } | null)?.message || "");
  const reason = JSON.stringify({
    message,
    errors: (error as { errors?: unknown } | null)?.errors,
    responseData: (error as { response?: { data?: unknown } } | null)?.response?.data,
  }).toLowerCase();

  if (reason.includes("libreoffice") || reason.includes("openoffice") || reason.includes("soffice")) {
    return "No se pudo convertir el archivo a PDF. Instala LibreOffice/OpenOffice o configura REPORTES_OFFICE_BIN con la ruta de soffice.";
  }
  return message || "No se pudo generar el documento.";
}

function parseCertificadoTituloItems(input: unknown) {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const items: Array<{ grupoModuloId: number; moduloEstudianteId: number }> = [];
  for (const item of input as CertificadoTituloItemInput[]) {
    const grupoModuloId = toNumber(item?.grupoModuloId, 0);
    const moduloEstudianteId = toNumber(item?.moduloEstudianteId, 0);
    if (grupoModuloId <= 0 || moduloEstudianteId <= 0) continue;
    const key = certificadoItemKey({ grupoModuloId, moduloEstudianteId });
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ grupoModuloId, moduloEstudianteId });
  }
  return items;
}

export const listReporteDocumentosOptions = https.onCall(async (_data, context) => {
  await requirePermission(context, "documentos-reportes", "view");

  try {
    await ensureAllTemplatesInStorage();

    const [response, documentos, semestreConsultaIds] = await Promise.all([
      dataConnect.executeGraphql<{
      semestres: Array<ReporteSemestre & { archivado?: boolean | null }>;
      grupoModulos: ReporteGrupoModuloOption[];
      }, Record<string, never>>(REPORTE_OPTIONS_QUERY, {}),
      listRegistrosAcademicosDocumentos(),
      getConfiguredSemestreConsultaIds(),
    ]);
    const allowedSemestreIds = semestreConsultaIds.length > 0 ? new Set(semestreConsultaIds) : null;

    const semestreIdsWithGrupoModulo = new Set(
      (response.data.grupoModulos ?? [])
        .map((item) => item.grupo?.semestreId)
        .filter((id): id is number =>
          typeof id === "number" &&
          Number.isFinite(id) &&
          (!allowedSemestreIds || allowedSemestreIds.has(id)),
        ),
    );
    const semestres = (response.data.semestres ?? [])
      .filter((semestre) => !semestre.archivado && semestreIdsWithGrupoModulo.has(semestre.id))
      .sort((a, b) => cleanText(b.titulo).localeCompare(cleanText(a.titulo), "es", { numeric: true }));
    const grupoModulos = (response.data.grupoModulos ?? [])
      .filter((item) => {
        const semestreId = item.grupo?.semestreId;
        return typeof semestreId === "number" && (!allowedSemestreIds || allowedSemestreIds.has(semestreId));
      })
      .sort((a, b) =>
        cleanText(a.grupo?.semestre?.titulo).localeCompare(cleanText(b.grupo?.semestre?.titulo), "es", { numeric: true })
        || getModuloName(a).localeCompare(getModuloName(b), "es", { numeric: true })
        || a.id - b.id,
      )
      .map((item) => ({
        id: item.id,
        nombre: nombreGrupoDocumento(item.nombre || getModuloName(item)),
        semestreId: item.grupo?.semestreId ?? null,
        semestreTitulo: item.grupo?.semestre?.titulo ?? null,
        grupoNombre: nombreGrupoDocumento(item.grupo?.nombreDisplay) || null,
        turno: getTurnoDocumentName(item) || null,
        horario: item.grupo?.horario?.nombre || item.grupo?.horario?.diasSemana || null,
        docente: getPersonalName(item.grupo?.personal),
        moduloNombre: grupoModuloDisplayName(item),
        tipoCarrera: item.modulo?.plan?.carrera?.tipoCarrera?.nombre ?? null,
      }));

    return { semestres, grupoModulos, documentos };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in listReporteDocumentosOptions:", error);
    throw new https.HttpsError("internal", "No se pudieron cargar las opciones de reportes.");
  }
});

export const listCertificadosTitulosOptions = runWith({ timeoutSeconds: 180, memory: "512MB" }).https.onCall(async (data: CertificadoTituloInput | undefined, context) => {
  const diploma = certificadoTituloTipo(data?.tipoDocumento) === "diploma";
  await requirePermission(context, diploma ? "diplomas" : "certificados-titulos", "view");

  try {
    if (diploma) return await listDiplomaOptions();
    if (certificadoTituloTipo(data?.tipoDocumento) !== "titulo") return await buildCertificadoTituloRows();
    const [options, nextRegistrationNumber] = await Promise.all([
      buildCertificadoTituloRows(true), titleRegistrationSuggestion().catch(() => null),
    ]);
    return { ...options, nextRegistrationNumber };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in listCertificadosTitulosOptions:", error);
    if (diploma) throw new https.HttpsError("internal", "No se pudieron cargar los diplomas.");
    throw new https.HttpsError("internal", "No se pudieron cargar los certificados y titulos.");
  }
});

async function titleRegistrationSuggestion() {
  const year = titleYear();
  const [counter, occupied] = await Promise.all([readTitleSequence(), occupiedTitleNumbers(year)]);
  const { nextNumber } = titleNumberSettings(counter, year, occupied);
  return isValidTitleNumber(nextNumber) ? nextNumber : null;
}

export async function prepareTitleBatch(options: { pdfProvider?: ReportPdfProvider; reissueExisting?: boolean; keepPreviousFiles?: boolean } = {}) {
  const generatedAt = new Date();
  const titleIssueDate = await getConfiguredTitleIssueDate();
  const year = getDateOnlyParts(titleIssueDate)?.year ?? titleYear(generatedAt);
  const [templates, { data: { anios } }, reportNumber] = await Promise.all([
    Promise.all(["titulo-programa-estudio", "resolucion-expedito"].map(name => downloadStorageBuffer(`documentos/${name}.docx`))),
    dataConnect.executeGraphqlRead<{ anios: { titulo: string | null }[] }, { nombre: string }>(`
      query TituloAnioResolucion($nombre: String!) {
        anios(where: {nombre: {eq: $nombre}}, limit: 1) { titulo }
      }`, { variables: { nombre: String(year) } }),
    getConfiguredExpeditoReportNumber(),
  ]);
  return async (items: ReturnType<typeof parseCertificadoTituloItems>) => {
    const documentos: TitleDocument[] = [];
    const processedPlans = new Set<string>();
    for (const item of items) {
      const generated = await generateTituloPrograma(templates, {
        ...item, ...options, generatedAt, tituloAnio: anios[0]?.titulo, titleIssueDate, reportNumber,
      }, processedPlans);
      if (generated) documentos.push(...generated);
    }
    return { total: processedPlans.size, documentos };
  };
}

export const generateCertificadosTitulos = runWith({ timeoutSeconds: 180, memory: "1GB" }).https.onCall(async (data: CertificadoTituloInput, context) => {
  const tipoDocumento = certificadoTituloTipo(data?.tipoDocumento);
  await requirePermission(context, tipoDocumento === "diploma" ? "diplomas" : "certificados-titulos", "create");

  const items = parseCertificadoTituloItems(data?.items);
  const pdfProvider = reportesPdfProvider(data?.pdfProvider);
  if (items.length === 0) {
    throw new https.HttpsError("invalid-argument", "Selecciona al menos un estudiante.");
  }
  try {
    if (tipoDocumento === "diploma") {
      const documentos = await generateDiplomas(items, pdfProvider);
      return { tipoDocumento, total: documentos.length, documentos };
    }
    if (tipoDocumento === "titulo") {
      const generate = await prepareTitleBatch({ pdfProvider });
      return { tipoDocumento, ...await generate(items) };
    }
    const templateBuffer = await readFile(CERTIFICATE_WORD_TEMPLATE);
    const documentos: CertificadoTituloDocumento[] = [];
    for (const item of items) {
      documentos.push(await generateCertificadoPlanEstudios(templateBuffer, { ...item, pdfProvider }));
    }
    return { tipoDocumento, total: documentos.length, documentos };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in generateCertificadosTitulos:", error);
    throw new https.HttpsError("failed-precondition", getReporteGenerationErrorMessage(error));
  }
});

export const deleteCertificado = runWith({ timeoutSeconds: 180 }).https.onCall(async (data, context) => {
  await requirePermission(context, "certificados-titulos", "delete");
  const { grupoModuloId, moduloEstudianteId, documentoId } = data ?? {};
  if (![grupoModuloId, moduloEstudianteId, documentoId].every(id =>
    Number.isInteger(id) && id >= 1 && id <= 2_147_483_647,
  )) {
    throw new https.HttpsError("invalid-argument", "Selecciona un certificado generado.");
  }

  try {
    const [documento, certificado] = await Promise.all([
      findCertificadoTituloDocumento(grupoModuloId, moduloEstudianteId),
      findCertificadoRegistro(grupoModuloId, moduloEstudianteId),
    ]);
    if (!documento) throw new https.HttpsError("not-found", "El certificado ya no está generado.");
    if (documento.id !== documentoId || (documento.generadoEn ?? null) !== (data?.generadoEn ?? null)) {
      throw new https.HttpsError("aborted", CERTIFICATE_DOCUMENT_CHANGED);
    }

    const reusable = await deleteCertificateRecords(documento, certificado);
    const legacyBase = certificadoTituloStorageBase("certificado", grupoModuloId, moduloEstudianteId);
    const filesRemoved = await deleteCertificateFiles([
      documento.pdfPath, documento.excelPath, `${legacyBase}.pdf`, `${legacyBase}.docx`, `${legacyBase}.xlsx`,
    ]);
    return { reusable, filesRemoved };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    if (String(error).includes(CERTIFICATE_DOCUMENT_CHANGED) || isCertificateSequenceConflict(error)) {
      throw new https.HttpsError("aborted", CERTIFICATE_DOCUMENT_CHANGED);
    }
    console.error("Error in deleteCertificado:", error);
    throw new https.HttpsError("internal", "No se pudo eliminar el certificado.");
  }
});

export const deleteDiploma = runWith({ timeoutSeconds: 180 }).https.onCall(async (data, context) => {
  await requirePermission(context, "diplomas", "delete");
  const { grupoModuloId, moduloEstudianteId, documentoId } = data ?? {};
  if (![grupoModuloId, moduloEstudianteId, documentoId].every(id => Number.isInteger(id) && id >= 1 && id <= 2_147_483_647)) {
    throw new https.HttpsError("invalid-argument", "Selecciona un diploma generado.");
  }
  try {
    const document = await findCertificadoTituloDocumento(grupoModuloId, moduloEstudianteId, "diploma");
    if (!document) throw new https.HttpsError("not-found", "El diploma ya no está generado.");
    if (document.id !== documentoId || (document.generadoEn ?? null) !== (data?.generadoEn ?? null)) {
      throw new https.HttpsError("aborted", DIPLOMA_DOCUMENT_CHANGED);
    }
    await dataConnect.executeGraphql(`
      mutation DeleteDiploma(${DIPLOMA_VERSION_DEFINITIONS}) {
        certificadoTituloDocumento_deleteMany(where: { ${DIPLOMA_DOCUMENT_VERSION} })
          @check(expr: "this == 1", message: "${DIPLOMA_DOCUMENT_CHANGED}")
      }
    `, { variables: diplomaDocumentVersion(document) });
    return { filesRemoved: await deleteCertificateFiles([document.pdfPath, document.excelPath]) };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    if (String(error).includes(DIPLOMA_DOCUMENT_CHANGED)) throw new https.HttpsError("aborted", DIPLOMA_DOCUMENT_CHANGED);
    console.error("Error in deleteDiploma:", error);
    throw new https.HttpsError("internal", "No se pudo eliminar el diploma.");
  }
});

export const saveTitleRegistration = runWith({ timeoutSeconds: 180 }).https.onCall(async (data, context) => {
  await requirePermission(context, "certificados-titulos", "edit");
  const { grupoModuloId, moduloEstudianteId, documentoId = null, previousCode, number } = data ?? {};
  if (![grupoModuloId, moduloEstudianteId].every(id => Number.isInteger(id) && id > 0)
    || (documentoId !== null && (!Number.isInteger(documentoId) || documentoId < 1))
    || (previousCode !== null && typeof previousCode !== "string") || (number !== null && !isValidTitleNumber(number))) {
    throw new https.HttpsError("invalid-argument", "Ingresa un correlativo entero positivo para el título.");
  }
  try {
    if (number === null) {
      if (documentoId === null) throw new https.HttpsError("invalid-argument", "Selecciona un correlativo guardado.");
      const removed = await removeTitleRegistrationDraft({ grupoModuloId, moduloEstudianteId, documentoId, previousCode });
      return { ...removed, nextRegistrationNumber: await titleRegistrationSuggestion().catch(() => null) };
    }
    let draft: { userId: number; planId: number; dni: string } | undefined;
    if (documentoId === null) {
      const report = await buildReporteData(grupoModuloId);
      const student = report.estudiantes.find(row => row.id === moduloEstudianteId);
      const user = student?.matricula?.user;
      const planId = report.grupoModulo.modulo?.plan?.id;
      const dni = cleanText(user?.dni);
      if (!student || !user?.id || !planId || !dni || student.matricula?.archivado || report.opcionOcupacional) {
        throw new https.HttpsError("failed-precondition", "El estudiante debe tener DNI y una matrícula vigente en el programa.");
      }
      const approved = await approvedTitleCandidates([{
        grupoModuloId, moduloId: report.grupoModulo.moduloId, matriculaId: student.matriculaId, planId, userId: user.id,
      }]);
      if (!approved.has(`${grupoModuloId}:${student.matriculaId}`)) {
        throw new https.HttpsError("failed-precondition", "El estudiante debe aprobar todas las unidades y EFSRT del programa.");
      }
      draft = { userId: user.id, planId, dni };
    }
    const document = await editTitleRegistration({ grupoModuloId, moduloEstudianteId, documentoId, previousCode, number, draft });
    return { ...document, nextRegistrationNumber: await titleRegistrationSuggestion().catch(() => null) };
  } catch (error) {
    if (error instanceof https.HttpsError) {
      if (error.code === "already-exists" || error.code === "aborted") {
        throw new https.HttpsError(error.code, error.message, { nextRegistrationNumber: await titleRegistrationSuggestion().catch(() => null) });
      }
      throw error;
    }
    console.error("Error in saveTitleRegistration:", error);
    throw new https.HttpsError("internal", "No se pudo guardar el correlativo del título.");
  }
});

export const deleteTitulo = runWith({ timeoutSeconds: 180 }).https.onCall(async (data, context) => {
  await requirePermission(context, "certificados-titulos", "delete");
  const { grupoModuloId, moduloEstudianteId, documentoId } = data ?? {};
  if (![grupoModuloId, moduloEstudianteId, documentoId].every(id => Number.isInteger(id) && id >= 1 && id <= 2_147_483_647)) {
    throw new https.HttpsError("invalid-argument", "Selecciona un título generado.");
  }
  try {
    const documents = await readTitleDocuments(grupoModuloId, moduloEstudianteId);
    const selected = documents.find(row => row.id === documentoId);
    if (!selected) throw new https.HttpsError("not-found", "El título ya no está generado.");
    if ((selected.generadoEn ?? null) !== (data?.generadoEn ?? null)) throw new https.HttpsError("aborted", TITLE_DOCUMENT_CHANGED);
    await deleteTitleDocumentRecords(documents);
    const filesRemoved = await deleteCertificateFiles(documents.flatMap(row => [row.pdfPath, row.excelPath]));
    return { filesRemoved, nextRegistrationNumber: await titleRegistrationSuggestion().catch(() => null) };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    if (String(error).includes(TITLE_DOCUMENT_CHANGED)) throw new https.HttpsError("aborted", TITLE_DOCUMENT_CHANGED);
    console.error("Error in deleteTitulo:", error);
    throw new https.HttpsError("internal", "No se pudieron eliminar el título y la resolución.");
  }
});

async function* downloadTitleWordFiles(paths: string[]) {
  const concurrency = 6;
  for (let index = 0; index < paths.length; index += concurrency) {
    yield* await Promise.all(paths.slice(index, index + concurrency).map(downloadStorageBuffer));
  }
}

export const descargarCertificadosTitulosSeleccionados = runWith({ timeoutSeconds: 180, memory: "1GB" }).https.onCall(async (data: DownloadCertificadosTitulosInput, context) => {
  const tipoDocumento = data?.tipoDocumento === "resolucion-expedito"
    ? "resolucion-expedito"
    : certificadoTituloTipo(data?.tipoDocumento);
  const titleBatch = tipoDocumento === "titulo" || tipoDocumento === "resolucion-expedito";
  await requirePermission(context, tipoDocumento === "diploma" ? "diplomas" : "certificados-titulos", "view");
  const requestedFormat = String(data?.formato || "pdf").toLowerCase();
  const formato = requestedFormat === "word" || requestedFormat === "excel" ? requestedFormat : "pdf";
  const items = parseCertificadoTituloItems(data?.items);
  if (items.length === 0) {
    throw new https.HttpsError("invalid-argument", "Selecciona al menos un estudiante.");
  }

  try {
    const documentos = await listCertificadoTituloDocumentos(tipoDocumento);
    const documentoByKey = new Map(
      documentos.map((documento) => [certificadoItemKey(documento), documento]),
    );
    const orderedDocuments = items.map((item) => documentoByKey.get(certificadoItemKey(item)) ?? null);
    const missingIndex = orderedDocuments.findIndex((documento) =>
      !documento || (formato === "pdf" ? !documento.pdfPath : !documento.excelPath),
    );
    if (missingIndex >= 0) {
      throw new https.HttpsError("failed-precondition", "Todos los estudiantes seleccionados deben tener documento generado.");
    }

    const single = orderedDocuments.length === 1 ? orderedDocuments[0] : null;
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    if (formato === "pdf") {
      if (single?.pdfPath && single.pdfUrl) {
        return { formato, file: { path: single.pdfPath, url: single.pdfUrl, contentType: "application/pdf" } };
      }
      const buffers = await Promise.all(orderedDocuments.map((documento) => downloadStorageBuffer(documento?.pdfPath ?? "")));
      const combined = await combinePdfBuffers(buffers);
      const fileName = `${tipoDocumento}-${timestamp}.pdf`;
      const file = await uploadBuffer(
        `documentos/certificados-titulos/lotes/${titleBatch ? randomUUID() + "-" : ""}${fileName}`,
        combined,
        "application/pdf",
        titleBatch ? fileName : undefined,
      );
      return { formato, file };
    }

    if (formato === "word") {
      if (orderedDocuments.some(documento => !documento?.excelPath?.endsWith(".docx"))) {
        throw new https.HttpsError("failed-precondition", titleBatch
          ? "Todos los documentos seleccionados deben tener una versión en Word."
          : "Usa Generar para preparar en Word los certificados seleccionados que todavía están en Excel.");
      }
      if (!titleBatch && single?.excelPath && single.excelUrl) {
        return { formato, file: { path: single.excelPath, url: single.excelUrl, contentType: WORD_CONTENT_TYPE } };
      }
      const paths = orderedDocuments.map(documento => documento!.excelPath!);
      const combined = titleBatch
        ? await combineTitleWordDocuments(downloadTitleWordFiles(paths))
        : await combineCertificateWordDocuments(await Promise.all(paths.map(downloadStorageBuffer)));
      const fileName = `${tipoDocumento}-${timestamp}.docx`;
      const file = await uploadBuffer(
        `documentos/certificados-titulos/lotes/${titleBatch ? randomUUID() + "-" : ""}${fileName}`,
        combined,
        WORD_CONTENT_TYPE,
        fileName,
        "attachment",
      );
      return { formato, file };
    }

    if (orderedDocuments.some(documento => !documento?.excelPath?.endsWith(".xlsx"))) {
      throw new https.HttpsError("failed-precondition", "Todos los documentos seleccionados deben tener una versión en Excel.");
    }
    const options = await buildCertificadoTituloRows();
    const rowByKey = new Map(options.estudiantes.map((row) => [row.id, row]));
    const usedNames = new Set<string>();
    const excelItems = await Promise.all(orderedDocuments.map(async (documento) => {
      const key = certificadoItemKey({
        grupoModuloId: documento?.grupoModuloId ?? 0,
        moduloEstudianteId: documento?.moduloEstudianteId ?? 0,
      });
      const row = rowByKey.get(key);
      return {
        buffer: await downloadStorageBuffer(documento?.excelPath ?? ""),
        sheetName: certificadoSheetName({ apellidoPaterno: row?.apellidoPaterno, dni: row?.dni }, usedNames),
      };
    }));
    const combined = await combineExcelBuffers(excelItems);
    const file = await uploadBuffer(
      `documentos/certificados-titulos/lotes/${tipoDocumento}-${timestamp}.xlsx`,
      combined,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    return { formato, file };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in descargarCertificadosTitulosSeleccionados:", error);
    throw new https.HttpsError("internal", "No se pudo preparar la descarga.");
  }
});

export const generateReporteDocumento = runWith({ timeoutSeconds: 180, memory: "512MB" }).https.onCall(async (data: ReportInput, context) => {
  await requirePermission(context, "documentos-reportes", "create");

  const tipoDocumento = String(data?.tipoDocumento || "acta").toLowerCase() === "nomina" ? "nomina" : "acta";
  const semestreId = toNumber(data?.semestreId, 0);
  const grupoModuloId = data?.grupoModuloId === "todos" || data?.grupoModuloId === null || data?.grupoModuloId === undefined
    ? 0
    : toNumber(data.grupoModuloId, 0);
  const pdfProvider = reportesPdfProvider(data?.pdfProvider);

  if (!grupoModuloId && !semestreId) {
    throw new https.HttpsError("invalid-argument", "Selecciona un semestre o un grupo-modulo.");
  }

  try {
    return await generateReporteDocumentoInternal({
      tipoDocumento,
      semestreId: semestreId > 0 ? semestreId : undefined,
      grupoModuloId: grupoModuloId > 0 ? grupoModuloId : undefined,
      pdfProvider,
    });
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in generateReporteDocumento:", error);
    throw new https.HttpsError("failed-precondition", getReporteGenerationErrorMessage(error));
  }
});

export const descargarRegistrosAcademicosSeleccionados = runWith({ timeoutSeconds: 180, memory: "1GB" }).https.onCall(async (data: DownloadRegistrosAcademicosInput, context) => {
  await requirePermission(context, "documentos-reportes", "view");

  const tipoDocumento = String(data?.tipoDocumento || "acta").toLowerCase() === "nomina" ? "nomina" : "acta";
  const formato = String(data?.formato || "pdf").toLowerCase() === "excel" ? "excel" : "pdf";
  const grupoModuloIds = Array.isArray(data?.grupoModuloIds)
    ? data.grupoModuloIds.map((value) => toNumber(value, 0)).filter((value) => value > 0)
    : [];

  if (grupoModuloIds.length === 0) {
    throw new https.HttpsError("invalid-argument", "Selecciona al menos un grupo-modulo.");
  }

  try {
    const [documentos, docentes] = await Promise.all([
      listRegistrosAcademicosDocumentos(),
      docenteNameByGrupoModuloId(),
    ]);
    const documentoByGrupoModuloId = new Map(
      documentos
        .filter((documento) => documento.tipoDocumento === tipoDocumento)
        .map((documento) => [documento.grupoModuloId, documento]),
    );
    const orderedDocuments = grupoModuloIds.map((grupoModuloId) => documentoByGrupoModuloId.get(grupoModuloId) ?? null);
    const missingIndex = orderedDocuments.findIndex((documento) =>
      !documento || (formato === "pdf" ? !documento.pdfPath : !documento.excelPath),
    );
    if (missingIndex >= 0) {
      throw new https.HttpsError("failed-precondition", "Todos los grupos seleccionados deben tener documento generado.");
    }

    if (orderedDocuments.length === 1 && (formato === "pdf" ? orderedDocuments[0]?.pdfUrl : orderedDocuments[0]?.excelUrl)) {
      const documento = orderedDocuments[0]!;
      return {
        formato,
        file: {
          path: formato === "pdf" ? documento.pdfPath : documento.excelPath,
          url: formato === "pdf" ? documento.pdfUrl : documento.excelUrl,
          contentType: formato === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        },
      };
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    if (formato === "pdf") {
      const buffers = await Promise.all(orderedDocuments.map((documento) => downloadStorageBuffer(documento?.pdfPath ?? "")));
      const combined = await combinePdfBuffers(buffers);
      const file = await uploadBuffer(
        `documentos/registros-academicos/lotes/${tipoDocumento}-${timestamp}.pdf`,
        combined,
        "application/pdf",
      );
      return { formato, file };
    }

    const excelItems = await Promise.all(orderedDocuments.map(async (documento) => ({
      buffer: await downloadStorageBuffer(documento?.excelPath ?? ""),
      sheetName: docentes.get(documento?.grupoModuloId ?? 0) || "Docente",
    })));
    const combined = await combineExcelBuffers(excelItems);
    const file = await uploadBuffer(
      `documentos/registros-academicos/lotes/${tipoDocumento}-${timestamp}.xlsx`,
      combined,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    return { formato, file };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in descargarRegistrosAcademicosSeleccionados:", error);
    throw new https.HttpsError("internal", "No se pudo preparar la descarga.");
  }
});
