import { FieldValue } from "firebase-admin/firestore";
import { https } from "firebase-functions/v1";
import { randomUUID } from "node:crypto";
import { hasPermission, requirePermission } from "../core/permissions.js";
import { assertManageInventory, canViewInventory, inventoryAccess } from "./access.js";
import { collections, firestoreInventarios, readId, readType } from "./handlers.js";
import { bienClave, recordTransfer, sessionData, sessionRef, transferItem } from "./movimientos.js";

export const getInventarioSesion = https.onCall(async (_data, context) => {
  const db = firestoreInventarios();
  if (!await hasPermission(context, "inventarios", "view")) await requirePermission(context, "settings", "view");
  return sessionData(await sessionRef(db).get());
});

export const setInventarioSesion = https.onCall(async (data, context) => {
  const db = firestoreInventarios();
  await requirePermission(context, "settings", "edit");
  const action = data?.accion;
  if (!["nuevo", "pausar", "reanudar"].includes(action)) throw new https.HttpsError("invalid-argument", "Selecciona una acción de inventario.");
  const request = db.collection("inventarioControles").doc(readId(data?.solicitudId));
  const actual = sessionRef(db);
  const newId = randomUUID();
  return db.runTransaction(async tx => {
    const [saved, current] = await tx.getAll(request, actual);
    if (saved.exists) {
      if (saved.get("usuarioId") !== context.auth!.uid || saved.get("accion") !== action) throw new https.HttpsError("already-exists", "La solicitud ya fue utilizada.");
      return saved.get("resultado");
    }
    if (String(data?.campaniaId ?? "") !== String(current.get("campaniaId") ?? "")) throw new https.HttpsError("failed-precondition", "La campaña cambió. Actualiza la configuración.");
    if (action !== "nuevo" && !current.get("campaniaId")) throw new https.HttpsError("failed-precondition", "Primero comienza un nuevo inventario.");
    const fecha = FieldValue.serverTimestamp();
    const numero = Number(current.get("numero") ?? 0) + (action === "nuevo" ? 1 : 0);
    const id = action === "nuevo" ? newId : current.get("campaniaId");
    const activa = action !== "pausar";
    const inicio = action === "nuevo" ? new Date().toISOString() : current.get("inicio")?.toDate().toISOString() ?? null;
    const resultado = { id, activa, numero, inicio };
    tx.set(actual, { campaniaId: id, activa, numero, ...(action === "nuevo" ? { inicio: fecha } : {}), actualizadoEn: fecha, usuarioId: context.auth!.uid }, { merge: true });
    if (action === "nuevo" && current.get("campaniaId")) tx.set(db.collection("inventarioCampanias").doc(current.get("campaniaId")), { activa: false, finalizadaEn: fecha }, { merge: true });
    tx.set(db.collection("inventarioCampanias").doc(id), { numero, activa, ...(action === "nuevo" ? { inicio: fecha } : {}), actualizadoEn: fecha }, { merge: true });
    tx.create(request, { accion: action, usuarioId: context.auth!.uid, fecha, resultado });
    return resultado;
  });
});

export const scanInventarioBien = https.onCall(async (data, context) => {
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "edit");
  const access = await inventoryAccess(context);
  const codigo = String(data?.codigo ?? "").trim();
  if (!/^\d{6}$/.test(codigo)) throw new https.HttpsError("invalid-argument", "Escanea un código interno de seis dígitos.");
  const campaign = readId(data?.campaniaId);
  const tipo = readType(data?.asignacion?.tipo), id = readId(data?.asignacion?.inventarioId);
  const destino = db.collection(collections[tipo]).doc(id);
  const operation = db.collection("inventarioLecturas").doc(readId(data?.solicitudId));
  const codeRef = db.collection("inventarioCodigos").doc(codigo);
  const collisionId = randomUUID();
  return db.runTransaction(async tx => {
    const [session, op, parent] = await tx.getAll(sessionRef(db), operation, destino, codeRef);
    if (op.exists) {
      if (op.get("usuarioId") !== access.uid || op.get("codigo") !== codigo || op.get("destino") !== destino.path || op.get("campaniaId") !== campaign) throw new https.HttpsError("already-exists", "La solicitud ya fue utilizada.");
      return op.get("resultado") ?? { encontrado: true, descripcion: "Bien registrado", transferido: false };
    }
    if (!session.get("activa") || session.get("campaniaId") !== campaign) throw new https.HttpsError("failed-precondition", "El inventario está pausado o cambió. Actualiza la lista.");
    if (!parent.exists) throw new https.HttpsError("not-found", "El inventario seleccionado ya no existe.");
    assertManageInventory(access, parent);
    const matches = await tx.get(db.collectionGroup("bienes").where("codigoInterno", "==", codigo));
    const bienes = matches.docs.filter(doc => /^inventario(Ambientes|Docentes|Comunes)\/[^/]+\/bienes\/[^/]+$/.test(doc.ref.path));
    if (!bienes.length) return { encontrado: false, codigo };
    if (bienes.length !== 1) throw new https.HttpsError("failed-precondition", "Hay más de un bien con este código. Corrige el código duplicado antes de escanear.");
    const bien = bienes[0], origen = await tx.get(bien.ref.parent.parent!);
    if (!origen.exists) throw new https.HttpsError("failed-precondition", "El inventario de origen ya no existe.");
    assertManageInventory(access, origen);
    const mover = origen.ref.path !== destino.path;
    const destinoBien = destino.collection("bienes").doc(bien.id);
    const colision = mover ? await tx.get(destinoBien) : null;
    const target = colision?.exists ? destino.collection("bienes").doc(collisionId) : destinoBien;
    const fecha = FieldValue.serverTimestamp();
    const values = { inventarioCampaniaId: campaign, verificadoEn: fecha, verificadoPor: access.uid, actualizadoEn: fecha,
      trazabilidadId: bienClave(bien), ambienteId: tipo === "ambiente" ? id : "" };
    if (mover) {
      tx.create(target, { ...bien.data(), ...values }); tx.delete(bien.ref);
      recordTransfer(db, tx, access, [transferItem(bien)], origen, parent, "escaneo", campaign);
      tx.update(origen.ref, { actualizadoEn: fecha });
    } else tx.update(bien.ref, values);
    tx.update(destino, { actualizadoEn: fecha });
    tx.set(codeRef, { actualizadoEn: fecha });
    const resultado = { encontrado: true, descripcion: String(bien.get("denominacion")), codigo, transferido: mover };
    tx.create(operation, { usuarioId: access.uid, codigo, destino: destino.path, campaniaId: campaign, fecha, resultado });
    return resultado;
  });
});

