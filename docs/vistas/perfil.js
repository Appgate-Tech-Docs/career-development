/* =========================================================================
   PERFIL — estado de una persona frente a su cargo
   =========================================================================
   Dos entradas al mismo cálculo (guia/MODELO-V6.md):

   #/mi-desarrollo   lo que ve la persona: sus niveles desde que el líder los
                     asigna; sus notas de desempeño (las de los tres, sin
                     comentarios) solo cuando el líder aprueba la evaluación.

   #/persona/:id     lo que ve su líder: los pasos de la evaluación con la
                     acción que toca ahora (niveles, par, notas, aprobar) y,
                     cuando los tres terminaron, todas las notas y comentarios.

   Nivel y desempeño son dos resultados distintos y se muestran por separado,
   lado a lado y con la misma tipografía, para que ninguno parezca el «real».
   ========================================================================= */

import {
  esc, icon, scoreHtml, gapHtml, totalConCumplimiento, avisosHtml,
  emptyState, sincronizarScrollables, toast, withBusy, confirmar,
  fmtNum, deHtml, interinoHtml,
} from '../lib/ui.js';
import {
  perfil, persona, cargo, avisosEquipo, CATEGORIAS, rolDeEvaluacion, describirPesos, evaluadoresIguales,
  matrizDeGrupo, EJE_MATRIZ, numeroCuadrante, planDe, ronda, estadoEvaluacion, categoriasSinPrioridad, modeloVigente, NIVEL_ES,
  reportesDirectos, esInterino, pasoDelLider, candidatosPar, elegirPar, aprobarEvaluacion, reabrirEvaluacion,
} from '../lib/almacen.js';
import { conceptoEs } from '../lib/modelo.js';
import {
  graficaMiradas, graficaContraEsperado, graficaMatriz, conectarGraficas,
} from '../lib/graficas.js';
import { resolver } from '../lib/ruteo.js';

import { CORREO_AYUDA } from '../config.js';

/* =========================================================================
   Mi desarrollo
   ========================================================================= */

export function vistaMiDesarrollo({ sesion }) {
  const pf = perfil(sesion.persona.id);
  if (!pf || !pf.cargo) return { html: sinCargo() };
  const yo = sesion.persona.id;
  const aprobada = Boolean(pf.estado?.aprobada);
  const abierta = Boolean(ronda()?.abierta);
  const auto = estadoEvaluacion(yo, 'Employee');
  const accionAuto = abierta && !aprobada
    ? `<a class="btn ${auto.estado === 'enviada' ? 'btn--secondary' : 'btn--primary'}" href="#/autoevaluacion">${
        auto.estado === 'enviada' ? 'Revisar mi autoevaluación'
          : auto.estado === 'borrador' ? 'Continuar mi autoevaluación' : 'Hacer mi autoevaluación'}</a>`
    : '';
  const cabecera = `
    <div class="page-header">
      <div class="page-header--acciones">
        <div>
          <h1 class="page-header__title">Mi desarrollo</h1>
          <p class="page-header__lede">${esc(pf.cargo.nombre)} · Dónde estás frente a tu cargo y
            cómo se está viendo tu desempeño.</p>
        </div>
        ${accionAuto ? `<div class="btn-group">${accionAuto}</div>` : ''}
      </div>
    </div>`;

  const espera = aprobada ? '' : `
    <div class="callout">${icon('info')}<span><span class="sr-only">Aviso: </span>
      ${avisoAutoevaluacion(auto, abierta)}
      Tus notas de desempeño aparecen aquí cuando tu líder revise las tres miradas y apruebe la evaluación.</span></div>`;

  if (!pf.niveladas && !aprobada) {
    return {
      html: `${cabecera}${espera}
        ${emptyState({
          title: 'Tu líder todavía no asignó tus niveles',
          body: 'El primer paso es que tu líder marque en qué nivel estás hoy en cada habilidad de tu cargo. Lo puede hacer contigo.',
          glyph: 'clipboard',
        })}`,
    };
  }

  return {
    html: `${cabecera}
      ${aprobada ? bloquePlan(yo) : espera}
      ${bloqueResultado(pf, { conDesempeno: aprobada })}
      ${bloquePrioridades(pf, { propio: true })}
      ${bloqueCategorias(pf)}
      ${aprobada ? `
        ${bloqueDesempeno(pf, { propio: true })}
        ${bloqueMiradas(pf, { titulo: 'Cómo te ve cada evaluador' })}
        ${tablaEvaluadores(pf)}` : tablaNiveles(pf)}
    `,
    montado(raiz) {
      conectarDetalles(raiz);
      conectarGraficas(raiz);
      sincronizarScrollables(raiz);
    },
  };
}

/* Lo que dice el aviso depende de si hay borrador y de si la ronda sigue
   abierta: «te falta» con la ronda cerrada pedía algo que ya no se puede hacer. */
function avisoAutoevaluacion(auto, abierta) {
  if (auto.estado === 'enviada') return 'Tu autoevaluación ya está enviada.';
  if (!abierta) return 'La ronda se cerró sin tu autoevaluación.';
  if (auto.estado === 'borrador') return 'Tu autoevaluación está a medias: termínala y envíala.';
  return 'Te falta tu autoevaluación.';
}

/* =========================================================================
   Tablero de una persona del equipo
   ========================================================================= */

