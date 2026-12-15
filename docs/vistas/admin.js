/* =========================================================================
   ADMINISTRACIÓN — personas, cargos, pares, ronda y auditoría
   =========================================================================
   Solo llega acá quien está en la hoja Administradores, y aun así el menú no
   es la protección: cada acción la valida el servidor (admin.* en
   servidor/motor.ts) y queda en la auditoría con quién, cuándo, qué había
   antes y, si se escribió, por qué.

   OCULTAR NO ES BORRAR. Nada se elimina desde acá: ocultar saca un registro
   de todas las vistas pero lo conserva, y se deshace con el mismo interruptor.
   Desactivar a una persona además le impide entrar y corta su sesión abierta.

   Cada guardado recarga el dato completo, porque un cambio de líder mueve lo que otras personas pueden ver. La carcasa repinta sin perder
   el lugar (resolver({conservar})), y los filtros y lo abierto de cada
   pantalla viven fuera de la vista para sobrevivir a ese repintado.
   ========================================================================= */

import {
  esc, icon, toast, emptyState, bindModal, openModal, closeModal,
  setFieldError, clearFieldErrors, withBusy, sincronizarScrollables,
} from '../lib/ui.js';
import {
  personas, persona, cargos, cargo, catalogo, skill,
  administracion, ronda, NIVEL_ES, CATEGORIAS,
  actualizar, crear, fijarNivelesEsperados, asignarPar,
  anularEvaluacion, auditoria, evaluacionesDe, usuarioId, modeloVigente, cambiarFormula, rondaAreas, fijarRondaArea,
} from '../lib/almacen.js';
import { CONCEPTO_ES } from '../lib/modelo.js';
import { ir, selectorDe } from '../lib/ruteo.js';

const NIVELES = ['Basic', 'Intermediate', 'Advanced', 'Expert'];

/* -------------------------------------------------------------------------
   Piezas comunes
   ------------------------------------------------------------------------- */

const SECCIONES = [
  { href: '#/admin/personas', label: 'Personas' },
  { href: '#/admin/cargos', label: 'Cargos' },
  { href: '#/admin/catalogo', label: 'Catálogo' },
  { href: '#/admin/pares', label: 'Pares y evaluaciones' },
  { href: '#/admin/importar', label: 'Importar Excel' },
  { href: '#/admin/ronda', label: 'Ronda y ajustes' },
  { href: '#/admin/formulas', label: 'Fórmulas' },
  { href: '#/admin/auditoria', label: 'Auditoría' },
];

/** Las pestañas de administración. La usa también la vista de catálogo. */
export function subnavAdmin(actual) {
  return `
    <nav class="subnav" aria-label="Administración">
      ${SECCIONES.map((s) => `
        <a class="subnav__link" href="${s.href}" ${s.href === actual ? 'aria-current="page"' : ''}>${esc(s.label)}</a>`).join('')}
    </nav>`;
}

function cabecera(actual, titulo, lede) {
  return `
    ${subnavAdmin(actual)}
    <div class="page-header">
      <h1 class="page-header__title">${esc(titulo)}</h1>
      <p class="page-header__lede">${esc(lede)}</p>
    </div>`;
}

const nombreDe = (id) => (id ? persona(id)?.nombre ?? id : '');
const ordenNombre = (a, b) => a.nombre.localeCompare(b.nombre, 'es');
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/** Solo lo que se sale de lo normal: una fila sin marcas es una fila visible y activa. */
function estadoHtml(r, { femenino = false } = {}) {
  const o = femenino ? 'a' : 'o';
  return [
    r.admin ? '<span class="badge badge--info">Admin</span>' : '',
    r.activo === false ? `<span class="badge badge--warning">Inactiv${o}</span>` : '',
    r.oculto ? `<span class="badge badge--neutral">Ocult${o}</span>` : '',
  ].filter(Boolean).join(' ');
}

/** Lleva a la auditoría ya filtrada por un registro. */
const filtroAuditoria = { tipo: '', registro: '', actorId: '', texto: '', desde: '', hasta: '', pagina: 0 };
function verHistorial(tipo, id) {
  Object.assign(filtroAuditoria, { tipo, registro: `${tipo}|${id}`, actorId: '', texto: '', desde: '', hasta: '', pagina: 0 });
  ir('#/admin/auditoria');
}

/* -------------------------------------------------------------------------
   Formulario en un diálogo
   -------------------------------------------------------------------------
   Un solo componente para editar, crear y confirmar: los campos se describen
   y el formulario se arma. El motivo es opcional y viaja a la auditoría.

   Mientras guarda, el formulario queda bloqueado y el diálogo no se puede
   cerrar: cerrarlo a mitad de un guardado de varios segundos dejaba el
   resultado (o el error) sin nadie que lo viera. Al cerrar, el foco vuelve
   al control que lo abrió, aunque la pantalla se haya repintado debajo.
   ------------------------------------------------------------------------- */

let secuencia = 0;

/** Error con campo: el servidor o la validación local dicen qué campo falló. */
export class ErrorCampo extends Error {
  constructor(campo, mensaje) { super(mensaje); this.campo = campo; }
}

