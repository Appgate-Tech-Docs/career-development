/* =========================================================================
   PLAN 70/20/10 — #/plan/:id
   =========================================================================
   Reglas (guia/MODELO-V6.md):
   - Lo arma el líder cuando los tres terminaron de calificar.
   - De una a dos prioridades ACTIVAS por categoría (funciones, blandas,
     técnicas). Una prioridad con sus tres acciones canceladas libera el cupo.
     Con una categoría vacía o algo sin guardar, salir del plan pide confirmar.
   - Cada prioridad: 70 % experiencia y 20 % mentoría, con una sugerencia de
     solo lectura y la propuesta propia (obligatoria, distinta de la
     sugerencia); 10 % formación con cursos de LinkedIn Learning.
   - La persona ve su plan cuando la evaluación está aprobada, sin las
     sugerencias, y marca cómo va. Cancelar es decisión del líder.

   La sugerencia de la IA se genera en diferido (n8n + Bedrock, ver
   guia/MODELO-V6.md): agregar una prioridad la deja pedida, y mientras llega
   se muestra la de reglas (`sugerir`, del diagnóstico nivel × desempeño).
   Con algo en preparación, la vista pregunta cada minuto si ya está.
   Las sugerencias son solo del líder: la persona no las ve.

   Lo que se escribe y todavía no se guardó vive en `memoria`, fuera del DOM:
   cada acción vuelve a pintar la zona entera, y sin esto el repintado borraba
   el texto a medio escribir de las otras tarjetas.
   ========================================================================= */

import { esc, icon, emptyState, toast, withBusy, confirmar, gapHtml, scoreHtml, setFieldError } from '../lib/ui.js';
import {
  persona, cargo, perfil, planDe, guardarPrioridad, estadoPrioridad, borrarPrioridad,
  rolDeEvaluacion, progresoDe, ronda, abiertaPara, CATEGORIAS, NIVEL_ES, PLAN_MIN, PLAN_MAX, categoriasSinPrioridad,
  iaActiva, sugerenciaIA, iaEnCurso, pedirSugerenciaIA, actualizarSugerenciasIA,
} from '../lib/almacen.js';
import { NIVEL_ORDEN } from '../lib/modelo.js';
import { CORREO_AYUDA } from '../config.js';

const ESTADOS = ['Sin empezar', 'En curso', 'Completado', 'Cancelado'];
const METODOS = [
  { m: '70', titulo: '70 % · Experiencia', nombre: 'experiencia (70 %)', ayuda: 'Un proyecto, reto o responsabilidad real en el trabajo diario.' },
  { m: '20', titulo: '20 % · Mentoría', nombre: 'mentoría (20 %)', ayuda: 'Con quién aprende: mentoría, coaching, feedback o acompañamiento.' },
  { m: '10', titulo: '10 % · Formación', nombre: 'formación (10 %)', ayuda: 'Cursos de LinkedIn Learning.' },
];
const PROPUESTA = {
  70: { label: 'Propuesta de experiencia', hint: 'Qué va a hacer, en qué proyecto y para cuándo.', falta: 'Escribe la propuesta de experiencia.' },
  20: { label: 'Propuesta de mentoría', hint: 'Con quién, cada cuánto y sobre qué.', falta: 'Escribe la propuesta de mentoría.' },
};
const MAX_POR_CATEGORIA = PLAN_MAX;
const MAX_CURSOS = 15;
const SUGERENCIA_LARGA = 200;   // caracteres: por encima se recorta a 4 líneas
const RE_LINKEDIN = /^https:\/\/(www\.)?linkedin\.com\/learning\//;
const COPIA = 'Es igual a la sugerencia: adáptala a lo que esta persona va a hacer de verdad.';
const REVISAR_IA_MS = 60000;   // cada cuánto pregunta si la IA ya terminó, con algo en preparación
const REVISAR_IA_MAX = 15;      // y cuántas veces por visita: cada pregunta gasta una ejecución del flujo

