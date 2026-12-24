import { dayInAppTimeZone, formatDateOnly, getDateOnlyParts } from "../../shared/appDateTime.js";
import { nombreSinMarcaTransitabilidad } from "../core/transitabilidad.js";

export function buildTitleTokens(input: {
  nombres?: string | null; apellidoPaterno?: string | null; apellidoMaterno?: string | null;
  nombreCompleto?: string | null; programa?: string | null; directora?: string | null; tituloAnio?: string | null;
  dni?: string | null; numeroTitulo?: number | null;
  registrationYear?: number;
  resolutionNumber?: number;
  expedienteNumber?: number | null;
  reportNumber?: number;
  modulos: Array<{ titulo?: string | null; horas?: number | null }>;
  generatedAt: Date;
  titleIssueDate?: string | null;
}) {
  const date = getDateOnlyParts(dayInAppTimeZone(input.generatedAt))!;
  const month = new Intl.DateTimeFormat("es-PE", { month: "long", timeZone: "America/Lima" }).format(input.generatedAt).toLocaleLowerCase("es-PE");
  const issueDate = getDateOnlyParts(input.titleIssueDate);
  const issueMonth = issueDate ? formatDateOnly(input.titleIssueDate, { month: "long" }).toLocaleLowerCase("es-PE") : month;
  const titleDate = `${issueDate?.day ?? date.day} días del mes de ${issueMonth} del ${issueDate?.year ?? date.year}`;
  const resolutionDate = `${issueDate?.day ?? date.day} de ${issueMonth} del ${issueDate?.year ?? date.year}`;
  const surnames = [input.apellidoPaterno, input.apellidoMaterno].filter(Boolean).join(" ");
  const nameFirst = input.nombres && surnames ? `${input.nombres} ${surnames}` : input.nombreCompleto;
  const surnameFirst = input.nombres && surnames ? `${surnames}, ${input.nombres}` : input.nombreCompleto;
  const resolutionName = nameFirst && nameFirst.toLocaleLowerCase("es-PE")
    .replace(/(^|[^\p{L}\p{M}\p{N}])(\p{L})/gu, (_match, prefix: string, letter: string) =>
      `${prefix}${letter.toLocaleUpperCase("es-PE")}`,
    );
  const tokens: Record<string, string | number | null | undefined> = {
    "[Apellidos y Nombres]": surnameFirst,
    "[nombres y apellidos]": resolutionName,
    "[programa de estudios]": input.programa,
    "[directora]": input.directora,
    // La plantilla de la resolución ya incluye comillas alrededor del marcador.
    "[nombre del año]": input.tituloAnio?.trim().replace(/^(?:"(.*)"|“(.*)”|«(.*)»)$/, "$1$2$3"),
    "[año]": date.year,
    "[fecha actual larga]": `${date.day} de ${month} del ${date.year}`,
    "22 días del mes de diciembre del 2025": `${date.day} días del mes de ${month} del ${date.year}`,
  };
  input.modulos.forEach((modulo, index) => {
    tokens[`[modulo_${index + 1}]`] = modulo.titulo && nombreSinMarcaTransitabilidad(modulo.titulo);
    tokens[`[horas modulo_${index + 1}]`] = modulo.horas;
  });
  // The supplied resolution uses this legacy marker immediately after [modulo_2].
  tokens["[horas_modulo1]"] = input.modulos[1]?.horas;
  const prefix = `${String(input.numeroTitulo ?? 0).padStart(4, "0")}-AT-`;
  const registrationYear = input.registrationYear ?? date.year;
  const reportNumber = input.reportNumber === undefined ? undefined : String(input.reportNumber).padStart(2, "0");
  return {
    titulo: {
      ...tokens,
      "[fecha larga de emisión de título]": titleDate,
      "22 días del mes de diciembre del 2025": titleDate,
      "[programa de estudios]": input.programa?.toLocaleUpperCase("es-PE"),
      "[año]": registrationYear,
      "0000-AT-": prefix,
      "[dni-estudiante]": input.dni,
      "[codigo registro institucional]": input.dni ? `${prefix}${input.dni}-${registrationYear}` : undefined,
    },
    "resolucion-expedito": {
      ...tokens,
      "[año]": issueDate?.year ?? date.year,
      "[fecha actual larga]": resolutionDate,
      "[fecha res]": resolutionDate,
      "[fecha res}": resolutionDate,
      "[res]": input.resolutionNumber,
      "[num_res]": input.resolutionNumber,
      "[expediente]": input.expedienteNumber ?? "0000",
      "[num_exp]": input.expedienteNumber ?? "0000",
      "[informe]": reportNumber,
      "[num_inf]": reportNumber,
      "programa de estudios]": input.programa,
      "Que don ": "Que ",
      "Que doña ": "Que ",
    },
  };
}

export function programmeResolutionNumber(programme: string) {
  const name = programme.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const programmes: Array<[string, number]> = [
    ["panaderia", 24], ["costura y acabados", 25], ["corte y ensamblaje", 26], ["peluqueria", 27],
    ["soporte", 28], ["articulos de cuero", 29], ["calzado", 30], ["servicios basicos gastronomicos", 31],
  ];
  return programmes.find(([pattern]) => name.includes(pattern))?.[1];
}
