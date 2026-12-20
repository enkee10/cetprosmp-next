import { dayInAppTimeZone, toDateOnlyInputValue } from "../../shared/appDateTime.js";
import { registroAuxiliarClosesAt } from "../../shared/registroAuxiliarPeriod.js";
import { https, runWith } from "firebase-functions/v1";
import { savePartialRegistroGrades } from "./partialSave.js";
import { lookupIdentityDocument, PANEL_API_PERU_SECRET } from "./documentLookup.js";
import {
  getIdentityDocumentType, getIdentityDocumentError, isAttendingSecondary, normalizeIdentityDate, normalizeIdentitySexo,
  validateManualStudent, type IdentityStudentData,
} from "../../shared/identityDocument.js";
import { curricularUnitIdsInOrder as buildUnidadIds, type CurricularUnitRelation } from "../academico/curricularUnitOrder.js";
import { applyPeriodSelection } from "../planes/periodSelection.js";
import {
  CURRENT_SEMESTRE_SETTING_KEYS, loadCurrentDocenteModulos, resolveConfiguredCurrentSemestreId,
} from "../core/docenteSemester.js";
import { dataConnect } from "../core/dataConnectCore.js";
import {
  asNullableTimestamp,
  buildMatriculaDataFromInput,
  buildModuloEstudianteDataFromInput,
  buildUserDataFromInput,
  getIdFromKeyOutput,
  toNumber,
} from "../core/userMappers.js";
import { authAdmin, DEFAULT_LEVEL, STUDENT_ROLE_ID, isDocenteRole } from "../core/authCore.js";
import { findDataConnectUserIdByDocumentId, getRoleById, upsertDataConnectUserByDocumentId } from "../core/dataConnectCore.js";
import {
  INSERT_MATRICULA_MUTATION,
  INSERT_MODULO_ESTUDIANTE_MUTATION,
  UPDATE_USER_MUTATION,
} from "../../dataconnectOperations.js";
import {
  DataConnectMatriculaInput,
  DataConnectModuloEstudianteInput,
  DataConnectUserInput,
} from "../core/types.js";
import { deleteMatriculaTree } from "../core/matriculaDeletion.js";
import { deleteMatriculaModulo } from "../core/matriculaModuloDeletion.js";
import { syncMatriculasCurrentSemesterSheetBestEffort } from "../matriculas/googleSheetsSync.js";
import { ensureNoMatriculaScheduleConflicts } from "../core/matriculaScheduleValidation.js";
import { getNextCodigoInscripcionForCurrentYear } from "../core/matriculaCodigoInscripcion.js";
import { getDatosGeneralesGlobales as fetchDatosGeneralesGlobales } from "../datos-generales/service.js";
import { getRequesterRoleId, isSuperUserContext, PermissionAction, requirePermission } from "../core/permissions.js";
import {
  getConfiguredSemestreConsultaIds, REGISTRO_AUXILIAR_HISTORICO_KEY,
} from "../settings/handlers.js";
import { readCurriculumGraph } from "../planes/curriculumGraph.js";
import { buildCurriculumDescendantCodes } from "../planes/curriculumCodes.js";

type RegistroAuxiliarNotaInput = {
  matriculaId?: unknown;
  indicadorCapacidadId?: unknown;
  nota?: unknown;
};

type RegistroAuxiliarEfsrtPppInput = {
  moduloEstudianteId?: unknown;
  promedioFinal?: unknown;
};

type RegistroAuxiliarSaveInput = {
  partial?: boolean;
  grupoModuloId?: unknown;
  notas?: RegistroAuxiliarNotaInput[];
  efsrtPppPromedios?: RegistroAuxiliarEfsrtPppInput[];
};

type RegistroAuxiliarFechasInput = {
  grupoModuloId?: unknown;
  inicio?: unknown;
  fin?: unknown;
};

type RegistroAuxiliarMatriculaInput = {
  grupoModuloId?: unknown;
  dni?: unknown;
  manual?: IdentityStudentData;
};

type RegistroAuxiliarRetireMatriculaInput = {
  grupoModuloId?: unknown;
  moduloEstudianteId?: unknown;
};

type RegistroAuxiliarEstudianteNombreInput = {
  grupoModuloId?: unknown;
  moduloEstudianteId?: unknown;
  apellidoPaterno?: unknown;
  apellidoMaterno?: unknown;
  nombres?: unknown;
};

type RegistroAuxiliarRow = {
  id: number;
  promedio?: number | null;
  matriculaId: number;
  indicadorCapacidadId?: number;
  capacidadTerminalId?: number;
  unidadDidacticaId?: number;
  moduloId?: number;
  grupoId?: number | null;
};

type RegistroAuxiliarIndicador = {
  id: number;
  codigo?: string | null;
  descripcion?: string | null;
  sigla?: string | null;
  orden?: number | null;
  capacidadTerminalId?: number | null;
};

type RegistroAuxiliarCapacidad = {
  id: number;
  codigo?: string | null;
  competenciaCodigo?: string | null;
  descripcion?: string | null;
  sigla?: string | null;
  orden?: number | null;
  unidadDidacticaId?: number | null;
};

type RegistroAuxiliarUnidad = {
  id: number;
  nombre?: string | null;
  duracion?: number | null;
  creditos?: number | null;
  sigla?: string | null;
};

type RegistroAuxiliarModuloEstudiante = {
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
    } | null;
  } | null;
};

type RegistroAuxiliarEfsrtPppEstudiante = {
  id: number;
  promedioFinal?: number | null;
  grupoModuloId: number;
  moduloEstudianteId: number;
};

type RegistroAuxiliarGrupoModulo = {
  id: number;
  transitabilidad?: boolean | null;
  numeroTransitabilidad?: number | null;
  nombre?: string | null;
  orden?: number | null;
  inicio?: string | null;
  fin?: string | null;
  grupoId: number;
  moduloId: number;
  grupo?: { semestreId?: number | null; [key: string]: unknown } | null;
  modulo?: { plan?: { id?: number | null; carrera?: { tipoCarrera?: { nombre?: string | null } | null } | null } | null; [key: string]: unknown } | null;
};

type RegistroAuxiliarDocenteModulo = {
  id: number;
  transitabilidad?: boolean | null;
  numeroTransitabilidad?: number | null;
  nombre?: string | null;
  orden?: number | null;
  grupoId: number;
  moduloId: number;
  grupo?: {
    id: number;
    turnoNombre?: string | null;
    nombreDisplay?: string | null;
    semestreId?: number | null;
    personalId?: number | null;
    semestre?: { id?: number | null; titulo?: string | null; inicio?: string | null; fin?: string | null } | null;
    personal?: {
      displayName?: string | null;
      user?: {
        username?: string | null;
        nombre?: string | null;
        apellidoPaterno?: string | null;
        apellidoMaterno?: string | null;
      } | null;
    } | null;
  } | null;
  modulo?: {
    titulo?: string | null;
    tituloComercial?: string | null;
  } | null;
};

type RegistroAuxiliarPersonalOption = NonNullable<NonNullable<RegistroAuxiliarDocenteModulo["grupo"]>["personal"]>;

type RegistroAuxiliarSemestreOption = {
  id: number;
  titulo?: string | null;
  inicio?: string | null;
  fin?: string | null;
};

type RegistroAuxiliarGrupoOption = {
  id: number;
  nombreDisplay?: string | null;
  semestreId?: number | null;
  turnoNombre?: string | null;
  semestre?: { titulo?: string | null; inicio?: string | null; fin?: string | null } | null;
  personal?: RegistroAuxiliarPersonalOption | null;
  grupoModulos: Array<{
    id: number;
    transitabilidad?: boolean | null;
    numeroTransitabilidad?: number | null;
    nombre?: string | null;
    orden?: number | null;
    moduloId: number;
    modulo?: RegistroAuxiliarDocenteModulo["modulo"] | null;
  }>;
};

type RegistroAuxiliarUserRow = DataConnectUserInput & {
  id: number;
  documentId?: string | null;
};

const REGISTRO_AUXILIAR_CONTEXT_QUERY = `
  query RegistroAuxiliarContext($grupoModuloId: Int!) {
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
        turnoNombre
        nombreDisplay
        workspaceName
        workspaceCorreo
        semestreId
        semestre { titulo inicio fin }
        personalId
        personal {
          displayName
          user {
            username
            nombre
            apellidoPaterno
            apellidoMaterno
          }
        }
        turno { nombre }
        horario { nombre diasSemana }

      }
      modulo {
        id
        titulo
        tituloComercial
        horas
        creditos
        creditosEfsrt
        plan {
          id
          planEstudio
          carrera {
            nombre
            titulo
            tituloComercial
            nivel
            tipoCarrera {
              nombre
            }
            especialidad {
              titulo
              tituloComercial
            }
          }
        }
      }
    }
  }
`;

const REGISTRO_AUXILIAR_DETAIL_QUERY = `
  query RegistroAuxiliarDetail($grupoModuloId: Int!, $grupoId: Int!, $moduloId: Int!) {
    sesionesCurriculares: grupoModuloActividades(where: { grupoModuloId: { eq: $grupoModuloId } }, limit: 1000, orderBy: [{ inicio: ASC }, { segmento: ASC }]) {
      id inicio fin
      actividad {
        id nombre numeroSesion duracion
        aprendizaje { indicadorCapacidad { id capacidadTerminal { unidadDidacticaId } } }
      }
    }
    practicasProgramadas: efsrtPppPracticas(where: { grupoModuloId: { eq: $grupoModuloId } }, limit: 1000) {
      id numero titulo fecha
    }
    jornadasProgramadas: grupoModuloJornadas(where: { grupoModuloId: { eq: $grupoModuloId } }, limit: 1000) {
      fecha tipo inicio fin horas
    }
    grupoModuloUnidadesDidacticas(where: { grupoModuloId: { eq: $grupoModuloId } }, limit: 500) {
      id
      orden
      grupoModuloId
      unidadDidacticaId
    }
    competenciaUnidadesDidacticas(where: { _or: [
      { competencia: { moduloId: { eq: $moduloId } }, competenciaContinuacionId: { isNull: true } },
      { competenciaContinuacion: { planModulo: { moduloId: { eq: $moduloId } } } }
    ] }, limit: 500) {
      id
      orden
      unidadDidacticaId
      competenciaId
      competenciaContinuacionId
      competencia { id nombre tipo moduloId orden }
    }
    unidadesDidacticas(limit: 50000) {
      id
      nombre
      duracion
      creditos
      sigla
    }
    capacidadesTerminales(limit: 50000) {
      id
      descripcion
      sigla
      orden
      unidadDidacticaId
    }
    indicadoresCapacidad(limit: 100000) {
      id
      descripcion
      sigla
      orden
      capacidadTerminalId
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
        }
      }
    }
    indicadorCapacidadEstudiantes: indicadoresCapacidadEstudiantes(limit: 200000) {
      id
      promedio
      matriculaId
      indicadorCapacidadId
    }
    capacidadTerminalEstudiantes: capacidadesTerminalesEstudiantes(limit: 200000) {
      id
      promedio
      matriculaId
      capacidadTerminalId
    }
    unidadesDidacticasEstudiantes(limit: 200000) {
      id
      promedio
      matriculaId
      unidadDidacticaId
    }
    efsrtPppEstudiantes(where: { grupoModuloId: { eq: $grupoModuloId } }, limit: 2000) {
      id
      promedioFinal
      grupoModuloId
      moduloEstudianteId
    }
  }
`;

