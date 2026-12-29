import { createHash, randomUUID } from "node:crypto";
import { getStorage } from "firebase-admin/storage";
import type { DocumentSnapshot } from "firebase-admin/firestore";
import { https } from "firebase-functions/v1";
import sharp from "sharp";
import { requirePermission } from "../core/permissions.js";
import { assertViewInventory, inventoryAccess } from "./access.js";
import { bienClave } from "./movimientos.js";
import { collections, firestoreInventarios, readId, readType } from "./handlers.js";

export type ImagenBien = { id: string; url: string; miniaturaUrl: string; ancho: number; alto: number; ruta?: string; miniaturaRuta?: string };
type SolicitudImagenes = { version: string; solicitudId: string; fotos: { id: string; contenido?: string }[] };
export type PlanImagenes = { anteriores: ImagenBien[]; imagenes: ImagenBien[]; versionAnterior: string; version: string };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const legacyId = "00000000-0000-0000-0000-000000000000";

function imageBucket() {
  const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? "";
  if ((process.env.FUNCTIONS_EMULATOR === "true" && !/^(127\.0\.0\.1|localhost):\d+$/.test(host)) || (process.env.FUNCTIONS_EMULATOR !== "true" && host)) {
    throw new https.HttpsError("failed-precondition", "La conexión de imágenes de Inventarios no está configurada.");
  }
  return getStorage().bucket();
}

async function storeImage(ruta: string, buffer: Buffer) {
  const bucket = imageBucket(), file = bucket.file(ruta);
  let token: string = randomUUID();
  try {
    await file.save(buffer, { resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
      metadata: { contentType: "image/jpeg", cacheControl: "private, max-age=86400", metadata: { firebaseStorageDownloadTokens: token } } });
  } catch (error) {
    if ((error as { code?: number }).code !== 412) throw error;
    const [metadata] = await file.getMetadata();
    token = String(metadata.metadata?.firebaseStorageDownloadTokens ?? "").split(",")[0];
    if (!token) throw new https.HttpsError("internal", "No se pudo recuperar la imagen guardada.");
  }
  const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  const base = host ? `http://${host}/v0/b/${bucket.name}` : `https://firebasestorage.googleapis.com/v0/b/${bucket.name}`;
  return `${base}/o/${encodeURIComponent(ruta)}?alt=media&token=${token}`;
}

export async function prepareInventarioImages(value: unknown, original: DocumentSnapshot, claveNueva: string): Promise<PlanImagenes> {
  const input = value as SolicitudImagenes;
  if (!input || typeof input.version !== "string" || !uuid.test(input.solicitudId) || !Array.isArray(input.fotos) || input.fotos.length > 3 ||
    input.fotos.some(f => !f || !uuid.test(f.id) || (f.contenido !== undefined && (typeof f.contenido !== "string" || f.contenido.length > 2_800_000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(f.contenido)))) ||
    new Set(input.fotos.map(f => f.id)).size !== input.fotos.length) throw new https.HttpsError("invalid-argument", "Selecciona hasta tres imágenes JPG distintas por bien.");
  const guardadas = (original.get("imagenes") ?? []) as ImagenBien[];
  const miniaturaAnterior = original.get("miniatura") as string | undefined;
  const anteriores = guardadas.length ? guardadas : miniaturaAnterior ? [{ id: legacyId, url: miniaturaAnterior, miniaturaUrl: miniaturaAnterior, ancho: 240, alto: 240 }] : [];
  const versionAnterior = String(original.get("imagenesVersion") ?? "");
  if (versionAnterior === input.solicitudId && JSON.stringify(anteriores.map(f => f.id)) === JSON.stringify(input.fotos.map(f => f.id))) {
    return { anteriores, imagenes: anteriores, versionAnterior, version: versionAnterior };
  }
  if (versionAnterior !== input.version) throw new https.HttpsError("failed-precondition", "Las imágenes cambiaron. Vuelve a abrir la ficha antes de modificarlas.");
  if (input.fotos.some(f => !f.contenido && !anteriores.some(a => a.id === f.id))) throw new https.HttpsError("invalid-argument", "Alguna imagen no pertenece a este bien. Vuelve a abrir la ficha.");
  const clave = original.exists ? bienClave(original) : claveNueva;
  const carpeta = `inventarios/bienes/${createHash("sha256").update(clave).digest("hex")}`;
  // Validate and resize every new image before starting any upload.
  const preparados = await Promise.all(input.fotos.map(async foto => {
    if (foto.id === legacyId && miniaturaAnterior && !foto.contenido) foto = { ...foto, contenido: miniaturaAnterior };
    if (!foto.contenido) return { anterior: anteriores.find(a => a.id === foto.id)! };
    try {
      const buffer = Buffer.from(foto.contenido.slice(foto.contenido.indexOf(",") + 1), "base64");
      if (buffer[0] !== 255 || buffer[1] !== 216 || buffer[2] !== 255) throw Error("JPG inválido");
      const source = sharp(buffer, { limitInputPixels: 5_000_000 });
      const metadata = await source.metadata();
      const rotated = (metadata.orientation ?? 1) >= 5;
      const width = rotated ? metadata.height : metadata.width, height = rotated ? metadata.width : metadata.height;
      if (!width || !height || 700 * height / width > 7000) throw Error("proporción inválida");
      const { data, info } = await source.rotate().resize({ width: 700 }).flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
      if (info.height > 7000) throw Error("proporción inválida");
      const miniatura = await sharp(data).resize({ width: 160, height: 160, fit: "inside" }).jpeg({ quality: 80 }).toBuffer();
      const hash = createHash("sha256").update(data).digest("hex").slice(0, 20);
      return { id: foto.id, data, miniatura, ancho: info.width, alto: info.height, ruta: `${carpeta}/${foto.id}-${hash}.jpg`, miniaturaRuta: `${carpeta}/${foto.id}-${hash}-miniatura.jpg` };
    } catch { throw new https.HttpsError("invalid-argument", "No se pudo preparar una imagen. Selecciona un archivo de imagen válido."); }
  }));
  const imagenes = await Promise.all(preparados.map(async foto => {
    if (foto.anterior) return foto.anterior;
    const [url, miniaturaUrl] = await Promise.all([storeImage(foto.ruta!, foto.data!), storeImage(foto.miniaturaRuta!, foto.miniatura!)]);
    return { id: foto.id!, url, miniaturaUrl, ancho: foto.ancho!, alto: foto.alto!, ruta: foto.ruta!, miniaturaRuta: foto.miniaturaRuta! };
  }));
  return { anteriores, imagenes, versionAnterior, version: input.solicitudId };
}

