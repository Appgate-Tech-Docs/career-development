/* =========================================================================
   ALMACÉN — el dato que esta persona puede ver, y el cálculo
   =========================================================================

   DE DÓNDE VIENE EL DATO
   ----------------------
   De una sola llamada, `inicio`, al entrar. El servidor (el Office Script que
   ejecuta Power Automate) arma la respuesta a partir de la sesión: un líder
   recibe a sus reportes directos y a nadie más, un par recibe solo sus propias
   respuestas sobre la persona que evalúa, y quien administra recibe todo.

   Este archivo no filtra por seguridad: lo que no debe verse ya no llegó. Las
   funciones de alcance que quedan acá (reportesDirectos, rolDeEvaluacion) solo
   ordenan lo que llegó para pintarlo.

   POR QUÉ EL CÁLCULO ES LOCAL
   ---------------------------
   Es lo que hace posible el simulador del tablero: cambiar una calificación y
   ver el total moverse exige recalcular en el momento, y cada viaje al flujo
   tarda segundos.

   LAS ESCRITURAS
   --------------
   Van al servidor, que valida permiso y datos y deja la auditoría. Cuando
   responde que sí, se aplican también acá para no pedir todo de nuevo (cada
   petición cuenta contra el límite diario de ejecuciones). Los cambios de
   administración, que pueden mover el alcance de cualquiera, sí recargan.
   ========================================================================= */

import {
  sembrarModelo, puntajePonderado, perfilDeNiveles, totalGeneral,
  brechaHabilidad, ordenarPorPrioridad, valorNivel, nivelDeValor, notaBaja, cortesMatriz, pesosPotencial,
} from './modelo.js';
import { llamar, guardarToken, olvidarToken, tokenGuardado } from './api.js';

/* -------------------------------------------------------------------------
   Constantes del instrumento que no viajan en el modelo
   ------------------------------------------------------------------------- */

export const NIVEL_ES = {
  Basic: 'Básico', Intermediate: 'Intermedio', Advanced: 'Avanzado', Expert: 'Experto',
};

export const CATEGORIAS = [
  { key: 'Funcion', label: 'Funciones del rol' },
  { key: 'Hard Skill', label: 'Hard skills' },
  { key: 'Soft Skill', label: 'Soft skills' },
];

export const ROLES = {
  colaborador: { label: 'Colaborador', descripcion: 'Se autoevalúa y revisa su propio perfil.' },
  lider: { label: 'Líder', descripcion: 'Evalúa a su equipo y revisa el estado de cada persona.' },
  par: { label: 'Par', descripcion: 'Evalúa a compañeros asignados.' },
  admin: { label: 'Administración', descripcion: 'Ve la organización y administra personas, cargos y catálogo.' },
};

/** A menos de estos puntos del borde de banda, el nivel se considera inestable. */
const MARGEN_ALERTA = 3;

/** Bajo esta nota el comentario es obligatorio (guia/MODELO-V6.md). Se cambia en Fórmulas. */
export const notaConComentario = () => notaBaja();

const pct = (v) => `${String(Math.round(v * 1000) / 10).replace('.', ',')} %`;

/** Los pesos de categoría dichos en una frase, con los valores vigentes. */
export function describirPesos() {
  const p = datos?.modelo?.pesos_categoria ?? {};
  const [f, s, h] = ['Funcion', 'Soft Skill', 'Hard Skill'].map((k) => Number(p[k]) || 0);
  const t = f + s + h || 1;
  return s === h
    ? `funciones al ${pct(f / t)} y cada tipo de habilidad al ${pct(s / t)}`
    : `funciones al ${pct(f / t)}, soft skills al ${pct(s / t)} y hard skills al ${pct(h / t)}`;
}

/** Si los tres evaluadores pesan lo mismo (así viene del V6). */
export function evaluadoresIguales() {
  const p = datos?.modelo?.pesos_evaluador ?? {};
  const v = ['Employee', 'Leader', 'Peer'].map((k) => Number(p[k]) || 0);
  return v.every((x) => Math.abs(x - v[0]) < 1e-9);
}

/* -------------------------------------------------------------------------
   Carga
   ------------------------------------------------------------------------- */

let datos = null;
let idx = { skill: new Map(), cargo: new Map(), persona: new Map(), equipo: new Map() };

function reindexar() {
  idx = {
    skill: new Map(datos.catalogo.map((s) => [s.id, s])),
    cargo: new Map(datos.cargos.map((c) => [c.id, c])),
    persona: new Map(datos.personas.map((p) => [p.id, p])),
  };
}

/** Convierte la respuesta de `inicio` en la forma que usan las vistas. */
function adoptar(r) {
  const yo = r.usuario.id;
  const personas = r.personas.map((p) => (p.id === yo
    ? { ...p, roles: r.usuario.roles, evalua_como_par: r.usuario.evalua_como_par }
    : { ...p, roles: [] }));

  // Las evaluaciones viajan como filas compactas (es lo más pesado de la
  // respuesta). `evaluador` es 'yo' para lo que evaluó quien está en sesión y
  // vacío para el resto, salvo para quien administra, que recibe el id.
  const filas = (t) => (t?.filas ?? []).map((f) => Object.fromEntries(t.columnas.map((c, i) => [c, f[i]])));
  const evaluaciones = filas(r.evaluaciones).map((e) => (e.evaluador === yo ? { ...e, evaluador: 'yo' } : e));

  datos = {
    usuarioId: yo,
    ronda: r.ronda,
    modelo: r.modelo,
    catalogo: r.catalogo,
    cargos: r.cargos,
    personas,
    prioridades: r.prioridades ?? [],
    candidatos_par: r.candidatos_par ?? [],
    ia_activa: Boolean(r.ia_activa),
    sugerenciasIA: new Map((r.sugerencias_ia ?? []).map((x) => [`${x.persona_id}|${x.skill_id}`, x])),
    progreso: r.progreso ?? {},
    nivelacion: new Map(),
    areas_con_cargos: r.areas_con_cargos ?? [],
    administracion: r.administracion ?? null,
    evalPorPersona: new Map(),
  };
  for (const e of evaluaciones) {
    if (!datos.evalPorPersona.has(e.persona_id)) datos.evalPorPersona.set(e.persona_id, []);
    datos.evalPorPersona.get(e.persona_id).push(e);
  }
  for (const n of filas(r.nivelacion)) {
    if (!datos.nivelacion.has(n.persona_id)) datos.nivelacion.set(n.persona_id, {});
    datos.nivelacion.get(n.persona_id)[n.skill_id] = n.nivel;
  }
  sembrarModelo(datos.modelo);
  reindexar();
  return datos;
}

