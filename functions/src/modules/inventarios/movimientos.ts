import { FieldValue, type DocumentSnapshot, type DocumentReference, type Firestore, type Transaction } from "firebase-admin/firestore";
import type { InventoryAccess } from "./access.js";

export const bienClave = (doc: DocumentSnapshot) => String(doc.get("trazabilidadId") || doc.ref.path);
export function recordTransfer(db: Firestore, transaction: Transaction, access: InventoryAccess,
  bienes: { clave: string; id: string; codigoInterno: string; denominacion: string }[],
  origen: DocumentSnapshot | null, destino: DocumentSnapshot | null, motivo: string, campaniaId: string | null = null,
  ref: DocumentReference = db.collection("inventarioTransferencias").doc()) {
  const owner = (doc: DocumentSnapshot | null) => doc ? { ruta: doc.ref.path, nombre: String(doc.get("nombre") ?? ""), tipo: doc.ref.parent.id } : null;
  transaction.create(ref, { bienes, bienClaves: bienes.map(b => b.clave), salida: owner(origen), entrada: owner(destino), motivo, campaniaId,
    usuarioId: access.uid, usuario: access.nombre, fecha: FieldValue.serverTimestamp() });
}

export const transferItem = (doc: DocumentSnapshot) => ({ clave: bienClave(doc), id: doc.id,
  codigoInterno: String(doc.get("codigoInterno") ?? ""), denominacion: String(doc.get("denominacion") ?? "") });

export const sessionRef = (db: Firestore) => db.collection("inventarioConfiguracion").doc("actual");
export function sessionData(doc: DocumentSnapshot) {
  return { id: String(doc.get("campaniaId") ?? ""), activa: doc.get("activa") === true,
    numero: Number(doc.get("numero") ?? 0), inicio: doc.get("inicio")?.toDate().toISOString() ?? null };
}
