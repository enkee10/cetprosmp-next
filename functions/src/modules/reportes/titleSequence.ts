import { https } from "firebase-functions/v1";
import { dataConnect } from "../core/dataConnectCore.js";
import { dayInAppTimeZone } from "../../shared/appDateTime.js";

const sequences = {
  title: { key: "certificadosTitulos.siguienteNumeroTitulo", label: "Número de título siguiente", start: 1, enabled: false },
  expedito: { key: "certificadosTitulos.siguienteNumeroExpedito", label: "Siguiente número de Resolución de Expedito", start: 670, enabled: true },
};
type SequenceKind = keyof typeof sequences;
const MAX_NEXT_NUMBER = 2_147_483_646;
const SEQUENCE_CHANGED = "Cambió el número de título siguiente.";
export const TITLE_SEQUENCE_ATTEMPTS = 4;

type CounterRow = { id: number; intValue: number; boolValue: boolean; stringValue: string | null; updatedAt: string | null };
type AvailableNumbers = { releasedNumbers: number[]; preferredNumber: number | "regular" | null };
type YearNumbers = Record<string, AvailableNumbers>;
type Counter = CounterRow & { numbersByYear: YearNumbers };
type CounterUpdate = { enabled: boolean; nextUnusedNumber: number; numbersByYear: YearNumbers };
export type TitleNumberSettings = { enabled: boolean; nextNumber: number };

export function titleYear(date: Date = new Date()) {
  return Number(dayInAppTimeZone(date)?.slice(0, 4));
}

export function titleRegistrationParts(code: string | null | undefined) {
  const match = /^(\d+)-AT-([^-]+)-(\d{4})$/.exec(code ?? "");
  return match ? { number: Number(match[1]), dni: match[2], year: Number(match[3]) } : null;
}

export function isValidTitleNumber(number: unknown): number is number {
  return typeof number === "number" && Number.isInteger(number) && number > 0 && number <= MAX_NEXT_NUMBER;
}

function normalizeNumbers(stored?: Partial<AvailableNumbers>): AvailableNumbers {
  const releasedNumbers = stored?.releasedNumbers ?? [];
  if (!Array.isArray(releasedNumbers) || releasedNumbers.some(number => !isValidTitleNumber(number))) {
    throw new https.HttpsError("internal", "No se pudieron leer los números de título disponibles.");
  }
  const preferred = stored?.preferredNumber;
  return {
    releasedNumbers: [...new Set(releasedNumbers)].sort((a, b) => a - b),
    preferredNumber: preferred === "regular" || (typeof preferred === "number" && releasedNumbers.includes(preferred))
      ? preferred : null,
  };
}

export async function readTitleSequence(kind: SequenceKind = "title"): Promise<Counter | null> {
  const { data } = await dataConnect.executeGraphqlRead<{ appSettings: CounterRow[] }, { key: string }>(`
    query ReadTitleSequence($key: String!) {
      appSettings(where: { settingKey: { eq: $key } }, limit: 1) { id intValue boolValue stringValue updatedAt }
    }`, { variables: { key: sequences[kind].key } });
  const row = data.appSettings[0];
  if (!row) return null;
  if (!row.stringValue) return { ...row, numbersByYear: {} };
  const stored: Partial<AvailableNumbers> & { numbersByYear?: YearNumbers } = JSON.parse(row.stringValue);
  // The legacy pool had no year. Its last update supplies the year for those existing entries.
  const numbersByYear = stored.numbersByYear ?? {
    [titleYear(row.updatedAt ? new Date(row.updatedAt) : undefined)]: normalizeNumbers(stored),
  };
  return { ...row, numbersByYear };
}

function availableNumbers(counter: Counter | null, year: number) {
  return normalizeNumbers(counter?.numbersByYear[year]);
}