/**
 * Carga lo que la sesión guardada puede ver. Sin sesión devuelve null y la
 * carcasa manda a la pantalla de ingreso.
 */
let pedido = 0;

export async function iniciar() {
  if (!tokenGuardado()) { datos = null; return null; }
  // Si dos recargas se cruzan, gana la última pedida, no la última en llegar:
  // si no, una respuesta vieja podía pisar un cambio recién guardado.
  const mio = ++pedido;
  try {
    const r = await llamar('inicio');
    if (mio !== pedido) return datos;
    adoptar(r);
  } catch (e) {
    if (e.codigo === 'sesion') { datos = null; return null; }
    throw e;
  }
  return datos;
}

/**
 * El script puede devolver, junto con un guardado, lo mismo que `inicio`
 * (cuando se le pide con `conInicio`). Así guardar es una sola ejecución del
 * flujo y no dos. Con un script anterior no viene, y se recarga como antes.
 */
function adoptarDeRespuesta(r) {
  if (!r?.inicio?.ok) return false;
  pedido += 1;   // una recarga anterior que llegue tarde ya no pisa esto
  adoptar(r.inicio);
  return true;
}

/** Vuelve a pedir todo. Después de un cambio de administración. */
export async function recargar() {
  await iniciar();
  avisarCambio('recarga');
}

export const cargado = () => datos !== null;
export const ronda = () => datos?.ronda ?? null;

/**
 * La ronda como la vive una persona: la general con las fechas y el estado de
 * su área encima (cada área abre y cierra por su cuenta, 15-12-2026). El
 * servidor ya manda cada área con sus valores efectivos.
 */
export function rondaDe(personaId) {
  const r = ronda();
  if (!r) return null;
  const p = persona(personaId);
  const area = p?.area || cargo(p?.cargo_id)?.area || '';
  const a = rondaAreas().find((x) => x.area === area);
  return a ? { ...r, ...a } : { ...r, area };
}
export const abiertaPara = (personaId) => Boolean(rondaDe(personaId)?.abierta);

// Una fila del calendario sirve solo si tiene la forma esperada. Dentro de
// Excel el script llegó a mandar filas de Cargos en este lugar (16-12-2026):
// sin abierta, el portal creía cerradas todas las áreas.
const filaCalendario = (x) => x && typeof x === 'object' && typeof x.area === 'string' && x.area
  && typeof x.abierta === 'boolean' && !('__i' in x) && !('id' in x);

/** Cada área conocida con su ronda efectiva; la que el servidor no describe toma la general. */
export function rondaAreas() {
  const r = ronda();
  if (!r) return [];
  // `calendario`: solo las áreas con algo propio (estado vacío = como la ronda).
  const propias = (Array.isArray(r.calendario) ? r.calendario : [])
    .filter((x) => x && typeof x.area === 'string' && x.area && !('__i' in x))
    .map((x) => {
      const estado = x.estado === 'abierta' || x.estado === 'cerrada' ? x.estado : '';
      return {
        area: x.area, inicio: x.inicio || r.inicio || '', cierre: x.cierre || r.cierre || '',
        abierta: estado ? estado === 'abierta' : Boolean(r.abierta),
        propia: Boolean(x.inicio || x.cierre || estado), estado,
      };
    });
  const validas = [...propias, ...(Array.isArray(r.areas) ? r.areas : []).filter(filaCalendario)];
  const porArea = new Map(validas.map((x) => [x.area, x]));
  const nombres = new Set(validas.map((x) => x.area));
  for (const p of personas()) { const a = p.area || cargo(p.cargo_id)?.area; if (a) nombres.add(a); }
  for (const c of cargos()) if (c.area) nombres.add(c.area);
  return [...nombres].sort((x, y) => x.localeCompare(y, 'es')).map((a) => porArea.get(a) ?? {
    area: a, inicio: r.inicio ?? '', cierre: r.cierre ?? '', abierta: Boolean(r.abierta), propia: false, estado: '',
  });
}
export const catalogo = () => datos?.catalogo ?? [];
export const skill = (id) => idx.skill.get(id) ?? null;
export const cargo = (id) => idx.cargo.get(id) ?? null;
export const persona = (id) => idx.persona.get(id) ?? null;
export const personas = () => datos?.personas ?? [];
export const cargos = () => datos?.cargos ?? [];
export const administracion = () => datos?.administracion ?? null;
export const usuarioId = () => datos?.usuarioId ?? null;
/** Evaluaciones de la ronda sobre una persona (lo que el servidor dejó ver). */
export const evaluacionesDe = (id) => datos?.evalPorPersona.get(id) ?? [];
/** Niveles que asignó el líder: `{ skillId: nivel }`. */
export const nivelacionDe = (id) => datos?.nivelacion.get(id) ?? {};
/**
 * Avance de la evaluación de una persona, según el servidor: cuántas
 * habilidades envió cada rol, si está completa y si el líder la aprobó.
 * Solo llega para uno mismo, para los reportes y para la administración.
 */
export const progresoDe = (id) => datos?.progreso?.[id] ?? null;
/** Personas que quien lidera puede elegir como par: id, nombre y área. */
export const candidatosPar = () => datos?.candidatos_par ?? [];

/* --- Sugerencias de la IA ---------------------------------------------------
   Las genera n8n en diferido y quedan en el libro (guia/MODELO-V6.md): el
   navegador nunca habla con n8n. Pedir una solo deja la solicitud en cola; el
   resultado llega en unos minutos con `inicio` o con `actualizarSugerenciasIA`.
   Solo llegan a quien lidera a la persona y a la administración.
   ------------------------------------------------------------------------- */

const claveIA = (personaId, skillId) => `${personaId}|${skillId}`;

/** ¿Hay clave de servicio de n8n en Config? Sin ella, las sugerencias salen por reglas. */
export const iaActiva = () => Boolean(datos?.ia_activa);

/**
 * La sugerencia de la IA para una habilidad, o null si nunca se pidió:
 * `{ estado: 'pendiente'|'procesando'|'lista'|'error', sugerencia70, sugerencia20, cursos, error }`.
 */
export const sugerenciaIA = (personaId, skillId) => datos?.sugerenciasIA.get(claveIA(personaId, skillId)) ?? null;

export const iaEnCurso = (s) => s?.estado === 'pendiente' || s?.estado === 'procesando';

/** Deja pedida la sugerencia. Con `otra`, vuelve a pedir una que ya estaba lista o falló. */
export async function pedirSugerenciaIA(personaId, skillId, { otra = false } = {}) {
  const r = await llamar('pedirSugerenciaIA', { personaId, skillId, otra });
  datos.sugerenciasIA.set(claveIA(personaId, skillId), r.sugerencia);
  return r.sugerencia;
}

