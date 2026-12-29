const assert = require('node:assert/strict');
const fs = require('node:fs');
const { readInventory, assignUniquePatrimonial, createPlan, nombreTaller } = require('./import-inventario-talleres-local.cjs');

(async () => {
  const parsed = await readInventory(process.argv[2]);
  const rows = parsed.rows;
  assert.equal(rows.length, 1242, 'Only Actualizada is imported, never Original or the empty sheets');
  assert.equal(new Set(rows.map(row => row.bien.codigoInterno)).size, 1242);
  assert(rows.every(row => row.bien.cantidad === '1' && row.bien.codigoSaa === ''));
  assert(rows.every(row => row.bien.importacion.hoja === 'Actualizada' && !('piso' in row.bien)));
  const goods = new Map(rows.map(row => [row.bien.codigoInterno, row]));
  assert.equal(goods.get('193676').bien.denominacion, 'MESA DE MADERA');
  assert.equal(goods.get('193676').ambienteExcel, 'ALMACEN 02');
  assert.equal(goods.get('193537').bien.codigoPatrimonial, '74080500AL10', 'Alphanumeric patrimonial codes are preserved');
  assert.equal(goods.get('193037').bien.codigoPatrimonial, '74647305IP36');
  assert.equal(goods.get('206102').bien.codigoPatrimonial, '74648187ZS17');
  const sinPatrimonial = rows.filter(row => !row.bien.codigoPatrimonial);
  assert.equal(sinPatrimonial.length, 916);
  assert.equal(rows.filter(row => row.bien.importacion.codigoPatrimonialOriginal === 'S/P').length, 13);
  assert.equal(assignUniquePatrimonial(rows), 58);
  assert.equal(goods.get('193432').bien.codigoPatrimonial, '746481192285-1');
  assert.equal(goods.get('192723').bien.codigoPatrimonial, '746481192285-2');
  const codes = rows.map(row => row.bien.codigoPatrimonial).filter(Boolean);
  assert.equal(codes.length, 326); assert.equal(new Set(codes).size, 326);
  assert.deepEqual(rows.reduce((counts, { bien }) => (counts[bien.estado] = (counts[bien.estado] ?? 0) + 1, counts), {}), { Regular: 1111, Malo: 127, Bueno: 4 });
  const catalogo = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  const plan = createPlan(rows, catalogo);
  assert.equal(plan.length, 24); assert.equal(plan.reduce((sum, item) => sum + item.rows.length, 0), 1242);
  const mappings = [
    ['ALMACEN 02', 'Almacen de Suministros', 11], ['COORDINACION ACADEMICA', 'Coordinación', 12],
    ['COORDINACION DE TALLERES', 'Coordinacion - Almacen', 21], ['AULA 16 - COMPUTO 2', 'Aula TICS', 70],
    ['AULA 08 - TEXTIL1', 'Confeccion 1', 86], ['AULA 13 - CONFECCIONES 2', 'Confeccion 2', 90],
    ['AULA 03 - ESTETICA1', 'Peluqueria', 55], ['AULA 09 - PELUQUERIA Y BARBERIA2', 'Peluqueria 2', 56],
    ['AULA 01 - CARPINTERIA', 'Taller de Carpinteria', 56], ['AULA 12 - PINTURA DECORATIVA Y PIROGRABADO', 'Manualidades', 38],
  ];
  for (const [excel, nombre, cantidad] of mappings) {
    const destino = plan.find(item => item.nombresExcel.has(excel));
    assert.equal(destino.destino.nombre, nombre); assert.equal(destino.rows.length, cantidad);
    assert(destino.rows.every(row => row.bien.ambienteId === destino.destino.id));
  }
  assert.equal(nombreTaller('AULA 99 - SOPORTE'), nombreTaller('AULA 14 - SOPORTE'));
  const swapped = catalogo.map((item, i) => ({ ...item, id: `otro-id-${i}`, codigo: `A${99 - i}-CAMBIADO` }));
  const renamedPlan = createPlan(rows, swapped);
  assert.equal(renamedPlan.find(item => item.nombresExcel.has('AULA 16 - COMPUTO 2')).destino.nombre, 'Aula TICS', 'Neither environment ID nor code determines ownership');
  const collision = ['X', 'X', 'X-1', 'Y', ''].map(code => ({ bien: { codigoPatrimonial: code } }));
  assignUniquePatrimonial(collision, ['Y']);
  assert.deepEqual(collision.map(row => row.bien.codigoPatrimonial), ['X-2', 'X-3', 'X-1', 'Y-1', '']);
  assert.throws(() => createPlan(rows, []));
  assert.throws(() => createPlan(rows, [...catalogo, catalogo.find(item => item.nombre === 'Aula TICS')]));
  console.log('Importacion talleres: 1242 bienes, 24 ambientes asignados por nombre, 58 sufijos, 13 S/P vacios, codigos con letras y cantidad 1: correctos.');
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