function campoHtml(c, valor, pre) {
  const id = `${pre}-${c.nombre}`;
  const ayuda = c.ayuda ? `<p class="field__hint" id="${id}-ayuda">${esc(c.ayuda)}</p>` : '';
  const desc = c.ayuda ? `aria-describedby="${id}-ayuda"` : '';
  const req = c.obligatorio ? ' <span class="field__required">(obligatorio)</span>' : '';
  const aria = `${desc} ${c.obligatorio ? 'aria-required="true"' : ''}`;
  if (c.tipo === 'check') {
    return `
      <div class="field">
        <label class="check">
          <input type="checkbox" id="${id}" data-campo="${c.nombre}" ${valor ? 'checked' : ''} ${c.deshabilitado ? 'disabled' : ''} ${desc}>
          <span>${esc(c.etiqueta)}</span>
        </label>
        ${ayuda}
      </div>`;
  }
  if (c.tipo === 'select') {
    return `
      <div class="field">
        <label class="field__label" for="${id}">${esc(c.etiqueta)}${req}</label>
        <select class="select" id="${id}" data-campo="${c.nombre}" ${aria}>
          ${c.opciones.map((o) => `<option value="${esc(o.valor)}" ${String(o.valor) === String(valor ?? '') ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
        </select>
        ${ayuda}
      </div>`;
  }
  if (c.tipo === 'area') {
    return `
      <div class="field">
        <label class="field__label" for="${id}">${esc(c.etiqueta)}${req}</label>
        <textarea class="textarea" id="${id}" data-campo="${c.nombre}" rows="${c.filas ?? 3}" maxlength="${c.max ?? 4000}" ${aria}>${esc(valor ?? '')}</textarea>
        ${ayuda}
      </div>`;
  }
  return `
    <div class="field">
      <label class="field__label" for="${id}">${esc(c.etiqueta)}${req}</label>
      <input class="input" id="${id}" data-campo="${c.nombre}" type="${c.tipo === 'correo' ? 'email' : c.tipo === 'fecha' ? 'date' : 'text'}"
             ${c.numerico || c.decimal ? 'inputmode="decimal"' : ''} ${c.decimal ? 'autocomplete="off"' : ''}
             maxlength="${c.max ?? 200}" value="${esc(valor ?? '')}" ${c.tipo === 'correo' ? 'autocomplete="off" spellcheck="false"' : ''} ${aria}>
      ${ayuda}
    </div>`;
}

/**
 * Abre un diálogo. `alGuardar(valores, motivo)` hace la llamada; si lanza, el
 * mensaje se muestra en el formulario (en el campo, si es un ErrorCampo) y el
 * diálogo sigue abierto con lo escrito.
 */
function abrirFormulario({
  titulo, lede = '', contenido = '', campos = [], valores = {}, conMotivo = true,
  motivoObligatorio = false, textoBoton = 'Guardar', peligro = false, alGuardar,
  // Por qué se pide el motivo. Lo de «afecta a mucha gente» solo es cierto en
  // la ronda y las fórmulas; al anular una evaluación sonaba exagerado.
  motivoPorQue = 'la auditoría debe explicar este cambio.',
  volverA: volverAPedido = null, textoEspera = 'Guardando…', validar = null,
}) {
  const pre = `fm${++secuencia}`;
  // Quien abre puede indicar a dónde volver si su botón desaparece al guardar.
  const volverA = volverAPedido ?? selectorDe(document.activeElement);
  let guardando = false;

  const d = document.createElement('dialog');
  d.className = 'modal modal--wide';
  d.setAttribute('aria-labelledby', `${pre}-titulo`);
  if (lede) d.setAttribute('aria-describedby', `${pre}-lede`);
  d.innerHTML = `
    <form class="modal__body" novalidate>
      <h2 class="modal__title" id="${pre}-titulo">${esc(titulo)}</h2>
      ${lede ? `<p class="modal__lede" id="${pre}-lede">${esc(lede)}</p>` : ''}
      <fieldset class="modal__campos">
        <legend class="sr-only">${esc(titulo)}</legend>
        <div class="modal__scroll">
          ${contenido}
          ${campos.map((c) => campoHtml(c, valores[c.nombre], pre)).join('')}
          ${conMotivo ? campoHtml({
            nombre: '__motivo', etiqueta: motivoObligatorio ? 'Motivo' : 'Motivo (opcional)', tipo: 'area', filas: 2, max: 500,
            obligatorio: motivoObligatorio,
            ayuda: 'Queda en la auditoría junto al cambio.',
          }, '', pre) : ''}
        </div>
      </fieldset>
      <p class="callout callout--danger form-error" role="alert"></p>
      <div class="modal__actions">
        <button type="button" class="btn btn--ghost" data-close>Cancelar</button>
        <button type="submit" class="btn ${peligro ? 'btn--danger' : 'btn--primary'}">${esc(textoBoton)}</button>
      </div>
    </form>`;
  document.body.appendChild(d);
  bindModal(d);

  // Escape y el fondo no cierran mientras se guarda.
  d.addEventListener('cancel', (e) => { if (guardando) e.preventDefault(); });
  d.addEventListener('click', (e) => { if (guardando && e.target === d) e.stopImmediatePropagation(); }, true);
  d.addEventListener('close', () => {
    d.remove();
    const destino = volverA ? document.querySelector(volverA) : null;
    (destino ?? document.getElementById('contenido'))?.focus({ preventScroll: Boolean(destino) });
  });

  const form = d.querySelector('form');
  const error = form.querySelector('.form-error');
  const bloquear = (si) => {
    guardando = si;
    form.querySelector('fieldset').disabled = si;
    form.querySelector('[data-close]').disabled = si;
  };

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (guardando) return;
    clearFieldErrors(form);
    error.textContent = '';
    const leidos = {};
    let falla = null;
    for (const c of campos) {
      const control = form.querySelector(`[data-campo="${c.nombre}"]`);
      const v = c.tipo === 'check' ? control.checked : control.value.trim();
      if (c.obligatorio && !v) { setFieldError(control, 'Este campo es obligatorio.'); falla = falla ?? control; }
      if (c.numerico && v !== '' && !Number.isFinite(Number(v))) { setFieldError(control, 'Escribe un número.'); falla = falla ?? control; }
      leidos[c.nombre] = v;
    }
    // Reglas entre campos o de formato que no necesitan al servidor: su
    // respuesta tarda medio minuto y no hay por qué esperarla para esto.
    for (const [nombre, mensaje] of Object.entries(validar?.(leidos) ?? {})) {
      const control = form.querySelector(`[data-campo="${nombre}"]`);
      if (!control || !mensaje) continue;
      setFieldError(control, mensaje);
      falla = falla ?? control;
    }
    // Todos los errores a la vez: corregir uno y descubrir el siguiente al
    // volver a enviar es una vuelta de más.
    const campoMotivo = conMotivo ? form.querySelector('[data-campo="__motivo"]') : null;
    const motivo = campoMotivo ? campoMotivo.value.trim() : '';
    if (motivoObligatorio && !motivo) {
      setFieldError(campoMotivo, `Escribe el motivo: ${motivoPorQue}`);
      falla = falla ?? campoMotivo;
    }
    if (falla) { falla.focus(); return; }
    const boton = form.querySelector('[type=submit]');
    bloquear(true);
    try {
      await withBusy(boton, () => alGuardar(leidos, motivo), { label: textoEspera });
      bloquear(false);
      closeModal(d);
    } catch (e) {
      bloquear(false);
      if (!d.isConnected) { toast(`No se guardó: ${e.message}`, 'error'); return; }
      const control = e.campo ? form.querySelector(`[data-campo="${e.campo}"]`) : null;
      if (control) { setFieldError(control, e.message); control.focus(); }
      else { error.textContent = e.message; boton.focus(); }
    }
  });

  openModal(d);
}

/** Solo los campos que cambiaron, para no auditar lo que nadie tocó. */
function diferencias(antes, despues) {
  const out = {};
  for (const [k, v] of Object.entries(despues)) {
    const a = antes[k];
    if (typeof v === 'boolean' ? Boolean(a) !== v : String(a ?? '') !== String(v ?? '')) out[k] = v;
  }
  return out;
}

const opcionesPersonas = (vacio, filtro = () => true) => [
  { valor: '', label: vacio },
  ...personas().filter((p) => p.activo !== false).filter(filtro).sort(ordenNombre).map((p) => ({ valor: p.id, label: p.nombre })),
];

/** El conteo de una lista filtrada se anuncia cuando la persona deja de escribir, no en cada tecla. */
function anunciarDespues(el, texto) {
  clearTimeout(el._espera);
  el._espera = setTimeout(() => { el.textContent = texto; }, 400);
}

/* =========================================================================
   PERSONAS
   ========================================================================= */

const filtroPersonas = { texto: '', lider: '', estado: 'visibles' };

export function vistaAdminPersonas({ sesion }) {
  const html = `
    ${cabecera('#/admin/personas', 'Personas', 'Quién entra, con qué cargo se evalúa, en qué área está y quién es su líder.')}
    <section class="section" aria-labelledby="t-personas">
      <div class="section__head">
        <h2 class="section__title" id="t-personas">Todas las personas</h2>
        <button type="button" class="btn btn--primary btn--sm" data-nueva>Agregar persona</button>
      </div>
      <div class="toolbar toolbar--filtros">
        <div class="field field--sin-margen toolbar__grow">
          <label class="field__label" for="fp-texto">Buscar</label>
          <input class="input" id="fp-texto" type="search" placeholder="Nombre o correo" value="${esc(filtroPersonas.texto)}">
        </div>
        <div class="field field--sin-margen">
          <label class="field__label" for="fp-lider">Líder</label>
          <select class="select" id="fp-lider">
            <option value="">Todos</option>
            <option value="__sin" ${filtroPersonas.lider === '__sin' ? 'selected' : ''}>Sin líder</option>
            ${lideres().map((l) => `<option value="${esc(l.id)}" ${filtroPersonas.lider === l.id ? 'selected' : ''}>${esc(l.nombre)}</option>`).join('')}
          </select>
        </div>
        <div class="field field--sin-margen">
          <label class="field__label" for="fp-estado">Estado</label>
          <select class="select" id="fp-estado">
            ${[['visibles', 'Visibles y activas'], ['ocultas', 'Ocultas'], ['inactivas', 'Inactivas'], ['todas', 'Todas']]
              .map(([v, l]) => `<option value="${v}" ${filtroPersonas.estado === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
      </div>
      <p class="section__note" id="fp-conteo" role="status"></p>
      <div class="table-wrap table-wrap--sticky">
        <table class="table">
          <caption class="sr-only">Personas con su cargo, área, líder y estado.</caption>
          <thead><tr>
            <th scope="col">Persona</th><th scope="col">Área y líder</th><th scope="col">Estado</th>
            <th scope="col"><span class="sr-only">Acciones</span></th>
          </tr></thead>
          <tbody id="fp-cuerpo"></tbody>
        </table>
      </div>
    </section>`;

  return {
    html,
    montado(raiz) {
      const cuerpo = raiz.querySelector('#fp-cuerpo');
      const conteo = raiz.querySelector('#fp-conteo');
      const pintar = ({ anunciar = false } = {}) => {
        const t = filtroPersonas.texto.toLowerCase();
        const lista = personas().filter((p) => {
          if (t && !`${p.nombre} ${p.correo ?? ''}`.toLowerCase().includes(t)) return false;
          if (filtroPersonas.lider === '__sin' && p.lider_id) return false;
          if (filtroPersonas.lider && filtroPersonas.lider !== '__sin' && p.lider_id !== filtroPersonas.lider) return false;
          if (filtroPersonas.estado === 'visibles' && (p.oculto || p.activo === false)) return false;
          if (filtroPersonas.estado === 'ocultas' && !p.oculto) return false;
          if (filtroPersonas.estado === 'inactivas' && p.activo !== false) return false;
          return true;
        }).sort(ordenNombre);
        const texto = `${lista.length} de ${plural(personas().length, 'persona', 'personas')}.`;
        if (anunciar) anunciarDespues(conteo, texto); else conteo.textContent = texto;
        cuerpo.innerHTML = lista.length ? lista.map((p) => {
          const c = cargo(p.cargo_id);
          return `
            <tr class="table__row">
              <th scope="row" class="table__rowhead">
                ${c ? `<a href="#/persona/${esc(p.id)}">${esc(p.nombre)}</a>` : esc(p.nombre)}
                <span class="linea-aparte text-xs text-muted">${esc(p.correo ?? '')}</span>
                <span class="linea-aparte text-xs text-muted">${esc(c?.nombre ?? 'Sin cargo')}</span>
              </th>
              <td class="text-sm">${p.area ? esc(p.area) : '<span class="text-muted">Sin área</span>'}
                <span class="linea-aparte text-xs text-muted">${p.lider_id ? `Líder: ${esc(nombreDe(p.lider_id))}` : 'Sin líder'}</span></td>
              <td>${estadoHtml(p, { femenino: true })}</td>
              <td class="acciones">
                <button type="button" class="btn btn--secondary btn--sm" data-editar="${esc(p.id)}">Editar<span class="sr-only"> a ${esc(p.nombre)}</span></button>
                <button type="button" class="btn btn--ghost btn--sm" data-historial="${esc(p.id)}">Historial<span class="sr-only"> de ${esc(p.nombre)}</span></button>
              </td>
            </tr>`;
        }).join('') : `<tr><td colspan="4">${emptyState({ title: 'Ninguna persona coincide con el filtro' })}</td></tr>`;

        cuerpo.querySelectorAll('[data-editar]').forEach((b) => b.addEventListener('click', () => editarPersona(persona(b.dataset.editar), sesion)));
        cuerpo.querySelectorAll('[data-historial]').forEach((b) => b.addEventListener('click', () => verHistorial('persona', b.dataset.historial)));
        sincronizarScrollables(raiz);
      };

      raiz.querySelector('#fp-texto').addEventListener('input', (e) => { filtroPersonas.texto = e.target.value; pintar({ anunciar: true }); });
      raiz.querySelector('#fp-lider').addEventListener('change', (e) => { filtroPersonas.lider = e.target.value; pintar(); });
      raiz.querySelector('#fp-estado').addEventListener('change', (e) => { filtroPersonas.estado = e.target.value; pintar(); });
      raiz.querySelector('[data-nueva]').addEventListener('click', () => editarPersona(null, sesion));
      pintar();
    },
  };
}

function camposPersona(p, sesion) {
  const propia = p?.id === sesion.persona.id;
  return [
    { nombre: 'nombre', etiqueta: 'Nombre', obligatorio: true },
    { nombre: 'correo', etiqueta: 'Correo', tipo: 'correo', obligatorio: true, ayuda: 'Es con el que entra: el código de ingreso llega acá.' },
    {
      nombre: 'cargo_id', etiqueta: 'Cargo', tipo: 'select',
      opciones: [{ valor: '', label: 'Sin cargo (no se evalúa)' }, ...cargos().slice().sort(ordenNombre).map((c) => ({ valor: c.id, label: `${c.nombre} · ${c.area}` }))],
      ayuda: 'Define qué habilidades se le evalúan y en qué nivel.',
    },
    { nombre: 'area', etiqueta: 'Área', max: 80 },
    {
      nombre: 'lider_id', etiqueta: 'Líder', tipo: 'select',
      opciones: [{ valor: '', label: 'Sin líder' }, ...personas()
        .filter((x) => x.activo !== false && x.id !== p?.id)
        .sort(ordenNombre)
        .map((x) => ({ valor: x.id, label: x.area ? `${x.nombre} · ${x.area}` : x.nombre }))],
      ayuda: 'Es quien la ve, califica su desempeño y arma su plan. Si alguien reemplaza al líder un tiempo, cámbialo acá y después devuélvelo.',
    },
    { nombre: 'activo', etiqueta: 'Activa: puede entrar a la herramienta', tipo: 'check', deshabilitado: propia, ayuda: propia ? 'No puedes quitarte el acceso a ti mismo: pídeselo a otra persona que administre.' : 'Desactivar corta también su sesión abierta.' },
    { nombre: 'oculto', etiqueta: 'Oculta: no aparece en ninguna vista de líderes ni pares', tipo: 'check', ayuda: 'No borra nada: se deshace desmarcando.' },
    { nombre: 'admin', etiqueta: 'Administra la herramienta', tipo: 'check', deshabilitado: propia, ayuda: propia ? 'No puedes quitarte la administración a ti mismo: así nunca queda la herramienta sin nadie que la administre.' : 'Ve a toda la organización y puede cambiar cualquier registro.' },
  ];
}

function editarPersona(p, sesion) {
  abrirFormulario({
    titulo: p ? `Editar a ${p.nombre}` : 'Agregar persona',
    campos: camposPersona(p, sesion),
    valores: p ? { ...p, admin: Boolean(p.admin) } : { activo: true, oculto: false, admin: false },
    conMotivo: Boolean(p),
    // La misma regla del servidor (servidor/motor.ts), para no esperar su respuesta.
    validar: (v) => ({
      correo: v.correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.correo) ? 'El correo no tiene un formato válido.' : '',
      lider_id: p && v.lider_id && dependeDe(v.lider_id, p.id)
        ? `${nombreDe(v.lider_id)} depende de ${p.nombre}: no puede ser su líder.` : '',
    }),
    async alGuardar(v, motivo) {
      // Persona y rol de administración en una sola llamada: el servidor
      // guarda todo o nada.
      if (!p) {
        await crear('persona', v);
        toast(`${v.nombre} quedó registrada. Ya puede entrar con su correo.`, 'success');
        return;
      }
      const cambios = diferencias({ ...p, admin: Boolean(p.admin) }, v);
      if (!Object.keys(cambios).length) { toast('No había cambios que guardar.', 'info'); return; }
      await actualizar('persona', p.id, cambios, motivo);
      toast(`Cambios guardados en ${v.nombre}.`, 'success');
    },
  });
}

/** Quienes hoy lideran a alguien, para el filtro de Personas. */
function lideres() {
  const ids = new Set(personas().map((p) => p.lider_id).filter(Boolean));
  return [...ids].map((id) => persona(id)).filter(Boolean).sort(ordenNombre);
}

/** ¿`id` está debajo de `jefeId` en la cadena de líderes? (lo mismo valida el servidor) */
function dependeDe(id, jefeId) {
  const vistos = new Set();
  for (let x = persona(id); x && !vistos.has(x.id); x = persona(x.lider_id)) {
    if (x.id === jefeId) return true;
    vistos.add(x.id);
  }
  return false;
}

/* =========================================================================
   CARGOS — nombre, área y los niveles que cada cargo espera
   =========================================================================
   Los niveles se cambian en la tabla y se guardan juntos con un botón. Guardar
   en cada `change` del selector disparaba un guardado por cada flecha del
   teclado (en Windows, recorrer un select cerrado cambia su valor) y repintaba
   la pantalla debajo del foco.
   ========================================================================= */

const cargosAbiertos = new Set();
const pendientesCargo = new Map();   // cargoId → Map(skillId → nivel nuevo, '' = quitar)

export function vistaAdminCargos() {
  const lista = cargos().slice().sort((a, b) => a.area.localeCompare(b.area, 'es') || ordenNombre(a, b));
  const enUso = (id) => personas().filter((p) => p.cargo_id === id && p.activo !== false).length;

  const html = `
    ${cabecera('#/admin/cargos', 'Cargos', 'Qué habilidades se evalúan en cada cargo y en qué nivel se esperan.')}
    <section class="section" aria-labelledby="t-cargos">
      <div class="section__head">
        <h2 class="section__title" id="t-cargos">Todos los cargos</h2>
        <button type="button" class="btn btn--primary btn--sm" data-nuevo>Agregar cargo</button>
      </div>
      <p class="section__note">${plural(lista.length, 'cargo', 'cargos')}. Abre uno para ver y cambiar sus niveles esperados.</p>
      <div class="cargos">
        ${lista.map((c) => `
          <details class="cargo" data-cargo="${esc(c.id)}" ${cargosAbiertos.has(c.id) ? 'open' : ''}>
            <summary class="cargo__resumen">
              ${icon('chevronRight', { className: 'cargo__flecha' })}
              <span class="cargo__nombre"><b>${esc(c.nombre)}</b> <span class="text-xs text-muted">${esc(c.area)}</span></span>
              <span class="insignias">
                <span class="text-xs text-muted">${plural((c.habilidades_todas ?? c.habilidades).length, 'habilidad', 'habilidades')} · ${plural(enUso(c.id), 'persona', 'personas')}</span>
                ${c.oculto ? '<span class="badge badge--neutral">Oculto</span>' : ''}
              </span>
            </summary>
            <div class="cargo__cuerpo" data-cuerpo></div>
          </details>`).join('')}
      </div>
    </section>`;

  return {
    html,
    montado(raiz) {
      const pintarCuerpo = (det) => {
        const c = cargo(det.dataset.cargo);
        const pend = pendientesCargo.get(c.id) ?? new Map();
        pendientesCargo.set(c.id, pend);
        const actuales = c.habilidades_todas ?? c.habilidades;
        const filas = actuales
          .map((h) => ({ ...h, s: skill(h.skill_id) }))
          .sort((a, b) => (a.s?.tipo ?? '').localeCompare(b.s?.tipo ?? '') || (a.s?.nombre ?? '').localeCompare(b.s?.nombre ?? '', 'es'));
        const usadas = new Set(filas.map((f) => f.skill_id));
        // Funciones: solo las del área del cargo, porque la misma función puede
        // estar descrita distinto en otra área. Hard y soft skills: todas.
        const disponibles = catalogo().filter((s) => !usadas.has(s.id) && s.activa !== false && !s.oculto
            && (s.tipo !== 'Funcion' || s.departamento === c.area))
          .sort((a, b) => a.tipo.localeCompare(b.tipo) || a.nombre.localeCompare(b.nombre, 'es'));
        const sinFunciones = !catalogo().some((s) => s.tipo === 'Funcion' && s.departamento === c.area && s.activa !== false && !s.oculto);
        const grupos = CATEGORIAS
          .map((cat) => ({ cat, lista: disponibles.filter((s) => s.tipo === cat.key) }))
          .filter((g) => g.lista.length);
        const n = pend.size;

        det.querySelector('[data-cuerpo]').innerHTML = `
          <div class="btn-group">
            <button type="button" class="btn btn--secondary btn--sm" data-editar-cargo="${esc(c.id)}">Editar cargo</button>
            <button type="button" class="btn btn--ghost btn--sm" data-historial-cargo="${esc(c.id)}">Historial</button>
          </div>
          <form class="toolbar cargo__agregar" data-agregar novalidate>
            <div class="field field--sin-margen toolbar__grow">
              <label class="field__label" for="ag-${esc(c.id)}">Agregar una habilidad</label>
              <select class="select" id="ag-${esc(c.id)}" data-skill-nueva aria-describedby="agh-${esc(c.id)}">
                <option value="">Elige del catálogo</option>
                ${grupos.map((g) => `<optgroup label="${esc(g.cat.label)}">${g.lista
                  .map((s) => `<option value="${esc(s.id)}">${esc(s.nombre)}${s.departamento && s.tipo !== 'Funcion' ? ` · ${esc(s.departamento)}` : ''}</option>`).join('')}</optgroup>`).join('')}
              </select>
              <p class="field__hint" id="agh-${esc(c.id)}">${sinFunciones
                ? `El catálogo no tiene funciones del área ${esc(c.area)}. Agrégalas en Catálogo o impórtalas.`
                : `Funciones: solo las del área ${esc(c.area)}. Hard y soft skills: de cualquier área.`}</p>
            </div>
            <div class="field field--sin-margen">
              <label class="field__label" for="agn-${esc(c.id)}">Nivel esperado</label>
              <select class="select" id="agn-${esc(c.id)}" data-nivel-nuevo>
                ${NIVELES.map((nv) => `<option value="${nv}">${esc(NIVEL_ES[nv])}</option>`).join('')}
              </select>
            </div>
            <button type="submit" class="btn btn--secondary" data-agregar-boton="${esc(c.id)}">Agregar</button>
          </form>
          <div class="table-wrap">
            <table class="table">
              <caption class="sr-only">Habilidades de ${esc(c.nombre)} con el nivel que el cargo espera.</caption>
              <thead><tr><th scope="col">Habilidad</th><th scope="col">Nivel esperado</th><th scope="col"><span class="sr-only">Quitar</span></th></tr></thead>
              <tbody>
                ${filas.map((f) => {
                  const nuevo = pend.get(f.skill_id);
                  const quitada = nuevo === '';
                  const valor = nuevo && !quitada ? nuevo : f.nivel_esperado;
                  const nombre = f.s?.nombre ?? f.skill_id;
                  return `
                  <tr class="${quitada ? 'cargo__fila--quitada' : nuevo ? 'cargo__fila--cambiada' : ''}">
                    <th scope="row" class="table__rowhead">${esc(nombre)}
                      <span class="linea-aparte text-xs text-muted">${esc(CATEGORIAS.find((x) => x.key === f.s?.tipo)?.label ?? '')}</span>
                      ${f.s && (f.s.activa === false || f.s.oculto) ? '<span class="badge badge--neutral">No vigente</span>' : ''}
                      ${quitada ? '<span class="badge badge--warning">Se quitará</span>' : nuevo ? '<span class="badge badge--info">Cambiada</span>' : ''}</th>
                    <td>
                      <label class="sr-only" for="ne-${esc(c.id)}-${esc(f.skill_id)}">Nivel esperado de ${esc(nombre)}</label>
                      <select class="select select--sm" id="ne-${esc(c.id)}-${esc(f.skill_id)}" data-nivel="${esc(f.skill_id)}" ${quitada ? 'disabled' : ''}>
                        ${NIVELES.map((nv) => `<option value="${nv}" ${valor === nv ? 'selected' : ''}>${esc(NIVEL_ES[nv])}</option>`).join('')}
                      </select>
                    </td>
                    <td><button type="button" class="btn btn--ghost btn--sm" data-quitar-skill="${esc(f.skill_id)}" aria-pressed="${quitada}">
                      ${quitada ? 'Conservar' : 'Quitar'}<span class="sr-only"> ${esc(nombre)}</span></button></td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
          <div class="cargo__guardar">
            <p class="text-sm" role="status">${n ? `${plural(n, 'cambio sin guardar', 'cambios sin guardar')}.` : 'Sin cambios pendientes.'}</p>
            <div class="btn-group">
              <button type="button" class="btn btn--ghost" data-descartar="${esc(c.id)}" ${n ? '' : 'disabled'}>Descartar</button>
              <button type="button" class="btn btn--primary" data-guardar-niveles="${esc(c.id)}" ${n ? '' : 'disabled'}>Guardar cambios</button>
            </div>
          </div>`;

        const repintar = (enfocar) => {
          pintarCuerpo(det);
          if (enfocar) det.querySelector(enfocar)?.focus();
        };
        det.querySelector('[data-editar-cargo]').addEventListener('click', () => editarCargo(c));
        det.querySelector('[data-historial-cargo]').addEventListener('click', () => verHistorial('cargo', c.id));
        det.querySelectorAll('[data-nivel]').forEach((sel) => {
          sel.addEventListener('change', () => {
            const original = actuales.find((h) => h.skill_id === sel.dataset.nivel)?.nivel_esperado;
            if (sel.value === original) pend.delete(sel.dataset.nivel); else pend.set(sel.dataset.nivel, sel.value);
            repintar(`#${CSS.escape(sel.id)}`);
          });
        });
        det.querySelectorAll('[data-quitar-skill]').forEach((b) => {
          b.addEventListener('click', () => {
            const sid = b.dataset.quitarSkill;
            if (pend.get(sid) === '') pend.delete(sid); else pend.set(sid, '');
            repintar(`[data-quitar-skill="${CSS.escape(sid)}"]`);
          });
        });
        det.querySelector('[data-descartar]').addEventListener('click', () => { pend.clear(); repintar(`[data-editar-cargo]`); });
        det.querySelector('[data-guardar-niveles]').addEventListener('click', () => {
          const cambios = [...pend.entries()].map(([skillId, nivel]) => ({ skillId, nivel }));
          const quitadas = cambios.filter((x) => x.nivel === '');
          abrirFormulario({
            titulo: `Guardar ${plural(cambios.length, 'cambio', 'cambios')} en ${c.nombre}`,
            lede: quitadas.length
              ? `${plural(quitadas.length, 'habilidad deja', 'habilidades dejan')} de evaluarse en este cargo desde ahora.`
              : 'Los niveles nuevos se usan desde ahora en los cálculos de quienes tienen este cargo.',
            contenido: `<ul class="cambios-lista">${cambios.map((x) => `<li>${esc(skill(x.skillId)?.nombre ?? x.skillId)}: ${
              x.nivel ? `<b>${esc(NIVEL_ES[x.nivel])}</b>` : '<b>se quita</b>'}</li>`).join('')}</ul>`,
            textoBoton: 'Guardar cambios',
            async alGuardar(_v, motivo) {
              // Se vacían ANTES de la llamada: la pantalla se repinta con el
              // dato nuevo mientras la llamada termina, y tiene que repintarse
              // sin pendientes. Si falla, se devuelven.
              const copia = new Map(pend);
              pend.clear();
              try {
                await fijarNivelesEsperados(c.id, cambios, motivo);
              } catch (e) {
                copia.forEach((v, k) => pend.set(k, v));
                throw e;
              }
              toast(`Niveles guardados en ${c.nombre}.`, 'success');
            },
          });
        });
        det.querySelector('[data-agregar]').addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const f = ev.currentTarget;
          const sel = f.querySelector('[data-skill-nueva]');
          clearFieldErrors(f);
          if (!sel.value) { setFieldError(sel, 'Elige una habilidad.'); sel.focus(); return; }
          const sid = sel.value;
          try {
            await withBusy(f.querySelector('[type=submit]'),
              () => fijarNivelesEsperados(c.id, [{ skillId: sid, nivel: f.querySelector('[data-nivel-nuevo]').value }]),
              { label: 'Agregando…' });
            toast(`«${skill(sid)?.nombre}» agregada a ${c.nombre}.`, 'success');
          } catch (e) { toast(`No se agregó: ${e.message}`, 'error'); }
        });
        sincronizarScrollables(det);
      };

      // Un cargo que llega abierto se pinta una sola vez. El navegador dispara
      // `toggle` también al montar un <details open>, y ese segundo pintado
      // borraba el botón «Editar cargo» justo cuando recibía el foco al cerrar
      // el diálogo: el foco caía en <body>.
      const pintados = new WeakSet();
      const pintarUnaVez = (det) => { if (!pintados.has(det)) { pintados.add(det); pintarCuerpo(det); } };
      raiz.querySelectorAll('details.cargo').forEach((det) => {
        if (det.open) pintarUnaVez(det);
        det.addEventListener('toggle', () => {
          if (det.open) { cargosAbiertos.add(det.dataset.cargo); pintarUnaVez(det); }
          else cargosAbiertos.delete(det.dataset.cargo);
        });
      });
      raiz.querySelector('[data-nuevo]').addEventListener('click', () => editarCargo(null));
    },
  };
}