export function vistaPersona({ sesion, params }) {
  const p = persona(params.id);
  if (!p) return { html: noExiste() };

  const rol = rolDeEvaluacion(sesion.persona.id, p.id);
  const esSuLider = rol === 'Leader';
  const propio = p.id === sesion.persona.id;
  const admin = sesion.persona.roles.includes('admin');
  if (!esSuLider && !propio && !admin) return { html: sinPermiso(p) };
  if (propio && !admin) return vistaMiDesarrollo({ sesion });

  const pf = perfil(p.id);
  const nombreCorto = p.nombre.split(' ')[0];
  const completa = Boolean(pf.estado?.completa);
  const aprobada = Boolean(pf.estado?.aprobada);
  // Las notas de los otros dos llegan cuando los tres terminaron; a la
  // administración, siempre.
  const verNotas = (completa || admin) && pf.evaluadas > 0;

  // Anterior y siguiente: recorrer los reportes sin volver al equipo cada vez.
  const companeros = esSuLider ? reportesDirectos(sesion.persona.id) : [];
  const i = companeros.findIndex((x) => x.id === p.id);
  const pager = companeros.length > 1 && i >= 0 ? `
    <nav class="pager" aria-label="Personas de tu equipo">
      ${i > 0 ? `<a class="task-link" href="#/persona/${esc(companeros[i - 1].id)}">${icon('chevronRight', { className: 'rotate-180' })}<span><span class="sr-only">Anterior: </span>${esc(companeros[i - 1].nombre)}</span></a>` : '<span></span>'}
      <span class="pager__pos">${i + 1} de ${companeros.length}</span>
      ${i < companeros.length - 1 ? `<a class="task-link pager__siguiente" href="#/persona/${esc(companeros[i + 1].id)}"><span><span class="sr-only">Siguiente: </span>${esc(companeros[i + 1].nombre)}</span>${icon('chevronRight')}</a>` : '<span></span>'}
    </nav>` : '';

  // Reabrir es de la administración, también cuando quien administra es el
  // líder de la persona: sin esto, quien tiene los dos roles no veía el botón.
  const reabrir = admin && aprobada ? `
    <div class="callout">${icon('lock')}<span>Evaluación aprobada. Si hay que corregirla, reábrela: vuelve a
      ser ciega y su líder puede cambiar niveles y notas.</span>
      <button type="button" class="btn btn--secondary btn--sm" data-reabrir>Reabrir evaluación</button></div>` : '';

  const html = `
    <div class="page-header">
      <a class="task-link volver" href="${esSuLider ? '#/equipo' : '#/organizacion'}">
        ${icon('chevronRight', { className: 'rotate-180' })} ${esSuLider ? 'Volver a Mi equipo' : 'Volver a la organización'}
      </a>
      <h1 class="page-header__title" tabindex="-1">${esc(p.nombre)}</h1>
      <p class="page-header__lede">${esc(cargo(p.cargo_id)?.nombre ?? '')} · ${esc(p.area)}${
        esInterino(p) ? ` · ${interinoHtml()}` : ''}</p>
      ${pager}
    </div>

    ${esSuLider ? bloqueProceso(p, pf) : ''}
    ${reabrir}
    ${verNotas ? avisosDe(pf) : ''}
    ${pf.niveladas || verNotas ? bloqueResultado(pf, { conDesempeno: verNotas }) : ''}
    ${pf.niveladas ? `
      ${bloquePrioridades(pf, { propio: false })}
      ${bloqueCategorias(pf)}` : ''}
    ${verNotas ? `
      ${bloqueDesempeno(pf, { propio: false })}
      ${bloqueMiradas(pf, { titulo: `Cómo ven a ${nombreCorto} sus evaluadores` })}
      ${bloqueMatriz(pf)}
      ${tablaEvaluadores(pf, { lider: esSuLider, ajeno: !esSuLider, comentarios: true })}` : pf.niveladas ? tablaNiveles(pf) : ''}
    ${!pf.niveladas && !verNotas && !esSuLider ? emptyState({
      title: `Todavía no hay datos de ${nombreCorto} en esta ronda`,
      body: 'Su líder no ha asignado los niveles ni hay notas enviadas.',
      glyph: 'clipboard',
    }) : ''}
  `;

  return {
    html,
    montado(raiz) {
      conectarProceso(raiz, p);
      raiz.querySelector('[data-reabrir]')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        const ok = await confirmar({
          titulo: `Reabrir la evaluación de ${p.nombre}`,
          cuerpo: `${p.nombre.split(' ')[0]} deja de ver sus notas hasta que su líder la vuelva a aprobar. Queda en la auditoría.`,
          aceptar: 'Reabrir',
        });
        if (!ok) return;
        try {
          await withBusy(b, () => reabrirEvaluacion(p.id, 'Reabierta desde el perfil'), { label: 'Reabriendo…' });
          toast('Evaluación reabierta.', 'success');
          // El botón desaparece al repintar: el foco va a los pasos (o al
          // título) en lugar de caer en <body>.
          resolver({ conservar: true, enfocar: esSuLider ? '#t-proceso' : 'h1' });
        } catch (err) {
          if (err?.codigo !== 'sesion') toast(err?.message ?? 'No se pudo reabrir.', 'error');
        }
      });
      conectarDetalles(raiz);
      conectarGraficas(raiz);
      sincronizarScrollables(raiz);
    },
  };
}

/* =========================================================================
   Los pasos de la evaluación, mirados por el líder
   =========================================================================
   Una lista ordenada con el estado de cada paso y UNA acción principal: la del
   paso que toca. Lo demás se puede hacer, pero no compite por la atención.
   Aprobada la evaluación, la lista se pliega: ya no hay nada que hacer en ella
   y empujaba los resultados una pantalla hacia abajo.
   ========================================================================= */

