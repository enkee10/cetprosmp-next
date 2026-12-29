const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function load(file, dependencies) {
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, name => {
    assert(name in dependencies, `Unexpected dependency ${name}`);
    return dependencies[name];
  });
  return mod.exports;
}

function extract(file, names, dependencies, result) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const declarations = source.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text));
  const code = ts.transpileModule(declarations.map(node => node.getText(source)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020 },
  }).outputText;
  return new Function(...Object.keys(dependencies), `${code}; return ${result};`)(...Object.values(dependencies));
}

async function main() {
  const clone = value => structuredClone(value);
  const moduleRow = (matriculaId, userId, moduloId, grupoModuloId, semestreId) => ({
    matriculaId, moduloId, matricula: { userId, archivado: false },
    practices: [{ grupoModuloId, promedioFinal: 13, grupoModulo: { moduloId, grupo: { semestreId } } }],
  });
  const baseHistory = [moduleRow(11, 100, 5, 51, 1), moduleRow(12, 100, 6, 61, 2), moduleRow(22, 200, 6, 62, 2)];
  const baseGrades = [[11, 101], [11, 102], [12, 201], [22, 201]].map(([matriculaId, indicadorCapacidadId]) => ({ matriculaId, indicadorCapacidadId, promedio: 13 }));
  const units = [
    { id: 10, capacidadesCertificado: [{ id: 1000, indicadoresCertificado: [{ id: 101 }, { id: 102 }] }] },
    { id: 20, capacidadesCertificado: [{ id: 2000, indicadoresCertificado: [{ id: 201 }] }] },
  ];
  let history, grades, links, direct, truncate;
  const reset = () => {
    history = clone(baseHistory); grades = clone(baseGrades); truncate = false;
    links = [{ planId: 7, moduloId: 5 }, { planId: 7, moduloId: 6 }];
    direct = [{ planId: 7, id: 5 }, { planId: 7, id: 6 }, { planId: 7, id: 9 }];
  };
  reset();
  const reads = [];
  const dataConnect = { executeGraphql: async (query, { variables } = {}) => {
    assert(/^\s*query\b/.test(query), 'Eligibility only reads data');
    reads.push({ query, variables });
    if (query.includes('TitlePlanRequirements')) return { data: { planModulos: links, modulos: direct } };
    if (query.includes('TitleStudentHistory')) return { data: { modulosEstudiantes: truncate ? Array(50000).fill(history[0]) : history.filter(row => variables.users.includes(row.matricula.userId) && variables.modules.includes(row.moduloId)) } };
    if (query.includes('CertificateUnitStructure')) return { data: { direct: [], curricular: [
      { competencia: { moduloId: 5 }, unidadDidacticaId: 10 },
      { competencia: { moduloId: 6 }, unidadDidacticaId: 20 },
    ] } };
    if (query.includes('CertificateCompleteGrades')) return { data: { units, grades: grades.filter(row => variables.students.includes(row.matriculaId)) } };
    if (query.includes('TitlePlanModules')) return { data: { planModulos: links.map(row => ({ modulo: { id: row.moduloId } })), modulos: direct } };
    throw Error(`Unexpected query ${query}`);
  } };
  const certificates = load('functions/src/modules/reportes/certificateEligibility.ts', {
    '../core/dataConnectCore.js': { dataConnect },
    '../planes/periodSelection.js': { createPeriodVisibilityReader: () => async () => null },
  });
  const titles = load('functions/src/modules/reportes/titleEligibility.ts', {
    '../core/dataConnectCore.js': { dataConnect }, './certificateEligibility.js': certificates,
  });
  const anchor = { grupoModuloId: 61, moduloId: 6, matriculaId: 12, planId: 7, userId: 100 };
  const check = async expected => assert.equal((await titles.approvedTitleCandidates([anchor])).has('61:12'), expected);
  await check(true);
  assert.equal(reads.length, 4, 'Read plan, history, unit structure and grades in bulk');
  assert.deepEqual(reads[1].variables.users, [100], 'History follows the person across semester enrollments');
  assert.deepEqual(reads[1].variables.modules, [5, 6], 'Explicit plan links define the required modules');
  assert.equal((await titles.approvedTitleCandidates([])).size, 0);

  history.shift(); await check(false); // Missing a whole module.
  for (const indicator of [101, 102, 201]) {
    reset(); grades = grades.filter(row => row.indicadorCapacidadId !== indicator); await check(false);
  }
  reset(); grades.find(row => row.indicadorCapacidadId === 101).promedio = 10; await check(false);
  for (const value of [null, 0, 12, NaN, Infinity]) {
    reset(); history[0].practices[0].promedioFinal = value; await check(false);
    reset(); history[1].practices[0].promedioFinal = value; await check(false);
  }
  reset(); history[0].practices = []; await check(false);
  reset(); history[0].matricula.archivado = true; await check(false);
  reset(); history[0].matricula.userId = 200; await check(false);
  reset(); history[0].moduloId = 9; await check(false);
  reset(); history[0].practices[0].grupoModulo.moduloId = 6; await check(false);
  reset(); history[0].practices[0].promedioFinal = null;
  history.push(moduleRow(13, 100, 5, 53, 1));
  await check(false); // Units from one attempt cannot combine with another attempt's EFSRT.
  grades.push(...[101, 102].map(indicadorCapacidadId => ({ matriculaId: 13, indicadorCapacidadId, promedio: 13 })));
  await check(true); // A complete retake can satisfy that module.
  reset(); links = []; direct = direct.filter(row => row.id !== 9); await check(true); // Legacy plan catalogue.
  reset(); links = []; direct = []; await check(false);
  reset(); links.push({ planId: 7, moduloId: 8 }); await check(false);
  reset(); truncate = true; await assert.rejects(check(false), /límite/);

  // Exercise the real list routing: titles always require EFSRT, certificates retain their setting.
  reset();
  let bypassEfsrt = true;
  let optionsSinEfsrt;
  const group = (id, moduloId) => ({ id, grupo: { semestreId: 2, semestre: { titulo: '2026-2' } }, modulo: { id: moduloId, plan: { id: 7 } } });
  const student = (id, userId) => ({ id, matriculaId: id, matricula: { archivado: false, user: { id: userId, nombre: `Student ${id}` } } });
  const candidates = [
    { grupoModuloId: 61, moduloEstudianteId: 12, promedioFinal: 13, grupoModulo: group(61, 6), moduloEstudiante: student(12, 100) },
    { grupoModuloId: 62, moduloEstudianteId: 22, promedioFinal: 13, grupoModulo: group(62, 6), moduloEstudiante: student(22, 200) },
  ];
  const dependencies = {
    dataConnect: { executeGraphql: async (_, { variables }) => {
      optionsSinEfsrt = variables.sinEfsrt;
      return { data: { semestres: [{ id: 1, titulo: '2024-2' }, { id: 2, titulo: '2026-2' }], efsrtPppEstudiantes: candidates, certificadoTituloDocumentos: [] } };
    } },
    getBooleanAppSetting: async () => bypassEfsrt,
    CERTIFICATES_WITHOUT_EFSRT_KEY: certificates.CERTIFICATES_WITHOUT_EFSRT_KEY,
    certificateOptionsQuery: () => '', getConfiguredSemestreConsultaIds: async () => [2],
    approvedTitleCandidates: titles.approvedTitleCandidates,
    approvedCertificateCandidates: certificates.approvedCertificateCandidates,
    usesOpcionOcupacionalRules: name => name === 'Opción Ocupacional', semestreCodigo: () => '262',
    getModuloDisplayName: () => 'Module', certificadoGrupoModuloLabel: () => 'Group',
    certificadoItemKey: item => `${item.grupoModuloId}:${item.moduloEstudianteId}`,
    titlePlanKey: (userId, planId) => `${userId}:${planId}`,
    getCarreraName: () => 'Peluquería',
    getUserDisplayName: user => user.nombre, cleanText: value => String(value || ''),
  };
  const build = extract('functions/src/modules/reportes/handlers.ts', [
    'buildCertificadoTituloRows', 'filterApprovedTitleStudents', 'filterApprovedDocumentStudents', 'formatDocumentOptions', 'groupTitleRows',
  ], dependencies, 'buildCertificadoTituloRows');
  assert.deepEqual((await build(true)).estudiantes.map(row => row.moduloEstudianteId), [12], 'Only the student who finished the entire programme appears in Titles');
  assert.equal(optionsSinEfsrt, false);
  assert.deepEqual((await build()).estudiantes.map(row => row.moduloEstudianteId), [12, 22], 'Certificates still require only the selected module');
  assert.equal(optionsSinEfsrt, true);
  candidates.push({ grupoModuloId: 51, moduloEstudianteId: 11, promedioFinal: 13, grupoModulo: group(51, 5), moduloEstudiante: student(11, 100) });
  const grouped = (await build(true)).estudiantes;
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].programaPlanNombre, 'Peluquería - Plan 7');
  assert.equal(grouped[0].programaNombre, 'Peluquería');
  assert.deepEqual(grouped[0].grupoModuloIds.sort((a, b) => a - b), [51, 61]);
  candidates.pop();
  candidates[0].grupoModulo.grupo = { semestreId: 1, semestre: { titulo: '2024-2' } };
  const historicalTitles = await build(true);
  assert.equal(historicalTitles.estudiantes.length, 1, 'Titles include eligible students before the configured semesters');
  assert.deepEqual(historicalTitles.semestres.map(row => row.id), [1, 2], 'Titles return all semesters');
  assert(!(await build()).estudiantes.some(row => row.moduloEstudianteId === 12), 'Certificates keep their configured semester restriction');
  candidates[0].grupoModulo.grupo = { semestreId: 2, semestre: { titulo: '2026-2' } };
  for (const setting of [true, false]) {
    bypassEfsrt = setting;
    history[0].practices[0].promedioFinal = null;
    assert.equal((await build(true)).estudiantes.length, 0, 'No certificate setting can bypass EFSRT for a title');
  }
  reset();
  candidates[0].grupoModulo.modulo.plan.carrera = { tipoCarrera: { nombre: 'Opción Ocupacional' } };
  assert.equal((await build(true)).estudiantes.length, 0, 'Occupational options cannot appear in Titles');
  delete candidates[0].grupoModulo.modulo.plan.carrera;

  // The generation endpoint rechecks the same full programme before touching title documents.
  class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
  const passed = Error('ELIGIBILITY_PASSED');
  let documentReads = 0;
  const generate = extract('functions/src/modules/reportes/handlers.ts', ['generateTituloPrograma'], {
    dataConnect, approvedTitleCandidates: titles.approvedTitleCandidates, https: { HttpsError },
    buildReporteData: async () => ({ opcionOcupacional: false, grupoModulo: { ...group(61, 6), moduloId: 6 }, estudiantes: [student(12, 100)] }),
    titlePlanKey: dependencies.titlePlanKey, getCarreraName: dependencies.getCarreraName,
    programmeResolutionNumber: () => 27,
    getPersonalName: () => '', studentSex: () => '', certificadoFileName: () => '',
    semestreCodigo: () => '262', semestreTitulo: () => '2026-2', TITLE_SEQUENCE_ATTEMPTS: 1,
    readTitlePlanDocuments: async () => { documentReads++; throw passed; },
  }, 'generateTituloPrograma');
  history[0].practices[0].promedioFinal = null;
  await assert.rejects(generate([], { grupoModuloId: 61, moduloEstudianteId: 12 }, new Set()), error => error.code === 'failed-precondition' && /todos los módulos/.test(error.message));
  assert.equal(documentReads, 0);
  reset();
  await assert.rejects(generate([], { grupoModuloId: 61, moduloEstudianteId: 12 }, new Set()), error => error === passed);
  assert.equal(documentReads, 1);
  console.log('Títulos: programa completo, unidades y EFSRT por módulo, historial entre semestres, aislamiento de estudiantes, recursados, listado y bloqueo al generar: correctos.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
