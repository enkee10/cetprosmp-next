# Contexto general del proyecto

## comportamiento CODEX
 - nunca hacer nada que no se te pida explicitamente, sin embargo puedes sugerirlo.
 - priorizar la experiencia de usuario en cuanto a la velocidad de respuesta, economia, evitar codigo redundante ineficiente, sucio o muy parcheado para ahorrar recursos, tener el codigo siempre bien optimizado.
 - Al hacer deploy cuando es function darle timeout de 180 para que no falle, cuando es hosting  darle timeout largo porque usa firebase hosting con next de framework
 - cuando vayas hacer pruebas en local usa siempre el puerto 3001 y no el 3000
 - cuando registres fechas que se muestren convirtiendo el ISO a zona horaria America/Lima

## Estado actual
- Estoy desarrollando el sistema CETPRO con Next.js, Firebase, MUI y GitHub y conectado a workspace de google.
- Como se usa los emuladores de firebase, cualquier consulta sobre estos emuladores y servicios firebase, revisar la documentacion especial para IA en: ./.agents
- Existe una carpeta de conversaciones pasadas en: ./docs/codex/conversaciones Lee la conversacion o conversaciones especificas solo si asi se te pide en la conversacion actual, para darte mayor contexto, si no se te pide no leerlas.
- cuando en la conversacion actual te diga "cerrar" quiero que actualices este archivo mencionando los avances que se lograron en la sección "Avances principales".

## Avances principales
- Ya se está trabajando con Firebase.
- Ya se está corrigiendo la interfaz de listas.
- Ya se está revisando la estructura SQL.
- Ya se esta usando los emuladores de firebase sin problemas.
- Se implementó sincronización de avatar entre la app y Google Workspace (crear/editar usuario).
- Se identificó requisito de permisos/scopes en Domain-Wide Delegation para grupos:
  - https://www.googleapis.com/auth/admin.directory.group.member
  - se crearon endpoints para las entidades/tablas carreras, planes, modulos, paquetes, grupos, turnos, horarios, calendarios, eventos, unidades dicaticas, capacidades terminales, indicador de Capacidad, aprendizajes, actividad, con lista y CRUD incluidos.
  - Se crearon endpoints para registro auxiliar, matricula, Estructura Academica
