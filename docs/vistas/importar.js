/* =========================================================================
   IMPORTAR — Excel del modelo ya llenos, uno por persona
   =========================================================================
   Cómo trata los archivos, y por qué:

   - Se leen DENTRO de este navegador, uno a la vez. Ningún archivo se sube a
     ningún lado ni queda guardado: de cada uno se extrae lo necesario (niveles,
     notas, comentarios y plan) y el libro se suelta antes de abrir el
     siguiente. Así veinte archivos no ocupan veinte libros en memoria.
   - Solo se leen dos hojas (Assessment - Evaluation y Planning - Career
     Plan); el resto del libro ni se interpreta.
   - Nada se carga hasta que quien administra revisa la lista: a quién
     corresponde cada archivo, quién fue el par y qué no se pudo reconocer.
   - Se carga una petición por archivo. Si una falla, las demás siguen, y
     reimportar el mismo archivo reemplaza lo anterior en lugar de duplicarlo.

   La librería que lee Excel (SheetJS) se pide solo al abrir esta pantalla.
   ========================================================================= */

import { esc, icon, toast, withBusy, confirmar, sincronizarScrollables } from '../lib/ui.js';
import {
  personas, persona, cargos, cargo, skill, importarExcel, recargar,
} from '../lib/almacen.js';
import { normalizar } from '../lib/modelo.js';
import { subnavAdmin } from './admin.js';

const SHEETJS = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
// Huella del archivo exacto: si el CDN sirviera otra cosa, el navegador no lo ejecuta.
const SHEETJS_SRI = 'sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw';
const HOJA_EVAL = 'Assessment - Evaluation';
const HOJA_PLAN = 'Planning - Career Plan';
const NIVELES = ['Basic', 'Intermediate', 'Advanced', 'Expert'];
// Filas del formato V6: funciones 12-32, blandas 37-44, técnicas 49-62.
const BLOQUES = [[12, 32], [37, 44], [49, 62]];
// Prioridades del plan: fila del título; las tres acciones van en las tres filas siguientes a la +2.
const PRIORIDADES = [11, 20, 30, 39, 49, 58];
const TEXTO_EJEMPLO = new Set([
  'define a practical project or challenge', 'describe mentoring or feedback sessions',
  'list courses, workshops or certifications',
].map(normalizar));

/** «1 nota», «3 notas». */
const cuenta = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// El resultado del último lote vive fuera de la vista: al terminar se recarga
// el dato, la pantalla se vuelve a pintar, y el resultado tiene que seguir ahí.
// Cada ítem: { ok, nombre, archivo, detalle }.
let resultado = null;

// Lo leído de cada archivo (los libros no se guardan). Fuera de la vista por
// la misma razón que el resultado.
const lotes = [];

// Mientras se lee o se carga, nada más se puede tocar. Vive fuera de la vista
// porque la recarga puede volver a montarla a mitad de camino.
let ocupado = false;
// «Dejarlas aprobadas» se recuerda entre repintados; empieza apagado.
let aprobar = false;
// Repinta la vista montada ahora (la de antes de una recarga ya no existe).
let pintarVigente = () => {};
// Quita los escuchas puestos en document al salir de esta pantalla.
let quitarGlobales = null;

let cargando = null;
function cargarSheetJS() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (cargando) return cargando;
  cargando = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SHEETJS;
    s.integrity = SHEETJS_SRI;
    s.crossOrigin = 'anonymous';
    s.referrerPolicy = 'no-referrer';
    s.onload = () => resolve(window.XLSX);
    s.onerror = () => { cargando = null; s.remove(); reject(new Error('No se pudo cargar el lector de Excel. Revisa la conexión.')); };
    document.head.appendChild(s);
  });
  return cargando;
}

function htmlTituloResultado() {
  const badge = resultado
    ? ` <span class="badge ${resultado.bien === resultado.total ? 'badge--success' : 'badge--warning'}">${resultado.bien} de ${resultado.total} ${resultado.total === 1 ? 'cargado' : 'cargados'}</span>`
    : '';
  return `3. Resultado${badge}`;
}

function htmlListaResultado() {
  if (!resultado) return '';
  return resultado.items.map((r) => (r.ok
    ? `<li>${icon('check')} <b>Cargado:</b> ${esc(r.nombre)} · ${esc(r.archivo)}: ${esc(r.detalle)}</li>`
    : `<li class="texto-peligro">${icon('alert')} <b>Error:</b> ${esc(r.archivo)}: ${esc(r.detalle)}</li>`)).join('');
}

