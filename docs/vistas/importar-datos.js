/* =========================================================================
   IMPORTAR — personas, y el catálogo de un área nueva
   =========================================================================
   Dos pantallas hermanas de «Importar evaluaciones», con el mismo trato:

   - El archivo se lee DENTRO de este navegador (SheetJS, el mismo lector).
     No sale del computador: se mandan solo las filas, cuando quien
     administra ya revisó lo que va a pasar con cada una.
   - La revisión se calcula aquí con los datos que el portal ya tiene, y el
     script vuelve a validar todo. Todo o nada: si una fila tiene un error,
     no se carga ninguna, y el mensaje dice qué fila corregir.
   - Las plantillas se arman en el navegador con los nombres de columna que
     se esperan; no hay archivos de plantilla en el repositorio.
   - Mientras se lee o se carga, la pantalla queda bloqueada (`ocupado`).
     El estado vive fuera de la vista: guardar recarga los datos y la vuelve
     a montar a mitad de camino, y el bloqueo tiene que seguir ahí.
   ========================================================================= */

import { esc, icon, toast, withBusy, sincronizarScrollables, setFieldError, clearFieldErrors } from '../lib/ui.js';
import {
  personas, cargos, catalogo, importarPersonas, importarCatalogo,
} from '../lib/almacen.js';
import { normalizar } from '../lib/modelo.js';
import { subnavAdmin } from './admin.js';
import { cargarSheetJS } from './importar.js';

const MAX_FILAS = 500;
const MAX_ERRORES = 30;
const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EXCEL = /\.xls[xm]$/i;
const cuenta = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const mayuscula = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const TIPO_ES = { Funcion: 'Función', 'Hard Skill': 'Hard skill', 'Soft Skill': 'Soft skill' };

/* ---- Navegación entre los tres tipos de importación ---- */

const DESTINOS = [
  { clave: 'personas', href: '#/admin/importar', label: 'Personas', titulo: 'Importar personas' },
  { clave: 'catalogo', href: '#/admin/importar/catalogo', label: 'Catálogo de un área', titulo: 'Importar el catálogo de un área' },
  { clave: 'evaluaciones', href: '#/admin/importar/evaluaciones', label: 'Evaluaciones ya llenas', titulo: 'Importar evaluaciones ya llenas' },
];

export function cabeceraImportar(actual) {
  const d = DESTINOS.find((x) => x.clave === actual) ?? DESTINOS[0];
  // La pestaña «Importar Excel» de administración es la sección, no esta página.
  const subnav = subnavAdmin('#/admin/importar').replace('aria-current="page"', 'aria-current="true"');
  return `
    ${subnav}
    <div class="page-header page-header--con-tipos">
      <h1 class="page-header__title">${esc(d.titulo)}</h1>
      <p class="page-header__lede">El archivo se lee en este navegador y no sale de tu computador:
        solo se guarda lo que confirmes al final.</p>
    </div>
    <nav class="importar__tipos" aria-label="Qué importar">
      <span class="importar__tipos-etiqueta" aria-hidden="true">Qué importar:</span>
      ${DESTINOS.map((x) => `<a class="importar__tipo" href="${x.href}" ${x.clave === actual ? 'aria-current="page"' : ''}>${esc(x.label)}</a>`).join('')}
    </nav>`;
}

/* ---- Lectura y plantillas ---- */

/** Las filas de una hoja como listas de texto. La primera es la cabecera. */
function filasDeHoja(XLSX, libro, nombre) {
  const hoja = libro.Sheets[nombre];
  if (!hoja) return [];
  return XLSX.utils.sheet_to_json(hoja, { header: 1, defval: '', raw: false, blankrows: false })
    .map((f) => f.map((c) => String(c ?? '').trim()));
}

/** La hoja que se llama así (sin importar tildes ni mayúsculas), o la primera. */
function hojaParecida(libro, nombre, { primeraSiNo = false } = {}) {
  const k = normalizar(nombre);
  return libro.SheetNames.find((n) => normalizar(n) === k) ?? (primeraSiNo ? libro.SheetNames[0] : null);
}

/**
 * Convierte filas en objetos según la cabecera. `columnas` es
 * {campo: {etiqueta, alias}}. Devuelve { filas, faltan } con las etiquetas
 * de las columnas obligatorias que no se encontraron.
 */
function porCabecera(crudas, columnas, obligatorias) {
  const cabecera = (crudas[0] ?? []).map(normalizar);
  const indice = {};
  for (const [campo, { alias }] of Object.entries(columnas)) {
    const i = cabecera.findIndex((c) => alias.includes(c));
    if (i >= 0) indice[campo] = i;
  }
  const faltan = obligatorias.filter((c) => !(c in indice)).map((c) => columnas[c].etiqueta);
  const filas = crudas.slice(1)
    .map((f, i) => ({ n: i + 2, ...Object.fromEntries(Object.keys(columnas).map((c) => [c, c in indice ? f[indice[c]] ?? '' : ''])) }))
    .filter((f) => Object.keys(columnas).some((c) => f[c]));
  return { filas, faltan };
}

function descargar(XLSX, archivo, hojas) {
  const libro = XLSX.utils.book_new();
  for (const { nombre, filas, anchos } of hojas) {
    const hoja = XLSX.utils.aoa_to_sheet(filas);
    if (anchos) hoja['!cols'] = anchos.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(libro, hoja, nombre);
  }
  XLSX.writeFile(libro, archivo);
}

/** La zona para elegir o soltar un archivo, igual que en evaluaciones. */
function zonaHtml(id, texto, nota) {
  return `
    <label class="importar__zona" for="${id}">
      ${icon('upload', { size: 32 })}
      <span><b>${esc(texto)}</b> o arrástralo aquí</span>
      <span class="text-sm text-muted">${esc(nota)}</span>
      <input class="sr-only" type="file" id="${id}" accept=".xlsx,.xlsm">
    </label>`;
}

