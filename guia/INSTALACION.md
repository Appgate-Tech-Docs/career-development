# Instalación: Excel en OneDrive, flujo de Power Automate y GitHub Pages

Tiempo estimado: 45 minutos la primera vez. Hace falta:

- Una cuenta de Microsoft 365 con Power Automate **Premium** (el disparador HTTP lo es).
- Un buzón desde el cual salen los códigos de ingreso. Lo ideal es un buzón compartido, por ejemplo `desarrollo-carrera@…`, para que los correos no salgan a nombre de una persona.
- Permiso de administración sobre el repositorio `Appgate-Tech-Docs/career-development` para activar Pages.

La cuenta dueña del flujo debería ser una cuenta de servicio o de equipo, no la de una persona. Si esa persona se va de la empresa, el flujo deja de funcionar.

---

## 1. Subir el Excel a OneDrive

1. Toma `excel/CDP-Datos-prueba.xlsx` del repositorio.
2. Súbelo al OneDrive de la cuenta dueña del flujo, por ejemplo en `/CDP/CDP-Datos.xlsx`.
3. **No lo compartas con nadie que no deba ver todo.** El archivo tiene las evaluaciones de todas las personas, y las hojas `Sesiones` y `Codigos` permiten entrar como cualquiera. Quien tenga el archivo tiene acceso total.

El libro tiene una hoja por tabla, y cada hoja tiene una tabla de Excel con su mismo nombre. No cambies los nombres de las hojas, de las tablas ni de los encabezados: el script los busca por nombre.

## 2. Crear el Office Script

1. Abre `CDP-Datos.xlsx` en Excel para la web.
2. Ve a la pestaña **Automatizar** y elige **Nuevo script**.
3. Borra el contenido de ejemplo y pega **todo** el archivo `servidor/motor.ts`.
4. Guárdalo con el nombre **`CDP-Motor`**.

No lo ejecutes desde Excel: el script espera los parámetros que le pasa el flujo, y sin ellos responde un error.

Cada vez que cambie `servidor/motor.ts` en el repositorio, hay que repetir el paso 3 sobre el mismo script.

## 3. Crear el flujo

En Power Automate, crea un **Flujo de nube instantáneo** y elige como disparador **Cuando se recibe una solicitud HTTP** (*When an HTTP request is received*). Luego arma estos pasos:

### 3.1 Disparador: Cuando se recibe una solicitud HTTP

- **Quién puede desencadenar el flujo:** *Cualquiera* (*Anyone*). El front no puede presentar credenciales de Microsoft. Por eso la seguridad está en la sesión que valida el script en cada petición.
- **Método:** `POST`.
- **Esquema JSON del cuerpo:** déjalo vacío. El front envía texto, no JSON tipado.
- **No actives el Control de simultaneidad** en la Configuración del disparador. Power Automate no lo permite en un flujo que tiene una acción Respuesta y no deja guardar (`InvalidConcurrencyConfiguration`). Si ya lo activaste y no se puede apagar, elimina el disparador y vuelve a crearlo; las expresiones `triggerBody()` siguen funcionando.

  Sin ese control, dos peticiones pueden ejecutar el script al mismo tiempo. El script lo tolera: nunca borra ni reordena filas, agrega al final, y al modificar escribe solo las celdas que cambiaron. Así una ejecución no pisa lo que la otra cambió en otra columna. El único choque posible es que dos administradores cambien el mismo campo del mismo registro en el mismo segundo, y en ese caso queda el último, con los dos cambios en la auditoría.

### 3.2 Acción: Excel Online (Business) → Ejecutar script

- **Ubicación:** OneDrive para la Empresa.
- **Biblioteca de documentos:** OneDrive.
- **Archivo:** `/CDP/CDP-Datos.xlsx`.
- **Script:** `CDP-Motor`.
- **peticion:** la expresión `string(triggerBody())`
- **entropia:** la expresión `concat(guid(), guid(), guid())`

  El script usa la entropía para generar los códigos y los tokens de sesión. Sin ella, el ingreso no funciona.

