export const normalizeRoleId = (role: string | number | null | undefined) => {
  const value = Number(role);
  return Number.isFinite(value) ? value : 0;
};

export const isDocenteRole = (role: string | number | null | undefined) => {
  const roleId = normalizeRoleId(role);
  return roleId === 4 || roleId === 10 || roleId === 12;
};

export const isSuperUserLevel = (level = 0) => level >= 600;

export const isSuperUserRole = (role: string | number | null | undefined) => normalizeRoleId(role) >= 600;

const blockedIntranetRoleIds = new Set([1, 9]);
const blockedIntranetRoleTitles = new Set(['visitante', 'exestudiante', 'exdocente']);

const normalizeRoleTitle = (roleTitle: unknown) =>
  String(roleTitle ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s_-]+/g, '');

export const isSuperUserEmail = (email: string | null | undefined) =>
  String(email ?? '').trim().toLowerCase() === 'enkee03@cetprosmp.edu.pe';

export const isSuperUserTitle = (roleTitle: unknown) => {
  const normalizedTitle = normalizeRoleTitle(roleTitle);
  return normalizedTitle === 'superusuario'
    || normalizedTitle === 'superadmin'
    || normalizedTitle === 'superadministrador';
};

export const isBlockedIntranetRole = (
  role: string | number | null | undefined,
  roleTitle?: unknown,
) => {
  const roleId = normalizeRoleId(role);
  if (blockedIntranetRoleIds.has(roleId)) return true;

  const normalizedTitle = normalizeRoleTitle(roleTitle);
  return blockedIntranetRoleTitles.has(normalizedTitle);
};

export const canAccessIntranet = (
  role: string | number | null | undefined,
  level = 0,
  roleTitle?: unknown,
  email?: string | null,
) =>
  isSuperUserLevel(level) || isSuperUserRole(role) || isSuperUserTitle(roleTitle) || isSuperUserEmail(email) || (
    normalizeRoleId(role) > 0
    && Number(level) > 0
    && !isBlockedIntranetRole(role, roleTitle)
  );