export function vistaImportar() {

  return {
    html: `
      ${subnavAdmin('#/admin/importar')}
      <div class="page-header">
        <h1 class="page-header__title">Importar evaluaciones desde Excel</h1>
        <p class="page-header__lede">Carga los Excel del modelo ya llenos, uno por persona.
          Se leen en este navegador: los archivos no se suben ni se guardan, solo los datos que revises aquí.</p>
      </div>

      <section class="section" aria-labelledby="t-elegir">
        <div class="section__head"><h2 class="section__title" id="t-elegir">1. Elige los archivos</h2></div>
        <label class="importar__zona" for="importar-archivos">
          ${icon('upload', { size: 32 })}
          <span><b>Elige uno o varios .xlsx</b> o arrástralos aquí</span>
          <span class="text-sm text-muted">Formato de la plantilla V6: hojas «${HOJA_EVAL}» y «${HOJA_PLAN}».</span>
          <input class="sr-only" type="file" id="importar-archivos" accept=".xlsx,.xlsm" multiple>
        </label>
        <p class="text-sm text-muted" id="importar-estado" role="status" aria-live="polite"></p>
      </section>

      <section class="section" aria-labelledby="t-revisar" id="importar-revision" hidden>
        <div class="section__head"><h2 class="section__title" id="t-revisar">2. Revisa antes de cargar</h2></div>
        <p class="section__note">Confirma a quién corresponde cada archivo y quién fue su par. Las filas con
          avisos se pueden cargar igual: lo que no se reconoció se deja afuera.</p>
        <div class="table-wrap"><table class="table">
          <caption class="sr-only">Archivos leídos, con la persona, el par y lo que se va a cargar.</caption>
          <thead><tr>
            <th scope="col">Cargar</th><th scope="col">Archivo</th><th scope="col">Persona</th>
            <th scope="col">Par</th><th scope="col">Qué se carga</th><th scope="col">Avisos</th>
          </tr></thead>
          <tbody id="importar-filas"></tbody>
        </table></div>
        <div class="field importar__aprobar">
          <label class="check"><input type="checkbox" id="importar-aprobadas" ${aprobar ? 'checked' : ''}>
            <span>Dejarlas aprobadas: son evaluaciones ya conversadas, la persona ve sus notas.</span></label>
        </div>
        <div class="btn-group">
          <button type="button" class="btn btn--primary" id="importar-cargar">Cargar</button>
          <button type="button" class="btn btn--ghost" id="importar-limpiar">Empezar de nuevo</button>
        </div>
      </section>

      <section class="section" aria-labelledby="t-resultado" id="importar-resultado" ${resultado ? '' : 'hidden'}>
        <div class="section__head"><h2 class="section__title" id="t-resultado" tabindex="-1">${htmlTituloResultado()}</h2></div>
        <ul class="importar__resultado" id="importar-lista">${htmlListaResultado()}</ul>
      </section>`,

    montado(raiz) {
      const input = raiz.querySelector('#importar-archivos');
      const zona = raiz.querySelector('.importar__zona');
      const estado = raiz.querySelector('#importar-estado');
      const revision = raiz.querySelector('#importar-revision');
      const filas = raiz.querySelector('#importar-filas');
      const boton = raiz.querySelector('#importar-cargar');
      const limpiar = raiz.querySelector('#importar-limpiar');
      const casilla = raiz.querySelector('#importar-aprobadas');
      const seccionResultado = raiz.querySelector('#importar-resultado');
      const tituloResultado = raiz.querySelector('#t-resultado');

      const elegibles = () => lotes.filter((l) => !l.error && l.incluir && l.personaId);

      /** Bloquea o libera todo lo que se puede tocar, según `ocupado`. */
      const aplicarOcupado = () => {
        if (ocupado) zona.setAttribute('aria-disabled', 'true'); else zona.removeAttribute('aria-disabled');
        input.disabled = ocupado;
        limpiar.disabled = ocupado;
        casilla.disabled = ocupado;
        filas.querySelectorAll('input, select').forEach((c) => { c.disabled = ocupado; });
        if (!boton.hasAttribute('aria-busy')) boton.disabled = ocupado || !elegibles().length;
      };

      const pintarBoton = () => {
        const n = elegibles().length;
        if (boton.hasAttribute('aria-busy')) return;
        boton.textContent = !n ? 'Cargar'
          : aprobar ? `Cargar y aprobar ${n}`
            : `Cargar ${cuenta(n, 'archivo', 'archivos')}`;
        boton.disabled = ocupado || !n;
      };

      const pintar = () => {
        revision.hidden = !lotes.length;
        // Dos archivos de la misma persona: se avisa en ambos.
        const veces = new Map();
        lotes.forEach((l) => { if (!l.error && l.incluir && l.personaId) veces.set(l.personaId, (veces.get(l.personaId) ?? 0) + 1); });
        filas.innerHTML = lotes.map((l, i) => filaLote(l, i, veces)).join('');
        pintarBoton();
        aplicarOcupado();
        sincronizarScrollables(raiz);
      };

      const pintarResultado = () => {
        seccionResultado.hidden = !resultado;
        tituloResultado.innerHTML = htmlTituloResultado();
        raiz.querySelector('#importar-lista').innerHTML = htmlListaResultado();
      };

      pintarVigente = () => { if (raiz.isConnected) pintar(); };

      const leer = async (archivos) => {
        if (ocupado) return;
        const lista = [...archivos].filter((f) => /\.xls[xm]$/i.test(f.name));
        if (!lista.length) { toast('Elige archivos .xlsx.', 'error'); return; }
        ocupado = true;
        aplicarOcupado();
        try {
          let XLSX;
          try { XLSX = await cargarSheetJS(); } catch (e) { toast(e.message, 'error'); return; }
          const aviso = (t) => { const el = document.getElementById('importar-estado'); if (el) el.textContent = t; };
          for (const [i, f] of lista.entries()) {
            aviso(`Leyendo ${i + 1} de ${lista.length}: ${f.name}…`);
            try {
              // Un libro a la vez: se lee, se extrae y se suelta.
              const libro = XLSX.read(await f.arrayBuffer(), {
                type: 'array', sheets: [HOJA_EVAL, HOJA_PLAN], cellFormula: false, cellHTML: false, cellStyles: false,
              });
              lotes.push(extraer(libro, f.name));
            } catch (e) {
              lotes.push({ archivo: f.name, error: `No se pudo leer: ${e.message}`, incluir: false });
            }
            // Deja respirar a la página entre archivo y archivo.
            await new Promise((r) => setTimeout(r, 0));
          }
          aviso(`${cuenta(lista.length, 'archivo leído', 'archivos leídos')}.`);
          resultado = null;
          const sec = document.getElementById('importar-resultado');
          if (sec) sec.hidden = true;
        } finally {
          ocupado = false;
          input.value = '';
          pintarVigente();
        }
      };

      /* ---- Arrastrar y soltar ---- */

      // Contador de entradas: dragleave también salta al pasar sobre un hijo
      // de la zona, y sin contar el resaltado parpadea.
      let dentro = 0;
      zona.addEventListener('dragenter', (e) => {
        e.preventDefault();
        dentro += 1;
        if (!ocupado) zona.classList.add('importar__zona--encima');
      });
      zona.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = ocupado ? 'none' : 'copy';
      });
      zona.addEventListener('dragleave', () => {
        dentro = Math.max(0, dentro - 1);
        if (!dentro) zona.classList.remove('importar__zona--encima');
      });
      zona.addEventListener('drop', (e) => {
        e.preventDefault();
        dentro = 0;
        zona.classList.remove('importar__zona--encima');
        if (ocupado) return;
        leer(e.dataTransfer.files);
      });

      // Un archivo soltado fuera de la zona no debe abrirse en la pestaña
      // (se perdería la revisión). Solo mientras esta pantalla está montada.
      quitarGlobales?.();
      const fuera = (e) => {
        e.preventDefault();
        if (e.type === 'dragover' && e.dataTransfer && !zona.contains(e.target)) e.dataTransfer.dropEffect = 'none';
      };
      const alSalir = () => quitarGlobales?.();
      document.addEventListener('dragover', fuera);
      document.addEventListener('drop', fuera);
      window.addEventListener('hashchange', alSalir);
      quitarGlobales = () => {
        document.removeEventListener('dragover', fuera);
        document.removeEventListener('drop', fuera);
        window.removeEventListener('hashchange', alSalir);
        quitarGlobales = null;
      };

      /* ---- Controles ---- */

      input.addEventListener('change', () => leer(input.files));

      casilla.addEventListener('change', () => { aprobar = casilla.checked; pintarBoton(); });

      filas.addEventListener('change', (e) => {
        if (ocupado) return;
        const fila = e.target.closest('tr');
        const i = Number(fila?.dataset.i);
        const l = lotes[i];
        if (!l) return;
        let control = null;
        if (e.target.matches('[data-incluir]')) { l.incluir = e.target.checked; control = '[data-incluir]'; }
        if (e.target.matches('[data-persona]')) {
          l.personaId = e.target.value;
          // Nadie es su propio par.
          if (l.parId === l.personaId) l.parId = '';
          resolver(l);
          control = '[data-persona]';
        }
        if (e.target.matches('[data-par]')) { l.parId = e.target.value; resolver(l); control = '[data-par]'; }
        // El repintado reemplaza la fila: el foco vuelve al mismo control.
        pintar();
        if (control) filas.querySelector(`tr[data-i="${i}"] ${control}`)?.focus();
      });

      limpiar.addEventListener('click', () => {
        if (ocupado) return;
        lotes.splice(0); estado.textContent = '';
        resultado = null;
        pintarResultado();
        pintar(); input.focus();
      });

      boton.addEventListener('click', async () => {
        if (ocupado) return;
        const elegidos = elegibles();
        if (!elegidos.length) return;
        const aprobarAhora = aprobar;
        if (aprobarAhora) {
          const n = elegidos.length;
          const si = await confirmar({
            titulo: n === 1 ? '¿Cargar y aprobar 1 evaluación?' : `¿Cargar y aprobar ${n} evaluaciones?`,
            cuerpo: n === 1
              ? 'Se aprobará 1 evaluación: la persona verá sus notas y ya no se podrán cambiar sin reabrirla.'
              : `Se aprobarán ${n} evaluaciones: las personas verán sus notas y ya no se podrán cambiar sin reabrirlas.`,
            aceptar: `Cargar y aprobar ${n}`,
          });
          if (!si || ocupado) return;
        }
        ocupado = true;
        aplicarOcupado();
        const items = [];
        try {
          await withBusy(boton, async () => {
            for (const [i, l] of elegidos.entries()) {
              const el = document.getElementById('importar-estado');
              if (el) el.textContent = `Cargando ${i + 1} de ${elegidos.length}…`;
              try {
                const r = await importarExcel(paraEnviar(l, aprobarAhora));
                items.push({
                  ok: true, lote: l, nombre: persona(l.personaId)?.nombre ?? '', archivo: l.archivo,
                  detalle: `${cuenta(r.niveles, 'nivel', 'niveles')}, ${cuenta(r.notas, 'nota', 'notas')}, ${cuenta(r.prioridades, 'prioridad', 'prioridades')}${r.aprobada ? ', aprobada' : ''}.`,
                });
              } catch (e) {
                items.push({ ok: false, lote: l, nombre: '', archivo: l.archivo, detalle: e?.message ?? 'falló' });
              }
            }
          }, { label: 'Cargando…' });
        } finally {
          ocupado = false;
        }

        const bien = items.filter((x) => x.ok).length;
        resultado = { items: items.map(({ lote, ...resto }) => resto), bien, total: elegidos.length };
        // Solo salen de la lista las que se cargaron. Las que fallaron, las no
        // marcadas, las sin persona y las que no se pudieron leer se quedan.
        const cargadas = new Set(items.filter((x) => x.ok).map((x) => x.lote));
        lotes.splice(0, lotes.length, ...lotes.filter((l) => !cargadas.has(l)));
        const el = document.getElementById('importar-estado');
        if (el) el.textContent = '';
        toast(`${bien} de ${cuenta(elegidos.length, 'archivo cargado', 'archivos cargados')}.`, bien === elegidos.length ? 'success' : 'error');

        // La tabla y el resultado se actualizan ya, sin esperar a la recarga:
        // si la recarga falla, la pantalla no queda mostrando lo de antes.
        if (raiz.isConnected) {
          pintar();
          pintarResultado();
          tituloResultado.focus();
        }
        try {
          await recargar();
        } catch {
          document.dispatchEvent(new CustomEvent('cdp:recarga-fallida'));
        }
      });

      pintar();
    },

    limpiar() { quitarGlobales?.(); },
  };
}