/** Trae el estado de las sugerencias de una persona, sin recargar todo. */
export async function actualizarSugerenciasIA(personaId) {
  const r = await llamar('sugerenciasIA', { personaId });
  for (const s of r.sugerencias ?? []) datos?.sugerenciasIA.set(claveIA(s.persona_id, s.skill_id), s);
  return r.sugerencias ?? [];
}

/* -------------------------------------------------------------------------
   Sesión
   -------------------------------------------------------------------------
   El token vive en sessionStorage (ver api.js): cerrar el navegador cierra
   la sesión, que es lo que se quiere en un equipo compartido.
   ------------------------------------------------------------------------- */

export function sesion() {
  if (!datos) return null;
  const p = persona(datos.usuarioId);
  return p ? { persona: p } : null;
}

/** Paso 1 del ingreso. La respuesta es la misma exista o no el correo. */
export async function pedirCodigo(correo) {
  return llamar('solicitarCodigo', { correo }, { conToken: false });
}

/** Paso 2: el código que llegó al correo abre la sesión y carga el dato. */
export async function confirmarCodigo(correo, codigo) {
  const r = await llamar('verificarCodigo', { correo, codigo, conInicio: true }, { conToken: false });
  guardarToken(r.token, r.expira);
  if (!adoptarDeRespuesta(r)) await iniciar();
  avisarCambio('sesion');
}

/**
 * Los borradores del formulario viven en localStorage para sobrevivir al
 * cierre de la pestaña. Al salir se borran: en un equipo compartido, la
 * siguiente persona no debe encontrar las calificaciones a medio poner de otra.
 */
function borrarBorradores() {
  try {
    const claves = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('cdp_draft')) claves.push(k);
    }
    claves.forEach((k) => localStorage.removeItem(k));
  } catch { /* sin almacenamiento no hay borradores */ }
}

export async function salir() {
  try { if (tokenGuardado()) await llamar('salir'); } catch { /* la sesión se cierra igual */ }
  borrarBorradores();
  olvidarToken();
  datos = null;
  avisarCambio('sesion');
}

/** Para cuando el servidor dice que la sesión venció: sin llamar de nuevo. */
export function descartarSesion() {
  olvidarToken();
  datos = null;
}

/* -------------------------------------------------------------------------
   Cálculo del perfil
   ------------------------------------------------------------------------- */

/**
 * Perfil completo de una persona, con los dos resultados del modelo V6
 * (guia/MODELO-V6.md), que no se mezclan:
 *
 * - NIVEL: dónde está frente al cargo. Sale de la nivelación del líder.
 *   `perfil_total` (40 a 100), `nivel`, `prioridades` (brechas contra el
 *   nivel requerido) y `cumplimiento`.
 * - DESEMPEÑO: cómo aplica lo que sabe. Sale de las notas de 1 a 5 de la
 *   persona, su líder y su par, con el mismo peso. `desempeno`, `matriz`.
 */
export function perfil(personaId) {
  const p = persona(personaId);
  if (!p) return null;
  const c = cargo(p.cargo_id);
  const niveles = nivelacionDe(personaId);

  const evs = datos.evalPorPersona.get(personaId) ?? [];
  const porSkill = new Map();
  for (const e of evs) {
    if (!porSkill.has(e.skill_id)) porSkill.set(e.skill_id, { puntajes: {}, comentarios: {} });
    const rol = e.rol.toLowerCase();
    porSkill.get(e.skill_id).puntajes[rol] = Number(e.puntaje);
    if (e.comentario) porSkill.get(e.skill_id).comentarios[rol] = e.comentario;
  }

  // El universo de habilidades es el del cargo. Sin cargo no habría con qué
  // comparar; quien no tiene cargo no se evalúa.
  const definicion = c?.habilidades ?? [];
  const habilidades = definicion.map(({ skill_id: sid, nivel_esperado }) => {
    const s = skill(sid);
    const { puntajes = {}, comentarios = {} } = porSkill.get(sid) ?? {};
    const pond = puntajePonderado(puntajes);
    const nivel = niveles[sid] ?? null;
    const b = brechaHabilidad({ nivelObservado: nivel, nivelEsperado: nivel_esperado });
    return {
      skill_id: sid,
      nombre: s?.nombre ?? sid,
      tipo: s?.tipo ?? null,
      descripcion: s?.descripcion ?? '',
      niveles: s?.niveles ?? {},
      nivel_esperado,
      nivel_esperado_label: NIVEL_ES[nivel_esperado] ?? nivel_esperado,
      nivel,
      nivel_label: NIVEL_ES[nivel] ?? nivel,
      nivel_descripcion: nivel ? (s?.niveles?.[nivel] ?? '') : '',
      severidad: b.severidad,
      escalones: b.escalones,
      brecha_cumple: b.cumple === true,
      puntajes: { employee: puntajes.employee ?? null, leader: puntajes.leader ?? null, peer: puntajes.peer ?? null },
      comentarios,
      promedio: pond.valor,
      concepto: pond.concepto,
      evaluadores_faltantes: pond.evaluadoresFaltantes,
      completo: pond.completo,
      diagnostico: diagnosticar(b.escalones, pond.valor),
    };
  });

  const niveladas = habilidades.filter((h) => h.nivel);
  const evaluadas = habilidades.filter((h) => h.promedio !== null);

  const porCategoria = {};
  const esperadoCategoria = {};
  const promedioCategoria = {};
  const miradas = {};
  for (const { key } of CATEGORIAS) {
    const delCargo = habilidades.filter((h) => h.tipo === key);
    if (delCargo.length) esperadoCategoria[key] = perfilDeNiveles(delCargo.map((h) => h.nivel_esperado)).valor;
    const nivDe = niveladas.filter((h) => h.tipo === key);
    if (nivDe.length) porCategoria[key] = perfilDeNiveles(nivDe.map((h) => h.nivel)).valor;
    const del = evaluadas.filter((h) => h.tipo === key);
    if (!del.length) continue;
    promedioCategoria[key] = redondear(del.reduce((a, h) => a + h.promedio, 0) / del.length);
    miradas[key] = {};
    for (const rol of ['employee', 'leader', 'peer']) {
      const vals = del.map((h) => h.puntajes[rol]).filter((v) => v !== null && v !== undefined);
      miradas[key][rol] = vals.length ? redondear(vals.reduce((a, v) => a + v, 0) / vals.length) : null;
    }
  }

  const total = totalGeneral(porCategoria, { ponderado: true });
  const requerido = totalGeneral(esperadoCategoria, { ponderado: true });
  // El desempeño general usa los mismos pesos de categoría (50/25/25).
  const desempeno = totalGeneral(promedioCategoria, { ponderado: true });
  const cerca = margenDeBanda(total.valor);

  const conReferencia = habilidades.filter((h) => h.nivel_esperado && h.nivel);
  const cumplimiento = conReferencia.length
    ? { cumple: conReferencia.filter((h) => h.brecha_cumple).length, total: conReferencia.length }
    : null;

  const categoriasDelCargo = new Set(definicion.map(({ skill_id: sid }) => skill(sid)?.tipo).filter(Boolean));
  const categoriasFaltantes = [...categoriasDelCargo]
    .filter((cat) => !evaluadas.some((h) => h.tipo === cat))
    .map((cat) => CATEGORIAS.find((x) => x.key === cat)?.label ?? cat);

  return {
    persona: p,
    cargo: c,
    habilidades,
    estado: progresoDe(personaId),
    niveladas: niveladas.length,
    // Brechas de nivel, de la más profunda a la más leve.
    prioridades: ordenarPorPrioridad(habilidades.map((h) => ({ ...h, brecha: { escalones: h.escalones } })))
      .filter((h) => h.severidad === 'brecha-critica' || h.severidad === 'brecha-leve'),
    perfil_por_categoria: porCategoria,
    esperado_por_categoria: esperadoCategoria,
    promedio_por_categoria: promedioCategoria,
    miradas_por_categoria: miradas,
    matriz: ubicarEnMatriz(promedioCategoria),
    desempeno: desempeno.valor,
    perfil_total: total.valor,
    nivel: total.nivel,
    nivel_es: NIVEL_ES[total.nivel] ?? total.nivel,
    requerido_total: requerido.valor,
    nivel_requerido: requerido.nivel,
    nivel_requerido_es: NIVEL_ES[requerido.nivel] ?? requerido.nivel,
    cumplimiento,
    margen_banda: cerca?.margen ?? null,
    banda_vecina: cerca?.vecina ?? null,
    cerca_de_umbral: Boolean(cerca?.cerca),
    categorias_faltantes: categoriasFaltantes,
    evaluadores_faltantes: rolesAusentes(habilidades),
    evaluadas: evaluadas.length,
    sin_evaluar: habilidades.length - evaluadas.length,
  };
}

