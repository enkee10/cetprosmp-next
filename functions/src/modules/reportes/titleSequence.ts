import { https } from "firebase-functions/v1";
import { dataConnect } from "../core/dataConnectCore.js";

const KEY = "certificadosTitulos.siguienteNumeroTitulo";
const MAX_NEXT_NUMBER = 2_147_483_646;
const SEQUENCE_CHANGED = "Cambió el número de título siguiente.";
export const TITLE_SEQUENCE_ATTEMPTS = 4;

// intValue stays at the next unused number even while previously issued numbers are available.
type CounterRow = { id: number; intValue: number; boolValue: boolean; stringValue: string | null };
type AvailableNumbers = { releasedNumbers: number[]; preferredNumber: number | "regular" | null };
type Counter = CounterRow & AvailableNumbers;
type CounterUpdate = AvailableNumbers & { enabled: boolean; nextUnusedNumber: number };
export type TitleNumberSettings = { enabled: boolean; nextNumber: number };

export async function readTitleSequence(): Promise<Counter | null> {
  const { data } = await dataConnect.executeGraphqlRead<{ appSettings: CounterRow[] }, { key: string }>(`
    query ReadTitleSequence($key: String!) {
      appSettings(where: { settingKey: { eq: $key } }, limit: 1) { id intValue boolValue stringValue }
    }`, { variables: { key: KEY } });
  const row = data.appSettings[0];
  if (!row) return null;
  if (!row.stringValue) return { ...row, releasedNumbers: [], preferredNumber: null };
  const stored: Partial<AvailableNumbers> | null = JSON.parse(row.stringValue);
  if (!Array.isArray(stored?.releasedNumbers) || stored.releasedNumbers.some(number =>
    !Number.isInteger(number) || number < 1 || number >= row.intValue
  )) {
    throw new https.HttpsError("internal", "No se pudieron leer los números de título disponibles.");
  }
  const releasedNumbers = [...new Set(stored.releasedNumbers)].sort((a, b) => a - b);
  const preferred = stored.preferredNumber;
  const preferredNumber = preferred === "regular" || (typeof preferred === "number" && releasedNumbers.includes(preferred))
    ? preferred : null;
  return { ...row, releasedNumbers, preferredNumber };
}

function nextTitleNumber(nextUnusedNumber: number, { releasedNumbers, preferredNumber }: AvailableNumbers) {
  if (preferredNumber === "regular") return nextUnusedNumber;
  return preferredNumber ?? releasedNumbers[0] ?? nextUnusedNumber;
}

export function titleNumberSettings(counter: Counter | null): TitleNumberSettings {
  return counter ? { enabled: counter.boolValue === true, nextNumber: nextTitleNumber(counter.intValue, counter) }
    : { enabled: false, nextNumber: 1 };
}

export function isTitleSequenceConflict(error: unknown) {
  const details = error as { message?: string; errors?: unknown; response?: { data?: unknown } };
  const reason = JSON.stringify([details?.message, details?.errors, details?.response?.data]).toLowerCase();
  return [SEQUENCE_CHANGED.toLowerCase(), "could not serialize", "serialization failure", "deadlock"]
    .some(message => reason.includes(message));
}

function updateCounter(counter: Counter, next: CounterUpdate) {
  const { releasedNumbers, preferredNumber } = next;
  return {
    definitions: ["$titleCounterId: Int!", "$titlePrevious: Int!", "$titleWasEnabled: Boolean!",
      "$titlePreviousAvailable: String", "$titleNext: Int!", "$titleEnabled: Boolean!",
      "$titleAvailable: String", "$titleUpdatedAt: Timestamp!"],
    variables: { titleCounterId: counter.id, titlePrevious: counter.intValue, titleWasEnabled: counter.boolValue,
      titlePreviousAvailable: counter.stringValue ?? null, titleNext: next.nextUnusedNumber, titleEnabled: next.enabled,
      titleAvailable: releasedNumbers.length ? JSON.stringify({ releasedNumbers, preferredNumber }) : null,
      titleUpdatedAt: new Date().toISOString() },
    statement: `appSetting_updateMany(
      where: { id: { eq: $titleCounterId }, intValue: { eq: $titlePrevious }, boolValue: { eq: $titleWasEnabled },
        stringValue: { eq: $titlePreviousAvailable } }
      data: { intValue: $titleNext, boolValue: $titleEnabled, stringValue: $titleAvailable, updatedAt: $titleUpdatedAt }
    ) @check(expr: "this == 1", message: "${SEQUENCE_CHANGED}")`,
  };
}