/* ------------------------------------------------------------- extracción */

const celda = (ws, ref) => {
  const v = ws?.[ref]?.v;
  return v === undefined || v === null ? '' : typeof v === 'string' ? v.trim() : v;
};

/** Lo que el portal necesita de un libro V6. El libro no se guarda. */
function extraer(libro, archivo) {
  const ws = libro.Sheets[HOJA_EVAL];
  if (!ws) return { archivo, error: `No tiene la hoja «${HOJA_EVAL}».`, incluir: false };
  const l = {
    archivo, incluir: true,
    nombre: String(celda(ws, 'B6')), perfil: String(celda(ws, 'D6')), area: String(celda(ws, 'F6')),
    filas: [], plan: [],
  };
  for (const [desde, hasta] of BLOQUES) {
    for (let r = desde; r <= hasta; r += 1) {
      const nombre = String(celda(ws, `B${r}`));
      if (!nombre) continue;
      l.filas.push({
        nombre, nivel: String(celda(ws, `E${r}`)),
        Employee: celda(ws, `H${r}`), Leader: celda(ws, `I${r}`), Peer: celda(ws, `J${r}`),
        comentario: String(celda(ws, `L${r}`)),
      });
    }
  }
  const wp = libro.Sheets[HOJA_PLAN];
  for (const r of PRIORIDADES) {
    const nombre = String(celda(wp, `E${r}`));
    if (!nombre) continue;
    const accion = (k) => {
      const t = String(celda(wp, `E${r + 2 + k}`));
      const res = String(celda(wp, `J${r + 2 + k}`));
      const util = t && !TEXTO_EJEMPLO.has(normalizar(t)) ? t : '';
      return [util, res ? `Resultado esperado: ${res}` : ''].filter(Boolean).join('\n');
    };
    l.plan.push({
      nombre,
      propuesta70: accion(0), propuesta20: accion(1), curso10: accion(2),
      estado70: String(celda(wp, `N${r + 2}`)), estado20: String(celda(wp, `N${r + 3}`)), estado10: String(celda(wp, `N${r + 4}`)),
    });
  }
  // A quién corresponde: por el nombre del Excel o, si está vacío, por el del archivo.
  const buscado = normalizar(l.nombre || archivo.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
  // Solo personas activas, las mismas que ofrece la lista: antes una inactiva
  // quedaba elegida por dentro mientras la lista decía «Elige a la persona».
  l.personaId = personas().filter((p) => p.activo !== false)
    .find((p) => buscado && (normalizar(p.nombre) === buscado || buscado.includes(normalizar(p.nombre))))?.id ?? '';
  resolver(l);
  return l;
}

/** Cruza lo leído con el cargo: qué habilidades se reconocen y cuáles no. */
function resolver(l) {
  if (l.error) return;
  const p = persona(l.personaId);
  const delExcel = cargos().find((c) => normalizar(c.nombre) === normalizar(l.perfil));
  l.cargoId = delExcel?.id ?? p?.cargo_id ?? '';
  const c = cargo(l.cargoId);
  const porNombre = new Map((c?.habilidades ?? []).map((h) => [normalizar(skill(h.skill_id)?.nombre), h.skill_id]));
  l.avisos = [];
  if (!delExcel && l.perfil) l.avisos.push(`El cargo «${l.perfil}» no existe en el portal.`);
  if (p && delExcel && p.cargo_id !== delExcel.id) l.avisos.push(`Se le cambia el cargo a «${delExcel.nombre}».`);
  l.niveles = {}; l.notas = { Employee: {}, Leader: {}, Peer: {} }; l.comentarios = { Leader: {} };
  const sinReconocer = [];
  for (const f of l.filas) {
    const sid = porNombre.get(normalizar(f.nombre));
    if (!sid) { sinReconocer.push(f.nombre); continue; }
    if (NIVELES.includes(f.nivel)) l.niveles[sid] = f.nivel;
    for (const rol of ['Employee', 'Leader', 'Peer']) {
      const n = Number(String(f[rol]).replace(',', '.'));
      if (f[rol] !== '' && Number.isFinite(n) && n >= 1 && n <= 5) l.notas[rol][sid] = Math.round(n * 10) / 10;
    }
    // El V6 tiene una sola columna de comentarios por habilidad: queda como del líder.
    if (f.comentario) l.comentarios.Leader[sid] = f.comentario;
  }
  if (sinReconocer.length) {
    const s = sinReconocer.length;
    l.avisos.push(`${cuenta(s, 'habilidad no está', 'habilidades no están')} en el cargo: ${sinReconocer.slice(0, 3).join(', ')}${s > 3 ? '…' : ''}`);
  }
  l.prioridades = l.plan.map((x) => ({ ...x, skillId: porNombre.get(normalizar(x.nombre)) })).filter((x) => x.skillId);
  const sinPrioridad = l.plan.length - l.prioridades.length;
  if (sinPrioridad > 0) l.avisos.push(`${cuenta(sinPrioridad, 'prioridad del plan no se reconoció', 'prioridades del plan no se reconocieron')}.`);
  if (Object.keys(l.notas.Peer).length && !l.parId) l.avisos.push('Tiene notas del par: elige quién fue, o se cargan sin ellas.');
}

function paraEnviar(l, aprobar) {
  const notas = { ...l.notas };
  if (!l.parId) notas.Peer = {};
  return {
    personaId: l.personaId, archivo: l.archivo, cargoId: l.cargoId, parId: l.parId ?? '', aprobar,
    niveles: l.niveles, notas, comentarios: l.comentarios,
    prioridades: l.prioridades.map((x) => ({
      skillId: x.skillId, propuesta70: x.propuesta70, propuesta20: x.propuesta20,
      cursos10: x.curso10 ? [x.curso10] : [], estado70: x.estado70, estado20: x.estado20, estado10: x.estado10,
    })),
  };
}

function filaLote(l, i, veces = new Map()) {
  if (l.error) {
    return `<tr class="table__row" data-i="${i}"><td></td><th scope="row" class="text-sm">${esc(l.archivo)}</th>
      <td colspan="4" class="texto-peligro text-sm">${esc(l.error)}</td></tr>`;
  }
  const gente = personas().filter((p) => p.activo !== false).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const opciones = (sel, excluir = '') => gente.filter((p) => p.id !== excluir)
    .map((p) => `<option value="${esc(p.id)}" ${p.id === sel ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('');
  const n = (o) => Object.keys(o ?? {}).length;
  const notas = n(l.notas?.Employee) + n(l.notas?.Leader) + (l.parId ? n(l.notas?.Peer) : 0);
  // Avisos que dependen de la fila marcada o de las demás filas: se calculan al pintar.
  const faltaPersona = l.incluir && !l.personaId;
  const avisos = [
    ...(faltaPersona ? ['Falta elegir a la persona.'] : []),
    ...(l.incluir && l.personaId && (veces.get(l.personaId) ?? 0) > 1 ? ['Otro archivo marcado es de esta misma persona: deja solo el que corresponde.'] : []),
    ...(l.avisos ?? []),
  ];
  const idAvisos = `importar-avisos-${i}`;
  return `
    <tr class="table__row" data-i="${i}">
      <td><label class="check importar__incluir"><input type="checkbox" data-incluir ${l.incluir ? 'checked' : ''}>
        <span class="sr-only">Cargar ${esc(l.archivo)}</span></label></td>
      <th scope="row" class="text-sm">${esc(l.archivo)}<span class="linea-aparte text-xs text-muted">${esc(l.perfil || 'sin cargo')}</span></th>
      <td><select class="select select--sm" data-persona aria-label="Persona de ${esc(l.archivo)}"
        ${faltaPersona ? `aria-invalid="true" aria-describedby="${idAvisos}"` : ''}>
        <option value="">Elige a la persona</option>${opciones(l.personaId)}</select></td>
      <td><select class="select select--sm" data-par aria-label="Par de ${esc(l.archivo)}">
        <option value="">Sin par</option>${opciones(l.parId, l.personaId)}</select></td>
      <td class="text-sm">${cuenta(n(l.niveles), 'nivel', 'niveles')} · ${cuenta(notas, 'nota', 'notas')} · ${cuenta(l.prioridades?.length ?? 0, 'prioridad', 'prioridades')}</td>
      <td class="text-sm" id="${idAvisos}">${avisos.length ? avisos.map(esc).join('<br>') : '<span class="text-muted">Ninguno</span>'}</td>
    </tr>`;
}
