export type SemestreSummary = { id: number; titulo?: string | null; inicio?: string | null; fin?: string | null };

export type AppSettings = {
  programacionCurricular: {
    mostrarRecursosEnSesiones: boolean;
    mostrarContenidoEnCuadroEmergente: boolean;
    usarOtroColorCompetenciasEmpleabilidad: boolean;
  };
  registroAuxiliar: {
    mostrarBotonEditarEstudiantes: boolean;
    permitirSemestresAnterioresDocentes: boolean;
    mostrarPromediosPorCapacidad: boolean;
    mostrarPromediosPorCapacidadImpresion: boolean;
    mostrarPromedioGeneral: boolean;
    mostrarPuntaje: boolean;
    mostrarPuntajeImpresion: boolean;
    mostrarEfsrtPppImpresion: boolean;
    mostrarPromedioGeneralImpresion: boolean;
  };
  general: {
    poderOcultarProgramacionOpcionesOcupacionales: boolean;
    usarAvataresEnCertificadosTitulos: boolean;
    mostrarCertificadosSinEfsrt: boolean;
    formularioMatriculaAceptaRespuestas: boolean;
    activarReconocimientoDni: boolean;
    semestreActualId: number | null;
    semestres: SemestreSummary[];
    semestresConsultaIds: number[];
    usarListasSemestreAnteriorDocentes: boolean;
  };
  formularioMatricula: {
    aceptaRespuestas: boolean;
    siguienteAceptaRespuestas: boolean;
    semestreId: number | null;
    activarReconocimientoDni: boolean;
    fondoColor: string;
    siguienteFondoColor: string;
  };
  visualizaciones: {
    usarRecorteFotografiaComoAvatarEstudiantes: boolean;
    mostrarImagenAvatarEstudiantesEnListas: boolean;
    visualizarAvatarEstudianteCertificados: boolean;
    visualizarAvatarEstudianteFichaMatricula: boolean;
    visualizarAvatarEstudianteTitulos: boolean;
    usarGeneradorImagenesAvatar: boolean;
    modeloGeneradorImagenesAvatar: string;
  };
};

export const defaultAppSettings: AppSettings = {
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
    semestreActualId: null,
    semestres: [],
    semestresConsultaIds: [],
    usarListasSemestreAnteriorDocentes: false,
  },
  formularioMatricula: {
    aceptaRespuestas: false,
    siguienteAceptaRespuestas: false,
    semestreId: null,
    activarReconocimientoDni: true,
    fondoColor: '#ffffff',
    siguienteFondoColor: '#ffffff',
  },
  visualizaciones: {
    usarRecorteFotografiaComoAvatarEstudiantes: false,
    mostrarImagenAvatarEstudiantesEnListas: true,
    visualizarAvatarEstudianteCertificados: true,
    visualizarAvatarEstudianteFichaMatricula: true,
    visualizarAvatarEstudianteTitulos: true,
    usarGeneradorImagenesAvatar: true,
    modeloGeneradorImagenesAvatar: 'gemini-3.1-flash-image-512',
  },
};