/**
 * Elegir o soltar un archivo. Devuelve la función que quita los escuchas del
 * documento: un archivo soltado fuera de la zona no debe abrirse en la pestaña.
 */
function conectarZona(raiz, id, st, alElegir) {
  const input = raiz.querySelector(`#${id}`);
  const zona = input.closest('.importar__zona');
  const elegir = (lista) => {
    if (st.ocupado || !lista?.length) return;
    const archivos = [...lista];
    const f = archivos.find((x) => EXCEL.test(x.name));
    if (!f) { toast('Elige un archivo .xlsx.', 'error'); return; }
    if (archivos.length > 1) toast(`Se usó solo «${f.name}»: se carga un archivo a la vez.`, 'info');
    alElegir(f);
  };
  input.addEventListener('change', () => { elegir(input.files); input.value = ''; });
  let dentro = 0;
  const quitarResalte = () => { dentro = 0; zona.classList.remove('importar__zona--encima'); };
  zona.addEventListener('dragenter', (e) => { e.preventDefault(); dentro += 1; if (!st.ocupado) zona.classList.add('importar__zona--encima'); });
  zona.addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = st.ocupado ? 'none' : 'copy'; });
  zona.addEventListener('dragleave', () => { dentro = Math.max(0, dentro - 1); if (!dentro) zona.classList.remove('importar__zona--encima'); });
  zona.addEventListener('drop', (e) => { e.preventDefault(); quitarResalte(); elegir(e.dataTransfer?.files); });

  const fuera = (e) => {
    if (zona.contains(e.target)) return;
    e.preventDefault();
    if (e.type === 'dragover' && e.dataTransfer) e.dataTransfer.dropEffect = 'none';
  };
  document.addEventListener('dragover', fuera);
  document.addEventListener('drop', fuera);
  document.addEventListener('dragend', quitarResalte);
  return () => {
    document.removeEventListener('dragover', fuera);
    document.removeEventListener('drop', fuera);
    document.removeEventListener('dragend', quitarResalte);
  };
}

/** Bloquea o libera lo que se puede tocar mientras se lee o se carga. */
function aplicarOcupado(raiz, st) {
  const zona = raiz.querySelector('.importar__zona');
  if (st.ocupado) zona?.setAttribute('aria-disabled', 'true'); else zona?.removeAttribute('aria-disabled');
  raiz.querySelectorAll('.importar__zona input, [data-limpiar], #imp-c-area').forEach((c) => { c.disabled = st.ocupado; });
}

const badge = (tono, texto) => `<span class="badge badge--${tono}">${esc(texto)}</span>`;
const avisoHtml = (texto, { id = '', alerta = false } = {}) => `
  <div class="aviso aviso--alta importar__aviso" ${id ? `id="${id}"` : ''} ${alerta ? 'role="alert"' : ''} tabindex="-1">
    ${icon('alert', { className: 'aviso__icon' })}<span>${esc(texto)}</span>
  </div>`;
function erroresHtml(lista) {
  if (!lista.length) return '';
  const mas = lista.length > MAX_ERRORES ? `<li>Y ${cuenta(lista.length - MAX_ERRORES, 'error más', 'errores más')}.</li>` : '';
  return `<ul class="importar__errores">${lista.slice(0, MAX_ERRORES).map((e) => `<li>${esc(e)}</li>`).join('')}${mas}</ul>`;
}
const errorCelda = (errores) => `<span class="importar__error-fila">${icon('alert')}<span>${esc(mayuscula(errores.join('; ')))}.</span></span>`;

/** Estado de una pantalla de importación. Vive fuera de la vista. */
const nuevoEstado = () => ({
  lote: null, resultado: '', error: '', ocupado: false, lectura: 0, repintar: () => {},
});

/**
 * Lee un archivo con el bloqueo puesto. `extraer(XLSX, libro)` devuelve el
 * lote o un texto de error. La lectura más reciente gana.
 */
async function leerConBloqueo(raiz, st, archivo, extraer, estado) {
  if (st.ocupado) return false;
  const yo = ++st.lectura;
  st.ocupado = true;
  aplicarOcupado(raiz, st);
  estado.textContent = `Leyendo ${archivo.name}…`;
  let ok = false;
  try {
    const XLSX = await cargarSheetJS();
    const libro = XLSX.read(await archivo.arrayBuffer(), { type: 'array', cellFormula: false, cellHTML: false, cellStyles: false });
    if (yo !== st.lectura) return false;
    const r = extraer(XLSX, libro);
    if (typeof r === 'string') {
      // Un archivo rechazado no deja a la vista la revisión del anterior.
      st.lote = null;
      st.error = '';
      estado.textContent = '';
      toast(r, 'error');
    } else {
      st.lote = { archivo: archivo.name, ...r };
      st.resultado = '';
      st.error = '';
      ok = true;
    }
  } catch (e) {
    estado.textContent = '';
    toast(e.message?.startsWith('No se pudo cargar') ? e.message : `No se pudo leer el archivo: ${e.message}`, 'error');
  } finally {
    st.ocupado = false;
    st.repintar();
  }
  return ok;
}

/**
 * Manda el lote con el bloqueo puesto. Si sale bien, el resultado queda en
 * la línea de estado y recibe el foco; si falla, el error queda junto al
 * botón y la revisión se conserva para reintentar.
 */
async function cargarConBloqueo(raiz, st, boton, enviar) {
  if (st.ocupado || !st.lote) return;
  const enviado = st.lote;
  st.ocupado = true;
  st.error = '';
  aplicarOcupado(raiz, st);
  let ok = false;
  await withBusy(boton, async () => {
    try {
      st.resultado = await enviar(enviado);
      if (st.lote === enviado) st.lote = null;
      ok = true;
    } catch (e) {
      st.error = e.message;
    }
  }, { label: 'Cargando…' });
  st.ocupado = false;
  st.repintar();
  const destino = ok ? document.querySelector('.importar__estado') : document.querySelector('.importar__aviso[role="alert"]');
  destino?.focus();
}

