/* =========================================================================
   MOTOR — toda la lógica del lado del servidor, en un solo Office Script
   =========================================================================

   Corre de dos formas, con el MISMO archivo:

   1. En producción, como Office Script dentro de Excel en OneDrive. El flujo
      de Power Automate recibe la petición HTTP, ejecuta este script sobre el
      libro CDP-Datos.xlsx con la acción "Ejecutar script" y devuelve lo que el
      script responde. La función `main` es la entrada de Excel.

   2. En desarrollo, dentro de herramientas/servidor-local.mjs, que compila
      este archivo con TypeScript y llama a `ejecutar` sobre el mismo libro.

   QUIÉN VE QUÉ SE DECIDE ACÁ Y EN NINGÚN OTRO LUGAR. El front está publicado
   en GitHub Pages y cualquiera puede leer su código o llamar al flujo a mano:
   todo lo que el front oculta es comodidad, no seguridad. Cada respuesta se
   arma a partir de la sesión validada, nunca de lo que la petición dice ser.

   Reglas de Office Scripts que este archivo respeta: nada de `any`, nada de
   import/export, tipos explícitos en todos los parámetros, y `main` recibe y
   devuelve solo texto.
   ========================================================================= */

type Valor = string | number | boolean;
interface Fila { [columna: string]: Valor; }

interface Tabla {
  columnas: string[];
  filas: Fila[];          // solo filas con identificador; cada una sabe su índice en `__i`
  total: number;          // filas de datos en el libro, contando las vacías
  originales: Valor[][];  // lo leído, para escribir después solo las celdas que cambian
}

/** Lo que el motor necesita del libro. Excel y el servidor local lo implementan. */
interface Fuente {
  leer(tabla: string): { columnas: string[]; valores: Valor[][] };
  agregarFilas(tabla: string, valores: Valor[][]): void;
  actualizarCelda(tabla: string, fila: number, columna: number, valor: Valor): void;
  /** Para fuentes en memoria: agrega una columna que el libro no tenía. */
  agregarColumna?(tabla: string, columna: string): void;
  /** Para fuentes en memoria: crea una tabla que el libro no tenía (en Excel lo hace `main`). */
  crearTabla?(tabla: string, columnas: string[]): void;
}

// `teams` es el mismo aviso para un chat de Teams (admite <p> y <b>, no estilos).
interface Correo { para: string; asunto: string; html: string; teams: string; }

interface Salida {
  respuesta: Respuesta;
  correo: Correo | null;   // el flujo lo envía y NUNCA lo devuelve al navegador
}

interface Respuesta { ok: boolean; error?: { codigo: string; mensaje: string }; [clave: string]: unknown; }

interface Peticion {
  accion?: string;
  token?: string;
  clave?: string;   // solo n8n: la clave de servicio de las sugerencias (acciones ia.*)
  datos?: { [clave: string]: unknown };
}

interface Usuario {
  id: string;
  nombre: string;
  fila: Fila;
  admin: boolean;
  token: string;
}

/* -------------------------------------------------------------------------
   Contexto de una ejecución: lee cada tabla una sola vez y acumula escrituras
   ------------------------------------------------------------------------- */

class Contexto {
  fuente: Fuente;
  ahora: number;
  entropia: string;
  cache: Map<string, Tabla> = new Map();
  nuevas: Map<string, Fila[]> = new Map();
  cambiadas: Map<string, Map<number, Fila>> = new Map();
  configCache: Map<string, Valor> | null = null;

  constructor(fuente: Fuente, ahora: number, entropia: string) {
    this.fuente = fuente;
    this.ahora = ahora;
    this.entropia = entropia;
  }

  tabla(nombre: string): Tabla {
    const hit = this.cache.get(nombre);
    if (hit) return hit;
    let crudo: { columnas: string[]; valores: Valor[][] };
    try {
      crudo = this.fuente.leer(nombre);
    } catch (e) {
      const nueva = CREAR_SI_FALTA[nombre];
      if (!nueva || !this.fuente.crearTabla) throw e;
      this.fuente.crearTabla(nombre, nueva);
      crudo = this.fuente.leer(nombre);
    }
    const columnas = crudo.columnas.map((c) => String(c).trim());
    // Columnas que llegaron después del primer libro: en Excel las crea `main`;
    // en una fuente en memoria se agregan acá, vacías.
    for (const c of COLUMNAS_SI_FALTAN[nombre] ?? []) {
      if (columnas.indexOf(c) >= 0) continue;
      columnas.push(c);
      crudo.valores.forEach((v) => v.push(''));
      if (this.fuente.agregarColumna) this.fuente.agregarColumna(nombre, c);
    }
    const filas: Fila[] = [];
    crudo.valores.forEach((v, i) => {
      if (v[0] === '' || v[0] === null || v[0] === undefined) return;
      const f: Fila = { __i: i };
      columnas.forEach((c, j) => { f[c] = v[j] === undefined || v[j] === null ? '' : v[j]; });
      filas.push(f);
    });
    const t: Tabla = { columnas, filas, total: crudo.valores.length, originales: crudo.valores };
    this.cache.set(nombre, t);
    return t;
  }

  filas(nombre: string): Fila[] { return this.tabla(nombre).filas; }

  agregar(nombre: string, f: Fila): Fila {
    const t = this.tabla(nombre);
    f.__i = t.total;
    t.total += 1;
    t.filas.push(f);
    const lista = this.nuevas.get(nombre) ?? [];
    lista.push(f);
    this.nuevas.set(nombre, lista);
    return f;
  }

  marcar(nombre: string, f: Fila): void {
    const indice = Number(f.__i);
    // Una fila agregada en esta misma ejecución todavía no existe en el libro:
    // se escribe completa al volcar, con sus valores finales.
    if ((this.nuevas.get(nombre) ?? []).indexOf(f) >= 0) return;
    const m = this.cambiadas.get(nombre) ?? new Map<number, Fila>();
    m.set(indice, f);
    this.cambiadas.set(nombre, m);
  }

  /**
   * Escribe solo las celdas que cambiaron, no la fila entera. El flujo no puede
   * serializar las peticiones (Power Automate no permite control de
   * simultaneidad con una acción Respuesta), así que dos ejecuciones pueden
   * cruzarse: escribiendo celda por celda, una no pisa con valores viejos lo
   * que la otra cambió en otra columna de la misma fila.
   */
  volcar(): void {
    this.cambiadas.forEach((m, nombre) => {
      const t = this.tabla(nombre);
      m.forEach((f, i) => {
        const antes = t.originales[i] ?? [];
        t.columnas.forEach((c, j) => {
          const valor = valorCelda(f[c]);
          if (valor !== valorCelda(antes[j])) this.fuente.actualizarCelda(nombre, i, j, valor);
        });
      });
    });
    this.nuevas.forEach((lista, nombre) => {
      const t = this.tabla(nombre);
      if (lista.length) this.fuente.agregarFilas(nombre, lista.map((f) => t.columnas.map((c) => valorCelda(f[c]))));
    });
  }

  config(clave: string, porDefecto: Valor): Valor {
    if (!this.configCache) {
      this.configCache = new Map();
      for (const f of this.filas('Config')) this.configCache.set(texto(f.clave), f.valor);
    }
    const v = this.configCache.get(clave);
    return v === undefined || v === '' ? porDefecto : v;
  }

  numero(clave: string, porDefecto: number): number {
    const n = Number(this.config(clave, porDefecto));
    return Number.isFinite(n) ? n : porDefecto;
  }
}

/* -------------------------------------------------------------------------
   Utilidades
   ------------------------------------------------------------------------- */

function texto(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

/** Booleano tolerante: lo que Excel guarda y lo que alguien escribe a mano. */
function verdadero(v: unknown): boolean {
  if (v === true) return true;
  if (v === false || v === null || v === undefined) return false;
  if (typeof v === 'number') return v !== 0;
  const t = String(v).trim().toLowerCase();
  return ['true', 'verdadero', 'si', 'sí', 'x', '1', 'yes'].indexOf(t) >= 0;
}

function valorCelda(v: Valor | undefined): Valor {
  return v === undefined || v === null ? '' : v;
}

function fallar(codigo: string, mensaje: string): never {
  throw new Error(`CDP|${codigo}|${mensaje}`);
}

function normalizarCorreo(v: unknown): string {
  return texto(v).toLowerCase();
}

function recortar(v: unknown, max: number): string {
  const t = texto(v);
  return t.length > max ? t.slice(0, max) : t;
}

function slug(t: string): string {
  const sinTildes = t.normalize('NFD').replace(/[̀-ͯ]/g, '');
  return sinTildes.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'registro';
}

function fechaLegible(ms: number): string {
  // Texto y no fecha de Excel a propósito: es solo para quien lee la hoja.
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

const NIVELES = ['Basic', 'Intermediate', 'Advanced', 'Expert'];
const TIPOS = ['Funcion', 'Soft Skill', 'Hard Skill'];
const COL_NIVEL: { [n: string]: string } = {
  Basic: 'nivel_basico', Intermediate: 'nivel_intermedio', Advanced: 'nivel_avanzado', Expert: 'nivel_experto',
};

/* -------------------------------------------------------------------------
   Entrada en Excel
   ------------------------------------------------------------------------- */

/**
 * @param peticion  el cuerpo HTTP tal como llega al flujo (texto JSON)
 * @param entropia  aleatoriedad que pone el flujo: concat(guid(), guid(), guid())
 * @returns         JSON con { respuesta, correo }. El flujo envía `correo` si
 *                  viene y responde al navegador SOLO con `respuesta`.
 */
function main(workbook: ExcelScript.Workbook, peticion: string, entropia: string): string {
  // Office Scripts vuelve asíncronas por su cuenta las llamadas a Excel, pero
  // solo las que ve escritas directamente en `main`. Si se hacen desde los
  // métodos de un objeto (la Fuente), llegan sin esperar y devuelven vacío.
  // Por eso todo el acceso a Excel está acá: se lee cada tabla al empezar, el
  // motor trabaja en memoria y anota lo que hay que escribir, y al final se
  // escribe.
  const libro: { [tabla: string]: { columnas: string[]; valores: Valor[][] } } = {};
  // La acción decide qué bitácoras hace falta leer enteras. Si la petición no
  // se entiende, se lee todo y el motor responde el error como siempre.
  let accion = '';
  try { accion = texto(leerPeticion(peticion).accion); } catch { accion = ''; }
  for (const nombre of TABLAS) {
    let t = workbook.getTable(nombre);
    // Las tablas que llegaron después del primer libro se crean solas la
    // primera vez, en una hoja propia: así actualizar el script basta.
    const nueva = CREAR_SI_FALTA[nombre];
    if (!t && nueva) {
      const hoja = workbook.getWorksheet(nombre) ?? workbook.addWorksheet(nombre);
      const cabecera = hoja.getRangeByIndexes(0, 0, 1, nueva.length);
      cabecera.setValues([nueva]);
      t = workbook.addTable(cabecera, true);
      t.setName(nombre);
    }
    if (!t) continue;   // el motor responde "Falta la tabla" si la necesita
    // Cada lectura es un viaje al libro, y es lo que más tarda. Antes eran
    // tres por tabla (cabecera, conteo y filas); ahora es una: la tabla
    // entera, y la primera fila es la cabecera. Una tabla sin filas trae una
    // fila en blanco, que el motor ya ignora (no tiene id).
    if (soloCabecera(nombre, accion)) {
      libro[nombre] = { columnas: t.getHeaderRowRange().getValues()[0].map((c) => String(c)), valores: [] };
      continue;
    }
    const todo = t.getRange().getValues();
    const columnas = (todo[0] ?? []).map((c) => String(c));
    const valores = todo.slice(1);
    for (const c of COLUMNAS_SI_FALTAN[nombre] ?? []) {
      if (columnas.map((x) => x.trim()).indexOf(c) >= 0) continue;
      t.addColumn(-1, null, c);
      columnas.push(c);
      valores.forEach((v) => v.push(''));
    }
    libro[nombre] = { columnas, valores };
  }

  const celdas: { tabla: string; fila: number; columna: number; valor: Valor }[] = [];
  const filasNuevas: { tabla: string; valores: Valor[][] }[] = [];
  const fuente: Fuente = {
    leer(nombre: string) {
      const t = libro[nombre];
      if (!t) fallar('configuracion', `Falta la tabla ${nombre} en el libro.`);
      return { columnas: t.columnas.slice(), valores: t.valores.map((f) => f.slice()) };
    },
    agregarFilas(nombre: string, valores: Valor[][]) { filasNuevas.push({ tabla: nombre, valores }); },
    actualizarCelda(nombre: string, fila: number, columna: number, valor: Valor) {
      celdas.push({ tabla: nombre, fila, columna, valor });
    },
  };

  const salida = ejecutar(fuente, peticion, entropia, Date.now());

  for (const c of celdas) {
    const t = workbook.getTable(c.tabla);
    if (t) t.getRangeBetweenHeaderAndTotal().getCell(c.fila, c.columna).setValue(c.valor);
  }
  for (const n of filasNuevas) {
    const t = workbook.getTable(n.tabla);
    if (t) t.addRows(-1, n.valores);
  }
  return salida;
}

/** Las tablas que el motor usa; `main` las lee todas al empezar. */
const TABLAS = [
  'Config', 'Modelo', 'Habilidades', 'Cargos', 'CargoHabilidades', 'Equipos', 'Personas',
  'Administradores', 'Pares', 'Nivelacion', 'Evaluaciones', 'Cierres', 'Prioridades',
  'Codigos', 'Sesiones', 'Auditoria', 'SugerenciasIA', 'RondaAreas',
];

/**
 * Bitácoras que crecen con cada ingreso y cada cambio y que casi ninguna
 * acción consulta: el resto solo les agrega filas, y para eso basta la
 * cabecera. Leerlas enteras en cada llamada hacía el portal más lento cada mes.
 */
const LECTORES_COMPLETOS: { [tabla: string]: string[] } = {
  Auditoria: ['admin.auditoria'],
  Codigos: ['solicitarCodigo', 'verificarCodigo'],
};

function soloCabecera(tabla: string, accion: string): boolean {
  const lectores = LECTORES_COMPLETOS[tabla];
  return Boolean(lectores) && accion !== '' && lectores.indexOf(accion) < 0;
}

/**
 * Columnas que se agregan solas a una tabla que ya existe. `lider_id` llegó
 * cuando se quitaron los equipos (15-12-2026): cada persona tiene su líder.
 */
const COLUMNAS_SI_FALTAN: { [tabla: string]: string[] } = {
  Personas: ['lider_id'],
};

/** Columnas de las tablas que `main` crea si el libro todavía no las tiene. */
const CREAR_SI_FALTA: { [tabla: string]: string[] } = {
  // Calendario de cada área dentro de la ronda (15-12-2026): no toda la
  // empresa empieza y termina al mismo tiempo. `abierta` vacía = igual que la ronda.
  RondaAreas: ['area', 'ronda_id', 'inicio', 'cierre', 'abierta', 'ts'],
  SugerenciasIA: [
    'id', 'ronda_id', 'persona_id', 'skill_id', 'estado', 'origen', 'pedida_por', 'ts_pedida',
    'ts_tomada', 'ts_lista', 'intentos', 'sugerencia70', 'sugerencia20', 'cursos', 'error',
  ],
};

/* -------------------------------------------------------------------------
   Despacho
   ------------------------------------------------------------------------- */

function ejecutar(fuente: Fuente, cuerpo: string, entropia: string, ahora: number): string {
  const ctx = new Contexto(fuente, ahora, limpiarEntropia(entropia));
  let salida: Salida;
  try {
    const p = leerPeticion(cuerpo);
    salida = despachar(ctx, p);
    ctx.volcar();
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    // La pila solo trae ubicaciones en este código, que ya es público, y es lo
    // único que permite saber dónde falló cuando corre dentro de Excel.
    const pila = e instanceof Error && e.stack ? e.stack.split('\n').slice(0, 6).join(' | ') : '';
    const partes = m.split('|');
    salida = partes[0] === 'CDP'
      ? { respuesta: { ok: false, error: { codigo: partes[1], mensaje: partes.slice(2).join('|') } }, correo: null }
      : { respuesta: { ok: false, error: { codigo: 'interno', mensaje: 'Algo falló del lado del servidor.' }, detalle: m, pila }, correo: null };
  }
  return JSON.stringify(salida);
}

/**
 * Acciones que, si el navegador lo pide (`datos.conInicio`), devuelven en la
 * misma respuesta lo que devolvería `inicio`. Antes el navegador guardaba y
 * después pedía todo otra vez: dos ejecuciones del flujo, el doble de espera.
 */
const CON_INICIO = [
  'verificarCodigo', 'guardarEvaluacion', 'elegirPar', 'aprobarEvaluacion',
  'admin.actualizar', 'admin.modelo', 'admin.crear', 'admin.cargoHabilidad', 'admin.par',
  'admin.administrador', 'admin.anularEvaluacion', 'admin.reabrirEvaluacion', 'admin.rondaArea', 'admin.importarPersonas', 'admin.importarCatalogo',
];

function despachar(ctx: Contexto, p: Peticion): Salida {
  migrarLideres(ctx);
  const salida = despacharAccion(ctx, p);
  const r = salida.respuesta;
  const accion = texto(p.accion);
  if (r.ok && p.datos?.conInicio === true && CON_INICIO.indexOf(accion) >= 0) {
    // Con lo que esta misma ejecución acaba de cambiar: el contexto ya lo tiene
    // en memoria. Si falla, no se pierde el guardado: el navegador pide
    // `inicio` aparte, como antes.
    try {
      const token = accion === 'verificarCodigo' ? texto(r.token) : texto(p.token);
      r.inicio = inicio(ctx, sesionValida(ctx, token));
    } catch { /* sin inicio en la respuesta */ }
  }
  return salida;
}

function despacharAccion(ctx: Contexto, p: Peticion): Salida {
  const accion = texto(p.accion);
  const d = p.datos ?? {};
  const sinCorreo = (r: Respuesta): Salida => ({ respuesta: r, correo: null });

  // Lo único que se puede pedir sin sesión.
  if (accion === 'solicitarCodigo') return solicitarCodigo(ctx, d);
  if (accion === 'verificarCodigo') return sinCorreo(verificarCodigo(ctx, d));
  // n8n entra con su clave de servicio, no con la sesión de una persona.
  if (accion.indexOf('ia.') === 0) return sinCorreo(servicioIA(ctx, accion, texto(p.clave), d));

  const u = sesionValida(ctx, texto(p.token));

  switch (accion) {
    case 'salir': return sinCorreo(salir(ctx, u));
    case 'inicio': return sinCorreo(inicio(ctx, u));
    case 'guardarNivelacion': return sinCorreo(guardarNivelacion(ctx, u, d));
    case 'guardarEvaluacion': return sinCorreo(guardarEvaluacion(ctx, u, d));
    case 'elegirPar': return sinCorreo(elegirPar(ctx, u, d));
    case 'aprobarEvaluacion': return sinCorreo(aprobarEvaluacion(ctx, u, d));
    case 'guardarPrioridad': return sinCorreo(guardarPrioridad(ctx, u, d));
    case 'estadoPrioridad': return sinCorreo(estadoPrioridad(ctx, u, d));
    case 'borrarPrioridad': return sinCorreo(borrarPrioridad(ctx, u, d));
    case 'pedirSugerenciaIA': return sinCorreo(pedirSugerenciaIA(ctx, u, d));
    case 'sugerenciasIA': return sinCorreo(sugerenciasIA(ctx, u, d));
    default: break;
  }

  if (accion.indexOf('admin.') === 0) {
    if (!u.admin) fallar('permiso', 'Esta acción es solo para administradores.');
    switch (accion) {
      case 'admin.actualizar': return sinCorreo(adminActualizar(ctx, u, d));
      case 'admin.modelo': return sinCorreo(adminModelo(ctx, u, d));
      case 'admin.rondaArea': return sinCorreo(adminRondaArea(ctx, u, d));
      case 'admin.importarPersonas': return sinCorreo(adminImportarPersonas(ctx, u, d));
      case 'admin.importarCatalogo': return sinCorreo(adminImportarCatalogo(ctx, u, d));
      case 'admin.crear': return sinCorreo(adminCrear(ctx, u, d));
      case 'admin.cargoHabilidad': return sinCorreo(adminCargoHabilidad(ctx, u, d));
      case 'admin.par': return sinCorreo(adminPar(ctx, u, d));
      case 'admin.administrador': return sinCorreo(adminAdministrador(ctx, u, d));
      case 'admin.anularEvaluacion': return sinCorreo(adminAnularEvaluacion(ctx, u, d));
      case 'admin.reabrirEvaluacion': return sinCorreo(adminReabrir(ctx, u, d));
      case 'admin.importar': return sinCorreo(adminImportar(ctx, u, d));
      case 'admin.auditoria': return sinCorreo(adminAuditoria(ctx, d));
      default: break;
    }
  }
  return fallar('accion', `Acción desconocida: ${accion || '(vacía)'}.`);
}

/* -------------------------------------------------------------------------
   Lectura de la petición
   -------------------------------------------------------------------------
   El front envía JSON como text/plain a propósito: así el navegador no hace
   la consulta previa de CORS (OPTIONS), que el disparador HTTP de Power
   Automate no atiende. Según cómo lo entregue el flujo, el cuerpo llega como
   texto JSON o envuelto en { "$content": base64 }: se aceptan las dos.
   ------------------------------------------------------------------------- */

function leerPeticion(cuerpo: string): Peticion {
  let t = texto(cuerpo);
  if (!t) fallar('peticion', 'La petición llegó vacía.');
  for (let vuelta = 0; vuelta < 3; vuelta += 1) {
    let o: unknown;
    try { o = JSON.parse(t) as unknown; } catch { return fallar('peticion', 'La petición no es JSON válido.'); }
    if (typeof o === 'string') { t = o; continue; }
    if (o && typeof o === 'object') {
      const env = o as { [k: string]: unknown };
      if (typeof env['$content'] === 'string') { t = decodificarBase64(String(env['$content'])); continue; }
      return o as Peticion;
    }
    break;
  }
  return fallar('peticion', 'La petición no tiene el formato esperado.');
}

function decodificarBase64(b64: string): string {
  const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const limpio = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < limpio.length; i += 4) {
    const n = [0, 1, 2, 3].map((k) => (i + k < limpio.length ? alfabeto.indexOf(limpio[i + k]) : -1));
    bytes.push((n[0] << 2) | (n[1] >> 4));
    if (n[2] >= 0) bytes.push(((n[1] & 15) << 4) | (n[2] >> 2));
    if (n[3] >= 0) bytes.push(((n[2] & 3) << 6) | n[3]);
  }
  // UTF-8 a texto, a mano: Office Scripts no garantiza TextDecoder.
  let s = '';
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i];
    let cp = b; let largo = 1;
    if (b >= 0xf0) { cp = b & 7; largo = 4; } else if (b >= 0xe0) { cp = b & 15; largo = 3; } else if (b >= 0xc0) { cp = b & 31; largo = 2; }
    for (let k = 1; k < largo; k += 1) cp = (cp << 6) | (bytes[i + k] & 63);
    s += String.fromCodePoint(cp);
    i += largo;
  }
  return s;
}