const activa = (x) => ['70', '20', '10'].some((m) => x[`estado${m}`] !== 'Cancelado');
const buscarEnLinkedIn = (texto) => `https://www.linkedin.com/learning/search?keywords=${encodeURIComponent(texto)}`;
const decimal = (n) => n.toLocaleString('es-CO', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** La misma comparación que hace el servidor (`mismoTexto` en motor.ts). */
const normalizarTexto = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const mismoTexto = (a, b) => normalizarTexto(a).length > 0 && normalizarTexto(a) === normalizarTexto(b);

/* ------------------------------------------------------- estado en memoria */

/** Por persona: sobrevive al repintado de la zona y al de la ruta entera. */
const memoria = new Map();
function estadoDe(personaId) {
  if (!memoria.has(personaId)) {
    memoria.set(personaId, {
      borradores: [],           // prioridades nuevas sin guardar: {id, nuevo, skill_id, categoria}
      cambios: new Map(),       // id de tarjeta → {propuesta70?, propuesta20?, cursos?}
      cursoNuevo: new Map(),    // id de tarjeta → {titulo, url} escritos y aún no agregados
      cursoAbierto: new Set(),  // tarjetas con el formulario de curso abierto
      expandido: new Set(),     // sugerencias con «Ver más» abierto
      abiertos: new Map(),      // categoría → <details> de candidatas abierto o no
      guardando: new Set(),     // tarjetas con un guardado en curso
      pendientes: new Map(),    // `${id}:${metodo}` → estado elegido, mientras se guarda
      pidiendo: new Set(),      // habilidades con la solicitud a la IA en camino al servidor
    });
  }
  return memoria.get(personaId);
}

const cursosDe = (est, x) => est.cambios.get(x.id)?.cursos ?? x.cursos10 ?? [];
const propuestaDe = (est, x, m) => est.cambios.get(x.id)?.[`propuesta${m}`] ?? x[`propuesta${m}`] ?? '';

/** ¿La tarjeta tiene algo escrito que no está guardado? */
function sucia(est, x) {
  const c = est.cambios.get(x.id);
  if (!c) return false;
  if (x.nuevo) return Boolean(c.propuesta70?.trim() || c.propuesta20?.trim() || c.cursos?.length);
  return ['70', '20'].some((m) => c[`propuesta${m}`] !== undefined && c[`propuesta${m}`] !== (x[`propuesta${m}`] ?? ''))
    || (c.cursos !== undefined && JSON.stringify(c.cursos) !== JSON.stringify(x.cursos10 ?? []));
}

function planSucio(personaId) {
  const est = memoria.get(personaId);
  if (!est) return false;
  return est.borradores.length > 0 || planDe(personaId).some((x) => sucia(est, x));
}

/* --------------------------------------------- aviso al salir con cambios */

let vigente = null;   // { personaId, hash, zona } del plan montado
let guardiaInstalada = false;

function instalarGuardia() {
  if (guardiaInstalada) return;
  guardiaInstalada = true;
  // Los enlaces internos se frenan ANTES de cambiar el hash: el `hashchange`
  // llega al ruteo primero (se registró antes) y ya no se puede detener.
  document.addEventListener('click', async (e) => {
    if (!vigente?.zona.isConnected || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.('a[href^="#"]');
    if (!a || a.target === '_blank') return;
    const destino = a.getAttribute('href');
    if (destino === vigente.hash) return;
    e.preventDefault();
    e.stopPropagation();
    if (!(await puedeSalirDelPlan())) return;
    location.hash = destino;
  }, true);
  // Atrás/adelante del navegador no se pueden frenar: lo escrito se queda en
  // memoria y aparece otra vez al volver al plan. Sin cambios, se olvida.
  window.addEventListener('hashchange', (e) => {
    if (!vigente || new URL(e.newURL).hash === vigente.hash) return;
    if (!planSucio(vigente.personaId)) memoria.delete(vigente.personaId);
    vigente = null;
  });
  window.addEventListener('beforeunload', (e) => {
    if (pendientesDelPlan()) { e.preventDefault(); e.returnValue = ''; }
  });
}

/**
 * Lo que falta antes de dejar el plan: cambios sin guardar y categorías sin
 * el mínimo de prioridades. Sin nada pendiente, `null`.
 */
function pendientesDelPlan() {
  if (!vigente?.zona.isConnected || !vigente.editable) return null;
  const sucio = planSucio(vigente.personaId);
  const faltan = categoriasSinPrioridad(vigente.personaId);
  return sucio || faltan.length ? { sucio, faltan } : null;
}

const listaY = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}` : xs[0] ?? '');

/**
 * Pregunta antes de dejar el plan si queda algo pendiente. Devuelve si se
 * puede salir. La exporta también para el botón «Salir» del encabezado.
 */
export async function puedeSalirDelPlan() {
  const pend = pendientesDelPlan();
  if (!pend) return true;
  const { sucio, faltan } = pend;
  const nombres = listaY(faltan.map((c) => c.label));
  const titulo = sucio && faltan.length ? 'El plan tiene cambios sin guardar y está incompleto'
    : sucio ? 'Hay cambios sin guardar en el plan'
      : 'El plan está incompleto';
  const cuerpo = [
    sucio ? 'Si sales ahora, se pierde lo que agregaste o escribiste y no guardaste.' : '',
    faltan.length ? `Cada categoría necesita entre ${PLAN_MIN} y ${PLAN_MAX} prioridades guardadas. Falta${faltan.length > 1 ? 'n' : ''}: ${nombres}.` : '',
  ].filter(Boolean).join(' ');
  const { personaId } = vigente;
  const salir = await confirmar({
    titulo, cuerpo,
    aceptar: sucio ? 'Salir sin guardar' : 'Salir con el plan incompleto',
    cancelar: faltan.length ? 'Completar el plan' : 'Seguir editando',
    peligro: true,
  });
  if (!salir) {
    // De vuelta a lo primero pendiente: la categoría vacía o la tarjeta sin guardar.
    const zona = vigente?.zona;
    const sec = faltan.length ? zona?.querySelector(`[data-cat="${CSS.escape(faltan[0].key)}"] h2`) : null;
    const tarjeta = sucio ? zona?.querySelector('.prioridad__sucio:not([hidden]), [data-descartar]')?.closest('[data-prioridad]')?.querySelector('h3') : null;
    (tarjeta ?? sec)?.focus();
    return false;
  }
  memoria.delete(personaId);
  vigente = null;
  return true;
}

/* ------------------------------------------------------------------- vista */

export function vistaPlan({ sesion, params }) {
  const p = persona(params.id);
  if (!p) return { html: emptyState({ title: 'Esa persona no existe' }) };
  const rol = rolDeEvaluacion(sesion.persona.id, p.id);
  const admin = sesion.persona.roles.includes('admin');
  const lider = rol === 'Leader' || admin;
  const propio = p.id === sesion.persona.id;
  const pr = progresoDe(p.id);

  if (!lider && !propio) {
    return { html: emptyState({ title: `No puedes ver el plan de ${p.nombre}`, body: `Solo esa persona y su líder lo ven. Dudas: ${CORREO_AYUDA}.`, glyph: 'lock' }) };
  }
  const editable = lider && abiertaPara(p.id);
  const volver = `<a class="task-link volver" href="${propio && !admin ? '#/mi-desarrollo' : `#/persona/${esc(p.id)}`}">
      ${icon('chevronRight', { className: 'rotate-180' })} ${propio && !admin ? 'Volver a Mi desarrollo' : `Volver a ${esc(p.nombre)}`}</a>`;
  const nombreCargo = cargo(p.cargo_id)?.nombre ?? '';
  const cabecera = (lede) => `
    <div class="page-header">
      ${volver}
      <h1 class="page-header__title">${propio ? 'Mi plan de desarrollo' : `Plan de ${esc(p.nombre)}`}</h1>
      <p class="page-header__lede">${[esc(nombreCargo), lede].filter(Boolean).join(' · ')}</p>
    </div>`;

  if (lider && !pr?.completa) {
    return {
      html: `${cabecera('')}${emptyState({
        title: 'El plan se arma cuando los tres terminaron de calificar',
        body: 'Las sugerencias cruzan el nivel con el desempeño, y el desempeño necesita las tres miradas.',
        glyph: 'clock',
      })}`,
    };
  }
  if (propio && !lider && !pr?.aprobada) {
    return { html: `${cabecera('')}${emptyState({ title: 'Tu plan aparece cuando tu líder apruebe tu evaluación', glyph: 'clock' })}` };
  }

  const pf = perfil(p.id);
  const est = estadoDe(p.id);
  const lede = editable
    ? `Entre una y dos prioridades por categoría. La sugerencia es un punto de partida: la propuesta dice qué va a hacer ${esc(p.nombre.split(' ')[0])} de verdad.`
    : 'Entre una y dos prioridades por categoría.';

  const render = () => {
    const plan = planDe(p.id);
    // Plan vacío: la primera lista de candidatas se abre sola, para que el
    // primer paso esté a la vista.
    const abrir = { pendiente: editable && plan.length === 0 && est.borradores.length === 0 };
    return `
      ${CATEGORIAS.map((c) => seccionCategoria(c, pf, plan, { editable, lider, est, abrir, personaId: p.id })).join('')}
      <div class="btn-group plan-vista__imprimir"><button type="button" class="btn btn--ghost" data-imprimir>Imprimir el plan</button></div>`;
  };

  return {
    html: `${cabecera(lede)}<div id="plan-zona">${render()}</div>`,
    montado(raiz) {
      const zona = raiz.querySelector('#plan-zona');
      vigente = { personaId: p.id, hash: location.hash, zona, editable };
      instalarGuardia();

      const buscar = (id) => est.borradores.find((x) => x.id === id) ?? planDe(p.id).find((x) => x.id === id) ?? null;
      const cambio = (id) => { if (!est.cambios.has(id)) est.cambios.set(id, {}); return est.cambios.get(id); };
      const tarjetaDe = (id) => zona.querySelector(`[data-prioridad="${CSS.escape(id)}"]`);
      const porId = (id) => zona.querySelector(`#${CSS.escape(id)}`);

      /** Repinta la zona. Sin destino, el foco vuelve al control que lo tenía. */
      const repintar = (destino = null) => {
        const previo = zona.contains(document.activeElement) ? document.activeElement : null;
        const previoId = previo?.id || null;
        const seleccion = previo && 'selectionStart' in previo ? [previo.selectionStart, previo.selectionEnd] : null;
        zona.innerHTML = render();
        const el = typeof destino === 'function' ? destino() : destino ? zona.querySelector(destino) : previoId ? porId(previoId) : null;
        if (!el) return;
        el.focus();
        if (!destino && seleccion && 'setSelectionRange' in el) {
          try { el.setSelectionRange(...seleccion); } catch { /* inputs sin selección */ }
        }
      };

      // Tras descartar o quitar: a la lista de candidatas de la categoría, o a su título.
      const focoCategoria = (categoria) => () => {
        const sec = zona.querySelector(`[data-cat="${CSS.escape(categoria)}"]`);
        return sec?.querySelector('.plan-vista__candidatas > summary') ?? sec?.querySelector('h2') ?? null;
      };

      /** Marca «Cambios sin guardar» y sube «Guardar cambios» a primario sin repintar. */
      const marcar = (card) => {
        const x = buscar(card.dataset.prioridad);
        if (!x) return;
        const s = sucia(est, x);
        const aviso = card.querySelector('[data-sucio]');
        if (aviso) aviso.hidden = !s;
        if (!x.nuevo) {
          const b = card.querySelector('[data-guardar]');
          b?.classList.toggle('btn--primary', s);
          b?.classList.toggle('btn--secondary', !s);
        }
      };

      // Con algo en preparación, pregunta cada minuto si la IA ya terminó.
      // Solo repinta si algo cambió, y no pregunta con la pestaña oculta.
      let reloj = null;
      let vueltas = 0;
      const enPreparacion = () => [...planDe(p.id), ...est.borradores].some((x) => iaEnCurso(sugerenciaIA(p.id, x.skill_id)));
      const programarRevision = () => {
        if (reloj || !lider || !zona.isConnected || vueltas >= REVISAR_IA_MAX || !enPreparacion()) return;
        reloj = setTimeout(async () => {
          reloj = null;
          if (!zona.isConnected) return;
          if (document.visibilityState === 'visible') {
            vueltas += 1;
            const huella = () => JSON.stringify([...planDe(p.id), ...est.borradores].map((x) => sugerenciaIA(p.id, x.skill_id)));
            const antes = huella();
            try {
              await actualizarSugerenciasIA(p.id);
              if (zona.isConnected && huella() !== antes) repintar();
            } catch { /* se intenta otra vez en la próxima vuelta */ }
          }
          programarRevision();
        }, REVISAR_IA_MS);
      };

      // Pedir a la IA solo deja la solicitud en cola: n8n la atiende en unos minutos.
      const pedirIA = async (id, { foco = true, otra = false } = {}) => {
        const x = buscar(id);
        if (!x || est.pidiendo.has(x.skill_id)) return;
        est.pidiendo.add(x.skill_id);
        const alBoton = foco ? () => tarjetaDe(id)?.querySelector('[data-ia]') ?? tarjetaDe(id)?.querySelector('h3') : null;
        repintar(alBoton);
        try {
          await pedirSugerenciaIA(p.id, x.skill_id, { otra });
        } catch (err) {
          if (err?.codigo !== 'sesion') toast(err?.message ?? 'No se pudo pedir la sugerencia a la IA.', 'error');
        }
        est.pidiendo.delete(x.skill_id);
        if (zona.isConnected) repintar(alBoton);
        vueltas = 0;   // una solicitud nueva vuelve a vigilar
        programarRevision();
      };
      programarRevision();

      const agregarCurso = (card) => {
        const id = card.dataset.prioridad;
        const x = buscar(id);
        if (!x || est.guardando.has(id)) return;
        const titulo = card.querySelector('[data-curso-titulo]');
        const url = card.querySelector('[data-curso-url]');
        setFieldError(titulo, null);
        setFieldError(url, null);
        const t = titulo.value.trim();
        const u = url.value.trim();
        const lista = cursosDe(est, x);
        if (!t) { setFieldError(titulo, 'Escribe el nombre del curso.'); titulo.focus(); return; }
        if (u && !RE_LINKEDIN.test(u)) {
          setFieldError(url, 'El enlace tiene que ser de LinkedIn Learning: empieza por https://www.linkedin.com/learning/');
          url.focus();
          return;
        }
        if (lista.some((c) => normalizarTexto(c.titulo) === normalizarTexto(t) || (u && c.url === u))) {
          setFieldError(titulo, 'Ese curso ya está en la lista.');
          titulo.focus();
          return;
        }
        if (lista.length >= MAX_CURSOS) { setFieldError(titulo, `Caben hasta ${MAX_CURSOS} cursos por prioridad.`); titulo.focus(); return; }
        cambio(id).cursos = [...lista, { titulo: t, url: u }];
        est.cursoNuevo.delete(id);
        repintar(`#${CSS.escape(`ct-${id}`)}`);
      };

      /** Mientras guarda: todo lo de la tarjeta queda quieto. Devuelve cómo soltarlo. */
      const congelar = (card, salvo) => {
        const controles = [...card.querySelectorAll('button, textarea, input, select')].filter((el) => el !== salvo && !el.disabled);
        controles.forEach((el) => { el.disabled = true; });
        return () => controles.forEach((el) => { if (el.isConnected) el.disabled = false; });
      };

      const guardar = async (b, card) => {
        const id = card.dataset.prioridad;
        if (est.guardando.has(id)) return;
        const x = buscar(id);
        if (!x) return;
        const campos = { 70: card.querySelector('[name="propuesta70"]'), 20: card.querySelector('[name="propuesta20"]') };
        let primero = null;
        for (const m of ['70', '20']) {
          const v = campos[m].value.trim();
          const msg = !v ? PROPUESTA[m].falta : mismoTexto(v, card.dataset[`sug${m}`] ?? '') ? COPIA : null;
          setFieldError(campos[m], msg);
          if (msg && !primero) primero = campos[m];
        }
        if (primero) { primero.focus(); return; }

        const valores = {
          id: x.nuevo ? null : id,
          personaId: p.id,
          skillId: card.dataset.skill,
          sugerencia70: card.dataset.sug70 ?? '',
          sugerencia20: card.dataset.sug20 ?? '',
          propuesta70: campos[70].value.trim(),
          propuesta20: campos[20].value.trim(),
          cursos10: cursosDe(est, x),
        };
        est.guardando.add(id);
        const soltar = congelar(card, b);
        try {
          const guardada = await withBusy(b, () => guardarPrioridad(valores), { label: 'Guardando…' });
          est.guardando.delete(id);
          est.cambios.delete(id);
          est.cursoNuevo.delete(id);
          est.cursoAbierto.delete(id);
          if (x.nuevo) {
            const i = est.borradores.findIndex((y) => y.id === id);
            if (i >= 0) est.borradores.splice(i, 1);
          }
          toast('Prioridad guardada.', 'success');
          repintar(`#${CSS.escape(`pri-${guardada?.id ?? id}-t`)}`);
        } catch (err) {
          est.guardando.delete(id);
          // Si algo repintó la zona durante el guardado, la tarjeta nueva salió
          // bloqueada: se repinta ya sin el guardado en curso.
          if (tarjetaDe(id) === card) soltar(); else repintar();
          const vivo = tarjetaDe(id);
          if (err?.codigo === 'copia' && vivo) {
            const m = ['70', '20'].find((k) => mismoTexto(vivo.querySelector(`[name="propuesta${k}"]`).value, vivo.dataset[`sug${k}`] ?? '')) ?? '70';
            const campo = vivo.querySelector(`[name="propuesta${m}"]`);
            setFieldError(campo, err.message || COPIA);
            campo.focus();
          } else if (err?.codigo !== 'sesion') {
            toast(err?.message ?? 'No se pudo guardar.', 'error');
          }
        }
      };

      zona.addEventListener('input', (e) => {
        const t = e.target;
        const card = t.closest('[data-prioridad]');
        if (!card) return;
        const id = card.dataset.prioridad;
        if (t.name === 'propuesta70' || t.name === 'propuesta20') {
          cambio(id)[t.name] = t.value;
          if (t.getAttribute('aria-invalid')) setFieldError(t, null);
          marcar(card);
        } else if (t.matches('[data-curso-titulo], [data-curso-url]')) {
          const c = est.cursoNuevo.get(id) ?? { titulo: '', url: '' };
          c[t.matches('[data-curso-titulo]') ? 'titulo' : 'url'] = t.value;
          est.cursoNuevo.set(id, c);
          if (t.getAttribute('aria-invalid')) setFieldError(t, null);
        }
      });

      // Enter en los campos del curso lo agrega, como en un formulario.
      zona.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || !e.target.matches?.('[data-curso-titulo], [data-curso-url]')) return;
        e.preventDefault();
        agregarCurso(e.target.closest('[data-prioridad]'));
      });

      // `toggle` no burbujea: se escucha en captura.
      zona.addEventListener('toggle', (e) => {
        const d = e.target;
        if (d.matches?.('details[data-candidatas]')) est.abiertos.set(d.dataset.candidatas, d.open);
      }, true);

      zona.addEventListener('click', async (e) => {
        const b = e.target.closest('button');
        if (!b || b.disabled) return;
        if (b.matches('[data-imprimir]')) { window.print(); return; }
        const card = b.closest('[data-prioridad]');

        if (b.dataset.agregar) {
          const sid = b.dataset.agregar;
          const id = `nuevo-${sid}`;
          if (!est.borradores.some((x) => x.id === id)) {
            est.borradores.push({ id, nuevo: true, skill_id: sid, categoria: b.dataset.categoria,
              estado70: 'Sin empezar', estado20: 'Sin empezar', estado10: 'Sin empezar' });
          }
          repintar(`#${CSS.escape(`pri-${id}-p70`)}`);
          // Con la IA activa, la sugerencia se pide sola al agregar (si nunca se pidió).
          if (iaActiva() && !sugerenciaIA(p.id, sid)) pedirIA(id, { foco: false });
          return;
        }
        if (b.dataset.descartar) {
          const id = b.dataset.descartar;
          if (est.guardando.has(id)) return;
          const x = buscar(id);
          if (x && sucia(est, x)) {
            const ok = await confirmar({ titulo: 'Descartar esta prioridad', cuerpo: 'Se pierde lo que escribiste en ella.', aceptar: 'Descartar', peligro: true });
            if (!ok) return;
          }
          const i = est.borradores.findIndex((y) => y.id === id);
          if (i < 0) return;
          const { categoria } = est.borradores[i];
          est.borradores.splice(i, 1);
          ['cambios', 'cursoNuevo'].forEach((k) => est[k].delete(id));
          est.cursoAbierto.delete(id);
          repintar(focoCategoria(categoria));
          return;
        }
        if (b.dataset.cursoToggle !== undefined && card) {
          const id = card.dataset.prioridad;
          const abrir = b.getAttribute('aria-expanded') !== 'true';
          b.setAttribute('aria-expanded', String(abrir));
          card.querySelector('[data-curso-form]').hidden = !abrir;
          if (abrir) { est.cursoAbierto.add(id); card.querySelector('[data-curso-titulo]').focus(); } else est.cursoAbierto.delete(id);
          return;
        }
        if (b.dataset.curso && card) { agregarCurso(card); return; }
        if (b.dataset.ia !== undefined && card) { pedirIA(card.dataset.prioridad, { otra: b.dataset.ia === 'otra' }); return; }
        if (b.dataset.cursoIa !== undefined && card) {
          const id = card.dataset.prioridad;
          const x = buscar(id);
          const c = x ? sugerenciaIA(p.id, x.skill_id)?.cursos?.[Number(b.dataset.cursoIa)] : null;
          if (!x || !c || est.guardando.has(id)) return;
          const lista = cursosDe(est, x);
          if (lista.length >= MAX_CURSOS) { toast(`Caben hasta ${MAX_CURSOS} cursos por prioridad.`, 'error'); return; }
          cambio(id).cursos = [...lista, { titulo: c.titulo, url: buscarEnLinkedIn(c.busqueda || c.titulo) }];
          repintar(() => tarjetaDe(id)?.querySelector('[data-curso-ia]') ?? tarjetaDe(id)?.querySelector('[data-curso-toggle]'));
          return;
        }
        if (b.dataset.quitarCurso !== undefined && card) {
          const id = card.dataset.prioridad;
          const x = buscar(id);
          if (!x || est.guardando.has(id)) return;
          const i = Number(b.dataset.quitarCurso);
          cambio(id).cursos = cursosDe(est, x).filter((_, k) => k !== i);
          repintar(() => (est.cursoAbierto.has(id) ? porId(`ct-${id}`) : tarjetaDe(id)?.querySelector('[data-curso-toggle]')));
          return;
        }
        if (b.dataset.verMas) {
          const clave = b.dataset.verMas;
          const abrir = b.getAttribute('aria-expanded') !== 'true';
          b.setAttribute('aria-expanded', String(abrir));
          b.textContent = abrir ? 'Ver menos' : 'Ver más';
          porId(b.getAttribute('aria-controls'))?.classList.toggle('is-recortada', !abrir);
          if (abrir) est.expandido.add(clave); else est.expandido.delete(clave);
          return;
        }
        if (b.dataset.guardar && card) { await guardar(b, card); return; }
        if (b.dataset.borrar && card) {
          const id = b.dataset.borrar;
          if (est.guardando.has(id)) return;
          const x = buscar(id);
          const ok = await confirmar({
            titulo: 'Quitar esta prioridad del plan',
            cuerpo: 'Si ya empezó y se dejó de lado, mejor cancela sus acciones: así queda el registro de lo que se intentó.',
            aceptar: 'Quitar', peligro: true,
          });
          if (!ok) return;
          est.guardando.add(id);
          const soltar = congelar(card, b);
          try {
            await withBusy(b, () => borrarPrioridad(id), { label: 'Quitando…' });
            est.guardando.delete(id);
            ['cambios', 'cursoNuevo'].forEach((k) => est[k].delete(id));
            est.cursoAbierto.delete(id);
            toast('Prioridad quitada del plan.', 'success');
            repintar(focoCategoria(x?.categoria ?? card.closest('[data-cat]')?.dataset.cat ?? ''));
          } catch (err) {
            est.guardando.delete(id);
            if (tarjetaDe(id) === card) soltar(); else repintar();
            if (err?.codigo !== 'sesion') toast(err?.message ?? 'No se pudo quitar.', 'error');
          }
        }
      });

      zona.addEventListener('change', async (e) => {
        const sel = e.target.closest('[data-estado]');
        if (!sel) return;
        const id = sel.closest('[data-prioridad]').dataset.prioridad;
        if (id.startsWith('nuevo-')) return;
        const m = sel.dataset.estado;
        const clave = `${id}:${m}`;
        if (est.pendientes.has(clave)) return;
        const valor = sel.value;
        const antes = sel.dataset.antes;
        const selector = `[data-prioridad="${CSS.escape(id)}"] [data-estado="${m}"]`;
        const teniaFoco = document.activeElement === sel;
        est.pendientes.set(clave, valor);
        sel.disabled = true;
        sel.setAttribute('aria-busy', 'true');
        try {
          await estadoPrioridad(id, m, valor);
          est.pendientes.delete(clave);
          toast(`Estado: ${valor}.`, 'success');
          const enfocar = teniaFoco && (document.activeElement === document.body || !zona.contains(document.activeElement));
          repintar(enfocar ? selector : null);
        } catch (err) {
          est.pendientes.delete(clave);
          // Se vuelve a buscar: la zona pudo repintarse mientras esperaba.
          const s = zona.querySelector(selector);
          if (s) {
            s.value = antes;
            s.disabled = est.guardando.has(id);
            s.removeAttribute('aria-busy');
            s.focus();
          }
          if (err?.codigo !== 'sesion') toast(err?.message ?? 'No se pudo cambiar el estado.', 'error');
        }
      });
    },
  };
}