const REGISTRO_AUXILIAR_MODULO_FIELDS = `
      id
      transitabilidad
      numeroTransitabilidad
      nombre
      orden
      grupoId
      moduloId
      grupo {
        id
        turnoNombre
        nombreDisplay
        semestreId
        personalId
        personal {
          displayName
          user {
            username
            nombre
            apellidoPaterno
            apellidoMaterno
          }
        }
        semestre {
          id
          titulo
          inicio
          fin
        }
      }
      modulo {
        titulo
        tituloComercial
      }
  `;

const REGISTRO_AUXILIAR_MODULOS_QUERY = `
  query RegistroAuxiliarModulos {
    semestres(limit: 500) { id titulo inicio fin }
    grupoModulos(limit: 3000) { ${REGISTRO_AUXILIAR_MODULO_FIELDS} }
  }
`;

type RegistroAuxiliarDocenteSetting = { settingKey: string; boolValue?: boolean | null; intValue?: number | null };
const REGISTRO_AUXILIAR_DOCENTE_SETTING_KEYS = [REGISTRO_AUXILIAR_HISTORICO_KEY, ...CURRENT_SEMESTRE_SETTING_KEYS];
const REGISTRO_AUXILIAR_DOCENTE_SETTINGS_FIELDS = `
  appSettings(where: { settingKey: { in: ${JSON.stringify(REGISTRO_AUXILIAR_DOCENTE_SETTING_KEYS)} } }, limit: 3) {
    settingKey boolValue intValue
  }
`;

const REGISTRO_AUXILIAR_DOCENTE_MODULOS_QUERY = `
  query RegistroAuxiliarDocenteModulos($uid: String!) {
    ${REGISTRO_AUXILIAR_DOCENTE_SETTINGS_FIELDS}
    grupoModulos(
      where: { grupo: {
        archivado: { ne: true },
        personal: { user: { documentId: { eq: $uid } } }
      } },
      limit: 3000,
      orderBy: { id: ASC }
    ) { ${REGISTRO_AUXILIAR_MODULO_FIELDS} }
  }
`;

const REGISTRO_AUXILIAR_ACCESS_QUERY = `
  query RegistroAuxiliarAccess($uid: String!, $grupoModuloId: Int!) {
    ${REGISTRO_AUXILIAR_DOCENTE_SETTINGS_FIELDS}
    semestres(limit: 500) { id inicio fin }
    grupoModulos(
      where: { id: { eq: $grupoModuloId }, grupo: {
        archivado: { ne: true },
        personal: { user: { documentId: { eq: $uid } } }
      } },
      limit: 1
    ) {
      grupo { semestre { id inicio fin } }
    }
  }
`;

const FIND_INDICADOR_ESTUDIANTE_QUERY = `
  query FindIndicadorEstudiante($matriculaId: Int!, $indicadorCapacidadId: Int!) {
    indicadorCapacidadEstudiantes: indicadoresCapacidadEstudiantes(
      where: { matriculaId: { eq: $matriculaId }, indicadorCapacidadId: { eq: $indicadorCapacidadId } },
      limit: 1
    ) {
      id
    }
  }
`;

const FIND_CAPACIDAD_ESTUDIANTE_QUERY = `
  query FindCapacidadEstudiante($matriculaId: Int!, $capacidadTerminalId: Int!) {
    capacidadTerminalEstudiantes: capacidadesTerminalesEstudiantes(
      where: { matriculaId: { eq: $matriculaId }, capacidadTerminalId: { eq: $capacidadTerminalId } },
      limit: 1
    ) {
      id
    }
  }
`;

const FIND_UNIDAD_ESTUDIANTE_QUERY = `
  query FindUnidadEstudiante($matriculaId: Int!, $unidadDidacticaId: Int!) {
    unidadesDidacticasEstudiantes(
      where: { matriculaId: { eq: $matriculaId }, unidadDidacticaId: { eq: $unidadDidacticaId } },
      limit: 1
    ) {
      id
    }
  }
`;

const FIND_MODULO_ESTUDIANTE_QUERY = `
  query FindModuloEstudiante($matriculaId: Int!, $grupoModuloId: Int!) {
    modulosEstudiantes(
      where: { matriculaId: { eq: $matriculaId }, grupoModuloId: { eq: $grupoModuloId } },
      limit: 1
    ) {
      id
    }
  }
`;

const FIND_MODULO_ESTUDIANTE_LEGACY_QUERY = `
  query FindModuloEstudianteLegacy($matriculaId: Int!, $moduloId: Int!, $grupoId: Int!) {
    modulosEstudiantes(
      where: { matriculaId: { eq: $matriculaId }, moduloId: { eq: $moduloId }, grupoId: { eq: $grupoId } },
      limit: 1
    ) {
      id
      grupoModuloId
    }
  }
`;

const FIND_EFSRT_PPP_ESTUDIANTE_QUERY = `
  query FindEfsrtPppEstudiante($grupoModuloId: Int!, $moduloEstudianteId: Int!) {
    efsrtPppEstudiantes(
      where: { grupoModuloId: { eq: $grupoModuloId }, moduloEstudianteId: { eq: $moduloEstudianteId } },
      limit: 1
    ) {
      id
    }
  }
`;

const FIND_USER_BY_DNI_QUERY = `
  query FindRegistroAuxiliarUserByDni($tipoDocumento: String!, $dni: String!) {
    users(where: { tipoDocumento: { eq: $tipoDocumento }, dni: { eq: $dni } }, limit: 1) {
      id
      documentId
      username
      email
      provider
      confirmed
      blocked
      dni
      tipoDocumento
      nombre
      apellidos
      apellidoPaterno
      apellidoMaterno
      sexo
      nacionalidad
      estadoCivil
      instruccion
      fechaNacimiento
      fechaVencimiento
      direccion
      distrito
      telefono
      celular
      correoInstitucional
      fechaCreacion
      fechaModificacion
      emailCreador
      avatar
      dniImagenFrenteUrl
      dniImagenReversoUrl
      dniImagenFrenteProcesadaUrl
      dniImagenReversoProcesadaUrl
      rolId
    }
  }
`;

const REGISTRO_AUXILIAR_CREATE_MATRICULA_CONTEXT_QUERY = `
  query RegistroAuxiliarCreateMatriculaContext($grupoModuloId: Int!) {
    grupoModulo(id: $grupoModuloId) {
      id
      transitabilidad
      numeroTransitabilidad
      grupoId
      moduloId
      grupo {
        id

        semestreId
      }
    }
  }
`;

const FIND_MODULO_ESTUDIANTE_DUPLICATE_QUERY = `
  query FindRegistroAuxiliarModuloEstudianteDuplicate($grupoModuloId: Int!, $grupoId: Int!, $moduloId: Int!) {
    modulosEstudiantesByGrupoModulo: modulosEstudiantes(where: { grupoModuloId: { eq: $grupoModuloId } }, limit: 1000) {
      id
      matriculaId
      grupoModuloId
      matricula {
        id
        archivado
        userId
      }
    }
    modulosEstudiantesLegacy: modulosEstudiantes(where: { grupoId: { eq: $grupoId }, moduloId: { eq: $moduloId } }, limit: 1000) {
      id
      matriculaId
      grupoModuloId
      matricula {
        id
        archivado
        userId
      }
    }
  }
`;

const REGISTRO_AUXILIAR_RETIRE_MATRICULA_QUERY = `
  query RegistroAuxiliarRetireMatriculaContext($grupoModuloId: Int!, $moduloEstudianteId: Int!) {
    grupoModulo(id: $grupoModuloId) {
      id
      transitabilidad
      numeroTransitabilidad
      grupoId
      moduloId
    }
    moduloEstudiante(id: $moduloEstudianteId) {
      id
      matriculaId
      moduloId
      grupoId
      matricula {
        id
        archivado
        user {
          id
          documentId
          blocked
        }
      }
    }
  }
`;

const INSERT_INDICADOR_ESTUDIANTE_MUTATION = `
  mutation InsertIndicadorEstudiante($data: IndicadorCapacidadEstudiante_Data! @allow(fields: "promedio matriculaId indicadorCapacidadId")) {
    indicadorCapacidadEstudiante_insert(data: $data)
  }
`;

const UPDATE_INDICADOR_ESTUDIANTE_MUTATION = `
  mutation UpdateIndicadorEstudiante($id: Int!, $data: IndicadorCapacidadEstudiante_Data! @allow(fields: "promedio")) {
    indicadorCapacidadEstudiante_update(id: $id, data: $data)
  }
`;

const INSERT_CAPACIDAD_ESTUDIANTE_MUTATION = `
  mutation InsertCapacidadEstudiante($data: CapacidadTerminalEstudiante_Data! @allow(fields: "promedio matriculaId capacidadTerminalId")) {
    capacidadTerminalEstudiante_insert(data: $data)
  }
`;

const UPDATE_CAPACIDAD_ESTUDIANTE_MUTATION = `
  mutation UpdateCapacidadEstudiante($id: Int!, $data: CapacidadTerminalEstudiante_Data! @allow(fields: "promedio")) {
    capacidadTerminalEstudiante_update(id: $id, data: $data)
  }
`;

const INSERT_UNIDAD_ESTUDIANTE_MUTATION = `
  mutation InsertUnidadEstudiante($data: UnidadDidacticaEstudiante_Data! @allow(fields: "promedio matriculaId unidadDidacticaId")) {
    unidadDidacticaEstudiante_insert(data: $data)
  }
`;

const UPDATE_UNIDAD_ESTUDIANTE_MUTATION = `
  mutation UpdateUnidadEstudiante($id: Int!, $data: UnidadDidacticaEstudiante_Data! @allow(fields: "promedio")) {
    unidadDidacticaEstudiante_update(id: $id, data: $data)
  }
`;

const UPDATE_MODULO_ESTUDIANTE_MUTATION = `
  mutation UpdateModuloEstudiante($id: Int!, $data: ModuloEstudiante_Data! @allow(fields: "promedio puntaje grupoModuloId")) {
    moduloEstudiante_update(id: $id, data: $data)
  }
`;

const INSERT_EFSRT_PPP_ESTUDIANTE_MUTATION = `
  mutation InsertEfsrtPppEstudiante($data: EfsrtPppEstudiante_Data! @allow(fields: "promedioFinal grupoModuloId moduloEstudianteId modoCalculo fechaRegistro fechaActualizacion")) {
    efsrtPppEstudiante_insert(data: $data)
  }
`;

const UPDATE_EFSRT_PPP_ESTUDIANTE_MUTATION = `
  mutation UpdateEfsrtPppEstudiante($id: Int!, $data: EfsrtPppEstudiante_Data! @allow(fields: "promedioFinal modoCalculo fechaActualizacion")) {
    efsrtPppEstudiante_update(id: $id, data: $data)
  }
`;

function matchesSemestreTitulo(value: string | null | undefined, expected: string) {
  return normalizeText(value) === normalizeText(expected);
}