- En **Configuración** de esta acción, activa **Salidas seguras** (*Secure outputs*). Sin eso, el historial de ejecuciones del flujo muestra los códigos de ingreso y los tokens de sesión.

### 3.3 Acción: Redactar (Compose), con el nombre `Salida`

- **Entradas:** `json(outputs('Ejecutar_script')?['body/result'])`

  Si la acción del paso 3.2 quedó con otro nombre, ajusta `Ejecutar_script` en la expresión.

### 3.4 Condición: ¿hay código que enviar?

- La condición es `outputs('Salida')?['correo']` **no es igual a** `null`. Escribe `null` como expresión, no como texto.
- La rama No queda vacía.

El código puede llegar por correo o por Teams. El script prepara los dos textos en cada envío; el flujo decide cuál manda.

**Por correo.** En la rama Sí, agrega Office 365 Outlook → **Enviar un correo electrónico desde un buzón compartido (V2)**, o **Enviar un correo electrónico (V2)** si no hay buzón compartido:

- **Para:** `outputs('Salida')?['correo']?['para']`
- **Asunto:** `outputs('Salida')?['correo']?['asunto']`
- **Cuerpo:** `outputs('Salida')?['correo']?['html']`
- Activa **Entradas seguras** en esta acción.

**Por Teams, con el correo de respaldo.** Si el flujo ya existe con el correo, se cambia así:

1. En la rama Sí, **antes** de la acción de correo, agrega Microsoft Teams → **Publicar mensaje en un chat o canal** y ponle el nombre `Enviar por Teams`:
   - **Publicar como:** Flow bot
   - **Publicar en:** Chat con el bot de flujo
   - **Destinatario:** `outputs('Salida')?['correo']?['para']`
   - **Mensaje:** `outputs('Salida')?['correo']?['teams']`
   - En los tres puntos › **Configuración**, activa **Entradas seguras** y **Salidas seguras**: el mensaje lleva el código.
2. En la acción de correo, abre los tres puntos › **Configurar ejecución después de** y marca solo **ha fallado** y **ha agotado el tiempo de espera** de `Enviar por Teams`. Así el correo sale solo si Teams no pudo, por ejemplo a quien no tiene Teams.
3. Guarda y prueba con tu correo: el código llega en un chat con **Power Automate** dentro de Teams.
4. En `docs/config.js`, cambia `CANAL_CODIGO` a `'teams'` y publica. Solo cambia los textos de la pantalla de ingreso.

Para volver al correo: elimina `Enviar por Teams` (la acción de correo vuelve a correr siempre) y deja `CANAL_CODIGO` en `'correo'`.

### 3.5 Acción: Respuesta (Response)

Va después de la condición.

- **Código de estado:** `200`
- **Encabezados:**
  - `Content-Type`: `application/json`
  - `Access-Control-Allow-Origin`: `https://appgate-tech-docs.github.io`
- **Cuerpo:** `outputs('Salida')?['respuesta']`

**Importante:** el cuerpo es solo `respuesta`, nunca toda la `Salida`. La `Salida` trae el código de ingreso, y si se devuelve al navegador, cualquiera puede entrar como cualquier persona.

### 3.6 Respuesta de error

Agrega una segunda acción **Respuesta**, en paralelo a la anterior, configurada para ejecutarse solo si **Ejecutar script** falla o agota el tiempo. En *Configurar ejecución después de* marca *ha fallado* y *ha agotado el tiempo de espera*.

- **Código de estado:** `200`
- **Encabezados:** los mismos dos del paso 3.5.
- **Cuerpo:**

  ```json
  {"ok": false, "error": {"codigo": "servidor", "mensaje": "El servidor no pudo procesar la solicitud. Inténtalo de nuevo en un momento."}}
  ```

