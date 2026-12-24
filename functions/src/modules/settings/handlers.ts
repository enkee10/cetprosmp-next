import { CERTIFICATES_WITHOUT_EFSRT_KEY } from "../reportes/certificateEligibility.js";
import { https } from "firebase-functions/v1";
import { getConfiguredCurrentSemestreId } from "../core/docenteSemester.js";
import {
  INSERT_APP_SETTING_MUTATION,
  UPDATE_APP_SETTING_MUTATION,
} from "../../dataconnectOperations.js";
import { dataConnect } from "../core/dataConnectCore.js";
import { requireAuthenticated, requirePermission } from "../core/permissions.js";
import { DataConnectAppSetting, DataConnectAppSettingInput } from "../core/types.js";
import { HIDE_OCCUPATIONAL_CURRICULUM_KEY } from "../planes/visibilityPolicy.js";
import { certificateNumberSettings, readCertificateSequence, updateCertificateNumberSettings } from "../reportes/certificateSequence.js";
import { isValidTitleNumber, occupiedTitleNumbers, readTitleSequence, titleNumberSettings, titleYear, updateTitleNumberSettings } from "../reportes/titleSequence.js";
import { getDateOnlyParts } from "../../shared/appDateTime.js";

const USE_CROPPED_PHOTO_AS_STUDENT_AVATAR_KEY =
  "visualizaciones.usarRecorteFotografiaComoAvatarEstudiantes";
const USE_GENERATIVE_AVATAR_KEY =
  "visualizaciones.usarGeneradorImagenesAvatar";
const AVATAR_GENERATION_MODEL_KEY =
  "visualizaciones.modeloGeneradorImagenesAvatar";
const SHOW_STUDENT_AVATARS_IN_LISTS_KEY =
  "visualizaciones.mostrarImagenAvatarEstudiantesEnListas";
const SHOW_STUDENT_AVATAR_IN_CERTIFICATES_KEY =
  "visualizaciones.visualizarAvatarEstudianteCertificados";
const SHOW_STUDENT_AVATAR_IN_FICHA_MATRICULA_KEY =
  "visualizaciones.visualizarAvatarEstudianteFichaMatricula";
const SHOW_STUDENT_AVATAR_IN_TITLES_KEY =
  "visualizaciones.visualizarAvatarEstudianteTitulos";
const USE_AVATARS_IN_CERTIFICADOS_TITULOS_KEY =
  "general.usarAvataresEnCertificadosTitulos";
const USE_DNI_RECOGNITION_KEY =
  "general.activarReconocimientoDni";
const MATRICULA_FORM_DNI_RECOGNITION_KEY =
  "formularioMatricula.activarReconocimientoDni";
const CURRENT_SEMESTRE_ID_KEY =
  "general.semestreActualId";
const QUERY_SEMESTRES_IDS_KEY =
  "general.semestresConsultaIds";
const USE_PREVIOUS_SEMESTRE_DOCENTE_LISTS_KEY =
  "general.usarListasSemestreAnteriorDocentes";
const MATRICULA_FORM_ACCEPTS_RESPONSES_KEY =
  "formularioMatricula.aceptaRespuestas";
const MATRICULA_NEXT_FORM_ACCEPTS_RESPONSES_KEY =
  "formularioMatricula.siguienteAceptaRespuestas";
const MATRICULA_FORM_BACKGROUND_COLOR_KEY =
  "formularioMatricula.fondoColor";
const MATRICULA_NEXT_FORM_BACKGROUND_COLOR_KEY =
  "formularioMatricula.siguienteFondoColor";
const LEGACY_MATRICULA_FORM_ACCEPTS_RESPONSES_KEY =
  "general.formularioMatriculaAceptaRespuestas";
const MATRICULA_FORM_SEMESTRE_ID_KEY =
  "formularioMatricula.semestreId";
const CURRICULAR_CONTENT_PREVIEW_KEY =
  "programacionCurricular.mostrarContenidoEnCuadroEmergente";
const CURRICULAR_EMPLOYABILITY_COLOR_KEY =
  "programacionCurricular.usarOtroColorCompetenciasEmpleabilidad";
const CURRICULAR_SESSION_RESOURCES_KEY =
  "programacionCurricular.mostrarRecursosEnSesiones";
const SHOW_REGISTRO_STUDENT_EDIT_BUTTON_KEY =
  "registroAuxiliar.mostrarBotonEditarEstudiantes";
const TITLE_ISSUE_DATE_KEY = "certificadosTitulos.fechaEmisionTitulo";
const EXPEDITO_REPORT_NUMBER_KEY = "certificadosTitulos.numeroInformeExpedito";
export const REGISTRO_AUXILIAR_HISTORICO_KEY = "registroAuxiliar.permitirSemestresAnterioresDocentes";
const REGISTRO_CAPACITY_AVERAGES_KEY = "registroAuxiliar.mostrarPromediosPorCapacidad";
const REGISTRO_PRINT_CAPACITY_AVERAGES_KEY = "registroAuxiliar.mostrarPromediosPorCapacidadImpresion";
const REGISTRO_GENERAL_AVERAGE_KEY = "registroAuxiliar.mostrarPromedioGeneral";
const REGISTRO_SCORE_KEY = "registroAuxiliar.mostrarPuntaje";
const REGISTRO_PRINT_SCORE_KEY = "registroAuxiliar.mostrarPuntajeImpresion";
const REGISTRO_PRINT_EFSRT_KEY = "registroAuxiliar.mostrarEfsrtPppImpresion";
const REGISTRO_PRINT_GENERAL_AVERAGE_KEY = "registroAuxiliar.mostrarPromedioGeneralImpresion";