/* -------------------------------------------------------------------------
   Diagnóstico por habilidad: nivel frente al requerido × desempeño
   -------------------------------------------------------------------------
   Es el insumo de las sugerencias del plan (guia/MODELO-V6.md). Cuando la IA
   esté conectada por n8n recibe esta misma clave, más el resto del contexto.
   ------------------------------------------------------------------------- */

export const DIAGNOSTICOS = {
  'debajo-bajo': { titulo: 'Prioridad', texto: 'Está por debajo del nivel del cargo y el desempeño también es bajo: hay que subir el conocimiento y acompañar su aplicación.' },
  'debajo-bueno': { titulo: 'Le pone ganas', texto: 'Rinde bien, pero le falta conocimiento para el nivel del cargo: conviene reforzar las habilidades que lo sostienen.' },
  'igual-bajo': { titulo: 'No lo está aplicando', texto: 'Tiene el nivel que pide el cargo, pero el desempeño es bajo: vale la pena entender qué le impide aplicarlo.' },
  'igual-bueno': { titulo: 'En lo esperado', texto: 'Tiene el nivel del cargo y lo aplica bien.' },
  'encima-bajo': { titulo: 'Conocimiento sin aplicar', texto: 'Sabe más de lo que pide el cargo, pero no se está viendo en su trabajo.' },
  'encima-bueno': { titulo: 'Fortaleza', texto: 'Sabe más de lo que pide el cargo y lo aplica: es un camino posible de especialización.' },
};

function diagnosticar(escalones, desempeno) {
  if (escalones === null || escalones === undefined || desempeno === null || desempeno === undefined) return null;
  const nivel = escalones < 0 ? 'debajo' : escalones === 0 ? 'igual' : 'encima';
  const clave = `${nivel}-${desempeno < notaBaja() ? 'bajo' : 'bueno'}`;
  return { clave, ...DIAGNOSTICOS[clave] };
}

/* -------------------------------------------------------------------------
   Matriz de talento (9 cuadrantes) — Reports!BB44 de V6
   -------------------------------------------------------------------------
   Desempeño = funciones del rol. Potencial = soft + hard skills. Cada eje se
   corta en bajo (< 3), medio (3 a < 4) y alto (>= 4), en la escala 1-5.

   Una diferencia con el Excel, decidida: el Excel calcula los dos ejes con
   promedios SIMPLES de los tres evaluadores; acá se usan los mismos puntajes
   ponderados (35/35/30) que en el resto del portal, para no mostrar dos
   números distintos para la misma persona.

   Los textos son los del Excel con los errores de tipeo corregidos. Lo que no
   es tipeo — el cuadrante 3,2 sin descripción, y recomendaciones que no calzan
   con su cuadrante — queda anotado en el onepager para que RRHH lo resuelva.
   ------------------------------------------------------------------------- */

export const EJE_MATRIZ = { 1: 'Bajo', 2: 'Medio', 3: 'Alto' };

/** Clave «potencial,desempeño», igual que la columna PAR P-D del Excel. */
export const MATRIZ = {
  '1,1': { etiqueta: 'Riesgo de talento',
    descripcion: 'Bajo potencial y bajo desempeño.',
    recomendacion: 'Necesita desarrollo: identificar áreas de mejora y proporcionar capacitación específica.' },
  '1,2': { etiqueta: 'Profesional sólido',
    descripcion: 'Desempeño sólido y potencial bajo.',
    recomendacion: 'Cumple expectativas: mantener en su rol actual con reconocimiento y recompensa.' },
  '1,3': { etiqueta: 'Experto destacado',
    descripcion: 'Desempeño excepcional.',
    recomendacion: 'Supera expectativas pero falta adaptación al puesto: proveer oportunidades de liderazgo y proyectos estratégicos.' },
  '2,1': { etiqueta: 'Jugador inconsistente',
    descripcion: 'Desempeño bajo con potencial sólido.',
    recomendacion: 'Potencial sólido pero aún necesita desarrollo: asignar tareas desafiantes para motivar su progreso.' },
  '2,2': { etiqueta: 'Jugador clave',
    descripcion: 'Desempeño sólido y potencial sólido.',
    recomendacion: 'Potencial sólido: ofrecer mentoría y programas de desarrollo profesional.' },
  '2,3': { etiqueta: 'Futura estrella',
    descripcion: 'Desempeño por encima de los estándares y potencial sólido.',
    recomendacion: 'Supera expectativas con un potencial sólido: asignar proyectos críticos y preparar para roles de liderazgo.' },
  '3,1': { etiqueta: 'Diamante en bruto',
    descripcion: 'Alto potencial pero no considerado para promoción.',
    recomendacion: 'Tiene alto potencial pero necesita desarrollo: fomentar el desarrollo de habilidades clave y evaluar barreras de desempeño.' },
  '3,2': { etiqueta: 'Estrella actual',
    // El Excel deja esta descripción vacía. Texto propuesto siguiendo el patrón
    // de la fila; marcado en el onepager para que RRHH lo valide.
    descripcion: 'Alto potencial y desempeño sólido.',
    recomendacion: 'Cumple las expectativas y tiene potencial sólido: crear un plan de desarrollo individualizado y establecer objetivos claros.' },
  '3,3': { etiqueta: 'Estrella consistente',
    descripcion: 'Alto desempeño y alto potencial; considerar para promoción.',
    // En el Excel esta recomendación no aparece nunca: la búsqueda termina en la
    // fila 57 y este cuadrante está en la 58.
    recomendacion: 'Planificar la sucesión y ofrecer desafíos constantes.' },
};

