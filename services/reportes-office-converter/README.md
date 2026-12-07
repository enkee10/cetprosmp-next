# Reportes Office Converter

Servicio Cloud Run para convertir los archivos Word y Excel generados por Functions a PDF con LibreOffice en modo headless.

## Endpoints

- `GET /health`: verifica que LibreOffice este disponible.
- `POST /convert` recibe el binario de un `.docx` o `.xlsx` con su tipo MIME y devuelve `application/pdf`.

## Variables

- `OFFICE_BIN`: binario de LibreOffice. Por defecto busca `soffice`, `libreoffice`
  u `openoffice`.
- `OFFICE_CONVERT_TIMEOUT_SECONDS`: timeout de conversion. Por defecto `180`.
- `OFFICE_CONVERTER_TOKEN`: token opcional. Si existe, exige
  `Authorization: Bearer <token>`.

## Fuente de las plantillas

Antes de construir la imagen, copia `C:\Windows\Fonts\MTCORSVA.TTF` a
`services/reportes-office-converter/fonts/MTCORSVA.TTF`. El archivo de fuente no
se guarda en Git; debe incluirse en el contexto de construcción de Docker.

La imagen instala Monotype Corsiva y comprueba que Fontconfig la reconoce por su
nombre. Así LibreOffice puede conservarla e incorporarla a los PDF.

## Deploy

```bash
gcloud run deploy reportes-office-converter \
  --source services/reportes-office-converter \
  --region us-central1 \
  --project cetprosmp-2026 \
  --no-allow-unauthenticated \
  --memory 2Gi \
  --cpu 2 \
  --concurrency 1 \
  --timeout 300
```

Luego configura Functions:

```bash
REPORTES_OFFICE_CONVERTER_URL=https://...
REPORTES_OFFICE_CONVERTER_IAM=true
```
