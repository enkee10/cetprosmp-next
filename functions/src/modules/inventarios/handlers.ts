import { FieldValue, getFirestore, type QueryDocumentSnapshot, type Transaction } from "firebase-admin/firestore";
import { https } from "firebase-functions/v1";
import { requirePermission } from "../core/permissions.js";

const collections = { ambiente: "inventarioAmbientes", docente: "inventarioDocentes" } as const;
const pageSize = 20;
const longTextFields = { observacion: 1200, miniatura: 128_000 };
const textFields = {
  denominacion: 160, marca: 100, modelo: 100, tipo: 100, color: 100,
  serie: 100, dimensiones: 100, situacion: 100,
} as const;

function firestoreInventarios() {
  const host = process.env.FIRESTORE_EMULATOR_HOST ?? "";
  const emulador = process.env.FUNCTIONS_EMULATOR === "true";
  if ((emulador && !/^(127\.0\.0\.1|localhost):\d+$/.test(host)) || (!emulador && host)) {
    throw new https.HttpsError("failed-precondition", "La configuración de conexión de Inventarios es inválida.");
  }
  return getFirestore();
}

function readType(value: unknown): keyof typeof collections {
  if (value === "ambiente" || value === "docente") return value;
  throw new https.HttpsError("invalid-argument", "Selecciona un tipo de inventario válido.");
}

function readId(value: unknown) {
  if (typeof value === "string" && /^[a-z0-9-]{1,120}$/.test(value)) return value;
  throw new https.HttpsError("invalid-argument", "El identificador del inventario o bien es inválido.");
}

function readText(value: unknown, label: string, max: number) {
  if (typeof value !== "string" || value.trim().length > max) {
    throw new https.HttpsError("invalid-argument", `Revisa el campo «${label}».`);
  }
  return value.trim();
}

function readFields(value: Record<string, unknown> | undefined) {
  if (!value) throw new https.HttpsError("invalid-argument", "Completa la ficha del bien.");
  const fields = Object.fromEntries(Object.entries(textFields)
    .map(([key, max]) => [key, readText(value[key], key === "denominacion" ? "descripción" : key, max)]));
  if (!fields.denominacion) throw new https.HttpsError("invalid-argument", "Ingresa una descripción.");

  const codigoInterno = readText(value.codigoInterno, "código interno", 6);
  const codigoPatrimonial = readText(value.codigoPatrimonial, "código patrimonial", 12);
  if (!/^\d{6}$/.test(codigoInterno) || (codigoPatrimonial && !/^\d{12}$/.test(codigoPatrimonial))) {
    throw new https.HttpsError("invalid-argument", "El código interno debe tener 6 dígitos y el patrimonial, 12 si se consigna.");
  }

  const estado = readText(value.estado, "estado de conservación", 20);
  if (!["Bueno", "Regular", "Malo"].includes(estado)) {
    throw new https.HttpsError("invalid-argument", "Selecciona un estado de conservación.");
  }

  const miniatura = readText(value.miniatura, "miniatura", longTextFields.miniatura);
  if (miniatura && !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(miniatura)) {
    throw new https.HttpsError("invalid-argument", "Selecciona una miniatura JPG válida.");
  }

  return {
    ...fields, codigoInterno, codigoPatrimonial, estado, miniatura,
    observacion: readText(value.observacion, "observación", longTextFields.observacion),
    ambienteId: readId(value.ambienteId),
  };
}

export const listInventarioCatalogo = https.onCall(async (_data, context) => {
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  const [ambientes, docentes] = await Promise.all([
    db.collection(collections.ambiente).orderBy("orden").get(),
    db.collection(collections.docente).orderBy("nombre").get(),
  ]);
  return {
    ambientes: ambientes.docs.map(doc => ({ ...doc.data(), id: doc.id })),
    docentes: docentes.docs.map(doc => ({ ...doc.data(), id: doc.id })),
  };
});

export const listInventarioBienes = https.onCall(async (data, context) => {
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  const inventario = db.collection(collections[readType(data?.tipo)]).doc(readId(data?.inventarioId));
  const bienes = inventario.collection("bienes");
  const [parent, cursor] = await Promise.all([
    inventario.get(),
    data?.despuesDe ? bienes.doc(readId(data.despuesDe)).get() : null,
  ]);
  if (!parent.exists) throw new https.HttpsError("not-found", "El inventario seleccionado no existe.");
  if (cursor && !cursor.exists) throw new https.HttpsError("not-found", "La lista cambió. Vuelve a cargarla.");

  const consulta = bienes.orderBy("denominacion");
  const ordenados = data?.resumen === true ? consulta.select("denominacion", "codigoInterno") : consulta;
  const pagina = await (cursor ? ordenados.startAfter(cursor) : ordenados).limit(pageSize + 1).get();
  return {
    bienes: pagina.docs.slice(0, pageSize).map(doc => {
      const { creadoEn, actualizadoEn, ...bien } = doc.data();
      return { ...bien, id: doc.id };
    }),
    siguiente: pagina.size > pageSize ? pagina.docs[pageSize - 1].id : null,
  };
});