function bloqueProceso(p, pf) {
  const { paso, pr } = pasoDelLider(p.id);
  const abierta = Boolean(ronda()?.abierta);
  const aprobada = Boolean(pr?.aprobada);
  const nombre = p.nombre.split(' ')[0];
  const nPlan = planDe(p.id).length;
  const titulo = `
    <div class="section__head">
      <h2 class="section__title" id="t-proceso" tabindex="-1">Evaluación de esta ronda</h2>
      ${aprobada ? '<span class="badge badge--success">Aprobada</span>' : ''}
    </div>`;

  if (aprobada) {
    const faltan = abierta ? categoriasSinPrioridad(p.id) : [];
    const completar = nPlan > 0 && faltan.length > 0;
    const accionPlan = nPlan || abierta
      ? `<a class="btn ${nPlan && !completar ? 'btn--secondary btn--sm' : 'btn--primary'}" href="#/plan/${esc(p.id)}">${
        completar ? 'Completar el plan' : nPlan ? 'Ver el plan' : 'Armar el plan'}</a>`
      : '';
    return `
      <section class="section" aria-labelledby="t-proceso">
        ${titulo}
        <div class="paso-resumen">
          <p class="paso-resumen__texto">
            <b>Evaluación aprobada.</b> ${esc(nombre)} ya ve sus notas (sin los comentarios).
            ${nPlan
              ? `Su plan 70/20/10 tiene ${nPlan === 1 ? 'una prioridad' : `${nPlan} prioridades`}.${completar
                ? ` Falta${faltan.length > 1 ? 'n' : ''} ${esc(faltan.map((c) => c.label).join(', '))}: cada categoría necesita al menos una.` : ''}`
              : abierta ? 'Falta armar su plan 70/20/10.' : 'No tiene plan y la ronda ya está cerrada.'}
          </p>
          ${accionPlan}
        </div>
        <details class="paso-detalle">
          <summary>Ver los pasos</summary>
          ${listaPasos(p, pf, { paso, pr, abierta: false, aprobada })}
        </details>
      </section>`;
  }

  return `
    <section class="section" aria-labelledby="t-proceso">
      ${titulo}
      ${!abierta ? '<p class="section__note">La ronda está cerrada: la evaluación ya no puede avanzar.</p>' : ''}
      ${listaPasos(p, pf, { paso, pr, abierta, aprobada })}
    </section>`;
}