function limpiarEntropia(e: string): string {
  return texto(e).toLowerCase().replace(/[^0-9a-f]/g, '');
}

/* -------------------------------------------------------------------------
   Ingreso: código al correo y sesión
   ------------------------------------------------------------------------- */

const MENSAJE_CODIGO = 'Si el correo está registrado, te llegará un código en unos segundos.';

function personaPorCorreo(ctx: Contexto, correo: string): Fila | null {
  return ctx.filas('Personas').find((p) => normalizarCorreo(p.correo) === correo) ?? null;
}

function solicitarCodigo(ctx: Contexto, d: { [k: string]: unknown }): Salida {
  const correo = normalizarCorreo(d.correo);
  // La respuesta es la misma exista o no el correo: si no, la pantalla de
  // ingreso serviría para averiguar quién trabaja en la empresa.
  const generica: Salida = { respuesta: { ok: true, mensaje: MENSAJE_CODIGO }, correo: null };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return generica;

  const p = personaPorCorreo(ctx, correo);
  if (!p || !verdadero(p.activo)) return generica;

  const espera = ctx.numero('codigo_espera_segundos', 60) * 1000;
  const maxHora = ctx.numero('codigo_max_hora', 5);
  const propios = ctx.filas('Codigos').filter((c) => normalizarCorreo(c.correo) === correo);
  const ultimaHora = propios.filter((c) => Number(c.ts_creado) > ctx.ahora - 3600000);
  if (ultimaHora.length >= maxHora) return generica;
  if (ultimaHora.some((c) => Number(c.ts_creado) > ctx.ahora - espera)) return generica;

  if (ctx.entropia.length < 56) fallar('configuracion', 'El flujo no está enviando la entropía (concat(guid(), guid(), guid())).');

  // Un código nuevo invalida los anteriores: solo vale el último que llegó.
  for (const c of propios) {
    if (!verdadero(c.usado)) { c.usado = true; ctx.marcar('Codigos', c); }
  }
  const codigo = (parseInt(ctx.entropia.slice(48, 56), 16) % 900000) + 100000;
  const minutos = ctx.numero('codigo_minutos', 10);
  ctx.agregar('Codigos', {
    correo, codigo, ts_creado: ctx.ahora, ts_expira: ctx.ahora + minutos * 60000, intentos: 0, usado: false,
  });

  const herramienta = texto(ctx.config('nombre_herramienta', 'Desarrollo de Carrera'));
  return {
    respuesta: generica.respuesta,
    correo: {
      para: correo,
      asunto: `${herramienta}: tu código de ingreso`,
      html: `<p>Hola, ${escaparHtml(texto(p.nombre).split(' ')[0])}:</p>`
        + `<p>Tu código para entrar a ${escaparHtml(herramienta)} es</p>`
        + `<p style="font-size:28px;font-weight:700;letter-spacing:4px;font-family:monospace">${codigo}</p>`
        + `<p>Vale ${minutos} minutos y sirve una sola vez. Si no lo pediste, ignora este correo: nadie puede entrar sin él.</p>`,
      teams: `<p>Hola, ${escaparHtml(texto(p.nombre).split(' ')[0])}: tu código para entrar a ${escaparHtml(herramienta)} es <b>${codigo}</b>.</p>`
        + `<p>Vale ${minutos} minutos y sirve una sola vez. Si no lo pediste, ignora este mensaje: nadie puede entrar sin él.</p>`,
    },
  };
}

function verificarCodigo(ctx: Contexto, d: { [k: string]: unknown }): Respuesta {
  const correo = normalizarCorreo(d.correo);
  const codigo = texto(d.codigo).replace(/\D/g, '');
  // Se responde en lugar de lanzar: una excepción descarta las escrituras de la
  // ejecución, y el contador de intentos fallidos TIENE que quedar guardado o
  // se podría probar el millón de códigos sin que nunca se bloquee.
  const invalido = (): Respuesta => ({ ok: false, error: { codigo: 'codigo', mensaje: 'El código no es válido o ya venció. Pide uno nuevo.' } });

  const vigente = ctx.filas('Codigos')
    .filter((c) => normalizarCorreo(c.correo) === correo && !verdadero(c.usado) && Number(c.ts_expira) > ctx.ahora)
    .sort((a, b) => Number(b.ts_creado) - Number(a.ts_creado))[0];
  if (!vigente || !codigo) return invalido();

  if (String(vigente.codigo) !== codigo) {
    vigente.intentos = Number(vigente.intentos || 0) + 1;
    if (vigente.intentos >= ctx.numero('codigo_intentos', 5)) vigente.usado = true;
    ctx.marcar('Codigos', vigente);
    return invalido();
  }

  const p = personaPorCorreo(ctx, correo);
  if (!p || !verdadero(p.activo)) return invalido();

  vigente.usado = true;
  ctx.marcar('Codigos', vigente);

  const token = ctx.entropia.slice(0, 48);
  if (token.length < 48) fallar('configuracion', 'El flujo no está enviando la entropía.');
  const horas = ctx.numero('sesion_horas', 8);
  const expira = ctx.ahora + horas * 3600000;
  ctx.agregar('Sesiones', { token, persona_id: texto(p.id), ts_creado: ctx.ahora, ts_expira: expira, activa: true });
  auditar(ctx, { id: texto(p.id), nombre: texto(p.nombre) }, {
    accion: 'sesion.ingreso', entidad: 'persona', entidad_id: texto(p.id), entidad_nombre: texto(p.nombre),
  });
  return { ok: true, token, expira };
}

function sesionValida(ctx: Contexto, token: string): Usuario {
  const caducada = (): never => fallar('sesion', 'Tu sesión terminó. Vuelve a entrar.');
  if (!token || token.length < 32) return caducada();
  const s = ctx.filas('Sesiones').find((x) => texto(x.token) === token);
  if (!s || !verdadero(s.activa) || Number(s.ts_expira) <= ctx.ahora) return caducada();
  const p = persona(ctx, texto(s.persona_id));
  // Desactivar a alguien en la hoja Personas corta sus sesiones abiertas en la
  // siguiente petición, sin tener que buscarlas.
  if (!p || !verdadero(p.activo)) return caducada();
  return { id: texto(p.id), nombre: texto(p.nombre), fila: p, admin: esAdmin(ctx, texto(p.id)), token };
}

function salir(ctx: Contexto, u: Usuario): Respuesta {
  const s = ctx.filas('Sesiones').find((x) => texto(x.token) === u.token);
  if (s) { s.activa = false; ctx.marcar('Sesiones', s); }
  return { ok: true };
}

/* -------------------------------------------------------------------------
   Alcance: la única definición de quién ve a quién
   -------------------------------------------------------------------------
   Un líder ve a las personas que tienen a él como líder (`lider_id`). Nada
   más: ni los reportes de sus reportes ni los de otros líderes. Ya no hay
   equipos ni líderes interinos (decisión de HR, 15-12-2026): si alguien
   reemplaza a un líder un tiempo, se cambia el líder de esas personas.

   Si un día la regla cambia (por ejemplo, ver también el equipo extendido),
   se cambia `reportes` y nada más: el resto de las respuestas se arman a
   partir de ella.
   ------------------------------------------------------------------------- */

function persona(ctx: Contexto, id: string): Fila | null {
  return ctx.filas('Personas').find((p) => texto(p.id) === id) ?? null;
}

function esAdmin(ctx: Contexto, id: string): boolean {
  return ctx.filas('Administradores').some((a) => texto(a.persona_id) === id && verdadero(a.activo));
}

function visible(p: Fila): boolean {
  return verdadero(p.activo) && !verdadero(p.oculto);
}

function reportes(ctx: Contexto, id: string): Fila[] {
  return ctx.filas('Personas').filter((p) => texto(p.id) !== id && liderDe(ctx, p) === id && visible(p));
}

function rondaActiva(ctx: Contexto): string {
  return texto(ctx.config('ronda_id', ''));
}

function paresDe(ctx: Contexto, id: string): Set<string> {
  const ronda = rondaActiva(ctx);
  return new Set(ctx.filas('Pares')
    .filter((x) => texto(x.evaluador_id) === id && texto(x.ronda_id) === ronda && verdadero(x.activo))
    .map((x) => texto(x.evaluado_id))
    .filter((pid) => { const p = persona(ctx, pid); return p !== null && visible(p); }));
}

type Relacion = 'yo' | 'reporte' | 'par' | null;

function relacion(ctx: Contexto, u: Usuario, otroId: string): Relacion {
  if (otroId === u.id) return 'yo';
  if (reportes(ctx, u.id).some((p) => texto(p.id) === otroId)) return 'reporte';
  if (paresDe(ctx, u.id).has(otroId)) return 'par';
  return null;
}

/** El líder de una persona. `ctx` queda por si un día se deriva de otra tabla. */
function liderDe(_ctx: Contexto, p: Fila): string {
  return texto(p.lider_id);
}

/**
 * Paso de equipos a líder por persona. Quien todavía tiene equipo y no tiene
 * líder recibe el titular de su equipo (el interino ya no existe), y el
 * equipo se borra de su fila: así esto corre una sola vez por persona, y un
 * líder que el admin deje vacío después no vuelve a llenarse.
 */
function migrarLideres(ctx: Contexto): void {
  let equipos: Fila[];
  try { equipos = ctx.filas('Equipos'); } catch { return; }
  for (const p of ctx.filas('Personas')) {
    const eq = texto(p.equipo_id);
    if (!eq) continue;
    if (!texto(p.lider_id)) {
      const e = equipos.find((x) => texto(x.id) === eq);
      const l = e ? texto(e.lider_id) : '';
      if (l && l !== texto(p.id)) p.lider_id = l;
    }
    p.equipo_id = '';
    ctx.marcar('Personas', p);
  }
}

/* -------------------------------------------------------------------------
   Catálogo y cargos
   ------------------------------------------------------------------------- */

function habilidadVigente(h: Fila): boolean {
  return verdadero(h.activa) && !verdadero(h.oculto);
}

function salidaHabilidad(h: Fila, admin: boolean): { [k: string]: unknown } {
  const niveles: { [n: string]: string } = {};
  for (const n of NIVELES) niveles[n] = texto(h[COL_NIVEL[n]]);
  const s: { [k: string]: unknown } = {
    id: texto(h.id), nombre: texto(h.nombre), tipo: texto(h.tipo), departamento: texto(h.departamento) || null,
    descripcion: texto(h.descripcion), niveles, activa: verdadero(h.activa),
  };
  if (admin) s.oculto = verdadero(h.oculto);
  return s;
}

function salidaCargo(ctx: Contexto, c: Fila, vigentes: Set<string>, admin: boolean): { [k: string]: unknown } {
  const id = texto(c.id);
  const filas = ctx.filas('CargoHabilidades').filter((x) => texto(x.cargo_id) === id && NIVELES.indexOf(texto(x.nivel_esperado)) >= 0);
  const s: { [k: string]: unknown } = {
    id, nombre: texto(c.nombre), area: texto(c.area),
    // Lo que se evalúa: solo habilidades vigentes. Ocultar o desactivar una
    // habilidad la saca de todos los formularios y cálculos a la vez.
    habilidades: filas.filter((x) => vigentes.has(texto(x.skill_id)))
      .map((x) => ({ skill_id: texto(x.skill_id), nivel_esperado: texto(x.nivel_esperado) })),
  };
  if (admin) {
    s.oculto = verdadero(c.oculto);
    s.habilidades_todas = filas.map((x) => ({ skill_id: texto(x.skill_id), nivel_esperado: texto(x.nivel_esperado) }));
  }
  return s;
}

function cargoVigente(ctx: Contexto, id: string, admin: boolean): boolean {
  const c = ctx.filas('Cargos').find((x) => texto(x.id) === id);
  return Boolean(c) && (admin || !verdadero((c as Fila).oculto));
}

/* -------------------------------------------------------------------------
   Inicio: todo lo que esta persona puede ver, de una vez
   -------------------------------------------------------------------------
   Una sola llamada al entrar en lugar de una por pantalla: cada ejecución del
   flujo tarda segundos y cuenta contra el límite diario de Office Scripts.
   ------------------------------------------------------------------------- */