export const saveInventarioBien = https.onCall(async (data, context) => {
  const db = firestoreInventarios();
  const tipo = readType(data?.tipo);
  const editar = data?.editar === true;
  await requirePermission(context, "inventarios", "view");
  await requirePermission(context, "inventarios", editar ? "edit" : "create");

  const bien = readFields(data?.bien);
  const id = readId(data?.id);
  const inventarios = db.collection(collections[tipo]);
  const inventario = inventarios.doc(readId(data?.inventarioId));
  const ambiente = db.collection(collections.ambiente).doc(bien.ambienteId);
  const destino = tipo === "ambiente" ? ambiente : inventario;
  const origenBien = inventario.collection("bienes").doc(id);
  const destinoBien = destino.collection("bienes").doc(id);
  const mover = origenBien.path !== destinoBien.path;

  await db.runTransaction(async transaction => {
    const mismoAmbiente = inventario.path === ambiente.path;
    const [inventarioDoc, origenDoc, ambienteDoc] = await transaction.getAll(
      inventario, origenBien, ...(mismoAmbiente ? [] : [ambiente]),
    );
    if (!inventarioDoc.exists || (!mismoAmbiente && !ambienteDoc?.exists)) {
      throw new https.HttpsError("not-found", "Verifica que el inventario y el ambiente existan.");
    }

    const destinoDoc = mover ? await transaction.get(destinoBien) : origenDoc;
    if ((!editar || mover) && destinoDoc.exists) {
      // A repeated create or move after the response was lost is safe.
      if ((!editar || !origenDoc.exists) && Object.entries(bien).every(([key, value]) => destinoDoc.get(key) === value)) {
        return;
      }
      throw new https.HttpsError("already-exists", "El bien ya existe en el inventario de destino.");
    }
    if (editar && !origenDoc.exists) throw new https.HttpsError("not-found", "El bien ya no está en este inventario.");

    const actualizadoEn = FieldValue.serverTimestamp();
    if (editar && !mover) {
      transaction.update(origenBien, { ...bien, actualizadoEn });
      transaction.update(inventario, { actualizadoEn });
      return;
    }
    transaction.create(destinoBien, { ...bien, creadoEn: origenDoc.get("creadoEn") ?? actualizadoEn, actualizadoEn });
    if (editar) transaction.delete(origenBien);
    transaction.update(inventario, { actualizadoEn });
    if (mover) transaction.update(destino, { actualizadoEn });
  });
  return { id, inventarioId: destino.id };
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
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  await requirePermission(context, "inventarios", "create");
  const id = readId(data?.inventarioId);
  const nombre = readText(data?.inventario?.nombre, "nombre", 160);
  const codigo = readText(data?.inventario?.codigo, "código", 40).toUpperCase();
  const responsables = readTexts(data?.inventario?.responsables, "responsables");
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
    transaction.create(inventario, { nombre, piso, responsables, ...asignado, solicitudCreacion, creadoEn: actualizadoEn, actualizadoEn });
    for (const docente of docentes.docs) {
      if (responsables.includes(docente.get("nombre"))) transaction.update(docente.ref, { ambienteIds: FieldValue.arrayUnion(id), actualizadoEn });
    }
    transaction.set(secuencia, { actualizadoEn });
    return asignado.codigo;
  });
  return { id, codigo: resultado };
});

