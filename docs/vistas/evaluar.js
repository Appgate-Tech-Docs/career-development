/* =========================================================================
   EVALUAR — el formulario, una habilidad a la vez
   =========================================================================
   El rol NO se elige: se deduce de la relación entre quien está en sesión y la
   persona evaluada. Uno mismo es Employee, un reporte directo es Leader, un par
   asignado es Peer. Cualquier otra combinación no tiene permiso, igual que
   decide el servidor.

   El asistente es el mismo componente de las pantallas anteriores: borrador que
   sobrevive al cierre de la pestaña, grupo de radios real con navegación por
   flechas, y progreso que se actualiza al responder y no al avanzar. Lo único
   que cambia es a dónde va el envío.
   ========================================================================= */

import { esc, icon, emptyState, toast } from '../lib/ui.js';
import { startWizard } from '../lib/wizard.js';
import {
  persona, cargo, skill, rolDeEvaluacion, guardarEvaluacion, pendientes, ronda, abiertaPara,
  respuestasEnviadas, nivelacionDe, guardarNivelacion, progresoDe, notaConComentario,
} from '../lib/almacen.js';
import { ir } from '../lib/ruteo.js';

import { CORREO_AYUDA } from '../config.js';
const ORDEN_TIPO = ['Funcion', 'Hard Skill', 'Soft Skill'];

const TEXTO_ROL = {
  Employee: {
    titulo: 'Tu autoevaluación',
    lede: 'Califica de 1 a 5 cómo estás aplicando cada habilidad en tu trabajo. '
        + 'Nadie ve tus notas hasta que tu líder cierre la evaluación.',
    revision: 'Revisa tu autoevaluación',
  },
  Leader: {
    titulo: (n) => `Calificar a ${n}`,
    lede: 'Califica de 1 a 5 el desempeño que has observado. No verás las notas de la '
        + 'persona ni de su par hasta que los tres terminen.',
    revision: 'Revisa tus notas',
  },
  Peer: {
    titulo: (n) => `Evaluar a ${n} como par`,
    lede: 'Califica de 1 a 5 solo lo que has visto trabajando con esa persona. '
        + 'Tus comentarios solo los verá su líder. La persona verá las notas sin saber quién las puso.',
    revision: 'Revisa tus notas',
  },
};

/** Las preguntas de una persona: exactamente las habilidades de su cargo. */
export function preguntasDe(personaId) {
  const p = persona(personaId);
  const c = cargo(p?.cargo_id);
  if (!c) return [];

  return ORDEN_TIPO.flatMap((tipo) => c.habilidades
    .map((h) => ({ s: skill(h.skill_id), nivel_esperado: h.nivel_esperado }))
    .filter(({ s }) => s && s.tipo === tipo && s.activa !== false)
    .map(({ s, nivel_esperado }) => ({ ...s, nivel_esperado })));
}

/** Enlace de vuelta para las pantallas sin acceso: el perfil de la persona
 *  también estaría cerrado, así que se vuelve al inicio. */
function enlaceAlInicio() {
  return `<a class="task-link volver" href="#/">
      ${icon('chevronRight', { className: 'rotate-180' })} Volver al inicio</a>`;
}

