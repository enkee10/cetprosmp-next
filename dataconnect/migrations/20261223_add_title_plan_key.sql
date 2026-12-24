ALTER TABLE public.certificado_titulo_documentos
  ADD COLUMN IF NOT EXISTS clave_titulo_plan text;

WITH titulos_por_plan AS (
  SELECT DISTINCT ON (matricula.user_id, modulo.plan_id)
    titulo.id, concat(matricula.user_id, ':', modulo.plan_id) AS clave
  FROM public.certificado_titulo_documentos titulo
  JOIN public.modulos_estudiantes estudiante ON estudiante.id = titulo.modulo_estudiante_id
  JOIN public.matriculas matricula ON matricula.id = estudiante.matricula_id
  JOIN public.grupo_modulos grupo_modulo ON grupo_modulo.id = titulo.grupo_modulo_id
  JOIN public.modulos modulo ON modulo.id = grupo_modulo.modulo_id
  WHERE titulo.tipo_documento = 'titulo'
    AND matricula.user_id IS NOT NULL
    AND modulo.plan_id IS NOT NULL
  ORDER BY matricula.user_id, modulo.plan_id,
    (titulo.clave_titulo_plan = concat(matricula.user_id, ':', modulo.plan_id)) DESC NULLS LAST,
    (titulo.pdf_path IS NOT NULL AND titulo.excel_path IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.certificado_titulo_documentos resolucion
      WHERE resolucion.tipo_documento = 'resolucion-expedito'
        AND resolucion.grupo_modulo_id = titulo.grupo_modulo_id
        AND resolucion.modulo_estudiante_id = titulo.modulo_estudiante_id
        AND resolucion.pdf_path IS NOT NULL AND resolucion.excel_path IS NOT NULL
    )) DESC, titulo.id
)
UPDATE public.certificado_titulo_documentos titulo
SET clave_titulo_plan = titulos_por_plan.clave
FROM titulos_por_plan
WHERE titulo.id = titulos_por_plan.id AND titulo.clave_titulo_plan IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.certificado_titulo_documentos reservado
    WHERE reservado.clave_titulo_plan = titulos_por_plan.clave
  );

CREATE UNIQUE INDEX IF NOT EXISTS "certificado_titulo_documentos_claveTituloPlan_uidx"
  ON public.certificado_titulo_documentos (clave_titulo_plan);