function inicio(ctx: Contexto, u: Usuario): Respuesta {
  const admin = u.admin;
  const ronda = rondaActiva(ctx);
  const misReportes = reportes(ctx, u.id);
  const misPares = paresDe(ctx, u.id);

  // Quién aparece y con qué relación.
  const rel = new Map<string, string>();
  rel.set(u.id, 'yo');
  for (const p of misReportes) rel.set(texto(p.id), 'reporte');
  misPares.forEach((id) => { if (!rel.has(id)) rel.set(id, 'par'); });

  const personasFuente = admin ? ctx.filas('Personas') : ctx.filas('Personas').filter((p) => rel.has(texto(p.id)));
  const personasSalida = personasFuente.map((p) => {
    const id = texto(p.id);
    const cargoId = texto(p.cargo_id);
    const s: { [k: string]: unknown } = {
      id, nombre: texto(p.nombre), area: texto(p.area),
      cargo_id: cargoId && cargoVigente(ctx, cargoId, admin) ? cargoId : null,
      lider_id: liderDe(ctx, p) || null,
      relacion: rel.get(id) ?? null,
    };
    if (admin || id === u.id) s.correo = texto(p.correo);
    if (admin) {
      s.activo = verdadero(p.activo);
      s.oculto = verdadero(p.oculto);
      s.admin = esAdmin(ctx, id);
    }
    return s;
  });

  // Evaluaciones: ciegas hasta que los tres terminan (ver guia/MODELO-V6.md).
  // - Lo que uno mismo calificó: siempre, con su comentario.
  // - Sobre un reporte: todo, con comentarios, cuando los tres terminaron.
  // - Sobre uno mismo: las notas de los tres, sin comentarios, cuando el líder aprobó.
  // - Quien administra: todo.
  const misReportesIds = new Set<string>(misReportes.map((p) => texto(p.id)));
  const estados = new Map<string, EstadoEvaluacion>();
  const estadoDe = (id: string): EstadoEvaluacion => {
    let s = estados.get(id);
    if (!s) { s = estadoEvaluacion(ctx, id); estados.set(id, s); }
    return s;
  };
  const evals: Valor[][] = [];
  for (const e of ctx.filas('Evaluaciones')) {
    if (texto(e.ronda_id) !== ronda || verdadero(e.anulada)) continue;
    const evaluado = texto(e.evaluado_id);
    const evaluador = texto(e.evaluador_id);
    const mio = evaluador === u.id;
    let ver = admin || (mio && rel.has(evaluado));
    let conComentario = admin || mio;
    if (!ver && misReportesIds.has(evaluado) && estadoDe(evaluado).completa) { ver = true; conComentario = true; }
    if (!ver && evaluado === u.id && estadoDe(evaluado).aprobada) ver = true;
    if (!ver) continue;
    evals.push([evaluado, texto(e.skill_id), texto(e.rol), Number(e.puntaje),
      admin ? evaluador : mio ? 'yo' : '', conComentario ? texto(e.comentario) : '']);
  }

  // Avance de cada evaluación visible: quién ya envió, sin decir qué puso.
  const progreso: { [id: string]: unknown } = {};
  for (const p of personasFuente) {
    const id = texto(p.id);
    if (!admin && id !== u.id && !misReportesIds.has(id)) continue;
    if (!texto(p.cargo_id)) continue;
    const s = estadoDe(id);
    progreso[id] = {
      habilidades: s.habilidades, Employee: s.Employee, Leader: s.Leader, Peer: s.Peer,
      completa: s.completa, aprobada: s.aprobada, aprobada_ts: s.aprobadaTs || null,
      // Quién es el par solo lo sabe quien lo eligió (el líder) y la administración.
      par_id: admin || misReportesIds.has(id) ? (s.parId || null) : null,
    };
  }

  // Nivelación: la ven la persona, su líder y la administración. El par no.
  // Sin `...` sobre el Set: Office Scripts compila a ES5 y ahí el spread solo
  // admite arreglos («Invalid array length» en producción).
  const completas = new Set<string>(misReportesIds);
  completas.add(u.id);
  const nivelacion: Valor[][] = ctx.filas('Nivelacion')
    .filter((n) => texto(n.ronda_id) === ronda && NIVELES.indexOf(texto(n.nivel)) >= 0
      && (admin || completas.has(texto(n.persona_id))))
    .map((n) => [texto(n.persona_id), texto(n.skill_id), texto(n.nivel)]);

  // Cargos y habilidades: los de las personas visibles; todo para quien administra.
  const vigentes = new Set(ctx.filas('Habilidades').filter((h) => habilidadVigente(h)).map((h) => texto(h.id)));
  const cargosVistos = new Set(personasSalida.map((p) => texto(p.cargo_id)).filter(Boolean));
  const cargos = ctx.filas('Cargos')
    .filter((c) => admin || cargosVistos.has(texto(c.id)))
    .map((c) => salidaCargo(ctx, c, vigentes, admin));
  const skillsUsadas = new Set<string>();
  for (const c of cargos) for (const h of (c.habilidades as { skill_id: string }[])) skillsUsadas.add(h.skill_id);
  const catalogo = ctx.filas('Habilidades')
    .filter((h) => (admin ? true : skillsUsadas.has(texto(h.id))))
    .map((h) => salidaHabilidad(h, admin));

  // El plan: el líder y la administración lo ven siempre; la persona, desde que
  // su evaluación está aprobada, y sin las sugerencias.
  const prioridades = ctx.filas('Prioridades')
    .filter((x) => texto(x.ronda_id) === ronda && !verdadero(x.oculto))
    .filter((x) => {
      const pid = texto(x.persona_id);
      return admin || misReportesIds.has(pid) || (pid === u.id && estadoDe(pid).aprobada);
    })
    .map((x) => salidaPrioridad(ctx, x, admin || misReportesIds.has(texto(x.persona_id))));

  const modelo = modeloDe(ctx);

  const roles: string[] = [];
  if (texto(u.fila.cargo_id) && cargoVigente(ctx, texto(u.fila.cargo_id), admin)) roles.push('colaborador');
  if (misReportes.length) roles.push('lider');
  if (misPares.size) roles.push('par');
  if (admin) roles.push('admin');

  // Cada valor se calcula antes, en su propia línea, y el objeto de respuesta
  // solo junta nombres. Excel vuelve asíncrona esta función por su cuenta, y
  // una llamada escrita dentro del objeto llegaba con el valor de otra
  // (16-12-2026: el calendario traía filas de Cargos, y después «abierta»
  // llegó en false con la ronda abierta). No escribir llamadas ahí adentro.
  const evaluaComoPar = Array.from(misPares);
  const rondaNombre = texto(ctx.config('ronda_nombre', ronda));
  const rondaInicio = fechaIso(ctx.config('ronda_inicio', ''));
  const rondaCierre = fechaIso(ctx.config('ronda_cierre', ''));
  const rondaAbierta = verdadero(ctx.config('ronda_abierta', true));
  const calendarioPropio = calendarioDeRonda(ctx);
  const areasConCargos = Array.from(new Set(ctx.filas('Cargos').filter((c) => !verdadero(c.oculto)).map((c) => texto(c.area))));
  const respuesta: Respuesta = {
    ok: true,
    usuario: {
      id: u.id, nombre: u.nombre, roles,
      evalua_como_par: evaluaComoPar,
    },
    ronda: {
      id: ronda,
      nombre: rondaNombre,
      inicio: rondaInicio,
      cierre: rondaCierre,
      abierta: rondaAbierta,
      calendario: calendarioPropio,
    },
    modelo,
    catalogo,
    cargos,
    personas: personasSalida,
    evaluaciones: { columnas: ['persona_id', 'skill_id', 'rol', 'puntaje', 'evaluador', 'comentario'], filas: evals },
    nivelacion: { columnas: ['persona_id', 'skill_id', 'nivel'], filas: nivelacion },
    progreso,
    prioridades,
    areas_con_cargos: areasConCargos,
  };

  // Sugerencias de la IA: las genera n8n por su cuenta y quedan en el libro.
  // Solo las ve quien arma el plan (el líder de la persona) y la
  // administración. La persona no, ni con la evaluación aprobada.
  if (misReportes.length || admin) {
    respuesta.ia_activa = iaActiva(ctx);
    respuesta.sugerencias_ia = ctx.filas('SugerenciasIA')
      .filter((x) => texto(x.ronda_id) === ronda && (admin || misReportesIds.has(texto(x.persona_id))))
      .map((x) => salidaSugerencia(x));
  }
  // Quien lidera elige el par de cada reporte entre la gente activa de la
  // empresa: llega solo el nombre y el área, nada más.
  if (misReportes.length) {
    respuesta.candidatos_par = ctx.filas('Personas')
      .filter((p) => visible(p) && texto(p.id) !== u.id)
      .map((p) => ({ id: texto(p.id), nombre: texto(p.nombre), area: texto(p.area) }));
  }

  if (admin) {
    respuesta.administracion = {
      pares: ctx.filas('Pares').filter((x) => texto(x.ronda_id) === ronda && verdadero(x.activo))
        .map((x) => ({ evaluador_id: texto(x.evaluador_id), evaluado_id: texto(x.evaluado_id) })),
      // La clave de servicio de n8n no sale nunca al navegador: solo si está puesta.
      config: ctx.filas('Config').map((c) => ({
        clave: texto(c.clave),
        valor: CONFIG_SECRETA.indexOf(texto(c.clave)) >= 0 ? (texto(c.valor) ? '(configurada)' : '') : c.valor,
        nota: texto(c.nota),
        ...(CONFIG_SECRETA.indexOf(texto(c.clave)) >= 0 ? { secreta: true } : {}),
      })),
      // Para «Volver al valor del V6» en Fórmulas.
      modelo_v6: MODELO_V6,
    };
  }
  return respuesta;
}

/* -------------------------------------------------------------------------
   Estado de una evaluación
   -------------------------------------------------------------------------
   Completa = la persona, su líder y su par calificaron todas las habilidades
   del cargo. Solo entonces el líder ve lo de los otros y puede aprobar.
   ------------------------------------------------------------------------- */

interface EstadoEvaluacion {
  habilidades: number;
  Employee: number;
  Leader: number;
  Peer: number;
  liderId: string;
  parId: string;
  completa: boolean;
  aprobada: boolean;
  aprobadaTs: number;
}

/** Habilidades vigentes del cargo de una persona. */
function habilidadesDelCargo(ctx: Contexto, p: Fila): Set<string> {
  const cargoId = texto(p.cargo_id);
  const vigentes = new Set(ctx.filas('Habilidades').filter((h) => habilidadVigente(h)).map((h) => texto(h.id)));
  return new Set(ctx.filas('CargoHabilidades')
    .filter((x) => texto(x.cargo_id) === cargoId && NIVELES.indexOf(texto(x.nivel_esperado)) >= 0 && vigentes.has(texto(x.skill_id)))
    .map((x) => texto(x.skill_id)));
}

/** El par vigente de una persona en la ronda: hay uno solo. */
function parDe(ctx: Contexto, evaluadoId: string): string {
  const ronda = rondaActiva(ctx);
  const activos = ctx.filas('Pares')
    .filter((x) => texto(x.evaluado_id) === evaluadoId && texto(x.ronda_id) === ronda && verdadero(x.activo))
    .filter((x) => { const p = persona(ctx, texto(x.evaluador_id)); return p !== null && visible(p); });
  // Si una hoja editada a mano deja dos activos, vale el último escrito.
  const ultimo = activos[activos.length - 1];
  return ultimo ? texto(ultimo.evaluador_id) : '';
}

function cierreDe(ctx: Contexto, personaId: string): Fila | null {
  const ronda = rondaActiva(ctx);
  return ctx.filas('Cierres').find((c) => texto(c.ronda_id) === ronda && texto(c.persona_id) === personaId && verdadero(c.activo)) ?? null;
}

function estadoEvaluacion(ctx: Contexto, personaId: string): EstadoEvaluacion {
  const p = persona(ctx, personaId);
  const ronda = rondaActiva(ctx);
  const delCargo = p ? habilidadesDelCargo(ctx, p) : new Set<string>();
  const liderId = p ? liderDe(ctx, p) : '';
  const parId = parDe(ctx, personaId);
  // Cada rol cuenta solo lo de quien hoy ocupa ese rol: si el líder cambia el
  // par, lo que calificó el anterior no completa la evaluación.
  const autorDe: { [rol: string]: string } = { Employee: personaId, Leader: liderId, Peer: parId };
  const vistos: { [rol: string]: Set<string> } = { Employee: new Set(), Leader: new Set(), Peer: new Set() };
  for (const e of ctx.filas('Evaluaciones')) {
    if (texto(e.ronda_id) !== ronda || texto(e.evaluado_id) !== personaId || verdadero(e.anulada)) continue;
    const rol = texto(e.rol);
    if (!vistos[rol] || !autorDe[rol] || texto(e.evaluador_id) !== autorDe[rol]) continue;
    if (delCargo.has(texto(e.skill_id))) vistos[rol].add(texto(e.skill_id));
  }
  const n = delCargo.size;
  const cierre = cierreDe(ctx, personaId);
  return {
    habilidades: n,
    Employee: vistos.Employee.size, Leader: vistos.Leader.size, Peer: vistos.Peer.size,
    liderId, parId,
    completa: n > 0 && vistos.Employee.size === n && vistos.Leader.size === n && vistos.Peer.size === n,
    aprobada: Boolean(cierre),
    aprobadaTs: cierre ? Number(cierre.ts) : 0,
  };
}

/* -------------------------------------------------------------------------
   Calendario por área. La ronda es una sola; cada área puede tener sus
   fechas y abrir o cerrar por su cuenta. Lo que no define, lo toma de la ronda.
   ------------------------------------------------------------------------- */

function areaDe(ctx: Contexto, p: Fila): string {
  const propia = texto(p.area);
  if (propia) return propia;
  const c = ctx.filas('Cargos').find((x) => texto(x.id) === texto(p.cargo_id));
  return c ? texto(c.area) : '';
}

function filaRondaArea(ctx: Contexto, area: string): Fila | null {
  const filas = ctx.filas('RondaAreas');
  const ronda = rondaActiva(ctx);
  return filas.find((x) => texto(x.area) === area && texto(x.ronda_id) === ronda) ?? null;
}

interface RondaDeArea { area: string; inicio: string; cierre: string; abierta: boolean; propia: boolean; estado: string }

function rondaDeArea(ctx: Contexto, area: string): RondaDeArea {
  const f = area ? filaRondaArea(ctx, area) : null;
  const estado = f ? texto(f.abierta) : '';
  return {
    area,
    inicio: (f && fechaIso(f.inicio)) || fechaIso(ctx.config('ronda_inicio', '')),
    cierre: (f && fechaIso(f.cierre)) || fechaIso(ctx.config('ronda_cierre', '')),
    abierta: estado === '' ? verdadero(ctx.config('ronda_abierta', true)) : verdadero(f ? f.abierta : false),
    propia: Boolean(f && (fechaIso(f.inicio) || fechaIso(f.cierre) || estado !== '')),
    estado: estado === '' ? '' : verdadero(f ? f.abierta : false) ? 'abierta' : 'cerrada',
  };
}

function rondaAbiertaPara(ctx: Contexto, personaId: string): boolean {
  const p = persona(ctx, personaId);
  return rondaDeArea(ctx, p ? areaDe(ctx, p) : '').abierta;
}

/** Las áreas con fechas o estado propios en la ronda actual. El portal completa las demás con la general. */
function calendarioDeRonda(ctx: Contexto): { area: string; inicio: string; cierre: string; estado: string }[] {
  const ronda = rondaActiva(ctx);
  const filas = ctx.filas('RondaAreas');
  const salida: { area: string; inicio: string; cierre: string; estado: string }[] = [];
  for (let i = 0; i < filas.length; i += 1) {
    const x = filas[i];
    if (texto(x.ronda_id) !== ronda || texto(x.area) === '') continue;
    const estado = texto(x.abierta) === '' ? '' : verdadero(x.abierta) ? 'abierta' : 'cerrada';
    salida.push({ area: texto(x.area), inicio: fechaIso(x.inicio), cierre: fechaIso(x.cierre), estado });
  }
  return salida;
}

/**
 * Excel convierte en fecha lo que se escribe como 2027-01-05 y lo devuelve
 * como número de serie (46392). Se vuelve a AAAA-MM-DD al leer.
 */
function fechaIso(v: Valor): string {
  const t = texto(v);
  if (!t) return '';
  const n = Number(t);
  if (/^\d+(\.\d+)?$/.test(t) && n > 20000 && n < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000).toISOString().slice(0, 10);
  }
  return t;
}

const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Fechas y estado de un área en la ronda actual. Vacío = igual que la ronda. */
function adminRondaArea(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const area = recortar(d.area, 80);
  if (!area) fallar('datos', 'Falta el área.');
  const inicio = texto(d.inicio);
  const cierre = texto(d.cierre);
  const estado = texto(d.estado);
  if ((inicio && !FECHA_ISO.test(inicio)) || (cierre && !FECHA_ISO.test(cierre))) fallar('datos', 'Las fechas van como AAAA-MM-DD.');
  if (inicio && cierre && cierre < inicio) fallar('datos', 'El cierre no puede ser antes del inicio.');
  if (['', 'abierta', 'cerrada'].indexOf(estado) < 0) fallar('datos', 'Estado inválido.');
  const ronda = rondaActiva(ctx);
  const antes = rondaDeArea(ctx, area);
  const valores: Fila = { inicio, cierre, abierta: estado === '' ? '' : estado === 'abierta', ts: ctx.ahora };
  const f = filaRondaArea(ctx, area);
  if (f) { Object.assign(f, valores); ctx.marcar('RondaAreas', f); }
  else ctx.agregar('RondaAreas', { area, ronda_id: ronda, ...valores });
  const despues = rondaDeArea(ctx, area);
  const resumen = (r: RondaDeArea): string => `${r.inicio || '—'} a ${r.cierre || '—'} · ${r.abierta ? 'abierta' : 'cerrada'}${r.estado ? '' : ' (como la ronda)'}`;
  auditar(ctx, u, {
    accion: 'ronda-area', entidad: 'config', entidad_id: `ronda·${area}`, entidad_nombre: `Ronda de ${area}`,
    campo: 'calendario', antes: resumen(antes), despues: resumen(despues), detalle: recortar(d.motivo, 500),
  });
  return { ok: true, cambios: 1 };
}

