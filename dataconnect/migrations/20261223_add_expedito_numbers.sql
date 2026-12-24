ALTER TABLE public.certificado_titulo_documentos
  ADD COLUMN IF NOT EXISTS anio_expedito integer,
  ADD COLUMN IF NOT EXISTS numero_expedito integer;

CREATE UNIQUE INDEX IF NOT EXISTS "certificado_titulo_documentos_anioExpedito_numeroExpedito_uidx"
  ON public.certificado_titulo_documentos (anio_expedito, numero_expedito);

INSERT INTO public.app_settings (setting_key, section, label, int_value, bool_value, updated_at)
VALUES
  ('certificadosTitulos.siguienteNumeroExpedito', 'certificadosTitulos', 'Siguiente número de Resolución de Expedito', 670, true, now()),
  ('certificadosTitulos.numeroInformeExpedito', 'certificadosTitulos', 'Número de resolución de Expedito', 9, null, now())
ON CONFLICT (setting_key) DO NOTHING;