/** Número del cuadrante (1 a 9), el mismo de la columna CUADRANTE del Excel. */
export const numeroCuadrante = (clave) => Object.keys(MATRIZ).indexOf(clave) + 1;

function corteMatriz(v) {
  if (v === null || v === undefined) return null;
  const { medio, alto } = cortesMatriz();
  return v >= alto ? 3 : v >= medio ? 2 : 1;
}

function ubicarEnMatriz(promedioCategoria) {
  const desempeno = promedioCategoria.Funcion ?? null;
  const soft = promedioCategoria['Soft Skill'];
  const hard = promedioCategoria['Hard Skill'];
  // Potencial = blandas y técnicas con los pesos de Fórmulas (50/50 en el V6).
  // Si falta una, se calcula con la que hay y la pantalla ya avisa que falta
  // una categoría.
  const pesos = pesosPotencial();
  const partes = [[soft, pesos['Soft Skill']], [hard, pesos['Hard Skill']]].filter(([v, w]) => v !== null && v !== undefined && w > 0);
  const total = partes.reduce((a, [, w]) => a + w, 0);
  const potencial = partes.length ? redondear(partes.reduce((a, [v, w]) => a + v * w, 0) / total) : null;
  const x = corteMatriz(desempeno);
  const y = corteMatriz(potencial);
  if (!x || !y) return null;
  const clave = `${y},${x}`;
  return { desempeno, potencial, x, y, clave, ...MATRIZ[clave] };
}

function derivarBrecha(nivelObservado, nivelEsperado) {
  const b = brechaHabilidad({ nivelObservado, nivelEsperado });
  return {
    severidad: b.severidad,
    escalones: b.escalones,
    brecha_cumple: b.cumple === true,
  };
}

function rolesAusentes(habilidades) {
  const conteo = { Employee: 0, Leader: 0, Peer: 0 };
  for (const h of habilidades) for (const r of h.evaluadores_faltantes) conteo[r] = (conteo[r] ?? 0) + 1;
  // Un rol cuenta como ausente solo si falta en TODAS: si falta en algunas es
  // una evaluación a medio enviar, no un evaluador que no participó.
  return Object.entries(conteo)
    .filter(([, n]) => n > 0 && n === habilidades.length)
    .map(([r]) => r);
}

function margenDeBanda(total) {
  if (total === null || total === undefined) return null;
  const bandas = datos.modelo.bandas_total ?? [];
  const i = bandas.findIndex((b) => total <= b.max);
  if (i === -1) return null;
  const arriba = bandas[i].max - total;
  const abajo = total - (i > 0 ? bandas[i - 1].max : 0);
  const haciaArriba = arriba <= abajo;
  const vecinaNivel = haciaArriba ? bandas[i + 1]?.nivel : bandas[i - 1]?.nivel;
  const margen = Math.min(arriba, abajo);
  return {
    margen: redondear(margen),
    vecina: vecinaNivel ? (NIVEL_ES[vecinaNivel] ?? vecinaNivel) : null,
    cerca: margen <= MARGEN_ALERTA && Boolean(vecinaNivel),
  };
}

const redondear = (v) => (v === null || v === undefined ? null : Math.round(v * 100) / 100);

/* -------------------------------------------------------------------------
   Equipo
   ------------------------------------------------------------------------- */

/**
 * Reportes directos de alguien. Para quien está en sesión son los que el
 * servidor marcó como `reporte`; para otra persona —solo lo pide la
 * administración—, los que la tienen como líder.
 */
export const reportesDirectos = (liderId) => (liderId === datos?.usuarioId
  ? personas().filter((p) => p.relacion === 'reporte')
  : personas().filter((p) => p.lider_id === liderId && p.id !== liderId && p.activo !== false && !p.oculto));


/**
 * Estado de una evaluación que le toca a quien está en sesión: 'enviada',
 * 'borrador' (con cuántas respuestas lleva en este navegador) o 'pendiente'.
 * El borrador vive en localStorage con la misma clave que arma el asistente.
 */
export function estadoEvaluacion(evaluadoId, rol) {
  const enviada = (datos?.evalPorPersona.get(evaluadoId) ?? []).some((e) => e.rol === rol && e.evaluador === 'yo');
  if (enviada) return { estado: 'enviada', respondidas: 0 };
  const clave = ['cdp_draft', ronda()?.id ?? 'ronda', rol, rol === 'Peer' ? 'Interno' : '-',
    datos?.usuarioId, evaluadoId].join('_');
  // Se cuentan las respuestas que el asistente daría por buenas, sobre las
  // habilidades vigentes del cargo: contar claves del borrador sumaba notas a
  // medio escribir, notas bajas sin comentario y habilidades ya retiradas, y el
  // «Continuar (5 de 20)» no coincidía con lo que mostraba el asistente.
  const c = cargo(persona(evaluadoId)?.cargo_id);
  const vigentes = (c?.habilidades ?? []).map((h) => skill(h.skill_id))
    .filter((s) => s && s.activa !== false && ['Funcion', 'Hard Skill', 'Soft Skill'].includes(s.tipo))
    .map((s) => s.id);
  const valida = (r) => {
    const n = Number(String(r?.puntaje ?? '').replace(',', '.'));
    if (!Number.isFinite(n) || n < 1 || n > 5 || Math.abs(Math.round(n * 10) / 10 - n) >= 1e-9) return false;
    return n >= notaBaja() || Boolean(String(r.comentario ?? '').trim());
  };
  let respondidas = 0;
  try {
    const borrador = JSON.parse(localStorage.getItem(clave) || '{}');
    respondidas = vigentes.filter((id) => valida(borrador[id])).length;
  } catch { /* sin almacenamiento */ }
  return { estado: respondidas ? 'borrador' : 'pendiente', respondidas };
}