function editarCargo(c) {
  abrirFormulario({
    titulo: c ? `Editar ${c.nombre}` : 'Agregar cargo',
    lede: c ? '' : 'Después ábrelo en la lista para agregarle habilidades y niveles esperados.',
    campos: [
      { nombre: 'nombre', etiqueta: 'Nombre del cargo', obligatorio: true },
      { nombre: 'area', etiqueta: 'Área', obligatorio: true, max: 80 },
      { nombre: 'oculto', etiqueta: 'Oculto: quienes lo tienen dejan de evaluarse con él', tipo: 'check' },
    ],
    valores: c ? { ...c } : { oculto: false },
    conMotivo: Boolean(c),
    async alGuardar(v, motivo) {
      if (!c) {
        const r = await crear('cargo', v);
        cargosAbiertos.add(r.id);
        toast(`Cargo «${v.nombre}» creado.`, 'success');
        return;
      }
      const cambios = diferencias(c, v);
      if (!Object.keys(cambios).length) { toast('No había cambios que guardar.', 'info'); return; }
      await actualizar('cargo', c.id, cambios, motivo);
      toast(`Cambios guardados en ${v.nombre}.`, 'success');
    },
  });
}

/* =========================================================================
   PARES Y EVALUACIONES
   ========================================================================= */

