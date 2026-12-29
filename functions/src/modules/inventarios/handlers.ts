import { FieldPath, FieldValue, getFirestore, type Firestore, type QueryDocumentSnapshot, type Transaction } from "firebase-admin/firestore";
import { https } from "firebase-functions/v1";
import { requirePermission } from "../core/permissions.js";
import { randomUUID } from "node:crypto";
import { dataConnect } from "../core/dataConnectCore.js";
import { assertManageInventory, assertViewInventory, canManageInventory, canViewInventory, inventoryAccess, requireInventoryAdmin, visibleInventories, type InventoryAccess } from "./access.js";
import { bienClave, recordTransfer, sessionRef, transferItem } from "./movimientos.js";
import { deleteInventarioImageFiles, prepareInventarioImages, type ImagenBien } from "./imagenes.js";

export const collections = { ambiente: "inventarioAmbientes", docente: "inventarioDocentes", comun: "inventarioComunes" } as const;
const pageSize = 100;
function readPageSize(value: unknown = pageSize) {
  if (typeof value === "number" && [15, 30, 50, 100].includes(value)) return value;
  throw new https.HttpsError("invalid-argument", "Selecciona una cantidad de 15, 30, 50 o 100 bienes por página.");
}
const longTextFields = { observacion: 1200, miniatura: 128_000 };
const textFields = {
  denominacion: 160, marca: 100, modelo: 100, tipo: 100, color: 100,
  serie: 100, dimensiones: 100, situacion: 100,
} as const;
const bienListFields = [...Object.keys(textFields), "codigoInterno", "codigoPatrimonial", "codigoSaa", "cantidad", "estado", "observacion", "ambienteId", "trazabilidadId", "inventarioCampaniaId", "imagenesCount"];

export function firestoreInventarios() {
  const host = process.env.FIRESTORE_EMULATOR_HOST ?? "";
  const emulador = process.env.FUNCTIONS_EMULATOR === "true";
  if ((emulador && !/^(127\.0\.0\.1|localhost):\d+$/.test(host)) || (!emulador && host)) {
    throw new https.HttpsError("failed-precondition", "La configuración de conexión de Inventarios es inválida.");
  }
  return getFirestore();
}

export function readType(value: unknown): keyof typeof collections {
  if (value === "ambiente" || value === "docente" || value === "comun") return value;
  throw new https.HttpsError("invalid-argument", "Selecciona un tipo de inventario válido.");
}

export function readId(value: unknown) {
  if (typeof value === "string" && /^[a-z0-9-]{1,120}$/.test(value)) return value;
  throw new https.HttpsError("invalid-argument", "El identificador del inventario o bien es inválido.");
}

function readText(value: unknown, label: string, max: number) {
  if (typeof value !== "string" || value.trim().length > max) {
    throw new https.HttpsError("invalid-argument", `Revisa el campo «${label}».`);
  }
  return value.trim();
}

export function readFields(value: Record<string, unknown> | undefined, tipo: keyof typeof collections, crear: boolean) {
  if (!value) throw new https.HttpsError("invalid-argument", "Completa la ficha del bien.");
  const fields = Object.fromEntries(Object.entries(textFields)
    .map(([key, max]) => [key, readText(value[key], key === "denominacion" ? "descripción" : key, max)])) as Record<keyof typeof textFields, string>;
  if (!fields.denominacion) throw new https.HttpsError("invalid-argument", "Ingresa una descripción.");

  const codigoInterno = readText(value.codigoInterno, "código interno", 6);
  const codigoPatrimonial = readText(value.codigoPatrimonial, "código patrimonial", 100);
  if (codigoInterno && !/^\d{6}$/.test(codigoInterno)) {
    throw new https.HttpsError("invalid-argument", "Si se consigna, el código interno debe tener 6 dígitos.");
  }
  if (codigoPatrimonial && !/^[A-Za-z0-9]+(?:-[1-9]\d*)?$/.test(codigoPatrimonial)) {
    throw new https.HttpsError("invalid-argument", "El código patrimonial admite letras, números y un sufijo como -1.");
  }
  const cantidad = value.cantidad === undefined ? (crear ? "1" : undefined) : readText(value.cantidad, "Cant.", 40);

  const estado = readText(value.estado, "estado de conservación", 20);
  if (!["Nuevo", "Bueno", "Regular", "Malo", "Perdido", "Baja"].includes(estado)) {
    throw new https.HttpsError("invalid-argument", "Selecciona un estado de conservación.");
  }

  const miniatura = readText(value.miniatura, "miniatura", longTextFields.miniatura);
  if (miniatura && !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(miniatura)) {
    throw new https.HttpsError("invalid-argument", "Selecciona una miniatura JPG válida.");
  }

  return {
    ...fields, codigoInterno, codigoPatrimonial, estado, miniatura,
    ...(value.codigoSaa === undefined ? {} : { codigoSaa: readText(value.codigoSaa, "Cod. Saa", 100) }),
    ...(cantidad === undefined ? {} : { cantidad: crear && cantidad === "" ? "1" : cantidad }),
    observacion: readText(value.observacion, "observación", longTextFields.observacion),
    ambienteId: value.ambienteId === "" && tipo !== "ambiente" ? "" : readId(value.ambienteId),
  };
}

export const listInventarioCatalogo = https.onCall(async (_data, context) => {
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  const access = await inventoryAccess(context);
  await asegurarInventariosPersonales(db, access.personalIds);
  const [ambientes, docentes, comunes] = await Promise.all([
    db.collection(collections.ambiente).orderBy("orden").get(),
    db.collection(collections.docente).orderBy("nombre").get(),
    db.collection(collections.comun).orderBy("nombre").get(),
  ]);
  return {
    acceso: { general: access.all, soloBienes: access.soloBienes, inventarios: [...ambientes.docs, ...docentes.docs, ...comunes.docs]
      .filter(doc => canManageInventory(access, doc)).map(doc => ({ tipo: doc.ref.parent.id === collections.ambiente ? "ambiente" : doc.ref.parent.id === collections.docente ? "docente" : "comun", inventarioId: doc.id })) },
    ambientes: ambientes.docs.filter(doc => canViewInventory(access, doc)).map(doc => ({ ...doc.data(), id: doc.id })),
    docentes: docentes.docs.filter(doc => canViewInventory(access, doc)).map(doc => ({ ...doc.data(), id: doc.id })),
    comunes: comunes.docs.filter(doc => canViewInventory(access, doc)).map(doc => ({ ...doc.data(), id: doc.id })),
  };
});