### 3.7 Guardar y copiar la URL

Guarda el flujo. El disparador muestra la **URL de HTTP POST**: cópiala.

## 4. Conectar el front

1. En el repositorio, abre `docs/config.js` y pega la URL:

   ```js
   export const API_URL = 'https://prod-00.westus.logic.azure.com:443/workflows/…';
   ```

2. Haz commit y push a `main`.

La URL queda visible en el sitio público, y eso está previsto: permite llamar al flujo, no leer datos. Si alguien abusa de ella, por ejemplo para gastar el límite diario, regenérala en el disparador y actualiza `config.js`.

## 5. Publicar en GitHub Pages

1. En GitHub, abre **Settings → Pages** del repositorio.
2. En **Source**, elige *Deploy from a branch*.
3. Selecciona la rama `main` y la carpeta `/docs`, y guarda.
4. En uno o dos minutos el sitio queda en `https://appgate-tech-docs.github.io/career-development/`.

Si la organización usa otro dominio para Pages, corrige el encabezado `Access-Control-Allow-Origin` del paso 3.5 con el origen exacto: esquema y dominio, sin la ruta.

## 6. Probar con los datos inventados

Los correos del Excel de prueba son `@example.com`, un dominio reservado que no entrega correo. Para entrar como alguien:

1. En la hoja `Personas`, cambia el `correo` de las personas con las que quieras probar por un buzón real. Sirve el tuyo con alias, si tu correo los acepta:
   - `tu.nombre+lider@empresa.com` para Rocío Tamayo (líder de Support)
   - `tu.nombre+admin@empresa.com` para Fabián Otero (administrador)
   - `tu.nombre+colaborador@empresa.com` para Marcela Duarte
2. Abre el sitio, escribe ese correo y usa el código que llega.

Qué conviene comprobar:

| Prueba | Resultado esperado |
|---|---|
| Entrar como Rocío y abrir **Mi equipo** | Ve a sus 6 reportes directos. No ve a Claudia ni a Ximena, que reportan a Paula. |
| Entrar como Fabián → Administración → Equipos → asignar a Gabriela como interina del equipo de Paula | Gabriela, al volver a entrar, ve a Claudia y Ximena. La auditoría registra el cambio con fecha y motivo. |
| Desactivar a alguien que tiene la sesión abierta | Su siguiente acción lo devuelve a la pantalla de ingreso. |
| Pedir un código con un correo que no existe | La pantalla dice lo mismo que con uno que existe, y no llega nada. |

## 7. Pasar a los datos reales

1. Toma `excel/CDP-Datos-inicial.xlsx`: ya trae el catálogo y los 30 cargos del Career Development Tool V6, sin personas ni evaluaciones. Si HR cambia el catálogo en el V6, se regenera con:

   ```bash
   python herramientas/generar_excel.py "ruta/al/Career Development Tool V6.xlsx"
   ```

   El generador lista las habilidades que un cargo pide y el catálogo no tiene: esas no se cargan.
2. Carga las hojas `Equipos`, `Personas` y `Administradores`, o créalas desde Administración.
   - Los `id` deben ser estables: no cambian cuando alguien cambia de nombre.
   - Los correos deben ser los corporativos.
3. En `Config`, define `ronda_id`, `ronda_nombre`, las fechas y `ronda_abierta`.
4. Apunta la acción **Ejecutar script** al libro nuevo y vuelve a pegar `servidor/motor.ts` en el Office Script.
5. Para traer evaluaciones ya hechas en Excel, usa Administración › Importar Excel. Los archivos se leen en el navegador de quien administra y no se guardan.

Las reglas del modelo están en `guia/MODELO-V6.md`. `herramientas/generar_excel.py` documenta, al principio del archivo, cada convención que el script espera.

## 8. Sugerencias con IA (n8n + Bedrock), en diferido

Nadie necesita acceso a n8n: el navegador nunca lo llama. Las sugerencias se preparan solas y quedan en el Excel:

- Se piden cuando el líder agrega una prioridad y, al aprobar una evaluación, para las brechas más grandes (`ia_al_aprobar` en Config, 3 por defecto). Cada solicitud es una fila «pendiente» en la tabla `SugerenciasIA`. El script la crea solo la primera vez que corre.
- De lunes a viernes, de 7:00 a 19:55 (hora de Bogotá), cada 5 minutos, n8n pide al flujo hasta 5 solicitudes pendientes con su contexto (sin nombres ni correos), las pasa por Bedrock y devuelve cada resultado al flujo.
- El líder ve la sugerencia en el plan sin recargar. Mientras llega, ve una sugerencia por reglas y puede guardar sin esperarla. La persona no ve las sugerencias.

### 8.1 La clave de servicio

n8n entra al flujo con una clave propia, no con la sesión de una persona.

1. Genera una clave larga y cópiala al portapapeles. En PowerShell:

   ```powershell
   $b = New-Object byte[] 36; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b) | Set-Clipboard
   ```

2. En el Excel de datos, hoja `Config`, pégala en el valor de `ia_clave`. Si la fila no existe, agrégala con la clave `ia_clave`. El portal nunca la muestra ni deja cambiarla.
3. En n8n: **Credentials › Add credential › Custom Auth**, con el nombre `CDP - clave de servicio`, y este JSON (con la clave en lugar del texto entre comillas):

   ```json
   {"body": {"clave": "LA-CLAVE"}}
   ```

4. Borra la clave del portapapeles copiando cualquier otra cosa. No la guardes en archivos ni la mandes por chat.

Para cambiarla, repite los tres pasos: la vieja deja de servir en cuanto cambia `ia_clave`.

### 8.2 El workflow

1. En n8n: **Workflows › Import from File** con `n8n/cdp-sugerencias.json`. Si cambia la URL del flujo, se regenera con `python herramientas/generar_n8n.py` (la lee de `docs/config.js`).
2. En los nodos **Pedir pendientes** y **Guardar en el Excel**, elige la credencial `CDP - clave de servicio`.
3. En el nodo **Modelo Bedrock**, confirma la credencial de AWS («Bedrock Documentation»).
4. Activa el workflow. Para probarlo sin esperar, pide una sugerencia desde un plan y usa **Execute workflow** en n8n.

Sin `ia_clave`, el plan sigue funcionando con sugerencias armadas por reglas. La fila `ia_url` de Config ya no se usa y se puede borrar.

## Límites a conocer

- **Ejecuciones de Office Scripts.** Según la documentación de Microsoft, Power Automate permite 1.600 ejecuciones al día por usuario dueño del flujo.
  - Cada persona gasta unas cuatro al entrar y hacer su evaluación: pedir código, verificarlo, cargar y enviar.
  - Cada cambio de administración gasta dos: guardar y recargar.
  - n8n gasta una en cada vuelta (144 al día hábil, cada 5 minutos en horario laboral) y una más por cada sugerencia que guarda.
  - Un plan abierto con sugerencias en preparación pregunta una vez por minuto, hasta 15 veces.
  - Si se llega al límite, una opción es repartir el tráfico en dos flujos con dueños distintos.
- **Tiempo de respuesta.** Cada petición tarda entre 2 y 10 segundos, según el tamaño del libro. Si Excel está ocupado con otra ejecución, la acción reintenta sola; si aun así falla, el front muestra el error de la Respuesta de error y la persona puede reintentar.
- **Tamaño.** Cada petición lee las tablas completas. Con miles de evaluaciones por ronda conviene archivar las rondas cerradas en otro libro.
- **Excel abierto.** Si alguien edita el libro a mano mientras el flujo escribe, puede haber conflictos. Las ediciones manuales conviene hacerlas fuera del horario de uso. Mejor aún, hacerlas desde Administración, que además deja auditoría.