function listaPasos(p, pf, { paso, pr, abierta, aprobada }) {
  const total = pf.habilidades.length;
  const nombre = p.nombre.split(' ')[0];
  const par = pr?.par_id ? candidatosPar().find((c) => c.id === pr.par_id) ?? persona(pr.par_id) : null;
  const nPlan = planDe(p.id).length;
  const faltanPlan = categoriasSinPrioridad(p.id);
  const editable = abierta && !aprobada;

  // Cada paso: texto, estado y acción en columnas alineadas entre filas. El
  // actual lleva aria-current y la etiqueta «Ahora»: el borde solo no se lee.
  const item = ({ n, titulo, actual, listo, texto, accion = '', extra = '' }) => `
    <li class="paso${actual ? ' paso--actual' : ''}"${actual ? ' aria-current="step"' : ''}>
      <div class="paso__texto">
        <span class="paso__titulo">${n}. ${titulo}${actual ? ' <span class="badge badge--info">Ahora</span>' : ''}</span>
        ${texto}
      </div>
      <span class="paso__estado">${listo
        ? '<span class="badge badge--success">Listo</span>'
        : '<span class="badge badge--neutral">Pendiente</span>'}</span>
      <div class="paso__accion">${accion}</div>
      ${extra}
    </li>`;
  // La acción del paso actual va en tamaño normal y primaria; las demás, chicas
  // y secundarias.
  const btn = (actual, href, texto) => `<a class="btn ${actual ? 'btn--primary' : 'btn--secondary btn--sm'}" href="${href}">${texto}</a>`;

  const notas = [
    ['Employee', `${esc(nombre)} (autoevaluación)`],
    ['Leader', 'Tú'],
    ['Peer', par ? `${esc(par.nombre)} (par)` : 'El par'],
  ].map(([r, quien]) => `<li>${quien}: ${deHtml(pr?.[r] ?? 0, total)}</li>`).join('');

  const enNivelar = editable && paso === 'nivelar';
  const enPar = editable && paso === 'par';
  const enCalificar = editable && paso === 'calificar';
  const enNotas = editable && (paso === 'calificar' || paso === 'esperando');
  const enAprobar = editable && paso === 'aprobar';
  const parUi = editable ? formularioPar(p, pr, par, { actual: enPar }) : { accion: '', extra: '' };

  return `
    <ol class="pasos" role="list">
      ${item({
        n: 1, titulo: 'Niveles', actual: enNivelar, listo: pf.niveladas === total,
        texto: `<span class="text-sm text-muted">En qué nivel está hoy en cada habilidad: ${deHtml(pf.niveladas, total)}.</span>`,
        accion: editable ? btn(enNivelar, `#/nivelar/${esc(p.id)}`, pf.niveladas ? 'Revisar niveles' : 'Asignar niveles') : '',
      })}
      ${item({
        n: 2, titulo: 'Par', actual: enPar, listo: Boolean(par),
        texto: `<span class="text-sm text-muted">${par ? `Evalúa ${esc(par.nombre)}.` : 'Alguien que trabaje con esta persona y pueda calificar su desempeño.'}</span>`,
        accion: parUi.accion, extra: parUi.extra,
      })}
      ${item({
        n: 3, titulo: 'Notas de 1 a 5', actual: enNotas, listo: Boolean(pr?.completa),
        texto: `<ul class="paso__lista text-sm">${notas}</ul>
          ${!pr?.completa ? '<span class="text-xs text-muted">No ves las notas de los otros dos hasta que los tres terminen.</span>' : ''}`,
        accion: editable ? btn(enCalificar, `#/evaluar/${esc(p.id)}`, (pr?.Leader ?? 0) >= total ? 'Revisar mis notas' : 'Calificar') : '',
      })}
      ${item({
        n: 4, titulo: 'Revisar y aprobar', actual: enAprobar, listo: aprobada,
        texto: `<span class="text-sm text-muted">${aprobada
          ? `${esc(nombre)} ya ve sus notas (sin los comentarios).`
          : `Al aprobar, ${esc(nombre)} ve sus notas y ya nadie puede cambiarlas.`}</span>`,
        accion: enAprobar ? '<button type="button" class="btn btn--primary" data-aprobar>Aprobar evaluación</button>' : '',
      })}
      ${item({
        n: 5, titulo: 'Plan 70/20/10', actual: false, listo: nPlan > 0 && !faltanPlan.length,
        texto: `<span class="text-sm text-muted">${nPlan
          ? `${nPlan} ${nPlan === 1 ? 'prioridad' : 'prioridades'} en el plan.${faltanPlan.length ? ` Falta${faltanPlan.length > 1 ? 'n' : ''}: ${esc(faltanPlan.map((c) => c.label).join(', '))}.` : ''}`
          : 'Entre una y dos prioridades por categoría, con acciones de experiencia, mentoría y formación.'}</span>`,
        accion: pr?.completa ? btn(false, `#/plan/${esc(p.id)}`, nPlan ? 'Ver el plan' : 'Armar el plan') : '',
      })}
    </ol>`;
}

/**
 * El par. Sin par elegido, el formulario está a la vista (y su botón es el
 * primario si es el paso que toca). Con par, solo «Cambiar»: el selector
 * aparece cuando se pide, para no ofrecer un cambio que casi nunca hace falta.
 */
function formularioPar(p, pr, par, { actual }) {
  const lider = p.lider_id;
  const guardado = pr?.par_id ?? '';
  const idForm = `par-form-${esc(p.id)}`;
  const opciones = candidatosPar()
    .filter((c) => c.id !== p.id && c.id !== lider)
    .sort((a, b) => (a.area === p.area ? 0 : 1) - (b.area === p.area ? 0 : 1) || a.nombre.localeCompare(b.nombre, 'es'));
  const form = `
    <form class="paso__par" id="${idForm}" data-par${guardado ? ' hidden' : ''}>
      <label class="sr-only" for="par-${esc(p.id)}">Par de ${esc(p.nombre)}</label>
      <select class="select select--sm" id="par-${esc(p.id)}" required>
        <option value="">Elige a una persona</option>
        ${opciones.map((c) => `<option value="${esc(c.id)}" ${guardado === c.id ? 'selected' : ''}>${esc(c.nombre)} · ${esc(c.area)}</option>`).join('')}
      </select>
      <button type="submit" class="btn ${actual ? 'btn--primary' : 'btn--secondary btn--sm'}" disabled>${guardado ? 'Guardar el cambio' : 'Elegir'}</button>
      ${guardado ? '<button type="button" class="btn btn--ghost btn--sm" data-par-cancelar>Cancelar</button>' : ''}
    </form>`;
  return {
    accion: guardado
      ? `<button type="button" class="btn btn--secondary btn--sm" data-par-cambiar aria-expanded="false" aria-controls="${idForm}">Cambiar<span class="sr-only"> el par (hoy evalúa ${esc(par?.nombre ?? '')})</span></button>`
      : '',
    extra: form,
  };
}

/* ------------------------------------- aviso al salir sin pulsar «Elegir» */

// Quien escoge a alguien en la lista y no pulsa «Elegir» cree que ya quedó:
// no se guardó nada. Al salir de la pantalla se le recuerda. Mismo patrón que
// el plan (vistas/plan.js): los enlaces internos se frenan en la captura,
// antes de que cambie el hash; recargar o cerrar usa el aviso del navegador.
let parPendiente = null;   // { form, sel, enviar, guardado, hash } del perfil montado
let guardiaParInstalada = false;

/** Nombre de la persona escogida y no guardada, o null si no hay nada pendiente. */
function eleccionSinGuardar() {
  const v = parPendiente;
  if (!v?.form.isConnected || v.form.hidden) return null;
  const { sel } = v;
  if (!sel.value || sel.value === v.guardado()) return null;
  return sel.selectedOptions[0]?.textContent.split(' · ')[0] ?? '';
}

function instalarGuardiaPar() {
  if (guardiaParInstalada) return;
  guardiaParInstalada = true;
  document.addEventListener('click', async (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.('a[href^="#/"]');
    if (!a || a.target === '_blank') return;
    const destino = a.getAttribute('href');
    const nombre = eleccionSinGuardar();
    if (nombre === null || destino === parPendiente.hash) return;
    e.preventDefault();
    e.stopPropagation();
    const v = parPendiente;
    const cambio = Boolean(v.guardado());
    const salir = await confirmar({
      titulo: cambio ? 'No guardaste el cambio de par' : 'No elegiste el par todavía',
      cuerpo: `Seleccionaste a ${nombre}, pero falta pulsar «${cambio ? 'Guardar el cambio' : 'Elegir'}». Si sales ahora, no se guarda.`,
      aceptar: 'Salir sin guardar', cancelar: 'Volver al par', peligro: true,
    });
    if (salir) {
      parPendiente = null;
      location.hash = destino;
      return;
    }
    // De vuelta en el paso del par, con el foco en el botón que falta pulsar.
    if (v.form.isConnected) {
      v.form.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      v.enviar.focus({ preventScroll: true });
    }
  }, true);
  window.addEventListener('beforeunload', (e) => {
    if (eleccionSinGuardar() !== null) { e.preventDefault(); e.returnValue = ''; }
  });
}

function conectarProceso(raiz, p) {
  // Después de guardar, la pantalla se repinta en el mismo lugar con el foco en
  // el título de los pasos: antes saltaba al inicio de la página.
  const repintar = () => resolver({ conservar: true, enfocar: '#t-proceso' });

  const form = raiz.querySelector('[data-par]');
  if (form) {
    const sel = form.querySelector('select');
    const enviar = form.querySelector('[type="submit"]');
    const cambiar = raiz.querySelector('[data-par-cambiar]');
    const cancelar = form.querySelector('[data-par-cancelar]');
    const guardado = () => pasoDelLider(p.id).pr?.par_id ?? '';
    // Guardar solo tiene sentido si la elección es otra.
    const sincronizar = () => { enviar.disabled = !sel.value || sel.value === guardado(); };
    const revertir = () => { sel.value = guardado(); sincronizar(); };
    const mostrar = (si) => {
      form.hidden = !si;
      cambiar?.setAttribute('aria-expanded', String(si));
    };
    sel.addEventListener('change', sincronizar);
    sincronizar();
    parPendiente = { form, sel, enviar, guardado, hash: `#/persona/${p.id}` };
    instalarGuardiaPar();

    cambiar?.addEventListener('click', () => {
      const abrir = form.hidden;
      mostrar(abrir);
      if (abrir) sel.focus(); else revertir();
    });
    cancelar?.addEventListener('click', () => {
      revertir();
      mostrar(false);
      cambiar?.focus();
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nuevo = sel.value;
      const actual = guardado();
      if (!nuevo || nuevo === actual) return;
      if (actual) {
        const ok = await confirmar({
          titulo: 'Cambiar el par',
          cuerpo: 'Lo que haya calificado el par anterior deja de contar. La administración puede recuperarlo si hace falta.',
          aceptar: 'Cambiar el par',
        });
        if (!ok) { revertir(); return; }
      }
      const elegido = sel.selectedOptions[0].textContent.split(' · ')[0];
      try {
        await withBusy(enviar, () => elegirPar(p.id, nuevo), { label: 'Guardando…' });
        toast(`Listo: ${elegido} evaluará a ${p.nombre.split(' ')[0]}.`, 'success');
        repintar();
      } catch (err) {
        revertir();
        if (err?.codigo !== 'sesion') toast(err?.message ?? 'No se pudo guardar el par.', 'error');
      }
    });
  }

  raiz.querySelector('[data-aprobar]')?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    const ok = await confirmar({
      titulo: `Aprobar la evaluación de ${p.nombre}`,
      cuerpo: `${p.nombre.split(' ')[0]} verá sus notas y las de su líder y su par, sin los comentarios. Después ya no se pueden cambiar.`,
      aceptar: 'Aprobar',
    });
    if (!ok) return;
    try {
      await withBusy(b, () => aprobarEvaluacion(p.id), { label: 'Aprobando…' });
      toast('Evaluación aprobada. El siguiente paso es el plan.', 'success');
      repintar();
    } catch (err) {
      if (err?.codigo !== 'sesion') toast(err?.message ?? 'No se pudo aprobar.', 'error');
    }
  });
}

