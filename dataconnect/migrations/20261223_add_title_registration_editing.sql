ALTER TABLE public.certificado_titulo_documentos
  ADD COLUMN IF NOT EXISTS anio_registro_titulo integer,
  ADD COLUMN IF NOT EXISTS registro_titulo_asignado text;

UPDATE public.certificado_titulo_documentos
SET numero_titulo = nullif(numero_titulo, 0),
    anio_registro_titulo = coalesce(
      substring(codigo_institucional from '^[0-9]+-AT-[^-]+-([0-9]{4})$')::integer,
      extract(year from generado_en at time zone 'America/Lima')::integer
    )
WHERE tipo_documento = 'titulo'
  AND anio_registro_titulo IS NULL
  AND (generado_en IS NOT NULL OR codigo_institucional IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS "certificado_titulo_documentos_anioRegistitulo_numeroTitulo_uidx"
  ON public.certificado_titulo_documentos (anio_registro_titulo, numero_titulo);