export function vistaEvaluar({ sesion, params }) {
  const evaluado = persona(params.id);
  if (!evaluado) return { html: emptyState({ title: 'Esa persona no existe' }) };

  const rol = rolDeEvaluacion(sesion.persona.id, evaluado.id);
  if (!rol) {
    return {
      html: `
        <div class="page-header">
          ${enlaceAlInicio()}
          <h1 class="page-header__title">Sin acceso a esta evaluación</h1>
        </div>
        ${emptyState({
          title: `No te corresponde evaluar a ${evaluado.nombre}`,
          body: 'Solo evalúas a tus reportes directos y a los pares que te asignaron. '
              + 'Si crees que falta una asignación, habla con el equipo de Personas (' + CORREO_AYUDA + ').',
          glyph: 'lock',
        })}`,
    };
  }

  const preguntas = preguntasDe(evaluado.id);
  const texto = TEXTO_ROL[rol];

  const volver = rol === 'Leader'
    ? { href: `#/persona/${evaluado.id}`, texto: `Volver a ${evaluado.nombre}` }
    : rol === 'Employee' ? { href: '#/mi-desarrollo', texto: 'Volver a Mi desarrollo' }
      : { href: '#/', texto: 'Volver al inicio' };
  const enlaceVolver = `<a class="task-link volver" href="${esc(volver.href)}">
      ${icon('chevronRight', { className: 'rotate-180' })} ${esc(volver.texto)}</a>`;

  if (!abiertaPara(evaluado.id)) {
    return {
      html: `
        <div class="page-header">
          ${enlaceVolver}
          <h1 class="page-header__title">La ronda está cerrada</h1>
        </div>
        ${emptyState({
          title: 'Ya no se pueden enviar ni cambiar evaluaciones',
          body: 'Si necesitas corregir algo, habla con el equipo de Personas (' + CORREO_AYUDA + ').',
          glyph: 'lock',
        })}`,
    };
  }

  if (progresoDe(evaluado.id)?.aprobada) {
    return {
      html: `
        <div class="page-header">
          ${enlaceVolver}
          <h1 class="page-header__title">Esta evaluación ya está aprobada</h1>
        </div>
        ${emptyState({
          title: 'Ya no se puede cambiar',
          body: 'Si hay que corregir algo, la administración puede reabrirla (' + CORREO_AYUDA + ').',
          glyph: 'lock',
        })}`,
    };
  }

  // Abrir una evaluación ya enviada muestra lo que se envió.
  const enviadas = respuestasEnviadas(evaluado.id, rol);
  const iniciales = enviadas;
  const origen = enviadas ? 'enviada' : null;
  const titulo = typeof texto.titulo === 'function' ? texto.titulo(evaluado.nombre) : texto.titulo;

  return {
    html: `
      <div class="page-header wizard__cabecera">
        ${enlaceVolver}
        <h1 class="page-header__title">${esc(titulo)}</h1>
        <p class="page-header__lede">${esc(texto.lede)}</p>
        <p class="card__meta">
          ${esc(cargo(evaluado.cargo_id)?.nombre ?? '')} ·
          ${preguntas.length} ${preguntas.length === 1 ? 'habilidad' : 'habilidades'} ·
          Ronda ${esc(ronda()?.nombre ?? '')}
        </p>
      </div>

      <div class="wizard" id="asistente"></div>
    `,

    montado() {
      const w = startWizard({
        mountId: 'asistente',
        rolEvaluador: rol,
        tipoEvaluacion: rol === 'Peer' ? 'Interno' : null,
        evaluador: { id: sesion.persona.id, nombre: sesion.persona.nombre },
        evaluado,
        preguntas,
        reviewTitle: texto.revision,
        claveRonda: ronda()?.id ?? 'ronda',
        respuestasIniciales: iniciales,
        origenRespuestas: origen,
        modo: 'nota',
        notaConComentario: notaConComentario(),
        // El nivel asignado es la referencia de quien califica. El par no lo
        // recibe del servidor, así que para él no aparece.
        nivelesAsignados: rol === 'Peer' ? null : nivelacionDe(evaluado.id),
        // Si la evaluación ya estaba aprobada (el par no lo sabe de antemano) y
        // se descarta el borrador, no queda nada que hacer en esta pantalla.
        alDescartarBorrador: () => ir(volver.href),

        // El servidor decide el rol por la relación; lo que se manda acá es
        // solo quién es evaluado y qué se respondió.
        guardar: async (respuestas) => {
          const r = await guardarEvaluacion({ evaluadoId: evaluado.id, respuestas });
          return { registros_creados: r.guardadas };
        },

        mensajeFinal: (n) => `Se guardaron tus ${n} notas. Puedes volver a abrir esta `
          + `evaluación y cambiarla hasta que ${{
            Leader: 'la apruebes.',
            Employee: 'tu líder la apruebe; entonces verás tus resultados.',
          }[rol] ?? 'el líder la apruebe.'}`,

        onFinish: () => {
          toast('Evaluación enviada.', 'success');
          const acciones = w?.doneActions;
          if (!acciones) return;

          // Lo que hace que esto se sienta un producto y no una pantalla: el
          // cierre ofrece la siguiente tarea, no un enlace genérico al inicio.
          const todas = pendientes(sesion.persona.id);
          const tipo = rol === 'Leader' ? 'equipo' : rol === 'Peer' ? 'par' : 'autoevaluacion';
          const mismas = todas.filter((t) => t.tipo === tipo);
          const siguiente = mismas[0] ?? todas[0];
          const quedan = mismas.length;
          acciones.innerHTML = `
            ${siguiente ? `
              <button type="button" class="btn btn--primary" data-siguiente="${esc(siguiente.ruta)}">
                Siguiente: ${esc(siguiente.titulo)}${siguiente.tipo === tipo && quedan > 1 ? ` (quedan ${quedan})` : ''}
              </button>` : ''}

            ${/* Solo el líder puede abrir ese perfil. Ofrecérselo a un par sería
                  mandarlo a una pantalla que le va a negar el acceso, que es peor
                  que no ofrecer nada. */ ''}
            ${rol === 'Leader' ? `
              <button type="button" class="btn btn--secondary" data-ir="#/persona/${esc(evaluado.id)}">
                Ver el perfil de ${esc(evaluado.nombre.split(' ')[0])}
              </button>` : ''}
            <button type="button" class="btn btn--ghost" data-ir="#/">Volver al inicio</button>`;

          acciones.querySelectorAll('[data-siguiente],[data-ir]').forEach((b) => {
            b.addEventListener('click', () => ir(b.dataset.siguiente ?? b.dataset.ir));
          });
        },
      });
    },
  };
}