/* =========================================================================
   PERSONAS
   ========================================================================= */

const COLUMNAS_PERSONAS = {
  nombre: { etiqueta: 'Nombre', alias: ['nombre', 'nombre completo', 'name'] },
  correo: { etiqueta: 'Correo', alias: ['correo', 'correo electronico', 'email', 'e-mail', 'mail'] },
  cargo: { etiqueta: 'Cargo', alias: ['cargo', 'rol', 'puesto', 'position'] },
  area: { etiqueta: 'Área', alias: ['area', 'departamento', 'department'] },
  lider: { etiqueta: 'Correo del líder', alias: ['correo del lider', 'lider', 'correo lider', 'jefe', 'correo del jefe', 'leader', 'manager'] },
};

const P = nuevoEstado();

function cargoPorNombre(valor, area) {
  if (!valor) return null;
  const k = normalizar(valor);
  const iguales = cargos().filter((c) => c.id === valor || normalizar(c.nombre) === k);
  if (iguales.length <= 1) return iguales[0] ?? null;
  return iguales.find((c) => normalizar(c.area) === normalizar(area)) ?? null;
}

/** Qué va a pasar con cada fila. Repite las reglas del script para mostrarlas antes. */
function revisarPersonas(filas) {
  const porCorreo = new Map(personas().map((p) => [String(p.correo ?? '').toLowerCase(), p]));
  const enArchivo = new Map();
  const res = filas.map((f) => {
    const correo = f.correo.toLowerCase();
    const errores = [];
    if (!f.nombre) errores.push('falta el nombre');
    if (!correo) errores.push('falta el correo');
    else if (!CORREO.test(correo)) errores.push(`el correo «${f.correo}» no es válido`);
    else if (enArchivo.has(correo)) errores.push(`el correo ya está en la fila ${enArchivo.get(correo)}`);
    else enArchivo.set(correo, f.n);
    const c = cargoPorNombre(f.cargo, f.area);
    if (f.cargo && !c) errores.push(`no existe el cargo «${f.cargo}»`);
    const lider = f.lider.toLowerCase();
    if (lider && lider === correo) errores.push('no puede ser su propio líder');
    return { ...f, correo, lider, cargoObj: c, area: f.area || c?.area || '', errores };
  });
  for (const f of res) {
    if (!f.lider || f.errores.length || enArchivo.has(f.lider)) continue;
    const l = porCorreo.get(f.lider);
    if (!l) f.errores.push(`el líder ${f.lider} no está en el archivo ni en el portal`);
    else if (l.activo === false) f.errores.push(`el líder ${l.nombre} está inactivo`);
  }
  for (const f of res) {
    const p = porCorreo.get(f.correo);
    f.existente = p ?? null;
    if (f.errores.length) { f.que = 'error'; continue; }
    if (!p) { f.que = 'nueva'; continue; }
    const cambia = [];
    if (f.nombre && f.nombre !== p.nombre) cambia.push('nombre');
    if (f.area && f.area !== (p.area ?? '')) cambia.push('área');
    if (f.cargoObj && f.cargoObj.id !== p.cargo_id) cambia.push('cargo');
    const liderActual = personas().find((x) => x.id === p.lider_id);
    if (f.lider && String(liderActual?.correo ?? '').toLowerCase() !== f.lider) cambia.push('líder');
    if (p.activo === false) cambia.push('reactivación');
    f.cambia = cambia;
    f.que = cambia.length ? 'cambia' : 'igual';
  }
  return res;
}

async function plantillaPersonas(ev) {
  await withBusy(ev.currentTarget, async () => {
    let XLSX;
    try { XLSX = await cargarSheetJS(); } catch (e) { toast(e.message, 'error'); return; }
    descargar(XLSX, 'Plantilla - Personas.xlsx', [
      { nombre: 'Personas', anchos: [28, 32, 30, 18, 32], filas: [['Nombre', 'Correo', 'Cargo', 'Área', 'Correo del líder']] },
      {
        nombre: 'Cargos', anchos: [40, 20],
        filas: [['Cargo', 'Área'], ...cargos().filter((c) => !c.oculto)
          .sort((a, b) => (a.area ?? '').localeCompare(b.area ?? '', 'es') || a.nombre.localeCompare(b.nombre, 'es'))
          .map((c) => [c.nombre, c.area ?? ''])],
      },
      {
        nombre: 'Instrucciones', anchos: [110],
        filas: [
          ['Una fila por persona en la hoja «Personas». No cambies los nombres de las columnas.'],
          ['Correo: el de la empresa. Si ya existe en el portal, la fila actualiza a esa persona en lugar de crear otra.'],
          ['Cargo: escríbelo como aparece en la hoja «Cargos». Si el cargo de un área nueva todavía no existe, carga primero el catálogo del área.'],
          ['Área: si la dejas vacía, se toma la del cargo.'],
          ['Correo del líder: el líder puede venir en el mismo archivo. Déjalo vacío si la persona no tiene líder.'],
          ['Si una fila tiene un error, no se carga ninguna: el portal te dice qué fila corregir.'],
        ],
      },
    ]);
  }, { label: 'Preparando…' });
}