const estadoPares = { evaluado: '', evaluador: '', persona: '', buscar: '', soloSin: false };

export function vistaAdminPares() {
  const adm = administracion() ?? { pares: [] };
  const conCargo = personas().filter((p) => p.cargo_id && p.activo !== false).sort(ordenNombre);
  const porEvaluado = new Map();
  for (const x of adm.pares) {
    if (!porEvaluado.has(x.evaluado_id)) porEvaluado.set(x.evaluado_id, []);
    porEvaluado.get(x.evaluado_id).push(x.evaluador_id);
  }
  const opcion = (p, sel) => `<option value="${esc(p.id)}" ${sel === p.id ? 'selected' : ''}>${esc(p.nombre)}</option>`;

  const html = `
    ${cabecera('#/admin/pares', 'Pares y evaluaciones', `Quién evalúa a quién como par en la ronda ${ronda()?.nombre ?? ''}, y qué evaluaciones recibió cada persona.`)}

    <div class="graficas-par">
      <section class="card admin-bloque" aria-labelledby="t-asignar">
        <h2 class="admin-bloque__titulo" id="t-asignar">Asignar un par</h2>
        <form id="f-par" novalidate>
          <div class="field">
            <label class="field__label" for="par-evaluado">Persona evaluada</label>
            <select class="select" id="par-evaluado">
              <option value="">Elige</option>
              ${conCargo.map((p) => opcion(p, estadoPares.evaluado)).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field__label" for="par-evaluador">La evalúa como par</label>
            <select class="select" id="par-evaluador">
              <option value="">Elige</option>
              ${personas().filter((p) => p.activo !== false).sort(ordenNombre).map((p) => opcion(p, estadoPares.evaluador)).join('')}
            </select>
          </div>
          <button type="submit" class="btn btn--primary">Asignar</button>
        </form>
      </section>

      <section class="card admin-bloque" aria-labelledby="t-recibidas">
        <h2 class="admin-bloque__titulo" id="t-recibidas">Evaluaciones recibidas</h2>
        <div class="field">
          <label class="field__label" for="ev-persona">Persona</label>
          <select class="select" id="ev-persona">
            <option value="">Elige una persona</option>
            ${conCargo.map((p) => opcion(p, estadoPares.persona)).join('')}
          </select>
        </div>
        <p class="section__note" id="ev-estado" role="status"></p>
        <div id="ev-zona"></div>
      </section>
    </div>

    <section class="section" aria-labelledby="t-pares">
      <div class="section__head"><h2 class="section__title" id="t-pares">Asignaciones de esta ronda</h2></div>
      <!-- La pregunta de la administración es «quién no tiene pares todavía»: se
           responde con un filtro, no recorriendo doscientas filas. -->
      <div class="toolbar toolbar--filtros">
        <div class="field">
          <label class="field__label" for="par-buscar">Buscar persona</label>
          <input class="input" id="par-buscar" type="search" autocomplete="off" value="${esc(estadoPares.buscar ?? '')}">
        </div>
        <label class="check"><input type="checkbox" id="par-sin" ${estadoPares.soloSin ? 'checked' : ''}><span>Solo quienes no tienen pares</span></label>
      </div>
      <p class="section__note" id="par-cuenta" role="status"></p>
      <div class="table-wrap table-wrap--sticky">
        <table class="table">
          <caption class="sr-only">Cada persona evaluada con quienes la evalúan como par.</caption>
          <thead><tr><th scope="col">Persona evaluada</th><th scope="col">Pares que la evalúan</th></tr></thead>
          <tbody>
            ${conCargo.map((p) => {
              const ps = porEvaluado.get(p.id) ?? [];
              return `<tr data-nombre="${esc(p.nombre.toLowerCase())}" data-sin="${ps.length ? '' : '1'}">
                <th scope="row" class="table__rowhead">${esc(p.nombre)}</th>
                <td>${ps.length ? `<ul class="chips">${ps.map((ev) => `
                  <li class="chip">${esc(nombreDe(ev))}
                    <button type="button" class="chip__quitar" data-quitar="${esc(ev)}|${esc(p.id)}"
                            aria-label="Quitar a ${esc(nombreDe(ev))} como par de ${esc(p.nombre)}">${icon('close')}</button>
                  </li>`).join('')}</ul>` : '<span class="badge badge--warning">Sin pares asignados</span>'}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </section>`;

  return {
    html,
    montado(raiz) {
      const filas = [...raiz.querySelectorAll('tr[data-nombre]')];
      const cuenta = raiz.querySelector('#par-cuenta');
      const sinNorm = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      const filtrar = (anunciar) => {
        const q = sinNorm(raiz.querySelector('#par-buscar').value.trim());
        const solo = raiz.querySelector('#par-sin').checked;
        let n = 0;
        filas.forEach((tr) => {
          const ve = (!q || sinNorm(tr.dataset.nombre).includes(q)) && (!solo || tr.dataset.sin);
          tr.hidden = !ve; if (ve) n += 1;
        });
        const sin = filas.filter((tr) => tr.dataset.sin).length;
        const texto = `${n} de ${filas.length} personas · ${sin} sin pares asignados.`;
        if (anunciar) anunciarDespues(cuenta, texto); else cuenta.textContent = texto;
      };
      raiz.querySelector('#par-buscar').addEventListener('input', (e) => { estadoPares.buscar = e.target.value; filtrar(true); });
      raiz.querySelector('#par-sin').addEventListener('change', (e) => { estadoPares.soloSin = e.target.checked; filtrar(true); });
      filtrar(false);

      const fPar = raiz.querySelector('#f-par');
      fPar.querySelector('#par-evaluado').addEventListener('change', (e) => { estadoPares.evaluado = e.target.value; });
      fPar.querySelector('#par-evaluador').addEventListener('change', (e) => { estadoPares.evaluador = e.target.value; });
      fPar.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        clearFieldErrors(fPar);
        const evaluado = fPar.querySelector('#par-evaluado');
        const evaluador = fPar.querySelector('#par-evaluador');
        if (!evaluado.value) { setFieldError(evaluado, 'Elige a la persona evaluada.'); evaluado.focus(); return; }
        if (!evaluador.value) { setFieldError(evaluador, 'Elige quién la evalúa.'); evaluador.focus(); return; }
        if (evaluado.value === evaluador.value) { setFieldError(evaluador, 'Nadie puede ser su propio par.'); evaluador.focus(); return; }
        const [a, b] = [evaluador.value, evaluado.value];
        try {
          // La persona evaluada queda elegida: asignar varios pares a la misma
          // persona es el caso común. Solo se limpia quien evalúa.
          await withBusy(fPar.querySelector('[type=submit]'), () => asignarPar(a, b, true), { label: 'Asignando…' });
          estadoPares.evaluador = '';
          toast(`${nombreDe(a)} evaluará a ${nombreDe(b)} como par.`, 'success');
        } catch (e) { toast(`No se asignó: ${e.message}`, 'error'); }
      });

      raiz.querySelectorAll('[data-quitar]').forEach((b) => b.addEventListener('click', async () => {
        const [evaluador, evaluado] = b.dataset.quitar.split('|');
        try {
          await withBusy(b, () => asignarPar(evaluador, evaluado, false), { label: 'Quitando…' });
          toast(`${nombreDe(evaluador)} ya no evalúa a ${nombreDe(evaluado)}.`, 'success', {
            accion: { texto: 'Deshacer', alHacer: () => asignarPar(evaluador, evaluado, true) },
          });
        } catch (e) { toast(`No se quitó: ${e.message}`, 'error'); }
      }));

      const zona = raiz.querySelector('#ev-zona');
      const estado = raiz.querySelector('#ev-estado');
      const pintarRecibidas = () => {
        const id = estadoPares.persona;
        if (!id) { zona.innerHTML = ''; estado.textContent = ''; return; }
        const grupos = recibidas(id);
        estado.textContent = grupos.length
          ? `${plural(grupos.length, 'evaluación recibida', 'evaluaciones recibidas')} en esta ronda.`
          : 'Todavía no recibió evaluaciones en esta ronda.';
        zona.innerHTML = grupos.length ? `
          <div class="table-wrap">
            <table class="table">
              <caption class="sr-only">Evaluaciones recibidas por ${esc(nombreDe(id))}, por evaluador.</caption>
              <thead><tr><th scope="col">Evaluador</th><th scope="col">Como</th><th scope="col">Respuestas</th><th scope="col"><span class="sr-only">Acciones</span></th></tr></thead>
              <tbody>
                ${grupos.map((g) => `<tr>
                  <th scope="row" class="table__rowhead">${esc(nombreDe(g.evaluador) || g.evaluador)}</th>
                  <td class="text-sm">${esc({ Employee: 'Autoevaluación', Leader: 'Líder', Peer: 'Par' }[g.rol] ?? g.rol)}</td>
                  <td class="numeric">${g.n}</td>
                  <td><button type="button" class="btn btn--ghost btn--sm" data-anular="${esc(g.evaluador)}|${esc(g.rol)}">Anular<span class="sr-only"> la evaluación de ${esc(nombreDe(g.evaluador))}</span></button></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>` : '';
        zona.querySelectorAll('[data-anular]').forEach((b) => b.addEventListener('click', () => {
          const [evaluador, rol] = b.dataset.anular.split('|');
          abrirFormulario({
            titulo: `Anular la evaluación de ${nombreDe(evaluador)}`,
            lede: `Sus respuestas sobre ${nombreDe(id)} dejan de contar en los cálculos. No se borran: quedan en el Excel marcadas como anuladas, y se pueden volver a enviar mientras la ronda esté abierta.`,
            textoBoton: 'Anular',
            peligro: true,
            motivoObligatorio: true,
            async alGuardar(_v, motivo) {
              await anularEvaluacion(id, evaluador, rol, motivo);
              toast(`Evaluación de ${nombreDe(evaluador)} anulada.`, 'success', {
                accion: { texto: 'Deshacer', alHacer: () => anularEvaluacion(id, evaluador, rol, 'Deshecho al anular', false) },
              });
            },
          });
        }));
        sincronizarScrollables(zona);
      };
      raiz.querySelector('#ev-persona').addEventListener('change', (e) => { estadoPares.persona = e.target.value; pintarRecibidas(); });
      pintarRecibidas();
      sincronizarScrollables(raiz);
    },
  };
}

/** Evaluaciones de una persona agrupadas por evaluador y rol (dato de admin). */
function recibidas(personaId) {
  const m = new Map();
  for (const e of evaluacionesDe(personaId)) {
    // Lo evaluado por quien administra llega como 'yo'; acá hace falta el id.
    const evaluador = e.evaluador === 'yo' ? usuarioId() : e.evaluador;
    const k = `${evaluador}|${e.rol}`;
    m.set(k, { evaluador, rol: e.rol, n: (m.get(k)?.n ?? 0) + 1 });
  }
  return [...m.values()].sort((a, b) => a.rol.localeCompare(b.rol));
}

/* =========================================================================
   RONDA Y AJUSTES
   ========================================================================= */

const ETIQUETA_CONFIG = {
  ronda_id: 'Identificador de la ronda',
  ronda_nombre: 'Nombre de la ronda',
  ronda_inicio: 'Inicio',
  ronda_cierre: 'Cierre',
  ronda_abierta: 'Ronda abierta',
  sesion_horas: 'Duración de la sesión (horas)',
  codigo_minutos: 'Vigencia del código de ingreso (minutos)',
  codigo_intentos: 'Intentos antes de invalidar un código',
  codigo_espera_segundos: 'Espera mínima entre dos códigos (segundos)',
  codigo_max_hora: 'Códigos por correo y por hora',
  nombre_herramienta: 'Nombre en los correos',
  ia_clave: 'Clave de servicio de la IA (n8n)',
  ia_max_hora: 'Sugerencias de IA por líder y por hora',
  ia_al_aprobar: 'Brechas que se piden solas a la IA al aprobar',
};