export const quitarInventarioBien = https.onCall(async (data, context) => {
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "edit");
  const access = await inventoryAccess(context);
  const origen = db.collection(collections[readType(data?.tipo)]).doc(readId(data?.inventarioId));
  const source = origen.collection("bienes").doc(readId(data?.id));
  const operation = db.collection("inventarioRetiros").doc(readId(data?.solicitudId));
  const collisionId = randomUUID();
  return db.runTransaction(async tx => {
    const [op, parent, bien, ambientes] = await Promise.all([tx.get(operation), tx.get(origen), tx.get(source), tx.get(db.collection(collections.ambiente))]);
    if (op.exists) {
      if (op.get("usuarioId") !== access.uid || op.get("origen") !== source.path) throw new https.HttpsError("already-exists", "La solicitud ya fue utilizada.");
      return { retirado: true };
    }
    if (!parent.exists || !bien.exists) throw new https.HttpsError("not-found", "El bien ya no se encuentra en este inventario.");
    assertManageInventory(access, parent);
    const patios = ambientes.docs.filter(d => String(d.get("nombre") ?? "").trim().toLowerCase() === "patio principal");
    if (patios.length !== 1) throw new https.HttpsError("failed-precondition", "No se pudo identificar Patio Principal.");
    const patio = patios[0];
    if (patio.id === origen.id && origen.parent.id === collections.ambiente) throw new https.HttpsError("failed-precondition", "El bien ya está en Patio Principal.");
    const target = patio.ref.collection("bienes").doc(bien.id), existing = await tx.get(target);
    const destino = existing.exists ? patio.ref.collection("bienes").doc(collisionId) : target;
    const fecha = FieldValue.serverTimestamp();
    tx.create(destino, { ...bien.data(), trazabilidadId: bienClave(bien), ambienteId: patio.id, actualizadoEn: fecha }); tx.delete(source);
    tx.update(origen, { actualizadoEn: fecha }); tx.update(patio.ref, { actualizadoEn: fecha });
    recordTransfer(db, tx, access, [transferItem(bien)], parent, patio, "retiro-a-patio");
    tx.create(operation, { usuarioId: access.uid, origen: source.path, fecha });
    return { retirado: true };
  });
});

export const listInventarioTransferencias = https.onCall(async (data, context) => {
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  const clave = String(data?.clave ?? "");
  if (!/^inventario(Ambientes|Docentes|Comunes)\/[a-z0-9-]+\/bienes\/[a-z0-9-]+$/.test(clave)) throw new https.HttpsError("invalid-argument", "Selecciona un bien.");
  const access = await inventoryAccess(context);
  if (!access.all) {
    // A good retains its original trace after transfers. Its current owner and
    // the owner of that original inventory can consult the movement history.
    const original = await db.doc(clave).parent.parent!.get();
    if (!canViewInventory(access, original)) {
      const matches = await db.collectionGroup("bienes").where("trazabilidadId", "==", clave).get();
      const parents = [...new Set(matches.docs.filter(doc => /^inventario(Ambientes|Docentes|Comunes)\//.test(doc.ref.path)).map(doc => doc.ref.parent.parent!.path))];
      const current = parents.length ? await db.getAll(...parents.map(path => db.doc(path))) : [];
      if (!current.some(doc => canViewInventory(access, doc))) throw new https.HttpsError("permission-denied", "Solo puedes consultar el historial de tus inventarios.");
    }
  }
  const query = db.collection("inventarioTransferencias").where("bienClaves", "array-contains", clave).orderBy("fecha", "desc");
  const cursorId = data?.despuesDe;
  if (cursorId != null && (typeof cursorId !== "string" || !/^[A-Za-z0-9-]{1,120}$/.test(cursorId))) throw new https.HttpsError("invalid-argument", "Cursor de historial inválido.");
  const cursor = cursorId ? await db.collection("inventarioTransferencias").doc(cursorId).get() : null;
  if (cursor && (!cursor.exists || !cursor.get("bienClaves").includes(clave))) throw new https.HttpsError("invalid-argument", "Cursor de historial inválido.");
  const result = await (cursor ? query.startAfter(cursor) : query).limit(51).get();
  return { transferencias: result.docs.slice(0, 50).map(doc => ({ ...doc.data(), id: doc.id, fecha: doc.get("fecha")?.toDate().toISOString() ?? null })),
    siguiente: result.size > 50 ? result.docs[49].id : null };
});
