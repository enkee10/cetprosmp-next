const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ExcelJS = require('../functions/node_modules/exceljs');

process.env.GOOGLE_CLOUD_PROJECT = 'cetprosmp-2026';
const filename = path.resolve(process.env.ACTA_FUNCTIONS_ROOT || 'functions', 'lib/modules/reportes/handlers.js');
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = Module._nodeModulePaths(path.dirname(filename));
const originalRequire = loaded.require.bind(loaded);
loaded.require = name => {
  if (name === '../core/dataConnectCore.js') return {
    dataConnect: { executeGraphql: async () => { throw Error('Unexpected database access'); } },
  };
  return originalRequire(name);
};
loaded._compile(fs.readFileSync(filename, 'utf8') +
  '\nexports.testHelpers = {fillProgramaActa, applyExcelUpdates};', filename);
const { fillProgramaActa, applyExcelUpdates } = loaded.exports.testHelpers;

const student = id => ({ id, matriculaId: id, matricula: { id, user: { nombre: `Estudiante ${id}` } } });
const grade = (matriculaId, unidadDidacticaId, promedio) => ({ matriculaId, unidadDidacticaId, promedio });
const fixture = {
  grupoModulo: { id: 1, grupo: {}, modulo: {} },
  semestre: { titulo: '2026-2' },
  unidades: [1, 2, 3, 4].map(id => ({ id, nombre: `Unidad ${id}`, creditos: 1, duracion: 20 })),
  capacidades: [],
  estudiantes: [1, 2, 3, 4, 5].map(student),
  promediosUnidad: [
    grade(1, 1, 15), grade(1, 2, null), grade(1, 3, 12),
    grade(2, 1, null), grade(2, 2, 13), grade(2, 3, 0),
    grade(4, 4, 14),
  ],
  promediosCapacidad: [],
  promediosEfsrt: [{ moduloEstudianteId: 5, promedioFinal: 16 }],
  opcionOcupacional: false,
};

function render(data) {
  const updates = [];
  fillProgramaActa(updates, 'Acta', data);
  const cells = new Map(updates.map(update => [update.range.split('!')[1], update.values[0][0]]));
  return { updates, cells };
}

(async () => {
  const { updates, cells } = render(fixture);
  for (const [row, approved, disapproved] of [[14, 1, 1], [15, 1, 1], [16, 0, 0], [17, 1, 0], [18, 0, 0]]) {
    assert.equal(cells.get(`AI${row}`), approved, `Approved units, row ${row}`);
    assert.equal(cells.get(`AJ${row}`), disapproved, `Disapproved units, row ${row}`);
  }
  assert.equal(cells.get('Y14'), '', 'A missing average remains blank');
  assert.equal(Number(cells.get('Z15')), 0, 'Zero is a recorded failing grade');
  for (const [column, approved, disapproved] of [['X', 1, 0], ['Y', 1, 0], ['Z', 0, 2], ['AA', 1, 0]]) {
    assert.equal(cells.get(`${column}65`), approved, `Approved students in ${column}`);
    assert.equal(cells.get(`${column}66`), disapproved, `Disapproved students in ${column}`);
  }
  assert.equal(cells.get('X67'), 1, 'Only the student without unit or EFSRT averages is retired');
  for (const row of [14, 15, 17, 18]) {
    for (const column of ['AK', 'AM', 'AO']) {
      assert.equal(cells.get(`${column}${row}`), '', 'Incomplete units leave the final condition unmarked');
    }
  }
  assert.equal(cells.get('AO16'), 'X', 'A student without any averages retains the retired condition');
  const completeFixture = { ...fixture,
    promediosUnidad: [1, 2, 3, 4].flatMap(id => [grade(1, id, 13), grade(2, id, id === 4 ? 0 : 18)]),
  };
  const complete = render(completeFixture).cells;
  assert.equal(complete.get('AK14'), 'X', 'All units passing marks approved');
  assert.equal(complete.get('AM14'), '');
  assert.equal(complete.get('AK15'), '');
  assert.equal(complete.get('AM15'), 'X', 'A failing unit marks disapproved only when all units have averages');
  const omittedUnit = render({ ...completeFixture,
    unidades: Array.from({ length: 8 }, (_, i) => ({ id: i + 1, nombre: `Unidad ${i + 1}` })),
    promediosUnidad: Array.from({ length: 7 }, (_, i) => grade(1, i + 1, 15)),
  }).cells;
  assert.equal(omittedUnit.get('AK14'), '', 'All curricular units must have an average');
  const allEmpty = render({ ...fixture, promediosUnidad: [], promediosEfsrt: [] }).cells;
  for (const address of ['AI14', 'AJ14', 'X65', 'X66', 'AA65', 'AA66']) assert.equal(allEmpty.get(address), 0);
  const overflow = render({ ...fixture, estudiantes: Array.from({ length: 41 }, (_, i) => student(i + 1)),
    promediosUnidad: [grade(21, 1, 13), grade(40, 1, 12), grade(41, 1, 19)], promediosEfsrt: [] }).cells;
  assert.equal(overflow.get('AI43'), 1, 'Second page student counts');
  assert.equal(overflow.get('AJ62'), 1, 'Last displayed student counts');
  assert.equal(overflow.get('X65'), 1, 'Footer counts only the displayed students');
  assert.equal(overflow.get('X66'), 1);
  assert.equal(overflow.get('X67'), 38);

  if (process.argv[2]) {
    const template = fs.readFileSync(process.argv[2]);
    const buffer = await applyExcelUpdates(template, updates, 83, true);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.worksheets.find(row => row.state !== 'hidden');
    for (const address of ['AI14', 'AJ14', 'AI16', 'AJ16', 'AI18', 'AJ18', 'X65', 'X66', 'Y65', 'Y66', 'Z65', 'Z66', 'AA65', 'AA66',
      'AK14', 'AM14', 'AK15', 'AM15', 'AK17', 'AM17', 'AK18', 'AM18', 'AO16']) {
      assert.equal(sheet.getCell(address).value, cells.get(address), `Final XLSX cell ${address}`);
    }
    const completeBuffer = await applyExcelUpdates(template, render(completeFixture).updates, 83, true);
    const completeWorkbook = new ExcelJS.Workbook();
    await completeWorkbook.xlsx.load(completeBuffer);
    const completeSheet = completeWorkbook.worksheets.find(row => row.state !== 'hidden');
    assert.equal(completeSheet.getCell('AK14').value, 'X');
    assert.equal(completeSheet.getCell('AM15').value, 'X');
    if (process.argv[3]) fs.writeFileSync(process.argv[3], buffer);
    console.log('Correcto: conteos conservados en el XLSX generado con la plantilla remota.');
  }
  console.log('Correcto: condicion pendiente con unidades incompletas, aprobado/desaprobado con unidades completas, retirados y conteos.');
})().catch(error => { console.error(error); process.exitCode = 1; });