// Lo que falta en la ronda, para decidir antes de cerrarla.
function faltantesRonda() {
  const conCargo = personas().filter((p) => p.cargo_id && p.activo !== false && !p.oculto);
  const sinAuto = conCargo.filter((p) => !evaluacionesDe(p.id).some((e) => e.rol === 'Employee'));
  const sinLider = conCargo.filter((p) => !evaluacionesDe(p.id).some((e) => e.rol === 'Leader'));
  return { personas: conCargo.length, sinAuto, sinLider };
}

// Límites de los ajustes numéricos. Sin ellos se podía guardar, por ejemplo,
// 0 sugerencias de IA por hora (la IA quedaba apagada para todos los líderes)
// o una sesión de 0 horas (nadie podía entrar).
const RANGO_CONFIG = {
  sesion_horas: [1, 24],
  codigo_minutos: [1, 60],
  codigo_intentos: [1, 10],
  codigo_espera_segundos: [0, 600],
  codigo_max_hora: [1, 30],
  ia_max_hora: [1, 500],
  ia_al_aprobar: [0, 20],
};

const FECHAS = new Set(['ronda_inicio', 'ronda_cierre']);
const DE_RONDA = ['ronda_nombre', 'ronda_inicio', 'ronda_cierre'];
const fechaLegible = (v) => {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? new Date(`${v}T12:00:00`) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' }) : String(v ?? '');
};

export function vistaAdminRonda() {
  const config = administracion()?.config ?? [];
  const abierta = ronda()?.abierta;
  const f = faltantesRonda();
  const nombres = (lista) => lista.slice(0, 6).map((p) => p.nombre).join(', ') + (lista.length > 6 ? ` y ${lista.length - 6} más` : '');
  const filaAjuste = (c) => `<tr>
      <th scope="row" class="table__rowhead">${esc(ETIQUETA_CONFIG[c.clave] ?? c.clave)}
        ${c.nota ? `<span class="linea-aparte text-sm text-muted">${esc(c.nota)}</span>` : ''}</th>
      <td>${esc(FECHAS.has(c.clave) ? fechaLegible(c.valor) : String(c.valor ?? ''))}</td>
      <td>${c.secreta
        // La clave de servicio de n8n se pone solo en el Excel: el servidor no la manda ni deja cambiarla aquí.
        ? '<span class="text-sm text-muted">Se cambia en el Excel</span>'
        : `<button type="button" class="btn btn--ghost btn--sm" data-config="${esc(c.clave)}">Cambiar<span class="sr-only"> ${esc(ETIQUETA_CONFIG[c.clave] ?? c.clave)}</span></button>`}</td>
    </tr>`;
  const tablaAjustes = (lista, titulo) => `
      <div class="table-wrap">
        <table class="table">
          <caption class="sr-only">${esc(titulo)}</caption>
          <thead><tr><th scope="col">Ajuste</th><th scope="col">Valor</th><th scope="col"><span class="sr-only">Acciones</span></th></tr></thead>
          <tbody>${lista.map(filaAjuste).join('')}</tbody>
        </table>
      </div>`;
  // El identificador nunca se edita a mano: cambiarlo empieza una ronda nueva y
  // eso tiene su propio botón, con la consecuencia escrita.
  const deRonda = config.filter((c) => DE_RONDA.includes(c.clave));
  const deIngreso = config.filter((c) => !DE_RONDA.includes(c.clave) && !['ronda_id', 'ronda_abierta'].includes(c.clave));

  const html = `
    ${cabecera('#/admin/ronda', 'Ronda y ajustes', 'Abrir, cerrar o empezar una ronda, y los ajustes del ingreso.')}
    <section class="section" aria-labelledby="t-estado-ronda">
      <div class="section__head"><h2 class="section__title" id="t-estado-ronda">Ronda ${esc(ronda()?.nombre ?? '')}</h2></div>
      <div class="card ronda-estado">
        <div>
          <p>${abierta
            ? '<span class="badge badge--success">Abierta</span> Las personas pueden enviar y cambiar evaluaciones.'
            : '<span class="badge badge--warning">Cerrada</span> Nadie puede enviar ni cambiar evaluaciones. Los resultados siguen visibles.'}
            ${(() => {
              const propias = rondaAreas().filter((a) => a.estado);
              return propias.length ? `<span class="linea-aparte text-sm text-muted">Excepto ${propias.length === 1 ? 'el área' : 'las áreas'}
                ${esc(propias.map((a) => `${a.area} (${a.abierta ? 'abierta' : 'cerrada'})`).join(', '))}, que ${propias.length === 1 ? 'tiene' : 'tienen'} su propio estado.</span>` : '';
            })()}</p>
          <p class="text-sm">${f.sinAuto.length || f.sinLider.length
            ? `De ${f.personas} personas con cargo, <b>${f.sinAuto.length}</b> no tienen autoevaluación y <b>${f.sinLider.length}</b> no tienen la evaluación de su líder.`
            : `Las ${f.personas} personas con cargo tienen autoevaluación y evaluación de su líder.`}</p>
        </div>
        <button type="button" class="btn ${abierta ? 'btn--danger' : 'btn--primary'}" data-alternar>
          ${abierta ? 'Cerrar la ronda' : 'Abrir la ronda'}
        </button>
      </div>
      ${deRonda.length ? tablaAjustes(deRonda, 'Datos de la ronda actual') : ''}
    </section>

    <section class="section" aria-labelledby="t-areas-ronda">
      <div class="section__head"><h2 class="section__title" id="t-areas-ronda">Calendario por área</h2></div>
      <p class="section__note">No toda la empresa empieza y termina al mismo tiempo. Cada área puede tener sus fechas y
        abrir o cerrar por su cuenta; lo que no defina lo toma de la ronda. Cerrar un área impide enviar o cambiar
        evaluaciones y planes de sus personas.</p>
      <div class="table-wrap">
        <table class="table">
          <caption class="sr-only">Cada área con sus fechas, su estado y cuántas personas tiene.</caption>
          <thead><tr><th scope="col">Área</th><th scope="col">Inicio</th><th scope="col">Cierre</th>
            <th scope="col">Estado</th><th scope="col"><span class="sr-only">Acciones</span></th></tr></thead>
          <tbody>${rondaAreas().map((a) => {
            const n = personas().filter((p) => p.activo !== false && !p.oculto && (p.area || cargo(p.cargo_id)?.area) === a.area).length;
            return `<tr>
              <th scope="row" class="table__rowhead">${esc(a.area)}<span class="linea-aparte text-xs text-muted">${plural(n, 'persona', 'personas')}</span></th>
              <td class="text-sm">${esc(fechaLegible(a.inicio) || '—')}</td>
              <td class="text-sm">${esc(fechaLegible(a.cierre) || '—')}</td>
              <td><span class="badge ${a.abierta ? 'badge--success' : 'badge--warning'}">${a.abierta ? 'Abierta' : 'Cerrada'}</span>
                ${a.propia ? '' : '<span class="linea-aparte text-xs text-muted">Como la ronda</span>'}</td>
              <td class="acciones"><button type="button" class="btn btn--ghost btn--sm" data-area="${esc(a.area)}">Cambiar<span class="sr-only"> el calendario de ${esc(a.area)}</span></button></td>
            </tr>`;
          }).join('')}</tbody>
        </table>
      </div>
    </section>

    <section class="section" aria-labelledby="t-nueva">
      <div class="section__head">
        <h2 class="section__title" id="t-nueva">Empezar una ronda nueva</h2>
        <button type="button" class="btn btn--secondary btn--sm" data-nueva>Empezar una ronda nueva</button>
      </div>
      <p class="section__note">
        Las evaluaciones y los pares de «${esc(ronda()?.nombre ?? '')}» dejan de mostrarse; los planes
        de desarrollo se conservan. Nada se borra: todo sigue en el Excel.
      </p>
    </section>

    <section class="section" aria-labelledby="t-ajustes">
      <div class="section__head"><h2 class="section__title" id="t-ajustes">Ajustes del ingreso</h2></div>
      <p class="section__note">Cómo funcionan el código por correo y la sesión. Rara vez hace falta cambiarlos.</p>
      ${tablaAjustes(deIngreso, 'Ajustes del ingreso con su valor actual')}
    </section>`;

  const listaFaltan = f.sinAuto.length || f.sinLider.length ? `
    <ul class="cambios-lista">
      ${f.sinAuto.length ? `<li><b>${f.sinAuto.length}</b> sin autoevaluación: ${esc(nombres(f.sinAuto))}.</li>` : ''}
      ${f.sinLider.length ? `<li><b>${f.sinLider.length}</b> sin evaluación de su líder: ${esc(nombres(f.sinLider))}.</li>` : ''}
    </ul>` : '';

  return {
    html,
    montado(raiz) {
      raiz.querySelector('[data-alternar]').addEventListener('click', () => {
        abrirFormulario({
          titulo: abierta ? 'Cerrar la ronda' : 'Abrir la ronda',
          lede: abierta
            ? 'Desde ahora nadie podrá enviar ni cambiar evaluaciones. Se puede volver a abrir.'
            : 'Las personas podrán enviar y cambiar evaluaciones.',
          contenido: abierta ? listaFaltan : '',
          motivoObligatorio: abierta,
          motivoPorQue: 'este cambio afecta a mucha gente y la auditoría debe explicarlo.',
          textoBoton: abierta ? 'Cerrar la ronda' : 'Abrir la ronda',
          peligro: abierta,
          async alGuardar(_v, motivo) {
            await actualizar('config', 'ronda_abierta', { valor: !abierta }, motivo);
            toast(abierta ? 'Ronda cerrada.' : 'Ronda abierta.', 'success');
          },
        });
      });
      raiz.querySelector('[data-nueva]').addEventListener('click', () => {
        const n = personas().filter((p) => p.cargo_id).reduce((a, p) => a + (evaluacionesDe(p.id).length ? 1 : 0), 0);
        abrirFormulario({
          titulo: 'Empezar una ronda nueva',
          lede: `Las evaluaciones de ${n} personas y los pares de «${ronda()?.nombre ?? ''}» dejarán de mostrarse a todos. Quedan en el Excel, pero desde aquí no se pueden recuperar. Los planes de desarrollo no cambian.`,
          campos: [
            { nombre: 'nombre', etiqueta: 'Nombre de la ronda nueva', obligatorio: true, max: 80, ayuda: 'Por ejemplo: Ronda 2027-1. Es lo que ve todo el mundo.' },
            { nombre: 'inicio', etiqueta: 'Inicio', tipo: 'fecha' },
            { nombre: 'cierre', etiqueta: 'Cierre previsto', tipo: 'fecha' },
          ],
          motivoObligatorio: true,
          motivoPorQue: 'este cambio afecta a mucha gente y la auditoría debe explicarlo.',
          validar: (v) => ({
            cierre: v.inicio && v.cierre && v.cierre < v.inicio ? 'El cierre no puede ser antes del inicio.' : '',
          }),
          textoBoton: 'Empezar la ronda nueva',
          peligro: true,
          async alGuardar(v, motivo) {
            if (v.nombre === ronda()?.nombre) throw new ErrorCampo('nombre', 'Ponle un nombre distinto al de la ronda actual.');
            // El identificador lo arma la herramienta: nadie tiene que inventarlo.
            const id = `R${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Date.now().toString(36).slice(-4)}`;
            await actualizar('config', 'ronda_id', { valor: id }, motivo);
            await actualizar('config', 'ronda_nombre', { valor: v.nombre }, motivo);
            if (v.inicio) await actualizar('config', 'ronda_inicio', { valor: v.inicio }, motivo);
            if (v.cierre) await actualizar('config', 'ronda_cierre', { valor: v.cierre }, motivo);
            if (!abierta) await actualizar('config', 'ronda_abierta', { valor: true }, motivo);
            toast(`Ronda «${v.nombre}» iniciada.`, 'success');
          },
        });
      });
      raiz.querySelectorAll('[data-area]').forEach((b) => b.addEventListener('click', () => {
        const a = rondaAreas().find((x) => x.area === b.dataset.area);
        if (!a) return;
        const general = ronda();
        abrirFormulario({
          titulo: `Calendario de ${a.area}`,
          lede: `Vacío = lo de la ronda (${fechaLegible(general?.inicio) || 'sin inicio'} a ${fechaLegible(general?.cierre) || 'sin cierre'}, ${general?.abierta ? 'abierta' : 'cerrada'}).`,
          campos: [
            { nombre: 'inicio', etiqueta: 'Inicio', tipo: 'fecha' },
            { nombre: 'cierre', etiqueta: 'Cierre', tipo: 'fecha' },
            {
              nombre: 'estado', etiqueta: 'Estado', tipo: 'select',
              opciones: [{ valor: '', label: 'Como la ronda' }, { valor: 'abierta', label: 'Abierta: pueden evaluar' }, { valor: 'cerrada', label: 'Cerrada: nadie envía ni cambia' }],
              ayuda: 'Las fechas informan a las personas; lo que abre o cierra es el estado.',
            },
          ],
          valores: a.propia ? { inicio: a.inicio === general?.inicio ? '' : a.inicio, cierre: a.cierre === general?.cierre ? '' : a.cierre, estado: a.estado ?? '' } : { inicio: '', cierre: '', estado: '' },
          conMotivo: true,
          validar: (v) => ({ cierre: v.inicio && v.cierre && v.cierre < v.inicio ? 'El cierre no puede ser antes del inicio.' : '' }),
          async alGuardar(v, motivo) {
            await fijarRondaArea(a.area, v, motivo);
            toast(`Calendario de ${a.area} guardado.`, 'success');
          },
        });
      }));
      raiz.querySelectorAll('[data-config]').forEach((b) => b.addEventListener('click', () => {
        const c = config.find((x) => x.clave === b.dataset.config);
        const numerico = typeof c.valor === 'number';
        const etiqueta = ETIQUETA_CONFIG[c.clave] ?? c.clave;
        abrirFormulario({
          titulo: etiqueta,
          lede: c.nota,
          campos: [{ nombre: 'valor', etiqueta, obligatorio: true, max: 300, numerico, tipo: FECHAS.has(c.clave) ? 'fecha' : undefined }],
          valores: { valor: c.valor },
          validar: ({ valor }) => {
            const rango = RANGO_CONFIG[c.clave];
            const n = Number(valor);
            if (rango && valor !== '' && Number.isFinite(n) && (!Number.isInteger(n) || n < rango[0] || n > rango[1])) {
              return { valor: `Escribe un número entero entre ${rango[0]} y ${rango[1]}.` };
            }
            // El cierre no puede quedar antes del inicio, ni el inicio después del cierre.
            const otra = (k) => config.find((x) => x.clave === k)?.valor ?? '';
            if (c.clave === 'ronda_cierre' && valor && otra('ronda_inicio') && valor < otra('ronda_inicio')) {
              return { valor: `El cierre no puede ser antes del inicio (${fechaLegible(otra('ronda_inicio'))}).` };
            }
            if (c.clave === 'ronda_inicio' && valor && otra('ronda_cierre') && valor > otra('ronda_cierre')) {
              return { valor: `El inicio no puede ser después del cierre (${fechaLegible(otra('ronda_cierre'))}).` };
            }
            return {};
          },
          async alGuardar(v, motivo) {
            await actualizar('config', c.clave, { valor: numerico ? Number(v.valor) : v.valor }, motivo);
            toast('Ajuste guardado.', 'success');
          },
        });
      }));
      sincronizarScrollables(raiz);
    },
  };
}