function toTimestamp(value: string | null | undefined) {
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

function resolveSemestreTituloVigente(
  semestres: RegistroAuxiliarSemestreOption[],
  requestedTitulo?: string | null,
) {
  const explicitTitulo = String(requestedTitulo ?? "").trim();
  if (explicitTitulo) return explicitTitulo;

  const now = Date.now();
  const datedSemestres = semestres
    .map((semestre) => ({
      semestre,
      inicio: toTimestamp(semestre.inicio),
      fin: toTimestamp(semestre.fin),
    }))
    .filter((item) => item.semestre.titulo);

  const active = datedSemestres
    .filter((item) =>
      (item.inicio != null || item.fin != null) &&
      (item.inicio == null || item.inicio <= now) &&
      (item.fin == null || item.fin >= now),
    )
    .sort((a, b) => (b.inicio ?? 0) - (a.inicio ?? 0))[0]?.semestre.titulo;
  if (active) return active;

  const lastStarted = datedSemestres
    .filter((item) => item.inicio != null && item.inicio <= now)
    .sort((a, b) => (b.inicio ?? 0) - (a.inicio ?? 0))[0]?.semestre.titulo;
  if (lastStarted) return lastStarted;

  return semestres
    .slice()
    .sort((a, b) =>
      String(b.titulo ?? "").localeCompare(String(a.titulo ?? ""), "es", { numeric: true }) ||
      b.id - a.id,
    )[0]?.titulo ?? "";
}

function isDocenteRegistroRequester(context: https.CallableContext) {
  return !isSuperUserContext(context) && isDocenteRole(getRequesterRoleId(context));
}

function getRegistroAuxiliarModuloSemestreId(item: RegistroAuxiliarDocenteModulo) {
  const semestreId = item.grupo?.semestre?.id ?? item.grupo?.semestreId;
  return Number.isFinite(Number(semestreId)) ? Number(semestreId) : null;
}

function sortRegistroAuxiliarModulos(
  items: RegistroAuxiliarDocenteModulo[],
  semestreOrderById?: Map<number, number> | null,
) {
  return items
    .slice()
    .sort((a, b) =>
      (semestreOrderById
        ? (semestreOrderById.get(getRegistroAuxiliarModuloSemestreId(a) ?? -1) ?? Number.MAX_SAFE_INTEGER)
          - (semestreOrderById.get(getRegistroAuxiliarModuloSemestreId(b) ?? -1) ?? Number.MAX_SAFE_INTEGER)
        : 0) ||
      String(a.grupo?.semestre?.titulo ?? "").localeCompare(String(b.grupo?.semestre?.titulo ?? ""), "es", { numeric: true }) ||
      String(a.grupo?.nombreDisplay ?? "").localeCompare(String(b.grupo?.nombreDisplay ?? ""), "es", { numeric: true }) ||
      String(a.nombre || a.modulo?.titulo || a.modulo?.tituloComercial || "").localeCompare(
        String(b.nombre || b.modulo?.titulo || b.modulo?.tituloComercial || ""),
        "es",
        { numeric: true },
      ) ||
      (a.orden ?? 0) - (b.orden ?? 0) ||
      a.id - b.id,
    );
}

function buildRegistroAuxiliarGrupos(modulos: RegistroAuxiliarDocenteModulo[]) {
  const grupos = new Map<number, RegistroAuxiliarGrupoOption>();

  for (const item of sortRegistroAuxiliarModulos(modulos)) {
    const grupo = item.grupo;
    if (!grupo?.id) continue;

    const current: RegistroAuxiliarGrupoOption = grupos.get(grupo.id) ?? {
      id: grupo.id,
      nombreDisplay: grupo.nombreDisplay ?? null,
      semestreId: grupo.semestreId ?? grupo.semestre?.id ?? null,
      turnoNombre: grupo.turnoNombre ?? null,
      semestre: grupo.semestre ? {
        titulo: grupo.semestre.titulo ?? null,
        inicio: grupo.semestre.inicio ?? null,
        fin: grupo.semestre.fin ?? null,
      } : null,
      personal: grupo.personal ?? null,
      grupoModulos: [],
    };

    current.grupoModulos.push({
      id: item.id,
      nombre: item.nombre ?? null,
      transitabilidad: item.transitabilidad ?? false,
      numeroTransitabilidad: item.numeroTransitabilidad ?? null,
      orden: item.orden ?? null,
      moduloId: item.moduloId,
      modulo: item.modulo ?? null,
    });
    grupos.set(grupo.id, current);
  }

  return Array.from(grupos.values())
    .sort((a, b) =>
      String(a.semestre?.titulo ?? "").localeCompare(String(b.semestre?.titulo ?? ""), "es", { numeric: true }) ||
      String(a.nombreDisplay ?? "").localeCompare(String(b.nombreDisplay ?? ""), "es", { numeric: true }) ||
      a.id - b.id,
    );
}

function puedeConsultarHistorialDocente(settings: RegistroAuxiliarDocenteSetting[]) {
  return settings.find((item) => item.settingKey === REGISTRO_AUXILIAR_HISTORICO_KEY)?.boolValue !== false;
}

async function loadRegistroAuxiliarDocenteModulos(uid: string) {
  const response = await dataConnect.executeGraphql<
    { grupoModulos: RegistroAuxiliarDocenteModulo[]; appSettings: RegistroAuxiliarDocenteSetting[] },
    { uid: string }
  >(REGISTRO_AUXILIAR_DOCENTE_MODULOS_QUERY, { variables: { uid } });
  const modulos = response.data.grupoModulos ?? [];
  const settings = response.data.appSettings ?? [];
  if (puedeConsultarHistorialDocente(settings)) return modulos;

  const semestreActualId = resolveConfiguredCurrentSemestreId(settings);
  return semestreActualId ? modulos.filter((item) => item.grupo?.semestreId === semestreActualId) : [];
}

async function ensureRegistroAuxiliarAccess(
  context: https.CallableContext,
  grupoModuloId: number,
  action: PermissionAction,
) {
  await requirePermission(context, "registro-auxiliar", action);
  if (!isDocenteRegistroRequester(context)) return;

  const uid = context.auth?.uid;
  if (!uid) throw new https.HttpsError("unauthenticated", "Debes iniciar sesion.");

  const response = await dataConnect.executeGraphql<{
    grupoModulos: Array<{ grupo?: { semestre?: RegistroAuxiliarSemestreOption | null } | null }>;
    appSettings: RegistroAuxiliarDocenteSetting[];
    semestres: RegistroAuxiliarSemestreOption[];
  }, { uid: string; grupoModuloId: number }>(
    REGISTRO_AUXILIAR_ACCESS_QUERY,
    { variables: { uid, grupoModuloId } },
  );

  const semestre = response.data.grupoModulos?.[0]?.grupo?.semestre;
  if (!semestre) {
    throw new https.HttpsError("permission-denied", "No tienes permiso para abrir este modulo.");
  }
  const settings = response.data.appSettings ?? [];
  if (!puedeConsultarHistorialDocente(settings) && semestre.id !== resolveConfiguredCurrentSemestreId(settings)) {
    throw new https.HttpsError("permission-denied", "La consulta de notas está limitada al semestre actual.");
  }
  const closesAt = registroAuxiliarClosesAt(semestre, response.data.semestres ?? [], resolveConfiguredCurrentSemestreId(settings));
  if (action !== "view" && closesAt !== null && Date.now() >= closesAt) {
    throw new https.HttpsError("failed-precondition", "Comenzó el siguiente semestre. El registro auxiliar es de solo lectura.");
  }
}

function average(values: Array<number | null | undefined>) {
  const valid = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (valid.length === 0 || valid.length !== values.length) return null;
  return Math.round(valid.reduce((sum, value) => sum + value, 0) / valid.length);
}

function weightedAverage(values: Array<{ value: number | null | undefined; weight: number | null | undefined }>) {
  let weightedSum = 0;
  let totalWeight = 0;
  const rawValues: Array<number | null | undefined> = [];

  for (const item of values) {
    rawValues.push(item.value);
    if (typeof item.value !== "number" || !Number.isFinite(item.value)) return null;
    if (typeof item.weight !== "number" || !Number.isFinite(item.weight) || item.weight <= 0) continue;
    weightedSum += item.value * item.weight;
    totalWeight += item.weight;
  }

  if (totalWeight <= 0) return average(rawValues);
  return Math.round(weightedSum / totalWeight);
}

function roundPromedio(value: number | null | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round(value);
}

function sum(values: Array<number | null | undefined>) {
  const valid = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (valid.length === 0) return null;
  return Math.round(valid.reduce((total, value) => total + value, 0) * 100) / 100;
}

function normalizedNota(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(0, Math.min(20, Math.round(numeric * 100) / 100));
}

function normalizeText(value: unknown) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function usesOpcionOcupacionalRules(value: unknown) {
  const normalized = normalizeText(value);
  return normalized.includes("opcion ocupacional") || normalized.includes("modulo ocupacional");
}

function asCleanString(value: unknown) {
  const text = String(value ?? "").trim().replace(/\s+/g, " ");
  return text ? text : null;
}

function resolveInstitutionalEmailForDni(dni: string) {
  return `${dni}@cetprosmp.edu.pe`;
}

function buildStudentUsername(data: {
  nombres?: string | null;
  apellidoPaterno?: string | null;
  apellidoMaterno?: string | null;
}) {
  return [data.nombres, data.apellidoPaterno, data.apellidoMaterno].filter(Boolean).join(" ").trim() || "Estudiante";
}

async function getAuthUserByEmailOrNull(email: string) {
  return authAdmin
    .getUserByEmail(email)
    .catch((error: unknown) =>
      (error as { code?: string } | null)?.code === "auth/user-not-found" ? null : Promise.reject(error),
    );
}

async function getAuthUserByUidOrNull(uid: string | null | undefined) {
  const value = String(uid || "").trim();
  if (!value || value.startsWith("matricula:")) return null;
  return authAdmin
    .getUser(value)
    .catch((error: unknown) =>
      (error as { code?: string } | null)?.code === "auth/user-not-found" ? null : Promise.reject(error),
    );
}

async function findRegistroAuxiliarUserByDni(dni: string) {
  const response = await dataConnect.executeGraphql<
    { users: RegistroAuxiliarUserRow[] },
    { tipoDocumento: string; dni: string }
  >(FIND_USER_BY_DNI_QUERY, { variables: { tipoDocumento: getIdentityDocumentType(dni)!, dni } });
  return response.data.users?.[0] ?? null;
}

async function ensureRegistroAuxiliarStudentUser(
  dni: string,
  dniData: IdentityStudentData,
  existingUser: RegistroAuxiliarUserRow | null,
  context: https.CallableContext,
) {
  const role = await getRoleById(STUDENT_ROLE_ID);
  const permissionLevel = role?.scala ?? DEFAULT_LEVEL;
  const now = new Date().toISOString();
  const nombre = asCleanString(dniData.nombre);
  const apellidoPaterno = asCleanString(dniData.apellidoPaterno);
  const apellidoMaterno = asCleanString(dniData.apellidoMaterno);
  const username = buildStudentUsername({ nombres: nombre, apellidoPaterno, apellidoMaterno });
  const institutionalEmail = resolveInstitutionalEmailForDni(dni);
  const existingAuth = await getAuthUserByEmailOrNull(institutionalEmail)
    ?? await getAuthUserByUidOrNull(existingUser?.documentId);

  const authUser = existingAuth
    ? await authAdmin.updateUser(existingAuth.uid, {
        email: institutionalEmail,
        password: dni,
        displayName: username,
        emailVerified: true,
        disabled: false,
      }).then(() => authAdmin.getUser(existingAuth.uid))
    : await authAdmin.createUser({
        email: institutionalEmail,
        password: dni,
        displayName: username,
        emailVerified: true,
        disabled: false,
      });

  await authAdmin.setCustomUserClaims(authUser.uid, { role: String(STUDENT_ROLE_ID), level: permissionLevel });

  const payload = buildUserDataFromInput({
    documentId: authUser.uid,
    username,
    email: asCleanString(dniData.email) || existingUser?.email || institutionalEmail,
    correoInstitucional: institutionalEmail,
    provider: "password",
    confirmed: true,
    blocked: false,
    tipoDocumento: getIdentityDocumentType(dni),
    dni,
    nombre,
    apellidoPaterno,
    apellidoMaterno,
    sexo: normalizeIdentitySexo(dniData.sexo),
    nacionalidad: asCleanString(dniData.nacionalidad),
    fechaNacimiento: normalizeIdentityDate(dniData.fechaNacimiento),
    estadoCivil: asCleanString(dniData.estadoCivil),
    instruccion: asCleanString(dniData.instruccion),
    nombreColegio: asCleanString(dniData.nombreColegio),
    direccion: asCleanString(dniData.direccion),
    distrito: asCleanString(dniData.distrito),
    celular: asCleanString(dniData.celular),
    telefono: asCleanString(dniData.telefono),
    fechaCreacion: existingUser?.fechaCreacion ?? now,
    fechaModificacion: now,
    emailCreador: existingUser?.emailCreador ?? asCleanString(context.auth?.token?.email),
    rolId: STUDENT_ROLE_ID,
    avatar: existingUser?.avatar ?? authUser.photoURL ?? null,
  });

  if (existingUser?.id) {
    const updated = await dataConnect.executeGraphql<
      { user_update: unknown },
      { id: number; data: DataConnectUserInput }
    >(UPDATE_USER_MUTATION, { variables: { id: existingUser.id, data: payload } });
    return getIdFromKeyOutput(updated.data.user_update) ?? existingUser.id;
  }

  return upsertDataConnectUserByDocumentId(authUser.uid, payload);
}

async function upsertIndicadorPromedio(matriculaId: number, indicadorCapacidadId: number, promedio: number | null) {
  const existing = await dataConnect.executeGraphql<
    { indicadorCapacidadEstudiantes: Array<{ id: number }> },
    { matriculaId: number; indicadorCapacidadId: number }
  >(FIND_INDICADOR_ESTUDIANTE_QUERY, { variables: { matriculaId, indicadorCapacidadId } });
  const id = existing.data.indicadorCapacidadEstudiantes?.[0]?.id;
  if (id) {
    await dataConnect.executeGraphql<unknown, { id: number; data: { promedio: number | null } }>(
      UPDATE_INDICADOR_ESTUDIANTE_MUTATION,
      { variables: { id, data: { promedio } } },
    );
    return id;
  }
  const inserted = await dataConnect.executeGraphql<
    { indicadorCapacidadEstudiante_insert: unknown },
    { data: { promedio: number | null; matriculaId: number; indicadorCapacidadId: number } }
  >(
    INSERT_INDICADOR_ESTUDIANTE_MUTATION,
    { variables: { data: { promedio, matriculaId, indicadorCapacidadId } } },
  );
  return getIdFromKeyOutput(inserted.data.indicadorCapacidadEstudiante_insert);
}

async function upsertCapacidadPromedio(matriculaId: number, capacidadTerminalId: number, promedio: number | null) {
  const existing = await dataConnect.executeGraphql<
    { capacidadTerminalEstudiantes: Array<{ id: number }> },
    { matriculaId: number; capacidadTerminalId: number }
  >(FIND_CAPACIDAD_ESTUDIANTE_QUERY, { variables: { matriculaId, capacidadTerminalId } });
  const id = existing.data.capacidadTerminalEstudiantes?.[0]?.id;
  if (id) {
    await dataConnect.executeGraphql<unknown, { id: number; data: { promedio: number | null } }>(
      UPDATE_CAPACIDAD_ESTUDIANTE_MUTATION,
      { variables: { id, data: { promedio } } },
    );
    return id;
  }
  const inserted = await dataConnect.executeGraphql<
    { capacidadTerminalEstudiante_insert: unknown },
    { data: { promedio: number | null; matriculaId: number; capacidadTerminalId: number } }
  >(
    INSERT_CAPACIDAD_ESTUDIANTE_MUTATION,
    { variables: { data: { promedio, matriculaId, capacidadTerminalId } } },
  );
  return getIdFromKeyOutput(inserted.data.capacidadTerminalEstudiante_insert);
}

async function upsertUnidadPromedio(matriculaId: number, unidadDidacticaId: number, promedio: number | null) {
  const existing = await dataConnect.executeGraphql<
    { unidadesDidacticasEstudiantes: Array<{ id: number }> },
    { matriculaId: number; unidadDidacticaId: number }
  >(FIND_UNIDAD_ESTUDIANTE_QUERY, { variables: { matriculaId, unidadDidacticaId } });
  const id = existing.data.unidadesDidacticasEstudiantes?.[0]?.id;
  if (id) {
    await dataConnect.executeGraphql<unknown, { id: number; data: { promedio: number | null } }>(
      UPDATE_UNIDAD_ESTUDIANTE_MUTATION,
      { variables: { id, data: { promedio } } },
    );
    return id;
  }
  const inserted = await dataConnect.executeGraphql<
    { unidadDidacticaEstudiante_insert: unknown },
    { data: { promedio: number | null; matriculaId: number; unidadDidacticaId: number } }
  >(
    INSERT_UNIDAD_ESTUDIANTE_MUTATION,
    { variables: { data: { promedio, matriculaId, unidadDidacticaId } } },
  );
  return getIdFromKeyOutput(inserted.data.unidadDidacticaEstudiante_insert);
}

async function updateModuloResultado(
  matriculaId: number,
  grupoModuloId: number,
  moduloId: number,
  grupoId: number,
  promedio: number | null,
  puntaje: number | null,
) {
  let existing = await dataConnect.executeGraphql<
    { modulosEstudiantes: Array<{ id: number; grupoModuloId?: number | null }> },
    { matriculaId: number; grupoModuloId: number }
  >(FIND_MODULO_ESTUDIANTE_QUERY, { variables: { matriculaId, grupoModuloId } });
  if (!existing.data.modulosEstudiantes?.length) {
    existing = await dataConnect.executeGraphql<
      { modulosEstudiantes: Array<{ id: number; grupoModuloId?: number | null }> },
      { matriculaId: number; moduloId: number; grupoId: number }
    >(FIND_MODULO_ESTUDIANTE_LEGACY_QUERY, { variables: { matriculaId, moduloId, grupoId } });
  }
  const id = existing.data.modulosEstudiantes?.[0]?.id;
  if (!id) return null;
  await dataConnect.executeGraphql<unknown, { id: number; data: { promedio: number | null; puntaje: number | null; grupoModuloId: number } }>(
    UPDATE_MODULO_ESTUDIANTE_MUTATION,
    { variables: { id, data: { promedio, puntaje, grupoModuloId } } },
  );
  return id;
}

async function ensureEfsrtPppEstudiante(grupoModuloId: number, moduloEstudianteId: number) {
  const existing = await dataConnect.executeGraphql<
    { efsrtPppEstudiantes: Array<{ id: number }> },
    { grupoModuloId: number; moduloEstudianteId: number }
  >(FIND_EFSRT_PPP_ESTUDIANTE_QUERY, { variables: { grupoModuloId, moduloEstudianteId } });
  const id = existing.data.efsrtPppEstudiantes?.[0]?.id;
  if (id) return id;

  const now = new Date().toISOString();
  const inserted = await dataConnect.executeGraphql<
    { efsrtPppEstudiante_insert: unknown },
    {
      data: {
        grupoModuloId: number;
        moduloEstudianteId: number;
        modoCalculo: string;
        fechaRegistro: string;
        fechaActualizacion: string;
      };
    }
  >(
    INSERT_EFSRT_PPP_ESTUDIANTE_MUTATION,
    {
      variables: {
        data: {
          grupoModuloId,
          moduloEstudianteId,
          modoCalculo: "detalle",
          fechaRegistro: now,
          fechaActualizacion: now,
        },
      },
    },
  );
  return getIdFromKeyOutput(inserted.data.efsrtPppEstudiante_insert);
}

async function upsertEfsrtPppPromedio(grupoModuloId: number, moduloEstudianteId: number, promedioFinal: number | null) {
  const existing = await dataConnect.executeGraphql<
    { efsrtPppEstudiantes: Array<{ id: number }> },
    { grupoModuloId: number; moduloEstudianteId: number }
  >(FIND_EFSRT_PPP_ESTUDIANTE_QUERY, { variables: { grupoModuloId, moduloEstudianteId } });
  const id = existing.data.efsrtPppEstudiantes?.[0]?.id;
  const now = new Date().toISOString();
  if (id) {
    await dataConnect.executeGraphql<
      unknown,
      { id: number; data: { promedioFinal: number | null; modoCalculo: string; fechaActualizacion: string } }
    >(
      UPDATE_EFSRT_PPP_ESTUDIANTE_MUTATION,
      { variables: { id, data: { promedioFinal, modoCalculo: "manual", fechaActualizacion: now } } },
    );
    return id;
  }

  const inserted = await dataConnect.executeGraphql<
    { efsrtPppEstudiante_insert: unknown },
    {
      data: {
        promedioFinal: number | null;
        grupoModuloId: number;
        moduloEstudianteId: number;
        modoCalculo: string;
        fechaRegistro: string;
        fechaActualizacion: string;
      };
    }
  >(
    INSERT_EFSRT_PPP_ESTUDIANTE_MUTATION,
    {
      variables: {
        data: {
          promedioFinal,
          grupoModuloId,
          moduloEstudianteId,
          modoCalculo: "manual",
          fechaRegistro: now,
          fechaActualizacion: now,
        },
      },
    },
  );
  return getIdFromKeyOutput(inserted.data.efsrtPppEstudiante_insert);
}

function getAcademicOrder(item: { id: number; orden?: number | null }) {
  return item.orden ?? item.id;
}

function mergeModuloEstudiantesForGrupoModulo(
  grupoModuloId: number,
  primary: RegistroAuxiliarModuloEstudiante[] = [],
  legacy: RegistroAuxiliarModuloEstudiante[] = [],
) {
  const byId = new Map<number, RegistroAuxiliarModuloEstudiante>();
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

export const listRegistroAuxiliarDocenteModulos = https.onCall(async (data, context) => {
  await requirePermission(context, "registro-auxiliar", "view");

  const requestedSemestreTitulo = String(data?.semestreTitulo ?? "").trim();
  if (isDocenteRegistroRequester(context)) {
    if (!requestedSemestreTitulo) return loadCurrentDocenteModulos(context.auth!.uid);
    const modulos = await loadRegistroAuxiliarDocenteModulos(context.auth!.uid);
    return {
      modulos: sortRegistroAuxiliarModulos(modulos.filter((item) =>
        matchesSemestreTitulo(item.grupo?.semestre?.titulo, requestedSemestreTitulo),
      )),
      semestreTitulo: requestedSemestreTitulo,
    };
  }

  try {
    const [response, semestreConsultaIds] = await Promise.all([
      dataConnect.executeGraphql<{
      semestres: RegistroAuxiliarSemestreOption[];
      grupoModulos: RegistroAuxiliarDocenteModulo[];
    }, Record<string, never>>(
      REGISTRO_AUXILIAR_MODULOS_QUERY,
    ),
      getConfiguredSemestreConsultaIds(),
    ]);
    const allowedSemestreIds = semestreConsultaIds.length > 0 ? new Set(semestreConsultaIds) : null;
    const semestres = (response.data.semestres ?? []).filter((semestre) =>
      !allowedSemestreIds || allowedSemestreIds.has(semestre.id),
    );
    const grupoModulos = (response.data.grupoModulos ?? []).filter((item) => {
      const semestreId = item.grupo?.semestre?.id ?? item.grupo?.semestreId;
      return !allowedSemestreIds || allowedSemestreIds.has(Number(semestreId));
    });

    const semestreTitulo = resolveSemestreTituloVigente(semestres, requestedSemestreTitulo);
    const modulos = sortRegistroAuxiliarModulos(requestedSemestreTitulo
      ? grupoModulos.filter((item) => matchesSemestreTitulo(item.grupo?.semestre?.titulo, semestreTitulo))
      : grupoModulos);

    return { modulos, semestreTitulo };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in listRegistroAuxiliarDocenteModulos:", error);
    throw new https.HttpsError("internal", "No se pudieron cargar los modulos del docente.");
  }
});

export const listRegistroAuxiliarOpciones = https.onCall(async (_data, context) => {
  await requirePermission(context, "registro-auxiliar", "view");

  if (isDocenteRegistroRequester(context)) {
    const [modulos, datoGeneral] = await Promise.all([
      loadRegistroAuxiliarDocenteModulos(context.auth!.uid), fetchDatosGeneralesGlobales(),
    ]);
    const semestres = new Map<number, RegistroAuxiliarSemestreOption>();
    for (const { grupo } of modulos) {
      const semestre = grupo?.semestre;
      if (semestre?.id) semestres.set(semestre.id, { ...semestre, id: semestre.id });
    }
    return {
      grupos: buildRegistroAuxiliarGrupos(modulos),
      semestres: Array.from(semestres.values()).sort((a, b) =>
        String(b.titulo ?? "").localeCompare(String(a.titulo ?? ""), "es", { numeric: true }) || b.id - a.id,
      ),
      datoGeneral, datosGenerales: datoGeneral,
    };
  }

  try {
    const [optionsResponse, datoGeneral, semestreConsultaIds] = await Promise.all([
      dataConnect.executeGraphql<{
        semestres: RegistroAuxiliarSemestreOption[];
        grupoModulos: RegistroAuxiliarDocenteModulo[];
      }, Record<string, never>>(
        REGISTRO_AUXILIAR_MODULOS_QUERY,
      ),
      fetchDatosGeneralesGlobales(),
      getConfiguredSemestreConsultaIds(),
    ]);
    const allowedSemestreIds = semestreConsultaIds.length > 0 ? new Set(semestreConsultaIds) : null;
    const allowedGrupoModulos = (optionsResponse.data.grupoModulos ?? []).filter((item) => {
      const semestreId = item.grupo?.semestre?.id ?? item.grupo?.semestreId;
      return !allowedSemestreIds || allowedSemestreIds.has(Number(semestreId));
    });

    const grupos = buildRegistroAuxiliarGrupos(allowedGrupoModulos);
    const semestreIds = new Set(
      grupos
        .map((grupo) => grupo.semestreId)
        .filter((id): id is number => typeof id === "number" && Number.isFinite(id)),
    );
    const semestres = (optionsResponse.data.semestres ?? [])
      .filter((semestre) => semestreIds.has(semestre.id))
      .sort((a, b) =>
        String(a.titulo ?? "").localeCompare(String(b.titulo ?? ""), "es", { numeric: true }) ||
        a.id - b.id,
      );

    return { grupos, semestres, datoGeneral, datosGenerales: datoGeneral };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in listRegistroAuxiliarOpciones:", error);
    throw new https.HttpsError("internal", "No se pudieron cargar las opciones del registro auxiliar.");
  }
});

export const getRegistroAuxiliar = https.onCall(async (data, context) => {
  const grupoModuloId = toNumber(data?.grupoModuloId, -1);
  if (grupoModuloId <= 0) {
    throw new https.HttpsError("invalid-argument", "grupoModuloId is required.");
  }
  await ensureRegistroAuxiliarAccess(context, grupoModuloId, "view");

  try {
    const contextResponse = await dataConnect.executeGraphql<
      { grupoModulo: RegistroAuxiliarGrupoModulo | null },
      { grupoModuloId: number }
    >(REGISTRO_AUXILIAR_CONTEXT_QUERY, { variables: { grupoModuloId } });
    const grupoModulo = contextResponse.data.grupoModulo;
    if (!grupoModulo?.grupoId || !grupoModulo?.moduloId) {
      throw new https.HttpsError("not-found", "No se encontro el grupo-modulo solicitado.");
    }
    const { grupoId, moduloId } = grupoModulo;

    const response = await dataConnect.executeGraphql<{
      sesionesCurriculares: Array<{ id: number; inicio: string; fin: string; actividad: { id: number; nombre?: string | null; numeroSesion?: number | null; duracion?: number | null; aprendizaje?: { indicadorCapacidad?: { capacidadTerminal?: { unidadDidacticaId?: number | null } | null } | null } | null } }>;
      practicasProgramadas: Array<{ id: number; numero: number; titulo?: string | null; fecha?: string | null }>;
      jornadasProgramadas: Array<{ fecha: string; tipo: string; inicio: string; fin: string; horas: number }>;
      grupoModuloUnidadesDidacticas: Array<{ orden?: number | null; unidadDidacticaId: number }>;
      competenciaUnidadesDidacticas: CurricularUnitRelation[];
      unidadesDidacticas: RegistroAuxiliarUnidad[];
      capacidadesTerminales: RegistroAuxiliarCapacidad[];
      indicadoresCapacidad: RegistroAuxiliarIndicador[];
      modulosEstudiantesByGrupoModulo: RegistroAuxiliarModuloEstudiante[];
      modulosEstudiantesLegacy: RegistroAuxiliarModuloEstudiante[];
      indicadorCapacidadEstudiantes: RegistroAuxiliarRow[];
      capacidadTerminalEstudiantes: RegistroAuxiliarRow[];
      unidadesDidacticasEstudiantes: RegistroAuxiliarRow[];
      efsrtPppEstudiantes: RegistroAuxiliarEfsrtPppEstudiante[];
    }, { grupoModuloId: number; grupoId: number; moduloId: number }>(
      REGISTRO_AUXILIAR_DETAIL_QUERY,
      { variables: { grupoModuloId, grupoId, moduloId } },
    );

    await applyPeriodSelection(response.data, moduloId, grupoModulo.grupo?.semestreId, usesOpcionOcupacionalRules(grupoModulo.modulo?.plan?.carrera?.tipoCarrera?.nombre));
    const unidadIds = buildUnidadIds(response.data);
    const unidadIdSet = new Set(unidadIds);
    const capacidadByUnidad = new Map<number, RegistroAuxiliarCapacidad[]>();
    for (const capacidad of response.data.capacidadesTerminales ?? []) {
      if (!capacidad.unidadDidacticaId || !unidadIdSet.has(capacidad.unidadDidacticaId)) continue;
      const current = capacidadByUnidad.get(capacidad.unidadDidacticaId) ?? [];
      current.push(capacidad);
      capacidadByUnidad.set(capacidad.unidadDidacticaId, current);
    }
    const indicadorByCapacidad = new Map<number, RegistroAuxiliarIndicador[]>();
    for (const indicador of response.data.indicadoresCapacidad ?? []) {
      if (!indicador.capacidadTerminalId) continue;
      const current = indicadorByCapacidad.get(indicador.capacidadTerminalId) ?? [];
      current.push(indicador);
      indicadorByCapacidad.set(indicador.capacidadTerminalId, current);
    }

    const unidadById = new Map((response.data.unidadesDidacticas ?? []).map((unidad) => [unidad.id, unidad]));
    const jornadasPpp = new Map((response.data.jornadasProgramadas ?? [])
      .filter((jornada) => jornada.tipo === "ppp")
      .map((jornada) => [jornada.fecha, jornada]));
    const sesiones = [
      ...(response.data.sesionesCurriculares ?? []).map((item) => ({
        id: `curricular-${item.id}`,
        tipo: "curricular",
        numero: item.actividad.numeroSesion ?? null,
        nombre: item.actividad.nombre ?? "Sesión curricular",
        unidad: unidadById.get(item.actividad.aprendizaje?.indicadorCapacidad?.capacidadTerminal?.unidadDidacticaId ?? -1)?.nombre ?? null,
        inicio: item.inicio,
        fin: item.fin,
        horasAcademicas: item.actividad.duracion ?? null,
      })),
      ...(response.data.practicasProgramadas ?? []).flatMap((item) => {
        const fecha = toDateOnlyInputValue(item.fecha) || null;
        const jornada = fecha ? jornadasPpp.get(fecha) : null;
        return jornada ? [{
          id: `ppp-${item.id}`,
          tipo: "ppp",
          numero: item.numero,
          nombre: item.titulo ?? `Práctica ${item.numero}`,
          unidad: null,
          inicio: jornada.inicio,
          fin: jornada.fin,
          horasAcademicas: jornada.horas,
        }] : [];
      }),
    ].sort((a, b) => Date.parse(a.inicio) - Date.parse(b.inicio) || (a.numero ?? 0) - (b.numero ?? 0));
    const planId = grupoModulo.modulo?.plan?.id;
    const curricularCodes = planId
      ? buildCurriculumDescendantCodes(await readCurriculumGraph(planId))
      : { competencias: new Map<number, string>(), unidades: new Map<number, string>(), capacidades: new Map<number, string>(), indicadores: new Map<number, string>() };
    const competenciaIdByUnidad = new Map(
      (response.data.competenciaUnidadesDidacticas ?? []).map((item) => [item.unidadDidacticaId, item.competenciaId]),
    );
    const estructura = unidadIds
      .map((unidadId) => unidadById.get(unidadId))
      .filter((unidad): unidad is RegistroAuxiliarUnidad => Boolean(unidad))
      .map((unidad) => ({
        ...unidad,
        capacidadesTerminales: (capacidadByUnidad.get(unidad.id) ?? [])
          .slice()
          .sort((a, b) => getAcademicOrder(a) - getAcademicOrder(b) || a.id - b.id)
          .map((capacidad) => ({
            ...capacidad,
            codigo: curricularCodes.capacidades.get(capacidad.id) ?? null,
            competenciaCodigo: curricularCodes.competencias.get(competenciaIdByUnidad.get(unidad.id) ?? -1) ?? null,
            indicadoresCapacidad: (indicadorByCapacidad.get(capacidad.id) ?? [])
              .slice()
              .sort((a, b) => getAcademicOrder(a) - getAcademicOrder(b) || a.id - b.id)
              .map((indicador) => ({
                ...indicador,
                codigo: curricularCodes.indicadores.get(indicador.id) ?? null,
              })),
          })),
      }));

    const modulosEstudiantes = mergeModuloEstudiantesForGrupoModulo(
      grupoModuloId,
      response.data.modulosEstudiantesByGrupoModulo ?? [],
      response.data.modulosEstudiantesLegacy ?? [],
    );
    const matriculaIds = new Set(modulosEstudiantes.map((item) => item.matriculaId));
    const moduloEstudianteIds = new Set(modulosEstudiantes.map((item) => item.id));
    const indicadorIds = new Set<number>();
    const capacidadIds = new Set<number>();
    for (const unidad of estructura) {
      for (const capacidad of unidad.capacidadesTerminales) {
        capacidadIds.add(capacidad.id);
        for (const indicador of capacidad.indicadoresCapacidad) indicadorIds.add(indicador.id);
      }
    }

    return {
      grupo: grupoModulo.grupo ?? null,
      grupoModulo,
      estructura,
      sesiones,
      estudiantes: modulosEstudiantes
        .filter((item) => !item.matricula?.archivado)
        .sort((a, b) => {
          const aUser = a.matricula?.user;
          const bUser = b.matricula?.user;
          const aName = `${aUser?.apellidoPaterno ?? ""} ${aUser?.apellidoMaterno ?? ""} ${aUser?.nombre ?? ""}`.trim();
          const bName = `${bUser?.apellidoPaterno ?? ""} ${bUser?.apellidoMaterno ?? ""} ${bUser?.nombre ?? ""}`.trim();
          return aName.localeCompare(bName, "es", { numeric: true }) || a.matriculaId - b.matriculaId;
        }),
      notas: (response.data.indicadorCapacidadEstudiantes ?? [])
        .filter((item) => matriculaIds.has(item.matriculaId) && item.indicadorCapacidadId && indicadorIds.has(item.indicadorCapacidadId)),
      promediosCapacidad: (response.data.capacidadTerminalEstudiantes ?? [])
        .filter((item) => matriculaIds.has(item.matriculaId) && item.capacidadTerminalId && capacidadIds.has(item.capacidadTerminalId)),
      promediosUnidad: (response.data.unidadesDidacticasEstudiantes ?? [])
        .filter((item) => matriculaIds.has(item.matriculaId) && item.unidadDidacticaId && unidadIdSet.has(item.unidadDidacticaId)),
      promediosEfsrtPpp: (response.data.efsrtPppEstudiantes ?? [])
        .filter((item) => moduloEstudianteIds.has(item.moduloEstudianteId)),
    };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in getRegistroAuxiliar:", error);
    throw new https.HttpsError("internal", "No se pudo cargar el registro auxiliar.");
  }
});

export const updateRegistroAuxiliarGrupoModuloFechas = https.onCall(async (data: RegistroAuxiliarFechasInput, context) => {
  await requirePermission(context, "registro-auxiliar", "edit");

  const grupoModuloId = toNumber(data?.grupoModuloId, -1);
  if (grupoModuloId <= 0) {
    throw new https.HttpsError("invalid-argument", "grupoModuloId is required.");
  }

  await ensureRegistroAuxiliarAccess(context, grupoModuloId, "edit");
  const inicio = asNullableTimestamp(data?.inicio) ?? null;
  const fin = asNullableTimestamp(data?.fin) ?? null;
  const inicioTime = inicio ? Date.parse(inicio) : null;
  const finTime = fin ? Date.parse(fin) : null;
  if (inicioTime !== null && Number.isNaN(inicioTime)) {
    throw new https.HttpsError("invalid-argument", "La fecha de inicio no es valida.");
  }
  if (finTime !== null && Number.isNaN(finTime)) {
    throw new https.HttpsError("invalid-argument", "La fecha de fin no es valida.");
  }
  if (inicioTime !== null && finTime !== null && inicioTime > finTime) {
    throw new https.HttpsError("invalid-argument", "La fecha de inicio no puede ser mayor que la fecha de fin.");
  }

  try {
    const updated = await dataConnect.executeGraphql<
      { grupoModulo_update: unknown },
      { id: number; data: { inicio: string | null; fin: string | null } }
    >(
      `mutation UpdateRegistroAuxiliarGrupoModuloFechas($id: Int!, $data: GrupoModulo_Data! @allow(fields: "inicio fin")) {
        grupoModulo_update(id: $id, data: $data)
      }`,
      { variables: { id: grupoModuloId, data: { inicio, fin } } },
    );

    if (!updated.data.grupoModulo_update) {
      throw new https.HttpsError("not-found", "No se encontro el grupo-modulo solicitado.");
    }

    return { grupoModuloId, inicio, fin };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in updateRegistroAuxiliarGrupoModuloFechas:", error);
    throw new https.HttpsError("internal", "No se pudieron guardar las fechas del modulo.");
  }
});

export const createRegistroAuxiliarMatricula = runWith({ timeoutSeconds: 180, secrets: [PANEL_API_PERU_SECRET] }).https.onCall(async (data: RegistroAuxiliarMatriculaInput, context) => {
  const grupoModuloId = toNumber(data?.grupoModuloId, -1);
  const dni = typeof data?.dni === "string" ? data.dni.trim() : "";
  if (grupoModuloId <= 0) {
    throw new https.HttpsError("invalid-argument", "grupoModuloId is required.");
  }
  const documentError = getIdentityDocumentError(dni);
  if (documentError) {
    throw new https.HttpsError("invalid-argument", documentError);
  }

  await ensureRegistroAuxiliarAccess(context, grupoModuloId, "create");

  let matriculaId: number | null = null;
  try {
    const contextResponse = await dataConnect.executeGraphql<{
      grupoModulo: {
        id: number;
        grupoId?: number | null;
        moduloId?: number | null;
        grupo?: {
          id?: number | null;

          semestreId?: number | null;
        } | null;
      } | null;
    }, { grupoModuloId: number }>(
      REGISTRO_AUXILIAR_CREATE_MATRICULA_CONTEXT_QUERY,
      { variables: { grupoModuloId } },
    );

    const grupoModulo = contextResponse.data.grupoModulo;
    const grupoId = grupoModulo?.grupoId ?? grupoModulo?.grupo?.id ?? null;
    const moduloId = grupoModulo?.moduloId ?? null;
    const semestreId = grupoModulo?.grupo?.semestreId ?? null;
    if (!grupoId || !moduloId || !semestreId) {
      throw new https.HttpsError("failed-precondition", "El grupo-modulo no tiene grupo, modulo o semestre asociado.");
    }

    const [existingUser, responsableUserId] = await Promise.all([
      findRegistroAuxiliarUserByDni(dni),
      findDataConnectUserIdByDocumentId(context.auth!.uid),
    ]);
    if (!responsableUserId) throw new https.HttpsError("failed-precondition", "Tu usuario no está registrado en la aplicación.");
    let userId = existingUser?.id ?? null;
    if (!userId) {
      let dniData: IdentityStudentData;
      if (data.manual !== undefined) {
        if (!data.manual || typeof data.manual !== "object" || Array.isArray(data.manual)
          || Object.values(data.manual).some(value => value !== null && typeof value !== "string")) {
          throw new https.HttpsError("invalid-argument", "Los datos del estudiante no son válidos.");
        }
        const errors = validateManualStudent(data.manual, true, dayInAppTimeZone());
        if (Object.keys(errors).length) {
          throw new https.HttpsError("invalid-argument", "Completa los campos obligatorios.", { fields: errors });
        }
        dniData = isAttendingSecondary(data.manual.instruccion)
          ? data.manual
          : { ...data.manual, nombreColegio: null };
      } else {
        if (getIdentityDocumentType(dni) === "CE") {
          throw new https.HttpsError("failed-precondition", "Completa la matrícula manualmente.", { manualEntryRequired: true });
        }
        dniData = await lookupIdentityDocument(dni);
      }
      userId = await ensureRegistroAuxiliarStudentUser(dni, dniData, null, context);
    }

    const duplicates = await dataConnect.executeGraphql<{
      modulosEstudiantesByGrupoModulo: RegistroAuxiliarModuloEstudiante[];
      modulosEstudiantesLegacy: RegistroAuxiliarModuloEstudiante[];
    }, { grupoModuloId: number; grupoId: number; moduloId: number }>(
      FIND_MODULO_ESTUDIANTE_DUPLICATE_QUERY,
      { variables: { grupoModuloId, grupoId, moduloId } },
    );

    const duplicateItems = mergeModuloEstudiantesForGrupoModulo(
      grupoModuloId,
      duplicates.data.modulosEstudiantesByGrupoModulo ?? [],
      duplicates.data.modulosEstudiantesLegacy ?? [],
    ) as Array<{
        id: number;
        matriculaId: number;
        matricula?: { id?: number | null; archivado?: boolean | null; userId?: number | null } | null;
      }>;

    const duplicate = duplicateItems.find((item) =>
      item.matricula?.userId === userId && item.matricula?.archivado !== true,
    );
    if (duplicate) {
      throw new https.HttpsError("already-exists", "El estudiante ya esta matriculado en este grupo-modulo.");
    }

    await ensureNoMatriculaScheduleConflicts({ userId, selections: [{ grupoModuloId, grupoId, moduloId }] });

    const matriculaPayload = buildMatriculaDataFromInput({
      recibo: null,
      fecha: new Date().toISOString(),
      codigoInscripcion: await getNextCodigoInscripcionForCurrentYear(),
      archivado: false,
      grupoId,
      semestreId,
      userId,
      responsableUserId,
    });
    const created = await dataConnect.executeGraphql<
      { matricula_insert: unknown },
      { data: DataConnectMatriculaInput }
    >(INSERT_MATRICULA_MUTATION, { variables: { data: matriculaPayload } });
    matriculaId = getIdFromKeyOutput(created.data.matricula_insert);
    if (!matriculaId) {
      throw new Error("No se pudo obtener el id de la matricula creada.");
    }

    const moduloEstudiantePayload = buildModuloEstudianteDataFromInput({
      matriculaId,
      moduloId,
      grupoId,
      grupoModuloId,
      promedio: null,
      puntaje: null,
    });
    const createdModuloEstudiante = await dataConnect.executeGraphql<
      { moduloEstudiante_insert: unknown },
      { data: DataConnectModuloEstudianteInput }
    >(INSERT_MODULO_ESTUDIANTE_MUTATION, { variables: { data: moduloEstudiantePayload } });
    const moduloEstudianteId = getIdFromKeyOutput(createdModuloEstudiante.data.moduloEstudiante_insert);
    if (!moduloEstudianteId) {
      throw new Error("No se pudo obtener el id del modulo-estudiante creado.");
    }

    const student = await dataConnect.executeGraphql<{ moduloEstudiante: RegistroAuxiliarModuloEstudiante | null }, { id: number }>(
      `query CreatedRegistroStudent($id:Int!){moduloEstudiante(id:$id){id matriculaId moduloId grupoId grupoModuloId promedio puntaje matricula{id codigoInscripcion user{id dni nombre apellidos apellidoPaterno apellidoMaterno username}}}}`,
      { variables: { id: moduloEstudianteId } },
    );
    if (!student.data.moduloEstudiante) throw new Error("No se pudo leer el estudiante matriculado.");

    return {
      estudiante: student.data.moduloEstudiante,
      userId,
      matriculaId,
      moduloEstudianteId,
      grupoModuloId,
      dni,
    };
  } catch (error) {
    if (matriculaId) {
      try {
        await deleteMatriculaTree(matriculaId);
      } catch (cleanupError) {
        console.error("Error cleaning failed registro auxiliar matricula:", cleanupError);
      }
    }
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in createRegistroAuxiliarMatricula:", error);
    throw new https.HttpsError("internal", "No se pudo crear la matricula desde el registro auxiliar.");
  }
});

export const retireRegistroAuxiliarMatricula = https.onCall(async (data: RegistroAuxiliarRetireMatriculaInput, context) => {
  const grupoModuloId = toNumber(data?.grupoModuloId, -1);
  const moduloEstudianteId = toNumber(data?.moduloEstudianteId, -1);
  if (grupoModuloId <= 0 || moduloEstudianteId <= 0) {
    throw new https.HttpsError("invalid-argument", "grupoModuloId y moduloEstudianteId son requeridos.");
  }
  await ensureRegistroAuxiliarAccess(context, grupoModuloId, "delete");

  try {
    const result = await deleteMatriculaModulo(grupoModuloId, moduloEstudianteId);
    await syncMatriculasCurrentSemesterSheetBestEffort("retirar inscripción desde registro auxiliar");
    return {
      ...result,
      userBlocked: false,
    };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in retireRegistroAuxiliarMatricula:", error);
    throw new https.HttpsError("internal", "No se pudo retirar la matricula del registro.");
  }
});

export const updateRegistroAuxiliarEstudianteNombre = https.onCall(async (
  data: RegistroAuxiliarEstudianteNombreInput,
  context,
) => {
  const grupoModuloId = toNumber(data?.grupoModuloId, -1);
  const moduloEstudianteId = toNumber(data?.moduloEstudianteId, -1);
  if (grupoModuloId <= 0 || moduloEstudianteId <= 0) {
    throw new https.HttpsError("invalid-argument", "grupoModuloId y moduloEstudianteId son requeridos.");
  }

  await ensureRegistroAuxiliarAccess(context, grupoModuloId, "edit");
  await requirePermission(context, "users", "edit");

  const apellidoPaterno = asCleanString(data?.apellidoPaterno);
  const apellidoMaterno = asCleanString(data?.apellidoMaterno);
  const nombres = asCleanString(data?.nombres);
  if (!apellidoPaterno || !apellidoMaterno || !nombres) {
    throw new https.HttpsError("invalid-argument", "Apellido paterno, apellido materno y nombres son requeridos.");
  }

  try {
    const response = await dataConnect.executeGraphql<{
      grupoModulo: { id: number; grupoId: number; moduloId: number } | null;
      moduloEstudiante: {
        id: number;
        moduloId: number;
        grupoId?: number | null;
        matricula?: {
          id: number;
          archivado?: boolean | null;
          user?: {
            id: number;
            documentId?: string | null;
          } | null;
        } | null;
      } | null;
    }, { grupoModuloId: number; moduloEstudianteId: number }>(
      REGISTRO_AUXILIAR_RETIRE_MATRICULA_QUERY,
      { variables: { grupoModuloId, moduloEstudianteId } },
    );
    const grupoModulo = response.data.grupoModulo;
    const moduloEstudiante = response.data.moduloEstudiante;
    const user = moduloEstudiante?.matricula?.user;
    if (
      !grupoModulo ||
      !moduloEstudiante ||
      moduloEstudiante.grupoId !== grupoModulo.grupoId ||
      moduloEstudiante.moduloId !== grupoModulo.moduloId ||
      moduloEstudiante.matricula?.archivado ||
      !user?.id
    ) {
      throw new https.HttpsError("not-found", "No se encontro el estudiante en este registro.");
    }

    const username = buildStudentUsername({ nombres, apellidoPaterno, apellidoMaterno });
    const payload: DataConnectUserInput = {
      username,
      nombre: nombres,
      apellidoPaterno,
      apellidoMaterno,
      fechaModificacion: new Date().toISOString(),
    };

    const updated = await dataConnect.executeGraphql<
      { user_update: unknown },
      { id: number; data: DataConnectUserInput }
    >(UPDATE_USER_MUTATION, { variables: { id: user.id, data: payload } });

    const documentId = asCleanString(user.documentId);
    if (documentId && !documentId.startsWith("matricula:")) {
      await authAdmin.updateUser(documentId, { displayName: username }).catch((error: unknown) => {
        const code = (error as { code?: string } | null)?.code;
        if (code !== "auth/user-not-found") throw error;
      });
    }

    return {
      id: getIdFromKeyOutput(updated.data.user_update) ?? user.id,
      user: {
        id: user.id,
        username,
        nombre: nombres,
        apellidoPaterno,
        apellidoMaterno,
      },
    };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in updateRegistroAuxiliarEstudianteNombre:", error);
    throw new https.HttpsError("internal", "No se pudo actualizar el nombre del estudiante.");
  }
});

type RegistroStudentProfileInput = {
  grupoModuloId?: unknown;
  moduloEstudianteId?: unknown;
  user?: IdentityStudentData & { dni?: string | null };
};

const UPDATE_REGISTRO_STUDENT_WITH_EXPECTED_INSTRUCTION_MUTATION = `
  mutation UpdateRegistroStudentWithExpectedInstruction(
    $id: Int!, $instruction: String!,
    $data: User_Data! @allow(fields: "nombre apellidoPaterno apellidoMaterno apellidos username sexo nacionalidad estadoCivil instruccion nombreColegio direccion distrito celular telefono email fechaNacimiento dni tipoDocumento fechaModificacion")
  ) {
    user_updateMany(where: { id: { eq: $id }, instruccion: { eq: $instruction } }, data: $data)
  }
`;

async function loadRegistroStudentProfile(data: RegistroStudentProfileInput, context: https.CallableContext) {
  const grupoModuloId = toNumber(data?.grupoModuloId, -1);
  const moduloEstudianteId = toNumber(data?.moduloEstudianteId, -1);
  if (grupoModuloId <= 0 || moduloEstudianteId <= 0) {
    throw new https.HttpsError("invalid-argument", "Selecciona un estudiante del registro.");
  }
  await ensureRegistroAuxiliarAccess(context, grupoModuloId, "edit");
  await requirePermission(context, "users", "edit");
  const response = await dataConnect.executeGraphql<{
    grupoModulo: { id: number; grupoId: number; moduloId: number } | null;
    moduloEstudiante: {
      grupoModuloId?: number | null; grupoId?: number | null; moduloId: number;
      matricula?: { archivado?: boolean | null; user?: RegistroAuxiliarUserRow | null } | null;
    } | null;
  }, { grupoModuloId: number; moduloEstudianteId: number }>(`
    query RegistroStudentProfile($grupoModuloId: Int!, $moduloEstudianteId: Int!) {
      grupoModulo(id: $grupoModuloId) { id grupoId moduloId }
      moduloEstudiante(id: $moduloEstudianteId) {
        grupoModuloId grupoId moduloId
        matricula { archivado user {
          id documentId dni tipoDocumento nombre apellidoPaterno apellidoMaterno username
          fechaNacimiento sexo instruccion nombreColegio nacionalidad estadoCivil
          direccion distrito celular telefono email
        } }
      }
    }`, { variables: { grupoModuloId, moduloEstudianteId } });
  const { grupoModulo, moduloEstudiante } = response.data;
  const belongs = moduloEstudiante?.grupoModuloId
    ? moduloEstudiante.grupoModuloId === grupoModuloId
    : moduloEstudiante?.grupoId === grupoModulo?.grupoId && moduloEstudiante?.moduloId === grupoModulo?.moduloId;
  const user = moduloEstudiante?.matricula?.user;
  if (!grupoModulo || !moduloEstudiante || !belongs || moduloEstudiante.matricula?.archivado || !user?.id) {
    throw new https.HttpsError("not-found", "No se encontró el estudiante en este registro.");
  }
  return user;
}

export const getRegistroAuxiliarEstudianteDatos = https.onCall(async (data: RegistroStudentProfileInput, context) => {
  const user = await loadRegistroStudentProfile(data, context);
  return { user };
});

export const updateRegistroAuxiliarEstudianteDatos = https.onCall(async (data: RegistroStudentProfileInput, context) => {
  const existingUser = await loadRegistroStudentProfile(data, context);
  const input = data.user;
  if (!input || typeof input !== "object" || Array.isArray(input)
    || Object.values(input).some(value => value !== null && typeof value !== "string")) {
    throw new https.HttpsError("invalid-argument", "Los datos del estudiante no son válidos.");
  }
  const errors = validateManualStudent(input, false, dayInAppTimeZone());
  if (Object.keys(errors).length) throw new https.HttpsError("invalid-argument", "Revisa los datos ingresados.", { fields: errors });
  const payload: DataConnectUserInput = { fechaModificacion: new Date().toISOString() };
  for (const key of ["nombre", "apellidoPaterno", "apellidoMaterno", "sexo", "nacionalidad", "estadoCivil",
    "instruccion", "direccion", "distrito", "celular", "telefono", "email"] as const) {
    if (key in input) payload[key] = asCleanString(input[key]);
  }
  const instruction = "instruccion" in input ? payload.instruccion : existingUser.instruccion;
  if ("nombreColegio" in input && isAttendingSecondary(instruction)) {
    payload.nombreColegio = asCleanString(input.nombreColegio);
  }
  if ("fechaNacimiento" in input) payload.fechaNacimiento = asNullableTimestamp(normalizeIdentityDate(input.fechaNacimiento));
  if ("dni" in input) {
    const dni = String(input.dni ?? "").trim();
    const documentError = dni ? getIdentityDocumentError(dni) : null;
    if (documentError) throw new https.HttpsError("invalid-argument", documentError);
    if (dni && (dni !== existingUser.dni || getIdentityDocumentType(dni) !== existingUser.tipoDocumento)) {
      const duplicate = await findRegistroAuxiliarUserByDni(dni);
      if (duplicate && duplicate.id !== existingUser.id) throw new https.HttpsError("already-exists", "El documento pertenece a otro usuario.");
    }
    payload.dni = dni || null;
    payload.tipoDocumento = dni ? getIdentityDocumentType(dni) : null;
  }
  const merged = { ...existingUser, ...payload };
  if (["nombre", "apellidoPaterno", "apellidoMaterno"].some(key => key in input)) {
    payload.apellidos = [merged.apellidoPaterno, merged.apellidoMaterno].filter(Boolean).join(" ") || null;
    payload.username = buildStudentUsername({ nombres: merged.nombre, apellidoPaterno: merged.apellidoPaterno, apellidoMaterno: merged.apellidoMaterno });
  }
  const variables = { id: existingUser.id, data: payload };
  if (!("instruccion" in input) && "nombreColegio" in payload && instruction) {
    const result = await dataConnect.executeGraphql<{ user_updateMany: number }, typeof variables & { instruction: string }>(
      UPDATE_REGISTRO_STUDENT_WITH_EXPECTED_INSTRUCTION_MUTATION, { variables: { ...variables, instruction } });
    if (result.data.user_updateMany !== 1) {
      throw new https.HttpsError("aborted", "El grado de instrucción cambió. Vuelve a abrir la ficha.");
    }
  } else {
    await dataConnect.executeGraphql<{ user_update: unknown }, typeof variables>(UPDATE_USER_MUTATION, { variables });
  }
  if (payload.username && existingUser.documentId && !existingUser.documentId.startsWith("matricula:")) {
    await authAdmin.updateUser(existingUser.documentId, { displayName: payload.username }).catch((error: unknown) => {
      if ((error as { code?: string })?.code !== "auth/user-not-found") throw error;
    });
  }
  return { user: { ...existingUser, ...payload } };
});

export const saveRegistroAuxiliar = https.onCall(async (data: RegistroAuxiliarSaveInput, context) => {
  const grupoModuloId = toNumber(data?.grupoModuloId, -1);
  const notas = Array.isArray(data?.notas) ? data.notas : [];
  const efsrtPppPromedios = Array.isArray(data?.efsrtPppPromedios) ? data.efsrtPppPromedios : [];
  if (grupoModuloId <= 0) {
    throw new https.HttpsError("invalid-argument", "grupoModuloId is required.");
  }
  await ensureRegistroAuxiliarAccess(context, grupoModuloId, "edit");

  const cleanNotas = notas
    .map((item) => ({
      matriculaId: toNumber(item.matriculaId, -1),
      indicadorCapacidadId: toNumber(item.indicadorCapacidadId, -1),
      nota: normalizedNota(item.nota),
    }))
    .filter((item) => item.matriculaId > 0 && item.indicadorCapacidadId > 0);

  const cleanEfsrtPppPromedios = efsrtPppPromedios
    .map((item) => ({
      moduloEstudianteId: toNumber(item.moduloEstudianteId, -1),
      promedioFinal: normalizedNota(item.promedioFinal),
    }))
    .filter((item) => item.moduloEstudianteId > 0);

  if (data.partial === true && (cleanNotas.length !== notas.length || cleanEfsrtPppPromedios.length !== efsrtPppPromedios.length
    || notas.some(row => row.nota !== null && (typeof row.nota !== "number" || !Number.isFinite(row.nota) || row.nota < 0 || row.nota > 20))
    || efsrtPppPromedios.some(row => row.promedioFinal !== null && (typeof row.promedioFinal !== "number" || !Number.isFinite(row.promedioFinal) || row.promedioFinal < 0 || row.promedioFinal > 20)))) {
    throw new https.HttpsError("invalid-argument", "Las notas deben estar entre 0 y 20 y pertenecer a una matrícula e indicador válidos.");
  }

  try {
    const grupoModuloResponse = await dataConnect.executeGraphql<
      {
        grupoModulo: (RegistroAuxiliarGrupoModulo & {
          modulo?: {
            creditosEfsrt?: number | null;
            plan?: {
              carrera?: {
                tipoCarrera?: {
                  nombre?: string | null;
                } | null;
              } | null;
            } | null;
          } | null;
        }) | null;
      },
      { grupoModuloId: number }
    >(
      `query RegistroAuxiliarSaveGrupoModulo($grupoModuloId: Int!) {
        grupoModulo(id: $grupoModuloId) {
          id
          transitabilidad
          numeroTransitabilidad
          grupoId
          moduloId
          grupo { semestreId }
          modulo {
            creditosEfsrt
            plan {
              carrera {
                tipoCarrera {
                  nombre
                }
              }
            }
          }
        }
      }`,
      { variables: { grupoModuloId } },
    );
    const grupoModulo = grupoModuloResponse.data.grupoModulo;
    if (!grupoModulo?.grupoId || !grupoModulo?.moduloId) {
      throw new https.HttpsError("not-found", "No se encontro el grupo-modulo solicitado.");
    }
    const { grupoId, moduloId } = grupoModulo;
    const usesOcupacionalRules = usesOpcionOcupacionalRules(grupoModulo.modulo?.plan?.carrera?.tipoCarrera?.nombre);

    const contextResponse = await dataConnect.executeGraphql<{
      grupoModuloUnidadesDidacticas: Array<{ orden?: number | null; unidadDidacticaId: number }>;
      competenciaUnidadesDidacticas: CurricularUnitRelation[];
      unidadesDidacticas: Array<Pick<RegistroAuxiliarUnidad, "id" | "creditos">>;
      capacidadesTerminales: RegistroAuxiliarCapacidad[];
      indicadoresCapacidad: RegistroAuxiliarIndicador[];
      modulosEstudiantesByGrupoModulo: RegistroAuxiliarModuloEstudiante[];
      modulosEstudiantesLegacy: RegistroAuxiliarModuloEstudiante[];
    }, { grupoModuloId: number; grupoId: number; moduloId: number }>(
      `
        query RegistroAuxiliarSaveContext($grupoModuloId: Int!, $grupoId: Int!, $moduloId: Int!) {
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
          ${data.partial === true ? '' : `
          unidadesDidacticas(limit: 50000) {
            id
            creditos
          }
          capacidadesTerminales(limit: 50000) {
            id
            descripcion
            sigla
            orden
            unidadDidacticaId
          }
          indicadoresCapacidad(limit: 100000) {
            id
            descripcion
            sigla
            orden
            capacidadTerminalId
          }
          `}
          modulosEstudiantesByGrupoModulo: modulosEstudiantes(where: { grupoModuloId: { eq: $grupoModuloId } }, limit: 1000) {
            id
            matriculaId
            grupoModuloId
          }
          modulosEstudiantesLegacy: modulosEstudiantes(where: { grupoId: { eq: $grupoId }, moduloId: { eq: $moduloId } }, limit: 1000) {
            id
            matriculaId
            grupoModuloId
          }
        }
      `,
      { variables: { grupoModuloId, grupoId, moduloId } },
    );

    if (data.partial === true) {
      const unitIds = buildUnidadIds(contextResponse.data);
      const scoped = await dataConnect.executeGraphql<Pick<typeof contextResponse.data, "unidadesDidacticas" | "capacidadesTerminales" | "indicadoresCapacidad">, { units: number[] }>(`query PartialRegistroStructure($units:[Int!]!) {
        unidadesDidacticas(where:{id:{in:$units}},limit:50000){id creditos}
        capacidadesTerminales(where:{unidadDidacticaId:{in:$units}},limit:50000){id orden unidadDidacticaId}
        indicadoresCapacidad(where:{capacidadTerminal:{unidadDidacticaId:{in:$units}}},limit:100000){id orden capacidadTerminalId}
      }`, { variables: { units: unitIds } });
      Object.assign(contextResponse.data, scoped.data);
    }

    await applyPeriodSelection(contextResponse.data, moduloId, grupoModulo.grupo?.semestreId);
    const unidadIds = buildUnidadIds(contextResponse.data);
    const unidadIdSet = new Set(unidadIds);
    const moduloCreditoEfsrt = grupoModulo.modulo?.creditosEfsrt ?? null;
    const unidadCreditoById = new Map(
      (contextResponse.data.unidadesDidacticas ?? [])
        .filter((unidad) => unidadIdSet.has(unidad.id))
        .map((unidad) => [unidad.id, unidad.creditos ?? null]),
    );
    const capacidades = (contextResponse.data.capacidadesTerminales ?? [])
      .filter((capacidad) => capacidad.unidadDidacticaId && unidadIdSet.has(capacidad.unidadDidacticaId))
      .sort((a, b) =>
        unidadIds.indexOf(a.unidadDidacticaId ?? -1) - unidadIds.indexOf(b.unidadDidacticaId ?? -1) ||
        getAcademicOrder(a) - getAcademicOrder(b) ||
        a.id - b.id,
      );
    const capacidadById = new Map(capacidades.map((capacidad) => [capacidad.id, capacidad]));
    const indicadores = (contextResponse.data.indicadoresCapacidad ?? [])
      .filter((indicador) => indicador.capacidadTerminalId && capacidadById.has(indicador.capacidadTerminalId))
      .sort((a, b) =>
        getAcademicOrder(a) - getAcademicOrder(b) ||
        a.id - b.id,
      );
    const indicadorById = new Map(indicadores.map((indicador) => [indicador.id, indicador]));
    const moduloEstudiantes = mergeModuloEstudiantesForGrupoModulo(
      grupoModuloId,
      contextResponse.data.modulosEstudiantesByGrupoModulo ?? [],
      contextResponse.data.modulosEstudiantesLegacy ?? [],
    );
    const moduloEstudianteIds = new Set(moduloEstudiantes.map((item) => item.id));
    const moduloEstudianteIdByMatricula = new Map(moduloEstudiantes.map((item) => [item.matriculaId, item.id]));
    if (data.partial === true) return await savePartialRegistroGrades({
      grupoModuloId, usesOcupacionalRules, moduloCreditoEfsrt, unidadIds, unidadCreditoById,
      capacidades, indicadores, moduloEstudiantes, notas: cleanNotas, efsrtPppPromedios: cleanEfsrtPppPromedios,
    }, { average, roundPromedio, weightedAverage, sum });
    const efsrtPppByModuloEstudianteId = new Map(
      cleanEfsrtPppPromedios.map((item) => [item.moduloEstudianteId, item.promedioFinal] as const),
    );
    const notasByMatricula = new Map<number, Map<number, number | null>>();

    for (const nota of cleanNotas) {
      if (!indicadorById.has(nota.indicadorCapacidadId)) continue;
      await upsertIndicadorPromedio(nota.matriculaId, nota.indicadorCapacidadId, nota.nota);
      const current = notasByMatricula.get(nota.matriculaId) ?? new Map<number, number | null>();
      current.set(nota.indicadorCapacidadId, nota.nota);
      notasByMatricula.set(nota.matriculaId, current);
    }

    for (const [matriculaId, notasByIndicador] of notasByMatricula.entries()) {
      const capacidadPromedios = new Map<number, number | null>();
      const unidadPromedios = new Map<number, number | null>();

      for (const capacidad of capacidades) {
        const indicadorIds = indicadores
          .filter((indicador) => indicador.capacidadTerminalId === capacidad.id)
          .map((indicador) => indicador.id);
        const values = indicadorIds.map((indicadorId) => notasByIndicador.get(indicadorId));
        const completeAverage = average(values);
        const promedio = usesOcupacionalRules && completeAverage !== null
          ? roundPromedio(values[values.length - 1])
          : completeAverage;
        capacidadPromedios.set(capacidad.id, promedio);
        await upsertCapacidadPromedio(matriculaId, capacidad.id, promedio);
      }

      for (const unidadId of unidadIds) {
        const unidadCapacidadIds = capacidades
          .filter((capacidad) => capacidad.unidadDidacticaId === unidadId)
          .map((capacidad) => capacidad.id);
        const promedio = average(unidadCapacidadIds.map((capacidadId) => capacidadPromedios.get(capacidadId)));
        unidadPromedios.set(unidadId, promedio);
        await upsertUnidadPromedio(matriculaId, unidadId, promedio);
      }

      const moduloEstudianteId = await updateModuloResultado(
        matriculaId,
        grupoModuloId,
        moduloId,
        grupoId,
        usesOcupacionalRules
          ? average(unidadIds.map((unidadId) => unidadPromedios.get(unidadId)))
          : weightedAverage(
            unidadIds.map((unidadId) => ({
              value: unidadPromedios.get(unidadId),
              weight: unidadCreditoById.get(unidadId),
            })),
          ),
        usesOcupacionalRules
          ? sum(unidadIds.map((unidadId) => unidadPromedios.get(unidadId)))
          : sum([
            ...unidadIds.map((unidadId) => unidadPromedios.get(unidadId)),
            efsrtPppByModuloEstudianteId.get(moduloEstudianteIdByMatricula.get(matriculaId) ?? -1),
          ]),
      );
      if (moduloEstudianteId && !usesOcupacionalRules) {
        await ensureEfsrtPppEstudiante(grupoModuloId, moduloEstudianteId);
      }
    }

    let efsrtPppSaved = 0;
    if (!usesOcupacionalRules) {
      for (const promedio of cleanEfsrtPppPromedios) {
        if (!moduloEstudianteIds.has(promedio.moduloEstudianteId)) continue;
        await upsertEfsrtPppPromedio(grupoModuloId, promedio.moduloEstudianteId, promedio.promedioFinal);
        efsrtPppSaved += 1;
      }
    }

    return { saved: cleanNotas.length, efsrtPppSaved };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in saveRegistroAuxiliar:", error);
    throw new https.HttpsError("internal", "No se pudo guardar el registro auxiliar.");
  }
});