/* ------------------------------------------------------------------ piezas */

function seccionCategoria(c, pf, plan, { editable, lider, est, abrir, personaId }) {
  const habs = pf.habilidades.filter((h) => h.tipo === c.key);
  if (!habs.length) return '';
  const delPlan = plan.filter((x) => x.categoria === c.key);
  const nuevos = editable ? est.borradores.filter((x) => x.categoria === c.key) : [];
  // El contador dice lo guardado; los borradores solo ocupan cupo para no ofrecer de más.
  const guardadas = delPlan.filter(activa).length;
  const ocupadas = guardadas + nuevos.length;
  const usadas = new Set([...delPlan.filter(activa), ...nuevos].map((x) => x.skill_id));
  const idT = `t-cat-${c.key.replace(/\W/g, '')}`;
  const lista = editable && ocupadas < MAX_POR_CATEGORIA ? candidatas(habs, usadas, c.key, est, abrir) : '';
  return `
    <section class="section" aria-labelledby="${idT}" data-cat="${esc(c.key)}">
      <div class="section__head">
        <h2 class="section__title" id="${idT}" tabindex="-1">${esc(c.label)}</h2>
        ${guardadas < PLAN_MIN && editable
          ? `<span class="badge badge--warning">Falta al menos ${PLAN_MIN}</span>`
          : `<span class="badge ${guardadas >= MAX_POR_CATEGORIA ? 'badge--info' : 'badge--neutral'}">${guardadas} de ${MAX_POR_CATEGORIA} prioridades</span>`}
      </div>
      ${[...delPlan, ...nuevos].map((x) => tarjeta(x, pf, { editable, lider, est, personaId })).join('')
        || `<p class="section__note">${lider ? 'Sin prioridades en esta categoría.' : 'Tu plan no tiene prioridades en esta categoría.'}</p>`}
      ${lista}
    </section>`;
}

