import { https } from "firebase-functions/v1";
import type { DocumentSnapshot, Firestore } from "firebase-admin/firestore";
import { dataConnect } from "../core/dataConnectCore.js";
import { isSuperUserContext } from "../core/permissions.js";
import { TEACHER_COORDINATOR_ROLE_ID, TEACHER_INVENTORY_ROLE_ID, TEACHER_ROLE_ID } from "../core/authCore.js";

export type InventoryAccess = { all: boolean; soloBienes: boolean; personalIds: number[]; uid: string; nombre: string };

export async function inventoryAccess(context: https.CallableContext): Promise<InventoryAccess> {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Inicia sesión.");
  const uid = context.auth.uid;
  if (isSuperUserContext(context)) return { all: true, soloBienes: false, personalIds: [], uid, nombre: String(context.auth.token.name ?? uid) };
  const { data } = await dataConnect.executeGraphql<{
    users: { rolId: number; blocked: boolean | null; username: string | null; nombre: string | null; apellidoPaterno: string | null; apellidoMaterno: string | null }[];
    personals: { id: number }[];
  }, { uid: string }>(`query InventoryActor($uid: String!) {
    users(where: { documentId: { eq: $uid } }, limit: 1) { rolId blocked username nombre apellidoPaterno apellidoMaterno }
    personals(where: { user: { documentId: { eq: $uid } } }, limit: 100) { id }
  }`, { variables: { uid } });
  const user = data.users[0];
  if (!user || user.blocked) throw new https.HttpsError("permission-denied", "Tu cuenta no está habilitada para realizar inventarios.");
  return { all: user.rolId !== TEACHER_ROLE_ID, soloBienes: [TEACHER_ROLE_ID, 6, TEACHER_COORDINATOR_ROLE_ID, TEACHER_INVENTORY_ROLE_ID].includes(user.rolId), personalIds: data.personals.map(p => p.id), uid,
    nombre: [user.nombre, user.apellidoPaterno, user.apellidoMaterno].filter(Boolean).join(" ") || user.username || uid };
}

export function canManageInventory(access: InventoryAccess, doc: DocumentSnapshot): boolean {
  if (access.all) return true;
  if (!doc.exists) return false;
  if (doc.ref.parent.id === "inventarioAmbientes") return (doc.get("responsablePersonalIds") ?? []).some((id: number) => access.personalIds.includes(id));
  if (doc.ref.parent.id === "inventarioDocentes") return access.personalIds.includes(doc.get("personalId"));
  return false; // Common inventories remain available to coordinators and inventaristas.
}

export function assertManageInventory(access: InventoryAccess, doc: DocumentSnapshot) {
  if (!canManageInventory(access, doc)) throw new https.HttpsError("permission-denied", "Solo puedes modificar tu inventario personal y los ambientes que tienes asignados.");
}

export function canViewInventory(access: InventoryAccess, doc: DocumentSnapshot): boolean {
  return canManageInventory(access, doc) || (doc.exists && doc.ref.parent.id === "inventarioComunes" &&
    (doc.get("personalIds") ?? []).some((id: number) => access.personalIds.includes(id)));
}

export function assertViewInventory(access: InventoryAccess, doc: DocumentSnapshot) {
  if (!canViewInventory(access, doc)) throw new https.HttpsError("permission-denied", "Solo puedes consultar tus inventarios y los ambientes que tienes asignados.");
}

export async function visibleInventories(db: Firestore, access: InventoryAccess) {
  const parents = await Promise.all(["inventarioAmbientes", "inventarioDocentes", "inventarioComunes"].map(collection => db.collection(collection).get()));
  return parents.flatMap(parent => parent.docs.filter(doc => canViewInventory(access, doc)));
}

export async function requireInventoryAdmin(context: https.CallableContext) {
  if ((await inventoryAccess(context)).soloBienes) throw new https.HttpsError("permission-denied", "Este rol administra sus bienes desde la vista Bienes.");
}