function exigirAbierta(ctx: Contexto, personaId: string): void {
  if (!rondaAbiertaPara(ctx, personaId)) fallar('ronda', 'La ronda de esta área está cerrada: ya no se pueden hacer cambios.');
  if (cierreDe(ctx, personaId)) fallar('aprobada', 'Esta evaluación ya está aprobada. Para cambiarla, pide a la administración que la reabra.');
}

/** Solo el líder de la persona (o quien administra) actúa sobre su evaluación como líder. */
function exigirLider(ctx: Contexto, u: Usuario, personaId: string, que: string): Fila {
  const p = persona(ctx, personaId);
  if (!p) fallar('datos', 'Esa persona no existe.');
  if (!u.admin && relacion(ctx, u, personaId) !== 'reporte') fallar('permiso', `Solo el líder de esta persona puede ${que}.`);
  return p as Fila;
}

/* -------------------------------------------------------------------------
   Nivelación: el líder asigna el nivel actual de cada habilidad
   ------------------------------------------------------------------------- */

function guardarNivelacion(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const personaId = texto(d.personaId);
  const p = exigirLider(ctx, u, personaId, 'asignar los niveles');
  exigirAbierta(ctx, personaId);
  const delCargo = habilidadesDelCargo(ctx, p);
  if (!delCargo.size) fallar('cargo', 'Esta persona no tiene un cargo con habilidades.');
  const niveles = (d.niveles ?? {}) as { [skill: string]: unknown };
  const ronda = rondaActiva(ctx);
  let cambios = 0;
  for (const sid of Object.keys(niveles)) {
    if (!delCargo.has(sid)) fallar('datos', `La habilidad ${sid} no es del cargo de esta persona.`);
    const nivel = texto(niveles[sid]);
    if (nivel && NIVELES.indexOf(nivel) < 0) fallar('datos', `Nivel inválido para ${sid}.`);
    const f = ctx.filas('Nivelacion').find((x) => texto(x.ronda_id) === ronda && texto(x.persona_id) === personaId && texto(x.skill_id) === sid);
    if (f && texto(f.nivel) === nivel) continue;
    if (f) {
      f.nivel = nivel; f.autor_id = u.id; f.ts = ctx.ahora; f.fecha = fechaLegible(ctx.ahora);
      ctx.marcar('Nivelacion', f);
    } else if (nivel) {
      ctx.agregar('Nivelacion', { ronda_id: ronda, persona_id: personaId, skill_id: sid, nivel, autor_id: u.id, ts: ctx.ahora, fecha: fechaLegible(ctx.ahora) });
    } else continue;
    cambios += 1;
  }
  if (cambios) {
    auditar(ctx, u, {
      accion: 'nivelacion.guardar', entidad: 'persona', entidad_id: personaId, entidad_nombre: texto(p.nombre),
      equipo_id: liderDe(ctx, p), detalle: `${cambios} niveles asignados o cambiados`,
    });
  }
  return { ok: true, cambios };
}

/* -------------------------------------------------------------------------
   Evaluación de desempeño: notas de 1 a 5, en pasos de 0,1
   ------------------------------------------------------------------------- */

const ROL_POR_RELACION: { [r: string]: string } = { yo: 'Employee', reporte: 'Leader', par: 'Peer' };