const DEFAULT_SETTINGS = {
  programacionCurricular: {
    mostrarRecursosEnSesiones: false,
    mostrarContenidoEnCuadroEmergente: true,
    usarOtroColorCompetenciasEmpleabilidad: true,
  },
  registroAuxiliar: {
    mostrarBotonEditarEstudiantes: true,
    permitirSemestresAnterioresDocentes: true,
    mostrarPromediosPorCapacidad: false,
    mostrarPromediosPorCapacidadImpresion: false,
    mostrarPromedioGeneral: true,
    mostrarPuntaje: true,
    mostrarPuntajeImpresion: false,
    mostrarEfsrtPppImpresion: true,
    mostrarPromedioGeneralImpresion: false,
  },
  general: {
    poderOcultarProgramacionOpcionesOcupacionales: false,
    usarAvataresEnCertificadosTitulos: false,
    mostrarCertificadosSinEfsrt: false,
    formularioMatriculaAceptaRespuestas: false,
    activarReconocimientoDni: true,
    semestreActualId: null as number | null,
    semestresConsultaIds: [] as number[],
    usarListasSemestreAnteriorDocentes: false,
  },
  formularioMatricula: {
    aceptaRespuestas: false,
    siguienteAceptaRespuestas: false,
    semestreId: null as number | null,
    activarReconocimientoDni: true,
    fondoColor: "#ffffff",
    siguienteFondoColor: "#ffffff",
  },
  visualizaciones: {
    usarRecorteFotografiaComoAvatarEstudiantes: false,
    mostrarImagenAvatarEstudiantesEnListas: true,
    visualizarAvatarEstudianteCertificados: true,
    visualizarAvatarEstudianteFichaMatricula: true,
    visualizarAvatarEstudianteTitulos: true,
    usarGeneradorImagenesAvatar: true,
    modeloGeneradorImagenesAvatar: "gemini-3.1-flash-image-512",
  },
};

type SettingDefinition = {
  section: string;
  label: string;
  valueType: "boolean" | "integer" | "string";
  defaultValue: boolean | number | string | null;
};

const AVATAR_GENERATION_MODEL_OPTIONS = new Set([
  "gemini-3.1-flash-lite-image-1024",
  "gemini-3.1-flash-image-512",
]);

const normalizeHexColor = (value: unknown, fallback = "#ffffff") => {
  const text = String(value ?? "").trim();
  return /^#[0-9a-f]{6}$/i.test(text) ? text : fallback;
};

const SETTING_DEFINITIONS: Record<string, SettingDefinition> = {
  [EXPEDITO_REPORT_NUMBER_KEY]: {
    section: "certificadosTitulos",
    label: "Número de resolución de Expedito",
    valueType: "integer",
    defaultValue: 9,
  },
  [TITLE_ISSUE_DATE_KEY]: {
    section: "certificadosTitulos",
    label: "Fecha de emisión del título",
    valueType: "string",
    defaultValue: "",
  },
  [CERTIFICATES_WITHOUT_EFSRT_KEY]: {
    section: "general",
    label: "Mostrar certificados solo con promedios de unidades aprobadas, sin EFSRT/PPP",
    valueType: "boolean",
    defaultValue: false,
  },
  [CURRICULAR_SESSION_RESOURCES_KEY]: {
    section: "programacionCurricular",
    label: "Mostrar recursos en sesiones",
    valueType: "boolean",
    defaultValue: false,
  },
  [CURRICULAR_EMPLOYABILITY_COLOR_KEY]: {
    section: "programacionCurricular",
    label: "Usar otro color para competencias de empleabilidad",
    valueType: "boolean",
    defaultValue: true,
  },
  [CURRICULAR_CONTENT_PREVIEW_KEY]: {
    section: "programacionCurricular",
    label: "Mostrar contenido en cuadro emergente al hacer clic",
    valueType: "boolean",
    defaultValue: true,
  },
  [SHOW_REGISTRO_STUDENT_EDIT_BUTTON_KEY]: {
    section: "registroAuxiliar",
    label: "Mostrar botón editar en estudiantes",
    valueType: "boolean",
    defaultValue: true,
  },
  [REGISTRO_CAPACITY_AVERAGES_KEY]: {
    section: "registroAuxiliar",
    label: "Mostrar promedios por capacidad",
    valueType: "boolean",
    defaultValue: false,
  },
  [REGISTRO_PRINT_CAPACITY_AVERAGES_KEY]: {
    section: "registroAuxiliar",
    label: "Mostrar promedios por capacidad en vista de impresión",
    valueType: "boolean",
    defaultValue: false,
  },
  [REGISTRO_AUXILIAR_HISTORICO_KEY]: {
    section: "registroAuxiliar",
    label: "Activar que los docentes puedan ver sus registros de notas de semestres anteriores",
    valueType: "boolean",
    defaultValue: true,
  },
  [REGISTRO_GENERAL_AVERAGE_KEY]: {
    section: "registroAuxiliar",
    label: "Mostrar Promedio General",
    valueType: "boolean",
    defaultValue: true,
  },
  [REGISTRO_SCORE_KEY]: {
    section: "registroAuxiliar",
    label: "Mostrar Puntaje",
    valueType: "boolean",
    defaultValue: true,
  },
  [REGISTRO_PRINT_EFSRT_KEY]: {
    section: "registroAuxiliar",
    label: "Mostrar EFSRT/PPP en vista de impresión",
    valueType: "boolean",
    defaultValue: true,
  },
  [REGISTRO_PRINT_SCORE_KEY]: {
    section: "registroAuxiliar",
    label: "Mostrar Puntaje en vista de impresión",
    valueType: "boolean",
    defaultValue: false,
  },
  [REGISTRO_PRINT_GENERAL_AVERAGE_KEY]: {
    section: "registroAuxiliar",
    label: "Mostrar Promedio en vista de impresión (Opción Ocupacional)",
    valueType: "boolean",
    defaultValue: false,
  },
  [HIDE_OCCUPATIONAL_CURRICULUM_KEY]: {
    section: "general",
    label: "Poder ocultar de la Programación para Opciones Ocupacionales",
    valueType: "boolean",
    defaultValue: false,
  },
  [USE_AVATARS_IN_CERTIFICADOS_TITULOS_KEY]: {
    section: "general",
    label: "Usar avatares en certificados y titulos",
    valueType: "boolean",
    defaultValue: false,
  },
  [USE_DNI_RECOGNITION_KEY]: {
    section: "formularioMatricula",
    label: "Activar reconocimiento de DNI",
    valueType: "boolean",
    defaultValue: true,
  },
  [MATRICULA_FORM_DNI_RECOGNITION_KEY]: {
    section: "formularioMatricula",
    label: "Activar reconocimiento de DNI",
    valueType: "boolean",
    defaultValue: true,
  },
  [CURRENT_SEMESTRE_ID_KEY]: {
    section: "general",
    label: "Semestre actual",
    valueType: "integer",
    defaultValue: null,
  },
  [QUERY_SEMESTRES_IDS_KEY]: {
    section: "general",
    label: "Usar solo los siguientes semestres para devolver datos",
    valueType: "string",
    defaultValue: "[]",
  },
  [USE_PREVIOUS_SEMESTRE_DOCENTE_LISTS_KEY]: {
    section: "general",
    label: "Usar listas del semestre anterior para Docentes",
    valueType: "boolean",
    defaultValue: true,
  },
  [MATRICULA_FORM_ACCEPTS_RESPONSES_KEY]: {
    section: "formularioMatricula",
    label: "Formulario Matricula actual acepta respuestas",
    valueType: "boolean",
    defaultValue: false,
  },
  [MATRICULA_NEXT_FORM_ACCEPTS_RESPONSES_KEY]: {
    section: "formularioMatricula",
    label: "Formulario Matricula siguiente acepta respuestas",
    valueType: "boolean",
    defaultValue: false,
  },
  [MATRICULA_FORM_BACKGROUND_COLOR_KEY]: {
    section: "formularioMatricula",
    label: "Color de fondo formulario actual",
    valueType: "string",
    defaultValue: "#ffffff",
  },
  [MATRICULA_NEXT_FORM_BACKGROUND_COLOR_KEY]: {
    section: "formularioMatricula",
    label: "Color de fondo formulario siguiente",
    valueType: "string",
    defaultValue: "#ffffff",
  },
  [LEGACY_MATRICULA_FORM_ACCEPTS_RESPONSES_KEY]: {
    section: "general",
    label: "El formulario acepta respuestas",
    valueType: "boolean",
    defaultValue: false,
  },
  [MATRICULA_FORM_SEMESTRE_ID_KEY]: {
    section: "formularioMatricula",
    label: "Definir semestre de matricula",
    valueType: "integer",
    defaultValue: null,
  },
  [USE_CROPPED_PHOTO_AS_STUDENT_AVATAR_KEY]: {
    section: "visualizaciones",
    label: "Usar la foto imagen recortada como el avatar para Estudiantes",
    valueType: "boolean",
    defaultValue: false,
  },
  [USE_GENERATIVE_AVATAR_KEY]: {
    section: "visualizaciones",
    label: "Usar generador de imagenes IA para avatar",
    valueType: "boolean",
    defaultValue: true,
  },
  [AVATAR_GENERATION_MODEL_KEY]: {
    section: "visualizaciones",
    label: "Modelo de generacion de avatar",
    valueType: "string",
    defaultValue: "gemini-3.1-flash-image-512",
  },
  [SHOW_STUDENT_AVATARS_IN_LISTS_KEY]: {
    section: "visualizaciones",
    label: "Mostrar imagen de avatar de estudiantes en listas",
    valueType: "boolean",
    defaultValue: true,
  },
  [SHOW_STUDENT_AVATAR_IN_CERTIFICATES_KEY]: {
    section: "visualizaciones",
    label: "Visualizar avatar del estudiante en certificados",
    valueType: "boolean",
    defaultValue: true,
  },
  [SHOW_STUDENT_AVATAR_IN_FICHA_MATRICULA_KEY]: {
    section: "visualizaciones",
    label: "Visualizar avatar del estudiante en ficha de matricula",
    valueType: "boolean",
    defaultValue: true,
  },
  [SHOW_STUDENT_AVATAR_IN_TITLES_KEY]: {
    section: "visualizaciones",
    label: "Visualizar avatar en titulos",
    valueType: "boolean",
    defaultValue: true,
  },
};

