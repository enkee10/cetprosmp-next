import { dayInAppTimeZone, getDateOnlyParts } from "../../shared/appDateTime.js";

export function buildTitleTokens(input: {
  nombres?: string | null; apellidoPaterno?: string | null; apellidoMaterno?: string | null;
  nombreCompleto?: string | null; programa?: string | null; directora?: string | null;
  modulos: Array<{ titulo?: string | null; horas?: number | null }>;
  generatedAt: Date;
}) {
  const date = getDateOnlyParts(dayInAppTimeZone(input.generatedAt))!;
  const month = new Intl.DateTimeFormat("es-PE", { month: "long", timeZone: "America/Lima" }).format(input.generatedAt).toLocaleLowerCase("es-PE");
  const surnames = [input.apellidoPaterno, input.apellidoMaterno].filter(Boolean).join(" ");
  const nameFirst = input.nombres && surnames ? `${input.nombres} ${surnames}` : input.nombreCompleto;
  const surnameFirst = input.nombres && surnames ? `${surnames}, ${input.nombres}` : input.nombreCompleto;
  const tokens: Record<string, string | number | null | undefined> = {
    "[Apellidos y Nombres]": surnameFirst,
    "[nombres y apellidos]": nameFirst,
    "[programa de estudios]": input.programa,
    "[directora]": input.directora,
    "[año]": date.year,
    "[fecha actual larga]": `${date.day} de ${month} del ${date.year}`,
    "22 días del mes de diciembre del 2025": `${date.day} días del mes de ${month} del ${date.year}`,
  };
  input.modulos.forEach((modulo, index) => {
    tokens[`[modulo_${index + 1}]`] = modulo.titulo;
    tokens[`[horas modulo_${index + 1}]`] = modulo.horas;
  });
  // The supplied resolution uses this legacy marker immediately after [modulo_2].
  tokens["[horas_modulo1]"] = input.modulos[1]?.horas;
  return tokens;
}