export async function occupiedTitleNumbers(year: number, kind: SequenceKind = "title") {
  const occupied = new Set<number>();
  const pageSize = 1000;
  let after = 0;
  for (;;) {
    if (kind === "expedito") {
      const { data } = await dataConnect.executeGraphqlRead<
        { certificadoTituloDocumentos: Array<{ id: number; numeroExpedito: number }> }, { year: number; after: number; limit: number }
      >(`
        query OccupiedExpeditoNumbers($year: Int!, $after: Int!, $limit: Int!) {
          certificadoTituloDocumentos(where: { id: { gt: $after }, anioExpedito: { eq: $year }, numeroExpedito: { gt: 0 } },
            orderBy: [{ id: ASC }], limit: $limit) { id numeroExpedito }
        }`, { variables: { year, after, limit: pageSize } });
      for (const row of data.certificadoTituloDocumentos) occupied.add(row.numeroExpedito);
      if (data.certificadoTituloDocumentos.length < pageSize) return occupied;
      after = data.certificadoTituloDocumentos[data.certificadoTituloDocumentos.length - 1].id;
      continue;
    }
    const { data } = await dataConnect.executeGraphqlRead<
      { certificadoTituloDocumentos: Array<{ id: number; numeroTitulo: number; anioRegistroTitulo: number | null;
        codigoInstitucional: string | null; generadoEn: string | null }> }, { year: number; after: number; limit: number }
    >(`
      query OccupiedTitleNumbers($year: Int!, $after: Int!, $limit: Int!) {
        certificadoTituloDocumentos(where: { _and: [
          { id: { gt: $after }, tipoDocumento: { eq: "titulo" }, numeroTitulo: { gt: 0 } },
          { _or: [{ anioRegistroTitulo: { eq: $year } }, { anioRegistroTitulo: { isNull: true } }] }
        ] },
          orderBy: [{ id: ASC }], limit: $limit) { id numeroTitulo anioRegistroTitulo codigoInstitucional generadoEn }
      }`, { variables: { year, after, limit: pageSize } });
    const rows = data.certificadoTituloDocumentos;
    for (const row of rows) {
      const rowYear = row.anioRegistroTitulo ?? titleRegistrationParts(row.codigoInstitucional)?.year
        ?? (row.generadoEn ? titleYear(new Date(row.generadoEn)) : null);
      if (rowYear === year) occupied.add(row.numeroTitulo);
    }
    if (rows.length < pageSize) return occupied;
    after = rows[rows.length - 1].id;
  }
}

function nextRegularNumber(number: number, occupied: Set<number>) {
  while (occupied.has(number)) number++;
  return number;
}

function nextTitleNumber(counter: Counter | null, year: number, occupied: Set<number>, kind: SequenceKind) {
  const { releasedNumbers, preferredNumber } = availableNumbers(counter, year);
  const regular = nextRegularNumber(counter?.intValue ?? sequences[kind].start, occupied);
  if (preferredNumber === "regular") return regular;
  if (preferredNumber !== null && !occupied.has(preferredNumber)) return preferredNumber;
  return releasedNumbers.find(number => !occupied.has(number)) ?? regular;
}

export function titleNumberSettings(counter: Counter | null, year = titleYear(), occupied = new Set<number>(), kind: SequenceKind = "title"): TitleNumberSettings {
  return { enabled: counter?.boolValue ?? sequences[kind].enabled, nextNumber: nextTitleNumber(counter, year, occupied, kind) };
}

export function isTitleSequenceConflict(error: unknown) {
  const details = error as { message?: string; errors?: unknown; response?: { data?: unknown } };
  const reason = JSON.stringify([details?.message, details?.errors, details?.response?.data]).toLowerCase();
  return [SEQUENCE_CHANGED.toLowerCase(), "could not serialize", "serialization failure", "deadlock",
    "duplicate key", "unique constraint", "already exists", "already_exists"].some(message => reason.includes(message));
}

function updateCounter(counter: Counter | null, next: CounterUpdate, kind: SequenceKind) {
  const numbersByYear = Object.fromEntries(Object.entries(next.numbersByYear).filter(([, values]) =>
    values.releasedNumbers.length || values.preferredNumber !== null));
  const definitions: string[] = [];
  const variables: Record<string, string | number | boolean | null> = {};
  const bind = (name: string, type: string, value: string | number | boolean | null) => {
    const key = kind + name;
    definitions.push(`$${key}: ${type}`);
    variables[key] = value;
    return `$${key}`;
  };
  const data = `intValue: ${bind("Next", "Int!", next.nextUnusedNumber)}, boolValue: ${bind("Enabled", "Boolean!", next.enabled)},
    stringValue: ${bind("Available", "String", Object.keys(numbersByYear).length ? JSON.stringify({ numbersByYear }) : null)},
    updatedAt: ${bind("UpdatedAt", "Timestamp!", new Date().toISOString())}`;
  if (!counter) {
    const key = bind("Key", "String!", sequences[kind].key);
    return {
      definitions, variables,
      statement: `${kind}Sequence: appSetting_insert(data: { settingKey: ${key}, section: "certificadosTitulos", label: ${JSON.stringify(sequences[kind].label)}, ${data} })`,
    };
  }
  return {
    definitions, variables,
    statement: `${kind}Sequence: appSetting_updateMany(
      where: { id: { eq: ${bind("CounterId", "Int!", counter.id)} }, intValue: { eq: ${bind("Previous", "Int!", counter.intValue)} },
        boolValue: { eq: ${bind("WasEnabled", "Boolean!", counter.boolValue)} },
        stringValue: { eq: ${bind("PreviousAvailable", "String", counter.stringValue)} },
        updatedAt: { eq: ${bind("PreviousUpdatedAt", "Timestamp", counter.updatedAt)} } }
      data: { ${data} }
    ) @check(expr: "this == 1", message: "${SEQUENCE_CHANGED}")`,
  };
}