type PersonalComun = { personalId: number; nombre: string; nickName: string };

async function personalParaInventarios(ids?: number[]): Promise<PersonalComun[]> {
  const response = await dataConnect.executeGraphql<{
    personals: Array<{ id: number; displayName?: string | null; memo?: string | null; user?: {
      username?: string | null; nombre?: string | null;
      apellidoPaterno?: string | null; apellidoMaterno?: string | null;
    } | null }>;
  }, { ids?: number[] }>(ids ? `query PersonalInventarioComun($ids: [Int!]!) {
    personals(where: { id: { in: $ids } }, limit: 100) {
      id displayName memo user { username nombre apellidoPaterno apellidoMaterno }
    }
  }` : `query PersonalInventarios {
    personals(limit: 1000) {
      id displayName memo user { username nombre apellidoPaterno apellidoMaterno }
    }
  }`, { variables: ids ? { ids } : {} });
  return response.data.personals.filter(person => person.memo !== "__PERSONAL_DELETED__").map(person => ({
    personalId: person.id,
    nombre: [person.user?.nombre, person.user?.apellidoPaterno, person.user?.apellidoMaterno].filter(Boolean).join(" ").trim()
      || person.displayName?.trim() || person.user?.username?.trim() || "",
    nickName: [person.user?.nombre?.trim().split(/\s+/)[0], person.user?.apellidoPaterno?.trim()].filter(Boolean).join(" "),
  })).filter(person => person.nombre).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

async function responsablesPersonalIds(nombres: string[]) {
  if (!nombres.length) return [];
  const normalizar = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLocaleLowerCase("es-PE");
  const seleccionados = new Set(nombres.map(normalizar));
  return (await personalParaInventarios()).filter(person => seleccionados.has(normalizar(person.nombre))).map(person => person.personalId);
}

async function asegurarInventariosPersonales(db: Firestore, ids: number[]) {
  if (!ids.length) return;
  const personal = await personalParaInventarios(ids);
  if (!personal.length) return;
  await db.runTransaction(async transaction => {
    const docentes = db.collection(collections.docente);
    const [ambientes, existentes, reservados] = await Promise.all([
      transaction.get(db.collection(collections.ambiente)),
      Promise.all(personal.map(person => transaction.get(docentes.where("personalId", "==", person.personalId).limit(1)))),
      transaction.getAll(...personal.map(person => docentes.doc(`personal-${person.personalId}`))),
    ]);
    personal.forEach((person, index) => {
      if (!existentes[index].empty) return;
      if (reservados[index].exists) throw new https.HttpsError("failed-precondition", "Revisa la vinculación del inventario personal antes de continuar.");
      const ambienteIds = ambientes.docs.filter(doc => (doc.get("responsablePersonalIds") ?? []).includes(person.personalId)).map(doc => doc.id);
      const fecha = FieldValue.serverTimestamp();
      transaction.create(reservados[index].ref, { personalId: person.personalId, nombre: person.nombre, ambienteIds, creadoEn: fecha, actualizadoEn: fecha });
    });
  });
}

export const listInventarioPersonal = https.onCall(async (_data, context) => {
  firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  const access = await inventoryAccess(context);
  return { personal: access.all ? await personalParaInventarios() : access.personalIds.length ? await personalParaInventarios(access.personalIds) : [] };
});

export const createInventarioComun = https.onCall(async (data, context) => {
  await requireInventoryAdmin(context);
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  await requirePermission(context, "inventarios", "create");
  return guardarComun(db, data?.personalIds, undefined, data?.nombre);
});

async function guardarComun(db: Firestore, value: unknown = [], id?: string, nombreValue?: unknown) {
  if (!Array.isArray(value) || value.length > 100 ||
    value.some((id: unknown) => typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) ||
    new Set(value).size !== value.length) {
    throw new https.HttpsError("invalid-argument", "Selecciona hasta 100 integrantes distintos de Personal o deja los docentes sin asignar.");
  }
  const personalIds: number[] = value;
  const personal = personalIds.length ? await personalParaInventarios(personalIds) : [];
  const integrantes = personalIds.map(personalId => {
    const person = personal.find(row => row.personalId === personalId);
    if (!person) throw new https.HttpsError("not-found", "Alguno de los integrantes ya no existe en Personal.");
    return person;
  });
  const nombre = nombreValue === undefined ? integrantes.map(person => person.nickName || person.nombre).join(" - ")
    : readText(nombreValue, "nombre del común", 160);
  if (!nombre) throw new https.HttpsError("invalid-argument", "Ingresa el nombre del común.");
  const ref = db.collection(collections.comun).doc(id ?? `comun-${randomUUID().replace(/-/g, "")}`);
  const clave = (ids: number[]) => [...ids].sort((a, b) => a - b).join(",");
  const secuencia = db.collection("inventarioSecuencias").doc("comunes");
  const guardado = await db.runTransaction(async transaction => {
    // Serialize membership changes, including concurrent creations and deletions.
    const [comunes] = await Promise.all([
      transaction.get(db.collection(collections.comun)), transaction.get(secuencia),
    ]);
    if (id && !comunes.docs.some(doc => doc.id === id)) throw new https.HttpsError("not-found", "El inventario común ya no existe.");
    // Unassigned lockers are independent inventories even though all have an empty member list.
    const duplicado = personalIds.length ? comunes.docs.find(doc => clave(doc.get("personalIds") ?? []) === clave(personalIds) && doc.id !== id) : undefined;
    if (duplicado) {
      if (id || (nombreValue !== undefined && duplicado.get("nombre") !== nombre)) throw new https.HttpsError("already-exists", "Ya existe un común con estos integrantes.");
      return duplicado.id;
    }
    const fecha = FieldValue.serverTimestamp();
    const fields = { nombre, personalIds, integrantes, actualizadoEn: fecha };
    if (id) transaction.update(ref, fields); // Keep the ID, goods and links when members change.
    else transaction.create(ref, { ...fields, creadoEn: fecha });
    transaction.set(secuencia, { actualizadoEn: fecha });
    return ref.id;
  });
  return { id: guardado };
}

export const getInventarioBien = https.onCall(async (data, context) => {
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  const access = await inventoryAccess(context);
  const codigo = String(data?.codigo ?? "").trim();
  if (!/^\d{6}$/.test(codigo)) throw new https.HttpsError("invalid-argument", "Selecciona un código interno de seis dígitos.");
  const matches = await db.collectionGroup("bienes").where("codigoInterno", "==", codigo).select(...bienListFields).get();
  const goods = matches.docs.filter(doc => bienInventoryPath(doc.ref.path));
  if (!goods.length) throw new https.HttpsError("not-found", "El bien ya no existe o su código cambió. Vuelve a escanearlo.");
  if (goods.length !== 1) throw new https.HttpsError("failed-precondition", "Hay más de un bien con este código. Revisa los códigos duplicados.");
  const bien = goods[0];
  const parent = await bien.ref.parent.parent!.get();
  assertViewInventory(access, parent);
  return { ...bien.data(), miniatura: "", id: bien.id, ruta: bien.ref.path, inventarioNombre: String(parent.get("nombre") ?? ""), ...bienInventoryPath(bien.ref.path)! };
});

export const listInventarioBienes = https.onCall(async (data, context) => {
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  const access = await inventoryAccess(context);
  if (data?.general === true) return listBienesInstitucionales(db, data, access);
  const inventario = db.collection(collections[readType(data?.tipo)]).doc(readId(data?.inventarioId));
  const bienes = inventario.collection("bienes");
  const parent = await inventario.get();
  if (!parent.exists) throw new https.HttpsError("not-found", "El inventario seleccionado no existe.");
  assertViewInventory(access, parent);
  const cursor = data?.despuesDe ? await bienes.doc(readId(data.despuesDe)).get() : null;
  if (cursor && !cursor.exists) throw new https.HttpsError("not-found", "La lista cambió. Vuelve a cargarla.");

  const consulta = bienes.orderBy("denominacion");
  const limite = data?.resumen === true ? 20 : readPageSize(data?.pageSize);
  const ordenados = data?.resumen === true ? consulta.select("denominacion", "codigoInterno", "codigoSaa") : consulta.select(...bienListFields);
  const [pagina, conteo] = await Promise.all([
    (cursor ? ordenados.startAfter(cursor) : ordenados).limit(limite + 1).get(),
    data?.incluirTotal === false || data?.resumen === true ? undefined : consulta.count().get(),
  ]);
  return {
    ...(conteo ? { total: conteo.data().count } : {}),
    bienes: pagina.docs.slice(0, limite).map(doc => {
      const { creadoEn, actualizadoEn, ...bien } = doc.data();
      return { ...bien, ...(data?.resumen === true ? {} : { miniatura: "" }), id: doc.id };
    }),
    siguiente: pagina.size > limite ? pagina.docs[limite - 1].id : null,
  };
});

function bienInventoryPath(path: unknown): { tipoInventario: keyof typeof collections; inventarioId: string } | null {
  const match = typeof path === "string"
    ? /^(inventarioAmbientes|inventarioDocentes|inventarioComunes)\/([a-z0-9-]{1,120})\/bienes\/([a-z0-9-]{1,120})$/.exec(path)
    : null;
  return match ? { tipoInventario: match[1] === collections.ambiente ? "ambiente" : match[1] === collections.docente ? "docente" : "comun", inventarioId: match[2] } : null;
}

async function listBienesInstitucionales(db: Firestore, data: Record<string, unknown>, access: InventoryAccess) {
  const limite = readPageSize(data.pageSize);
  if (data.inventarios != null && (!Array.isArray(data.inventarios) || data.inventarios.length > 500)) {
    throw new https.HttpsError("invalid-argument", "Selecciona ambientes o docentes válidos.");
  }
  const valores = Array.isArray(data.inventarios) ? data.inventarios
    : data.tipo != null || data.inventarioId != null ? [data] : [];
  const rutas = new Set(valores.map((value: Record<string, unknown> | null) =>
    `${collections[readType(value?.tipo)]}/${readId(value?.inventarioId)}`));
  if (!access.all) {
    const permitidos = new Set((await visibleInventories(db, access)).map(doc => doc.ref.path));
    if ([...rutas].some(path => !permitidos.has(path))) throw new https.HttpsError("permission-denied", "Solo puedes consultar tus inventarios y los ambientes que tienes asignados.");
    if (!rutas.size) permitidos.forEach(path => rutas.add(path));
    if (!rutas.size) return { bienes: [], siguiente: null, ...(data.incluirTotal === false ? {} : { total: 0 }) };
  }
  const inventarios = [...rutas].sort((a, b) => `${a}/` < `${b}/` ? -1 : `${a}/` > `${b}/` ? 1 : 0)
    .map(path => db.doc(path));
  const rutaCursor = data.despuesDe;
  if (rutaCursor != null) {
    const origen = bienInventoryPath(rutaCursor);
    if (!origen || (rutas.size && !rutas.has(`${collections[origen.tipoInventario]}/${origen.inventarioId}`))) {
      throw new https.HttpsError("invalid-argument", "El cursor no corresponde al inventario seleccionado.");
    }
  }
  const cursor = rutaCursor ? await db.doc(rutaCursor as string).get() : null;
  if (cursor && !cursor.exists) throw new https.HttpsError("not-found", "La lista cambió. Vuelve a cargarla.");
  const encontrados: QueryDocumentSnapshot[] = [];
  if (inventarios.length) {
    const inicio = cursor ? inventarios.findIndex(ref => ref.path === cursor.ref.parent.parent?.path) : 0;
    for (const inventario of inventarios.slice(inicio)) {
      if (!(await inventario.get()).exists) throw new https.HttpsError("not-found", "El inventario seleccionado no existe.");
      const consulta = inventario.collection("bienes").orderBy(FieldPath.documentId()).select(...bienListFields);
      const mismoInventario = cursor?.ref.parent.parent?.path === inventario.path;
      const pagina = await (cursor && mismoInventario ? consulta.startAfter(cursor) : consulta)
        .limit(limite + 1 - encontrados.length).get();
      encontrados.push(...pagina.docs);
      if (encontrados.length > limite) break;
    }
  } else {
    const consulta = db.collectionGroup("bienes").orderBy(FieldPath.documentId()).select(...bienListFields);
    let despues = cursor;
    while (encontrados.length <= limite) {
      const cantidad = limite + 1 - encontrados.length;
      const pagina = await (despues ? consulta.startAfter(despues) : consulta).limit(cantidad).get();
      if (pagina.empty) break;
      encontrados.push(...pagina.docs.filter(doc => bienInventoryPath(doc.ref.path)));
      if (pagina.size < cantidad) break;
      despues = pagina.docs[pagina.size - 1];
    }
  }
  let total: number | undefined;
  if (data.incluirTotal !== false) {
    if (inventarios.length) {
      const conteos = await Promise.all(inventarios.map(ref => ref.collection("bienes").count().get()));
      total = conteos.reduce((sum, conteo) => sum + conteo.data().count, 0);
    } else {
      // Count only institutional paths, without downloading images or full records.
      const referencias = await db.collectionGroup("bienes").select(FieldPath.documentId()).get();
      total = referencias.docs.filter(doc => bienInventoryPath(doc.ref.path)).length;
    }
  }
  return {
    ...(total === undefined ? {} : { total }),
    bienes: encontrados.slice(0, limite).map(doc => {
      const { creadoEn, actualizadoEn, ...bien } = doc.data();
      return { ...bien, miniatura: "", id: doc.id, ruta: doc.ref.path, ...bienInventoryPath(doc.ref.path)! };
    }),
    siguiente: encontrados.length > limite ? encontrados[limite - 1].ref.path : null,
  };
}

export const saveInventarioBien = https.onCall(async (data, context) => {
  const db = firestoreInventarios();
  const tipo = readType(data?.tipo);
  const editar = data?.editar === true;
  await requirePermission(context, "inventarios", "view");
  await requirePermission(context, "inventarios", editar ? "edit" : "create");
  const access = await inventoryAccess(context);
  const escaneo = data?.escaneo == null ? null : { campaniaId: readId(data.escaneo.campaniaId), solicitudId: readId(data.escaneo.solicitudId) };
  if (escaneo && editar) throw new https.HttpsError("invalid-argument", "La ficha de escaneo registra únicamente bienes nuevos.");

  const asignacion = data?.asignacion == null ? null : {
    tipo: readType(data.asignacion.tipo), inventarioId: readId(data.asignacion.inventarioId),
  };
  const tipoDestino = asignacion?.tipo ?? tipo;
  const bien = readFields(asignacion ? {
    ...data?.bien, ambienteId: tipoDestino === "ambiente" ? asignacion.inventarioId : "",
  } : data?.bien, tipoDestino, !editar);
  if (escaneo && !bien.codigoInterno) throw new https.HttpsError("invalid-argument", "La lectura debe incluir un código interno de seis dígitos.");
  const id = readId(data?.id);
  const inventarios = db.collection(collections[tipo]);
  const inventario = inventarios.doc(readId(data?.inventarioId));
  const ambiente = bien.ambienteId ? db.collection(collections.ambiente).doc(bien.ambienteId) : null;
  const destino = asignacion ? db.collection(collections[tipoDestino]).doc(asignacion.inventarioId)
    : tipo === "ambiente" ? ambiente! : inventario;
  const origenBien = inventario.collection("bienes").doc(id);
  const destinoBien = destino.collection("bienes").doc(id);
  const mover = origenBien.path !== destinoBien.path;
  let imagePlan: Awaited<ReturnType<typeof prepareInventarioImages>> | undefined;
  if (data?.imagenes !== undefined) {
    const [original, target, parent, destinationParent] = await db.getAll(origenBien, destinoBien, inventario, destino);
    if (!parent.exists || !destinationParent.exists) throw new https.HttpsError("not-found", "El inventario de asignación ya no existe.");
    assertManageInventory(access, parent); assertManageInventory(access, destinationParent);
    if (editar && !original.exists && !target.exists) throw new https.HttpsError("not-found", "El bien ya no existe.");
    if ((!editar && original.exists && mover && !target.exists) || (mover && original.exists && target.exists) ||
      (!editar && target.exists && target.get("imagenesVersion") !== data.imagenes?.solicitudId)) {
      throw new https.HttpsError("already-exists", "Este bien ya existe. Vuelve a abrir su ficha para modificar las imágenes.");
    }
    imagePlan = await prepareInventarioImages(data.imagenes, original.exists ? original : target, destinoBien.path);
  }

  const imagesApplied = await db.runTransaction(async transaction => {
    const padres = new Map([inventario, destino, ...(ambiente ? [ambiente] : [])].map(ref => [ref.path, ref]));
    const [origenDoc, ...inventarioDocs] = await transaction.getAll(origenBien, ...padres.values());
    if (inventarioDocs.some(doc => !doc.exists)) {
      throw new https.HttpsError("not-found", "Verifica que el inventario y la asignación existan.");
    }
    const parentMap = new Map(inventarioDocs.map(doc => [doc.ref.path, doc]));
    assertManageInventory(access, parentMap.get(inventario.path)!);
    assertManageInventory(access, parentMap.get(destino.path)!);

    const destinoDoc = mover ? await transaction.get(destinoBien) : origenDoc;
    if (imagePlan && String((origenDoc.exists ? origenDoc : destinoDoc).get("imagenesVersion") ?? "") !== imagePlan.versionAnterior) {
      throw new https.HttpsError("failed-precondition", "Las imágenes cambiaron durante el guardado. Vuelve a abrir la ficha.");
    }
    const lecturaRef = escaneo ? db.collection("inventarioLecturas").doc(escaneo.solicitudId) : null;
    const lectura = lecturaRef ? await transaction.get(lecturaRef) : null;
    if (lectura?.exists) {
      if (lectura.get("usuarioId") !== access.uid || lectura.get("codigo") !== bien.codigoInterno || lectura.get("destino") !== destino.path || lectura.get("campaniaId") !== escaneo!.campaniaId) throw new https.HttpsError("already-exists", "La solicitud ya fue utilizada.");
      return false;
    }
    const sesion = escaneo ? await transaction.get(sessionRef(db)) : null;
    if (escaneo && (!sesion?.get("activa") || sesion.get("campaniaId") !== escaneo.campaniaId)) throw new https.HttpsError("failed-precondition", "El inventario está pausado o cambió. Vuelve a abrir el escáner.");
    const codigo = String(bien.codigoInterno ?? "");
    const registry = codigo ? db.collection("inventarioCodigos").doc(codigo) : null;
    if (registry) {
      await transaction.get(registry);
      const matches = await transaction.get(db.collectionGroup("bienes").where("codigoInterno", "==", codigo));
      if (matches.docs.some(doc => bienInventoryPath(doc.ref.path) && doc.ref.path !== origenBien.path && doc.ref.path !== destinoBien.path)) throw new https.HttpsError("already-exists", "Ese código interno ya pertenece a otro bien.");
    }
    if ((!editar || mover) && destinoDoc.exists) {
      // A repeated create or move after the response was lost is safe.
      if ((!editar || !origenDoc.exists) && Object.entries(bien).every(([key, value]) => destinoDoc.get(key) === value)) {
        if (imagePlan && destinoDoc.get("imagenesVersion") !== imagePlan.version) throw new https.HttpsError("already-exists", "El bien ya existe con otras imágenes.");
        return false;
      }
      throw new https.HttpsError("already-exists", "El bien ya existe en el inventario de destino.");
    }
    if (editar && !origenDoc.exists) throw new https.HttpsError("not-found", "El bien ya no está en este inventario.");

    const actualizadoEn = FieldValue.serverTimestamp();
    if (registry) transaction.set(registry, { actualizadoEn });
    const clave = origenDoc.exists ? bienClave(origenDoc) : destinoBien.path;
    const verificacion = escaneo ? { inventarioCampaniaId: escaneo.campaniaId, verificadoEn: actualizadoEn, verificadoPor: access.uid } : {};
    const imagenes = imagePlan ? { imagenes: imagePlan.imagenes, imagenesCount: imagePlan.imagenes.length, imagenesVersion: imagePlan.version, miniatura: "" }
      : editar ? { miniatura: origenDoc.get("miniatura") ?? "" } : {};
    if (editar && !mover) {
      transaction.update(origenBien, { ...bien, ...imagenes, actualizadoEn });
      transaction.update(inventario, { actualizadoEn });
      return true;
    }
    transaction.create(destinoBien, { ...(editar ? origenDoc.data() : {}), ...bien, ...imagenes, ...verificacion, trazabilidadId: clave, creadoEn: origenDoc.get("creadoEn") ?? actualizadoEn, actualizadoEn });
    recordTransfer(db, transaction, access, [{ clave, id, codigoInterno: codigo, denominacion: String(bien.denominacion) }],
      editar ? parentMap.get(inventario.path)! : null, parentMap.get(destino.path)!, editar ? "reasignacion" : "alta", escaneo?.campaniaId ?? null);
    if (lecturaRef) transaction.create(lecturaRef, { usuarioId: access.uid, codigo, destino: destino.path, campaniaId: escaneo!.campaniaId, fecha: actualizadoEn });
    if (editar) transaction.delete(origenBien);
    transaction.update(inventario, { actualizadoEn });
    if (mover) transaction.update(destino, { actualizadoEn });
    return true;
  });
  if (imagePlan && imagesApplied) {
    const currentPaths = new Set(imagePlan.imagenes.flatMap(f => [f.ruta, f.miniaturaRuta]));
    await deleteInventarioImageFiles(imagePlan.anteriores.filter(f => !currentPaths.has(f.ruta)));
  }
  return { id, inventarioId: destino.id, tipoInventario: tipoDestino };
});

export const deleteInventarioBien = https.onCall(async (data, context) => {
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  await requirePermission(context, "inventarios", "delete");
  await requireInventoryAdmin(context);
  const access = await inventoryAccess(context);
  const tipo = readType(data?.tipo);
  const id = readId(data?.id);
  const inventario = db.collection(collections[tipo]).doc(readId(data?.inventarioId));
  const bien = inventario.collection("bienes").doc(id);
  const imagenes = await db.runTransaction(async transaction => {
    const [inventarioDoc, bienDoc] = await transaction.getAll(inventario, bien);
    if (!inventarioDoc.exists) throw new https.HttpsError("not-found", "El inventario ya no existe.");
    // Retrying after a lost response must not affect a different inventory.
    if (!bienDoc.exists) return [];
    recordTransfer(db, transaction, access, [transferItem(bienDoc)], inventarioDoc, null, "eliminacion");
    transaction.delete(bien);
    transaction.update(inventario, { actualizadoEn: FieldValue.serverTimestamp() });
    return (bienDoc.get("imagenes") ?? []) as ImagenBien[];
  });
  await deleteInventarioImageFiles(imagenes);
  return { id };
});

function readTexts(value: unknown, label: string, max = 100) {
  if (!Array.isArray(value) || value.length > max) {
    throw new https.HttpsError("invalid-argument", `Revisa el campo «${label}».`);
  }
  return [...new Set(value.map(item => readText(item, label, 160)).filter(Boolean))];
}

function readPiso(value: unknown = 1) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new https.HttpsError("invalid-argument", "El piso debe ser un número entero mayor o igual a 1.");
  }
  return value;
}