const LIST_APP_SETTINGS_QUERY = `
  query ListAppSettingsManual {
    semestres(limit: 500, orderBy: [{id: DESC}]) { id titulo inicio fin }
    appSettings(limit: 500) {
      id
      settingKey
      section
      label
      boolValue
      intValue
      stringValue
      updatedAt
    }
  }
`;

const GET_APP_SETTING_BY_KEY_QUERY = `
  query GetAppSettingByKeyManual($settingKey: String!) {
    appSettings(where: { settingKey: { eq: $settingKey } }, limit: 1) {
      id
      settingKey
      section
      label
      boolValue
      intValue
      stringValue
      updatedAt
    }
  }
`;

const LIST_SETTINGS_SEMESTRES_CON_GRUPOS_QUERY = `
  query ListSettingsSemestresConGrupos {
    semestres(limit: 500) {
      id
      titulo
      inicio
      fin
      fechaCertificado
      archivado
      anio {
        id
        nombre
        titulo
      }
    }
    grupos(limit: 10000) {
      id
      semestreId
      archivado
    }
  }
`;

const UPDATE_CERTIFICATE_ISSUE_DATE = `
  mutation UpdateCertificateIssueDate($semestreId: Int!, $fecha: Date) {
    semestre_update(id: $semestreId, data: { fechaCertificado: $fecha })
  }
`;

type SettingsSemestreOption = {
  id: number;
  titulo?: string | null;
  nombre?: string | null;
  inicio?: string | null;
  fin?: string | null;
  fechaCertificado?: string | null;
  archivado?: boolean | null;
  grupoCount?: number | null;
  anio?: {
    id?: number | null;
    nombre?: string | null;
    titulo?: string | null;
  } | null;
  anioTitulo?: string | null;
};

const sortSettingsSemestres = (items: SettingsSemestreOption[]) =>
  items.slice().sort((a, b) =>
    String(a.anio?.nombre ?? a.anio?.titulo ?? "").localeCompare(
      String(b.anio?.nombre ?? b.anio?.titulo ?? ""),
      "es",
      { numeric: true },
    ) ||
    String(a.titulo ?? a.nombre ?? "").localeCompare(String(b.titulo ?? b.nombre ?? ""), "es", { numeric: true }) ||
    a.id - b.id,
  );

const buildGroupCountBySemestre = (
  grupos: Array<{ semestreId?: number | null; archivado?: boolean | null }>,
) => {
  const countBySemestre = new Map<number, number>();
  grupos.forEach((grupo) => {
    if (grupo.archivado || !grupo.semestreId) return;
    countBySemestre.set(grupo.semestreId, (countBySemestre.get(grupo.semestreId) ?? 0) + 1);
  });
  return countBySemestre;
};

