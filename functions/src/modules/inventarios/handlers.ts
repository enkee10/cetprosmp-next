import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { https } from "firebase-functions/v1";
import { requirePermission } from "../core/permissions.js";

const collections = { ambiente: "inventarioAmbientes", docente: "inventarioDocentes" } as const;
const pageSize = 20;
const longTextFields = { observacion: 1200, miniatura: 128_000 };
const textFields = {
  denominacion: 160, marca: 100, modelo: 100, tipo: 100, color: 100,
  serie: 100, dimensiones: 100, situacion: 100,
} as const;

function firestoreLocal() {
  const host = process.env.FIRESTORE_EMULATOR_HOST ?? "";
  if (process.env.FUNCTIONS_EMULATOR !== "true" || !/^(127\.0\.0\.1|localhost):\d+$/.test(host)) {
    throw new https.HttpsError("failed-precondition", "Inventarios está disponible en el entorno local.");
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
    .map(([key, max]) => [key, readText(value[key], key === "denominacion" ? "denominación" : key, max)]));
  if (!fields.denominacion) throw new https.HttpsError("invalid-argument", "Ingresa una denominación.");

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
  const db = firestoreLocal();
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
  const db = firestoreLocal();
  await requirePermission(context, "inventarios", "view");
  const inventario = db.collection(collections[readType(data?.tipo)]).doc(readId(data?.inventarioId));
  const bienes = inventario.collection("bienes");
  const [parent, cursor] = await Promise.all([
    inventario.get(),
    data?.despuesDe ? bienes.doc(readId(data.despuesDe)).get() : null,
  ]);
  if (!parent.exists) throw new https.HttpsError("not-found", "El inventario seleccionado no existe.");
  if (cursor && !cursor.exists) throw new https.HttpsError("not-found", "La lista cambió. Vuelve a cargarla.");

  const ordenados = bienes.orderBy("denominacion");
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
  const db = firestoreLocal();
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
      return;
    }
    transaction.create(destinoBien, { ...bien, creadoEn: origenDoc.get("creadoEn") ?? actualizadoEn, actualizadoEn });
    if (editar) transaction.delete(origenBien);
  });
  return { id, inventarioId: destino.id };
});