/* =========================================================================
   Piezas compartidas
   ========================================================================= */

/* Nivel y desempeño, lado a lado y con la misma tipografía. Son dos
   resultados que no se mezclan: uno dice dónde está la persona frente al cargo
   (de 40 a 100) y el otro cómo está aplicando lo que sabe (de 1 a 5). En los
   dos se lee primero el nivel o el concepto, y el número va chico. */
function bloqueResultado(pf, { conDesempeno }) {
  const desempeno = conDesempeno && pf.desempeno !== null && pf.desempeno !== undefined;
  return `
    <section class="section" aria-labelledby="t-estado">
      <div class="section__head">
        <h2 class="section__title" id="t-estado">${desempeno ? 'Nivel y desempeño' : 'Nivel frente al cargo'}</h2>
      </div>
      <div class="graficas-par">
        <div class="card">
          ${desempeno ? '<h3 class="card__title">Nivel frente al cargo</h3>' : ''}
          ${totalConCumplimiento({
            total: pf.perfil_total,
            nivel: pf.nivel_es,
            nivelClave: pf.nivel,
            requerido: pf.requerido_total,
            nivelRequerido: pf.nivel_requerido_es,
            nivelRequeridoClave: pf.nivel_requerido,
            bandas: modeloVigente().bandas_total ?? [],
            nombres: NIVEL_ES,
            cumplimiento: pf.cumplimiento,
            margen: pf.margen_banda,
            vecina: pf.banda_vecina,
            evaluadas: pf.niveladas,
            sinEvaluar: pf.habilidades.length - pf.niveladas,
          })}
        </div>
        ${desempeno ? `
        <div class="card">
          <h3 class="card__title">Desempeño</h3>
          <div class="score-total">
            <div class="score-total__cifra">
              <span class="score-total__nivel">${esc(conceptoEs(pf.desempeno) ?? fmtNum(pf.desempeno))}</span>
            </div>
            <p class="score-total__detalle">Nota <b class="numeric">${esc(fmtNum(pf.desempeno))}</b> de 5</p>
            <p class="score-total__cumple">Promedio de las notas de los tres evaluadores${evaluadoresIguales() ? '' : ', cada uno con su peso'}, con
              ${esc(describirPesos())}.</p>
          </div>
        </div>` : ''}
      </div>
    </section>`;
}

