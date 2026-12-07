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
- Los listados de Inventarios usan la interfaz reutilizable de Matrículas. La lista de bienes se abre en el componente Modal1 con tamaño lg al seleccionar un ambiente o docente.
- Se actualizó la plantilla Word de títulos de programas de estudio en Firebase Storage de producción (`documentos/titulo-programa-estudio.docx`). Se verificó que la copia remota coincide con el archivo original y conserva los permisos del objeto.
- Se reemplazó `documentos/resolucion-expedito.docx` en Firebase Storage de producción. Las resoluciones nuevas muestran los nombres y apellidos del estudiante con la primera letra de cada palabra en mayúscula y el resto en minúscula.
- La Resolución de Expedito completa `[nombre del año]` con el campo Título de la entidad Año correspondiente al año de emisión en la zona horaria de Lima.
- El título de Programa de Estudios muestra el nombre del programa en mayúsculas.
- La Resolución de Expedito usa «don» o «doña» antes del nombre según el sexo registrado del estudiante.
## Pendientes generales