export function vistaImportarPersonas() {
  const html = `
    ${cabeceraImportar('personas')}

    <section class="section" aria-labelledby="t-p-plantilla">
      <div class="section__head"><h2 class="section__title" id="t-p-plantilla">1. Llena la plantilla</h2></div>
      <p class="section__note">Una fila por persona, con su cargo, su área y el correo de su líder. Si el correo
        ya está en el portal, se actualiza esa persona. La plantilla trae la lista de cargos.</p>
      <button type="button" class="btn btn--secondary" data-plantilla>${icon('download')} Descargar plantilla de personas</button>
    </section>

    <section class="section" aria-labelledby="t-p-archivo">
      <div class="section__head"><h2 class="section__title" id="t-p-archivo">2. Elige el archivo</h2></div>
      ${zonaHtml('imp-personas', 'Elige el Excel de personas', `Hoja «Personas». Hasta ${MAX_FILAS} filas.`)}
      <p class="importar__estado text-sm" id="imp-p-estado" role="status" aria-live="polite" tabindex="-1">${esc(P.resultado)}</p>
    </section>

    <section class="section" aria-labelledby="t-p-revisar" id="imp-p-revision" hidden>
      <div class="section__head"><h2 class="section__title" id="t-p-revisar" tabindex="-1">3. Revisa antes de cargar</h2></div>
      <p class="section__note">Si una fila tiene un error, no se carga ninguna.</p>
      <div id="imp-p-cuerpo"></div>
    </section>`;

  let quitar = null;
  return {
    html,
    limpiar() { quitar?.(); quitar = null; },
    montado(raiz) {
      const revision = raiz.querySelector('#imp-p-revision');
      const cuerpo = raiz.querySelector('#imp-p-cuerpo');
      const estado = raiz.querySelector('#imp-p-estado');

      /** Pinta la revisión y devuelve un resumen corto para la línea de estado. */
      const pintar = () => {
        revision.hidden = !P.lote;
        if (!P.lote) { cuerpo.innerHTML = ''; aplicarOcupado(raiz, P); return ''; }
        const { archivo, faltan } = P.lote;
        if (faltan.length) {
          cuerpo.innerHTML = `${avisoHtml(`«${archivo}» no tiene ${faltan.length === 1 ? 'la columna' : 'las columnas'} ${faltan.join(', ')}. Descarga la plantilla y usa sus columnas.`)}
            <div class="btn-group importar__acciones"><button type="button" class="btn btn--ghost" data-limpiar>Elegir otro archivo</button></div>`;
          cuerpo.querySelector('[data-limpiar]').addEventListener('click', limpiarLote);
          aplicarOcupado(raiz, P);
          return `Faltan columnas en ${archivo}.`;
        }
        const filas = revisarPersonas(P.lote.filas);
        const n = (q) => filas.filter((f) => f.que === q).length;
        const conError = n('error');
        const porHacer = n('nueva') + n('cambia');
        // Las filas con error primero: son lo que hay que ir a corregir.
        const orden = [...filas].sort((a, b) => Number(b.que === 'error') - Number(a.que === 'error') || a.n - b.n);
        const nombreLider = (correo) => personas().find((p) => String(p.correo).toLowerCase() === correo)?.nombre
          ?? P.lote.filas.find((x) => x.correo.toLowerCase() === correo)?.nombre ?? correo;
        const razon = conError ? `Corrige ${conError === 1 ? 'la fila marcada' : `las ${conError} filas marcadas`} en el Excel y vuelve a elegirlo.`
          : !porHacer ? 'Todas las personas del archivo ya están así en el portal.' : '';
        cuerpo.innerHTML = `
          <p class="importar__resumen">
            ${n('nueva') ? badge('success', `${n('nueva')} ${n('nueva') === 1 ? 'nueva' : 'nuevas'}`) : ''}
            ${n('cambia') ? badge('info', `${n('cambia')} con cambios`) : ''}
            ${n('igual') ? badge('neutral', `${n('igual')} sin cambios`) : ''}
            <span class="text-sm text-muted">${esc(archivo)}</span>
          </p>
          ${conError ? avisoHtml(`${razon} No se carga nada mientras haya errores.`, { id: 'imp-p-razon' }) : ''}
          <div class="table-wrap table-wrap--sticky"><table class="table importar__tabla">
            <caption class="sr-only">Qué va a pasar con cada fila del archivo. Las filas con errores van primero.</caption>
            <thead><tr><th scope="col" class="table__cell--tight">Fila</th><th scope="col">Persona</th><th scope="col">Cargo y área</th>
              <th scope="col">Líder</th><th scope="col">Qué pasa</th></tr></thead>
            <tbody>${orden.map((f) => `
              <tr ${f.que === 'error' ? 'class="table__row--atencion"' : ''}>
                <td class="table__cell--tight text-sm text-muted">${f.n}</td>
                <th scope="row" class="table__rowhead">${esc(f.nombre || '—')}<span class="linea-aparte text-xs text-muted">${esc(f.correo || '—')}</span></th>
                <td class="text-sm">${esc(f.cargoObj?.nombre ?? (f.cargo || cargos().find((c) => c.id === f.existente?.cargo_id)?.nombre || '—'))}<span class="linea-aparte text-xs text-muted">${esc(f.area || f.existente?.area || '—')}</span></td>
                <td class="text-sm">${esc(f.lider ? nombreLider(f.lider) : '—')}</td>
                <td class="text-sm">${f.que === 'error' ? errorCelda(f.errores)
                  : f.que === 'nueva' ? 'Nueva'
                    : f.que === 'cambia' ? `${badge('info', 'Cambia')} <span class="text-xs text-muted">${esc(f.cambia.join(', '))}</span>`
                      : '<span class="text-muted">Sin cambios</span>'}</td>
              </tr>`).join('')}</tbody>
          </table></div>
          ${P.error ? avisoHtml(P.error, { alerta: true }) : ''}
          <div class="btn-group importar__acciones">
            <button type="button" class="btn btn--primary" data-cargar ${conError || !porHacer || P.ocupado ? 'disabled' : ''}
              ${razon ? 'aria-describedby="imp-p-motivo"' : ''}>Cargar ${cuenta(porHacer, 'persona', 'personas')}</button>
            <button type="button" class="btn btn--ghost" data-limpiar>Elegir otro archivo</button>
            ${razon ? `<span class="text-sm text-muted" id="imp-p-motivo">${esc(conError ? 'Corrige los errores para poder cargar.' : razon)}</span>` : ''}
          </div>`;
        cuerpo.querySelector('[data-limpiar]').addEventListener('click', limpiarLote);
        cuerpo.querySelector('[data-cargar]').addEventListener('click', (ev) => cargarConBloqueo(raiz, P, ev.currentTarget, async (lote) => {
          const datos = lote.filas.map((f) => ({ nombre: f.nombre, correo: f.correo, cargo: f.cargo, area: f.area, lider: f.lider }));
          const r = await importarPersonas(datos, `Importación de personas: ${lote.archivo}`);
          return `Listo: ${cuenta(r.creadas, 'persona nueva', 'personas nuevas')}, ${cuenta(r.actualizadas, 'actualizada', 'actualizadas')} y ${cuenta(r.lideres, 'líder asignado', 'líderes asignados')}.`;
        }));
        aplicarOcupado(raiz, P);
        sincronizarScrollables(cuerpo);
        return `${cuenta(filas.length, 'fila leída', 'filas leídas')}: ${conError ? `${cuenta(conError, 'con error', 'con errores')}, no se puede cargar` : `${cuenta(porHacer, 'persona por cargar', 'personas por cargar')}`}.`;
      };

      const limpiarLote = () => {
        if (P.ocupado) return;
        P.lote = null; P.error = ''; estado.textContent = '';
        pintar();
        raiz.querySelector('#imp-personas').focus();
      };

      const extraer = (XLSX, libro) => {
        const hoja = hojaParecida(libro, 'Personas', { primeraSiNo: true });
        const { filas, faltan } = porCabecera(filasDeHoja(XLSX, libro, hoja), COLUMNAS_PERSONAS, ['nombre', 'correo']);
        if (filas.length > MAX_FILAS) return `El archivo trae ${filas.length} filas; el máximo es ${MAX_FILAS}. Divídelo en varios.`;
        if (!filas.length && !faltan.length) return 'La hoja «Personas» no trae filas.';
        return { filas, faltan };
      };

      P.repintar = () => {
        if (!revision.isConnected) return;
        const resumen = pintar();
        estado.textContent = P.lote ? resumen : P.resultado;
      };

      raiz.querySelector('[data-plantilla]').addEventListener('click', plantillaPersonas);
      quitar = conectarZona(raiz, 'imp-personas', P, async (archivo) => {
        if (await leerConBloqueo(raiz, P, archivo, extraer, estado)) raiz.querySelector('#t-p-revisar')?.focus();
      });
      pintar();
      aplicarOcupado(raiz, P);
    },
  };
}