/**
 * En qué paso está la evaluación de un reporte, mirado por su líder. Un solo
 * texto y una sola acción: lo que el líder tiene que hacer ahora. Los textos
 * de cada paso viven en PASOS (lib/ui.js).
 */
export function pasoDelLider(personaId) {
  const p = persona(personaId);
  const c = cargo(p?.cargo_id);
  const total = c?.habilidades?.length ?? 0;
  const pr = progresoDe(personaId);
  const niveladas = Object.keys(nivelacionDe(personaId)).length;
  if (!total) return { paso: 'sin-cargo' };
  // Aprobada no es el final: sin prioridades en el plan, lo que toca es armarlo;
  // con alguna categoría sin su prioridad mínima, completarlo (la misma regla
  // que el detalle de la persona y la pantalla del plan).
  // Quien mire si está aprobada usa `pr.aprobada`, no el nombre del paso.
  if (pr?.aprobada) {
    if (!planDe(personaId).length) return { paso: 'plan', pr };
    return { paso: categoriasSinPrioridad(personaId).length ? 'completar-plan' : 'aprobada', pr };
  }
  if (niveladas < total) return { paso: 'nivelar', niveladas, total, pr };
  if (!pr?.par_id) return { paso: 'par', pr };
  if ((pr?.Leader ?? 0) < total) return { paso: 'calificar', pr };
  if (!pr?.completa) return { paso: 'esperando', pr };
  return { paso: 'aprobar', pr };
}

/** Cuántas evaluaciones hay sin enviar en este navegador (para avisar al salir). */
export function borradoresSinEnviar() {
  let n = 0;
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('cdp_draft') && localStorage.getItem(k) !== '{}') n += 1;
    }
  } catch { /* sin almacenamiento */ }
  return n;
}

/**
 * El equipo que ve un líder: hoy, solo sus reportes directos. Si la regla
 * cambia y debe ver también el equipo extendido, el cambio va en el servidor
 * (`reportes` en servidor/motor.ts); esta función ya pinta lo que llegue.
 */
export function equipoExtendido(liderId) {
  return reportesDirectos(liderId).map((p) => ({ persona: p, nivel: 1, directo: true }));
}

/* -------------------------------------------------------------------------
   Agregados de un grupo de personas — equipo de un líder u organización
   ------------------------------------------------------------------------- */

/** Todas las personas evaluables (con cargo, activas y visibles), opcionalmente de un área. */
export const personasEvaluadas = (area = null) => personas()
  .filter((p) => p.cargo_id && p.activo !== false && !p.oculto && (!area || p.area === area));

/** Áreas que tienen cargos definidos, en el orden en que aparecen. */
export const areasConCargos = () => datos?.areas_con_cargos ?? [];

/** G5 — cuántas personas hay en cada nivel del total. */
export function distribucionPorNivel(perfiles) {
  const conteo = { Basic: 0, Intermediate: 0, Advanced: 0, Expert: 0 };
  let sinNivel = 0;
  for (const pf of perfiles) {
    if (pf.nivel && conteo[pf.nivel] !== undefined) conteo[pf.nivel] += 1;
    else sinNivel += 1;
  }
  return { conteo, sinNivel, total: perfiles.length };
}

/**
 * G6 — habilidades con más personas por debajo del nivel esperado.
 * Cuenta PERSONAS, no brechas: una habilidad donde tres personas están un
 * nivel abajo pesa más para planear formación que una sola persona dos abajo.
 */
export function brechasPorHabilidad(perfiles) {
  const por = new Map();
  for (const pf of perfiles) {
    for (const h of pf.prioridades) {
      const a = por.get(h.skill_id) ?? {
        skill_id: h.skill_id, nombre: h.nombre, tipo: h.tipo, personas: [], criticas: 0, leves: 0,
      };
      a.personas.push(pf.persona.nombre);
      if (h.severidad === 'brecha-critica') a.criticas += 1; else a.leves += 1;
      por.set(h.skill_id, a);
    }
  }
  return [...por.values()].sort((a, b) =>
    (b.personas.length - a.personas.length) || (b.criticas - a.criticas)
    || a.nombre.localeCompare(b.nombre, 'es'));
}

/** G4 — quién cae en cada cuadrante. */
export function matrizDeGrupo(perfiles) {
  const celdas = Object.fromEntries(Object.keys(MATRIZ).map((k) => [k, []]));
  const sinUbicar = [];
  for (const pf of perfiles) {
    if (pf.matriz) celdas[pf.matriz.clave].push(pf);
    else sinUbicar.push(pf);
  }
  return { celdas, sinUbicar };
}

/** Avisos sobre el cómputo del equipo, no sobre las personas. */
export function avisosEquipo(perfiles) {
  const avisos = [];
  for (const pf of perfiles) {
    if (pf.categorias_faltantes.length) {
      avisos.push({
        tipo: 'categoria-faltante', severidad: 'alta', persona: pf.persona.nombre,
        mensaje: `El cómputo de ${pf.persona.nombre} puede estar sesgado: no hay evaluaciones de `
               + `${pf.categorias_faltantes.join(' ni ')}, así que las categorías restantes pesan `
               + 'más de lo que define el modelo.',
      });
    }
    if (pf.evaluadores_faltantes.length) {
      const es = { Employee: 'la autoevaluación', Leader: 'la evaluación del líder', Peer: 'la de los pares' };
      avisos.push({
        tipo: 'evaluador-faltante', severidad: 'media', persona: pf.persona.nombre,
        mensaje: `A ${pf.persona.nombre} le falta ${pf.evaluadores_faltantes.map((r) => es[r]).join(' y ')}. `
               + 'El peso se reparte entre quienes sí evaluaron, así que el número es válido pero parcial.',
      });
    }
    if (pf.cerca_de_umbral) {
      // "a 0 puntos de" se lee como un error de cálculo. Cuando el total cae
      // exactamente en el borde hay que decir eso, que además es más grave.
      const donde = pf.margen_banda < 0.05
        ? `está justo en el borde con ${pf.banda_vecina}`
        : `está a ${pf.margen_banda} ${pf.margen_banda === 1 ? 'punto' : 'puntos'} `
          + `de pasar a ${pf.banda_vecina}`;
      avisos.push({
        tipo: 'umbral', severidad: 'media', persona: pf.persona.nombre,
        mensaje: `${pf.persona.nombre} ${donde}. Un solo cambio de criterio puede moverlo, `
               + `así que conviene mirar el número (${pf.perfil_total}) y no solo el nivel.`,
      });
    }
  }
  return avisos;
}