/** Las habilidades de la categoría, de la que más necesita a la que menos. */
function candidatas(habs, usadas, categoria, est, abrir) {
  const orden = (h) => (h.escalones ?? 0) * 10 + (h.promedio ?? 5);
  const lista = habs.filter((h) => !usadas.has(h.skill_id)).sort((a, b) => orden(a) - orden(b));
  if (!lista.length) return '';
  let abierta = est.abiertos.get(categoria);
  if (abierta === undefined) abierta = abrir.pendiente;
  abrir.pendiente = false;
  return `
    <details class="plan-vista__candidatas" data-candidatas="${esc(categoria)}"${abierta ? ' open' : ''}>
      <summary>${icon('chevronRight', { className: 'plan-vista__flecha' })} Agregar una prioridad</summary>
      <div class="table-wrap">
        <table class="table">
          <caption class="sr-only">Habilidades que se pueden agregar al plan, con su diagnóstico.</caption>
          <thead><tr><th scope="col">Habilidad</th><th scope="col">Nivel</th><th scope="col">Desempeño</th>
            <th scope="col">Diagnóstico</th><th scope="col"><span class="sr-only">Acción</span></th></tr></thead>
          <tbody>${lista.map((h) => `
            <tr class="table__row">
              <th scope="row" class="text-sm">${esc(h.nombre)}</th>
              <td class="text-sm">${esc(h.nivel_label ?? '—')} · pide ${esc(h.nivel_esperado_label ?? '—')}
                ${gapHtml(h.severidad, { esperado: h.nivel_esperado_label, escalones: h.escalones }) || ''}</td>
              <td>${scoreHtml(h.promedio, { label: `Desempeño en ${h.nombre}` })}</td>
              <td class="text-sm">${h.diagnostico ? `<b>${esc(h.diagnostico.titulo)}</b>` : '—'}</td>
              <td class="table__cell--tight"><button type="button" class="btn btn--secondary btn--sm"
                  data-agregar="${esc(h.skill_id)}" data-categoria="${esc(categoria)}">Agregar<span class="sr-only"> ${esc(h.nombre)}</span></button></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </details>`;
}

function tarjeta(x, pf, { editable, lider, est, personaId }) {
  const h = pf.habilidades.find((y) => y.skill_id === x.skill_id) ?? { nombre: x.skill_id, niveles: {} };
  const sug = lider ? sugerenciaDeTarjeta(x, h, personaId) : null;
  const ia = lider ? sugerenciaIA(personaId, x.skill_id) : null;
  const cancelada = !x.nuevo && !activa(x);
  const ocupada = est.guardando.has(x.id);
  const idBase = `pri-${x.id}`;
  const ctx = { editable, lider, est, idBase, ocupada, skill: h.nombre, ia: sug?.ia ? ia : null };
  const sucio = editable && sucia(est, x);
  const desempeno = h.promedio !== null && h.promedio !== undefined ? ` · desempeño ${decimal(h.promedio)}` : '';
  return `
    <article class="card prioridad${cancelada ? ' card--sunken' : ''}" data-prioridad="${esc(x.id)}" data-skill="${esc(x.skill_id)}"
      ${sug ? `data-sug70="${esc(sug.s70)}" data-sug20="${esc(sug.s20)}"` : ''} aria-labelledby="${esc(idBase)}-t">
      <header class="prioridad__cabeza">
        <h3 id="${esc(idBase)}-t" tabindex="-1">${esc(h.nombre)}</h3>
        <p class="text-sm text-muted">Hoy ${esc(h.nivel_label ?? '—')}, el cargo pide ${esc(h.nivel_esperado_label ?? '—')}${desempeno}${
          lider && h.diagnostico ? ` · <b>${esc(h.diagnostico.titulo)}</b>` : ''}${cancelada ? ' · <span class="badge badge--neutral">Cancelada</span>' : ''}</p>
        ${lider && h.diagnostico ? `<p class="text-sm">${esc(h.diagnostico.texto)}</p>` : ''}
        ${editable && iaActiva() ? botonIA(ia, { ocupada, pidiendo: est.pidiendo.has(x.skill_id), conTexto: Boolean(sug?.ia) }) : ''}
      </header>
      <div class="prioridad__acciones">
        ${METODOS.map(({ m, titulo, nombre, ayuda }) => `
          <div class="prioridad__accion">
            <h4>${titulo}</h4>
            <p class="text-xs text-muted">${ayuda}</p>
            ${m === '10' ? bloqueCursos(x, h, ctx) : `${bloqueSugerencia(x, m, sug, ctx)}${bloquePropuesta(x, m, ctx)}`}
            ${selectorEstado(x, m, nombre, ctx)}
          </div>`).join('')}
      </div>
      ${editable ? `
        <div class="btn-group prioridad__pie">
          <button type="button" class="btn ${x.nuevo || sucio ? 'btn--primary' : 'btn--secondary'} btn--sm" data-guardar="1"${ocupada ? ' disabled' : ''}>${x.nuevo ? 'Guardar prioridad' : 'Guardar cambios'}</button>
          ${x.nuevo
            ? `<button type="button" class="btn btn--ghost btn--sm" data-descartar="${esc(x.id)}"${ocupada ? ' disabled' : ''}>Descartar</button>`
            : `<button type="button" class="btn btn--ghost btn--sm" data-borrar="${esc(x.id)}"${ocupada ? ' disabled' : ''}>Quitar del plan</button>`}
          <span class="prioridad__sucio" data-sucio${sucio ? '' : ' hidden'}>Cambios sin guardar</span>
        </div>` : ''}
    </article>`;
}

function bloqueSugerencia(x, m, sug, { est }) {
  if (!sug) return '<div></div>';
  const texto = sug[`s${m}`] ?? '';
  const clave = `${x.id}:${m}`;
  const larga = texto.length > SUGERENCIA_LARGA;
  const abierta = est.expandido.has(clave);
  const pid = `sug-${x.id}-${m}`;
  return `
    <div class="prioridad__sugerencia">
      <p class="label-micro">${sug.ia ? 'Sugerencia de la IA' : 'Sugerencia'}</p>
      <p class="text-sm prioridad__sugerencia-texto${larga && !abierta ? ' is-recortada' : ''}" id="${esc(pid)}">${esc(texto)}</p>
      ${larga ? `<button type="button" class="btn btn--ghost btn--sm prioridad__ver-mas" data-ver-mas="${esc(clave)}"
        aria-expanded="${abierta}" aria-controls="${esc(pid)}">${abierta ? 'Ver menos' : 'Ver más'}</button>` : ''}
    </div>`;
}

function bloquePropuesta(x, m, { editable, est, idBase, ocupada }) {
  const valor = propuestaDe(est, x, m);
  if (!editable) return `<p class="prioridad__propuesta">${valor ? esc(valor) : '<span class="text-muted">Sin propuesta.</span>'}</p>`;
  const id = `${idBase}-p${m}`;
  return `
    <div class="field prioridad__campo">
      <label class="field__label" for="${esc(id)}">${PROPUESTA[m].label} <span class="field__required">(obligatoria)</span></label>
      <textarea class="textarea" id="${esc(id)}" name="propuesta${m}" rows="3" maxlength="4000" required aria-required="true"
        aria-describedby="${esc(id)}-ayuda"${ocupada ? ' disabled' : ''}>${esc(valor)}</textarea>
      <p class="field__hint" id="${esc(id)}-ayuda">${PROPUESTA[m].hint} No puede ser igual a la sugerencia.</p>
    </div>`;
}

function bloqueCursos(x, h, { editable, est, ocupada, ia }) {
  const cursos = cursosDe(est, x);
  const yaEsta = (c) => cursos.some((y) => y.titulo.trim().toLowerCase() === c.titulo.trim().toLowerCase());
  const propuestos = editable && ia ? (ia.cursos ?? []).filter((c) => !yaEsta(c)) : [];
  const lista = `
    <div class="prioridad__cursos-zona">
      ${propuestos.length ? `
        <div class="prioridad__cursos-ia">
          <p class="label-micro">Temas sugeridos por la IA</p>
          <ul class="prioridad__cursos">${propuestos.map((c) => `
            <li><a href="${esc(buscarEnLinkedIn(c.busqueda || c.titulo))}" target="_blank" rel="noopener noreferrer">${esc(c.titulo)}<span class="sr-only"> (buscar en LinkedIn Learning, se abre en otra pestaña)</span></a>
              <button type="button" class="btn btn--ghost btn--sm" data-curso-ia="${esc(ia.cursos.indexOf(c))}"${ocupada ? ' disabled' : ''}>Agregar<span class="sr-only"> ${esc(c.titulo)}</span></button></li>`).join('')}
          </ul>
        </div>` : ''}
      ${cursos.length
        ? `<ul class="prioridad__cursos">${cursos.map((c, i) => filaCurso(c, i, editable, ocupada)).join('')}</ul>`
        : '<p class="text-sm text-muted">Sin cursos todavía.</p>'}
      <a class="task-link" href="${esc(buscarEnLinkedIn(h.nombre))}" target="_blank" rel="noopener noreferrer">
        ${icon('search')} Buscar «${esc(h.nombre)}» en LinkedIn Learning<span class="sr-only"> (se abre en otra pestaña)</span></a>
    </div>`;
  if (!editable) return `${lista}<div></div>`;
  const abierto = est.cursoAbierto.has(x.id);
  const borrador = est.cursoNuevo.get(x.id) ?? { titulo: '', url: '' };
  const dis = ocupada ? ' disabled' : '';
  return `${lista}
    <div class="prioridad__curso">
      <button type="button" class="btn btn--secondary btn--sm" data-curso-toggle aria-expanded="${abierto}"
        aria-controls="${esc(`cf-${x.id}`)}"${dis}>Agregar curso</button>
      <div class="prioridad__curso-nuevo" id="${esc(`cf-${x.id}`)}" data-curso-form${abierto ? '' : ' hidden'}>
        <div class="field"><label class="field__label" for="${esc(`ct-${x.id}`)}">Nombre del curso</label>
          <input class="input" id="${esc(`ct-${x.id}`)}" data-curso-titulo maxlength="300" value="${esc(borrador.titulo)}"${dis}></div>
        <div class="field"><label class="field__label" for="${esc(`cu-${x.id}`)}">Enlace <span class="field__required">(opcional)</span></label>
          <input class="input" id="${esc(`cu-${x.id}`)}" data-curso-url type="url" inputmode="url" value="${esc(borrador.url)}"
            aria-describedby="${esc(`cu-${x.id}`)}-ayuda"${dis}>
          <p class="field__hint" id="${esc(`cu-${x.id}`)}-ayuda">De LinkedIn Learning: empieza por https://www.linkedin.com/learning/</p></div>
        <div class="btn-group"><button type="button" class="btn btn--secondary btn--sm" data-curso="1"${dis}>Agregar a la lista</button></div>
      </div>
    </div>`;
}

function filaCurso(c, i, editable, ocupada) {
  return `<li>
    ${c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(c.titulo)}<span class="sr-only"> (se abre en otra pestaña)</span></a>` : esc(c.titulo)}
    ${editable ? `<button type="button" class="btn btn--ghost btn--sm" data-quitar-curso="${i}" aria-label="Quitar ${esc(c.titulo)}"${ocupada ? ' disabled' : ''}>${icon('close')}</button>` : ''}
  </li>`;
}