function buildSettingsResponse(items: DataConnectAppSetting[]) {
  const hasMatriculaRecognitionSetting = items.some(
    (item) => item.settingKey === MATRICULA_FORM_DNI_RECOGNITION_KEY,
  );
  const settings = {
    programacionCurricular: {
      ...DEFAULT_SETTINGS.programacionCurricular,
    },
    registroAuxiliar: {
      ...DEFAULT_SETTINGS.registroAuxiliar,
    },
    general: {
      ...DEFAULT_SETTINGS.general,
    },
    formularioMatricula: {
      ...DEFAULT_SETTINGS.formularioMatricula,
    },
    visualizaciones: {
      ...DEFAULT_SETTINGS.visualizaciones,
    },
  };

  items.forEach((item) => {
    if (item.settingKey === CURRICULAR_CONTENT_PREVIEW_KEY) settings.programacionCurricular.mostrarContenidoEnCuadroEmergente = item.boolValue !== false;
    if (item.settingKey === CURRICULAR_EMPLOYABILITY_COLOR_KEY) settings.programacionCurricular.usarOtroColorCompetenciasEmpleabilidad = item.boolValue !== false;
    if (item.settingKey === CURRICULAR_SESSION_RESOURCES_KEY) settings.programacionCurricular.mostrarRecursosEnSesiones = item.boolValue === true;
    if (item.settingKey === SHOW_REGISTRO_STUDENT_EDIT_BUTTON_KEY) {
      settings.registroAuxiliar.mostrarBotonEditarEstudiantes = item.boolValue !== false;
    }
    if (item.settingKey === REGISTRO_AUXILIAR_HISTORICO_KEY) {
      settings.registroAuxiliar.permitirSemestresAnterioresDocentes = item.boolValue !== false;
    }
    if (item.settingKey === REGISTRO_CAPACITY_AVERAGES_KEY) settings.registroAuxiliar.mostrarPromediosPorCapacidad = item.boolValue === true;
    if (item.settingKey === REGISTRO_PRINT_CAPACITY_AVERAGES_KEY) settings.registroAuxiliar.mostrarPromediosPorCapacidadImpresion = item.boolValue === true;
    if (item.settingKey === REGISTRO_GENERAL_AVERAGE_KEY) settings.registroAuxiliar.mostrarPromedioGeneral = item.boolValue !== false;
    if (item.settingKey === REGISTRO_SCORE_KEY) settings.registroAuxiliar.mostrarPuntaje = item.boolValue !== false;
    if (item.settingKey === REGISTRO_PRINT_SCORE_KEY) settings.registroAuxiliar.mostrarPuntajeImpresion = item.boolValue === true;
    if (item.settingKey === REGISTRO_PRINT_EFSRT_KEY) settings.registroAuxiliar.mostrarEfsrtPppImpresion = item.boolValue !== false;
    if (item.settingKey === REGISTRO_PRINT_GENERAL_AVERAGE_KEY) settings.registroAuxiliar.mostrarPromedioGeneralImpresion = item.boolValue === true;
    if (item.settingKey === HIDE_OCCUPATIONAL_CURRICULUM_KEY) settings.general.poderOcultarProgramacionOpcionesOcupacionales = item.boolValue === true;
    if (item.settingKey === CERTIFICATES_WITHOUT_EFSRT_KEY) {
      settings.general.mostrarCertificadosSinEfsrt = item.boolValue === true;
    }
    if (item.settingKey === USE_AVATARS_IN_CERTIFICADOS_TITULOS_KEY) {
      settings.general.usarAvataresEnCertificadosTitulos = Boolean(item.boolValue);
    }
    if (
      item.settingKey === MATRICULA_FORM_DNI_RECOGNITION_KEY
      || (item.settingKey === USE_DNI_RECOGNITION_KEY && !hasMatriculaRecognitionSetting)
    ) {
      settings.general.activarReconocimientoDni = Boolean(item.boolValue);
      settings.formularioMatricula.activarReconocimientoDni = Boolean(item.boolValue);
    }
    if (item.settingKey === CURRENT_SEMESTRE_ID_KEY) {
      const intValue = Number(item.intValue);
      settings.general.semestreActualId = Number.isFinite(intValue) && intValue > 0 ? intValue : null;
    }
    if (item.settingKey === QUERY_SEMESTRES_IDS_KEY) {
      try {
        const parsed = JSON.parse(String(item.stringValue || "[]"));
        settings.general.semestresConsultaIds = Array.isArray(parsed)
          ? parsed.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0)
          : [];
      } catch {
        settings.general.semestresConsultaIds = [];
      }
    }
    if (item.settingKey === USE_PREVIOUS_SEMESTRE_DOCENTE_LISTS_KEY) {
      settings.general.usarListasSemestreAnteriorDocentes = false;
    }
    if (item.settingKey === MATRICULA_FORM_ACCEPTS_RESPONSES_KEY) {
      settings.formularioMatricula.aceptaRespuestas = Boolean(item.boolValue);
      settings.general.formularioMatriculaAceptaRespuestas = Boolean(item.boolValue);
    }
    if (item.settingKey === MATRICULA_NEXT_FORM_ACCEPTS_RESPONSES_KEY) {
      settings.formularioMatricula.siguienteAceptaRespuestas = Boolean(item.boolValue);
    }
    if (item.settingKey === MATRICULA_FORM_BACKGROUND_COLOR_KEY) {
      settings.formularioMatricula.fondoColor = normalizeHexColor(
        item.stringValue,
        DEFAULT_SETTINGS.formularioMatricula.fondoColor,
      );
    }
    if (item.settingKey === MATRICULA_NEXT_FORM_BACKGROUND_COLOR_KEY) {
      settings.formularioMatricula.siguienteFondoColor = normalizeHexColor(
        item.stringValue,
        DEFAULT_SETTINGS.formularioMatricula.siguienteFondoColor,
      );
    }
    if (
      item.settingKey === LEGACY_MATRICULA_FORM_ACCEPTS_RESPONSES_KEY
      && !items.some((setting) => setting.settingKey === MATRICULA_FORM_ACCEPTS_RESPONSES_KEY)
    ) {
      settings.formularioMatricula.aceptaRespuestas = Boolean(item.boolValue);
      settings.general.formularioMatriculaAceptaRespuestas = Boolean(item.boolValue);
    }
    if (item.settingKey === MATRICULA_FORM_SEMESTRE_ID_KEY) {
      const intValue = Number(item.intValue);
      settings.formularioMatricula.semestreId = Number.isFinite(intValue) && intValue > 0 ? intValue : null;
    }
    if (item.settingKey === USE_CROPPED_PHOTO_AS_STUDENT_AVATAR_KEY) {
      settings.visualizaciones.usarRecorteFotografiaComoAvatarEstudiantes = Boolean(item.boolValue);
    }
    if (item.settingKey === USE_GENERATIVE_AVATAR_KEY) {
      settings.visualizaciones.usarGeneradorImagenesAvatar = Boolean(item.boolValue);
    }
    if (item.settingKey === AVATAR_GENERATION_MODEL_KEY) {
      const model = String(item.stringValue || "");
      settings.visualizaciones.modeloGeneradorImagenesAvatar = AVATAR_GENERATION_MODEL_OPTIONS.has(model)
        ? model
        : DEFAULT_SETTINGS.visualizaciones.modeloGeneradorImagenesAvatar;
    }
    if (item.settingKey === SHOW_STUDENT_AVATARS_IN_LISTS_KEY) {
      settings.visualizaciones.mostrarImagenAvatarEstudiantesEnListas = item.boolValue !== false;
    }
    if (item.settingKey === SHOW_STUDENT_AVATAR_IN_CERTIFICATES_KEY) {
      settings.visualizaciones.visualizarAvatarEstudianteCertificados = item.boolValue !== false;
    }
    if (item.settingKey === SHOW_STUDENT_AVATAR_IN_FICHA_MATRICULA_KEY) {
      settings.visualizaciones.visualizarAvatarEstudianteFichaMatricula = item.boolValue !== false;
    }
    if (item.settingKey === SHOW_STUDENT_AVATAR_IN_TITLES_KEY) {
      settings.visualizaciones.visualizarAvatarEstudianteTitulos = item.boolValue !== false;
    }
  });

  if (!settings.general.semestreActualId && settings.formularioMatricula.semestreId) {
    settings.general.semestreActualId = settings.formularioMatricula.semestreId;
  }
  settings.formularioMatricula.semestreId = settings.general.semestreActualId;
  settings.formularioMatricula.activarReconocimientoDni = settings.general.activarReconocimientoDni;

  if (!settings.general.activarReconocimientoDni) {
    settings.visualizaciones.usarGeneradorImagenesAvatar = false;
  }

  return settings;
}