/* =========================================================================
   FÓRMULAS — los pesos y cortes del modelo (hoja Modelo)
   =========================================================================
   Vienen del Career Development Tool V6. Cambiar uno recalcula al instante
   los resultados de todas las personas, por eso cada cambio pide motivo, se
   puede deshacer con «Volver al valor del V6» y queda en la auditoría.
   ========================================================================= */

const PARTES = {
  Funcion: 'Funciones del rol', 'Soft Skill': 'Soft skills', 'Hard Skill': 'Hard skills',
  Employee: 'Autoevaluación', Leader: 'Líder', Peer: 'Par',
};

// En el orden en que el portal calcula: primero la nota de cada habilidad,
// después el resultado de nivel, al final la matriz.
const GRUPOS_FORMULA = [
  { id: 'nivel', titulo: 'Resultado de nivel', claves: ['pesos_evaluador', 'pesos_categoria', 'valor_nivel', 'bandas_total'] },
  { id: 'notas', titulo: 'Notas de desempeño', claves: ['nota_con_comentario', 'bandas_puntaje'] },
  { id: 'matriz', titulo: 'Matriz de talento', claves: ['pesos_potencial', 'cortes_matriz'] },
];

const FORMULAS = [
  { clave: 'pesos_evaluador', tipo: 'pesos', partes: ['Employee', 'Leader', 'Peer'], columna: 'Evaluador',
    titulo: 'Peso de cada evaluador',
    usa: 'Cuánto cuenta la nota de cada uno en cada habilidad. Si falta uno, su peso se reparte entre los otros.' },
  { clave: 'pesos_categoria', tipo: 'pesos', partes: ['Funcion', 'Soft Skill', 'Hard Skill'], columna: 'Categoría',
    titulo: 'Peso de cada categoría',
    usa: 'Cuánto cuenta cada categoría en el resultado de nivel y en el desempeño general.' },
  { clave: 'valor_nivel', tipo: 'niveles', columna: 'Nivel',
    titulo: 'Valor de cada nivel',
    usa: 'Cuántos puntos, de 0 a 100, aporta cada nivel al resultado.' },
  { clave: 'bandas_total', tipo: 'bandas', columna: 'Nivel',
    titulo: 'Rangos del resultado de nivel',
    usa: 'Qué nivel le corresponde a un resultado de 0 a 100.' },
  { clave: 'nota_con_comentario', tipo: 'numero', columna: 'Regla',
    titulo: 'Nota baja',
    usa: 'Por debajo de esta nota el comentario es obligatorio y la habilidad cuenta como desempeño bajo en el plan.' },
  { clave: 'bandas_puntaje', tipo: 'escala', columna: 'Nombre de la nota',
    titulo: 'Escala de desempeño',
    usa: 'Desde qué nota se usa cada nombre, como «Satisfactorio» o «Sobresaliente».' },
  { clave: 'pesos_potencial', tipo: 'pesos', partes: ['Soft Skill', 'Hard Skill'], columna: 'Categoría',
    titulo: 'Peso de cada categoría en el potencial',
    usa: 'Cuánto cuenta cada una en el potencial, el eje vertical de la matriz.' },
  { clave: 'cortes_matriz', tipo: 'cortes', columna: 'Corte',
    titulo: 'Cortes de la matriz',
    usa: 'La nota desde la que una persona queda en «medio» o «alto» en cada eje. También define el color de las notas.' },
];

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))
  ? '' : String(Math.round(Number(v) * 100) / 100).replace('.', ','));
const iguales = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Pesos en porcentaje, sobre su total (los del V6 por evaluador son 1, 1 y 1). */
function porcentajes(valor, partes) {
  const total = partes.reduce((a, k) => a + (Number(valor?.[k]) || 0), 0) || 1;
  return Object.fromEntries(partes.map((k) => [k, Math.round(((Number(valor?.[k]) || 0) / total) * 10000) / 100]));
}

/** Si la fórmula se aparta del V6. Los pesos se comparan en porcentaje: 1/1/1 y 0,3333 × 3 son lo mismo. */
function difiereDelV6(f, ahora, v6) {
  if (v6 === undefined) return false;
  if (f.tipo === 'pesos') return !iguales(porcentajes(ahora, f.partes), porcentajes(v6, f.partes));
  return !iguales(ahora, v6);
}

/** Las filas «qué · ahora · en el V6» de una fórmula. */
function filasFormula(f, ahora, v6) {
  const sinV6 = v6 === undefined;
  if (f.tipo === 'pesos') {
    const a = porcentajes(ahora, f.partes), o = sinV6 ? {} : porcentajes(v6, f.partes);
    return f.partes.map((k) => [PARTES[k], `${num(a[k])} %`, sinV6 ? '' : `${num(o[k])} %`]);
  }
  if (f.tipo === 'cortes') {
    return [['Medio desde', num(ahora?.medio), num(v6?.medio)], ['Alto desde', num(ahora?.alto), num(v6?.alto)]];
  }
  if (f.tipo === 'numero') return [['Comentario obligatorio con notas menores a', num(ahora), num(v6)]];
  if (f.tipo === 'niveles') return NIVELES.map((k) => [NIVEL_ES[k], num(ahora?.[k]), num(v6?.[k])]);
  if (f.tipo === 'bandas') {
    const rango = (lista, k) => { const b = (lista ?? []).find((x) => x.nivel === k); return b ? `${num(b.min)} a ${num(b.max)}` : ''; };
    return NIVELES.map((k) => [NIVEL_ES[k], rango(ahora, k), rango(v6, k)]);
  }
  // Escala: las etiquetas no cambian, solo desde qué nota empieza cada una.
  return (ahora ?? []).map((b, i) => [`${CONCEPTO_ES[b.etiqueta] ?? b.etiqueta}, desde`, num(b.puntaje), num(v6?.[i]?.puntaje)]);
}

// Nombres de campo sin espacios: un id con espacio rompe aria-describedby.
const campoParte = (i) => `p${i}`;

/** Los campos del formulario y su valor inicial. La regla va en el primer campo, que es donde se lee. */
function camposFormula(f, ahora) {
  const conRegla = (campos, regla) => campos.map((c, i) => ({ decimal: true, obligatorio: true, max: 6, ...c, ...(i === 0 && regla ? { ayuda: regla } : {}) }));
  if (f.tipo === 'pesos') {
    const a = porcentajes(ahora, f.partes);
    return {
      campos: conRegla(f.partes.map((k, i) => ({ nombre: campoParte(i), etiqueta: `${PARTES[k]} (%)` })),
        'Porcentajes de 0 a 100 que, entre todos, suman 100.'),
      valores: Object.fromEntries(f.partes.map((k, i) => [campoParte(i), num(a[k])])),
    };
  }
  if (f.tipo === 'cortes') {
    return {
      campos: conRegla([
        { nombre: 'medio', etiqueta: 'Medio desde (nota de 1 a 5)' },
        { nombre: 'alto', etiqueta: 'Alto desde (nota de 1 a 5)', ayuda: 'Mayor que «Medio desde».' },
      ], 'Con un decimal como máximo. Menos de esto es «bajo».'),
      valores: { medio: num(ahora?.medio), alto: num(ahora?.alto) },
    };
  }
  if (f.tipo === 'numero') {
    return {
      campos: conRegla([{ nombre: 'valor', etiqueta: 'Comentario obligatorio con notas menores a' }],
        'Una nota de 1 a 5, con un decimal como máximo.'),
      valores: { valor: num(ahora) },
    };
  }
  if (f.tipo === 'niveles') {
    return {
      campos: conRegla(NIVELES.map((k) => ({ nombre: k, etiqueta: `${NIVEL_ES[k]} (puntos)` })),
        'Números enteros de 0 a 100. Cada nivel vale más que el anterior.'),
      valores: Object.fromEntries(NIVELES.map((k) => [k, num(ahora?.[k])])),
    };
  }
  if (f.tipo === 'bandas') {
    return {
      campos: conRegla(NIVELES.map((k) => ({ nombre: k, etiqueta: `${NIVEL_ES[k]} desde` })),
        'Números enteros de 0 a 100. Cada rango llega hasta donde empieza el siguiente, menos 1; Experto llega hasta 100.'),
      valores: Object.fromEntries(NIVELES.map((k) => [k, num((ahora ?? []).find((b) => b.nivel === k)?.min)])),
    };
  }
  // El primer escalón siempre empieza en 1: no se pregunta.
  const escalones = (ahora ?? []).slice(1);
  return {
    campos: conRegla(escalones.map((b, i) => ({ nombre: `e${i + 1}`, etiqueta: `${CONCEPTO_ES[b.etiqueta] ?? b.etiqueta}, desde` })),
      `Notas de 1 a 5, con un decimal como máximo, cada una mayor que la anterior. «${CONCEPTO_ES[ahora?.[0]?.etiqueta] ?? ''}» siempre empieza en 1.`),
    valores: Object.fromEntries(escalones.map((b, i) => [`e${i + 1}`, num(b.puntaje)])),
  };
}