function codigoAmbiente(codigo: string) {
  const match = /^A(\d+)(-[A-Z0-9-]+)$/.exec(codigo);
  if (!match) return null;
  const numero = Number(match[1]);
  if (!Number.isSafeInteger(numero) || numero < 1) {
    throw new https.HttpsError("invalid-argument", "El correlativo del ambiente debe ser un número positivo.");
  }
  return { numero, sufijo: match[2] };
}

// Codes can change; document IDs stay fixed so goods and staff links remain valid.
function numeracionAmbientes(docs: QueryDocumentSnapshot[], id: string, codigo?: string) {
  const filas = docs.filter(doc => doc.id !== id).flatMap(doc => {
    const partes = codigoAmbiente(doc.get("codigo") ?? "");
    return partes ? [{ id: doc.id, ...partes }] : [];
  }).sort((a, b) => a.numero - b.numero || a.id.localeCompare(b.id));
  const insertar = codigo === undefined ? null : codigoAmbiente(codigo);
  if (insertar) filas.splice(Math.min(insertar.numero - 1, filas.length), 0, { id, ...insertar });
  return new Map(filas.map((fila, index) => [fila.id, {
    codigo: `A${String(index + 1).padStart(2, "0")}${fila.sufijo}`, orden: index + 1,
  }]));
}