async function getSettingByKey(settingKey: string) {
  const existing = await dataConnect.executeGraphql<
    { appSettings: DataConnectAppSetting[] },
    { settingKey: string }
  >(
    GET_APP_SETTING_BY_KEY_QUERY,
    { variables: { settingKey } },
  );
  return existing.data.appSettings?.[0] ?? null;
}

async function upsertSetting(
  settingKey: string,
  value: boolean | number | string | null,
) {
  const definition = SETTING_DEFINITIONS[settingKey];
  if (!definition) {
    throw new https.HttpsError("invalid-argument", "Configuracion no soportada.");
  }

  const current = await getSettingByKey(settingKey);
  const payload: DataConnectAppSettingInput = {
    section: definition.section,
    label: definition.label,
    boolValue: definition.valueType === "boolean" ? Boolean(value) : undefined,
    intValue: definition.valueType === "integer" && Number(value) > 0 ? Number(value) : null,
    stringValue: definition.valueType === "string" ? String(value || definition.defaultValue || "") : null,
    updatedAt: new Date().toISOString(),
  };

  if (current?.id) {
    await dataConnect.executeGraphql<
      { appSetting_update: unknown },
      { id: number; data: DataConnectAppSettingInput }
    >(
      UPDATE_APP_SETTING_MUTATION,
      { variables: { id: current.id, data: payload } },
    );
    return;
  }

  await dataConnect.executeGraphql<
    { appSetting_insert: unknown },
    { data: DataConnectAppSettingInput }
  >(
    INSERT_APP_SETTING_MUTATION,
    { variables: { data: { ...payload, settingKey } } },
  );
}

export async function getConfiguredSemestreConsultaIds() {
  const response = await dataConnect.executeGraphql<
    { appSettings: Array<{ id: number; stringValue?: string | null }> },
    { settingKey: string }
  >(
    GET_APP_SETTING_BY_KEY_QUERY,
    { variables: { settingKey: QUERY_SEMESTRES_IDS_KEY } },
  );
  const raw = response.data.appSettings?.[0]?.stringValue;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0)
      : [];
  } catch {
    return [];
  }
}

type DocenteMenuSemestreOption = {
  id: number;
  titulo?: string | null;
  inicio?: string | null;
  fin?: string | null;
  anio?: {
    id?: number | null;
    nombre?: string | null;
    titulo?: string | null;
  } | null;
};

export async function getDocenteMenuSemestreSelection<T extends DocenteMenuSemestreOption>(semestres: T[]) {
  const currentId = await getConfiguredCurrentSemestreId();
  const currentSemestre = semestres.find((semestre) => semestre.id === currentId) ?? null;
  const semestreIds = currentSemestre ? [currentSemestre.id] : [];
  return {
    semestreIds,
    semestreTitulos: currentSemestre?.titulo ? [currentSemestre.titulo.trim()] : [],
    currentSemestreId: currentSemestre?.id ?? null,
    currentSemestreTitulo: currentSemestre?.titulo ?? null,
    orderById: new Map(semestreIds.map((id, index) => [id, index])),
  };
}

export const getAppSettings = https.onCall(async (_data, context) => {
  requireAuthenticated(context);

  try {
    const response = await dataConnect.executeGraphql<
      { appSettings: DataConnectAppSetting[]; semestres: Array<{ id: number; titulo?: string | null; inicio?: string | null; fin?: string | null }> },
      Record<string, never>
    >(LIST_APP_SETTINGS_QUERY);

    const settings = buildSettingsResponse(response.data.appSettings ?? []);
    return { settings: { ...settings, general: { ...settings.general, semestres: response.data.semestres ?? [] } } };
  } catch (error) {
    console.error("Error in getAppSettings:", error);
    throw new https.HttpsError("internal", "No se pudieron cargar las configuraciones.");
  }
});

export const getCertificateNextNumber = https.onCall(async (_data, context) => {
  await requirePermission(context, "settings", "view");
  return certificateNumberSettings(await readCertificateSequence());
});

