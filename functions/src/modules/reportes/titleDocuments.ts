import { https } from "firebase-functions/v1";
import { dataConnect } from "../core/dataConnectCore.js";
import { changeReleasedTitleNumbers, isTitleSequenceConflict, isValidTitleNumber, occupiedTitleNumbers,
  readTitleSequence, TITLE_SEQUENCE_ATTEMPTS, titleRegistrationParts, titleYear, type titleSequenceAdvance } from "./titleSequence.js";

export const TITLE_DOCUMENT_TYPES = ["titulo", "resolucion-expedito"] as const;
export const TITLE_DOCUMENT_CHANGED = "El título o su resolución cambiaron. Actualiza la lista y vuelve a intentarlo.";
export type TitleDocument = {
  id: number; tipoDocumento: string; grupoModuloId: number; moduloEstudianteId: number;
  numeroTitulo?: number | null;
  numeroExpedito?: number | null;
  anioExpedito?: number | null;
  anioRegistroTitulo?: number | null;
  registroTituloAsignado?: string | null;
  claveTituloPlan?: string | null;
  codigoInstitucional?: string | null;
  semestreCodigo?: string | null; pdfPath?: string | null; pdfUrl?: string | null;
  excelPath?: string | null; excelUrl?: string | null; generadoEn?: string | null;
};
type PreparedTitleDocument = Omit<TitleDocument, "id">;

export function titleRegistrationYear(document: TitleDocument | undefined) {
  const registration = titleRegistrationParts(document?.registroTituloAsignado ?? document?.codigoInstitucional);
  return document?.anioRegistroTitulo ?? registration?.year ?? (document?.generadoEn ? titleYear(new Date(document.generadoEn)) : 0);
}

export function titlePlanKey(userId: number, planId: number) {
  return `${userId}:${planId}`;
}

export async function readTitlePlanDocuments(userId: number, planId: number) {
  type Anchor = Pick<TitleDocument, "grupoModuloId" | "moduloEstudianteId">;
  const { data } = await dataConnect.executeGraphqlRead<
    { registered: Anchor[]; legacy: Anchor[] }, { key: string; userId: number; planId: number }
  >(`
    query ReadTitlePlanAnchor($key: String!, $userId: Int!, $planId: Int!) {
      registered: certificadoTituloDocumentos(where: {claveTituloPlan:{eq:$key}}, limit:1) {
        grupoModuloId moduloEstudianteId
      }
      legacy: certificadoTituloDocumentos(where: {tipoDocumento:{eq:"titulo"}, claveTituloPlan:{isNull:true},
        grupoModulo:{modulo:{planId:{eq:$planId}}}, moduloEstudiante:{matricula:{userId:{eq:$userId}}}},
        orderBy:[{id:ASC}],limit:1) { grupoModuloId moduloEstudianteId }
    }`, { variables: { key: titlePlanKey(userId, planId), userId, planId } });
  const anchor = data.registered[0] ?? data.legacy[0];
  return anchor ? readTitleDocuments(anchor.grupoModuloId, anchor.moduloEstudianteId) : null;
}

export async function readTitleDocuments(grupoModuloId: number, moduloEstudianteId: number) {
  const { data } = await dataConnect.executeGraphql<{ certificadoTituloDocumentos: TitleDocument[] }, { grupoModuloId: number; moduloEstudianteId: number }>(`
    query ReadTitleDocuments($grupoModuloId:Int!, $moduloEstudianteId:Int!) {
      certificadoTituloDocumentos(where:{grupoModuloId:{eq:$grupoModuloId},moduloEstudianteId:{eq:$moduloEstudianteId},tipoDocumento:{in:["titulo","resolucion-expedito"]}},limit:2) {
        id tipoDocumento grupoModuloId moduloEstudianteId numeroTitulo anioRegistroTitulo registroTituloAsignado claveTituloPlan codigoInstitucional
        numeroExpedito anioExpedito
        semestreCodigo pdfPath pdfUrl excelPath excelUrl generadoEn
      }
    }`, { variables: { grupoModuloId, moduloEstudianteId } });
  return data.certificadoTituloDocumentos;
}

function expectedRow(alias: string, row: TitleDocument, definitions: string[], variables: Record<string, unknown>) {
  definitions.push(`$${alias}Id:Int!`, `$${alias}Pdf:String`, `$${alias}Word:String`, `$${alias}Date:Timestamp`);
  Object.assign(variables, { [`${alias}Id`]: row.id, [`${alias}Pdf`]: row.pdfPath ?? null, [`${alias}Word`]: row.excelPath ?? null, [`${alias}Date`]: row.generadoEn ?? null });
  const fields = [`id:{eq:$${alias}Id}`, `pdfPath:{eq:$${alias}Pdf}`, `excelPath:{eq:$${alias}Word}`, `generadoEn:{eq:$${alias}Date}`];
  if (row.tipoDocumento === "titulo") {
    definitions.push(`$${alias}Number:Int`, `$${alias}Assigned:String`, `$${alias}Code:String`, `$${alias}Plan:String`);
    Object.assign(variables, { [`${alias}Number`]: row.numeroTitulo ?? null, [`${alias}Assigned`]: row.registroTituloAsignado ?? null,
      [`${alias}Code`]: row.codigoInstitucional ?? null, [`${alias}Plan`]: row.claveTituloPlan ?? null });
    fields.push(`numeroTitulo:{eq:$${alias}Number}`, `registroTituloAsignado:{eq:$${alias}Assigned}`, `codigoInstitucional:{eq:$${alias}Code}`,
      `claveTituloPlan:{eq:$${alias}Plan}`);
  }
  return `{${fields.join(",")}}`;
}