/* =========================================================================
   CATÁLOGO DE UN ÁREA
   ========================================================================= */

const COLUMNAS_HABILIDADES = {
  nombre: { etiqueta: 'Nombre', alias: ['nombre', 'habilidad', 'funcion', 'skill'] },
  tipo: { etiqueta: 'Categoría', alias: ['categoria', 'tipo', 'category', 'type'] },
  descripcion: { etiqueta: 'Descripción', alias: ['descripcion', 'description'] },
  nivel_basico: { etiqueta: 'Básico', alias: ['basico', 'nivel basico', 'basic'] },
  nivel_intermedio: { etiqueta: 'Intermedio', alias: ['intermedio', 'nivel intermedio', 'intermediate'] },
  nivel_avanzado: { etiqueta: 'Avanzado', alias: ['avanzado', 'nivel avanzado', 'advanced'] },
  nivel_experto: { etiqueta: 'Experto', alias: ['experto', 'nivel experto', 'expert'] },
};
const COLUMNAS_CARGOS = {
  cargo: { etiqueta: 'Cargo', alias: ['cargo', 'rol', 'puesto', 'position'] },
  habilidad: { etiqueta: 'Habilidad', alias: ['habilidad', 'funcion', 'skill', 'nombre de la habilidad'] },
  nivel: { etiqueta: 'Nivel esperado', alias: ['nivel esperado', 'nivel', 'expected level', 'level'] },
};
const TIPO_DE = {
  funcion: 'Funcion', function: 'Funcion', funciones: 'Funcion',
  'hard skill': 'Hard Skill', hard: 'Hard Skill', 'hard skills': 'Hard Skill', tecnica: 'Hard Skill',
  'soft skill': 'Soft Skill', soft: 'Soft Skill', 'soft skills': 'Soft Skill', blanda: 'Soft Skill',
};
const NIVEL_DE = {
  basico: 'Basic', basic: 'Basic', intermedio: 'Intermediate', intermediate: 'Intermediate',
  avanzado: 'Advanced', advanced: 'Advanced', experto: 'Expert', expert: 'Expert',
};

const C = { ...nuevoEstado(), area: '' };