export function titleSequenceAdvance(counter: Counter | null, previousNumber: number | null | undefined,
  year = titleYear(), occupied = new Set<number>(), kind: SequenceKind = "title") {
  const settings = titleNumberSettings(counter, year, occupied, kind);
  if (!settings.enabled || previousNumber != null) return null;
  const available = availableNumbers(counter, year);
  const number = settings.nextNumber;
  if (!isValidTitleNumber(number)) {
    throw new https.HttpsError("failed-precondition", "Se alcanzó el límite de numeración de títulos.");
  }
  return updateCounter(counter, {
    enabled: true,
    nextUnusedNumber: counter && available.releasedNumbers.includes(number) && available.preferredNumber !== "regular" ? counter.intValue : number + 1,
    numbersByYear: { ...counter?.numbersByYear, [year]: {
      releasedNumbers: available.releasedNumbers.filter(released => released !== number), preferredNumber: null,
    } },
  }, kind);
}

export function changeReleasedTitleNumbers(counter: Counter | null, year: number, released: number | null, assigned: number | null, kind: SequenceKind = "title") {
  const available = availableNumbers(counter, year);
  const numbers = available.releasedNumbers.filter(number => number !== assigned);
  if (isValidTitleNumber(released) && released !== assigned && !numbers.includes(released)) numbers.push(released);
  numbers.sort((a, b) => a - b);
  return updateCounter(counter, {
    enabled: counter?.boolValue ?? sequences[kind].enabled,
    nextUnusedNumber: counter?.intValue ?? sequences[kind].start,
    numbersByYear: { ...counter?.numbersByYear, [year]: {
      releasedNumbers: numbers, preferredNumber: released !== null || available.preferredNumber === assigned ? null : available.preferredNumber,
    } },
  }, kind);
}

export async function updateTitleNumberSettings(enabled: unknown, nextNumber: unknown, kind: SequenceKind = "title") {
  if (enabled !== undefined && typeof enabled !== "boolean") {
    throw new https.HttpsError("invalid-argument", "Indica si la numeración de títulos está activada.");
  }
  if (nextNumber !== undefined && !isValidTitleNumber(nextNumber)) {
    throw new https.HttpsError("invalid-argument", "Ingresa un número entero positivo para el siguiente título.");
  }
  const year = titleYear();
  for (let attempt = 0; attempt < TITLE_SEQUENCE_ATTEMPTS; attempt++) {
    const counter = await readTitleSequence(kind);
    const occupied = await occupiedTitleNumbers(year, kind);
    const current = titleNumberSettings(counter, year, occupied, kind);
    if (nextNumber !== undefined && nextNumber < current.nextNumber) {
      throw new https.HttpsError("failed-precondition", `El siguiente número de título debe ser ${current.nextNumber} o mayor.`, current);
    }
    const nextUnusedNumber = counter?.intValue ?? sequences[kind].start;
    const { releasedNumbers, preferredNumber } = availableNumbers(counter, year);
    if (nextNumber !== undefined && (occupied.has(nextNumber) || (nextNumber < nextUnusedNumber && !releasedNumbers.includes(nextNumber)))) {
      throw new https.HttpsError("failed-precondition", "Ese número de título no está disponible.", current);
    }
    const requested = nextNumber ?? current.nextNumber;
    const nextEnabled = enabled ?? current.enabled;
    if (nextEnabled === current.enabled && requested === current.nextNumber) return current;
    const chosen = requested === current.nextNumber ? preferredNumber : releasedNumbers.includes(requested) ? requested : "regular";
    const next: CounterUpdate = {
      enabled: nextEnabled, nextUnusedNumber: requested !== current.nextNumber && chosen === "regular" ? requested : nextUnusedNumber,
      numbersByYear: { ...counter?.numbersByYear, [year]: { releasedNumbers, preferredNumber: chosen } },
    };
    try {
      const { definitions, variables, statement } = updateCounter(counter, next, kind);
      await dataConnect.executeGraphql(`mutation UpdateTitleSequence(${definitions.join(", ")}) @transaction { ${statement} }`, { variables });
      return { enabled: nextEnabled, nextNumber: requested };
    } catch (error) {
      if (!isTitleSequenceConflict(error)) throw error;
    }
  }
  throw new https.HttpsError("aborted", "La numeración de títulos cambió. Vuelve a guardar la configuración.");
}
