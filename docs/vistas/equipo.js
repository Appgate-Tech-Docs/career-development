/* =========================================================================
   EQUIPO — el tablero del líder
   =========================================================================
   Muestra una sola cosa: dónde está cada persona frente a lo que su cargo
   espera. Sin métricas de cumplimiento de planes ni seguimiento de avances,
   porque el seguimiento no ocurre acá y un tablero que finge medirlo invita a
   decisiones sobre datos que nadie mantiene.

   Los avisos van ARRIBA de los números. Puestos abajo llegan tarde: quien ya
   leyó el puntaje no vuelve a subir para enterarse de que estaba sesgado.
   ========================================================================= */

import {
  esc, gapHtml, avisosHtml, emptyState, sincronizarScrollables,
  fmtNum, deHtml, interinoHtml, pasoTareaHtml, pasoPendiente,
} from '../lib/ui.js';
import {
  equipoExtendido, perfil, cargo, avisosEquipo,
  distribucionPorNivel, brechasPorHabilidad, matrizDeGrupo,
  esInterino, ronda, pasoDelLider,
} from '../lib/almacen.js';
import {
  graficaDistribucion, graficaBrechas, graficaMatriz, conectarGraficas,
} from '../lib/graficas.js';

import { CORREO_AYUDA } from '../config.js';
export function vistaEquipo({ sesion }) {
  const miembros = equipoExtendido(sesion.persona.id);

  if (!miembros.length) {
    return {
      html: emptyState({
        title: 'No tienes personas a cargo en esta ronda',
        body: 'Si deberías tenerlas, avisa al equipo de Personas (' + CORREO_AYUDA + ') para que lo corrija.',
        glyph: 'users',
      }),
    };
  }

  const perfiles = miembros.map((m) => ({ ...m, pf: perfil(m.persona.id) }));
  const avisos = avisosEquipo(perfiles.map((x) => x.pf));

  return {
    html: `
      <div class="page-header">
        <h1 class="page-header__title">Tu equipo</h1>
        <p class="page-header__lede">
          Estado de cada persona frente a lo que su cargo espera, y cuánto te falta
          por evaluar. El nombre abre su detalle.
        </p>
      </div>

      ${bloqueResumen(perfiles)}
      ${bloqueAvisos(avisos)}
      ${bloquePersonas(perfiles)}
      ${bloqueMatriz(perfiles)}
      ${bloqueDistribucionYBrechas(perfiles)}
    `,
    montado(raiz) {
      conectarGraficas(raiz);
      sincronizarScrollables(raiz);
    },
  };
}

/* ----------------------------------------------------------------- avisos */

function bloqueAvisos(avisos) {
  if (!avisos.length) return '';
  return `
    <details class="avisos-plegados">
      <summary>
        <span class="badge badge--warning">${avisos.length}</span>
        ${avisos.length === 1 ? 'Un aviso' : `${avisos.length} avisos`} sobre cómo leer los números:
        datos parciales o niveles en el borde. Los resultados son válidos, pero no definitivos.
      </summary>
      ${avisosHtml(avisos)}
    </details>`;
}

/* ---------------------------------------------------------------- resumen */

function bloqueResumen(perfiles) {
  const conRef = perfiles.filter((x) => x.pf.cumplimiento);
  const enNivel = conRef.filter((x) => x.pf.cumplimiento.cumple === x.pf.cumplimiento.total).length;
  const conBrecha = perfiles.filter((x) => x.pf.prioridades.length).length;
  const mias = perfiles.filter((x) => x.persona.cargo_id);
  const enviadas = mias.filter((x) => pasoDelLider(x.persona.id).pr?.aprobada).length;

  return `
    <section class="section" aria-labelledby="t-res">
      <div class="section__head"><h2 class="section__title" id="t-res">El equipo en conjunto</h2></div>
      <div class="kpi-grid">
        <div class="kpi${enviadas < mias.length ? ' kpi--alerta' : ''}">
          <span class="kpi__value">${enviadas} de ${mias.length}</span>
          <span class="kpi__label">Evaluaciones aprobadas</span>
        </div>
        <div class="kpi">
          <span class="kpi__value">${enNivel} de ${conRef.length}</span>
          <span class="kpi__label">Cumplen todo su nivel esperado</span>
        </div>
        <!-- El acento va en la cifra que pide acción, no en el tamaño del equipo. -->
        <div class="kpi kpi--accent">
          <span class="kpi__value">${conBrecha}</span>
          <span class="kpi__label">${conBrecha === 1
            ? 'Persona con alguna brecha' : 'Personas con alguna brecha'}</span>
        </div>
      </div>
    </section>`;
}