- Se creo Sistema de Maticula con formulario intranet y formulario suelto para periodo actual y periodo siguiente
- se implemento un sistema de reconocimiento de datos para imagenes de documentos de identidad usando IA gemini 
- Se creo un sistema de detección y corte de documento de identeidad con OpenCV
- Se creo un sistema de recote de fotografia del documento de identidad con google cloud vision API.
- Se creo un sistema de generacion de avatar de usuario usando gemini
- Se creo Sistema de permisos
- Se creo Sistema de gestion Academica
- Se creo Sistema de generacion de documentos de pdf con google run y open office, Nominas y Actas, Certificados y titulos.
- Se implementó Inventarios en Intranet → Registros para el entorno local. Incluye un inventario por ambiente, inventarios de uso exclusivo por docente y fichas de bienes con miniatura y códigos de 6 y 12 dígitos. Se importaron 38 ambientes y 26 docentes a partir del Excel, con la secuencia de talleres corregida desde Confección 1 (T09) y persistencia en el emulador de Firestore.
- Los listados de Inventarios usan la interfaz reutilizable de Matrículas.
- El 10 de diciembre de 2026 se reemplazó el catálogo local de Inventarios con `Datos Inventarios.xlsx`. Se cargaron 46 ambientes con los códigos y nombres del Excel, 85 asignaciones a 32 registros de Personal y 27 inventarios docentes, incluido el de Mary Gloria Lazo Quispe para Panadería y su almacén. El ambiente `A22-ALM-ESCA-DIR` quedó sin responsable porque su celda está vacía. El Excel solo contiene el catálogo de ambientes y responsables, por lo que los inventarios quedaron sin fichas de bienes. Se verificaron las funciones de Inventarios y la importación desde `data/firestore_export`.
- El listado de bienes de cada ambiente o docente en Inventarios se abre en una página completa en una pestaña nueva. La página muestra la ficha de cada bien y permite crearlo, editarlo o trasladarlo según los permisos del usuario.
- Se actualizó la plantilla Word de títulos de programas de estudio en Firebase Storage de producción (`documentos/titulo-programa-estudio.docx`). Se verificó que la copia remota coincide con el archivo original y conserva los permisos del objeto.
- Se reemplazó `documentos/resolucion-expedito.docx` en Firebase Storage de producción. Las resoluciones nuevas muestran los nombres y apellidos del estudiante con la primera letra de cada palabra en mayúscula y el resto en minúscula.
- La Resolución de Expedito completa `[nombre del año]` con el campo Título de la entidad Año correspondiente al año de emisión en la zona horaria de Lima.
- El título de Programa de Estudios muestra el nombre del programa en mayúsculas.
- La Resolución de Expedito usa «don» o «doña» antes del nombre según el sexo registrado del estudiante.
- El título de Programa de Estudios completa el código de registro institucional con el formato `0000-AT-[dni-estudiante]-[año]`. En Configuración → Certificados y títulos → Títulos, el campo «Número de título siguiente» usa un contador propio de títulos. La numeración empieza desactivada. En ese estado se imprime `0000` y el contador conserva su valor. Al activarla, el correlativo avanza junto con el guardado del título y su resolución. Si se vuelve a generar un título numerado con la opción activa, este conserva el número asignado.
- El 10 de diciembre de 2026 se reemplazó `documentos/titulo-programa-estudio.docx` en Firebase Storage de producción con la plantilla que incluye los campos de DNI y año. Se verificó que el archivo guardado coincide con el original adjunto y se respaldó la plantilla anterior.
- Al eliminar un título numerado y su resolución, el correlativo vuelve a estar disponible en la misma transacción. Con la numeración activa se reutiliza primero el menor número liberado, salvo que se elija otro número disponible en Configuración. Al desactivar la numeración se usa `0000` y se conservan los números disponibles.
- El 11 de diciembre de 2026 se reemplazó la plantilla Word de certificados de Programas de Estudios en producción. Los certificados muestran los apellidos y nombres del estudiante y el nombre del programa en mayúsculas. Para 2026-2, el campo de fin de módulo toma el cierre del semestre, actualizado al 17 de diciembre de 2026. Los demás semestres usan la fecha de fin del grupo-módulo cuando está registrada. La fecha de emisión de 2026-2 está registrada para el 18 de diciembre. Se comprobó la plantilla adjunta en el paquete de `generateCertificadosTitulos`, versión 113, y se validaron los campos con un certificado de prueba.
- El 11 de diciembre de 2026 se publicó una revisión de `certificados-plan-estudio.docx` en producción con `generateCertificadosTitulos`, versión 114. Se verificó que la plantilla empaquetada coincide con el archivo adjunto y se comprobó la generación de Word con sus campos.
- Los certificados, títulos, resoluciones de Expedito, actas y nóminas omiten la marca de transitabilidad, como `(Trans.)` y `(Trans. 2)`, en los nombres impresos de carreras y módulos. Se verificó que las siglas del nombre, como `(PFC)`, y la identificación de grupos en los listados se conservan. Se publicó en producción con `generateCertificadosTitulos` versión 115 y `generateReporteDocumento` versión 177.
- El 11 de diciembre de 2026 se publicó otra revisión de `certificados-plan-estudio.docx` en producción con `generateCertificadosTitulos`, versión 116. Se validó la generación del Word y se verificó que la plantilla de la versión activa coincide con el archivo adjunto.
- El 11 de diciembre de 2026 se publicaron dos revisiones de `certificados-plan-estudio.docx` en producción con `generateCertificadosTitulos`, versiones 117 y 118. Se validó la generación de Word y se verificó que la versión activa, 118, contiene exactamente el Word de la última edición adjunta.
- El 11 de diciembre de 2026 se publicó la revisión adjunta de `certificados-plan-estudio.docx` con `generateCertificadosTitulos`, versión 119. Se comprobó la generación de Word y la coincidencia exacta entre el archivo adjunto y el de producción.
- El 11 de diciembre de 2026 se publicó una nueva revisión de `certificados-plan-estudio.docx` con `generateCertificadosTitulos`, versión 120. Se validó la generación de Word y se confirmó que la plantilla publicada coincide exactamente con el adjunto.
- La descarga de Word unido en Certificados y títulos muestra un indicador de progreso mientras se prepara el lote. Al terminar, la misma página inicia la descarga del `.docx` y la función lo entrega como archivo adjunto. Se verificó en Chrome con dos certificados de prueba y se publicó en Hosting (`1b1b409b84419df3`) y en `descargarCertificadosTitulosSeleccionados` versión 90.
- El 14 de diciembre de 2026 se publicó `generateCertificadosTitulos` versión 121. Los certificados nuevos de Programas de Estudios toman el número después de `CM` del orden del módulo. Se corrigieron en producción 22 certificados del módulo 1 del semestre 2026-2 que tenían `CM2`. Se verificaron los códigos en la columna Registro, las descargas de Word y PDF y la conservación de los correlativos y las fechas de emisión. La corrección de certificados emitidos se limitó a esos 22 registros.
- El 17 de diciembre de 2026 se publicó Reportes → Diplomas en producción. El listado usa los filtros de Certificados y muestra a estudiantes de módulos ocupacionales con todas las unidades didácticas aprobadas, independientemente de las PPP. Genera un Diploma de honor de una página en Word y PDF, con el texto «Correspondiente al Módulo Ocupacional», el nombre del docente a cargo y un borde azul inspirado en la web. Se puede visualizar, descargar de forma individual o por lote y eliminar según los permisos de Diplomas. Los semestres habilitados tenían 593 matrículas elegibles en 36 grupos. Se verificó la plantilla en el paquete de `generateCertificadosTitulos` versión 122, la conversión de un ejemplo ficticio con el conversor de producción y la ruta publicada en Hosting versión `250094545f8041bd`.
- El 18 de diciembre de 2026 se publicó el selector de semestres para docentes en Registro Auxiliar. Cada docente puede consultar las notas de sus grupos asignados. El registro pasa a solo lectura al terminar el día de fin del semestre en hora de Lima, incluso si ese semestre sigue configurado como actual. El servidor aplica el cierre a las notas, las fechas del módulo y los cambios de estudiantes y matrículas. Se verificó en el emulador de SQL Connect y en Chrome, y se comprobó la versión de Hosting `7911e07b611f70f1` en ambos dominios. En producción, 2026-2 sigue configurado como actual y cerró el 17 de diciembre.
- El 18 de diciembre de 2026 se publicó «Activar que los docentes puedan ver sus registros de notas de semestres anteriores» en Configuración → Registro Auxiliar. La opción está habilitada por defecto en producción. Al desactivarla y guardar, los docentes solo pueden consultar sus propios registros del semestre actual, incluidos los accesos desde enlaces directos y la vista de impresión. El servidor aplica la configuración y el cierre de edición según la fecha de fin del semestre. Se verificó el guardado y el alcance de ambos estados en Chrome y el emulador de SQL Connect. Se confirmó la versión de Hosting `4cee9225436173b5` en ambos dominios y la versión 103 de `getAppSettings` y `saveAppSettings`.
## Pendientes generales

