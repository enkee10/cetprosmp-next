import { dataConnect } from "../core/dataConnectCore.js";
import { approvedCertificateCandidates, type CertificateCandidate } from "./certificateEligibility.js";

export type TitleCandidate = {
  grupoModuloId: number; moduloId: number; matriculaId: number; planId: number; userId: number;
};

export const TITLE_PLAN_REQUIREMENTS_QUERY = `query TitlePlanRequirements($plans:[Int!]!) {
  planModulos(where:{planId:{in:$plans}},limit:50000) {planId moduloId}
  modulos(where:{planId:{in:$plans}},limit:50000) {id planId}
}`;

export const TITLE_STUDENT_HISTORY_QUERY = `query TitleStudentHistory($users:[Int!]!,$modules:[Int!]!) {
  modulosEstudiantes(where:{matricula:{userId:{in:$users}},moduloId:{in:$modules}},limit:50000) {
    matriculaId moduloId
    matricula {userId archivado}
    practices:efsrtPppEstudiantes_on_moduloEstudiante(limit:1000) {
      grupoModuloId promedioFinal
      grupoModulo {moduloId grupo {semestreId}}
    }
  }
}`;

/** A title requires a complete, passing attempt (units AND EFSRT) in every plan module.
 * Match the person across semester enrollments; list filters must not restrict their history.
 * The certificate setting that bypasses EFSRT never applies to titles.
 */
export async function approvedTitleCandidates(candidates: TitleCandidate[]) {
  const approved = new Set<string>();
  if (!candidates.length) return approved;
  const { data: catalog } = await dataConnect.executeGraphql<{
    planModulos: Array<{ planId: number; moduloId: number }>;
    modulos: Array<{ id: number; planId: number }>;
  }, { plans: number[] }>(TITLE_PLAN_REQUIREMENTS_QUERY, {
    variables: { plans: [...new Set(candidates.map(row => row.planId))] },
  });
  if (catalog.planModulos.length === 50000 || catalog.modulos.length === 50000) {
    throw new Error("El programa supera el límite de consulta de módulos para títulos.");
  }
  const linked = new Map<number, Set<number>>();
  const direct = new Map<number, Set<number>>();
  const add = (map: Map<number, Set<number>>, planId: number, moduloId: number) => {
    const modules = map.get(planId) ?? new Set<number>();
    modules.add(moduloId); map.set(planId, modules);
  };
  for (const row of catalog.planModulos) add(linked, row.planId, row.moduloId);
  for (const row of catalog.modulos) add(direct, row.planId, row.id);
  // Use the same module catalogue as the title and its resolution templates.
  const required = new Map(candidates.map(row => [row.planId, linked.get(row.planId) ?? direct.get(row.planId) ?? new Set<number>()]));
  const modules = [...new Set([...required.values()].flatMap(ids => [...ids]))];
  if (!modules.length) return approved;
  const { data: history } = await dataConnect.executeGraphql<{
    modulosEstudiantes: Array<{
      matriculaId: number; moduloId: number;
      matricula: { userId: number | null; archivado: boolean | null };
      practices: Array<{
        grupoModuloId: number; promedioFinal: number | null;
        grupoModulo: { moduloId: number; grupo: { semestreId: number | null } };
      }>;
    }>;
  }, { users: number[]; modules: number[] }>(TITLE_STUDENT_HISTORY_QUERY, {
    variables: { users: [...new Set(candidates.map(row => row.userId))], modules },
  });
  if (history.modulosEstudiantes.length === 50000 || history.modulosEstudiantes.some(row => row.practices.length === 1000)) {
    throw new Error("El historial supera el límite de consulta de títulos.");
  }
  const attempts: Array<CertificateCandidate & { userId: number }> = [];
  for (const row of history.modulosEstudiantes) {
    if (row.matricula.archivado || !row.matricula.userId) continue;
    for (const practice of row.practices) {
      if (typeof practice.promedioFinal !== "number" || !Number.isFinite(practice.promedioFinal) || practice.promedioFinal < 13) continue;
      const semestreId = practice.grupoModulo.grupo.semestreId;
      if (!semestreId || practice.grupoModulo.moduloId !== row.moduloId) continue;
      attempts.push({ grupoModuloId: practice.grupoModuloId, moduloId: row.moduloId,
        matriculaId: row.matriculaId, semestreId, occupational: false, userId: row.matricula.userId });
    }
  }
  const passed = await approvedCertificateCandidates(attempts);
  const passedByUser = new Map<number, Set<number>>();
  const passedAnchors = new Set<string>();
  for (const attempt of attempts) {
    if (!passed.has(`${attempt.grupoModuloId}:${attempt.matriculaId}`)) continue;
    const modules = passedByUser.get(attempt.userId) ?? new Set<number>();
    modules.add(attempt.moduloId); passedByUser.set(attempt.userId, modules);
    passedAnchors.add(`${attempt.userId}:${attempt.moduloId}:${attempt.grupoModuloId}:${attempt.matriculaId}`);
  }
  for (const candidate of candidates) {
    const modules = required.get(candidate.planId)!;
    if (modules.size && modules.has(candidate.moduloId)
      && passedAnchors.has(`${candidate.userId}:${candidate.moduloId}:${candidate.grupoModuloId}:${candidate.matriculaId}`)
      && [...modules].every(id => passedByUser.get(candidate.userId)?.has(id))) {
      approved.add(`${candidate.grupoModuloId}:${candidate.matriculaId}`);
    }
  }
  return approved;
}