export async function deleteInventarioImageFiles(imagenes: ImagenBien[]) {
  const paths = imagenes.flatMap(f => [f.ruta, f.miniaturaRuta]).filter((ruta): ruta is string => Boolean(ruta?.startsWith("inventarios/bienes/")));
  if (!paths.length) return;
  const bucket = imageBucket();
  await Promise.all(paths.map(async ruta => {
    try { await bucket.file(ruta).delete({ ignoreNotFound: true }); }
    catch { console.warn("No se pudo limpiar una imagen de inventario", { ruta }); }
  }));
}

export const getInventarioImagenes = https.onCall(async (data, context) => {
  const db = firestoreInventarios();
  await requirePermission(context, "inventarios", "view");
  if (!Array.isArray(data?.bienes) || data.bienes.length > 100) throw new https.HttpsError("invalid-argument", "Solicita hasta 100 bienes por página.");
  const keys = data.bienes.map((b: Record<string, unknown>) => ({ tipo: readType(b?.tipo), inventarioId: readId(b?.inventarioId), id: readId(b?.id) }));
  if (!keys.length) return { imagenes: {} };
  const access = await inventoryAccess(context);
  if (!access.all) {
    const parents = [...new Set<string>(keys.map((b: { tipo: keyof typeof collections; inventarioId: string }) => `${collections[b.tipo]}/${b.inventarioId}`))];
    for (const parent of await db.getAll(...parents.map(path => db.doc(path)))) assertViewInventory(access, parent);
  }
  const docs = await db.getAll(...keys.map((b: { tipo: keyof typeof collections; inventarioId: string; id: string }) => db.collection(collections[b.tipo]).doc(b.inventarioId).collection("bienes").doc(b.id)), { fieldMask: ["imagenes", "imagenesVersion", "miniatura"] });
  return { imagenes: Object.fromEntries(docs.map((doc, index) => {
    const key = keys[index];
    const fotos = (doc.get("imagenes") ?? []) as ImagenBien[];
    const legacy = !fotos.length && doc.get("miniatura") ? [{ id: legacyId, url: doc.get("miniatura"), miniaturaUrl: doc.get("miniatura"), ancho: 240, alto: 240 }] : [];
    const imagenes = fotos.length ? fotos : legacy;
    return [`${key.tipo}:${key.inventarioId}:${key.id}`, { imagenes: data.soloPrimera ? imagenes.slice(0, 1) : imagenes, version: String(doc.get("imagenesVersion") ?? "") }];
  })) };
});
