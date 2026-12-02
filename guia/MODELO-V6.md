# Modelo V6 en el portal

Reglas acordadas con HR el 25-11-2026 y aclaradas el 26-11-2026. Reemplazan el modelo anterior del portal, que derivaba el nivel de la nota de cada evaluador. Este documento es la fuente para el código: si una regla cambia, se cambia acá primero.

## El proceso, en orden

1. **Nivelación.** El líder asigna a cada habilidad del cargo el nivel en el que está la persona hoy (Básico, Intermedio, Avanzado o Experto). Puede hacerlo solo y mostrarlo después, o al lado de la persona. Ve la descripción de cada nivel para comparar. El par no participa.
2. **Evaluación de desempeño.** Tres personas califican cada habilidad de 1 a 5, en pasos de 0,1: la persona (autoevaluación), su líder y un par. El líder elige al par. El 1 es el mínimo: una celda vacía significa «sin calificar», nunca 0.
3. **Comentarios.** Obligatorios cuando la nota es menor a 3, para cualquiera de los tres. Opcionales en los demás casos. Hay uno por habilidad y por evaluador.
4. **Evaluación ciega.** Mientras se evalúa, nadie ve las notas ni los comentarios de los otros dos. Antes de terminar, el líder solo ve el nivel asignado y quién ya envió.
5. **Revisión.** Cuando los tres terminan, el líder ve todas las notas y todos los comentarios.
6. **Aprobación.** El líder aprueba y cierra la evaluación. Desde ese momento la persona ve sus números: las notas de los tres y los resultados. No ve los comentarios ni las sugerencias. Una evaluación aprobada ya no se edita; quien administra puede reabrirla.
7. **Plan 70/20/10.** El líder elige hasta dos prioridades activas por categoría (funciones, habilidades blandas y técnicas). Cada prioridad tiene:
   - **70 % experiencia** y **20 % mentoría**: una sugerencia de solo lectura y la propuesta propia, que es obligatoria y no puede ser igual a la sugerencia;
   - **10 % formación**: cursos de LinkedIn Learning elegidos de una lista;
   - un estado por acción: Sin empezar, En curso, Completado o Cancelado.
   Una prioridad cancelada libera su cupo para abrir otra.

Quien administra ve todo, siempre.

## Los cálculos

Hay dos resultados y no se mezclan.

| | Nivel | Desempeño |
|---|---|---|
| Qué mide | Dónde está la persona frente al cargo | Cómo está aplicando lo que sabe |
| De dónde sale | La nivelación del líder | Las notas de 1 a 5 |
| Por habilidad | El nivel asignado | Promedio simple de los evaluadores que calificaron |
| Por categoría | Promedio de los valores del nivel: Básico 40, Intermedio 70, Avanzado 85, Experto 100 | Promedio de las habilidades |
| General | Ponderado: funciones 50 %, blandas 25 %, técnicas 25 %. Rangos: Básico 40–60, Intermedio 61–75, Avanzado 76–90, Experto 91–100 | Ponderado 50/25/25 |
| Contra lo esperado | El nivel requerido del cargo, con la misma fórmula | — |

Los tres evaluadores pesan lo mismo. Los pesos de categoría viven en la hoja Modelo para poder cambiarlos por área más adelante.

**Matriz de 9 casillas.** Desempeño = promedio de funciones (1 a 5). Potencial = promedio de habilidades blandas y técnicas, 50/50. Cortes: 4 o más es Alto, 3 o más es Medio, menos de 3 es Bajo.

**Diagnóstico por habilidad** (insumo para las sugerencias del plan), cruzando nivel frente al requerido y desempeño:

| | Desempeño bajo (< 3) | Desempeño bueno (≥ 3) |
|---|---|---|
| Por debajo del nivel | Prioridad: subir conocimiento y aplicarlo | Buena disposición; le falta conocimiento o habilidades de soporte |
| En el nivel | Sabe lo necesario, pero no lo está aplicando | En lo esperado |
| Por encima del nivel | Tiene el conocimiento, no lo está aplicando | Fortaleza: posible especialización |

## Dónde vive cada cosa

- **Excel de datos** (`CDP-Datos.xlsx` en OneDrive). Tablas nuevas o con cambios:
  - `Nivelacion`: ronda, persona, habilidad, nivel, autor y fecha;
  - `Evaluaciones`: suma la columna `comentario` y acepta decimales;
  - `Cierres`: aprobación de cada evaluación;
  - `Prioridades`: reemplaza a `Planes`.
- **IA** (sugerencias del plan y temas de cursos), **en diferido**: nadie necesita acceso a n8n y el navegador nunca lo llama.
  - Se pide una sugerencia cuando el líder agrega una prioridad, y solas al aprobar una evaluación para las brechas más grandes (`ia_al_aprobar`, 3 por defecto). Queda una fila «pendiente» en la tabla `SugerenciasIA`, que el script crea si no existe.
  - Cada 5 minutos, el workflow de n8n (`n8n/cdp-sugerencias.json`) pide al flujo las pendientes con su clave de servicio, las pasa por Bedrock y devuelve el resultado. El contexto va sin nombres ni correos.
  - El portal lee el resultado como cualquier otro dato. Lo ven el líder de la persona y la administración; **la persona no ve las sugerencias**, ni con la evaluación aprobada.
  - La clave de servicio vive en la hoja Config (`ia_clave`) y en una credencial de n8n. No viaja al navegador ni se cambia desde el portal. Sin ella, la sugerencia sale del diagnóstico de la tabla anterior.
  - Si Bedrock falla, la solicitud se reintenta hasta 3 veces; después el líder ve el error y puede volver a pedirla.
- **Importación de Excel ya diligenciados**: una pantalla de administración lee cada archivo dentro del navegador, uno por uno. El archivo no se sube a ningún lado: solo viajan los datos ya leídos, por HTTPS, después de que quien administra los revisa.

## Pendiente

- Ruta de carrera (la imagen del organigrama del reporte): se define al final.
- DISC: solo quien administra lo sube; el líder lo ve si existe.
- Ingreso con código por Teams y sesión de 90 días.
- Paso a producción en el OneDrive de HR.