/* El desempeño (1 a 5) por categoría. El total va arriba, junto al nivel. */
function bloqueDesempeno(pf, { propio }) {
  if (pf.desempeno === null) return '';
  const cat = CATEGORIAS.filter((c) => pf.promedio_por_categoria[c.key] !== undefined);
  if (!cat.length) return '';
  return `
    <section class="section" aria-labelledby="t-desempeno">
      <div class="section__head"><h2 class="section__title" id="t-desempeno">Desempeño por categoría</h2></div>
      <div class="card">
        <p class="text-sm text-muted">${propio ? 'Tu' : 'Su'} nota de 1 a 5 en cada categoría: promedio de los
          tres evaluadores.</p>
        <dl class="dl-rows">
          ${cat.map((c) => `<div class="dl-row"><dt class="dl-row__term">${esc(c.label)}</dt>
            <dd class="dl-row__values">${scoreHtml(pf.promedio_por_categoria[c.key], { label: `Desempeño en ${c.label}` })}</dd></div>`).join('')}
        </dl>
      </div>
    </section>`;
}

/* Antes de las notas: solo los niveles, frente a lo que pide el cargo. */
function tablaNiveles(pf) {
  const filas = pf.habilidades.filter((h) => h.nivel);
  if (!filas.length) return '';
  return `
    <section class="section" aria-labelledby="t-niveles">
      <div class="section__head"><h2 class="section__title" id="t-niveles">Niveles por habilidad</h2></div>
      <div class="table-wrap table-wrap--sticky">
        <table class="table">
          <caption class="sr-only">Cada habilidad con el nivel asignado, el que pide el cargo y la brecha.</caption>
          <thead><tr>
            <th scope="col">Habilidad</th><th scope="col">Categoría</th>
            <th scope="col">Hoy</th><th scope="col">El cargo pide</th><th scope="col">Brecha</th>
          </tr></thead>
          <tbody>${filas.map((h) => `
            <tr class="table__row">
              <th scope="row" class="table__rowhead">${esc(h.nombre)}</th>
              <td class="text-sm">${esc(etiquetaTipo(h.tipo))}</td>
              <td class="text-sm">${esc(h.nivel_label ?? '—')}</td>
              <td class="text-sm">${esc(h.nivel_esperado_label ?? '—')}</td>
              <td>${gapHtml(h.severidad, { esperado: h.nivel_esperado_label, escalones: h.escalones }) || '<span class="text-sm text-muted">—</span>'}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </section>`;
}

function avisosDe(pf, { propio = false } = {}) {
  // Sin el aviso de umbral: el bloque del puntaje, justo abajo, ya dice que el
  // nivel está en el borde. Repetido, era la misma advertencia dos veces en
  // doscientos píxeles. En el tablero del equipo sí va, porque ahí no está el
  // bloque de puntaje de cada persona.
  const avisos = avisosEquipo([pf]).filter((a) => a.tipo !== 'umbral');
  if (!avisos.length) return '';
  return `
    <section class="section" aria-labelledby="t-avisos">
      <div class="section__head">
        <h2 class="section__title" id="t-avisos">${propio ? 'Tu resultado todavía es parcial' : 'Antes de leer los números'}</h2>
      </div>
      ${avisosHtml(avisos)}
    </section>`;
}

/* Las tres cifras por categoría pasaron a ser una gráfica con la marca de lo
   que el cargo espera: la cifra sola no respondía si está donde debería. */
function bloqueCategorias(pf) {
  const g = graficaContraEsperado(pf.perfil_por_categoria, pf.esperado_por_categoria, { etiquetadoPor: 't-cat' });
  if (!g) return '';
  return `
    <section class="section" aria-labelledby="t-cat">
      <div class="section__head">
        <h2 class="section__title" id="t-cat">Nivel por categoría frente al cargo</h2>
      </div>
      ${g}
    </section>`;
}

function bloqueMiradas(pf, { titulo }) {
  const g = graficaMiradas(pf.miradas_por_categoria, { titulo, etiquetadoPor: 't-miradas' });
  if (!g) return '';
  return `
    <section class="section" aria-labelledby="t-miradas">
      <div class="section__head"><h2 class="section__title" id="t-miradas">${esc(titulo)}</h2></div>
      ${g}
    </section>`;
}

/* Matriz de talento de una persona: su cuadrante marcado, y debajo qué
   significa y qué recomienda el instrumento. */
function bloqueMatriz(pf) {
  if (!pf.matriz) return '';
  const m = pf.matriz;
  const grupo = matrizDeGrupo([pf]);
  return `
    <section class="section" aria-labelledby="t-matriz">
      <div class="section__head">
        <h2 class="section__title" id="t-matriz">Matriz de talento</h2>
      </div>
      ${graficaMatriz(grupo, {
        resaltar: m.clave, id: 'g-matriz-persona',
        titulo: 'Ubicación en la matriz de talento', etiquetadoPor: 't-matriz',
      })}
      <div class="matriz-detalle">
        <span class="label-micro">Cuadrante ${numeroCuadrante(m.clave)}</span>
        <span class="matriz-detalle__etiqueta">${esc(m.etiqueta)}</span>
        <p class="text-sm">${esc(m.descripcion)}</p>
        <p class="text-sm"><strong>Recomendación:</strong> ${esc(m.recomendacion)}</p>
        <p class="text-xs text-muted">
          Desempeño ${fmtNum(m.desempeno)} (${esc(EJE_MATRIZ[m.x].toLowerCase())}) ·
          Potencial ${fmtNum(m.potencial)} (${esc(EJE_MATRIZ[m.y].toLowerCase())}), de 1 a 5${
          pf.cumplimiento ? ` · ${pf.cumplimiento.cumple} de ${pf.cumplimiento.total} habilidades en el nivel que su cargo espera` : ''}.
        </p>
      </div>
    </section>`;
}

function bloquePrioridades(pf, { propio }) {
  const lista = pf.prioridades;

  // Sin brechas pero con habilidades sin evaluar no es «todo en nivel».
  if (!lista.length && pf.sin_evaluar) {
    return `
      <section class="section" aria-labelledby="t-prio">
        <div class="section__head"><h2 class="section__title" id="t-prio">Brechas</h2></div>
        <p class="section__note">
          Ninguna de las habilidades evaluadas está por debajo de lo esperado, pero faltan
          ${pf.sin_evaluar} por evaluar: las brechas pueden cambiar cuando lleguen.
        </p>
      </section>`;
  }

  if (!lista.length) {
    return `
      <section class="section" aria-labelledby="t-prio">
        <div class="section__head">
          <h2 class="section__title" id="t-prio">Brechas</h2>
        </div>
        ${emptyState({
          title: propio
            ? 'Estás en el nivel esperado en todas tus habilidades'
            : 'No hay brechas frente al nivel esperado del cargo',
          body: 'No hay nada por cerrar en esta ronda. El siguiente paso no es remediar, '
              + 'es crecer: subir de nivel en algo concreto o asumir habilidades de un cargo posterior.',
          glyph: 'check',
        })}
      </section>`;
  }

  return `
    <section class="section" aria-labelledby="t-prio">
      <div class="section__head">
        <h2 class="section__title" id="t-prio">
          Brechas <span class="badge badge--neutral">${lista.length}</span>
        </h2>
      </div>
      <p class="section__note">
        Habilidades por debajo del nivel que el cargo espera, de la más profunda a
        la más leve. Entre brechas iguales va primero la categoría que más pesa.
      </p>
      ${filasBrechas(lista.slice(0, VISIBLES))}
      ${lista.length > VISIBLES ? `
        <details class="brechas__resto">
          <summary>Ver las otras ${lista.length - VISIBLES} brechas</summary>
          ${filasBrechas(lista.slice(VISIBLES))}
        </details>` : ''}
    </section>`;
}

// Las primeras brechas a la vista; el resto, a un clic. Con quince filas
// abiertas, las gráficas quedaban varias pantallas más abajo.
const VISIBLES = 6;

function filasBrechas(lista) {
  return `
      <div class="dl-rows dl-rows--brechas">
        ${lista.map((h) => `
          <div class="dl-row">
            <span class="dl-row__term">
              <b>${esc(h.nombre)}</b>
              <span class="text-sm text-muted linea-aparte">${esc(etiquetaTipo(h.tipo))}</span>
            </span>
            <span class="dl-row__values">
              ${gapHtml(h.severidad, { esperado: h.nivel_esperado_label, escalones: h.escalones })}
              <span class="text-sm">
                Hoy <b>${esc(h.nivel_label ?? '—')}</b>, el cargo espera <b>${esc(h.nivel_esperado_label)}</b>
              </span>
              ${h.promedio !== null ? scoreHtml(h.promedio, { label: `Desempeño en ${h.nombre}` }) : ''}
            </span>
          </div>`).join('')}
      </div>`;
}

function tablaEvaluadores(pf, { lider = false, ajeno = false, comentarios = false } = {}) {
  const filas = pf.habilidades;
  if (!filas.length) return '';

  return `
    <section class="section" aria-labelledby="t-detalle">
      <div class="section__head">
        <h2 class="section__title" id="t-detalle">Habilidad por habilidad</h2>
      </div>
      <p class="section__note">Notas de desempeño de 1 a 5. ${evaluadoresIguales() ? 'Los tres evaluadores pesan lo mismo.' : 'Cada evaluador tiene su propio peso.'}</p>
      <div class="table-wrap table-wrap--sticky">
        <table class="table">
          <caption class="sr-only">
            Cada habilidad del cargo con la nota de cada evaluador, de 1 a 5, el
            promedio, el nivel de hoy, el esperado y la brecha.
          </caption>
          <colgroup span="2"></colgroup>
          <colgroup span="4"></colgroup>
          <colgroup span="3"></colgroup>
          <thead>
            <tr>
              <th scope="col" rowspan="2">Habilidad</th>
              <th scope="col" rowspan="2">Categoría</th>
              <th scope="colgroup" colspan="4">Desempeño, de 1 a 5</th>
              <th scope="colgroup" colspan="3">Nivel</th>
            </tr>
            <tr>
              <th scope="col" class="table__cell--numeric">${lider || ajeno ? 'Autoevaluación' : 'Tú'}</th>
              <th scope="col" class="table__cell--numeric">${lider ? 'Tú (líder)' : 'Líder'}</th>
              <th scope="col" class="table__cell--numeric">Par</th>
              <th scope="col">Promedio</th>
              <th scope="col">Hoy</th>
              <th scope="col">Esperado</th>
              <th scope="col">Brecha</th>
            </tr>
          </thead>
          <tbody>
            ${filas.map((h, i) => filaHabilidad(h, i, { comentarios, lider })).join('')}
          </tbody>
        </table>
      </div>
    </section>`;
}

function filaHabilidad(h, i, { comentarios = false, lider = false } = {}) {
  const id = `nivel-${i}`;
  const coms = comentarios ? Object.entries(h.comentarios ?? {}) : [];
  const tieneDetalle = Boolean(h.nivel_descripcion) || coms.length > 0;
  const quien = { employee: lider ? 'Autoevaluación' : 'La persona', leader: lider ? 'Tú (líder)' : 'Líder', peer: 'Par' };

  return `
    <tr class="table__row">
      <th scope="row" class="table__rowhead">
        <div>${esc(h.nombre)}</div>
        <div class="insignias">
          ${!h.completo && h.evaluadores_faltantes.length
            ? '<span class="badge badge--warning">Parcial</span>' : ''}
          ${tieneDetalle ? `
            <button type="button" class="btn btn--ghost btn--sm"
                    aria-expanded="false" aria-controls="${id}">${coms.length
                      ? `${icon('message', { size: 14 })} Comentarios (${coms.length})` : `Qué es «${esc(h.nivel_label)}»`}<span class="sr-only"> en ${esc(h.nombre)}</span></button>` : ''}
        </div>
      </th>
      <td class="text-sm">${esc(etiquetaTipo(h.tipo))}</td>
      <td data-numeric class="table__cell--numeric">${fmtNum(h.puntajes.employee)}</td>
      <td data-numeric class="table__cell--numeric">${fmtNum(h.puntajes.leader)}</td>
      <td data-numeric class="table__cell--numeric">${fmtNum(h.puntajes.peer)}</td>
      <td>${scoreHtml(h.promedio, { label: `Desempeño en ${h.nombre}` })}</td>
      <td class="text-sm">${esc(h.nivel_label ?? '—')}</td>
      <td class="text-sm">${esc(h.nivel_esperado_label ?? '—')}</td>
      <td>${gapHtml(h.severidad, { esperado: h.nivel_esperado_label, escalones: h.escalones })
            || '<span class="text-sm text-muted">—</span>'}</td>
    </tr>
    ${tieneDetalle ? `
      <tr class="table__detail" id="${id}" hidden>
        <td colspan="9">
          <div class="table__detail__inner">
            ${coms.map(([r, t]) => `
              <p><span class="label-micro">${esc(quien[r] ?? r)}</span>
                <span class="text-sm">· nota <b class="numeric">${fmtNum(h.puntajes[r])}</b></span></p>
              <p class="text-sm detalle-nivel">${esc(t)}</p>`).join('')}
            ${h.nivel_descripcion ? `
              <p><span class="label-micro">Nivel</span> <span class="text-sm">${esc(h.nivel_label)}</span></p>
              <p class="text-sm detalle-nivel">${esc(h.nivel_descripcion)}</p>` : ''}
          </div>
        </td>
      </tr>` : ''}`;
}

/* ------------------------------------------------------------------- plan */

function bloquePlan(personaId) {
  const n = planDe(personaId).length;
  return `
    <section class="section" aria-labelledby="t-plan">
      <div class="section__head">
        <h2 class="section__title" id="t-plan">Tu plan de desarrollo</h2>
        ${n ? `<a class="btn btn--primary btn--sm" href="#/plan/${esc(personaId)}">Ver mi plan</a>` : ''}
      </div>
      <p class="section__note">${n
        ? `Tienes ${n === 1 ? 'una prioridad' : `${n} prioridades`} en tu plan 70/20/10. Desde ahí marcas cómo vas.`
        : 'Tu líder todavía no armó tu plan. Lo hacen juntos después de esta evaluación.'}</p>
    </section>`;
}

/* ------------------------------------------------------------------ apoyo */

function conectarDetalles(raiz) {
  raiz.querySelectorAll('[aria-controls^="nivel-"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const destino = raiz.querySelector(`#${btn.getAttribute('aria-controls')}`);
      if (!destino) return;
      const abierto = btn.getAttribute('aria-expanded') === 'true';
      btn.setAttribute('aria-expanded', String(!abierto));
      destino.hidden = abierto;
    });
  });
}

const etiquetaTipo = (t) => (CATEGORIAS.find((c) => c.key === t)?.label ?? t ?? '');

const sinCargo = () => emptyState({
  title: 'Todavía no tienes cargo asignado',
  body: 'Sin cargo no hay nivel esperado con el que comparar. El área de Personas '
      + 'define los cargos en la matriz del instrumento.',
});

const noExiste = () => emptyState({
  title: 'Esa persona no existe',
  body: 'Puede que el enlace esté mal o que hayas cambiado de usuario. Vuelve al inicio.',
});

const sinPermiso = (p) => emptyState({
  title: `No puedes ver el perfil de ${p.nombre}`,
  body: 'Solo esa persona y su líder directo tienen acceso a este detalle. '
      + 'Si crees que deberías verlo, habla con el equipo de Personas (' + CORREO_AYUDA + ').',
  glyph: 'lock',
});