/* ----------------------------------------------------------------- matriz */

function bloqueMatriz(perfiles) {
  return `
    <section class="section" aria-labelledby="t-matriz">
      <div class="section__head">
        <h2 class="section__title" id="t-matriz">Matriz de talento</h2>
      </div>
      <p class="section__note">
        Cada nombre abre su detalle, con la descripción y la recomendación de su cuadrante.
      </p>
      ${graficaMatriz(matrizDeGrupo(perfiles.map((x) => x.pf)), {
        titulo: 'Matriz de talento del equipo',
        etiquetadoPor: 't-matriz',
        enlazar: (pf) => `#/persona/${pf.persona.id}`,
      })}
    </section>`;
}

/* ------------------------------------------------ distribución y brechas */

function bloqueDistribucionYBrechas(perfiles) {
  const pfs = perfiles.map((x) => x.pf);
  const brechas = brechasPorHabilidad(pfs);
  return `
    <section class="section" aria-labelledby="t-dist">
      <div class="section__head">
        <h2 class="section__title" id="t-dist">Niveles y brechas</h2>
      </div>
      <div class="graficas-par">
        ${graficaDistribucion(distribucionPorNivel(pfs), { titulo: 'Personas por nivel' })}
        ${brechas.length ? graficaBrechas(brechas) : emptyState({
          title: 'Nadie está por debajo del nivel que espera su cargo',
          body: 'Si esperabas ver brechas, revisa los avisos de arriba: una categoría '
              + 'sin evaluar no produce brechas, aunque parezca que debería.',
          glyph: 'check',
        })}
      </div>
    </section>`;
}

/* --------------------------------------------------------------- personas */

function bloquePersonas(perfiles) {
  // Primero quien más lejos está de su nivel esperado. Ordenar por puntaje
  // pondría arriba a un junior que cumple todo, que es justo quien no necesita
  // atención. Antes que eso, quien tiene un paso de la evaluación esperando al
  // líder: es lo único de la tabla que se resuelve hoy.
  const abierta = Boolean(ronda()?.abierta);
  const conPaso = perfiles.map((x) => ({ ...x, paso: pasoDelLider(x.persona.id).paso }));
  const ordenado = conPaso.sort((a, b) => (
    Number(pasoPendiente(b.paso, abierta)) - Number(pasoPendiente(a.paso, abierta))
    || faltante(b.pf) - faltante(a.pf)));
  const primera = ordenado.find((x) => pasoPendiente(x.paso, abierta));

  return `
    <section class="section" aria-labelledby="t-per">
      <div class="section__head"><h2 class="section__title" id="t-per">Persona por persona</h2></div>
      <p class="section__note">
        El puntaje total nunca va solo: al lado aparece cuántas habilidades del cargo
        alcanzan su nivel esperado. Un puntaje alto no garantiza cumplir el cargo, ni
        uno bajo significa lo contrario.
      </p>
      <div class="table-wrap table-wrap--sticky">
        <table class="table">
          <caption class="sr-only">
            Cada persona del equipo con su cargo, el paso de su evaluación, puntaje
            total, cuántas habilidades alcanzan el nivel esperado, cuántas brechas
            tiene y si está cerca de un corte de nivel.
          </caption>
          <thead>
            <tr>
              <th scope="col">Persona</th>
              <th scope="col">Evaluación</th>
              <th scope="col">Nivel</th>
              <th scope="col">En su nivel</th>
              <th scope="col">Brechas</th>
              <th scope="col">Cerca de un corte</th>
            </tr>
          </thead>
          <tbody>
            ${ordenado.map((x) => fila(x, { abierta, primaria: x === primera })).join('')}
          </tbody>
        </table>
      </div>
    </section>`;
}

const faltante = (pf) => (pf.niveladas === 0 ? Infinity
  : pf.cumplimiento ? pf.cumplimiento.total - pf.cumplimiento.cumple : -1);

function fila({ persona: p, pf, paso }, { abierta, primaria }) {
  const c = pf.cumplimiento;
  const todo = c && c.cumple === c.total;
  const sinDatos = pf.niveladas === 0;
  const criticas = pf.prioridades.filter((h) => h.severidad === 'brecha-critica').length;
  const falta = [pf.cerca_de_umbral && pf.banda_vecina ? bordeDe(pf) : ''].filter(Boolean);

  return `
    <tr class="table__row${criticas ? ' table__row--atencion' : ''}">
      <th scope="row" class="table__rowhead">
        <a href="#/persona/${esc(p.id)}">${esc(p.nombre)}</a>
        <span class="text-sm text-muted linea-aparte">${esc(cargo(p.cargo_id)?.nombre ?? '—')}</span>
        ${esInterino(p) ? interinoHtml() : ''}
      </th>
      <td>
        <span class="tabla-tarea">
          ${pasoTareaHtml({ paso, id: p.id, nombre: p.nombre, abierta, primaria })}
        </span>
      </td>
      <td>
        ${sinDatos ? '<span class="text-muted">—</span>' : `
          <b>${esc(pf.nivel_es ?? '—')}</b>
          <span class="text-sm text-muted linea-aparte">${pf.perfil_total === null ? '' : `<span class="numeric">${fmtNum(pf.perfil_total)}</span> de 100`}</span>`}
      </td>
      <td>
        ${c ? `<span class="${todo ? 'texto-exito' : ''}">${deHtml(c.cumple, c.total)}</span>`
          : '<span class="text-muted">—</span>'}
      </td>
      <td>
        ${sinDatos ? gapHtml('sin-evaluar', {})
          : pf.prioridades.length
            ? `<span class="numeric">${pf.prioridades.length}</span>${
                criticas ? `<span class="text-sm linea-aparte texto-peligro">${
                  criticas} ${criticas === 1 ? 'crítica' : 'críticas'}</span>` : ''}`
            : pf.sin_evaluar ? `<span class="text-sm">Ninguna aún · faltan ${pf.sin_evaluar}</span>` : gapHtml('cumple', {})}
      </td>
      <td class="text-sm">${falta.length ? falta.map(esc).join('<br>')
        : '<span class="text-muted" aria-hidden="true">—</span><span class="sr-only">No</span>'}</td>
    </tr>`;
}


const ORDEN_NIVEL = ['Básico', 'Intermedio', 'Avanzado', 'Experto'];

/** Cerca de un corte, dicho con dirección: no es lo mismo estar a punto de subir que de bajar. */
function bordeDe(pf) {
  const m = Number(pf.margen_banda);
  if (m < 0.05) return `Justo en el borde con ${pf.banda_vecina}`;
  const baja = ORDEN_NIVEL.indexOf(pf.banda_vecina) < ORDEN_NIVEL.indexOf(pf.nivel_es);
  return baja
    ? `${fmtNum(m)} ${fmtNum(m) === '1,0' ? 'punto' : 'puntos'} sobre el corte de ${pf.banda_vecina}`
    : `A ${fmtNum(m)} ${fmtNum(m) === '1,0' ? 'punto' : 'puntos'} de subir a ${pf.banda_vecina}`;
}
