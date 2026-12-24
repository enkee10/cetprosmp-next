export { listDocenteMenuModulos } from "./core/docenteSemester.js";
export { assignDefaultRole, syncDataConnectUserOnAuthDelete } from "./triggers/handlers.js";
export {
  registerUser,
  resolveLoginEmail,
  getMyProfile,
  getMyAvatar,
  listUserGrupoModuloHistorial,
  listUsers,
  listUsersPage,
  getUsersPageAvatars,
  getUserDetails,
  createNewUser,
  updateUserProfile,
  clearStudentAvatarLinks,
  deleteUserAvatarImage,
  deleteUserDniImage,
  deleteUser,
} from "./users/handlers.js";
export {
  listRoles,
  getRole,
  createOrUpdateRole,
  refreshMyClaims,
  setUserRole,
} from "./roles/handlers.js";
export {
  listPermisos,
  listMisPermisos,
  savePermisosRol,
} from "./permisos/handlers.js";
export {
  getAppSettings,
  getCertificateNextNumber,
  saveCertificateNextNumber,
  getTitleNextNumber,
  saveTitleNextNumber,
  getExpeditoNumbers,
  saveExpeditoNumbers,
  getTitleIssueDate,
  saveTitleIssueDate,
  saveCertificateIssueDate,
  listSettingsSemestresConGrupos,
  saveAppSettings,
} from "./settings/handlers.js";
export {
  listSectors,
  getSector,
  createOrUpdateSector,
  deleteSector,
} from "./sectors/handlers.js";
export {
  listActEconomicas,
  getActEconomica,
  createOrUpdateActEconomica,
  deleteActEconomica,
} from "./act-economicas/handlers.js";
export {
  listFamilias,
  getFamilia,
  createOrUpdateFamilia,
  deleteFamilia,
} from "./familias/handlers.js";
export {
  listEspecialidades,
  getEspecialidad,
  createOrUpdateEspecialidad,
  deleteEspecialidad,
} from "./especialidades/handlers.js";
export {
  listCarreras,
  getCarrera,
  createOrUpdateCarrera,
  deleteCarrera,
} from "./carreras/handlers.js";
export {
  listTiposCarrera,
  getTipoCarrera,
  createOrUpdateTipoCarrera,
  deleteTipoCarrera,
} from "./tipos-carrera/handlers.js";
export {
  listPlanes,
  getPlan,
  createOrUpdatePlan,
  deletePlan,
} from "./planes/handlers.js";
export {
  listAnios,
  getAnio,
  createOrUpdateAnio,
  deleteAnio,
} from "./anios/handlers.js";
export {
  listSemestres,
  getSemestre,
  createOrUpdateSemestre,
  deleteSemestre,
} from "./semestres/handlers.js";
export {
  listTurnos,
  getTurno,
  createOrUpdateTurno,
  deleteTurno,
} from "./turnos/handlers.js";
export {
  listHorarios,
  getHorario,
  createOrUpdateHorario,
  deleteHorario,
} from "./horarios/handlers.js";
export {
  listCalendarios,
  getCalendario,
  createOrUpdateCalendario,
  deleteCalendario,
  listEventos,
  getEvento,
  createOrUpdateEvento,
  deleteEvento,
} from "./calendarios/handlers.js";
export {
  listGrupos,
  listGrupoConfiguracionOpciones,
  getGrupo,
  createOrUpdateGrupo,
  deleteGrupo,
} from "./grupos/handlers.js";
export {
  listGrupoModulos,
  getGrupoModulo,
  listGrupoModuloOpciones,
  createOrUpdateGrupoModulo,
  deleteGrupoModulo,
} from "./grupo-modulos/handlers.js";
export {
  getDatosGeneralesGlobales,
  listDatosGenerales,
  getDatoGeneral,
  createOrUpdateDatoGeneral,
  deleteDatoGeneral,
} from "./datos-generales/handlers.js";
export {
  listPersonal,
  getPersonal,
  createOrUpdatePersonal,
  deletePersonal,
} from "./personal/handlers.js";
export {
  listModulos,
  getModulo,
  createOrUpdateModulo,
  updateModuloOrden,
  deleteModulo,
} from "./modulos/handlers.js";
export {
  createMatriculaDesdeGrupo,
  crearMatriculaFormulario,
  crearMatriculaFormularioSuelto,
  deleteMatricula,
  deleteEditorDocumentoAvatar,
  generarCodigosInscripcionMatriculas,
  getEditorDocumentoImageData,
  getEditorDocumentoMatricula,
  getFormularioMatriculaConfiguracion,
  getFormularioMatriculaResponsableActual,
  getMatricula,
  getMatriculaDocumentoEstado,
  getMatriculaResponsableActual,
  listEditorDocumentosMatriculas,
  listFormularioMatriculaGruposBySemestre,
  listFormularioMatriculaSemestres,
  listMatriculaDocenteGrupos,
  listMatriculas,
  listMatriculasPage,
  getMatriculasPageAvatars,
  listMatriculaSemestres,
  listMatriculaGruposBySemestre,
  onMatriculaAvatarExtractionJobCreated,
  onMatriculaDocumentoProcessingJobCreated,
  regenerateEditorDocumentoAvatar,
  updateMatriculaFormulario,
  saveEditorDocumentoImage,
  verificarMatriculaGemini,
  verificarMatriculaOcrSimple,
  verificarMatriculaReniec,
} from "./matriculas/handlers.js";
export {
  exportListaMatriculasGeneralGoogleSheet,
  exportMatriculadosDocenteGrupoGoogleSheet,
  getMatriculasGoogleSheetInfo,
  sortMatriculasGoogleSheetsDaily,
  syncMatriculasGoogleSheetsCurrentSemester,
} from "./matriculas/googleSheetsSync.js";
export { exportMatriculasAvanza } from "./matriculas/handlers.js";
export {
  listEstructuraAcademica,
  listEstructuraAcademicaDocente,
  getEstructuraAcademicaDocenteMenu,
  createEstructuraAcademicaItem,
  continueEstructuraAcademicaCompetencia,
  deleteEstructuraAcademicaCompetenciaContinuacion,
  detachEstructuraAcademicaItem,
  updateEstructuraAcademicaCell,
  reorderEstructuraAcademicaItems,
  listUnidadesDidacticas,
  getUnidadDidactica,
  createOrUpdateUnidadDidactica,
  deleteUnidadDidactica,
  listCapacidadesTerminales,
  getCapacidadTerminal,
  createOrUpdateCapacidadTerminal,
  deleteCapacidadTerminal,
  listIndicadoresCapacidad,
  getIndicadorCapacidad,
  createOrUpdateIndicadorCapacidad,
  deleteIndicadorCapacidad,
  listAprendizajes,
  getAprendizaje,
  createOrUpdateAprendizaje,
  deleteAprendizaje,
  listActividades,
  getActividad,
  createOrUpdateActividad,
  deleteActividad,
} from "./academico/handlers.js";
export {
  createRegistroAuxiliarMatricula,
  getRegistroAuxiliar,
  listRegistroAuxiliarOpciones,
  listRegistroAuxiliarDocenteModulos,
  retireRegistroAuxiliarMatricula,
  saveRegistroAuxiliar,
  updateRegistroAuxiliarEstudianteNombre,
  getRegistroAuxiliarEstudianteDatos,
  updateRegistroAuxiliarEstudianteDatos,
  updateRegistroAuxiliarGrupoModuloFechas,
} from "./registro-auxiliar/handlers.js";
export {
  descargarCertificadosTitulosSeleccionados,
  descargarRegistrosAcademicosSeleccionados,
  generateCertificadosTitulos,
  deleteDiploma,
  deleteCertificado,
  deleteTitulo,
  saveTitleRegistration,
  generateReporteDocumento,
  listCertificadosTitulosOptions,
  listReporteDocumentosOptions,
} from "./reportes/handlers.js";


export { listCompetencias, getCompetencia, createOrUpdateCompetencia, deleteCompetencia, listCompetenciaOpciones, listCompetenciaFormularioOpciones } from "./competencias/handlers.js";
export { getCalendarioAgenda, previewProgramacionHoraria, createProgramacionHoraria } from "./calendarios/agenda.js";

export { saveEstructuraAcademicaIndicadorContenido, saveEstructuraAcademicaSesionItem } from "./academico/curricularEditing.js";
export { listMateriales, getMaterial, createOrUpdateMaterial, deleteMaterial } from "./materiales/handlers.js";
export { getParteDiario, getParteDiarioOpciones, saveParteDiario, transcribeParteDiario } from "./parte-diario/handlers.js";
export {getParteReporte,getParteReporteRegistro,getParteReporteOpciones,saveParteReporteRegistro,deleteParteDiarioRegistro,saveParteInforme} from './parte-diario/reports.js';

export {getParteObservacionesHistorial,saveParteCompromisoSeguimiento} from './parte-diario/commitments.js';