/** Una nota válida o null. Acepta coma decimal: es lo que escribe la gente acá. */
function nota(v: unknown): number | null {
  const n = Number(String(v ?? '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 1 || n > 5) return null;
  const redondeada = Math.round(n * 10) / 10;
  return Math.abs(redondeada - n) < 1e-9 ? redondeada : null;
}

function guardarEvaluacion(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const evaluadoId = texto(d.evaluadoId);
  const r = relacion(ctx, u, evaluadoId);
  // El rol sale de la relación, no de la petición: nadie puede declararse
  // líder de alguien para cambiar lo que ve.
  if (!r) fallar('permiso', 'No tienes una evaluación asignada sobre esta persona.');
  // Un par que dejó de serlo (el líder eligió a otro) ya no puede enviar.
  if (r === 'par' && parDe(ctx, evaluadoId) !== u.id) fallar('permiso', 'Ya no eres el par asignado de esta persona.');
  exigirAbierta(ctx, evaluadoId);
  const rol = ROL_POR_RELACION[r as string];
  const evaluado = persona(ctx, evaluadoId) as Fila;
  const delCargo = habilidadesDelCargo(ctx, evaluado);
  if (!delCargo.size) fallar('cargo', 'Esta persona no tiene un cargo con habilidades para evaluar.');

  const respuestas = (d.respuestas ?? {}) as { [skill: string]: unknown };
  const limpias: { [skill: string]: { puntaje: number; comentario: string } } = {};
  const minima = notaBaja(ctx);
  for (const sid of Object.keys(respuestas)) {
    if (!delCargo.has(sid)) fallar('datos', `La habilidad ${sid} no es del cargo de esta persona.`);
    const crudo = respuestas[sid];
    const obj = crudo !== null && typeof crudo === 'object' ? crudo as { [k: string]: unknown } : { puntaje: crudo };
    const n = nota(obj.puntaje);
    if (n === null) fallar('datos', `Nota inválida para ${sid}: va de 1 a 5, con un decimal.`);
    const comentario = recortar(obj.comentario, 2000);
    if ((n as number) < minima && !comentario) {
      fallar('comentario', `Las notas menores a ${String(minima).replace('.', ',')} necesitan un comentario (${texto(skillNombre(ctx, sid))}).`);
    }
    limpias[sid] = { puntaje: n as number, comentario };
  }
  if (!Object.keys(limpias).length) fallar('datos', 'La evaluación llegó sin respuestas.');

  const ronda = rondaActiva(ctx);
  const existentes = ctx.filas('Evaluaciones').filter((e) => texto(e.ronda_id) === ronda
    && texto(e.evaluado_id) === evaluadoId && texto(e.evaluador_id) === u.id && texto(e.rol) === rol);
  let cambiadas = 0;
  for (const sid of Object.keys(limpias)) {
    const { puntaje, comentario } = limpias[sid];
    // Reenviar actualiza en su lugar: enviar dos veces no duplica el promedio.
    const previa = existentes.find((e) => texto(e.skill_id) === sid);
    if (previa) {
      if (Number(previa.puntaje) !== puntaje || texto(previa.comentario) !== comentario || verdadero(previa.anulada)) {
        previa.puntaje = puntaje; previa.comentario = comentario; previa.anulada = false;
        previa.ts = ctx.ahora; previa.fecha = fechaLegible(ctx.ahora);
        ctx.marcar('Evaluaciones', previa);
        cambiadas += 1;
      }
    } else {
      ctx.agregar('Evaluaciones', {
        ronda_id: ronda, evaluado_id: evaluadoId, evaluador_id: u.id, rol, skill_id: sid,
        puntaje, ts: ctx.ahora, fecha: fechaLegible(ctx.ahora), anulada: false, comentario,
      });
      cambiadas += 1;
    }
  }

  auditar(ctx, u, {
    accion: existentes.length ? 'evaluacion.actualizar' : 'evaluacion.enviar',
    entidad: 'persona', entidad_id: evaluadoId, entidad_nombre: texto(evaluado.nombre),
    equipo_id: liderDe(ctx, evaluado),
    detalle: `${rol} · ${Object.keys(limpias).length} habilidades · ${cambiadas} con cambios`,
  });
  const s = estadoEvaluacion(ctx, evaluadoId);
  return { ok: true, rol, guardadas: Object.keys(limpias).length, cambiadas, completa: s.completa };
}

function skillNombre(ctx: Contexto, id: string): string {
  const h = ctx.filas('Habilidades').find((x) => texto(x.id) === id);
  return h ? texto(h.nombre) : id;
}

/* -------------------------------------------------------------------------
   El par: lo elige el líder, uno por persona y ronda
   ------------------------------------------------------------------------- */

function elegirPar(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const evaluadoId = texto(d.evaluadoId);
  const evaluado = exigirLider(ctx, u, evaluadoId, 'elegir su par');
  exigirAbierta(ctx, evaluadoId);
  return fijarPar(ctx, u, evaluado, texto(d.evaluadorId), recortar(d.motivo, 500));
}

/**
 * Deja a `evaluadorId` como único par de la persona en la ronda (vacío = sin
 * par). Lo que el par anterior ya calificó se anula, no se borra: la
 * administración puede restaurarlo y la auditoría muestra qué había.
 */
function fijarPar(ctx: Contexto, u: Usuario, evaluado: Fila, evaluadorId: string, motivo: string): Respuesta {
  const evaluadoId = texto(evaluado.id);
  const ronda = rondaActiva(ctx);
  if (evaluadorId) {
    if (evaluadorId === evaluadoId) fallar('datos', 'Nadie puede ser su propio par.');
    const ev = persona(ctx, evaluadorId);
    if (!ev || !visible(ev)) fallar('datos', 'El par tiene que ser una persona activa.');
    if (evaluadorId === liderDe(ctx, evaluado)) fallar('datos', 'El líder ya evalúa como líder; el par tiene que ser otra persona.');
  }
  const anterior = parDe(ctx, evaluadoId);
  if (anterior === evaluadorId) return { ok: true, cambios: 0 };

  for (const x of ctx.filas('Pares')) {
    if (texto(x.evaluado_id) === evaluadoId && texto(x.ronda_id) === ronda && verdadero(x.activo) && texto(x.evaluador_id) !== evaluadorId) {
      x.activo = false; ctx.marcar('Pares', x);
    }
  }
  if (evaluadorId) {
    const f = ctx.filas('Pares').find((x) => texto(x.evaluador_id) === evaluadorId && texto(x.evaluado_id) === evaluadoId && texto(x.ronda_id) === ronda);
    if (f) { f.activo = true; ctx.marcar('Pares', f); }
    else ctx.agregar('Pares', { evaluador_id: evaluadorId, evaluado_id: evaluadoId, ronda_id: ronda, activo: true });
  }
  let anuladas = 0;
  if (anterior) {
    for (const e of ctx.filas('Evaluaciones')) {
      if (texto(e.ronda_id) === ronda && texto(e.evaluado_id) === evaluadoId && texto(e.evaluador_id) === anterior
        && texto(e.rol) === 'Peer' && !verdadero(e.anulada)) {
        e.anulada = true; ctx.marcar('Evaluaciones', e); anuladas += 1;
      }
    }
  }
  const nombre = (id: string): string => { const p = persona(ctx, id); return p ? texto(p.nombre) : ''; };
  auditar(ctx, u, {
    accion: evaluadorId ? 'asignar-par' : 'quitar-par', entidad: 'persona', entidad_id: evaluadoId,
    entidad_nombre: texto(evaluado.nombre), campo: 'par evaluador', antes: nombre(anterior), despues: nombre(evaluadorId),
    equipo_id: liderDe(ctx, evaluado),
    detalle: [motivo, anuladas ? `${anuladas} notas del par anterior anuladas` : ''].filter(Boolean).join(' · '),
  });
  return { ok: true, cambios: 1, anuladas };
}

/* -------------------------------------------------------------------------
   Aprobación: el líder cierra la evaluación y la persona ve sus números
   ------------------------------------------------------------------------- */

function aprobarEvaluacion(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const personaId = texto(d.personaId);
  const p = exigirLider(ctx, u, personaId, 'aprobar su evaluación');
  exigirAbierta(ctx, personaId);
  const s = estadoEvaluacion(ctx, personaId);
  const nivelados = new Set(ctx.filas('Nivelacion')
    .filter((n) => texto(n.ronda_id) === rondaActiva(ctx) && texto(n.persona_id) === personaId && NIVELES.indexOf(texto(n.nivel)) >= 0)
    .map((n) => texto(n.skill_id)));
  const sinNivel = Array.from(habilidadesDelCargo(ctx, p)).filter((sid) => !nivelados.has(sid)).length;
  if (sinNivel) fallar('incompleta', `Faltan ${sinNivel} habilidades por nivelar.`);
  if (!s.completa) fallar('incompleta', 'Todavía falta que alguno de los tres termine de calificar.');
  ctx.agregar('Cierres', { ronda_id: rondaActiva(ctx), persona_id: personaId, aprobado_por: u.id, ts: ctx.ahora, fecha: fechaLegible(ctx.ahora), activo: true });
  auditar(ctx, u, {
    accion: 'evaluacion.aprobar', entidad: 'persona', entidad_id: personaId, entidad_nombre: texto(p.nombre), equipo_id: liderDe(ctx, p),
  });
  // Las brechas más grandes quedan pedidas a la IA: cuando el líder llegue al
  // plan, sus sugerencias ya están listas.
  return { ok: true, sugerencias_pedidas: encolarBrechas(ctx, u, p) };
}

function adminReabrir(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const personaId = texto(d.personaId);
  const c = cierreDe(ctx, personaId);
  if (!c) return { ok: true, cambios: 0 };
  c.activo = false;
  ctx.marcar('Cierres', c);
  const p = persona(ctx, personaId);
  auditar(ctx, u, {
    accion: 'evaluacion.reabrir', entidad: 'persona', entidad_id: personaId, entidad_nombre: p ? texto(p.nombre) : personaId,
    equipo_id: p ? liderDe(ctx, p) : '', detalle: recortar(d.motivo, 500),
  });
  return { ok: true, cambios: 1 };
}

/* -------------------------------------------------------------------------
   Plan 70/20/10: hasta dos prioridades activas por categoría
   ------------------------------------------------------------------------- */

const ESTADOS = ['Sin empezar', 'En curso', 'Completado', 'Cancelado'];
const METODOS = ['70', '20', '10'];

function salidaPrioridad(ctx: Contexto, x: Fila, conSugerencias: boolean): { [k: string]: unknown } {
  const autor = persona(ctx, texto(x.autor_id));
  let cursos: unknown = [];
  try { cursos = JSON.parse(texto(x.cursos10) || '[]') as unknown; } catch { cursos = []; }
  const s: { [k: string]: unknown } = {
    id: texto(x.id), persona_id: texto(x.persona_id), categoria: texto(x.categoria), skill_id: texto(x.skill_id),
    propuesta70: texto(x.propuesta70), propuesta20: texto(x.propuesta20), cursos10: Array.isArray(cursos) ? cursos : [],
    estado70: texto(x.estado70) || ESTADOS[0], estado20: texto(x.estado20) || ESTADOS[0], estado10: texto(x.estado10) || ESTADOS[0],
    autor_id: texto(x.autor_id), autor: autor ? texto(autor.nombre) : '',
    ts_creado: Number(x.ts_creado) || null, ts_editado: Number(x.ts_editado) || null,
  };
  if (conSugerencias) { s.sugerencia70 = texto(x.sugerencia70); s.sugerencia20 = texto(x.sugerencia20); }
  return s;
}

/** Igualdad «de copiar y pegar»: sin mayúsculas, tildes, espacios ni puntuación. */
function mismoTexto(a: string, b: string): boolean {
  const n = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  return n(a).length > 0 && n(a) === n(b);
}

function activa(x: Fila): boolean {
  return !verdadero(x.oculto) && METODOS.some((m) => texto(x[`estado${m}`]) !== 'Cancelado');
}

function guardarPrioridad(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const personaId = texto(d.personaId);
  const p = exigirLider(ctx, u, personaId, 'armar su plan');
  if (!rondaAbiertaPara(ctx, personaId)) fallar('ronda', 'La ronda de esta área está cerrada.');
  if (!estadoEvaluacion(ctx, personaId).completa) fallar('incompleta', 'El plan se arma cuando los tres terminaron de calificar.');

  const skillId = texto(d.skillId);
  if (!habilidadesDelCargo(ctx, p).has(skillId)) fallar('datos', 'Esa habilidad no es del cargo de esta persona.');
  const h = ctx.filas('Habilidades').find((x) => texto(x.id) === skillId) as Fila;
  const categoria = texto(h.tipo);

  const sug70 = recortar(d.sugerencia70, 4000);
  const sug20 = recortar(d.sugerencia20, 4000);
  const prop70 = recortar(d.propuesta70, 4000);
  const prop20 = recortar(d.propuesta20, 4000);
  if (!prop70 || !prop20) fallar('datos', 'Escribe la propuesta de experiencia (70 %) y la de mentoría (20 %).');
  if (mismoTexto(prop70, sug70) || mismoTexto(prop20, sug20)) {
    fallar('copia', 'La propuesta no puede ser igual a la sugerencia: adáptala a lo que esta persona va a hacer de verdad.');
  }
  const cursos = (Array.isArray(d.cursos10) ? (d.cursos10 as unknown[]) : []).slice(0, 15).map((c) => {
    const o = (c ?? {}) as { [k: string]: unknown };
    const url = texto(o.url);
    return { titulo: recortar(o.titulo, 300), url: /^https:\/\/(www\.)?linkedin\.com\//.test(url) ? recortar(url, 500) : '' };
  }).filter((c) => c.titulo);

  const ronda = rondaActiva(ctx);
  const id = texto(d.id);
  const propias = ctx.filas('Prioridades').filter((x) => texto(x.ronda_id) === ronda && texto(x.persona_id) === personaId);
  if (id) {
    const f = propias.find((x) => texto(x.id) === id && !verdadero(x.oculto));
    if (!f) fallar('datos', 'Esa prioridad ya no existe.');
    const fila = f as Fila;
    if (texto(fila.skill_id) !== skillId && propias.some((x) => x !== fila && activa(x) && texto(x.skill_id) === skillId)) {
      fallar('datos', 'Esa habilidad ya es una prioridad activa.');
    }
    const valores: Fila = {
      skill_id: skillId, categoria, sugerencia70: sug70, sugerencia20: sug20,
      propuesta70: prop70, propuesta20: prop20, cursos10: JSON.stringify(cursos),
    };
    for (const campo of Object.keys(valores)) {
      if (texto(fila[campo]) === texto(valores[campo])) continue;
      if (campo.indexOf('propuesta') === 0 || campo === 'skill_id' || campo === 'cursos10') {
        auditar(ctx, u, {
          accion: 'plan.editar', entidad: 'plan', entidad_id: id, entidad_nombre: `${skillNombre(ctx, skillId)} · ${texto(p.nombre)}`,
          campo, antes: texto(fila[campo]), despues: texto(valores[campo]), equipo_id: liderDe(ctx, p),
        });
      }
      fila[campo] = valores[campo];
    }
    fila.ts_editado = ctx.ahora;
    ctx.marcar('Prioridades', fila);
    return { ok: true, prioridad: salidaPrioridad(ctx, fila, true) };
  }

  if (propias.filter((x) => activa(x) && texto(x.categoria) === categoria).length >= 2) {
    fallar('cupo', 'Ya hay dos prioridades activas en esta categoría. Cancela una para abrir otra.');
  }
  if (propias.some((x) => activa(x) && texto(x.skill_id) === skillId)) fallar('datos', 'Esa habilidad ya es una prioridad activa.');
  const nueva = ctx.agregar('Prioridades', {
    id: `pri-${ctx.ahora.toString(36)}-${ctx.entropia.slice(0, 6) || '0'}`, ronda_id: ronda, persona_id: personaId,
    categoria, skill_id: skillId, sugerencia70: sug70, propuesta70: prop70, estado70: ESTADOS[0],
    sugerencia20: sug20, propuesta20: prop20, estado20: ESTADOS[0], cursos10: JSON.stringify(cursos), estado10: ESTADOS[0],
    autor_id: u.id, ts_creado: ctx.ahora, ts_editado: ctx.ahora, oculto: false,
  });
  auditar(ctx, u, {
    accion: 'plan.crear', entidad: 'plan', entidad_id: texto(nueva.id), entidad_nombre: `${skillNombre(ctx, skillId)} · ${texto(p.nombre)}`,
    equipo_id: liderDe(ctx, p),
  });
  return { ok: true, prioridad: salidaPrioridad(ctx, nueva, true) };
}

/** El estado de cada acción lo actualizan el líder y, con la evaluación aprobada, la persona. */
function estadoPrioridad(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const f = ctx.filas('Prioridades').find((x) => texto(x.id) === texto(d.id) && !verdadero(x.oculto));
  if (!f) fallar('datos', 'Esa prioridad ya no existe.');
  const fila = f as Fila;
  const personaId = texto(fila.persona_id);
  const r = u.admin ? 'admin' : relacion(ctx, u, personaId);
  const puede = r === 'admin' || r === 'reporte' || (r === 'yo' && Boolean(cierreDe(ctx, personaId)));
  if (!puede) fallar('permiso', 'No puedes cambiar este plan.');
  const metodo = texto(d.metodo);
  const estado = texto(d.estado);
  if (METODOS.indexOf(metodo) < 0) fallar('datos', 'Acción inválida.');
  if (ESTADOS.indexOf(estado) < 0) fallar('datos', 'Estado inválido.');
  // La persona avanza su plan; cancelar una prioridad es decisión del líder.
  if (r === 'yo' && estado === 'Cancelado') fallar('permiso', 'Solo tu líder puede cancelar una acción del plan.');
  const campo = `estado${metodo}`;
  const antes = texto(fila[campo]) || ESTADOS[0];
  if (antes === estado) return { ok: true, cambios: 0 };
  // Reactivar una cancelada no puede pasarse del cupo de la categoría.
  if (antes === 'Cancelado' && !activa(fila)) {
    const activas = ctx.filas('Prioridades').filter((x) => x !== fila && texto(x.ronda_id) === texto(fila.ronda_id)
      && texto(x.persona_id) === personaId && texto(x.categoria) === texto(fila.categoria) && activa(x)).length;
    if (activas >= 2) fallar('cupo', 'Ya hay dos prioridades activas en esta categoría.');
  }
  fila[campo] = estado;
  fila.ts_editado = ctx.ahora;
  ctx.marcar('Prioridades', fila);
  const p = persona(ctx, personaId);
  auditar(ctx, u, {
    accion: 'plan.estado', entidad: 'plan', entidad_id: texto(fila.id),
    entidad_nombre: `${skillNombre(ctx, texto(fila.skill_id))} · ${p ? texto(p.nombre) : ''}`,
    campo: `estado ${metodo} %`, antes, despues: estado, equipo_id: p ? liderDe(ctx, p) : '',
  });
  return { ok: true, cambios: 1, prioridad: salidaPrioridad(ctx, fila, r !== 'yo') };
}

function borrarPrioridad(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const f = ctx.filas('Prioridades').find((x) => texto(x.id) === texto(d.id) && !verdadero(x.oculto));
  if (!f) fallar('datos', 'Esa prioridad ya no existe.');
  const fila = f as Fila;
  const p = exigirLider(ctx, u, texto(fila.persona_id), 'cambiar su plan');
  // Se oculta, no se borra: la auditoría tiene que poder mostrar qué había.
  fila.oculto = true;
  ctx.marcar('Prioridades', fila);
  auditar(ctx, u, {
    accion: 'plan.borrar', entidad: 'plan', entidad_id: texto(fila.id),
    entidad_nombre: `${skillNombre(ctx, texto(fila.skill_id))} · ${texto(p.nombre)}`, equipo_id: liderDe(ctx, p),
  });
  return { ok: true };
}

/* -------------------------------------------------------------------------
   Administración
   ------------------------------------------------------------------------- */

interface Entidad { tabla: string; campos: string[]; booleanos: string[]; }

const ENTIDADES: { [nombre: string]: Entidad } = {
  persona: { tabla: 'Personas', campos: ['nombre', 'correo', 'cargo_id', 'lider_id', 'area', 'activo', 'oculto'], booleanos: ['activo', 'oculto'] },
  cargo: { tabla: 'Cargos', campos: ['nombre', 'area', 'oculto'], booleanos: ['oculto'] },
  habilidad: {
    tabla: 'Habilidades',
    campos: ['nombre', 'tipo', 'departamento', 'descripcion', 'nivel_basico', 'nivel_intermedio', 'nivel_avanzado', 'nivel_experto', 'activa', 'oculto'],
    booleanos: ['activa', 'oculto'],
  },
  config: { tabla: 'Config', campos: ['valor'], booleanos: [] },
};

function idDe(entidad: string, f: Fila): string {
  return entidad === 'config' ? texto(f.clave) : texto(f.id);
}

function buscarEntidad(ctx: Contexto, entidad: string, id: string): Fila {
  const def = ENTIDADES[entidad];
  if (!def) fallar('datos', `Entidad desconocida: ${entidad}.`);
  const f = ctx.filas(def.tabla).find((x) => idDe(entidad, x) === id);
  if (!f) fallar('datos', `No existe ${entidad} con id ${id}.`);
  return f as Fila;
}

/** Valida un valor nuevo y lo normaliza. Devuelve el valor a guardar. */
function validarCampo(ctx: Contexto, entidad: string, f: Fila | null, campo: string, v: unknown): Valor {
  const def = ENTIDADES[entidad];
  if (def.booleanos.indexOf(campo) >= 0) return verdadero(v);
  const t = recortar(v, campo.indexOf('nivel_') === 0 || campo === 'descripcion' ? 4000 : 300);

  if (campo === 'nombre' && !t) fallar('datos', 'El nombre no puede quedar vacío.');
  if (entidad === 'persona' && campo === 'correo') {
    const c = t.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c)) fallar('datos', 'El correo no tiene un formato válido.');
    const otro = personaPorCorreo(ctx, c);
    if (otro && (!f || texto(otro.id) !== texto(f.id))) fallar('datos', `Ese correo ya lo tiene ${texto(otro.nombre)}.`);
    return c;
  }
  if (campo === 'cargo_id' && t && !ctx.filas('Cargos').some((c) => texto(c.id) === t)) fallar('datos', 'Ese cargo no existe.');
  if (entidad === 'persona' && campo === 'lider_id' && t) {
    const l = persona(ctx, t);
    if (!l || !verdadero(l.activo)) fallar('datos', 'El líder tiene que ser una persona activa.');
    if (f && t === texto(f.id)) fallar('datos', 'Una persona no puede ser su propia líder.');
    // Sin ciclos: subiendo desde el líder nuevo no se puede llegar a esta
    // persona, o los dos se verían como reporte del otro.
    if (f) {
      const vistos = new Set<string>();
      let x: Fila | null = l;
      while (x && !vistos.has(texto(x.id))) {
        if (texto(x.id) === texto(f.id)) fallar('datos', `${texto((l as Fila).nombre)} depende de ${texto(f.nombre)}: no puede ser su líder.`);
        vistos.add(texto(x.id));
        x = persona(ctx, liderDe(ctx, x));
      }
    }
  }
  if (entidad === 'habilidad' && campo === 'tipo' && TIPOS.indexOf(t) < 0) fallar('datos', `La categoría debe ser ${TIPOS.join(', ')}.`);
  return t;
}

function nombreEntidad(entidad: string, f: Fila): string {
  return entidad === 'config' ? texto(f.clave) : texto(f.nombre);
}

/** Para la auditoría: el líder de la persona afectada (la columna se sigue llamando equipo_id). */
function equipoDeEntidad(entidad: string, f: Fila): string {
  return entidad === 'persona' ? texto(f.lider_id) : '';
}

function adminActualizar(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const entidad = texto(d.entidad);
  const id = texto(d.id);
  const f = buscarEntidad(ctx, entidad, id);
  const def = ENTIDADES[entidad];
  const cambios = { ...((d.cambios ?? {}) as { [campo: string]: unknown }) };
  const motivo = recortar(d.motivo, 500);

  if (entidad === 'config' && CONFIG_SECRETA.indexOf(id) >= 0) {
    fallar('permiso', 'Esta clave se cambia solo en el Excel, no desde el portal.');
  }
  if (entidad === 'persona' && id === u.id && 'activo' in cambios && !verdadero(cambios.activo)) {
    fallar('datos', 'No puedes desactivarte a ti mismo: perderías el acceso a la administración.');
  }
  // El rol de administración viaja con el resto de la persona y se guarda en
  // la misma ejecución: si algo falla, no se guarda nada. Dos llamadas
  // separadas dejaban la mitad guardada cuando la segunda fallaba.
  let admin: boolean | null = null;
  if (entidad === 'persona' && 'admin' in cambios) {
    admin = verdadero(cambios.admin);
    delete cambios.admin;
    if (!admin && id === u.id) fallar('datos', 'No puedes quitarte a ti mismo el rol de administrador.');
  }

  const nuevos: Fila = {};
  for (const campo of Object.keys(cambios)) {
    if (def.campos.indexOf(campo) < 0) fallar('datos', `El campo ${campo} no se puede modificar en ${entidad}.`);
    nuevos[campo] = validarCampo(ctx, entidad, f, campo, cambios[campo]);
  }

  let n = 0;
  const equipoAntes = equipoDeEntidad(entidad, f);
  for (const campo of Object.keys(nuevos)) {
    const antes = f[campo];
    if (texto(antes) === texto(nuevos[campo]) && verdadero(antes) === verdadero(nuevos[campo])) continue;
    f[campo] = nuevos[campo];
    n += 1;
    auditar(ctx, u, {
      accion: accionDeCampo(campo, nuevos[campo]), entidad, entidad_id: id, entidad_nombre: nombreEntidad(entidad, f),
      campo, antes: texto(antes), despues: texto(nuevos[campo]),
      // Un cambio de líder queda con los dos líderes: el de antes y el nuevo.
      equipo_id: campo === 'lider_id' ? `${equipoAntes} → ${texto(nuevos[campo])}` : equipoDeEntidad(entidad, f),
      detalle: motivo,
    });
  }
  if (n) {
    ctx.marcar(def.tabla, f);
    if (entidad === 'config') ctx.configCache = null;
  }
  if (admin !== null) n += Number(adminAdministrador(ctx, u, { personaId: id, activo: admin, motivo }).cambios);
  return { ok: true, cambios: n };
}

/* -------------------------------------------------------------------------
   Importar desde Excel: personas, y el catálogo de un área nueva
   -------------------------------------------------------------------------
   El portal lee el archivo en el navegador y manda solo las filas. Todo o
   nada: se valida el archivo entero antes de escribir, y si una fila tiene
   un error no se guarda ninguna (la ejecución descarta lo anotado). Cada
   alta y cada cambio queda en la auditoría como si se hubiera hecho a mano.
   ------------------------------------------------------------------------- */

const MAX_FILAS_IMPORTAR = 500;

/** Para comparar nombres: sin tildes, sin mayúsculas, espacios simples. */
function clave(v: unknown): string {
  return texto(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function filasDe(v: unknown, que: string): { [k: string]: unknown }[] {
  if (!Array.isArray(v)) fallar('datos', `Faltan ${que}.`);
  const lista = v as { [k: string]: unknown }[];
  if (lista.length > MAX_FILAS_IMPORTAR) fallar('datos', `Son ${lista.length} filas de ${que}; el máximo por archivo es ${MAX_FILAS_IMPORTAR}.`);
  return lista;
}

function fallarConLista(errores: string[]): void {
  if (!errores.length) return;
  const mas = errores.length > 12 ? ` Y ${errores.length - 12} más.` : '';
  fallar('datos', `No se cargó nada. Corrige el archivo: ${errores.slice(0, 12).join(' ')}${mas}`);
}

/** El cargo por id o por nombre; si el nombre se repite en varias áreas, el del área indicada. */
function cargoPorNombre(ctx: Contexto, valor: string, area: string): Fila | null {
  const cargos = ctx.filas('Cargos');
  const porId = cargos.find((c) => texto(c.id) === valor);
  if (porId) return porId;
  const k = clave(valor);
  const iguales = cargos.filter((c) => clave(c.nombre) === k);
  if (iguales.length <= 1) return iguales[0] ?? null;
  return iguales.find((c) => clave(c.area) === clave(area)) ?? null;
}

/**
 * Personas: {filas: [{nombre, correo, cargo, area, lider}]}. `cargo` es el
 * nombre (o id) de un cargo que ya existe; `lider` es el correo del líder,
 * que puede venir en el mismo archivo. Si el correo ya existe, se actualiza.
 */
function adminImportarPersonas(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const filas = filasDe(d.filas, 'personas');
  if (!filas.length) fallar('datos', 'El archivo no trae personas.');
  const motivo = recortar(d.motivo, 500) || 'Importación de personas desde Excel';
  const errores: string[] = [];
  const vistos: { [correo: string]: number } = {};
  const listas: { n: number; nombre: string; correo: string; cargoId: string; area: string; lider: string }[] = [];

  for (let i = 0; i < filas.length; i += 1) {
    const f = filas[i];
    const n = i + 2;   // la fila 1 del Excel es la cabecera
    const nombre = recortar(f.nombre, 300);
    const correo = normalizarCorreo(f.correo);
    const cargoTexto = recortar(f.cargo, 300);
    const lider = normalizarCorreo(f.lider);
    let area = recortar(f.area, 80);
    if (!nombre) errores.push(`Fila ${n}: falta el nombre.`);
    if (!correo) { errores.push(`Fila ${n}: falta el correo.`); continue; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) { errores.push(`Fila ${n}: el correo «${texto(f.correo)}» no es válido.`); continue; }
    if (vistos[correo]) { errores.push(`Fila ${n}: el correo ${correo} ya está en la fila ${vistos[correo]}.`); continue; }
    vistos[correo] = n;
    let cargoId = '';
    if (cargoTexto) {
      const c = cargoPorNombre(ctx, cargoTexto, area);
      if (!c) errores.push(`Fila ${n}: no existe el cargo «${cargoTexto}».`);
      else { cargoId = texto(c.id); if (!area) area = texto(c.area); }
    }
    if (lider && lider === correo) errores.push(`Fila ${n}: una persona no puede ser su propia líder.`);
    listas.push({ n, nombre, correo, cargoId, area, lider });
  }
  for (let i = 0; i < listas.length; i += 1) {
    const l = listas[i];
    if (!l.lider || vistos[l.lider]) continue;
    const existente = personaPorCorreo(ctx, l.lider);
    if (!existente) errores.push(`Fila ${l.n}: el líder ${l.lider} no está en el archivo ni en el portal.`);
    else if (!verdadero(existente.activo)) errores.push(`Fila ${l.n}: el líder ${l.lider} está inactivo.`);
  }
  fallarConLista(errores);

  // Primero todas las personas, sin líder: así un líder del mismo archivo ya existe al asignarlo.
  let creadas = 0;
  let actualizadas = 0;
  for (let i = 0; i < listas.length; i += 1) {
    const l = listas[i];
    const existente = personaPorCorreo(ctx, l.correo);
    if (!existente) {
      const valores: { [k: string]: unknown } = { nombre: l.nombre, correo: l.correo, area: l.area, cargo_id: l.cargoId };
      adminCrear(ctx, u, { entidad: 'persona', valores });
      creadas += 1;
      continue;
    }
    const cambios: { [k: string]: unknown } = {};
    if (l.nombre && l.nombre !== texto(existente.nombre)) cambios.nombre = l.nombre;
    if (l.area && l.area !== texto(existente.area)) cambios.area = l.area;
    if (l.cargoId && l.cargoId !== texto(existente.cargo_id)) cambios.cargo_id = l.cargoId;
    if (!verdadero(existente.activo)) cambios.activo = true;
    if (Object.keys(cambios).length) {
      adminActualizar(ctx, u, { entidad: 'persona', id: texto(existente.id), cambios, motivo });
      actualizadas += 1;
    }
  }
  let lideres = 0;
  for (let i = 0; i < listas.length; i += 1) {
    const l = listas[i];
    if (!l.lider) continue;
    const p = personaPorCorreo(ctx, l.correo) as Fila;
    const jefe = personaPorCorreo(ctx, l.lider) as Fila;
    if (texto(p.lider_id) === texto(jefe.id)) continue;
    adminActualizar(ctx, u, { entidad: 'persona', id: texto(p.id), cambios: { lider_id: texto(jefe.id) }, motivo });
    lideres += 1;
  }
  const sinCambios = listas.length - creadas - actualizadas;
  return { ok: true, creadas, actualizadas, lideres, sinCambios };
}

/**
 * Catálogo de un área: {area, habilidades: [{nombre, tipo, descripcion,
 * nivel_basico..nivel_experto}], cargos: [{cargo, habilidad, nivel}]}.
 * Las funciones quedan del área. Una hard o soft skill que ya existe con el
 * mismo nombre se reutiliza; una función solo si ya es de esta área.
 */
function adminImportarCatalogo(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const area = recortar(d.area, 80);
  if (!area) fallar('datos', 'Falta el área del catálogo.');
  const habilidades = filasDe(d.habilidades, 'habilidades');
  const asignaciones = filasDe(d.cargos, 'cargos');
  if (!asignaciones.length) fallar('datos', 'El archivo no trae cargos.');
  const motivo = recortar(d.motivo, 500) || `Catálogo de ${area} desde Excel`;
  const errores: string[] = [];
  const catalogo = ctx.filas('Habilidades');

  // Habilidades: las del archivo, y si no, las que ya existen.
  const delArchivo: { [k: string]: { [k: string]: unknown } } = {};
  for (let i = 0; i < habilidades.length; i += 1) {
    const h = habilidades[i];
    const n = i + 2;
    const k = clave(h.nombre);
    if (!k) { errores.push(`Habilidades, fila ${n}: falta el nombre.`); continue; }
    if (TIPOS.indexOf(texto(h.tipo)) < 0) errores.push(`Habilidades, fila ${n}: la categoría de «${texto(h.nombre)}» debe ser Función, Hard Skill o Soft Skill.`);
    if (delArchivo[k]) errores.push(`Habilidades, fila ${n}: «${texto(h.nombre)}» está repetida.`);
    delArchivo[k] = h;
  }
  const existente = (k: string, tipo: string): Fila | null => catalogo.find((h) => clave(h.nombre) === k
    && (!tipo || texto(h.tipo) === tipo)
    && (texto(h.tipo) !== 'Funcion' || clave(h.departamento) === clave(area))) ?? null;

  const cargosVistos: { [k: string]: boolean } = {};
  const parVisto: { [k: string]: number } = {};
  for (let i = 0; i < asignaciones.length; i += 1) {
    const a = asignaciones[i];
    const n = i + 2;
    const kc = clave(a.cargo);
    const kh = clave(a.habilidad);
    if (!kc) { errores.push(`Cargos, fila ${n}: falta el cargo.`); continue; }
    cargosVistos[kc] = true;
    if (!kh) { errores.push(`Cargos, fila ${n}: falta la habilidad.`); continue; }
    if (NIVELES.indexOf(texto(a.nivel)) < 0) errores.push(`Cargos, fila ${n}: el nivel debe ser Básico, Intermedio, Avanzado o Experto.`);
    if (!delArchivo[kh] && !existente(kh, '')) errores.push(`Cargos, fila ${n}: «${texto(a.habilidad)}» no está en la hoja Habilidades ni en el catálogo de ${area}.`);
    const par = `${kc}|${kh}`;
    if (parVisto[par]) errores.push(`Cargos, fila ${n}: «${texto(a.habilidad)}» ya está para ese cargo en la fila ${parVisto[par]}.`);
    parVisto[par] = n;
  }
  fallarConLista(errores);

  // Altas de habilidades.
  const idPorClave: { [k: string]: string } = {};
  let habCreadas = 0;
  let habReutilizadas = 0;
  const claves = Object.keys(delArchivo);
  for (let i = 0; i < claves.length; i += 1) {
    const h = delArchivo[claves[i]];
    const tipo = texto(h.tipo);
    const ya = existente(claves[i], tipo);
    if (ya) { idPorClave[claves[i]] = texto(ya.id); habReutilizadas += 1; continue; }
    const valores: { [k: string]: unknown } = {
      nombre: recortar(h.nombre, 300), tipo, departamento: area, descripcion: texto(h.descripcion),
      nivel_basico: texto(h.nivel_basico), nivel_intermedio: texto(h.nivel_intermedio),
      nivel_avanzado: texto(h.nivel_avanzado), nivel_experto: texto(h.nivel_experto),
    };
    const r = adminCrear(ctx, u, { entidad: 'habilidad', valores });
    idPorClave[claves[i]] = texto(r.id);
    habCreadas += 1;
  }

  // Cargos del área: se reutiliza el que ya existe con ese nombre en el área.
  const cargoPorClave: { [k: string]: string } = {};
  let cargosCreados = 0;
  const nombresCargo = Object.keys(cargosVistos);
  for (let i = 0; i < asignaciones.length; i += 1) {
    const kc = clave(asignaciones[i].cargo);
    if (cargoPorClave[kc]) continue;
    const ya = ctx.filas('Cargos').find((c) => clave(c.nombre) === kc && clave(c.area) === clave(area));
    if (ya) { cargoPorClave[kc] = texto(ya.id); continue; }
    const valores: { [k: string]: unknown } = { nombre: recortar(asignaciones[i].cargo, 300), area };
    const r = adminCrear(ctx, u, { entidad: 'cargo', valores });
    cargoPorClave[kc] = texto(r.id);
    cargosCreados += 1;
  }

  let niveles = 0;
  for (let i = 0; i < asignaciones.length; i += 1) {
    const a = asignaciones[i];
    const kh = clave(a.habilidad);
    const skillId = idPorClave[kh] || texto((existente(kh, '') as Fila).id);
    niveles += nivelEsperado(ctx, u, cargoPorClave[clave(a.cargo)], skillId, texto(a.nivel), motivo);
  }
  const cargosTotal = nombresCargo.length;
  return { ok: true, habCreadas, habReutilizadas, cargosCreados, cargosTotal, niveles };
}

/* -------------------------------------------------------------------------
   Fórmulas del modelo (hoja Modelo)
   -------------------------------------------------------------------------
   Los pesos y cortes que el portal usa para calcular. Los valores del V6 son
   la base: una clave que falta en el libro (o está mal escrita) toma el valor
   del V6. La administración los cambia desde Fórmulas, de a una clave, con
   motivo, y el cambio queda en la auditoría con el antes y el después.
   El navegador recalcula con el modelo nuevo apenas recarga: cambia los
   resultados de todas las personas, también los de rondas cerradas.
   ------------------------------------------------------------------------- */

const MODELO_V6: { [clave: string]: unknown } = {
  pesos_evaluador: { Employee: 1, Leader: 1, Peer: 1 },
  pesos_categoria: { Funcion: 0.5, 'Soft Skill': 0.25, 'Hard Skill': 0.25 },
  pesos_potencial: { 'Soft Skill': 0.5, 'Hard Skill': 0.5 },
  valor_nivel: { Basic: 40, Intermediate: 70, Advanced: 85, Expert: 100 },
  bandas_total: [
    { nivel: 'Basic', min: 40, max: 60 }, { nivel: 'Intermediate', min: 61, max: 75 },
    { nivel: 'Advanced', min: 76, max: 90 }, { nivel: 'Expert', min: 91, max: 100 },
  ],
  bandas_puntaje: [
    { puntaje: 1, etiqueta: 'Critical (Severe)' }, { puntaje: 1.5, etiqueta: 'Critical (Moderate)' },
    { puntaje: 2, etiqueta: 'Low (Incomplete)' }, { puntaje: 2.5, etiqueta: 'Low (Close to Target)' },
    { puntaje: 3, etiqueta: 'Satisfactory' }, { puntaje: 3.5, etiqueta: 'Good / Satisfactory' },
    { puntaje: 4, etiqueta: 'Outstanding' }, { puntaje: 4.5, etiqueta: 'Outstanding +' },
    { puntaje: 4.8, etiqueta: 'Excellent' }, { puntaje: 5, etiqueta: 'Exceptional' },
  ],
  nota_con_comentario: 3,
  cortes_matriz: { medio: 3, alto: 4 },
};

const NOMBRE_FORMULA: { [clave: string]: string } = {
  pesos_evaluador: 'Peso de cada evaluador', pesos_categoria: 'Peso de cada categoría',
  pesos_potencial: 'Potencial de la matriz de talento', valor_nivel: 'Valor de cada nivel',
  bandas_total: 'Rangos del resultado de nivel', bandas_puntaje: 'Escala de desempeño',
  nota_con_comentario: 'Nota baja', cortes_matriz: 'Cortes de la matriz de talento',
};

const NOMBRE_PARTE: { [k: string]: string } = {
  Employee: 'la persona', Leader: 'el líder', Peer: 'el par',
  Funcion: 'funciones', 'Soft Skill': 'habilidades blandas', 'Hard Skill': 'habilidades técnicas',
  Basic: 'Básico', Intermediate: 'Intermedio', Advanced: 'Avanzado', Expert: 'Experto',
};

/** El modelo vigente: el del V6, con lo que la hoja Modelo cambie encima. */
function modeloDe(ctx: Contexto): { [clave: string]: unknown } {
  const m: { [clave: string]: unknown } = {};
  for (const k of Object.keys(MODELO_V6)) m[k] = MODELO_V6[k];
  for (const f of ctx.filas('Modelo')) {
    try { m[texto(f.clave)] = JSON.parse(texto(f.valor_json)) as unknown; } catch { /* mal escrita: queda la del V6 */ }
  }
  return m;
}

/** Bajo esta nota el comentario es obligatorio y el desempeño se considera bajo. */
function notaBaja(ctx: Contexto): number {
  const v = Number(modeloDe(ctx).nota_con_comentario);
  return v >= 1 && v <= 5 ? v : 3;
}

const conDecimal = (n: number): string => String(n).replace('.', ',');

/** Un número dentro de [min, max] con a lo sumo `decimales` decimales. */
function numeroFormula(v: unknown, min: number, max: number, decimales: number, que: string): number {
  const n = Number(String(v ?? '').replace(',', '.'));
  const f = Math.pow(10, decimales);
  if (String(v ?? '').trim() === '' || !isFinite(n) || n < min || n > max || Math.abs(Math.round(n * f) / f - n) > 1e-9) {
    fallar('datos', `${que}: escribe un número de ${conDecimal(min)} a ${conDecimal(max)}${decimales ? `, con hasta ${decimales} decimal${decimales > 1 ? 'es' : ''}` : ', sin decimales'}.`);
  }
  return Math.round(n * f) / f;
}

/** Pesos en fracciones (0,5 = 50 %) que suman 1. */
function pesosFormula(v: unknown, partes: string[], que: string): { [k: string]: number } {
  const o = (v !== null && typeof v === 'object' ? v : {}) as { [k: string]: unknown };
  const out: { [k: string]: number } = {};
  let suma = 0;
  for (const k of partes) {
    out[k] = numeroFormula(o[k], 0, 1, 4, `Peso de ${NOMBRE_PARTE[k]}`);
    suma += out[k];
  }
  if (Math.abs(suma - 1) > 0.0005) fallar('datos', `${que}: los pesos deben sumar 100 %.`);
  return out;
}

function validarFormula(ctx: Contexto, clave: string, v: unknown): unknown {
  const que = NOMBRE_FORMULA[clave];
  if (clave === 'pesos_evaluador') return pesosFormula(v, ['Employee', 'Leader', 'Peer'], que);
  if (clave === 'pesos_categoria') return pesosFormula(v, ['Funcion', 'Soft Skill', 'Hard Skill'], que);
  if (clave === 'pesos_potencial') return pesosFormula(v, ['Soft Skill', 'Hard Skill'], que);
  if (clave === 'nota_con_comentario') return numeroFormula(v, 1, 5, 1, que);
  if (clave === 'valor_nivel') {
    const o = (v !== null && typeof v === 'object' ? v : {}) as { [k: string]: unknown };
    const out: { [k: string]: number } = {};
    let antes = -1;
    for (const k of NIVELES) {
      out[k] = numeroFormula(o[k], 0, 100, 0, `Valor de ${NOMBRE_PARTE[k]}`);
      if (out[k] <= antes) fallar('datos', `${que}: cada nivel debe valer más que el anterior.`);
      antes = out[k];
    }
    return out;
  }
  if (clave === 'bandas_total') {
    // Llegan los cuatro «desde»: cada rango llega hasta el «desde» siguiente
    // menos 1, y el último hasta 100.
    const desde = Array.isArray(v) ? v as unknown[] : [];
    if (desde.length !== NIVELES.length) fallar('datos', `${que}: faltan rangos.`);
    const min = NIVELES.map((k, i) => numeroFormula(desde[i], 0, 100, 0, `Desde dónde es ${NOMBRE_PARTE[k]}`));
    for (let i = 1; i < min.length; i += 1) {
      if (min[i] <= min[i - 1]) fallar('datos', `${que}: cada rango debe empezar después del anterior.`);
    }
    return NIVELES.map((k, i) => ({ nivel: k, min: min[i], max: i + 1 < min.length ? min[i + 1] - 1 : 100 }));
  }
  if (clave === 'bandas_puntaje') {
    // Solo cambian los umbrales: las etiquetas son las del V6, en su orden.
    const actuales = (modeloDe(ctx).bandas_puntaje ?? MODELO_V6.bandas_puntaje) as { puntaje: number; etiqueta: string }[];
    const umbrales = Array.isArray(v) ? v as unknown[] : [];
    if (umbrales.length !== actuales.length) fallar('datos', `${que}: faltan escalones.`);
    let antes = 0;
    return actuales.map((b, i) => {
      const n = numeroFormula(umbrales[i], 1, 5, 1, `Desde dónde es «${b.etiqueta}»`);
      if (i === 0 && n !== 1) fallar('datos', `${que}: el primer escalón empieza en 1.`);
      if (i > 0 && n <= antes) fallar('datos', `${que}: cada escalón debe empezar después del anterior.`);
      antes = n;
      return { puntaje: n, etiqueta: b.etiqueta };
    });
  }
  if (clave === 'cortes_matriz') {
    const o = (v !== null && typeof v === 'object' ? v : {}) as { [k: string]: unknown };
    const medio = numeroFormula(o.medio, 1, 5, 1, 'Desde dónde es medio');
    const alto = numeroFormula(o.alto, 1, 5, 1, 'Desde dónde es alto');
    if (!(medio > 1 && alto > medio)) fallar('datos', `${que}: «medio» debe ser mayor que 1 y «alto» mayor que «medio».`);
    return { medio, alto };
  }
  return fallar('datos', 'Esa fórmula no existe.');
}

function adminModelo(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const clave = texto(d.clave);
  if (!(clave in MODELO_V6)) fallar('datos', 'Esa fórmula no existe.');
  const motivo = recortar(d.motivo, 500);
  if (!motivo) fallar('datos', 'Escribe el motivo: el cambio recalcula los resultados de todas las personas.');
  const restablecer = verdadero(d.restablecer);
  const nuevo = JSON.stringify(restablecer ? MODELO_V6[clave] : validarFormula(ctx, clave, d.valor));
  const antes = JSON.stringify(modeloDe(ctx)[clave]);
  if (nuevo === antes) return { ok: true, cambios: 0 };
  const fila = ctx.filas('Modelo').find((f) => texto(f.clave) === clave);
  if (fila) {
    fila.valor_json = nuevo;
    ctx.marcar('Modelo', fila);
  } else {
    ctx.agregar('Modelo', { clave, valor_json: nuevo });
  }
  auditar(ctx, u, {
    accion: restablecer ? 'restablecer-formula' : 'editar-formula', entidad: 'modelo', entidad_id: clave,
    entidad_nombre: NOMBRE_FORMULA[clave], campo: 'valor', antes, despues: nuevo, detalle: motivo,
  });
  return { ok: true, cambios: 1 };
}

function accionDeCampo(campo: string, v: Valor): string {
  if (campo === 'oculto') return verdadero(v) ? 'ocultar' : 'mostrar';
  if (campo === 'activo' || campo === 'activa') return verdadero(v) ? 'activar' : 'desactivar';
  if (campo === 'nombre') return 'renombrar';
  if (campo === 'lider_id') return 'cambiar-lider';
  return 'editar';
}

function adminCrear(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const entidad = texto(d.entidad);
  const def = ENTIDADES[entidad];
  if (!def || entidad === 'config') fallar('datos', `No se puede crear ${entidad}.`);
  const valores = (d.valores ?? {}) as { [campo: string]: unknown };
  const fila: Fila = {};
  for (const campo of def.campos) {
    if (campo in valores) fila[campo] = validarCampo(ctx, entidad, null, campo, valores[campo]);
  }
  if (!texto(fila.nombre)) fallar('datos', 'Falta el nombre.');
  if (entidad === 'persona' && !texto(fila.correo)) fallar('datos', 'Una persona necesita correo para poder entrar.');
  if (entidad === 'habilidad' && !texto(fila.tipo)) fallar('datos', 'Falta la categoría.');

  // Ids legibles y estables: se derivan del nombre y no cambian al renombrar,
  // así las evaluaciones y la auditoría siguen apuntando al mismo registro.
  const prefijo = entidad === 'habilidad' ? `${texto(fila.tipo).charAt(0).toLowerCase()}-` : '';
  const base = `${prefijo}${slug(texto(fila.nombre))}`;
  const usados = new Set(ctx.filas(def.tabla).map((x) => texto(x.id)));
  let id = base;
  for (let k = 2; usados.has(id); k += 1) id = `${base}-${k}`;

  const completa: Fila = { id, ...fila };
  for (const b of def.booleanos) if (!(b in completa)) completa[b] = b === 'activo' || b === 'activa';
  ctx.agregar(def.tabla, completa);
  auditar(ctx, u, {
    accion: 'crear', entidad, entidad_id: id, entidad_nombre: texto(fila.nombre), equipo_id: equipoDeEntidad(entidad, completa),
  });
  if (entidad === 'persona' && verdadero(valores.admin)) adminAdministrador(ctx, u, { personaId: id, activo: true });
  return { ok: true, id };
}

/**
 * Niveles esperados de un cargo. Acepta un cambio suelto ({skillId, nivel}) o
 * un lote ({cambios: [{skillId, nivel}, ...]}): la pantalla de cargos guarda
 * varias filas de una vez, en una sola ejecución y todo o nada.
 */
function adminCargoHabilidad(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const cargoId = texto(d.cargoId);
  const motivo = recortar(d.motivo, 500);
  const lote = Array.isArray(d.cambios)
    ? (d.cambios as { [k: string]: unknown }[])
    : [{ skillId: d.skillId, nivel: d.nivel }];
  if (lote.length > 300) fallar('datos', 'Demasiados cambios en una sola petición.');
  let n = 0;
  for (const c of lote) n += nivelEsperado(ctx, u, cargoId, texto(c.skillId), texto(c.nivel), motivo);
  return { ok: true, cambios: n };
}

function nivelEsperado(ctx: Contexto, u: Usuario, cargoId: string, skillId: string, nivel: string, motivo: string): number {
  const c = buscarEntidad(ctx, 'cargo', cargoId);
  const h = buscarEntidad(ctx, 'habilidad', skillId);
  if (nivel && NIVELES.indexOf(nivel) < 0) fallar('datos', 'Nivel inválido.');
  const f = ctx.filas('CargoHabilidades').find((x) => texto(x.cargo_id) === cargoId && texto(x.skill_id) === skillId);
  const antes = f ? texto(f.nivel_esperado) : '';
  if (antes === nivel) return 0;
  // Las funciones son de un área: la misma función puede tener otra
  // descripción en otra área (decisión de HR, 15-12-2026). Solo se valida al
  // agregar, para no bloquear cambios de nivel en cargos ya armados.
  if (nivel && !antes && texto(h.tipo) === 'Funcion' && texto(h.departamento) !== texto(c.area)) {
    fallar('datos', `«${texto(h.nombre)}» es una función de ${texto(h.departamento) || 'otra área'}; este cargo es de ${texto(c.area)}.`);
  }
  // Quitar una habilidad del cargo deja la fila con el nivel vacío en vez de
  // borrarla: Office Scripts puede borrar filas, pero una fila vacía es
  // reversible y la auditoría muestra lo que había.
  if (f) { f.nivel_esperado = nivel; ctx.marcar('CargoHabilidades', f); }
  else ctx.agregar('CargoHabilidades', { cargo_id: cargoId, skill_id: skillId, nivel_esperado: nivel });
  auditar(ctx, u, {
    accion: nivel ? (antes ? 'editar' : 'agregar-habilidad') : 'quitar-habilidad',
    entidad: 'cargo', entidad_id: cargoId, entidad_nombre: texto(c.nombre),
    campo: `nivel esperado · ${skillId}`, antes, despues: nivel, detalle: motivo,
  });
  return 1;
}

/** La administración también elige el par: con las mismas reglas que el líder (uno por persona). */
function adminPar(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const evaluado = buscarEntidad(ctx, 'persona', texto(d.evaluadoId));
  const evaluadorId = d.activo === undefined || verdadero(d.activo) ? texto(d.evaluadorId) : '';
  // Quitar un par que no es el vigente no cambia nada.
  if (!evaluadorId && parDe(ctx, texto(evaluado.id)) !== texto(d.evaluadorId)) return { ok: true, cambios: 0 };
  return fijarPar(ctx, u, evaluado, evaluadorId, recortar(d.motivo, 500));
}

function adminAdministrador(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const personaId = texto(d.personaId);
  const activo = verdadero(d.activo);
  const p = buscarEntidad(ctx, 'persona', personaId);
  if (!activo && personaId === u.id) fallar('datos', 'No puedes quitarte a ti mismo el rol de administrador.');
  const f = ctx.filas('Administradores').find((x) => texto(x.persona_id) === personaId);
  if (f && verdadero(f.activo) === activo) return { ok: true, cambios: 0 };
  if (f) { f.activo = activo; ctx.marcar('Administradores', f); }
  else if (activo) ctx.agregar('Administradores', { persona_id: personaId, activo: true });
  else return { ok: true, cambios: 0 };
  auditar(ctx, u, {
    accion: activo ? 'dar-admin' : 'quitar-admin', entidad: 'persona', entidad_id: personaId,
    entidad_nombre: texto(p.nombre), campo: 'administrador', antes: activo ? 'no' : 'sí', despues: activo ? 'sí' : 'no',
    equipo_id: liderDe(ctx, p), detalle: recortar(d.motivo, 500),
  });
  return { ok: true, cambios: 1 };
}

function adminAnularEvaluacion(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const evaluadoId = texto(d.evaluadoId);
  const evaluadorId = texto(d.evaluadorId);
  const rol = texto(d.rol);
  const anular = d.anulada === undefined ? true : verdadero(d.anulada);
  const ronda = rondaActiva(ctx);
  const filas = ctx.filas('Evaluaciones').filter((e) => texto(e.ronda_id) === ronda && texto(e.evaluado_id) === evaluadoId
    && texto(e.evaluador_id) === evaluadorId && texto(e.rol) === rol && verdadero(e.anulada) !== anular);
  for (const f of filas) { f.anulada = anular; ctx.marcar('Evaluaciones', f); }
  if (!filas.length) return { ok: true, cambios: 0 };
  const evaluado = buscarEntidad(ctx, 'persona', evaluadoId);
  const evaluador = persona(ctx, evaluadorId);
  auditar(ctx, u, {
    accion: anular ? 'anular-evaluacion' : 'restaurar-evaluacion', entidad: 'persona', entidad_id: evaluadoId,
    entidad_nombre: texto(evaluado.nombre), campo: `evaluación ${rol}`,
    detalle: `${filas.length} respuestas de ${evaluador ? texto(evaluador.nombre) : evaluadorId}. ${recortar(d.motivo, 400)}`.trim(),
    equipo_id: liderDe(ctx, evaluado),
  });
  return { ok: true, cambios: filas.length };
}

/* -------------------------------------------------------------------------
   Sugerencias de la IA (plan 70/20/10), en diferido
   -------------------------------------------------------------------------
   El navegador nunca habla con n8n. Funciona como una cola en el libro:

   1. Se pide una sugerencia: el líder al agregar una prioridad
      (pedirSugerenciaIA) o el motor solo, al aprobar una evaluación, para las
      brechas más grandes (encolarBrechas). Queda una fila «pendiente» en
      SugerenciasIA, una por persona y habilidad.
   2. Cada pocos minutos n8n llama al flujo con su clave de servicio
      (ia.pendientes): recibe las pendientes con su contexto, SIN nombres ni
      correos, y las marca «procesando».
   3. n8n pregunta a Bedrock y devuelve cada resultado (ia.guardar): la fila
      pasa a «lista», o vuelve a «pendiente» si falló, hasta IA_REINTENTOS.
   4. El portal las lee en `inicio` como cualquier otro dato. Solo el líder
      de la persona y la administración; la persona no las ve.
   ------------------------------------------------------------------------- */

/** Claves de Config que no viajan al navegador ni se editan desde el portal. */
const CONFIG_SECRETA = ['ia_clave'];

const IA_REINTENTOS = 3;
const IA_TOMADA_MS = 15 * 60000;   // una «procesando» más vieja se da por perdida y se vuelve a tomar
const IA_ESTADOS_EN_CURSO = ['pendiente', 'procesando'];

/** La IA está activa cuando hay clave de servicio en Config (ia_clave). */
function iaActiva(ctx: Contexto): boolean {
  return texto(ctx.config('ia_clave', '')).length >= 32;
}

/** Comparación en tiempo constante: el tiempo de respuesta no delata la clave. */
function mismaClave(a: string, b: string): boolean {
  let dif = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) dif |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return dif === 0;
}

function sugerenciaDe(ctx: Contexto, ronda: string, personaId: string, skillId: string): Fila | null {
  return ctx.filas('SugerenciasIA').find((x) => texto(x.ronda_id) === ronda && texto(x.persona_id) === personaId
    && texto(x.skill_id) === skillId) ?? null;
}

// Se llama siempre con una flecha, nunca como `.map(salidaSugerencia)`: dentro
// de Excel, una función propia pasada por nombre llega como promesa y sale `{}`.
function salidaSugerencia(x: Fila): { [k: string]: unknown } {
  let cursos: unknown = [];
  try { cursos = JSON.parse(texto(x.cursos) || '[]') as unknown; } catch { cursos = []; }
  const estado = texto(x.estado);
  return {
    persona_id: texto(x.persona_id), skill_id: texto(x.skill_id), estado,
    sugerencia70: texto(x.sugerencia70), sugerencia20: texto(x.sugerencia20), cursos: Array.isArray(cursos) ? cursos : [],
    ts_pedida: Number(x.ts_pedida) || null, ts_lista: Number(x.ts_lista) || null,
    error: estado === 'error' ? texto(x.error) : '',
  };
}

/**
 * Deja pedida la sugerencia de una habilidad. Si ya hay una en curso, no hace
 * nada; si ya hay una lista o fallida, solo la vuelve a pedir con `otra`.
 * Mientras se prepara la nueva, la anterior sigue a la vista.
 */
function encolarIA(ctx: Contexto, actor: { id: string }, p: Fila, skillId: string, origen: string, otra: boolean): { fila: Fila; nueva: boolean } {
  const ronda = rondaActiva(ctx);
  const personaId = texto(p.id);
  const x = sugerenciaDe(ctx, ronda, personaId, skillId);
  if (x) {
    if (IA_ESTADOS_EN_CURSO.indexOf(texto(x.estado)) >= 0 || !otra) return { fila: x, nueva: false };
    x.estado = 'pendiente'; x.origen = origen; x.pedida_por = actor.id; x.ts_pedida = ctx.ahora;
    x.ts_tomada = ''; x.intentos = 0; x.error = '';
    ctx.marcar('SugerenciasIA', x);
    return { fila: x, nueva: true };
  }
  const fila = ctx.agregar('SugerenciasIA', {
    id: `sia-${slug(ronda)}-${slug(personaId)}-${slug(skillId)}`, ronda_id: ronda, persona_id: personaId, skill_id: skillId,
    estado: 'pendiente', origen, pedida_por: actor.id, ts_pedida: ctx.ahora, ts_tomada: '', ts_lista: '', intentos: 0,
    sugerencia70: '', sugerencia20: '', cursos: '', error: '',
  });
  return { fila, nueva: true };
}

interface NotaVigente { nota: number; comentario: string; }

/** Notas vigentes de una persona en la ronda, por habilidad y rol: solo de quien hoy ocupa cada rol. */
function notasVigentes(ctx: Contexto, personaId: string): { [skill: string]: { [rol: string]: NotaVigente } } {
  const ronda = rondaActiva(ctx);
  const s = estadoEvaluacion(ctx, personaId);
  const autorDe: { [rol: string]: string } = { Employee: personaId, Leader: s.liderId, Peer: s.parId };
  const out: { [skill: string]: { [rol: string]: NotaVigente } } = {};
  for (const e of ctx.filas('Evaluaciones')) {
    if (texto(e.ronda_id) !== ronda || texto(e.evaluado_id) !== personaId || verdadero(e.anulada)) continue;
    const rol = texto(e.rol);
    if (!autorDe[rol] || texto(e.evaluador_id) !== autorDe[rol]) continue;
    const sid = texto(e.skill_id);
    if (!out[sid]) out[sid] = {};
    out[sid][rol] = { nota: Number(e.puntaje), comentario: texto(e.comentario) };
  }
  return out;
}

/**
 * Al aprobar: pide las sugerencias de las brechas más grandes (ia_al_aprobar,
 * 3 por defecto). Primero lo que está por debajo del nivel, más aún con
 * desempeño bajo; después lo que está en el nivel con desempeño bajo.
 */
function encolarBrechas(ctx: Contexto, actor: { id: string }, p: Fila): number {
  if (!iaActiva(ctx)) return 0;
  const cuantas = Math.max(0, Math.min(10, ctx.numero('ia_al_aprobar', 3)));
  if (!cuantas) return 0;
  const ronda = rondaActiva(ctx);
  const personaId = texto(p.id);
  const notas = notasVigentes(ctx, personaId);
  const baja = notaBaja(ctx);
  const nivelDe: { [sid: string]: string } = {};
  for (const n of ctx.filas('Nivelacion')) {
    if (texto(n.ronda_id) === ronda && texto(n.persona_id) === personaId) nivelDe[texto(n.skill_id)] = texto(n.nivel);
  }
  const requerido: { [sid: string]: string } = {};
  for (const x of ctx.filas('CargoHabilidades')) if (texto(x.cargo_id) === texto(p.cargo_id)) requerido[texto(x.skill_id)] = texto(x.nivel_esperado);

  const puntaje = (sid: string): number => {
    const deSkill = notas[sid] ?? {};
    const ns = Object.keys(deSkill).map((r) => deSkill[r].nota);
    const desempeno = ns.length ? ns.reduce((a, v) => a + v, 0) / ns.length : 5;
    const brecha = NIVELES.indexOf(requerido[sid]) - NIVELES.indexOf(nivelDe[sid]);
    if (NIVELES.indexOf(nivelDe[sid]) >= 0 && brecha > 0) return 100 * brecha + (desempeno < baja ? 50 : 0) + (5 - desempeno);
    if (desempeno < baja) return 10 + (baja - desempeno) * 10;
    return 0;
  };
  const elegidas = Array.from(habilidadesDelCargo(ctx, p))
    .map((sid) => ({ sid, v: puntaje(sid) }))
    .filter((x) => x.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, cuantas);
  let n = 0;
  for (const x of elegidas) if (encolarIA(ctx, actor, p, x.sid, 'aprobacion', false).nueva) n += 1;
  return n;
}

function pedirSugerenciaIA(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const personaId = texto(d.personaId);
  const p = exigirLider(ctx, u, personaId, 'pedir sugerencias para su plan');
  if (!iaActiva(ctx)) fallar('ia', 'La IA no está configurada.');
  if (!estadoEvaluacion(ctx, personaId).completa) fallar('incompleta', 'Las sugerencias se piden cuando los tres terminaron de calificar.');
  const skillId = texto(d.skillId);
  if (!habilidadesDelCargo(ctx, p).has(skillId)) fallar('datos', 'Esa habilidad no es del cargo de esta persona.');

  // Tope por persona y hora: cada sugerencia cuesta una llamada al modelo.
  const tope = ctx.numero('ia_max_hora', 40);
  // Se cuenta en la cola de la IA y no en la auditoría: así esta acción no
  // obliga a leer la auditoría entera, que es la tabla que más crece.
  const recientes = ctx.filas('SugerenciasIA').filter((x) => texto(x.pedida_por) === u.id
    && Number(x.ts_pedida) > ctx.ahora - 3600000).length;
  if (recientes >= tope) fallar('limite', 'Pediste muchas sugerencias en la última hora. Intenta más tarde.');

  const { fila, nueva } = encolarIA(ctx, u, p, skillId, 'prioridad', verdadero(d.otra));
  if (nueva) {
    auditar(ctx, u, {
      accion: 'ia.solicitud', entidad: 'persona', entidad_id: personaId, entidad_nombre: texto(p.nombre),
      equipo_id: liderDe(ctx, p), detalle: skillNombre(ctx, skillId),
    });
  }
  return { ok: true, sugerencia: salidaSugerencia(fila) };
}

/** Para que el plan abierto se actualice solo, sin recargar todo `inicio`. */
function sugerenciasIA(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const personaId = texto(d.personaId);
  exigirLider(ctx, u, personaId, 'ver las sugerencias de su plan');
  const ronda = rondaActiva(ctx);
  return {
    ok: true,
    sugerencias: ctx.filas('SugerenciasIA')
      .filter((x) => texto(x.ronda_id) === ronda && texto(x.persona_id) === personaId)
      .map((x) => salidaSugerencia(x)),
  };
}

/**
 * Lo que la IA necesita de UNA habilidad de UNA persona, sin nombres ni
 * correos: el cargo, la habilidad con la descripción de cada nivel, el nivel
 * asignado y el requerido, las notas por rol y los comentarios.
 */
function contextoIA(ctx: Contexto, p: Fila, skillId: string): { [k: string]: unknown } {
  const ronda = rondaActiva(ctx);
  const personaId = texto(p.id);
  const h = ctx.filas('Habilidades').find((x) => texto(x.id) === skillId) as Fila;
  const c = ctx.filas('Cargos').find((x) => texto(x.id) === texto(p.cargo_id));
  const req = ctx.filas('CargoHabilidades').find((x) => texto(x.cargo_id) === texto(p.cargo_id) && texto(x.skill_id) === skillId);
  const niv = ctx.filas('Nivelacion').find((x) => texto(x.ronda_id) === ronda && texto(x.persona_id) === personaId && texto(x.skill_id) === skillId);
  const deSkill = notasVigentes(ctx, personaId)[skillId] ?? {};
  const notas: { [rol: string]: number | null } = { Employee: null, Leader: null, Peer: null };
  const comentarios: string[] = [];
  for (const rol of ['Employee', 'Leader', 'Peer']) {
    const x = deSkill[rol];
    if (!x) continue;
    notas[rol] = x.nota;
    if (x.comentario) comentarios.push(`${rol === 'Employee' ? 'Autoevaluación' : rol === 'Leader' ? 'Líder' : 'Par'}: ${recortar(x.comentario, 600)}`);
  }
  const presentes = Object.keys(notas).map((k) => notas[k]).filter((v): v is number => v !== null);
  const niveles: { [n: string]: string } = {};
  for (const n of NIVELES) niveles[n] = texto(h[COL_NIVEL[n]]);
  return {
    cargo: c ? texto(c.nombre) : '', area: c ? texto(c.area) : '',
    habilidad: { nombre: texto(h.nombre), categoria: texto(h.tipo), descripcion: texto(h.descripcion), niveles },
    nivel_asignado: niv ? texto(niv.nivel) : '', nivel_requerido: req ? texto(req.nivel_esperado) : '',
    notas, desempeno: presentes.length ? Math.round((presentes.reduce((a, v) => a + v, 0) / presentes.length) * 10) / 10 : null,
    comentarios,
    // Desde dónde una nota es baja: la administración lo cambia en Fórmulas.
    nota_baja: notaBaja(ctx),
    idioma: 'es',
  };
}

/** Lo que llama n8n. Sin sesión: con la clave de servicio de Config (ia_clave). */
function servicioIA(ctx: Contexto, accion: string, clave: string, d: { [k: string]: unknown }): Respuesta {
  const esperada = texto(ctx.config('ia_clave', ''));
  if (esperada.length < 32) fallar('permiso', 'La IA no está configurada.');
  if (!mismaClave(clave, esperada)) fallar('permiso', 'Clave de servicio inválida.');
  if (accion === 'ia.pendientes') return iaPendientes(ctx, d);
  if (accion === 'ia.guardar') return iaGuardar(ctx, d);
  return fallar('accion', `Acción desconocida: ${accion}.`);
}

function iaPendientes(ctx: Contexto, d: { [k: string]: unknown }): Respuesta {
  const max = Math.max(1, Math.min(10, Number(d.max) || 5));
  const ronda = rondaActiva(ctx);
  const candidatas = ctx.filas('SugerenciasIA')
    .filter((x) => texto(x.ronda_id) === ronda && (texto(x.estado) === 'pendiente'
      || (texto(x.estado) === 'procesando' && Number(x.ts_tomada) < ctx.ahora - IA_TOMADA_MS)))
    .sort((a, b) => Number(a.ts_pedida) - Number(b.ts_pedida));
  const pendientes: { id: string; contexto: { [k: string]: unknown } }[] = [];
  for (const x of candidatas) {
    if (pendientes.length >= max) break;
    const p = persona(ctx, texto(x.persona_id));
    const skillId = texto(x.skill_id);
    const vigente = p !== null && visible(p) && habilidadesDelCargo(ctx, p).has(skillId) && estadoEvaluacion(ctx, texto(p.id)).completa;
    const agotada = Number(x.intentos) >= IA_REINTENTOS;
    if (!vigente || agotada) {
      x.estado = 'error';
      x.error = vigente ? 'La IA no respondió después de varios intentos.' : 'Ya no aplica: cambió el cargo, la persona o la evaluación.';
      ctx.marcar('SugerenciasIA', x);
      continue;
    }
    x.estado = 'procesando';
    x.ts_tomada = ctx.ahora;
    x.intentos = Number(x.intentos || 0) + 1;
    ctx.marcar('SugerenciasIA', x);
    pendientes.push({ id: texto(x.id), contexto: contextoIA(ctx, p as Fila, skillId) });
  }
  return { ok: true, pendientes };
}

function iaGuardar(ctx: Contexto, d: { [k: string]: unknown }): Respuesta {
  const x = ctx.filas('SugerenciasIA').find((y) => texto(y.id) === texto(d.id));
  if (!x) fallar('datos', 'Esa solicitud no existe.');
  const fila = x as Fila;
  // Una respuesta tardía de una solicitud que ya se volvió a tomar o se
  // descartó no pisa nada.
  if (texto(fila.estado) !== 'procesando') return { ok: true, ignorada: true };

  const s70 = recortar(d.sugerencia70, 4000);
  const s20 = recortar(d.sugerencia20, 4000);
  const p = persona(ctx, texto(fila.persona_id));
  if (!s70 || !s20) {
    const reintentar = Number(fila.intentos) < IA_REINTENTOS;
    fila.estado = reintentar ? 'pendiente' : 'error';
    fila.error = recortar(d.error, 500) || 'La IA no devolvió una sugerencia válida.';
    ctx.marcar('SugerenciasIA', fila);
    return { ok: true, estado: fila.estado };
  }
  const cursos = (Array.isArray(d.cursos) ? (d.cursos as unknown[]) : []).slice(0, 5).map((c) => {
    const o = (c ?? {}) as { [k: string]: unknown };
    return { titulo: recortar(o.titulo, 200), busqueda: recortar(o.busqueda, 80) };
  }).filter((c) => c.titulo);
  fila.estado = 'lista';
  fila.sugerencia70 = s70;
  fila.sugerencia20 = s20;
  fila.cursos = JSON.stringify(cursos);
  fila.ts_lista = ctx.ahora;
  fila.error = '';
  ctx.marcar('SugerenciasIA', fila);
  auditar(ctx, { id: 'ia', nombre: 'IA (n8n)' }, {
    accion: 'ia.sugerencia', entidad: 'persona', entidad_id: texto(fila.persona_id), entidad_nombre: p ? texto(p.nombre) : texto(fila.persona_id),
    equipo_id: p ? liderDe(ctx, p) : '', detalle: skillNombre(ctx, texto(fila.skill_id)),
  });
  return { ok: true, estado: 'lista' };
}

/* -------------------------------------------------------------------------
   Importación de un Excel ya diligenciado (uno por persona)
   -------------------------------------------------------------------------
   El archivo se lee en el navegador de quien administra; acá llega solo lo
   leído, ya revisado en pantalla. Una petición por archivo: si uno falla, los
   demás no se pierden. Reimportar el mismo archivo reemplaza, no duplica.
   Es dato histórico: no se exige el comentario de las notas bajas.
   ------------------------------------------------------------------------- */

const ESTADO_EXCEL: { [k: string]: string } = {
  'not started': 'Sin empezar', 'no started': 'Sin empezar', 'in process': 'En curso', 'in progress': 'En curso',
  completed: 'Completado', cancelled: 'Cancelado', canceled: 'Cancelado',
};

function adminImportar(ctx: Contexto, u: Usuario, d: { [k: string]: unknown }): Respuesta {
  const personaId = texto(d.personaId);
  const p = buscarEntidad(ctx, 'persona', personaId);
  const archivo = recortar(d.archivo, 200);
  const ronda = rondaActiva(ctx);

  const cargoId = texto(d.cargoId);
  if (cargoId && cargoId !== texto(p.cargo_id)) {
    buscarEntidad(ctx, 'cargo', cargoId);
    auditar(ctx, u, {
      accion: 'editar', entidad: 'persona', entidad_id: personaId, entidad_nombre: texto(p.nombre), campo: 'cargo_id',
      antes: texto(p.cargo_id), despues: cargoId, equipo_id: liderDe(ctx, p), detalle: `Importación de ${archivo}`,
    });
    p.cargo_id = cargoId;
    ctx.marcar('Personas', p);
  }
  const delCargo = habilidadesDelCargo(ctx, p);
  if (!delCargo.size) fallar('cargo', `${texto(p.nombre)} no tiene un cargo con habilidades.`);
  const ajena = (sid: string): void => { if (!delCargo.has(sid)) fallar('datos', `La habilidad ${sid} no es del cargo de ${texto(p.nombre)}.`); };

  // Niveles
  const niveles = (d.niveles ?? {}) as { [sid: string]: unknown };
  let nNiveles = 0;
  for (const sid of Object.keys(niveles)) {
    ajena(sid);
    const nivel = texto(niveles[sid]);
    if (NIVELES.indexOf(nivel) < 0) continue;
    const f = ctx.filas('Nivelacion').find((x) => texto(x.ronda_id) === ronda && texto(x.persona_id) === personaId && texto(x.skill_id) === sid);
    if (f) { f.nivel = nivel; f.autor_id = u.id; f.ts = ctx.ahora; f.fecha = fechaLegible(ctx.ahora); ctx.marcar('Nivelacion', f); }
    else ctx.agregar('Nivelacion', { ronda_id: ronda, persona_id: personaId, skill_id: sid, nivel, autor_id: u.id, ts: ctx.ahora, fecha: fechaLegible(ctx.ahora) });
    nNiveles += 1;
  }

  // El par, si se eligió: queda como el par de la ronda.
  const parId = texto(d.parId);
  if (parId) fijarPar(ctx, u, p, parId, `Importación de ${archivo}`);
  const autores: { [rol: string]: string } = { Employee: personaId, Leader: liderDe(ctx, p) || u.id, Peer: parId };

  // Notas de 1 a 5
  const notas = (d.notas ?? {}) as { [rol: string]: { [sid: string]: unknown } };
  const comentarios = (d.comentarios ?? {}) as { [rol: string]: { [sid: string]: unknown } };
  let nNotas = 0;
  for (const rol of ['Employee', 'Leader', 'Peer']) {
    const deRol = notas[rol] ?? {};
    if (!Object.keys(deRol).length) continue;
    if (!autores[rol]) fallar('datos', 'Hay notas del par, pero no se eligió quién es el par.');
    for (const sid of Object.keys(deRol)) {
      ajena(sid);
      const n = nota(deRol[sid]);
      if (n === null) fallar('datos', `Nota inválida en ${skillNombre(ctx, sid)} (${rol}).`);
      const comentario = recortar((comentarios[rol] ?? {})[sid], 2000);
      const previa = ctx.filas('Evaluaciones').find((e) => texto(e.ronda_id) === ronda && texto(e.evaluado_id) === personaId
        && texto(e.evaluador_id) === autores[rol] && texto(e.rol) === rol && texto(e.skill_id) === sid);
      if (previa) {
        previa.puntaje = n as number; previa.comentario = comentario; previa.anulada = false;
        previa.ts = ctx.ahora; previa.fecha = fechaLegible(ctx.ahora);
        ctx.marcar('Evaluaciones', previa);
      } else {
        ctx.agregar('Evaluaciones', {
          ronda_id: ronda, evaluado_id: personaId, evaluador_id: autores[rol], rol, skill_id: sid,
          puntaje: n as number, ts: ctx.ahora, fecha: fechaLegible(ctx.ahora), anulada: false, comentario,
        });
      }
      nNotas += 1;
    }
  }

  // Plan: reemplaza las prioridades importadas antes desde este mismo archivo.
  const prioridades = Array.isArray(d.prioridades) ? (d.prioridades as { [k: string]: unknown }[]) : [];
  const marca = `imp-${slug(personaId)}`;
  for (const x of ctx.filas('Prioridades')) {
    if (texto(x.ronda_id) === ronda && texto(x.persona_id) === personaId && texto(x.id).indexOf(marca) === 0 && !verdadero(x.oculto)) {
      x.oculto = true; ctx.marcar('Prioridades', x);
    }
  }
  let nPrioridades = 0;
  prioridades.slice(0, 12).forEach((x, i) => {
    const sid = texto(x.skillId);
    ajena(sid);
    const h = ctx.filas('Habilidades').find((y) => texto(y.id) === sid) as Fila;
    const estado = (v: unknown): string => ESTADO_EXCEL[texto(v).toLowerCase()] ?? ESTADOS[0];
    const cursos = (Array.isArray(x.cursos10) ? (x.cursos10 as unknown[]) : []).map((c) => ({ titulo: recortar(c, 300), url: '' })).filter((c) => c.titulo);
    ctx.agregar('Prioridades', {
      id: `${marca}-${ctx.ahora.toString(36)}-${i}`, ronda_id: ronda, persona_id: personaId, categoria: texto(h.tipo), skill_id: sid,
      sugerencia70: '', propuesta70: recortar(x.propuesta70, 4000), estado70: estado(x.estado70),
      sugerencia20: '', propuesta20: recortar(x.propuesta20, 4000), estado20: estado(x.estado20),
      cursos10: JSON.stringify(cursos), estado10: estado(x.estado10),
      autor_id: u.id, ts_creado: ctx.ahora, ts_editado: ctx.ahora, oculto: false,
    });
    nPrioridades += 1;
  });

  let aprobada = false;
  if (verdadero(d.aprobar) && !cierreDe(ctx, personaId)) {
    ctx.agregar('Cierres', { ronda_id: ronda, persona_id: personaId, aprobado_por: u.id, ts: ctx.ahora, fecha: fechaLegible(ctx.ahora), activo: true });
    aprobada = true;
    encolarBrechas(ctx, u, p);
  }
  auditar(ctx, u, {
    accion: 'importar', entidad: 'persona', entidad_id: personaId, entidad_nombre: texto(p.nombre), equipo_id: liderDe(ctx, p),
    detalle: `${archivo}: ${nNiveles} niveles, ${nNotas} notas, ${nPrioridades} prioridades${aprobada ? ', aprobada' : ''}`,
  });
  return { ok: true, niveles: nNiveles, notas: nNotas, prioridades: nPrioridades, aprobada };
}

/* -------------------------------------------------------------------------
   Auditoría
   ------------------------------------------------------------------------- */

interface Evento {
  accion: string; entidad: string; entidad_id: string; entidad_nombre: string;
  campo?: string; antes?: string; despues?: string; equipo_id?: string; detalle?: string;
}

function auditar(ctx: Contexto, actor: { id: string; nombre: string }, e: Evento): void {
  ctx.agregar('Auditoria', {
    ts: ctx.ahora, fecha: fechaLegible(ctx.ahora), actor_id: actor.id, actor_nombre: actor.nombre,
    accion: e.accion, entidad: e.entidad, entidad_id: e.entidad_id, entidad_nombre: e.entidad_nombre,
    campo: e.campo ?? '', antes: recortar(e.antes, 1000), despues: recortar(e.despues, 1000),
    equipo_id: e.equipo_id ?? '', detalle: recortar(e.detalle, 1000),
  });
}

function adminAuditoria(ctx: Contexto, d: { [k: string]: unknown }): Respuesta {
  const f = (d.filtros ?? {}) as { [k: string]: unknown };
  const entidad = texto(f.entidad);
  const entidadId = texto(f.entidadId);
  const actorId = texto(f.actorId);
  // El filtro «por líder» busca en la columna equipo_id, que ahora guarda el líder.
  const equipoId = texto(f.liderId) || texto(f.equipoId);
  const accion = texto(f.accion);
  const desde = Number(f.desde) || 0;
  const hasta = Number(f.hasta) || Number.MAX_SAFE_INTEGER;
  const q = texto(f.texto).toLowerCase();
  const pagina = Math.max(0, Number(d.pagina) || 0);
  const tam = Math.min(500, Math.max(10, Number(d.tamano) || 100));

  const todas = ctx.filas('Auditoria').filter((a) => {
    const ts = Number(a.ts);
    if (ts < desde || ts > hasta) return false;
    if (entidad && texto(a.entidad) !== entidad) return false;
    if (entidadId && texto(a.entidad_id) !== entidadId) return false;
    if (actorId && texto(a.actor_id) !== actorId) return false;
    if (equipoId && texto(a.equipo_id).split(' → ').indexOf(equipoId) < 0) return false;
    if (accion && texto(a.accion) !== accion) return false;
    if (q) {
      const blob = [a.actor_nombre, a.entidad_nombre, a.campo, a.antes, a.despues, a.detalle].map((x) => texto(x)).join(' ').toLowerCase();
      if (blob.indexOf(q) < 0) return false;
    }
    return true;
  }).sort((a, b) => (Number(b.ts) - Number(a.ts)) || (Number(b.__i) - Number(a.__i)));   // misma petición: orden de escritura

  return {
    ok: true,
    total: todas.length,
    pagina,
    tamano: tam,
    filas: todas.slice(pagina * tam, pagina * tam + tam).map((a) => ({
      ts: Number(a.ts), actor_id: texto(a.actor_id), actor_nombre: texto(a.actor_nombre), accion: texto(a.accion),
      entidad: texto(a.entidad), entidad_id: texto(a.entidad_id), entidad_nombre: texto(a.entidad_nombre),
      campo: texto(a.campo), antes: texto(a.antes), despues: texto(a.despues), equipo_id: texto(a.equipo_id),
      detalle: texto(a.detalle),
    })),
  };
}

function escaparHtml(t: string): string {
  return t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as { [k: string]: string })[c]);
}