export const updateInventario = https.onCall(async (data, context) => {
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  await requirePermission(context, "inventarios", "edit");
  const tipo = readType(data?.tipo);
  const id = readId(data?.inventarioId);
  const fields = data?.inventario;
  const nombre = readText(fields?.nombre, "nombre", 160);
  if (!nombre) throw new https.HttpsError("invalid-argument", "Ingresa un nombre.");
  const inventario = db.collection(collections[tipo]).doc(id);

  if (tipo === "ambiente") {
    const codigo = readText(fields?.codigo, "código", 40).toUpperCase();
    if (!/^[A-Z0-9-]+$/.test(codigo)) throw new https.HttpsError("invalid-argument", "Ingresa un código válido, con letras, números o guiones.");
    const responsables = readTexts(fields?.responsables, "responsables");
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
      transaction.update(inventario, { nombre, codigo, piso: piso ?? original.get("piso") ?? 1, responsables, ...plan.get(id), actualizadoEn });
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
        transaction.update(ambiente.ref, { responsables, actualizadoEn });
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
  const tipo = readType(data?.tipo);
  const id = readId(data?.inventarioId);
  const inventario = db.collection(collections[tipo]).doc(id);
  const transferidos = await db.runTransaction(async transaction => {
    const original = await transaction.get(inventario);
    if (!original.exists) throw new https.HttpsError("not-found", "El inventario ya no existe.");
    const renumerar = tipo === "ambiente" && Boolean(codigoAmbiente(original.get("codigo") ?? ""));
    const secuencia = db.collection("inventarioSecuencias").doc("ambientes-a");
    const [bienes, vinculados, ambientes] = await Promise.all([
      transaction.get(tipo === "ambiente" ? inventario.collection("bienes") : inventario.collection("bienes").limit(1)),
      transaction.get(tipo === "ambiente"
        ? db.collection(collections.docente).where("ambienteIds", "array-contains", id)
        : db.collection(collections.ambiente).where("responsables", "array-contains", original.get("nombre"))),
      tipo === "ambiente" ? transaction.get(db.collection(collections.ambiente)) : null,
      renumerar ? transaction.get(secuencia) : null,
    ]);
    const patios = ambientes?.docs.filter(doc => doc.id === "a27-pat" ||
      String(doc.get("nombre") ?? "").trim().toLocaleLowerCase("es-PE") === "patio principal") ?? [];
    const patio = patios.find(doc => doc.id === "a27-pat") ?? (patios.length === 1 ? patios[0] : undefined);
    if (patios.some(doc => doc.id === id)) throw new https.HttpsError("failed-precondition", "Patio Principal recibe los bienes de los ambientes eliminados y no se puede eliminar.");
    if (!bienes.empty && tipo !== "ambiente") throw new https.HttpsError("failed-precondition", "Transfiere primero los bienes de este inventario para poder eliminarlo.");
    if (!bienes.empty && !patio) throw new https.HttpsError("failed-precondition", "No se pudo identificar Patio Principal. No se eliminó el ambiente ni se movieron sus bienes.");
    const destinos = patio && !bienes.empty ? bienes.docs.map(doc => patio.ref.collection("bienes").doc(doc.id)) : [];
    const existentes = destinos.length ? await transaction.getAll(...destinos) : [];
    const bytes = bienes.docs.reduce((total, doc) => total + Buffer.byteLength(JSON.stringify(doc.data()), "utf8"), 0);
    if (bytes > 8 * 1024 * 1024) throw new https.HttpsError("failed-precondition", "Transfiere algunos bienes a Patio Principal antes de eliminar este ambiente: sus fichas exceden el tamaño de una operación.");
    const actualizadoEn = FieldValue.serverTimestamp();
    bienes.docs.forEach((doc, index) => {
      // A collision must preserve both goods, even if they have the same document ID.
      const destino = existentes[index].exists ? patio!.ref.collection("bienes").doc(patio!.ref.collection("bienes").doc().id.toLowerCase()) : destinos[index];
      transaction.create(destino, { ...doc.data(), ambienteId: patio!.id, actualizadoEn });
      transaction.delete(doc.ref);
    });
    if (destinos.length) transaction.update(patio!.ref, { actualizadoEn });
    if (renumerar && ambientes) {
      actualizarNumeracion(transaction, ambientes.docs, numeracionAmbientes(ambientes.docs, id), id);
      transaction.set(secuencia, { actualizadoEn: FieldValue.serverTimestamp() });
    }
    for (const vinculado of vinculados.docs) {
      transaction.update(vinculado.ref, tipo === "ambiente"
        ? { ambienteIds: FieldValue.arrayRemove(id), actualizadoEn: FieldValue.serverTimestamp() }
        : { responsables: FieldValue.arrayRemove(original.get("nombre")), actualizadoEn: FieldValue.serverTimestamp() });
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
      transaction.create(destinoRefs[index], { ...doc.data(), ambienteId: destinoId, actualizadoEn });
      transaction.delete(origenRefs[index]);
    });
    transaction.update(origen, { actualizadoEn });
    transaction.update(destino, { actualizadoEn });
  });
  return { transferidos: bienIds.length, inventarioId: destinoId };
});