async function writeTitleDocuments(operation: "SaveTitleDocuments" | "DeleteTitleDocuments" | "EditTitleRegistration", definitions: string[],
  variables: Record<string, unknown>, statements: string[], ...changes: ReturnType<typeof titleSequenceAdvance>[]) {
  const counters = changes.filter(change => change !== null);
  const bindings = [...definitions, ...counters.flatMap(counter => counter.definitions)];
  const fields = [...statements, ...counters.map(counter => counter.statement)];
  await dataConnect.executeGraphql(`mutation ${operation}(${bindings.join(",")}) @transaction {${fields.join("\n")}}`, {
    variables: Object.assign({}, variables, ...counters.map(counter => counter.variables)),
  });
}

/** Both documents become visible in the same transaction; a concurrent edit aborts the complete pair. */
export async function saveTitleDocuments(documents: PreparedTitleDocument[], previous: TitleDocument[], ...advances: ReturnType<typeof titleSequenceAdvance>[]) {
  if (documents.length !== 2 || !TITLE_DOCUMENT_TYPES.every(type => documents.some(row => row.tipoDocumento === type))) throw new Error("Se necesitan el título y la resolución.");
  const definitions: string[] = [];
  const variables: Record<string, unknown> = {};
  const statements = documents.map((document, index) => {
    const alias = `doc${index}`;
    definitions.push(`$${alias}:CertificadoTituloDocumento_Data! @allow(fields:"tipoDocumento grupoModuloId moduloEstudianteId numeroTitulo anioRegistroTitulo registroTituloAsignado claveTituloPlan codigoInstitucional numeroExpedito anioExpedito semestreCodigo pdfPath pdfUrl excelPath excelUrl generadoEn")`);
    variables[alias] = document;
    const current = previous.find(row => row.tipoDocumento === document.tipoDocumento);
    return current
      ? `${alias}:certificadoTituloDocumento_updateMany(where:${expectedRow(alias, current, definitions, variables)},data:$${alias}) @check(expr:"this == 1",message:"${TITLE_DOCUMENT_CHANGED}")`
      : `${alias}:certificadoTituloDocumento_insert(data:$${alias})`;
  });
  await writeTitleDocuments("SaveTitleDocuments", definitions, variables, statements, ...advances);
}