export const normalizeSettings = (value: Partial<AppSettings> | undefined | null): AppSettings => ({
  programacionCurricular: {
    mostrarRecursosEnSesiones: value?.programacionCurricular?.mostrarRecursosEnSesiones === true,
    mostrarContenidoEnCuadroEmergente: value?.programacionCurricular?.mostrarContenidoEnCuadroEmergente !== false,
    usarOtroColorCompetenciasEmpleabilidad: value?.programacionCurricular?.usarOtroColorCompetenciasEmpleabilidad !== false,
  },
  registroAuxiliar: {
    mostrarBotonEditarEstudiantes: value?.registroAuxiliar?.mostrarBotonEditarEstudiantes !== false,
    permitirSemestresAnterioresDocentes: value?.registroAuxiliar?.permitirSemestresAnterioresDocentes !== false,
    mostrarPromediosPorCapacidad: value?.registroAuxiliar?.mostrarPromediosPorCapacidad === true,
    mostrarPromediosPorCapacidadImpresion: value?.registroAuxiliar?.mostrarPromediosPorCapacidadImpresion === true,
    mostrarPromedioGeneral: value?.registroAuxiliar?.mostrarPromedioGeneral !== false,
    mostrarPuntaje: value?.registroAuxiliar?.mostrarPuntaje !== false,
    mostrarPuntajeImpresion: value?.registroAuxiliar?.mostrarPuntajeImpresion === true,
    mostrarEfsrtPppImpresion: value?.registroAuxiliar?.mostrarEfsrtPppImpresion !== false,
    mostrarPromedioGeneralImpresion: value?.registroAuxiliar?.mostrarPromedioGeneralImpresion === true,
  },
  general: {
    poderOcultarProgramacionOpcionesOcupacionales: value?.general?.poderOcultarProgramacionOpcionesOcupacionales === true,
    semestres: Array.isArray(value?.general?.semestres)
      ? value.general.semestres.filter((item) => Number.isInteger(item.id) && item.id > 0)
        .map(({ id, titulo, inicio, fin }) => ({ id, titulo, inicio, fin }))
      : [],
    mostrarCertificadosSinEfsrt: value?.general?.mostrarCertificadosSinEfsrt === true,
    usarAvataresEnCertificadosTitulos: Boolean(
      value?.general?.usarAvataresEnCertificadosTitulos,
    ),
    formularioMatriculaAceptaRespuestas: Boolean(
      value?.formularioMatricula?.aceptaRespuestas ?? value?.general?.formularioMatriculaAceptaRespuestas,
    ),
    activarReconocimientoDni: (value?.formularioMatricula?.activarReconocimientoDni ?? value?.general?.activarReconocimientoDni) !== false,
    semestreActualId: Number(value?.general?.semestreActualId) > 0
      ? Number(value?.general?.semestreActualId)
      : Number(value?.formularioMatricula?.semestreId) > 0
        ? Number(value?.formularioMatricula?.semestreId)
        : null,
    semestresConsultaIds: Array.isArray(value?.general?.semestresConsultaIds)
      ? value.general.semestresConsultaIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0)
      : [],
    usarListasSemestreAnteriorDocentes: false,
  },
  formularioMatricula: {
    aceptaRespuestas: Boolean(
      value?.formularioMatricula?.aceptaRespuestas ?? value?.general?.formularioMatriculaAceptaRespuestas,
    ),
    siguienteAceptaRespuestas: Boolean(value?.formularioMatricula?.siguienteAceptaRespuestas),
    semestreId: Number(value?.general?.semestreActualId) > 0
      ? Number(value?.general?.semestreActualId)
      : Number(value?.formularioMatricula?.semestreId) > 0
        ? Number(value?.formularioMatricula?.semestreId)
        : null,
    activarReconocimientoDni: (value?.formularioMatricula?.activarReconocimientoDni ?? value?.general?.activarReconocimientoDni) !== false,
    fondoColor: /^#[0-9a-f]{6}$/i.test(String(value?.formularioMatricula?.fondoColor || ''))
      ? String(value?.formularioMatricula?.fondoColor)
      : '#ffffff',
    siguienteFondoColor: /^#[0-9a-f]{6}$/i.test(String(value?.formularioMatricula?.siguienteFondoColor || ''))
      ? String(value?.formularioMatricula?.siguienteFondoColor)
      : '#ffffff',
  },
  visualizaciones: {
    usarRecorteFotografiaComoAvatarEstudiantes: Boolean(
      value?.visualizaciones?.usarRecorteFotografiaComoAvatarEstudiantes,
    ),
    mostrarImagenAvatarEstudiantesEnListas: value?.visualizaciones?.mostrarImagenAvatarEstudiantesEnListas !== false,
    visualizarAvatarEstudianteCertificados: value?.visualizaciones?.visualizarAvatarEstudianteCertificados !== false,
    visualizarAvatarEstudianteFichaMatricula: value?.visualizaciones?.visualizarAvatarEstudianteFichaMatricula !== false,
    visualizarAvatarEstudianteTitulos: value?.visualizaciones?.visualizarAvatarEstudianteTitulos !== false,
    usarGeneradorImagenesAvatar: value?.visualizaciones?.usarGeneradorImagenesAvatar !== false,
    modeloGeneradorImagenesAvatar: [
      'gemini-3.1-flash-lite-image-1024',
      'gemini-3.1-flash-image-512',
    ].includes(String(value?.visualizaciones?.modeloGeneradorImagenesAvatar))
      ? String(value?.visualizaciones?.modeloGeneradorImagenesAvatar)
      : 'gemini-3.1-flash-image-512',
  },
});