function actualizarNumeracion(transaction: Transaction, docs: QueryDocumentSnapshot[], plan: ReturnType<typeof numeracionAmbientes>, excepto: string) {
  for (const doc of docs) {
    const siguiente = plan.get(doc.id);
    if (doc.id !== excepto && siguiente && (doc.get("codigo") !== siguiente.codigo || doc.get("orden") !== siguiente.orden)) {
      transaction.update(doc.ref, { ...siguiente, actualizadoEn: FieldValue.serverTimestamp() });
    }
  }
}

export const createInventarioAmbiente = https.onCall(async (data, context) => {
  await requireInventoryAdmin(context);
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  await requirePermission(context, "inventarios", "create");
  const id = readId(data?.inventarioId);
  const nombre = readText(data?.inventario?.nombre, "nombre", 160);
  const codigo = readText(data?.inventario?.codigo, "código", 40).toUpperCase();
  const responsables = readTexts(data?.inventario?.responsables, "responsables");
  const responsablePersonalIds = await responsablesPersonalIds(responsables);
  const piso = readPiso(data?.inventario?.piso);
  if (!nombre || !codigoAmbiente(codigo)) throw new https.HttpsError("invalid-argument", "Completa el nombre y un código como A01-T01.");
  const solicitudAnterior = JSON.stringify([codigo, nombre, [...responsables].sort()]);
  const solicitudCreacion = JSON.stringify([codigo, nombre, [...responsables].sort(), piso]);
  const inventario = db.collection(collections.ambiente).doc(id);
  const secuencia = db.collection("inventarioSecuencias").doc("ambientes-a");
  const resultado = await db.runTransaction(async transaction => {
    const existente = await transaction.get(inventario);
    if (existente.exists) {
      const anteriores = existente.get("responsables");
      // Recover older creations too, including codes shifted after their insertion.
      const mismaSolicitudAnterior = !existente.get("solicitudCreacion") && existente.get("nombre") === nombre &&
        (existente.get("piso") ?? 1) === piso &&
        Array.isArray(anteriores) && JSON.stringify([...anteriores].sort()) === JSON.stringify([...responsables].sort()) &&
        codigoAmbiente(existente.get("codigo") ?? "")?.sufijo === codigoAmbiente(codigo)?.sufijo;
      if (existente.get("solicitudCreacion") === solicitudCreacion ||
        (piso === 1 && existente.get("solicitudCreacion") === solicitudAnterior) || mismaSolicitudAnterior) return existente.get("codigo") as string;
      throw new https.HttpsError("already-exists", "Este registro ya fue guardado con otros datos. Actualiza la lista para editarlo.");
    }
    const [ambientes, docentes] = await Promise.all([
      transaction.get(db.collection(collections.ambiente)),
      transaction.get(db.collection(collections.docente)),
      transaction.get(secuencia), // Serialize concurrent insertions, even into an empty series.
    ]);
    const plan = numeracionAmbientes(ambientes.docs, id, codigo);
    const asignado = plan.get(id)!;
    const actualizadoEn = FieldValue.serverTimestamp();
    actualizarNumeracion(transaction, ambientes.docs, plan, id);
    transaction.create(inventario, { nombre, piso, responsables, responsablePersonalIds, ...asignado, solicitudCreacion, creadoEn: actualizadoEn, actualizadoEn });
    for (const docente of docentes.docs) {
      if (responsables.includes(docente.get("nombre"))) transaction.update(docente.ref, { ambienteIds: FieldValue.arrayUnion(id), actualizadoEn });
    }
    transaction.set(secuencia, { actualizadoEn });
    return asignado.codigo;
  });
  return { id, codigo: resultado };
});