export const saveCertificateNextNumber = https.onCall(async (data, context) => {
  await requirePermission(context, "settings", "edit");
  return updateCertificateNumberSettings(data?.nextNumber, data?.reuseReleased, data?.reuseFromNumber);
});

export const getTitleNextNumber = https.onCall(async (_data, context) => {
  await requirePermission(context, "settings", "view");
  const year = titleYear();
  const [counter, occupied] = await Promise.all([readTitleSequence(), occupiedTitleNumbers(year)]);
  return titleNumberSettings(counter, year, occupied);
});

export const saveTitleNextNumber = https.onCall(async (data, context) => {
  await requirePermission(context, "settings", "edit");
  return updateTitleNumberSettings(data?.enabled, data?.nextNumber);
});

export async function getConfiguredExpeditoReportNumber() {
  return (await getSettingByKey(EXPEDITO_REPORT_NUMBER_KEY))?.intValue ?? 9;
}

export const getExpeditoNumbers = https.onCall(async (_data, context) => {
  await requirePermission(context, "settings", "view");
  const year = titleYear();
  const [counter, occupied, reportNumber] = await Promise.all([
    readTitleSequence("expedito"), occupiedTitleNumbers(year, "expedito"), getConfiguredExpeditoReportNumber(),
  ]);
  return { ...titleNumberSettings(counter, year, occupied, "expedito"), reportNumber };
});

export const saveExpeditoNumbers = https.onCall(async (data, context) => {
  await requirePermission(context, "settings", "edit");
  if (data?.reportNumber !== undefined && !isValidTitleNumber(data.reportNumber)) {
    throw new https.HttpsError("invalid-argument", "Ingresa un número entero positivo para el informe.");
  }
  const sequence = await updateTitleNumberSettings(data?.enabled, data?.nextNumber, "expedito");
  if (data?.reportNumber !== undefined) await upsertSetting(EXPEDITO_REPORT_NUMBER_KEY, data.reportNumber);
  return { ...sequence, reportNumber: await getConfiguredExpeditoReportNumber() };
});

export async function getConfiguredTitleIssueDate() {
  return (await getSettingByKey(TITLE_ISSUE_DATE_KEY))?.stringValue || null;
}

export const getTitleIssueDate = https.onCall(async (_data, context) => {
  await requirePermission(context, "settings", "view");
  return { fecha: await getConfiguredTitleIssueDate() };
});

export const saveTitleIssueDate = https.onCall(async (data, context) => {
  await requirePermission(context, "settings", "edit");
  const fecha: unknown = data?.fecha;
  if (fecha !== null && (
    typeof fecha !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !getDateOnlyParts(fecha)
  )) {
    throw new https.HttpsError("invalid-argument", "Ingresa una fecha de emisión válida.");
  }
  await upsertSetting(TITLE_ISSUE_DATE_KEY, fecha);
  return { fecha };
});

export async function updateCertificateIssueDate(semestreId: unknown, fecha: unknown) {
  if (typeof semestreId !== "number" || !Number.isInteger(semestreId) || semestreId < 1 || semestreId > 2_147_483_647) {
    throw new https.HttpsError("invalid-argument", "Selecciona un semestre válido.");
  }
  if (fecha !== null && (
    typeof fecha !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !getDateOnlyParts(fecha)
  )) {
    throw new https.HttpsError("invalid-argument", "Ingresa una fecha de emisión válida.");
  }

  const result = await dataConnect.executeGraphql<
    { semestre_update: unknown },
    { semestreId: number; fecha: string | null }
  >(UPDATE_CERTIFICATE_ISSUE_DATE, { variables: { semestreId, fecha } });
  if (!result.data.semestre_update) {
    throw new https.HttpsError("not-found", "El semestre seleccionado no existe.");
  }
  return { semestreId, fechaCertificado: fecha };
}

export const saveCertificateIssueDate = https.onCall(async (data, context) => {
  await requirePermission(context, "settings", "edit");
  return updateCertificateIssueDate(data?.semestreId, data?.fecha);
});