/* -------------------------------------------------------------------------
   Pendientes — lo que le da ritmo a la sesión
   ------------------------------------------------------------------------- */

function tieneEvaluacion(evaluadoId, rol) {
  const evs = datos.evalPorPersona.get(evaluadoId) ?? [];
  return evs.some((e) => e.rol === rol && e.evaluador === 'yo');
}

const TAREA_LIDER = {
  nivelar: (p) => ({ titulo: `Asignar los niveles de ${p.nombre}`, detalle: 'El primer paso: en qué nivel está hoy en cada habilidad.', ruta: `#/nivelar/${p.id}` }),
  par: (p) => ({ titulo: `Elegir el par de ${p.nombre}`, detalle: 'Alguien que trabaje con esta persona y pueda calificar su desempeño.', ruta: `#/persona/${p.id}` }),
  calificar: (p) => ({ titulo: `Calificar a ${p.nombre}`, detalle: 'Notas de 1 a 5 de su desempeño.', ruta: `#/evaluar/${p.id}` }),
  aprobar: (p) => ({ titulo: `Revisar y aprobar la evaluación de ${p.nombre}`, detalle: 'Los tres terminaron: ya puedes ver todas las notas.', ruta: `#/persona/${p.id}` }),
};

/**
 * Tareas abiertas del usuario en sesión, en el orden en que conviene hacerlas:
 * primero lo propio, después lo del equipo, al final lo de los pares.
 */
export function pendientes(personaId) {
  const p = persona(personaId);
  // Con la ronda cerrada no hay nada que hacer: listar tareas que llevan a
  // «la ronda está cerrada» es mandar a la persona a un callejón. Cada tarea
  // mira la ronda del área de la persona evaluada.
  if (!p) return [];
  const tareas = [];

  if (p.cargo_id && abiertaPara(p.id) && !progresoDe(p.id)?.aprobada && !tieneEvaluacion(p.id, 'Employee')) {
    tareas.push({
      tipo: 'autoevaluacion', ruta: '#/autoevaluacion',
      titulo: 'Tu autoevaluación', detalle: 'Califica de 1 a 5 cómo aplicas cada habilidad de tu cargo.',
    });
  }

  for (const p2 of reportesDirectos(p.id)) {
    if (!p2.cargo_id || !abiertaPara(p2.id)) continue;
    const { paso } = pasoDelLider(p2.id);
    if (TAREA_LIDER[paso]) tareas.push({ tipo: 'equipo', paso, personaId: p2.id, ...TAREA_LIDER[paso](p2) });
  }

  for (const parId of p.evalua_como_par ?? []) {
    const p2 = persona(parId);
    if (p2 && p2.cargo_id && abiertaPara(p2.id) && !tieneEvaluacion(p2.id, 'Peer')) {
      tareas.push({
        tipo: 'par', ruta: `#/evaluar/${p2.id}`, personaId: p2.id,
        titulo: `Evaluar a ${p2.nombre} como par`,
        detalle: 'Solo lo que has observado trabajando con esa persona.',
      });
    }
  }

  return tareas;
}

/**
 * Lo que quien está en sesión ya envió sobre esta persona:
 * `{ skillId: { puntaje, comentario } }`, o null. Abrir una evaluación ya
 * enviada muestra lo que se envió, no un formulario en blanco.
 */
export function respuestasEnviadas(evaluadoId, rol) {
  const propias = (datos?.evalPorPersona.get(evaluadoId) ?? []).filter((e) => e.rol === rol && e.evaluador === 'yo');
  if (!propias.length) return null;
  return Object.fromEntries(propias.map((e) => [e.skill_id, { puntaje: Number(e.puntaje), comentario: e.comentario ?? '' }]));
}

/** El rol con el que este usuario evalúa a otra persona, o null. El servidor decide igual. */
export function rolDeEvaluacion(evaluadorId, evaluadoId) {
  const p = persona(evaluadorId);
  if (!p) return null;
  if (evaluadorId === evaluadoId) return 'Employee';
  if (reportesDirectos(evaluadorId).some((x) => x.id === evaluadoId)) return 'Leader';
  if ((p.evalua_como_par ?? []).includes(evaluadoId)) return 'Peer';
  return null;
}

/* -------------------------------------------------------------------------
   Escrituras
   -------------------------------------------------------------------------
   Cada escritura avisa con un evento en lugar de que cada vista se acuerde de
   refrescar la carcasa: sin esto, el contador de pendientes del encabezado se
   quedaba viejo después de enviar una evaluación.
   ------------------------------------------------------------------------- */

function avisarCambio(que) {
  document.dispatchEvent(new CustomEvent('cdp:cambio', { detail: { que } }));
}

/**
 * Envía una evaluación: `respuestas` = `{ skillId: { puntaje, comentario } }`.
 * El servidor decide el rol por la relación y reemplaza las respuestas previas
 * de este evaluador. Se recarga después: terminar puede completar la
 * evaluación, y eso cambia lo que el líder puede ver.
 */
export async function guardarEvaluacion({ evaluadoId, respuestas }) {
  const r = await llamar('guardarEvaluacion', { evaluadoId, respuestas, conInicio: true });
  if (!adoptarDeRespuesta(r)) await recargarSinAviso();
  avisarCambio('evaluacion');
  return { guardadas: r.guardadas, completa: r.completa };
}

/** La nivelación del líder: `niveles` = `{ skillId: nivel }`. */
export async function guardarNivelacion(personaId, niveles) {
  const r = await llamar('guardarNivelacion', { personaId, niveles });
  const actual = { ...nivelacionDe(personaId) };
  for (const [sid, nivel] of Object.entries(niveles)) { if (nivel) actual[sid] = nivel; else delete actual[sid]; }
  datos.nivelacion.set(personaId, actual);
  avisarCambio('nivelacion');
  return r;
}

/** El líder elige el par (uno). Vacío lo quita. */
export async function elegirPar(evaluadoId, evaluadorId) {
  const r = await llamar('elegirPar', { evaluadoId, evaluadorId, conInicio: true });
  if (!adoptarDeRespuesta(r)) await recargarSinAviso();
  avisarCambio('par');
  return r;
}

export async function aprobarEvaluacion(personaId) {
  const r = await llamar('aprobarEvaluacion', { personaId, conInicio: true });
  if (!adoptarDeRespuesta(r)) await recargarSinAviso();
  avisarCambio('aprobacion');
}