/** Un número escrito con coma o punto, dentro de [min, max] y con a lo sumo `decimales`. */
function leerNumero(v, campo, { min, max, decimales }) {
  const t = String(v ?? '').trim();
  if (!/^-?\d+([.,]\d+)?$/.test(t)) throw new ErrorCampo(campo, 'Escribe un número, por ejemplo 3,5.');
  const n = Number(t.replace(',', '.'));
  const f = 10 ** decimales;
  if (n < min || n > max) throw new ErrorCampo(campo, `Escribe un número de ${num(min)} a ${num(max)}.`);
  if (Math.abs(Math.round(n * f) / f - n) > 1e-9) {
    throw new ErrorCampo(campo, decimales ? `Usa ${decimales === 1 ? 'un decimal' : `${decimales} decimales`} como máximo.` : 'Escribe un número entero.');
  }
  return n;
}

/** Lo escrito en el formulario, validado y en la forma que espera el servidor. */
function valorFormula(f, v, ahora) {
  const creciente = (lista, mensaje) => lista.forEach(([n, campo], i) => {
    if (i > 0 && n <= lista[i - 1][0]) throw new ErrorCampo(campo, mensaje);
  });
  if (f.tipo === 'pesos') {
    const pct = f.partes.map((_, i) => leerNumero(v[campoParte(i)], campoParte(i), { min: 0, max: 100, decimales: 2 }));
    const suma = pct.reduce((a, x) => a + x, 0);
    // El error es de todos los campos juntos: va al aviso del formulario.
    if (Math.abs(suma - 100) > 0.05) throw new Error(`Los porcentajes suman ${num(suma)}: deben sumar 100.`);
    // Se normaliza para que 33,33 × 3 sume exactamente 1.
    return Object.fromEntries(f.partes.map((k, i) => [k, Math.round((pct[i] / suma) * 10000) / 10000]));
  }
  if (f.tipo === 'cortes') {
    const medio = leerNumero(v.medio, 'medio', { min: 1, max: 5, decimales: 1 });
    const alto = leerNumero(v.alto, 'alto', { min: 1, max: 5, decimales: 1 });
    if (medio <= 1) throw new ErrorCampo('medio', 'Tiene que ser mayor que 1: si no, nadie queda en «bajo».');
    if (alto <= medio) throw new ErrorCampo('alto', 'Tiene que ser mayor que «Medio desde».');
    return { medio, alto };
  }
  if (f.tipo === 'numero') return leerNumero(v.valor, 'valor', { min: 1, max: 5, decimales: 1 });
  if (f.tipo === 'niveles') {
    const l = NIVELES.map((k) => [leerNumero(v[k], k, { min: 0, max: 100, decimales: 0 }), k]);
    creciente(l, 'Tiene que valer más que el nivel anterior.');
    return Object.fromEntries(l.map(([n, k]) => [k, n]));
  }
  if (f.tipo === 'bandas') {
    const l = NIVELES.map((k) => [leerNumero(v[k], k, { min: 0, max: 100, decimales: 0 }), k]);
    creciente(l, 'Tiene que empezar después del rango anterior.');
    return l.map(([n]) => n);
  }
  const l = (ahora ?? []).slice(1).map((_, i) => [leerNumero(v[`e${i + 1}`], `e${i + 1}`, { min: 1, max: 5, decimales: 1 }), `e${i + 1}`]);
  creciente([[1, ''], ...l], 'Tiene que ser mayor que el escalón anterior.');
  return [1, ...l.map(([n]) => n)];
}

/** Lo que hay guardado, en la misma forma que `valorFormula`, para saber si algo cambió. */
function comoSeEnvia(f, ahora) {
  if (f.tipo === 'pesos') {
    const pct = porcentajes(ahora, f.partes);
    return Object.fromEntries(f.partes.map((k) => [k, Math.round((pct[k] / 100) * 10000) / 10000]));
  }
  if (f.tipo === 'cortes') return { medio: ahora?.medio, alto: ahora?.alto };
  if (f.tipo === 'bandas') return NIVELES.map((k) => (ahora ?? []).find((b) => b.nivel === k)?.min);
  if (f.tipo === 'escala') return (ahora ?? []).map((b) => b.puntaje);
  return ahora;
}

export function vistaAdminFormulas() {
  const ahora = modeloVigente();
  const v6 = administracion()?.modelo_v6 ?? {};
  const cambiadas = FORMULAS.filter((f) => difiereDelV6(f, ahora[f.clave], v6[f.clave]));

  const tarjeta = (f) => {
    const cambiada = cambiadas.includes(f);
    const sinV6 = v6[f.clave] === undefined;
    const filas = filasFormula(f, ahora[f.clave], v6[f.clave]);
    return `
      <article class="card formula" aria-labelledby="t-${f.clave}">
        <div class="card__head formula__cabeza">
          <h3 class="card__title" id="t-${f.clave}">${esc(f.titulo)}${cambiada ? '<span class="sr-only"> (cambiada)</span>' : ''}</h3>
          ${cambiada ? '<span class="badge badge--info" aria-hidden="true">Cambiada</span>' : ''}
        </div>
        <p class="text-sm text-muted formula__usa">${esc(f.usa)}</p>
        <div class="table-wrap">
          <table class="table">
            <caption class="sr-only">${esc(f.titulo)}: valor actual y valor del V6</caption>
            <thead><tr>
              <th scope="col">${esc(f.columna)}</th>
              <th scope="col" class="table__cell--numeric">Ahora</th>
              <th scope="col" class="table__cell--numeric">En el V6</th>
            </tr></thead>
            <tbody>${filas.map(([q, a, o]) => {
              const distinto = !sinV6 && a !== o;
              const vacio = (t) => (t ? esc(t) : '<span aria-hidden="true">—</span><span class="sr-only">sin dato</span>');
              return `
              <tr${distinto ? ' class="formula__fila--cambiada"' : ''}>
                <th scope="row" class="table__rowhead">${esc(q)}</th>
                <td class="numeric table__cell--numeric">${vacio(a)}${distinto ? '<span class="formula__marca">cambió</span>' : ''}</td>
                <td class="numeric table__cell--numeric text-muted">${vacio(o)}</td>
              </tr>`;
            }).join('')}
            </tbody>
          </table>
        </div>
        <div class="formula__acciones">
          <button type="button" class="btn btn--ghost btn--sm" data-cambiar="${f.clave}">Cambiar<span class="sr-only"> ${esc(f.titulo)}</span></button>
          ${cambiada ? `<button type="button" class="btn btn--ghost btn--sm" data-restablecer="${f.clave}">Volver al valor del V6<span class="sr-only">: ${esc(f.titulo)}</span></button>` : ''}
        </div>
      </article>`;
  };

  const resumen = cambiadas.length
    ? `${cambiadas.length === 1 ? 'Una fórmula se aparta' : `${cambiadas.length} de ${FORMULAS.length} fórmulas se apartan`} del V6: ${esc(cambiadas.map((f) => f.titulo).join(', '))}.`
    : 'Todas las fórmulas tienen los valores del V6.';

  const html = `
    ${cabecera('#/admin/formulas', 'Fórmulas', 'Los pesos y cortes con que el portal calcula los resultados. Los valores de partida son los del Career Development Tool V6.')}
    <p class="formulas__resumen"><b>${resumen}</b></p>
    <p class="callout callout--warning">${icon('alert')}<span>
      Cada cambio recalcula al instante los resultados de todas las personas, también los de rondas cerradas,
      y queda en la auditoría con su motivo. Los manuales de ayuda siguen describiendo los valores del V6.</span></p>
    ${GRUPOS_FORMULA.map((g) => `
      <section class="section" aria-labelledby="t-grupo-${g.id}">
        <div class="section__head"><h2 class="section__title" id="t-grupo-${g.id}">${esc(g.titulo)}</h2></div>
        <div class="formulas">${g.claves.map((k) => tarjeta(FORMULAS.find((f) => f.clave === k))).join('')}</div>
      </section>`).join('')}`;

  return {
    html,
    montado(raiz) {
      raiz.querySelectorAll('[data-cambiar]').forEach((b) => b.addEventListener('click', () => {
        const f = FORMULAS.find((x) => x.clave === b.dataset.cambiar);
        // Lo vigente al abrir, no lo de cuando se pintó la pantalla.
        const actual = modeloVigente()[f.clave];
        const { campos, valores } = camposFormula(f, actual);
        abrirFormulario({
          titulo: f.titulo,
          lede: f.usa,
          campos,
          valores,
          motivoObligatorio: true,
          motivoPorQue: 'este cambio afecta a mucha gente y la auditoría debe explicarlo.',
          textoBoton: 'Guardar y recalcular',
          textoEspera: 'Recalculando…',
          async alGuardar(v, motivo) {
            const valor = valorFormula(f, v, actual);
            if (iguales(valor, comoSeEnvia(f, actual))) throw new Error('No cambiaste ningún valor.');
            const r = await cambiarFormula(f.clave, valor, motivo);
            toast(r.cambios ? `«${f.titulo}» cambió. Los resultados ya usan el valor nuevo.` : 'Ese ya era el valor guardado.', r.cambios ? 'success' : 'info');
          },
        });
      }));
      raiz.querySelectorAll('[data-restablecer]').forEach((b) => b.addEventListener('click', () => {
        const f = FORMULAS.find((x) => x.clave === b.dataset.restablecer);
        const filas = filasFormula(f, v6[f.clave], v6[f.clave]);
        abrirFormulario({
          titulo: `Volver «${f.titulo}» al V6`,
          lede: 'Los resultados de todas las personas se recalculan con estos valores:',
          contenido: `<ul class="cambios-lista">${filas.map(([q, a]) => `<li>${esc(q)}: <b>${esc(a || '—')}</b></li>`).join('')}</ul>`,
          motivoObligatorio: true,
          motivoPorQue: 'este cambio afecta a mucha gente y la auditoría debe explicarlo.',
          textoBoton: 'Volver al valor del V6',
          textoEspera: 'Recalculando…',
          // Este botón desaparece al volver al V6: el foco queda en «Cambiar».
          volverA: `[data-cambiar="${f.clave}"]`,
          async alGuardar(_v, motivo) {
            const r = await cambiarFormula(f.clave, null, motivo, { restablecer: true });
            toast(r.cambios ? `«${f.titulo}» volvió al valor del V6.` : 'Ya tenía el valor del V6.', r.cambios ? 'success' : 'info');
          },
        });
      }));
      sincronizarScrollables(raiz);
    },
  };
}

/* =========================================================================
   AUDITORÍA
   ========================================================================= */

export const ACCIONES = {
  'sesion.ingreso': 'Entró', crear: 'Creó', renombrar: 'Renombró', editar: 'Editó', mover: 'Cambió de equipo (antes)',
  ocultar: 'Ocultó', mostrar: 'Volvió a mostrar', activar: 'Activó', desactivar: 'Desactivó',
  'cambiar-lider': 'Cambió el líder', 'asignar-interino': 'Asignó líder interino', 'quitar-interino': 'Quitó el líder interino',
  'agregar-habilidad': 'Agregó una habilidad', 'quitar-habilidad': 'Quitó una habilidad',
  'asignar-par': 'Asignó un par', 'quitar-par': 'Quitó un par', 'dar-admin': 'Dio administración', 'quitar-admin': 'Quitó administración',
  'anular-evaluacion': 'Anuló una evaluación', 'restaurar-evaluacion': 'Restauró una evaluación',
  'evaluacion.enviar': 'Envió una evaluación', 'evaluacion.actualizar': 'Cambió una evaluación',
  'plan.crear': 'Creó un plan', 'plan.editar': 'Editó un plan', 'plan.borrar': 'Eliminó un plan',
  'ronda-area': 'Cambió el calendario de un área', 'editar-formula': 'Cambió una fórmula', 'restablecer-formula': 'Volvió una fórmula al V6',
  'ia.solicitud': 'Pidió una sugerencia a la IA', 'ia.sugerencia': 'Recibió la sugerencia de la IA',
};
const CUALQUIER = {
  persona: 'Cualquier persona', equipo: 'Cualquier equipo', cargo: 'Cualquier cargo',
  habilidad: 'Cualquier habilidad', plan: 'Cualquier plan', config: 'Cualquier ajuste', modelo: 'Cualquier fórmula',
};
const ENTIDADES = { persona: 'Persona', equipo: 'Equipo', cargo: 'Cargo', habilidad: 'Habilidad', plan: 'Plan', config: 'Ajuste', modelo: 'Fórmula' };
const CAMPOS = {
  nombre: 'Nombre', correo: 'Correo', cargo_id: 'Cargo', equipo_id: 'Equipo (antes)', area: 'Área', activo: 'Activa',
  activa: 'Activa', oculto: 'Oculto', lider_id: 'Líder', lider_interino_id: 'Líder interino (antes)',
  tipo: 'Categoría', departamento: 'Departamento', descripcion: 'Descripción', valor: 'Valor',
  nivel_basico: 'Nivel Básico', nivel_intermedio: 'Nivel Intermedio', nivel_avanzado: 'Nivel Avanzado', nivel_experto: 'Nivel Experto',
  titulo: 'Título', objetivo: 'Objetivo', propuesta: 'Propuesta', skill_ids: 'Habilidades', administrador: 'Administración',
};