export const updateInventario = https.onCall(async (data, context) => {
  await requireInventoryAdmin(context);
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  await requirePermission(context, "inventarios", "edit");
  const tipo = readType(data?.tipo);
  const id = readId(data?.inventarioId);
  if (tipo === "comun") return guardarComun(db, data?.inventario?.personalIds, id, data?.inventario?.nombre);
  const fields = data?.inventario;
  const nombre = readText(fields?.nombre, "nombre", 160);
  if (!nombre) throw new https.HttpsError("invalid-argument", "Ingresa un nombre.");
  const inventario = db.collection(collections[tipo]).doc(id);

  if (tipo === "ambiente") {
    const codigo = readText(fields?.codigo, "código", 40).toUpperCase();
    if (!/^[A-Z0-9-]+$/.test(codigo)) throw new https.HttpsError("invalid-argument", "Ingresa un código válido, con letras, números o guiones.");
    const responsables = readTexts(fields?.responsables, "responsables");
    const responsablePersonalIds = await responsablesPersonalIds(responsables);
    const piso = fields?.piso === undefined ? undefined : readPiso(fields.piso);
    await db.runTransaction(async transaction => {
      const secuencia = db.collection("inventarioSecuencias").doc("ambientes-a");
      const [original, ambientes, docentes] = await Promise.all([
        transaction.get(inventario),
        transaction.get(db.collection(collections.ambiente)),
        transaction.get(db.collection(collections.docente)),
        transaction.get(secuencia),
      ]);
      if (!original.exists) throw new https.HttpsError("not-found", "El inventario ya no existe.");
      const renumerar = Boolean(codigoAmbiente(codigo) || codigoAmbiente(original.get("codigo") ?? ""));
      if (!codigoAmbiente(codigo) && ambientes.docs.some(doc => doc.id !== id && doc.get("codigo") === codigo)) {
        throw new https.HttpsError("already-exists", "Otro ambiente ya tiene ese código.");
      }
      const plan = renumerar ? numeracionAmbientes(ambientes.docs, id, codigo) : new Map();
      const anteriores = new Set<string>(original.get("responsables") ?? []);
      const actualizadoEn = FieldValue.serverTimestamp();
      for (const docente of docentes.docs) {
        const nombreDocente = docente.get("nombre");
        if (!anteriores.has(nombreDocente) && !responsables.includes(nombreDocente)) continue;
        transaction.update(docente.ref, {
          ambienteIds: responsables.includes(nombreDocente) ? FieldValue.arrayUnion(id) : FieldValue.arrayRemove(id), actualizadoEn,
        });
      }
      actualizarNumeracion(transaction, ambientes.docs, plan, id);
      transaction.update(inventario, { nombre, codigo, piso: piso ?? original.get("piso") ?? 1, responsables, responsablePersonalIds, ...plan.get(id), actualizadoEn });
      if (renumerar) transaction.set(secuencia, { actualizadoEn });
    });
  } else {
    const ambienteIds = readTexts(fields?.ambienteIds, "ambientes").map(readId);
    await db.runTransaction(async transaction => {
      const original = await transaction.get(inventario);
      if (!original.exists) throw new https.HttpsError("not-found", "El inventario ya no existe.");
      const nombreAnterior = original.get("nombre") as string;
      const [duplicados, vinculados] = await Promise.all([
        transaction.get(db.collection(collections.docente).where("nombre", "==", nombre).limit(2)),
        transaction.get(db.collection(collections.ambiente).where("responsables", "array-contains", nombreAnterior)),
      ]);
      if (duplicados.docs.some(doc => doc.id !== id)) throw new https.HttpsError("already-exists", "Otro docente ya tiene ese nombre.");
      const ids = [...new Set([...ambienteIds, ...(original.get("ambienteIds") ?? []), ...vinculados.docs.map(doc => doc.id)])];
      const ambientes = ids.length ? await transaction.getAll(...ids.map(ambienteId => db.collection(collections.ambiente).doc(ambienteId))) : [];
      if (ambientes.some(doc => ambienteIds.includes(doc.id) && !doc.exists)) throw new https.HttpsError("not-found", "Uno de los ambientes seleccionados ya no existe.");
      const actualizadoEn = FieldValue.serverTimestamp();
      for (const ambiente of ambientes) {
        if (!ambiente.exists) continue;
        const responsables = (ambiente.get("responsables") as string[] ?? []).filter(value => value !== nombreAnterior && value !== nombre);
        if (ambienteIds.includes(ambiente.id)) responsables.push(nombre);
        const personalId = original.get("personalId");
        const responsablePersonalIds = (ambiente.get("responsablePersonalIds") as number[] ?? []).filter(value => value !== personalId);
        if (ambienteIds.includes(ambiente.id) && Number.isSafeInteger(personalId)) responsablePersonalIds.push(personalId);
        transaction.update(ambiente.ref, { responsables, responsablePersonalIds, actualizadoEn });
      }
      transaction.update(inventario, { nombre, ambienteIds, actualizadoEn });
    });
  }
  return { id };
});

