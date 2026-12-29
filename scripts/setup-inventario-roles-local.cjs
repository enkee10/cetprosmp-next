const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.DATA_CONNECT_EMULATOR_HOST = '127.0.0.1:9399';
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = 'cetprosmp-2026';
const { dataConnect } = require('../functions/lib/modules/core/dataConnectCore.js');
const { TEACHER_INVENTORY_ROLE_ID: inventoryRoleId } = require('../functions/lib/modules/core/authCore.js');
(async () => {
  const query = `query InventoryRolesSetup { rols { id titulo scala } rolePermissions(limit: 5000) { id roleId entity canView canCreate canEdit canDelete } }`;
  const { data } = await dataConnect.executeGraphql(query);
  assert(data.rols.some(r => r.id === 4 && r.scala === 200));
  assert(data.rols.some(r => r.id === 10 && r.scala === 250));
  const current = data.rols.find(r => r.id === inventoryRoleId);
  assert(!current || (current.titulo === 'Docente-Inventarista' && current.scala === 225), `El ID ${inventoryRoleId} pertenece a otro rol.`);
  const permissions = data.rolePermissions.filter(p => p.roleId === 4).map(({ id, ...p }) => ({ ...p, roleId: inventoryRoleId }));
  for (const roleId of [4, 6, 10, inventoryRoleId]) {
    const existing = permissions.find(p => p.roleId === roleId && p.entity === 'inventarios');
    const patch = { roleId, entity: 'inventarios', canView: true, canCreate: true, canEdit: true, canDelete: false };
    if (existing) Object.assign(existing, patch); else permissions.push(patch);
  }
  let nextId = Math.max(0, ...data.rolePermissions.map(p => p.id)) + 1;
  const previousIds = new Set(data.rolePermissions.map(p => p.id));
  const changes = permissions.map(p => ({ ...p, id: data.rolePermissions.find(e => e.roleId === p.roleId && e.entity === p.entity)?.id ?? nextId++ }));
  console.log(JSON.stringify({ rol: { id: inventoryRoleId, titulo: 'Docente-Inventarista', scala: 225 }, permisos: changes.length, modo: process.argv.includes('--apply') ? 'aplicar-local' : 'simulacion' }));
  if (!process.argv.includes('--apply')) return;
  const backup = path.resolve('backups', `inventario-roles-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(backup, { recursive: true }); fs.writeFileSync(path.join(backup, 'antes.json'), JSON.stringify(data, null, 2));
  const variables = { role: { id: inventoryRoleId, titulo: 'Docente-Inventarista', scala: 225 } };
  const declarations = ['$role: Rol_Data!'], fields = ['role: rol_upsert(data: $role)'];
  changes.forEach((p, i) => {
    const key = `p${i}`;
    declarations.push(`$${key}: RolePermission_Data!`); variables[key] = p;
    fields.push(`${key}: rolePermission_${previousIds.has(p.id) ? 'upsert' : 'insert'}(data: $${key})`);
  });
  await dataConnect.executeGraphql(`mutation InventoryRolesApply(${declarations.join(',')}) @transaction { ${fields.join('\n')} }`, { variables });
  const after = (await dataConnect.executeGraphql(query)).data;
  assert(after.rols.some(r => r.id === inventoryRoleId && r.scala === 225));
  for (const roleId of [4, 6, 10, inventoryRoleId]) assert(after.rolePermissions.some(p => p.roleId === roleId && p.entity === 'inventarios' && p.canView && p.canEdit && p.canCreate && !p.canDelete));
  fs.writeFileSync(path.join(backup, 'resultado.json'), JSON.stringify(after, null, 2));
  console.log(JSON.stringify({ completado: true, respaldo: backup }));
})().catch(error => { console.error(error); process.exitCode = 1; });