async function recargarSinAviso() {
  try { await iniciar(); } catch { document.dispatchEvent(new CustomEvent('cdp:recarga-fallida')); }
}

/* --- Plan 70/20/10 -------------------------------------------------------- */

export const planDe = (personaId) => (datos?.prioridades ?? []).filter((x) => x.persona_id === personaId);

/** Mínimo y máximo de prioridades activas por categoría (decisión de HR, 15-12-2026). */
export const PLAN_MIN = 1;
export const PLAN_MAX = 2;

const prioridadActiva = (x) => ['70', '20', '10'].some((m) => x[`estado${m}`] !== 'Cancelado');

/**
 * Las categorías que todavía no llegan al mínimo de prioridades guardadas.
 * Solo cuentan las que el cargo tiene: sin habilidades de un tipo, no se pide.
 */
export function categoriasSinPrioridad(personaId) {
  const pf = perfil(personaId);
  if (!pf) return [];
  const activas = planDe(personaId).filter(prioridadActiva);
  return CATEGORIAS.filter((c) => pf.habilidades.some((h) => h.tipo === c.key)
    && activas.filter((x) => x.categoria === c.key).length < PLAN_MIN);
}

function ponerPrioridad(x) {
  const i = datos.prioridades.findIndex((y) => y.id === x.id);
  if (i >= 0) datos.prioridades[i] = x; else datos.prioridades.push(x);
}

export async function guardarPrioridad(valores) {
  const r = await llamar('guardarPrioridad', valores);
  ponerPrioridad(r.prioridad);
  avisarCambio('plan');
  return r.prioridad;
}

export async function estadoPrioridad(id, metodo, estado) {
  const r = await llamar('estadoPrioridad', { id, metodo, estado });
  if (r.prioridad) ponerPrioridad(r.prioridad);
  avisarCambio('plan');
  return r.prioridad;
}

export async function borrarPrioridad(id) {
  await llamar('borrarPrioridad', { id });
  datos.prioridades = datos.prioridades.filter((x) => x.id !== id);
  avisarCambio('plan');
}

/* --- Administración -------------------------------------------------------
   Todo pasa por el servidor, que valida y audita. Después se recarga: mover a
   alguien de líder cambia el alcance de otras personas,
   y recalcular eso acá sería duplicar la regla que vive en el script.
   ------------------------------------------------------------------------- */

/**
 * Las escrituras de administración van en fila: dos cambios rápidos seguidos
 * (dos chips, dos niveles) ya no compiten por la recarga.
 *
 * Si el guardado salió bien pero la recarga falla, NO se informa como error:
 * el cambio ya está en el servidor, y reintentar "crear" duplicaría el
 * registro. Se avisa aparte y se ofrece recargar.
 */
let fila = Promise.resolve();

function admin(accion, datosAccion) {
  const tarea = fila.then(async () => {
    const r = await llamar(accion, { ...datosAccion, conInicio: true });
    try {
      if (adoptarDeRespuesta(r)) avisarCambio('recarga');
      else await recargar();
    } catch {
      document.dispatchEvent(new CustomEvent('cdp:recarga-fallida'));
    }
    return r;
  });
  fila = tarea.catch(() => {});
  return tarea;
}

/** El modelo con que se calcula ahora (V6 + lo cambiado en Fórmulas). */
export const modeloVigente = () => datos?.modelo ?? {};

/** Fechas y estado de un área en la ronda actual: `estado` '' (como la ronda), 'abierta' o 'cerrada'. */
export const fijarRondaArea = (area, { inicio = '', cierre = '', estado = '' }, motivo = '') =>
  admin('admin.rondaArea', { area, inicio, cierre, estado, motivo });

/** Cambia una fórmula del modelo, o la vuelve al valor del V6 con `restablecer`. */
export const cambiarFormula = (clave, valor, motivo, { restablecer = false } = {}) =>
  admin('admin.modelo', { clave, valor, motivo, restablecer });

export const actualizar = (entidad, id, cambios, motivo = '') =>
  admin('admin.actualizar', { entidad, id, cambios, motivo });

export const crear = (entidad, valores) => admin('admin.crear', { entidad, valores });

/** Varios niveles de un cargo de una vez: `cambios` = [{ skillId, nivel }]; nivel '' quita. */
export const fijarNivelesEsperados = (cargoId, cambios, motivo = '') =>
  admin('admin.cargoHabilidad', { cargoId, cambios, motivo });

export const asignarPar = (evaluadorId, evaluadoId, activo) =>
  admin('admin.par', { evaluadorId, evaluadoId, activo });

export const fijarAdministrador = (personaId, activo) =>
  admin('admin.administrador', { personaId, activo });

export const anularEvaluacion = (evaluadoId, evaluadorId, rol, motivo, anulada = true) =>
  admin('admin.anularEvaluacion', { evaluadoId, evaluadorId, rol, motivo, anulada });

export const reabrirEvaluacion = (personaId, motivo) => admin('admin.reabrirEvaluacion', { personaId, motivo });

/** Un Excel ya leído en el navegador. No recarga: la pantalla recarga una vez al final del lote. */
export const importarExcel = (datos) => llamar('admin.importar', datos);

/** Personas desde Excel: [{nombre, correo, cargo, area, lider}]. Todo o nada. */
export const importarPersonas = (filas, motivo = '') => admin('admin.importarPersonas', { filas, motivo });

/** Catálogo de un área: {area, habilidades, cargos}. Todo o nada. */
export const importarCatalogo = (datos, motivo = '') => admin('admin.importarCatalogo', { ...datos, motivo });

/** Consulta de la auditoría. No recarga: solo lee. */
export const auditoria = (filtros = {}, pagina = 0, tamano = 100) =>
  llamar('admin.auditoria', { filtros, pagina, tamano });

/* --- Catálogo (la vista de catálogo usa estos nombres) -------------------- */

const COL_NIVEL = { Basic: 'nivel_basico', Intermediate: 'nivel_intermedio', Advanced: 'nivel_avanzado', Expert: 'nivel_experto' };

function aFilaHabilidad(cambios) {
  const fila = {};
  for (const [k, v] of Object.entries(cambios)) {
    if (k === 'niveles') for (const [n, t] of Object.entries(v ?? {})) fila[COL_NIVEL[n]] = t;
    else fila[k] = v ?? '';
  }
  return fila;
}

export const actualizarSkill = (id, cambios) => actualizar('habilidad', id, aFilaHabilidad(cambios));
export const crearSkill = (valores) => crear('habilidad', aFilaHabilidad(valores));

/** Valor y banda del nivel, reexportados para que las vistas no importen dos módulos. */
export { valorNivel, nivelDeValor };