export const deleteInventario = https.onCall(async (data, context) => {
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  await requirePermission(context, "inventarios", "delete");
  await requireInventoryAdmin(context);
  const access = await inventoryAccess(context);
  const tipo = readType(data?.tipo);
  const id = readId(data?.inventarioId);
  const inventario = db.collection(collections[tipo]).doc(id);
  const transferidos = await db.runTransaction(async transaction => {
    const original = await transaction.get(inventario);
    if (!original.exists) throw new https.HttpsError("not-found", "El inventario ya no existe.");
    const renumerar = tipo === "ambiente" && Boolean(codigoAmbiente(original.get("codigo") ?? ""));
    const trasladarAPatio = tipo === "ambiente" || tipo === "comun";
    const secuencia = db.collection("inventarioSecuencias").doc(tipo === "comun" ? "comunes" : "ambientes-a");
    const [bienes, vinculados, ambientes] = await Promise.all([
      transaction.get(trasladarAPatio ? inventario.collection("bienes") : inventario.collection("bienes").limit(1)),
      tipo === "comun" ? null : transaction.get(tipo === "ambiente"
        ? db.collection(collections.docente).where("ambienteIds", "array-contains", id)
        : db.collection(collections.ambiente).where("responsables", "array-contains", original.get("nombre"))),
      trasladarAPatio ? transaction.get(db.collection(collections.ambiente)) : null,
      renumerar || tipo === "comun" ? transaction.get(secuencia) : null,
    ]);
    const patios = ambientes?.docs.filter(doc => doc.id === "a27-pat" ||
      String(doc.get("nombre") ?? "").trim().toLocaleLowerCase("es-PE") === "patio principal") ?? [];
    const patio = patios.find(doc => doc.id === "a27-pat") ?? (patios.length === 1 ? patios[0] : undefined);
    if (tipo === "ambiente" && patios.some(doc => doc.id === id)) throw new https.HttpsError("failed-precondition", "Patio Principal recibe los bienes de los ambientes eliminados y no se puede eliminar.");
    if (!bienes.empty && !trasladarAPatio) throw new https.HttpsError("failed-precondition", "Transfiere primero los bienes de este inventario para poder eliminarlo.");
    if (!bienes.empty && !patio) throw new https.HttpsError("failed-precondition", `No se pudo identificar Patio Principal. No se eliminó el ${tipo === "comun" ? "común" : "ambiente"} ni se movieron sus bienes.`);
    const destinos = patio && !bienes.empty ? bienes.docs.map(doc => patio.ref.collection("bienes").doc(doc.id)) : [];
    const existentes = destinos.length ? await transaction.getAll(...destinos) : [];
    const bytes = bienes.docs.reduce((total, doc) => total + Buffer.byteLength(JSON.stringify(doc.data()), "utf8"), 0);
    if (bytes > 8 * 1024 * 1024) throw new https.HttpsError("failed-precondition", "Transfiere algunos bienes a Patio Principal antes de eliminar este inventario: sus fichas exceden el tamaño de una operación.");
    const actualizadoEn = FieldValue.serverTimestamp();
    bienes.docs.forEach((doc, index) => {
      // A collision must preserve both goods, even if they have the same document ID.
      const destino = existentes[index].exists ? patio!.ref.collection("bienes").doc(patio!.ref.collection("bienes").doc().id.toLowerCase()) : destinos[index];
      transaction.create(destino, { ...doc.data(), trazabilidadId: bienClave(doc), ambienteId: patio!.id, actualizadoEn });
      transaction.delete(doc.ref);
    });
    if (destinos.length) transaction.update(patio!.ref, { actualizadoEn });
    if (!bienes.empty) recordTransfer(db, transaction, access, bienes.docs.map(transferItem), original, patio!, "eliminacion-inventario");
    if (renumerar && ambientes) {
      actualizarNumeracion(transaction, ambientes.docs, numeracionAmbientes(ambientes.docs, id), id);
      transaction.set(secuencia, { actualizadoEn: FieldValue.serverTimestamp() });
    }
    if (tipo === "comun") transaction.set(secuencia, { actualizadoEn });
    for (const vinculado of vinculados?.docs ?? []) {
      transaction.update(vinculado.ref, tipo === "ambiente"
        ? { ambienteIds: FieldValue.arrayRemove(id), actualizadoEn: FieldValue.serverTimestamp() }
        : { responsables: FieldValue.arrayRemove(original.get("nombre")),
          ...(Number.isSafeInteger(original.get("personalId")) ? { responsablePersonalIds: FieldValue.arrayRemove(original.get("personalId")) } : {}),
          actualizadoEn: FieldValue.serverTimestamp() });
    }
    transaction.delete(inventario);
    return bienes.size;
  });
  return { id, transferidos };
});