/* =========================================================================
   NIVELAR — el líder asigna el nivel actual de cada habilidad
   =========================================================================
   Es el primer paso de la evaluación (guia/MODELO-V6.md). Usa el mismo
   asistente, en modo nivel: una habilidad a la vez, con la descripción de los
   cuatro niveles para comparar, y el que pide el cargo marcado.
   ========================================================================= */

export function vistaNivelar({ sesion, params }) {
  const evaluado = persona(params.id);
  if (!evaluado) return { html: emptyState({ title: 'Esa persona no existe' }) };
  const enlaceVolver = `<a class="task-link volver" href="#/persona/${esc(evaluado.id)}">
      ${icon('chevronRight', { className: 'rotate-180' })} Volver a ${esc(evaluado.nombre)}</a>`;

  if (rolDeEvaluacion(sesion.persona.id, evaluado.id) !== 'Leader') {
    return {
      html: `
        <div class="page-header">
          ${enlaceAlInicio()}
          <h1 class="page-header__title">Sin acceso a estos niveles</h1>
        </div>
        ${emptyState({
          title: `Solo el líder de ${evaluado.nombre} asigna sus niveles`,
          body: 'Si crees que falta una asignación, habla con el equipo de Personas (' + CORREO_AYUDA + ').',
          glyph: 'lock',
        })}`,
    };
  }
  if (!abiertaPara(evaluado.id) || progresoDe(evaluado.id)?.aprobada) {
    return {
      html: `<div class="page-header">${enlaceVolver}
          <h1 class="page-header__title">Los niveles ya no se pueden cambiar</h1></div>
        ${emptyState({
          title: progresoDe(evaluado.id)?.aprobada ? 'La evaluación ya está aprobada' : 'La ronda está cerrada',
          body: 'Si hay que corregir algo, habla con el equipo de Personas (' + CORREO_AYUDA + ').',
          glyph: 'lock',
        })}`,
    };
  }

  const preguntas = preguntasDe(evaluado.id);
  const actuales = nivelacionDe(evaluado.id);
  const hay = Object.keys(actuales).length > 0;
  const nombre = evaluado.nombre.split(' ')[0];

  return {
    html: `
      <div class="page-header wizard__cabecera">
        ${enlaceVolver}
        <h1 class="page-header__title">Niveles de ${esc(evaluado.nombre)}</h1>
        <p class="page-header__lede">Elige el nivel en el que está hoy en cada habilidad; el que
          pide el cargo está marcado. Puedes hacerlo con ${esc(nombre)} al lado o hacerlo tú y
          mostrárselo después.</p>
        <p class="card__meta">
          ${esc(cargo(evaluado.cargo_id)?.nombre ?? '')} ·
          ${preguntas.length} ${preguntas.length === 1 ? 'habilidad' : 'habilidades'} ·
          Ronda ${esc(ronda()?.nombre ?? '')}
        </p>
      </div>
      <div class="wizard" id="asistente"></div>`,

    montado() {
      const w = startWizard({
        mountId: 'asistente',
        modo: 'nivel',
        rolEvaluador: 'Leader',
        evaluador: { id: sesion.persona.id, nombre: sesion.persona.nombre },
        evaluado,
        preguntas,
        reviewTitle: 'Revisa los niveles',
        claveRonda: ronda()?.id ?? 'ronda',
        respuestasIniciales: hay ? actuales : null,
        origenRespuestas: hay ? 'enviada' : null,
        textoEnviar: hay ? 'Guardar los cambios' : 'Guardar los niveles',
        tituloFinal: 'Niveles guardados',
        guardar: async (niveles) => {
          await guardarNivelacion(evaluado.id, niveles);
          return { registros_creados: Object.keys(niveles).length };
        },
        mensajeFinal: (n) => `${n === 1 ? 'Quedó asignado 1 nivel' : `Quedaron asignados ${n} niveles`}. `
          + `${nombre} ${n === 1 ? 'lo' : 'los'} puede ver desde ya; las notas de 1 a 5 vienen después.`,
        onFinish: () => {
          toast('Niveles guardados.', 'success');
          const acciones = w?.doneActions;
          if (!acciones) return;
          acciones.innerHTML = `
            <button type="button" class="btn btn--primary" data-ir="#/persona/${esc(evaluado.id)}">Seguir con ${esc(nombre)}</button>
            <button type="button" class="btn btn--ghost" data-ir="#/">Volver al inicio</button>`;
          acciones.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => ir(b.dataset.ir)));
        },
      });
    },
  };
}