function selectorEstado(x, m, nombre, { editable, lider, est, ocupada, skill }) {
  // Una prioridad sin guardar todavía no tiene estado que marcar.
  if (x.nuevo) return '<div></div>';
  const actual = x[`estado${m}`] ?? 'Sin empezar';
  const puede = editable || !lider;   // el líder con la ronda abierta, o la persona
  const id = `est-${x.id}-${m}`;
  const etiqueta = `<label class="field__label" for="${esc(id)}">Estado<span class="sr-only"> de ${nombre} en ${esc(skill)}</span></label>`;
  if (!puede) {
    return `<p class="prioridad__estado text-sm"><span class="text-muted">Estado<span class="sr-only"> de ${nombre}</span>:</span>
      <span class="badge badge--neutral">${esc(actual)}</span></p>`;
  }
  if (!lider && actual === 'Cancelado') {
    return `<div class="field prioridad__estado">${etiqueta}
      <select class="select select--sm" id="${esc(id)}" disabled><option>Cancelada por tu líder</option></select></div>`;
  }
  // La persona avanza su plan; cancelar es decisión del líder.
  const opciones = lider ? ESTADOS : ESTADOS.filter((e) => e !== 'Cancelado');
  const pendiente = est.pendientes.get(`${x.id}:${m}`);
  const elegido = pendiente ?? actual;
  const quieto = pendiente !== undefined || ocupada;
  return `
    <div class="field prioridad__estado">${etiqueta}
      <select class="select select--sm" id="${esc(id)}" data-estado="${m}" data-antes="${esc(actual)}"${quieto ? ' disabled' : ''}${pendiente !== undefined ? ' aria-busy="true"' : ''}>
        ${opciones.map((e) => `<option ${e === elegido ? 'selected' : ''}>${esc(e)}</option>`).join('')}
      </select>
    </div>`;
}