export const transferInventarioBienes = https.onCall(async (data, context) => {
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  await requirePermission(context, "inventarios", "edit");
  const access = await inventoryAccess(context);
  const tipo = readType(data?.tipo);
  const id = readId(data?.inventarioId);
  const destinoId = readId(data?.ambienteId);
  if (!Array.isArray(data?.bienIds) || data.bienIds.length < 1 || data.bienIds.length > 200) {
    throw new https.HttpsError("invalid-argument", "Selecciona entre 1 y 200 bienes para transferir.");
  }
  const bienIds = [...new Set<string>(data.bienIds.map(readId))];
  const origen = db.collection(collections[tipo]).doc(id);
  const destino = db.collection(collections.ambiente).doc(destinoId);
  if (origen.path === destino.path) throw new https.HttpsError("invalid-argument", "Selecciona un ambiente diferente al de origen.");

  await db.runTransaction(async transaction => {
    const [origenDoc, destinoDoc] = await transaction.getAll(origen, destino);
    if (!origenDoc.exists || !destinoDoc.exists) throw new https.HttpsError("not-found", "El inventario de origen o el ambiente de destino ya no existe.");
    assertManageInventory(access, origenDoc);
    assertManageInventory(access, destinoDoc);
    const origenRefs = bienIds.map(bienId => origen.collection("bienes").doc(bienId));
    const destinoRefs = bienIds.map(bienId => destino.collection("bienes").doc(bienId));
    const docs = await transaction.getAll(...origenRefs, ...destinoRefs);
    const originales = docs.slice(0, bienIds.length);
    if (originales.some(doc => !doc.exists)) throw new https.HttpsError("failed-precondition", "La lista cambió: alguno de los bienes seleccionados ya no está en este inventario. Cierra el formulario y vuelve a abrirlo.");
    if (docs.slice(bienIds.length).some(doc => doc.exists)) throw new https.HttpsError("already-exists", "Uno de los bienes ya existe en el ambiente de destino. No se transfirió ningún bien.");
    const bytes = originales.reduce((total, doc) => total + Buffer.byteLength(JSON.stringify(doc.data()), "utf8"), 0);
    if (bytes > 8 * 1024 * 1024) throw new https.HttpsError("invalid-argument", "Los bienes seleccionados exceden el tamaño de una transferencia. Selecciona menos bienes.");
    const actualizadoEn = FieldValue.serverTimestamp();
    originales.forEach((doc, index) => {
      transaction.create(destinoRefs[index], { ...doc.data(), trazabilidadId: bienClave(doc), ambienteId: destinoId, actualizadoEn });
      transaction.delete(origenRefs[index]);
    });
    transaction.update(origen, { actualizadoEn });
    transaction.update(destino, { actualizadoEn });
    recordTransfer(db, transaction, access, originales.map(transferItem), origenDoc, destinoDoc, "transferencia");
  });
  return { transferidos: bienIds.length, inventarioId: destinoId };
});
