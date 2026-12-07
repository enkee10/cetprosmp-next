import { dataConnect } from "../core/dataConnectCore.js";

export const TITLE_DOCUMENT_TYPES = ["titulo", "resolucion-expedito"] as const;
export const TITLE_DOCUMENT_CHANGED = "El título o su resolución cambiaron. Actualiza la lista y vuelve a intentarlo.";
export type TitleDocument = {
  id: number; tipoDocumento: string; grupoModuloId: number; moduloEstudianteId: number;
  semestreCodigo?: string | null; pdfPath?: string | null; pdfUrl?: string | null;
  excelPath?: string | null; excelUrl?: string | null; generadoEn?: string | null;
};
type PreparedTitleDocument = Omit<TitleDocument, "id">;

export async function readTitleDocuments(grupoModuloId: number, moduloEstudianteId: number) {
  const { data } = await dataConnect.executeGraphql<{ certificadoTituloDocumentos: TitleDocument[] }, { grupoModuloId: number; moduloEstudianteId: number }>(`
    query ReadTitleDocuments($grupoModuloId:Int!, $moduloEstudianteId:Int!) {
      certificadoTituloDocumentos(where:{grupoModuloId:{eq:$grupoModuloId},moduloEstudianteId:{eq:$moduloEstudianteId},tipoDocumento:{in:["titulo","resolucion-expedito"]}},limit:2) {
        id tipoDocumento grupoModuloId moduloEstudianteId semestreCodigo pdfPath pdfUrl excelPath excelUrl generadoEn
      }
    }`, { variables: { grupoModuloId, moduloEstudianteId } });
  return data.certificadoTituloDocumentos;
}

function expectedRow(alias: string, row: TitleDocument, definitions: string[], variables: Record<string, unknown>) {
  definitions.push(`$${alias}Id:Int!`, `$${alias}Pdf:String`, `$${alias}Word:String`, `$${alias}Date:Timestamp`);
  Object.assign(variables, { [`${alias}Id`]: row.id, [`${alias}Pdf`]: row.pdfPath ?? null, [`${alias}Word`]: row.excelPath ?? null, [`${alias}Date`]: row.generadoEn ?? null });
  return `{id:{eq:$${alias}Id},pdfPath:{eq:$${alias}Pdf},excelPath:{eq:$${alias}Word},generadoEn:{eq:$${alias}Date}}`;
}

/** Both documents become visible in the same transaction; a concurrent edit aborts the complete pair. */
export async function saveTitleDocuments(documents: PreparedTitleDocument[], previous: TitleDocument[]) {
  if (documents.length !== 2 || !TITLE_DOCUMENT_TYPES.every(type => documents.some(row => row.tipoDocumento === type))) throw new Error("Se necesitan el título y la resolución.");
  const definitions: string[] = [];
  const variables: Record<string, unknown> = {};
  const statements = documents.map((document, index) => {
    const alias = `doc${index}`;
    definitions.push(`$${alias}:CertificadoTituloDocumento_Data! @allow(fields:"tipoDocumento grupoModuloId moduloEstudianteId semestreCodigo pdfPath pdfUrl excelPath excelUrl generadoEn")`);
    variables[alias] = document;
    const current = previous.find(row => row.tipoDocumento === document.tipoDocumento);
    return current
      ? `${alias}:certificadoTituloDocumento_updateMany(where:${expectedRow(alias, current, definitions, variables)},data:$${alias}) @check(expr:"this == 1",message:"${TITLE_DOCUMENT_CHANGED}")`
      : `${alias}:certificadoTituloDocumento_insert(data:$${alias})`;
  });
  await dataConnect.executeGraphql(`mutation SaveTitleDocuments(${definitions.join(",")}) @transaction {${statements.join("\n")}}`, { variables });
}

export async function deleteTitleDocumentRecords(documents: TitleDocument[]) {
  if (!documents.length) return;
  const definitions: string[] = [];
  const variables: Record<string, unknown> = {};
  const statements = documents.map((row, index) => `removed${index}:certificadoTituloDocumento_deleteMany(where:${expectedRow(`doc${index}`, row, definitions, variables)}) @check(expr:"this == 1",message:"${TITLE_DOCUMENT_CHANGED}")`);
  await dataConnect.executeGraphql(`mutation DeleteTitleDocuments(${definitions.join(",")}) @transaction {${statements.join("\n")}}`, { variables });
}