/**
 * La sugerencia de cada acción. Hoy sale del diagnóstico y de la descripción
 * del nivel siguiente del catálogo; con la IA conectada por n8n, esta función
 * es la que cambia.
 */
function sugerir(h) {
  const i = NIVEL_ORDEN.indexOf(h.nivel);
  const objetivo = h.escalones < 0 ? h.nivel_esperado : NIVEL_ORDEN[Math.min(3, Math.max(0, i + 1))];
  const meta = objetivo ? `Llegar a ${NIVEL_ES[objetivo]}: ${String(h.niveles?.[objetivo] ?? '').trim()}` : '';
  const clave = h.diagnostico?.clave ?? '';
  const s70 = {
    'debajo-bajo': `Un encargo acotado y acompañado donde tenga que aplicar «${h.nombre}» cada semana, con revisión del resultado.`,
    'debajo-bueno': `Un proyecto que le exija el conocimiento que le falta en «${h.nombre}», apoyado en la buena disposición que ya muestra.`,
    'igual-bajo': `Una responsabilidad concreta y visible en «${h.nombre}», con metas cortas, para que lo que sabe se vea en su trabajo.`,
    'igual-bueno': `Un reto del nivel siguiente en «${h.nombre}».`,
    'encima-bajo': `Un proyecto donde tenga que demostrar lo que sabe de «${h.nombre}» con un entregable concreto.`,
    'encima-bueno': `Liderar o enseñar «${h.nombre}» en el equipo: un camino posible de especialización.`,
  }[clave] ?? `Un proyecto o reto real en «${h.nombre}».`;
  const s20 = {
    'debajo-bajo': `Mentoría frecuente con alguien de nivel avanzado en «${h.nombre}», revisando casos reales.`,
    'debajo-bueno': `Mentoría con alguien experto en «${h.nombre}» para cerrar lo que le falta saber.`,
    'igual-bajo': 'Conversaciones de feedback con su líder para entender qué le impide aplicarlo.',
    'igual-bueno': `Acompañamiento de alguien que ya esté en el nivel siguiente de «${h.nombre}».`,
    'encima-bajo': 'Feedback cercano del líder sobre cómo se está viendo su trabajo.',
    'encima-bueno': `Que sea mentor o mentora de alguien del equipo en «${h.nombre}».`,
  }[clave] ?? `Mentoría o feedback sobre «${h.nombre}».`;
  return { s70: meta ? `${s70} ${meta}` : s70, s20 };
}