export async function editTitleRegistration(input: { grupoModuloId: number; moduloEstudianteId: number; documentoId: number | null;
  previousCode: string | null; number: number; draft?: { userId: number; planId: number; dni: string } }) {
  for (let attempt = 0; attempt < TITLE_SEQUENCE_ATTEMPTS; attempt++) {
    const draft = input.draft;
    const documents = (draft && await readTitlePlanDocuments(draft.userId, draft.planId))
      || await readTitleDocuments(input.grupoModuloId, input.moduloEstudianteId);
    const title = documents.find(row => row.tipoDocumento === "titulo");
    if (input.documentoId !== (title?.id ?? null) || (!title && !draft)) {
      throw new https.HttpsError("aborted", TITLE_DOCUMENT_CHANGED);
    }
    const currentCode = title?.registroTituloAsignado ?? title?.codigoInstitucional ?? null;
    if (currentCode !== input.previousCode) throw new https.HttpsError("aborted", TITLE_DOCUMENT_CHANGED);
    const current = titleRegistrationParts(currentCode);
    const year = title ? titleRegistrationYear(title) : titleYear();
    let dni = current?.dni ?? draft?.dni;
    if (!dni && title && year > 0) {
      const { data } = await dataConnect.executeGraphqlRead<{ moduloEstudiante?: { matricula?: { user?: { dni?: string } } } }, { id: number }>(`
        query ReadTitleStudentDni($id: Int!) { moduloEstudiante(id: $id) { matricula { user { dni } } } }
      `, { variables: { id: title.moduloEstudianteId } });
      dni = data.moduloEstudiante?.matricula?.user?.dni?.trim();
    }
    if (!dni || year < 1) throw new https.HttpsError("failed-precondition", "El título necesita DNI y año de registro.");
    const code = `${String(input.number).padStart(4, "0")}-AT-${dni}-${year}`;
    if (code === currentCode && title) return title;

    const counter = await readTitleSequence();
    const occupied = await occupiedTitleNumbers(year);
    if (input.number !== title?.numeroTitulo && occupied.has(input.number)) {
      throw new https.HttpsError("already-exists", `El correlativo ${input.number} ya está asignado a un título del año ${year}.`);
    }
    const definitions = ["$number: Int!", "$year: Int!", "$assigned: String!"];
    const variables: Record<string, unknown> = { number: input.number, year, assigned: code };
    const data = "numeroTitulo: $number, anioRegistroTitulo: $year, registroTituloAsignado: $assigned";
    let statement: string;
    if (title) {
      const where = expectedRow("title", title, definitions, variables);
      statement = `certificadoTituloDocumento_updateMany(where: ${where}, data: { ${data} })
        @check(expr: "this == 1", message: "${TITLE_DOCUMENT_CHANGED}")`;
    } else if (draft) {
      definitions.push("$group: Int!", "$student: Int!", "$plan: String!");
      Object.assign(variables, { group: input.grupoModuloId, student: input.moduloEstudianteId, plan: titlePlanKey(draft.userId, draft.planId) });
      statement = `certificadoTituloDocumento_insert(data: {
        tipoDocumento: "titulo", grupoModuloId: $group, moduloEstudianteId: $student, claveTituloPlan: $plan, ${data}
      })`;
    } else {
      throw new https.HttpsError("aborted", TITLE_DOCUMENT_CHANGED);
    }
    try {
      await writeTitleDocuments("EditTitleRegistration", definitions, variables, [statement],
        changeReleasedTitleNumbers(counter, year, title?.numeroTitulo ?? null, input.number));
      if (title) return { ...title, numeroTitulo: input.number, anioRegistroTitulo: year, registroTituloAsignado: code };
      const saved = (await readTitleDocuments(input.grupoModuloId, input.moduloEstudianteId)).find(row => row.tipoDocumento === "titulo");
      if (!saved) throw new https.HttpsError("aborted", TITLE_DOCUMENT_CHANGED);
      return saved;
    } catch (error) {
      if (!isTitleSequenceConflict(error) && !String(error).includes(TITLE_DOCUMENT_CHANGED)) throw error;
    }
  }
  throw new https.HttpsError("aborted", TITLE_DOCUMENT_CHANGED);
}

export async function removeTitleRegistrationDraft(input: { grupoModuloId: number; moduloEstudianteId: number; documentoId: number; previousCode: string | null }) {
  const documents = await readTitleDocuments(input.grupoModuloId, input.moduloEstudianteId);
  const title = documents.find(row => row.tipoDocumento === "titulo" && row.id === input.documentoId);
  if (!title || title.registroTituloAsignado !== input.previousCode) {
    throw new https.HttpsError("aborted", TITLE_DOCUMENT_CHANGED);
  }
  if (title.generadoEn || title.pdfPath || title.excelPath || !title.registroTituloAsignado) {
    throw new https.HttpsError("failed-precondition", "Solo se puede retirar el correlativo de un título pendiente de generar.");
  }
  try {
    await deleteTitleDocumentRecords([title]);
  } catch (error) {
    if (String(error).includes(TITLE_DOCUMENT_CHANGED)) throw new https.HttpsError("aborted", TITLE_DOCUMENT_CHANGED);
    throw error;
  }
  return { id: title.id, removed: true as const };
}

export async function deleteTitleDocumentRecords(documents: TitleDocument[]) {
  if (!documents.length) return;
  const definitions: string[] = [];
  const variables: Record<string, unknown> = {};
  const statements = documents.map((row, index) => `removed${index}:certificadoTituloDocumento_deleteMany(where:${expectedRow(`doc${index}`, row, definitions, variables)}) @check(expr:"this == 1",message:"${TITLE_DOCUMENT_CHANGED}")`);
  const title = documents.find(row => row.tipoDocumento === "titulo");
  const number = title?.numeroTitulo;
  const resolution = documents.find(row => row.tipoDocumento === "resolucion-expedito");
  const expediente = resolution?.numeroExpedito;
  const year = titleRegistrationYear(title);
  if (isValidTitleNumber(number) && !year) throw new https.HttpsError("failed-precondition", "No se pudo identificar el año del título.");
  for (let attempt = 0; attempt < TITLE_SEQUENCE_ATTEMPTS; attempt++) {
    const [release, releaseExpedito] = await Promise.all([
      isValidTitleNumber(number) ? readTitleSequence().then(counter => changeReleasedTitleNumbers(counter, year, number, null)) : null,
      isValidTitleNumber(expediente) && resolution?.anioExpedito
        ? readTitleSequence("expedito").then(counter => changeReleasedTitleNumbers(counter, resolution.anioExpedito!, expediente, null, "expedito")) : null,
    ]);
    try {
      await writeTitleDocuments("DeleteTitleDocuments", definitions, variables, statements, release, releaseExpedito);
      return;
    } catch (error) {
      if (!isTitleSequenceConflict(error)) throw error;
    }
  }
  throw new Error(TITLE_DOCUMENT_CHANGED);
}