/** Use a released or new number only when the first numbered copy and its resolution are committed. */
export function titleSequenceAdvance(counter: Counter | null, previousNumber: number | null | undefined) {
  if (!counter?.boolValue || previousNumber != null) return null;
  const number = nextTitleNumber(counter.intValue, counter);
  if (number > MAX_NEXT_NUMBER) {
    throw new https.HttpsError("failed-precondition", "Se alcanzó el límite de numeración de títulos.");
  }
  return updateCounter(counter, {
    enabled: true,
    nextUnusedNumber: number === counter.intValue ? number + 1 : counter.intValue,
    releasedNumbers: counter.releasedNumbers.filter(released => released !== number),
    preferredNumber: null,
  });
}

export function releaseTitleNumber(counter: Counter | null, number: number) {
  if (!counter || !Number.isInteger(number) || number < 1 || number >= counter.intValue) {
    throw new https.HttpsError("failed-precondition", "No se pudo recuperar el correlativo del título.");
  }
  if (counter.releasedNumbers.includes(number)) return null;
  return updateCounter(counter, {
    enabled: counter.boolValue,
    nextUnusedNumber: counter.intValue,
    releasedNumbers: [...counter.releasedNumbers, number].sort((a, b) => a - b),
    preferredNumber: null,
  });
}

export async function updateTitleNumberSettings(enabled: unknown, nextNumber: unknown) {
  if (enabled !== undefined && typeof enabled !== "boolean") {
    throw new https.HttpsError("invalid-argument", "Indica si la numeración de títulos está activada.");
  }
  if (nextNumber !== undefined && (typeof nextNumber !== "number" || !Number.isInteger(nextNumber)
    || nextNumber < 1 || nextNumber > MAX_NEXT_NUMBER)) {
    throw new https.HttpsError("invalid-argument", "Ingresa un número entero positivo para el siguiente título.");
  }
  for (let attempt = 0; attempt < TITLE_SEQUENCE_ATTEMPTS; attempt++) {
    const counter = await readTitleSequence();
    const current = titleNumberSettings(counter);
    if (nextNumber !== undefined && nextNumber < current.nextNumber) {
      throw new https.HttpsError("failed-precondition", `El siguiente número de título debe ser ${current.nextNumber} o mayor.`, current);
    }
    const nextUnusedNumber = counter?.intValue ?? 1;
    const releasedNumbers = counter?.releasedNumbers ?? [];
    if (nextNumber !== undefined && nextNumber < nextUnusedNumber && !releasedNumbers.includes(nextNumber)) {
      throw new https.HttpsError("failed-precondition", "Ese número de título no está disponible.", current);
    }
    const requested = nextNumber ?? current.nextNumber;
    const nextEnabled = enabled ?? current.enabled;
    if (nextEnabled === current.enabled && requested === current.nextNumber) return current;
    const preferredNumber = requested === current.nextNumber ? counter?.preferredNumber ?? null
      : requested >= nextUnusedNumber ? "regular" : requested;
    const next: CounterUpdate = {
      enabled: nextEnabled, nextUnusedNumber: Math.max(requested, nextUnusedNumber),
      releasedNumbers, preferredNumber,
    };
    try {
      if (counter) {
        const { definitions, variables, statement } = updateCounter(counter, next);
        await dataConnect.executeGraphql(`mutation UpdateTitleSequence(${definitions.join(", ")}) @transaction { ${statement} }`, { variables });
      } else {
        await dataConnect.executeGraphql(`
          mutation CreateTitleSequence($key: String!, $number: Int!, $enabled: Boolean!, $now: Timestamp!) {
            appSetting_insert(data: { settingKey: $key, section: "certificadosTitulos", label: "Número de título siguiente",
              intValue: $number, boolValue: $enabled, updatedAt: $now })
          }`, { variables: { key: KEY, number: next.nextUnusedNumber, enabled: next.enabled, now: new Date().toISOString() } });
      }
      return { enabled: nextEnabled, nextNumber: requested };
    } catch (error) {
      if (!isTitleSequenceConflict(error) && (counter || !/duplicate key|unique|already exists/i.test(String(error)))) throw error;
    }
  }
  throw new https.HttpsError("aborted", "La numeración de títulos cambió. Vuelve a guardar la configuración.");
}