/**
 * Qué sugerencia muestra una tarjeta, para el líder:
 * - la de la IA, si ya hay texto (lista, o la anterior mientras se prepara
 *   otra) y es más nueva que lo guardado en la prioridad;
 * - si no, la guardada con la prioridad;
 * - si no hay ninguna, la de reglas.
 */
function sugerenciaDeTarjeta(x, h, personaId) {
  const ia = sugerenciaIA(personaId, x.skill_id);
  const conTexto = ia?.sugerencia70 && ia?.sugerencia20;
  const guardada = !x.nuevo && (x.sugerencia70 || x.sugerencia20);
  if (conTexto && (!guardada || (ia.ts_lista ?? 0) > (x.ts_editado ?? 0) || mismoTexto(x.sugerencia70, ia.sugerencia70))) {
    return { s70: ia.sugerencia70, s20: ia.sugerencia20, ia: true };
  }
  if (guardada) return { s70: x.sugerencia70, s20: x.sugerencia20 };
  return sugerir(h);
}

/** Botón para pedir (o volver a pedir) la sugerencia a la IA, con su estado. */
function botonIA(ia, { ocupada, pidiendo, conTexto }) {
  const enCurso = iaEnCurso(ia);
  const error = ia?.estado === 'error';
  const [texto, tipo] = pidiendo ? ['Pidiendo…', '']
    : enCurso ? ['En preparación', '']
      : !ia ? ['Pedir sugerencia a la IA', 'nueva']
        : ['Pedir otra sugerencia', 'otra'];
  const estado = pidiendo ? 'Dejando la solicitud a la IA…'
    : enCurso && conTexto ? 'La IA está preparando otra sugerencia. Mientras tanto ves la anterior.'
      : enCurso ? 'La IA está preparando la sugerencia: aparece aquí en unos minutos (de lunes a viernes, de 7 a 20 h). Mientras tanto ves una sugerencia básica, y puedes guardar sin esperarla.'
        : error ? `La IA no pudo sugerir esta vez${ia.error ? `: ${ia.error}` : '.'}`
          : ia?.estado === 'lista' ? 'Sugerencia de la IA lista: adáptala en la propuesta.' : '';
  const quieto = pidiendo || enCurso || ocupada;
  return `
    <div class="prioridad__ia">
      <button type="button" class="btn btn--secondary btn--sm" data-ia="${tipo}"${quieto ? ' disabled' : ''}${pidiendo || enCurso ? ' aria-busy="true"' : ''}>${texto}</button>
      <span class="text-sm ${error ? 'texto-peligro' : 'text-muted'}" role="status">${esc(estado)}</span>
    </div>`;
}