/** "nivel esperado · f159" → "Nivel esperado · Case management". */
export function campoLegible(c) {
  if (!c) return '';
  const m = c.match(/^nivel esperado · (.+)$/);
  if (m) return `Nivel esperado · ${skill(m[1])?.nombre ?? m[1]}`;
  return CAMPOS[c] ?? c;
}

/** Los ids de personas, equipos y cargos se muestran con su nombre actual. */
export function legible(campo, valor) {
  if (!valor) return '';
  if (/lider|interino|par evaluador/.test(campo ?? '')) return persona(valor)?.nombre ?? valor;
  if (campo === 'cargo_id') return cargo(valor)?.nombre ?? valor;
  if (NIVEL_ES[valor]) return NIVEL_ES[valor];
  if (/^[[{]/.test(valor)) return formulaLegible(valor);
  if (/^-?\d+\.\d+$/.test(valor)) return valor.replace('.', ',');
  if (valor === 'true') return 'sí';
  if (valor === 'false') return 'no';
  return valor;
}

/** Una fórmula guardada como JSON, en palabras: «Líder 50 % · Par 50 %». */
function formulaLegible(valor) {
  let v;
  try { v = JSON.parse(valor); } catch { return valor; }
  if (Array.isArray(v)) {
    return v.map((b) => (b.nivel ? `${NIVEL_ES[b.nivel] ?? b.nivel} ${num(b.min)} a ${num(b.max)}`
      : `${CONCEPTO_ES[b.etiqueta] ?? b.etiqueta} desde ${num(b.puntaje)}`)).join(' · ');
  }
  if (v && typeof v === 'object') {
    const claves = Object.keys(v);
    // Pesos: en porcentaje, como en la pantalla.
    if (claves.every((k) => k in PARTES)) {
      const pct = porcentajes(v, claves);
      return claves.map((k) => `${PARTES[k]} ${num(pct[k])} %`).join(' · ');
    }
    const nombre = (k) => NIVEL_ES[k] ?? (k === 'medio' ? 'Medio desde' : k === 'alto' ? 'Alto desde' : k);
    return claves.map((k) => `${nombre(k)} ${num(v[k])}`).join(' · ');
  }
  return num(v) || String(v);
}

/** Antes y después, dicho también para lectores de pantalla (el tachado no se anuncia). */
export function cambioHtml(campo, antes, despues) {
  if (!antes && !despues) return '';
  return `${antes ? `<span class="sr-only">Antes: </span><s>${esc(legible(campo, antes))}</s> <span aria-hidden="true">→</span> ` : ''}`
    + `<span class="sr-only">${antes ? 'ahora: ' : 'Quedó: '}</span>${esc(legible(campo, despues) || '(vacío)')}`;
}

const fechaHora = (ts) => new Date(ts).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' });
const aTs = (fecha, finDelDia = false) => (fecha ? new Date(`${fecha}T${finDelDia ? '23:59:59' : '00:00:00'}`).getTime() : '');

export function vistaAdminAuditoria() {
  const f = filtroAuditoria;
  const anchos = window.matchMedia('(min-width: 40rem)').matches;
  const masFiltros = Boolean(f.tipo || f.registro || f.actorId || f.desde || f.hasta);
  const html = `
    ${cabecera('#/admin/auditoria', 'Auditoría', 'Cada cambio hecho en la herramienta, y cada ingreso: quién, cuándo, sobre qué, y el antes y el después.')}
    <section class="section" aria-labelledby="t-filtros">
      <h2 class="sr-only" id="t-filtros">Filtros</h2>
      <form class="filtros-auditoria" id="f-aud" novalidate>
        <div class="field">
          <label class="field__label" for="fa-texto">Buscar</label>
          <input class="input" id="fa-texto" type="search" value="${esc(f.texto)}" placeholder="Nombre, campo o valor">
        </div>
        <details class="filtros-auditoria__mas" ${anchos || masFiltros ? 'open' : ''}>
          <summary>Más filtros</summary>
          <div class="filtros-auditoria__grid">
            <div class="field">
              <label class="field__label" for="fa-registro">Registro</label>
              <select class="select" id="fa-registro">
                <option value="">Cualquiera</option>
                <optgroup label="Por tipo">${Object.entries(CUALQUIER).map(([k, v]) => `<option value="${k}|" ${f.registro === `${k}|` ? 'selected' : ''}>${v}</option>`).join('')}</optgroup>
                <optgroup label="Una persona">${personas().slice().sort(ordenNombre).map((p) => `<option value="persona|${esc(p.id)}" ${f.registro === `persona|${p.id}` ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}</optgroup>
                <optgroup label="Las personas de un líder">${lideres().map((l) => `<option value="lider|${esc(l.id)}" ${f.registro === `lider|${l.id}` ? 'selected' : ''}>${esc(l.nombre)}</option>`).join('')}</optgroup>
                <optgroup label="Un cargo">${cargos().slice().sort(ordenNombre).map((c) => `<option value="cargo|${esc(c.id)}" ${f.registro === `cargo|${c.id}` ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}</optgroup>
              </select>
            </div>
            <div class="field">
              <label class="field__label" for="fa-actor">Hecho por</label>
              <select class="select" id="fa-actor">
                <option value="">Cualquiera</option>
                ${personas().slice().sort(ordenNombre).map((p) => `<option value="${esc(p.id)}" ${f.actorId === p.id ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label class="field__label" for="fa-desde">Desde</label>
              <input class="input" id="fa-desde" type="date" value="${esc(f.desde)}">
            </div>
            <div class="field">
              <label class="field__label" for="fa-hasta">Hasta</label>
              <input class="input" id="fa-hasta" type="date" value="${esc(f.hasta)}">
            </div>
          </div>
        </details>
        <div class="filtros-auditoria__acciones">
          <button type="submit" class="btn btn--secondary">Filtrar</button>
          <button type="button" class="btn btn--ghost" data-limpiar>Limpiar</button>
        </div>
      </form>
    </section>
    <section class="section" aria-labelledby="t-eventos">
      <div class="section__head"><h2 class="section__title" id="t-eventos">Eventos</h2></div>
      <p class="section__note" id="fa-estado" role="status" tabindex="-1">Consultando…</p>
      <div id="fa-tabla"></div>
      <div class="btn-group paginacion" id="fa-paginas"></div>
    </section>`;

  return {
    html,
    montado(raiz) {
      const estado = raiz.querySelector('#fa-estado');
      const tabla = raiz.querySelector('#fa-tabla');
      const paginas = raiz.querySelector('#fa-paginas');
      const filtrar = raiz.querySelector('#f-aud [type=submit]');
      let consulta = 0;

      const consultar = async ({ enfocar = false } = {}) => {
        // Si se piden dos consultas seguidas, se muestra la última pedida, no
        // la última en llegar.
        const mia = ++consulta;
        estado.textContent = 'Consultando la auditoría…';
        tabla.setAttribute('aria-busy', 'true');
        const [tipo, id] = (f.registro || '|').split('|');
        let r;
        try {
          r = await withBusy(filtrar, () => auditoria({
            entidad: tipo === 'lider' ? '' : tipo, entidadId: tipo === 'lider' ? '' : id,
            liderId: tipo === 'lider' ? id : '', actorId: f.actorId,
            texto: f.texto, desde: aTs(f.desde), hasta: aTs(f.hasta, true),
          }, f.pagina, 100), { label: 'Consultando…' });
        } catch (e) {
          if (mia !== consulta) return;
          tabla.removeAttribute('aria-busy');
          estado.textContent = `No se pudo consultar: ${e.message}`;
          tabla.innerHTML = '<button type="button" class="btn btn--secondary btn--sm" data-reintentar>Reintentar</button>';
          tabla.querySelector('[data-reintentar]').addEventListener('click', () => consultar({ enfocar: true }));
          return;
        }
        if (mia !== consulta) return;
        tabla.removeAttribute('aria-busy');
        const ini = r.pagina * r.tamano;
        estado.textContent = r.total
          ? `${plural(r.total, 'evento', 'eventos')}${r.total > r.tamano ? `; se muestran del ${ini + 1} al ${Math.min(ini + r.tamano, r.total)}` : ''}, del más reciente al más antiguo.`
          : 'Ningún evento coincide con el filtro.';
        tabla.innerHTML = r.filas.length ? `
          <div class="table-wrap table-wrap--sticky">
            <table class="table auditoria">
              <caption class="sr-only">Eventos de auditoría: fecha, quién, qué hizo, sobre qué registro, y el valor antes y después.</caption>
              <thead><tr>
                <th scope="col">Cuándo</th><th scope="col">Quién</th><th scope="col">Qué</th>
                <th scope="col">Sobre</th><th scope="col">Antes y después</th>
              </tr></thead>
              <tbody>
                ${r.filas.map((a) => `<tr>
                  <td class="text-xs auditoria__fecha">${esc(fechaHora(a.ts))}</td>
                  <td class="text-sm">${esc(a.actor_nombre)}</td>
                  <td class="text-sm">${esc(ACCIONES[a.accion] ?? a.accion)}${a.campo ? `<span class="linea-aparte text-xs text-muted">${esc(campoLegible(a.campo))}</span>` : ''}</td>
                  <td class="text-sm">${esc(a.entidad_nombre)}<span class="linea-aparte text-xs text-muted">${esc(ENTIDADES[a.entidad] ?? a.entidad)}</span></td>
                  <td class="text-sm auditoria__cambio">
                    ${cambioHtml(a.campo, a.antes, a.despues)}
                    ${a.detalle ? `<span class="linea-aparte text-xs text-muted">${esc(a.detalle)}</span>` : ''}
                  </td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>` : '';
        const total = Math.ceil(r.total / r.tamano);
        paginas.innerHTML = total > 1 ? `
          <button type="button" class="btn btn--secondary btn--sm" data-pag="-1" ${r.pagina === 0 ? 'disabled' : ''}>Más recientes</button>
          <span class="text-sm text-muted">Página ${r.pagina + 1} de ${total}</span>
          <button type="button" class="btn btn--secondary btn--sm" data-pag="1" ${r.pagina + 1 >= total ? 'disabled' : ''}>Más antiguos</button>` : '';
        paginas.querySelectorAll('[data-pag]').forEach((b) => b.addEventListener('click', () => {
          f.pagina += Number(b.dataset.pag);
          consultar({ enfocar: true });
        }));
        sincronizarScrollables(raiz);
        // Al paginar, el botón pulsado desaparece con el repintado: el foco va
        // al resumen de resultados y la página sube hasta él.
        if (enfocar) { estado.focus({ preventScroll: true }); estado.scrollIntoView({ block: 'start' }); }
      };

      const form = raiz.querySelector('#f-aud');
      form.addEventListener('submit', (ev) => {
        ev.preventDefault();
        clearFieldErrors(form);
        const desde = raiz.querySelector('#fa-desde');
        const hasta = raiz.querySelector('#fa-hasta');
        if (desde.value && hasta.value && desde.value > hasta.value) {
          setFieldError(hasta, '«Hasta» no puede ser anterior a «Desde».');
          hasta.focus();
          return;
        }
        Object.assign(f, {
          texto: raiz.querySelector('#fa-texto').value.trim(),
          registro: raiz.querySelector('#fa-registro').value,
          actorId: raiz.querySelector('#fa-actor').value,
          desde: desde.value, hasta: hasta.value, pagina: 0,
        });
        consultar({ enfocar: true });
      });
      raiz.querySelector('[data-limpiar]').addEventListener('click', () => {
        Object.assign(f, { tipo: '', registro: '', actorId: '', texto: '', desde: '', hasta: '', pagina: 0 });
        ir('#/admin/auditoria');
      });
      consultar();
    },
  };
}