const areasConocidas = () => [...new Set([...cargos().map((c) => c.area), ...catalogo().map((h) => h.departamento),
  ...personas().map((p) => p.area)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));

/** Qué va a pasar con el catálogo. `errores` son del archivo; el área se valida aparte, en su campo. */
function revisarCatalogo({ habilidades, cargos: asignaciones }, area) {
  const errores = [];
  const ka = normalizar(area);
  const existente = (k, tipo) => catalogo().find((h) => normalizar(h.nombre) === k && (!tipo || h.tipo === tipo)
    && (h.tipo !== 'Funcion' || normalizar(h.departamento) === ka)) ?? null;
  const delArchivo = new Map();
  const habs = habilidades.map((h) => {
    const k = normalizar(h.nombre);
    const tipo = TIPO_DE[normalizar(h.tipo)] ?? '';
    const e = [];
    if (!h.nombre) e.push('falta el nombre');
    if (!h.tipo) e.push('falta la categoría');
    else if (!tipo) e.push(`la categoría «${h.tipo}» debe ser Función, Hard skill o Soft skill`);
    if (k && delArchivo.has(k)) e.push(`está repetida (fila ${delArchivo.get(k).n})`);
    const fila = { ...h, k, tipo, ya: tipo ? existente(k, tipo) : null, errores: e };
    if (k && !delArchivo.has(k)) delArchivo.set(k, fila);
    return fila;
  });
  const porCargo = new Map();
  const pares = new Map();
  for (const a of asignaciones) {
    const kc = normalizar(a.cargo);
    const kh = normalizar(a.habilidad);
    const nivel = NIVEL_DE[normalizar(a.nivel)] ?? '';
    if (!kc) { errores.push(`Hoja Cargos, fila ${a.n}: falta el cargo.`); continue; }
    if (!kh) { errores.push(`Hoja Cargos, fila ${a.n}: falta la habilidad.`); continue; }
    if (!a.nivel) errores.push(`Hoja Cargos, fila ${a.n}: falta el nivel esperado.`);
    else if (!nivel) errores.push(`Hoja Cargos, fila ${a.n}: el nivel «${a.nivel}» debe ser Básico, Intermedio, Avanzado o Experto.`);
    const h = delArchivo.get(kh) ?? null;
    const ya = h ? null : existente(kh, '');
    if (!h && !ya) errores.push(`Hoja Cargos, fila ${a.n}: «${a.habilidad}» no está en la hoja Habilidades${area ? ` ni en el catálogo de ${area}` : ''}.`);
    if (pares.has(`${kc}|${kh}`)) errores.push(`Hoja Cargos, fila ${a.n}: «${a.habilidad}» ya está para ese cargo en la fila ${pares.get(`${kc}|${kh}`)}.`);
    pares.set(`${kc}|${kh}`, a.n);
    if (!porCargo.has(kc)) {
      porCargo.set(kc, { nombre: a.cargo, filas: [], ya: cargos().find((c) => normalizar(c.nombre) === kc && normalizar(c.area) === ka) ?? null });
    }
    porCargo.get(kc).filas.push({ tipo: h?.tipo || ya?.tipo || '', nivel });
  }
  const conErrorHab = habs.filter((h) => h.errores.length).length;
  return {
    habs, cargos: [...porCargo.values()], errores, conErrorHab,
    payload: {
      area,
      habilidades: habs.filter((h) => h.tipo).map((h) => ({
        nombre: h.nombre, tipo: h.tipo, descripcion: h.descripcion ?? '',
        nivel_basico: h.nivel_basico ?? '', nivel_intermedio: h.nivel_intermedio ?? '',
        nivel_avanzado: h.nivel_avanzado ?? '', nivel_experto: h.nivel_experto ?? '',
      })),
      cargos: asignaciones.map((a) => ({ cargo: a.cargo, habilidad: a.habilidad, nivel: NIVEL_DE[normalizar(a.nivel)] ?? a.nivel })),
    },
  };
}

async function plantillaCatalogo(ev) {
  const existentes = catalogo().filter((h) => h.tipo !== 'Funcion' && h.activa !== false && !h.oculto)
    .sort((a, b) => a.tipo.localeCompare(b.tipo) || a.nombre.localeCompare(b.nombre, 'es'));
  await withBusy(ev.currentTarget, async () => {
    let XLSX;
    try { XLSX = await cargarSheetJS(); } catch (e) { toast(e.message, 'error'); return; }
    descargar(XLSX, 'Plantilla - Catálogo de un área.xlsx', [
      {
        nombre: 'Habilidades', anchos: [36, 14, 50, 30, 30, 30, 30],
        filas: [['Nombre', 'Categoría', 'Descripción', 'Básico', 'Intermedio', 'Avanzado', 'Experto']],
      },
      { nombre: 'Cargos', anchos: [36, 36, 16], filas: [['Cargo', 'Habilidad', 'Nivel esperado']] },
      {
        nombre: 'Habilidades existentes', anchos: [40, 14],
        filas: [['Habilidad', 'Categoría'], ...existentes.map((h) => [h.nombre, TIPO_ES[h.tipo] ?? h.tipo])],
      },
      {
        nombre: 'Instrucciones', anchos: [110],
        filas: [
          ['Un archivo por área. El área se escribe en el portal al cargar el archivo.'],
          ['Hoja «Habilidades»: una fila por habilidad. Categoría: Función, Hard skill o Soft skill.'],
          ['Las columnas Básico a Experto describen qué se espera en cada nivel.'],
          ['Las funciones quedan como propias del área, aunque otra área tenga una con el mismo nombre.'],
          ['Una hard o soft skill que ya existe (hoja «Habilidades existentes») se reutiliza: basta con nombrarla en la hoja «Cargos».'],
          ['Hoja «Cargos»: una fila por cada habilidad de cada cargo, con su nivel esperado (Básico, Intermedio, Avanzado o Experto).'],
          ['Si un cargo ya existe en el área, se le agregan o cambian los niveles de las habilidades que traiga el archivo.'],
          ['Si una fila tiene un error, no se carga nada: el portal te dice qué fila corregir.'],
        ],
      },
    ]);
  }, { label: 'Preparando…' });
}

export function vistaImportarCatalogo() {
  const html = `
    ${cabeceraImportar('catalogo')}

    <section class="section" aria-labelledby="t-c-plantilla">
      <div class="section__head"><h2 class="section__title" id="t-c-plantilla">1. Llena la plantilla</h2></div>
      <p class="section__note">Dos hojas: <b>Habilidades</b>, con las funciones del área y las habilidades nuevas y
        qué se espera en cada nivel, y <b>Cargos</b>, con cada cargo, sus habilidades y el nivel que pide.
        Las hard y soft skills que ya existen se reutilizan.</p>
      <button type="button" class="btn btn--secondary" data-plantilla>${icon('download')} Descargar plantilla del catálogo</button>
    </section>

    <section class="section" aria-labelledby="t-c-archivo">
      <div class="section__head"><h2 class="section__title" id="t-c-archivo">2. Área y archivo</h2></div>
      <div class="field importar__area">
        <label class="field__label" for="imp-c-area">Área <span class="text-muted">(obligatoria)</span></label>
        <input class="input" id="imp-c-area" list="imp-c-areas" maxlength="80" autocomplete="off" required aria-required="true"
          value="${esc(C.area)}" aria-describedby="imp-c-area-ayuda">
        <datalist id="imp-c-areas">${areasConocidas().map((a) => `<option value="${esc(a)}"></option>`).join('')}</datalist>
        <p class="field__hint" id="imp-c-area-ayuda">Escribe un área nueva o elige una de la lista para agregarle cargos.</p>
      </div>
      ${zonaHtml('imp-catalogo', 'Elige el Excel del catálogo', 'Hojas «Habilidades» y «Cargos».')}
      <p class="importar__estado text-sm" id="imp-c-estado" role="status" aria-live="polite" tabindex="-1">${esc(C.resultado)}</p>
    </section>

    <section class="section" aria-labelledby="t-c-revisar" id="imp-c-revision" hidden>
      <div class="section__head"><h2 class="section__title" id="t-c-revisar" tabindex="-1">3. Revisa antes de cargar</h2></div>
      <p class="section__note">Si una fila tiene un error, no se carga nada.</p>
      <div id="imp-c-cuerpo"></div>
    </section>`;

  let quitar = null;
  return {
    html,
    limpiar() { quitar?.(); quitar = null; },
    montado(raiz) {
      const revision = raiz.querySelector('#imp-c-revision');
      const cuerpo = raiz.querySelector('#imp-c-cuerpo');
      const estado = raiz.querySelector('#imp-c-estado');
      const campoArea = raiz.querySelector('#imp-c-area');

      const marcarArea = () => {
        clearFieldErrors(campoArea.closest('.field'));
        if (C.lote && !C.area.trim()) setFieldError(campoArea, 'Escribe el área antes de cargar.');
      };

      const pintar = () => {
        revision.hidden = !C.lote;
        marcarArea();
        if (!C.lote) { cuerpo.innerHTML = ''; aplicarOcupado(raiz, C); return ''; }
        const { archivo, faltan } = C.lote;
        if (faltan.length) {
          cuerpo.innerHTML = `${avisoHtml(`A «${archivo}» le falta lo siguiente. Descarga la plantilla y usa sus hojas y columnas.`)}
            ${erroresHtml(faltan)}
            <div class="btn-group importar__acciones"><button type="button" class="btn btn--ghost" data-limpiar>Elegir otro archivo</button></div>`;
          cuerpo.querySelector('[data-limpiar]').addEventListener('click', limpiarLote);
          aplicarOcupado(raiz, C);
          return `Faltan hojas o columnas en ${archivo}.`;
        }
        const area = C.area.trim();
        const r = revisarCatalogo(C.lote, area);
        const nuevas = r.habs.filter((h) => h.tipo && !h.ya && !h.errores.length).length;
        const yaHabs = r.habs.filter((h) => h.ya).length;
        const cargosNuevos = r.cargos.filter((c) => !c.ya).length;
        const cargosYa = r.cargos.length - cargosNuevos;
        const totalErrores = r.errores.length + r.conErrorHab;
        const cuentaTipos = (filas) => ['Funcion', 'Hard Skill', 'Soft Skill']
          .map((t) => [t, filas.filter((f) => f.tipo === t).length]).filter(([, n]) => n)
          .map(([t, n]) => `${n} ${t === 'Funcion' ? (n === 1 ? 'función' : 'funciones') : TIPO_ES[t].toLowerCase()}`).join(', ');
        const areaNueva = area && !areasConocidas().some((a) => normalizar(a) === normalizar(area));
        const razon = totalErrores ? 'Corrige los errores del archivo y vuelve a elegirlo.' : !area ? 'Escribe el área para poder cargar.' : '';
        const orden = [...r.habs].sort((a, b) => Number(b.errores.length > 0) - Number(a.errores.length > 0) || a.n - b.n);
        cuerpo.innerHTML = `
          <p class="importar__resumen">
            ${areaNueva ? badge('info', `Área nueva: ${area}`) : ''}
            ${nuevas ? badge('success', cuenta(nuevas, 'habilidad nueva', 'habilidades nuevas')) : ''}
            ${yaHabs ? badge('neutral', cuenta(yaHabs, 'habilidad que ya existe', 'habilidades que ya existen')) : ''}
            ${cargosNuevos ? badge('success', cuenta(cargosNuevos, 'cargo nuevo', 'cargos nuevos')) : ''}
            ${cargosYa ? badge('neutral', cuenta(cargosYa, 'cargo que ya existe', 'cargos que ya existen')) : ''}
            <span class="text-sm text-muted">${esc(archivo)}</span>
          </p>
          ${totalErrores ? `${avisoHtml(`${razon} No se carga nada mientras haya errores.`)}${erroresHtml(r.errores)}` : ''}
          <h3 class="importar__subtitulo">Habilidades</h3>
          <div class="table-wrap table-wrap--sticky"><table class="table importar__tabla">
            <caption class="sr-only">Habilidades del archivo y qué pasa con cada una. Las filas con errores van primero.</caption>
            <thead><tr><th scope="col" class="table__cell--tight">Fila</th><th scope="col">Habilidad</th><th scope="col">Categoría</th><th scope="col">Qué pasa</th></tr></thead>
            <tbody>${orden.map((h) => `
              <tr ${h.errores.length ? 'class="table__row--atencion"' : ''}>
                <td class="table__cell--tight text-sm text-muted">${h.n}</td>
                <th scope="row" class="table__rowhead">${esc(h.nombre || '—')}</th>
                <td class="text-sm">${esc(TIPO_ES[h.tipo] ?? '—')}</td>
                <td class="text-sm">${h.errores.length ? errorCelda(h.errores)
                  : h.ya ? '<span class="text-muted">Ya existe: se reutiliza</span>'
                    : h.tipo === 'Funcion' ? 'Nueva, solo de esta área' : 'Nueva'}</td></tr>`).join('')}</tbody>
          </table></div>
          <h3 class="importar__subtitulo">Cargos</h3>
          <div class="table-wrap"><table class="table importar__tabla">
            <caption class="sr-only">Cargos del archivo, con cuántas habilidades trae cada uno.</caption>
            <thead><tr><th scope="col">Cargo</th><th scope="col">Habilidades</th><th scope="col">Qué pasa</th></tr></thead>
            <tbody>${r.cargos.map((c) => `
              <tr><th scope="row" class="table__rowhead">${esc(c.nombre)}</th>
                <td class="text-sm">${esc(cuentaTipos(c.filas) || '—')}</td>
                <td class="text-sm">${c.ya ? '<span class="text-muted">Ya existe: se agregan o cambian sus niveles</span>' : 'Nuevo'}</td></tr>`).join('')}</tbody>
          </table></div>
          ${C.error ? avisoHtml(C.error, { alerta: true }) : ''}
          <div class="btn-group importar__acciones">
            <button type="button" class="btn btn--primary" data-cargar ${razon || C.ocupado ? 'disabled' : ''}
              ${razon ? 'aria-describedby="imp-c-motivo"' : ''}>Cargar el catálogo${area ? ` de ${esc(area)}` : ''}</button>
            <button type="button" class="btn btn--ghost" data-limpiar>Elegir otro archivo</button>
            ${razon ? `<span class="text-sm text-muted" id="imp-c-motivo">${esc(razon)}</span>` : ''}
          </div>`;

        cuerpo.querySelector('[data-limpiar]').addEventListener('click', limpiarLote);
        cuerpo.querySelector('[data-cargar]').addEventListener('click', (ev) => {
          // El área puede haber cambiado hace un instante: se revisa con la que está escrita ahora.
          clearTimeout(espera);
          C.area = campoArea.value;
          const ahora = revisarCatalogo(C.lote, C.area.trim());
          if (!C.area.trim() || ahora.errores.length || ahora.conErrorHab) { pintar(); return; }
          cargarConBloqueo(raiz, C, ev.currentTarget, async (lote) => {
            const x = await importarCatalogo(ahora.payload, `Catálogo de ${ahora.payload.area}: ${lote.archivo}`);
            return `Listo: ${cuenta(x.habCreadas, 'habilidad nueva', 'habilidades nuevas')}, ${cuenta(x.cargosCreados, 'cargo nuevo', 'cargos nuevos')} y ${cuenta(x.niveles, 'nivel esperado', 'niveles esperados')} en ${ahora.payload.area}.`;
          });
        });
        aplicarOcupado(raiz, C);
        sincronizarScrollables(cuerpo);
        return totalErrores ? `${cuenta(totalErrores, 'error', 'errores')} en ${archivo}: no se puede cargar.`
          : !area ? `${archivo} leído. Escribe el área para poder cargar.`
            : `${archivo} leído: listo para cargar en ${area}.`;
      };

      const limpiarLote = () => {
        if (C.ocupado) return;
        C.lote = null; C.error = ''; estado.textContent = '';
        pintar();
        raiz.querySelector('#imp-catalogo').focus();
      };

      // La revisión depende del área (qué funciones y cargos ya son suyos).
      let espera = null;
      campoArea.addEventListener('input', () => {
        C.area = campoArea.value;
        const boton = cuerpo.querySelector('[data-cargar]');
        if (boton) boton.disabled = true;   // hasta repintar con el área nueva
        clearTimeout(espera);
        espera = setTimeout(() => {
          if (C.ocupado) return;
          const resumen = pintar();
          if (C.lote) estado.textContent = `Revisión actualizada. ${resumen}`;
        }, 300);
      });

      const extraer = (XLSX, libro) => {
        const hH = hojaParecida(libro, 'Habilidades');
        const hC = hojaParecida(libro, 'Cargos');
        const faltan = [];
        if (!hH) faltan.push('Falta la hoja «Habilidades».');
        if (!hC) faltan.push('Falta la hoja «Cargos».');
        let habilidades = [];
        let asignaciones = [];
        if (hH) {
          const x = porCabecera(filasDeHoja(XLSX, libro, hH), COLUMNAS_HABILIDADES, ['nombre', 'tipo']);
          habilidades = x.filas;
          x.faltan.forEach((c) => faltan.push(`En la hoja «Habilidades» falta la columna ${c}.`));
        }
        if (hC) {
          const x = porCabecera(filasDeHoja(XLSX, libro, hC), COLUMNAS_CARGOS, ['cargo', 'habilidad', 'nivel']);
          asignaciones = x.filas;
          x.faltan.forEach((c) => faltan.push(`En la hoja «Cargos» falta la columna ${c}.`));
          if (!x.faltan.length && !asignaciones.length) faltan.push('La hoja «Cargos» no trae filas.');
        }
        if (habilidades.length > MAX_FILAS || asignaciones.length > MAX_FILAS) {
          return `El archivo trae más de ${MAX_FILAS} filas en una hoja. Divídelo en varios.`;
        }
        return { habilidades, cargos: asignaciones, faltan };
      };

      C.repintar = () => {
        if (!revision.isConnected) return;
        const resumen = pintar();
        estado.textContent = C.lote ? resumen : C.resultado;
      };

      raiz.querySelector('[data-plantilla]').addEventListener('click', plantillaCatalogo);
      quitar = conectarZona(raiz, 'imp-catalogo', C, async (archivo) => {
        if (!(await leerConBloqueo(raiz, C, archivo, extraer, estado))) return;
        if (!C.area.trim()) campoArea.focus(); else raiz.querySelector('#t-c-revisar')?.focus();
      });
      pintar();
      aplicarOcupado(raiz, C);
    },
  };
}