export const saveAppSettings = https.onCall(async (data, context) => {
  await requirePermission(context, "settings", "edit");

  const programacionCurricular = data?.programacionCurricular as Record<string, unknown> | undefined;
  const mostrarContenidoEnCuadroEmergente = programacionCurricular?.mostrarContenidoEnCuadroEmergente !== false;
  const usarOtroColorCompetenciasEmpleabilidad = programacionCurricular?.usarOtroColorCompetenciasEmpleabilidad !== false;
  const mostrarRecursosEnSesiones = programacionCurricular?.mostrarRecursosEnSesiones === true;
  const showStudentEditButton = data?.registroAuxiliar?.mostrarBotonEditarEstudiantes;
  const guardarHistorialDocente = data?.registroAuxiliar?.permitirSemestresAnterioresDocentes;
  const capacityAverages = data?.registroAuxiliar?.mostrarPromediosPorCapacidad;
  const printCapacityAverages = data?.registroAuxiliar?.mostrarPromediosPorCapacidadImpresion;
  const generalAverage = data?.registroAuxiliar?.mostrarPromedioGeneral;
  const score = data?.registroAuxiliar?.mostrarPuntaje;
  const printScore = data?.registroAuxiliar?.mostrarPuntajeImpresion;
  const printEfsrt = data?.registroAuxiliar?.mostrarEfsrtPppImpresion;
  const printGeneralAverage = data?.registroAuxiliar?.mostrarPromedioGeneralImpresion;
  const general = data?.general as Record<string, unknown> | undefined;
  const formularioMatricula = data?.formularioMatricula as Record<string, unknown> | undefined;
  const visualizaciones = data?.visualizaciones as Record<string, unknown> | undefined;
  const mostrarCertificadosSinEfsrt = general?.mostrarCertificadosSinEfsrt === true;
  const usarAvataresEnCertificadosTitulos = Boolean(
    general?.usarAvataresEnCertificadosTitulos,
  );
  const activarReconocimientoDni =
    (formularioMatricula?.activarReconocimientoDni ?? general?.activarReconocimientoDni) !== false;
  const formularioMatriculaAceptaRespuestas = Boolean(
    formularioMatricula?.aceptaRespuestas,
  );
  const formularioMatriculaSiguienteAceptaRespuestas = Boolean(
    formularioMatricula?.siguienteAceptaRespuestas,
  );
  const formularioMatriculaFondoColor = normalizeHexColor(
    formularioMatricula?.fondoColor,
    DEFAULT_SETTINGS.formularioMatricula.fondoColor,
  );
  const formularioMatriculaSiguienteFondoColor = normalizeHexColor(
    formularioMatricula?.siguienteFondoColor,
    DEFAULT_SETTINGS.formularioMatricula.siguienteFondoColor,
  );
  const semestreActualIdRaw = Number(general?.semestreActualId ?? formularioMatricula?.semestreId);
  const semestreActualId = Number.isFinite(semestreActualIdRaw) && semestreActualIdRaw > 0 ? semestreActualIdRaw : null;
  const semestresConsultaIdsRaw = Array.isArray(general?.semestresConsultaIds)
    ? general?.semestresConsultaIds
    : [];
  const semestresConsultaIds = semestresConsultaIdsRaw
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id) && id > 0);
  const usarListasSemestreAnteriorDocentes = false;
  const poderOcultarProgramacionOpcionesOcupacionales = general?.poderOcultarProgramacionOpcionesOcupacionales === true;
  const usarRecorteFotografiaComoAvatarEstudiantes = Boolean(
    visualizaciones?.usarRecorteFotografiaComoAvatarEstudiantes,
  );
  const usarGeneradorImagenesAvatar = activarReconocimientoDni
    ? Boolean(visualizaciones?.usarGeneradorImagenesAvatar)
    : false;
  const requestedAvatarModel = String(visualizaciones?.modeloGeneradorImagenesAvatar || "");
  const modeloGeneradorImagenesAvatar = AVATAR_GENERATION_MODEL_OPTIONS.has(requestedAvatarModel)
    ? requestedAvatarModel
    : DEFAULT_SETTINGS.visualizaciones.modeloGeneradorImagenesAvatar;
  const mostrarImagenAvatarEstudiantesEnListas =
    visualizaciones?.mostrarImagenAvatarEstudiantesEnListas !== false;
  const visualizarAvatarEstudianteCertificados =
    visualizaciones?.visualizarAvatarEstudianteCertificados !== false;
  const visualizarAvatarEstudianteFichaMatricula =
    visualizaciones?.visualizarAvatarEstudianteFichaMatricula !== false;
  const visualizarAvatarEstudianteTitulos =
    visualizaciones?.visualizarAvatarEstudianteTitulos !== false;
  const normalizedSemestresConsultaIds = semestreActualId
    ? Array.from(new Set([semestreActualId, ...semestresConsultaIds]))
    : semestresConsultaIds;

  try {
    await upsertSetting(CERTIFICATES_WITHOUT_EFSRT_KEY, mostrarCertificadosSinEfsrt);
    await upsertSetting(CURRICULAR_CONTENT_PREVIEW_KEY, mostrarContenidoEnCuadroEmergente);
    await upsertSetting(CURRICULAR_EMPLOYABILITY_COLOR_KEY, usarOtroColorCompetenciasEmpleabilidad);
    await upsertSetting(CURRICULAR_SESSION_RESOURCES_KEY, mostrarRecursosEnSesiones);
    await upsertSetting(
      USE_AVATARS_IN_CERTIFICADOS_TITULOS_KEY,
      usarAvataresEnCertificadosTitulos,
    );
    await upsertSetting(HIDE_OCCUPATIONAL_CURRICULUM_KEY, poderOcultarProgramacionOpcionesOcupacionales);
    await upsertSetting(
      MATRICULA_FORM_DNI_RECOGNITION_KEY,
      activarReconocimientoDni,
    );
    await upsertSetting(
      USE_DNI_RECOGNITION_KEY,
      activarReconocimientoDni,
    );
    await upsertSetting(
      CURRENT_SEMESTRE_ID_KEY,
      semestreActualId,
    );
    await upsertSetting(
      QUERY_SEMESTRES_IDS_KEY,
      JSON.stringify(normalizedSemestresConsultaIds),
    );
    await upsertSetting(
      USE_PREVIOUS_SEMESTRE_DOCENTE_LISTS_KEY,
      usarListasSemestreAnteriorDocentes,
    );
    await upsertSetting(
      MATRICULA_FORM_ACCEPTS_RESPONSES_KEY,
      formularioMatriculaAceptaRespuestas,
    );
    await upsertSetting(
      MATRICULA_NEXT_FORM_ACCEPTS_RESPONSES_KEY,
      formularioMatriculaSiguienteAceptaRespuestas,
    );
    await upsertSetting(
      MATRICULA_FORM_BACKGROUND_COLOR_KEY,
      formularioMatriculaFondoColor,
    );
    await upsertSetting(
      MATRICULA_NEXT_FORM_BACKGROUND_COLOR_KEY,
      formularioMatriculaSiguienteFondoColor,
    );
    await upsertSetting(
      MATRICULA_FORM_SEMESTRE_ID_KEY,
      semestreActualId,
    );
    await upsertSetting(
      USE_CROPPED_PHOTO_AS_STUDENT_AVATAR_KEY,
      usarRecorteFotografiaComoAvatarEstudiantes,
    );
    await upsertSetting(
      USE_GENERATIVE_AVATAR_KEY,
      usarGeneradorImagenesAvatar,
    );
    await upsertSetting(
      AVATAR_GENERATION_MODEL_KEY,
      modeloGeneradorImagenesAvatar,
    );
    await upsertSetting(
      SHOW_STUDENT_AVATARS_IN_LISTS_KEY,
      mostrarImagenAvatarEstudiantesEnListas,
    );
    await upsertSetting(
      SHOW_STUDENT_AVATAR_IN_CERTIFICATES_KEY,
      visualizarAvatarEstudianteCertificados,
    );
    await upsertSetting(
      SHOW_STUDENT_AVATAR_IN_FICHA_MATRICULA_KEY,
      visualizarAvatarEstudianteFichaMatricula,
    );
    await upsertSetting(
      SHOW_STUDENT_AVATAR_IN_TITLES_KEY,
      visualizarAvatarEstudianteTitulos,
    );
    if (typeof showStudentEditButton === "boolean") {
      await upsertSetting(SHOW_REGISTRO_STUDENT_EDIT_BUTTON_KEY, showStudentEditButton);
    }
    const mostrarBotonEditarEstudiantes = typeof showStudentEditButton === "boolean"
      ? showStudentEditButton
      : (await getSettingByKey(SHOW_REGISTRO_STUDENT_EDIT_BUTTON_KEY))?.boolValue !== false;
    if (typeof guardarHistorialDocente === "boolean") {
      await upsertSetting(REGISTRO_AUXILIAR_HISTORICO_KEY, guardarHistorialDocente);
    }
    const permitirSemestresAnterioresDocentes = typeof guardarHistorialDocente === "boolean"
      ? guardarHistorialDocente
      : (await getSettingByKey(REGISTRO_AUXILIAR_HISTORICO_KEY))?.boolValue !== false;

    if (typeof capacityAverages === "boolean") await upsertSetting(REGISTRO_CAPACITY_AVERAGES_KEY, capacityAverages);
    if (typeof printCapacityAverages === "boolean") await upsertSetting(REGISTRO_PRINT_CAPACITY_AVERAGES_KEY, printCapacityAverages);
    const mostrarPromediosPorCapacidad = typeof capacityAverages === "boolean"
      ? capacityAverages : (await getSettingByKey(REGISTRO_CAPACITY_AVERAGES_KEY))?.boolValue === true;
    const mostrarPromediosPorCapacidadImpresion = typeof printCapacityAverages === "boolean"
      ? printCapacityAverages : (await getSettingByKey(REGISTRO_PRINT_CAPACITY_AVERAGES_KEY))?.boolValue === true;
    if (typeof generalAverage === "boolean") await upsertSetting(REGISTRO_GENERAL_AVERAGE_KEY, generalAverage);
    if (typeof score === "boolean") await upsertSetting(REGISTRO_SCORE_KEY, score);
    if (typeof printScore === "boolean") await upsertSetting(REGISTRO_PRINT_SCORE_KEY, printScore);
    if (typeof printEfsrt === "boolean") await upsertSetting(REGISTRO_PRINT_EFSRT_KEY, printEfsrt);
    if (typeof printGeneralAverage === "boolean") await upsertSetting(REGISTRO_PRINT_GENERAL_AVERAGE_KEY, printGeneralAverage);
    const mostrarPromedioGeneral = typeof generalAverage === "boolean"
      ? generalAverage : (await getSettingByKey(REGISTRO_GENERAL_AVERAGE_KEY))?.boolValue !== false;
    const mostrarPuntaje = typeof score === "boolean"
      ? score : (await getSettingByKey(REGISTRO_SCORE_KEY))?.boolValue !== false;
    const mostrarPuntajeImpresion = typeof printScore === "boolean"
      ? printScore : (await getSettingByKey(REGISTRO_PRINT_SCORE_KEY))?.boolValue === true;
    const mostrarEfsrtPppImpresion = typeof printEfsrt === "boolean"
      ? printEfsrt : (await getSettingByKey(REGISTRO_PRINT_EFSRT_KEY))?.boolValue !== false;
    const mostrarPromedioGeneralImpresion = typeof printGeneralAverage === "boolean"
      ? printGeneralAverage : (await getSettingByKey(REGISTRO_PRINT_GENERAL_AVERAGE_KEY))?.boolValue === true;

    return {
      settings: {
        programacionCurricular: {
          mostrarContenidoEnCuadroEmergente,
          usarOtroColorCompetenciasEmpleabilidad,
          mostrarRecursosEnSesiones,
        },
        registroAuxiliar: {
          mostrarBotonEditarEstudiantes,
          permitirSemestresAnterioresDocentes,
          mostrarPromediosPorCapacidad,
          mostrarPromediosPorCapacidadImpresion,
          mostrarPromedioGeneral,
          mostrarPuntaje,
          mostrarPuntajeImpresion,
          mostrarEfsrtPppImpresion,
          mostrarPromedioGeneralImpresion,
        },
        general: {
          poderOcultarProgramacionOpcionesOcupacionales,
          usarAvataresEnCertificadosTitulos,
          mostrarCertificadosSinEfsrt,
          activarReconocimientoDni,
          formularioMatriculaAceptaRespuestas: formularioMatriculaAceptaRespuestas,
          semestreActualId,
          semestresConsultaIds: normalizedSemestresConsultaIds,
          usarListasSemestreAnteriorDocentes,
        },
        formularioMatricula: {
          aceptaRespuestas: formularioMatriculaAceptaRespuestas,
          siguienteAceptaRespuestas: formularioMatriculaSiguienteAceptaRespuestas,
          semestreId: semestreActualId,
          activarReconocimientoDni,
          fondoColor: formularioMatriculaFondoColor,
          siguienteFondoColor: formularioMatriculaSiguienteFondoColor,
        },
        visualizaciones: {
          usarRecorteFotografiaComoAvatarEstudiantes,
          mostrarImagenAvatarEstudiantesEnListas,
          visualizarAvatarEstudianteCertificados,
          visualizarAvatarEstudianteFichaMatricula,
          visualizarAvatarEstudianteTitulos,
          usarGeneradorImagenesAvatar,
          modeloGeneradorImagenesAvatar,
        },
      },
    };
  } catch (error) {
    if (error instanceof https.HttpsError) throw error;
    console.error("Error in saveAppSettings:", error);
    throw new https.HttpsError("internal", "No se pudieron guardar las configuraciones.");
  }
});

export const listSettingsSemestresConGrupos = https.onCall(async (_data, context) => {
  await requirePermission(context, "settings", "view");

  try {
    const response = await dataConnect.executeGraphql<{
      semestres: SettingsSemestreOption[];
      grupos: Array<{ id: number; semestreId?: number | null; archivado?: boolean | null }>;
    }, Record<string, never>>(LIST_SETTINGS_SEMESTRES_CON_GRUPOS_QUERY);
    const groupCountBySemestre = buildGroupCountBySemestre(response.data.grupos ?? []);

    return {
      semestres: sortSettingsSemestres(response.data.semestres ?? []).map((semestre) => ({
        ...semestre,
        anioTitulo: semestre.anio?.nombre ?? semestre.anio?.titulo ?? null,
        grupoCount: groupCountBySemestre.get(semestre.id) ?? 0,
      })),
    };
  } catch (error) {
    console.error("Error in listSettingsSemestresConGrupos:", error);
    throw new https.HttpsError("internal", "No se pudieron cargar los semestres con grupos.");
  }
});
