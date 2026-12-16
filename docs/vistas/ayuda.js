/* =========================================================================
   AYUDA — el manual dentro del portal
   =========================================================================
   Dos manuales en la misma herramienta, a un clic desde cualquier pantalla:

   #/ayuda         Para personas y líderes. Organizado por tarea («Entrar»,
                   «Hacer tu autoevaluación»), no por pantalla, porque la duda
                   llega como «¿cómo hago X?».
   #/ayuda-admin   Para la administración: dónde quedó cada hoja del Excel
                   original (Career Development Tool V6) y qué cambió.

   Cómo está pensado (diseño instruccional y aprendizaje):
   - Organizador previo: «En 30 segundos» da el mapa antes del detalle.
   - Segmentación: una tarea por bloque, 3 o 4 pasos, y solo las tareas del
     rol que la persona elige (carga cognitiva baja).
   - Doble codificación y señalización: cada tarea con la captura real y la
     zona marcada, al lado de los pasos.
   - Práctica de recuperación: una pregunta al final de cada tarea, con la
     razón de la respuesta. Responderla bien marca la tarea como entendida:
     el progreso se gana comprobando, no haciendo clic.
   - Andamiaje que se retira: la visita guiada enseña sobre la pantalla real;
     el manual queda para cuando haga falta.
   - Lenguaje llano y una palabra por idea: «nivel» es Básico a Experto;
     «nota» es de 1 a 5; «puntaje de nivel» es el número de 40 a 100.
   - Las reglas vienen de guia/MODELO-V6.md: si el modelo cambia, este
     manual cambia con él.
   ========================================================================= */

import { esc, icon, sincronizarScrollables } from '../lib/ui.js';
import { CORREO_AYUDA, CANAL_CODIGO } from '../config.js';

// Por dónde llega el código: el manual dice lo mismo que la pantalla de ingreso.
const POR_TEAMS = CANAL_CODIGO === 'teams';
const DONDE_BUSCAR = POR_TEAMS
  ? 'Búscalo en Teams, en el chat con Power Automate. Si no usas Teams, llega a tu correo; revisa también el correo no deseado.'
  : 'Revisa la carpeta de correo no deseado.';

const IMG = (n) => `ayuda/img/${n}.jpg`;

/* ------------------------------------------------------------- contenido */

// `rol`: 'todos' o 'lider'. `requiere`: qué hace falta para ofrecer «Ir a
// hacerlo» (un cargo, liderar). `img`: una captura por tarea, con la zona
// señalada en % [x, y, ancho, alto] y un texto alternativo que dice qué marca.
// `aviso.peligro`: solo para lo que hace perder trabajo o tiempo.
const TAREAS = [
  {
    id: 'entrar', rol: 'todos', minutos: 1,
    titulo: 'Entrar', para: 'Abrir la herramienta con tu correo, sin contraseña.',
    pasos: [
      'Escribe tu correo de la empresa y elige <b>Enviar código</b>.',
      POR_TEAMS
        ? 'Abre Teams: te llega un código de 6 números en un chat con <b>Power Automate</b>. Escríbelo y elige <b>Entrar</b>.'
        : 'Abre tu correo: te llega un código de 6 números. Escríbelo y elige <b>Entrar</b>.',
      'Tu sesión dura 8 horas. Si vence, pides otro código y sigues donde estabas.',
    ],
    img: 'entrar', marca: [32, 34, 34, 28], alt: 'Pantalla de ingreso. Marcados: el campo del código y el botón Entrar.',
    aviso: { texto: `El código vale 10 minutos. Si no llega: ${DONDE_BUSCAR.charAt(0).toLowerCase()}${DONDE_BUSCAR.slice(1)}`, peligro: true },
    pregunta: {
      texto: 'El código no llegó. ¿Qué haces primero?',
      opciones: [
        { t: 'Pido varios códigos seguidos.', ok: false, por: `Cada código nuevo anula el anterior, y hay un límite por hora. Primero ${POR_TEAMS ? 'búscalo en el chat de Power Automate en Teams' : 'revisa el correo no deseado'}.` },
        { t: POR_TEAMS ? 'Lo busco en Teams, en el chat con Power Automate.' : 'Reviso la carpeta de correo no deseado.', ok: true, por: 'Es lo más común. Si tampoco está ahí, pide otro después de un minuto.' },
      ],
    },
  },
  {
    id: 'autoevaluacion', rol: 'todos', minutos: 10, ruta: '#/autoevaluacion', requiere: 'cargo',
    titulo: 'Hacer tu autoevaluación', para: 'Ponerte una nota de 1 a 5 en cada habilidad de tu cargo.',
    pasos: [
      'En <b>Inicio</b>, elige <b>Empezar mi autoevaluación</b>.',
      'Verás una habilidad a la vez. Si tu líder ya asignó tu nivel, aparece arriba como referencia.',
      'Escribe tu <b>nota</b> de 1 a 5: cómo aplicas hoy esa habilidad en tu trabajo. Puedes usar un decimal, por ejemplo 3,7.',
      'Si tu nota es menor a 3, escribe un comentario: es obligatorio. Elige <b>Siguiente</b>; se guarda solo.',
      'Al final revisas todo junto y eliges <b>Enviar</b>. Puedes cambiarla hasta que tu líder apruebe la evaluación.',
    ],
    img: 'autoevaluacion', marca: [22, 64, 54, 20], alt: 'Autoevaluación, una habilidad a la vez. Marcada: la nota de 1 a 5, con su barra y su casilla.',
    aviso: { texto: 'Lo que no enviaste se guarda solo en este computador y este navegador. No uses «Salir» a la mitad: borra lo no enviado.', peligro: true },
    pregunta: {
      texto: 'Te pones 2,5 en una habilidad. ¿Qué te pide la herramienta?',
      opciones: [
        { t: 'Un comentario que cuente qué pasa con esa habilidad.', ok: true, por: 'Exacto. Con una nota menor a 3 el comentario es obligatorio: sirve para la conversación con tu líder.' },
        { t: 'Nada más: el comentario siempre es opcional.', ok: false, por: 'Solo es opcional con nota de 3 o más. Con menos de 3, la herramienta no te deja seguir sin comentario.' },
      ],
    },
  },
  {
    id: 'resultado', rol: 'todos', minutos: 3, ruta: '#/mi-desarrollo', requiere: 'cargo',
    titulo: 'Ver tu resultado', para: 'Saber en qué nivel estás frente a tu cargo y cómo se ve tu desempeño.',
    pasos: [
      'Abre <b>Mi desarrollo</b> en el menú.',
      'Desde que tu líder asigna tus niveles ves <b>Nivel frente al cargo</b>: tu nivel, si es el que pide tu cargo, una escala que muestra dónde estás entre todos los niveles, la tabla de rangos y cuántas habilidades están en el nivel esperado. El puntaje (de 40 a 100) va al lado, como detalle.',
      'En <b>Brechas</b> están las habilidades por debajo de lo que tu cargo espera.',
      'Cuando tu líder aprueba la evaluación aparecen tu <b>Desempeño</b> (de 1 a 5) y las notas que te pusieron tú, tu líder y tu par.',
    ],
    img: 'mi-desarrollo', marca: [1, 14, 97, 69], alt: 'Mi desarrollo. Marcados: Nivel frente al cargo, con el nivel, la barra y la tabla de rangos y cuántas habilidades están en el nivel esperado, y Desempeño.',
    aviso: { texto: 'Son dos resultados distintos. El nivel dice dónde estás frente a tu cargo. El desempeño dice cómo estás aplicando lo que sabes.' },
    pregunta: {
      texto: 'Ya enviaste tu autoevaluación, pero en Mi desarrollo no ves ninguna nota. ¿Por qué?',
      opciones: [
        { t: 'Se perdió y tengo que hacerla de nuevo.', ok: false, por: 'No se perdió. Las notas no se muestran a nadie hasta que los tres terminan y tu líder aprueba.' },
        { t: 'Mi líder todavía no aprueba la evaluación.', ok: true, por: 'Eso es. La evaluación es ciega hasta el final: ves tus notas cuando tu líder la aprueba.' },
      ],
    },
  },
  {
    id: 'plan', rol: 'todos', minutos: 3, ruta: '#/mi-desarrollo', requiere: 'cargo',
    titulo: 'Ver y avanzar tu plan', para: 'Leer el plan 70/20/10 que armó tu líder y marcar cómo vas.',
    pasos: [
      'En <b>Mi desarrollo</b>, busca <b>Tu plan de desarrollo</b> y elige <b>Ver mi plan</b>.',
      'El plan tiene hasta dos prioridades por categoría: funciones del rol, soft skills y hard skills.',
      'Cada prioridad tiene tres acciones: <b>70 % experiencia</b>, <b>20 % mentoría</b> y <b>10 % formación</b>, con cursos de LinkedIn Learning.',
      'Cambia el estado de cada acción cuando avances: <b>Sin empezar</b>, <b>En curso</b> o <b>Completado</b>.',
    ],
    img: 'plan-colaborador', marca: [3, 84, 93, 11], alt: 'Mi plan de desarrollo: una prioridad con sus acciones 70, 20 y 10. Marcado: el estado de cada acción.',
    aviso: { texto: 'Tu plan aparece cuando tu líder aprueba tu evaluación. Solo tu líder puede cancelar una acción.' },
    pregunta: {
      texto: 'Una acción de tu plan ya no tiene sentido. ¿Qué haces?',
      opciones: [
        { t: 'Lo hablo con mi líder: solo él o ella puede cancelarla.', ok: true, por: 'Así es. Tú marcas el avance; cancelar es decisión de tu líder.' },
        { t: 'La marco como Cancelado yo mismo.', ok: false, por: 'No puedes: ese estado solo lo pone tu líder. Habla con él o ella.' },
      ],
    },
  },
  {
    id: 'par', rol: 'todos', minutos: 10,
    titulo: 'Evaluar a un compañero', para: 'Si su líder te eligió como par: ponerle una nota de 1 a 5 por lo que has visto.',
    pasos: [
      'En <b>Inicio</b>, busca <b>Te pidieron evaluar como par</b> y elige <b>Evaluar</b>.',
      'Funciona igual que tu autoevaluación: una habilidad a la vez, con una nota de 1 a 5. Con nota menor a 3, el comentario es obligatorio.',
      'Tus comentarios solo los lee su líder. La persona ve tus notas cuando su líder aprueba, sin tus comentarios y sin tu nombre.',
    ],
    img: 'par', marca: [1, 76, 97, 23], alt: 'Inicio. Marcado: el bloque Te pidieron evaluar como par, con el botón Evaluar.',
    aviso: { texto: 'Califica solo lo que has visto. El 1 es la nota más baja: no hay 0.' },
    pregunta: {
      texto: 'No has visto a tu compañero usar una habilidad. ¿Qué haces?',
      opciones: [
        { t: 'Le pongo 5 para no perjudicarlo.', ok: false, por: 'Una nota inflada esconde lo que la persona puede mejorar, y su plan sale peor.' },
        { t: 'Pongo la nota que puedo respaldar con algo que sí vi.', ok: true, por: `Bien. Si de verdad no tienes nada que respaldar, escribe a ${CORREO_AYUDA}.` },
      ],
    },
  },
  {
    id: 'nivelar', rol: 'lider', minutos: 10, ruta: '#/', requiere: 'lider',
    titulo: 'Asignar los niveles de una persona', para: 'El primer paso: marcar en qué nivel está hoy en cada habilidad de su cargo.',
    pasos: [
      'En <b>Inicio</b>, en <b>Tu equipo</b>, ves a cada persona con el paso en el que está. Elige <b>Asignar niveles</b>.',
      'Verás una habilidad a la vez, con la descripción de los cuatro niveles. El que pide el cargo está marcado.',
      'Elige el nivel que mejor cuenta lo que la persona hace hoy. Puedes hacerlo con ella al lado, o hacerlo tú y mostrárselo después.',
      'Al final revisas y eliges <b>Guardar los niveles</b>. La persona los ve desde ese momento.',
    ],
    img: 'nivelar', marca: [22, 34, 54, 57], alt: 'Niveles de una persona, una habilidad a la vez. Marcados: los cuatro niveles con su descripción; el que pide el cargo tiene etiqueta.',
    aviso: { texto: 'Solo tú asignas los niveles: el par no participa. Puedes revisarlos mientras la evaluación no esté aprobada.' },
    pregunta: {
      texto: '¿Cómo eliges el nivel de una habilidad?',
      opciones: [
        { t: 'Por la descripción que mejor cuenta lo que la persona hace hoy.', ok: true, por: 'Exacto. El nivel que pide el cargo ya está en el sistema y se compara solo.' },
        { t: 'Por el nivel que pide su cargo.', ok: false, por: 'Eso ya lo sabe el sistema. Si eliges por lo esperado, no se ve dónde puede crecer.' },
      ],
    },
  },
  {
    id: 'calificar', rol: 'lider', minutos: 10, ruta: '#/equipo', requiere: 'lider',
    titulo: 'Elegir el par y calificar', para: 'Elegir quién más evalúa a la persona y ponerle tus notas de 1 a 5.',
    pasos: [
      'Desde <b>Mi equipo</b>, elige el nombre de la persona. Arriba está <b>Evaluación de esta ronda</b>, con sus cinco pasos.',
      'En el paso <b>2. Par</b>, elige a alguien que trabaje con ella y pueda calificar su desempeño. Elige <b>Elegir</b>.',
      'En el paso <b>3. Notas de 1 a 5</b>, elige <b>Calificar</b>. Pones una nota por habilidad, con el nivel que asignaste como referencia.',
      'Con nota menor a 3, el comentario es obligatorio. Mientras tanto solo ves cuántas notas lleva cada uno, no cuáles.',
    ],
    img: 'calificar', marca: [1, 53, 97, 37], alt: 'Detalle de una persona, Evaluación de esta ronda. Marcados: el paso 2, Par, y el paso 3, Notas de 1 a 5, con el botón Calificar.',
    aviso: { texto: 'Si cambias el par, lo que el par anterior ya calificó deja de contar.', peligro: true },
    pregunta: {
      texto: 'Ya enviaste tus notas. ¿Puedes ver las del par?',
      opciones: [
        { t: 'Sí, en cuanto el par las envía.', ok: false, por: 'No. La evaluación es ciega: nadie ve las notas de los otros hasta que los tres terminan.' },
        { t: 'Sí, pero solo cuando los tres terminaron.', ok: true, por: 'Correcto. Antes de eso ves quién ya envió, pero no las notas ni los comentarios.' },
      ],
    },
  },
  {
    id: 'aprobar', rol: 'lider', minutos: 5, ruta: '#/equipo', requiere: 'lider',
    titulo: 'Revisar y aprobar', para: 'Leer las tres miradas, conversarlas y cerrar la evaluación.',
    pasos: [
      'Cuando los tres terminan, la persona aparece como <b>Lista para aprobar</b>. Elige <b>Revisar</b>.',
      'En <b>Habilidad por habilidad</b> ves las notas de los tres. El botón <b>Comentarios</b> muestra lo que escribió cada uno.',
      'Las diferencias grandes entre tu nota y la de la persona son el mejor punto de partida para conversar.',
      'Elige <b>Aprobar evaluación</b>. La persona ve sus notas y las de su líder y su par, sin los comentarios.',
    ],
    img: 'aprobar', marca: [1, 77, 97, 14], alt: 'Detalle de una persona lista para aprobar. Marcado: el paso 4, Revisar y aprobar, con el botón Aprobar evaluación.',
    aviso: { texto: 'Una evaluación aprobada ya no se puede cambiar. Si hay que corregirla, la administración la reabre.', peligro: true },
    pregunta: {
      texto: '¿Qué ve la persona cuando apruebas su evaluación?',
      opciones: [
        { t: 'Las notas de los tres y sus resultados, sin los comentarios.', ok: true, por: 'Exacto. Los comentarios quedan para ti: úsalos en la conversación.' },
        { t: 'Todo, comentarios incluidos.', ok: false, por: 'No. La persona ve solo los números. Los comentarios los ves tú.' },
      ],
    },
  },
  {
    id: 'tablero', rol: 'lider', minutos: 3, ruta: '#/equipo', requiere: 'lider',
    titulo: 'Ver cómo está tu equipo', para: 'Saber de un vistazo en qué paso va cada persona y dónde está frente a su cargo.',
    pasos: [
      'Abre <b>Mi equipo</b> en el menú.',
      'Arriba, <b>El equipo en conjunto</b>: evaluaciones aprobadas, quién cumple su nivel y quién tiene brechas.',
      'En <b>Persona por persona</b>, primero aparece quien más lejos está de su nivel. La columna <b>Evaluación</b> dice en qué paso va y qué te toca.',
      'La <b>Matriz de talento</b> cruza el desempeño en funciones con el de soft y hard skills. El nombre de cada persona abre su detalle.',
    ],
    img: 'equipo', marca: [1, 58, 97, 42], alt: 'Mi equipo. Marcada: la tabla con cada persona, su nivel, sus brechas y el paso de su evaluación.',
    aviso: { texto: 'Si ves avisos arriba de la tabla, ábrelos antes de sacar conclusiones: dicen qué números todavía son parciales.' },
    pregunta: {
      texto: '¿Quién aparece primero en la lista?',
      opciones: [
        { t: 'Quien tiene el puntaje de nivel más bajo.', ok: false, por: 'No: ese número solo engaña. Primero va quien tiene más habilidades por debajo de lo esperado.' },
        { t: 'Quien más lejos está del nivel que espera su cargo.', ok: true, por: 'Correcto. Ordenar por puntaje de nivel pondría arriba a alguien junior que cumple todo.' },
      ],
    },
  },
  {
    id: 'escribir-plan', rol: 'lider', minutos: 10, ruta: '#/equipo', requiere: 'lider',
    titulo: 'Armar el plan 70/20/10', para: 'Elegir qué va a trabajar la persona y cómo.',
    pasos: [
      'En el detalle de la persona, paso <b>5. Plan 70/20/10</b>, elige <b>Armar el plan</b>. Se puede cuando los tres terminaron de calificar.',
      'En cada categoría, abre <b>Agregar una prioridad</b>. Ves cada habilidad con su nivel, su desempeño y un diagnóstico. Puedes tener hasta dos prioridades activas por categoría.',
      'En 70 % y 20 % lees la sugerencia y escribes tu propuesta: es obligatoria y no puede ser igual a la sugerencia. En 10 % buscas en LinkedIn Learning y agregas cursos.',
      'Al agregar una prioridad, la IA prepara su propia sugerencia y unos temas de cursos. Tarda unos minutos y aparece sola en la tarjeta; mientras tanto ves una sugerencia básica y puedes guardar sin esperar. Al aprobar una evaluación, las brechas más grandes ya quedan pedidas.',
      'Elige <b>Guardar prioridad</b>. La persona ve su plan cuando apruebas la evaluación, sin las sugerencias.',
    ],
    img: 'plan-lider', marca: [3, 30, 93, 70], alt: 'Plan de una persona. Marcadas: las acciones 70 % y 20 %, con la sugerencia y la propuesta, y los cursos del 10 %.',
    aviso: { texto: 'Escríbelo con la persona, no para ella: un plan acordado se cumple más. Si cancelas las tres acciones de una prioridad, se libera su cupo.' },
    pregunta: {
      texto: '¿Qué escribes en la propuesta?',
      opciones: [
        { t: 'Lo que la persona va a hacer de verdad, con mis palabras.', ok: true, por: 'Eso es: en qué proyecto, con quién y para cuándo. La sugerencia es solo un punto de partida.' },
        { t: 'Copio la sugerencia, que ya está bien escrita.', ok: false, por: 'No se puede: la propuesta tiene que ser tuya y distinta de la sugerencia.' },
      ],
    },
  },
];

const FAQ = [
  ['Empecé mi autoevaluación en otro computador y aquí no aparece.', 'Lo que no enviaste se guarda solo en el navegador donde lo hiciste. Termínala allá, o empiézala de nuevo aquí.'],
  ['La herramienta me sacó y me pide el código otra vez.', 'La sesión dura 8 horas. Pide un código nuevo: te devolvemos a donde estabas y lo que no enviaste sigue guardado.'],
  ['Envié mi autoevaluación y no veo mis notas.', 'Es lo esperado. Nadie ve las notas hasta que tú, tu líder y tu par terminan y tu líder aprueba la evaluación.'],
  ['No me deja pasar a la siguiente habilidad.', 'Falta la nota, o tu nota es menor a 3 y falta el comentario. Con menos de 3, el comentario es obligatorio.'],
  ['Mi líder ya aprobó y quiero cambiar una nota.', 'Una evaluación aprobada ya no se cambia. Habla con tu líder: si hace falta, la administración la reabre.'],
  ['No veo a una persona de mi equipo.', 'Solo ves a quienes te reportan directamente. Si falta alguien, escribe a Personas para revisar a qué equipo pertenece.'],
  ['La ronda está cerrada y me faltó enviar.', 'Ya no se puede enviar desde la herramienta. Escribe a Personas.'],
  ['¿Por qué hay dos números, de 1 a 5 y de 40 a 100?', 'Son dos resultados. El puntaje de nivel (40 a 100) sale de los niveles que asigna tu líder. El desempeño (1 a 5) sale de las notas de los tres.'],
];

const GLOSARIO = [
  ['Ronda', 'El periodo en que se hacen las evaluaciones, por ejemplo «Piloto 2026». Cuando se cierra, ya no se puede enviar nada.'],
  ['Nivel', 'Básico, Intermedio, Avanzado o Experto. Lo asigna tu líder en cada habilidad. Cada habilidad trae lo que significa cada nivel.'],
  ['Nivel esperado', 'El nivel que tu cargo pide en cada habilidad. Lo define Personas para cada cargo.'],
  ['Puntaje de nivel', 'Un número de 40 a 100 que junta todos tus niveles. Siempre va junto a cuántas habilidades están en el nivel esperado.'],
  ['Nota', 'De 1 a 5, con un decimal. La ponen tú, tu líder y tu par en cada habilidad. Dice cómo aplicas lo que sabes.'],
  ['Desempeño', 'El promedio de las notas de los tres. Funciones del rol pesan 50 %; soft skills y hard skills, 25 % cada una.'],
  ['Brechas', 'Las habilidades que hoy están por debajo del nivel esperado.'],
  ['Par', 'Un compañero que elige tu líder para evaluarte. Su nombre no se muestra.'],
  ['Aprobar', 'Lo que hace tu líder cuando los tres terminaron. Desde ahí ves tus notas, y la evaluación ya no se cambia.'],
  ['Plan 70/20/10', '70 % experiencia en el trabajo, 20 % mentoría y 10 % formación. Hasta dos prioridades por categoría.'],
  ['Matriz de talento', 'Una cuadrícula de 9 casillas. Cruza tu desempeño en funciones con tu desempeño en soft y hard skills, con una recomendación por casilla.'],
];

/* ------------------------------------------------------------- utilidades */

const ROLES = ['colaborador', 'lider'];
const leer = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin memoria */ } };

function captura(nombre, marca, alt) {
  return `
    <figure class="ayuda-captura">
      <span class="ayuda-captura__marco">
        <img src="${IMG(nombre)}" alt="${esc(alt)}" loading="lazy" width="800" height="506">
        ${marca ? `<span class="ayuda-captura__marca" aria-hidden="true"
          style="left:${marca[0]}%;top:${marca[1]}%;width:${marca[2]}%;height:${marca[3]}%"></span>` : ''}
      </span>
    </figure>`;
}

function pregunta(id, q) {
  return `
    <fieldset class="ayuda-quiz" data-quiz="${id}">
      <legend>Comprueba: ${esc(q.texto)}</legend>
      ${q.opciones.map((o, i) => `
        <label class="ayuda-quiz__opcion">
          <input type="radio" name="q-${id}" value="${i}">
          <span>${esc(o.t)}</span>
        </label>`).join('')}
      <p class="ayuda-quiz__respuesta" role="status"></p>
    </fieldset>`;
}

/** Al responder: la razón, siempre; y si es correcta, `alAcertar`. */
function conectarPreguntas(raiz, preguntas, alAcertar = () => {}) {
  raiz.querySelectorAll('[data-quiz]').forEach((f) => {
    f.addEventListener('change', (e) => {
      const id = f.dataset.quiz;
      const o = preguntas[id].opciones[Number(e.target.value)];
      const r = f.querySelector('.ayuda-quiz__respuesta');
      r.className = `ayuda-quiz__respuesta ${o.ok ? 'ayuda-quiz__respuesta--ok' : 'ayuda-quiz__respuesta--no'}`;
      r.innerHTML = `${icon(o.ok ? 'check' : 'alert')}<span><b>${o.ok ? 'Bien.' : 'Casi.'}</b> ${esc(o.por)}</span>`;
      if (o.ok) alAcertar(id);
    });
  });
}

/* ======================================================== manual de uso */

export function vistaAyuda({ sesion, params }) {
  const yo = sesion?.persona;
  const llave = `cdp.ayuda.${yo?.id ?? 'visita'}`;
  const esLider = Boolean(yo?.roles.includes('lider'));
  const guardado = leer(llave, {});
  let rol = ROLES.includes(guardado.rol) ? guardado.rol : (esLider ? 'lider' : 'colaborador');
  const hechas = new Set(Array.isArray(guardado.hechas) ? guardado.hechas : []);
  const persistir = () => guardar(llave, { rol, hechas: [...hechas] });
  const preguntas = Object.fromEntries(TAREAS.map((t) => [t.id, t.pregunta]));

  const visibles = () => TAREAS.filter((t) => t.rol === 'todos' || rol === 'lider');
  // «Ir a hacerlo» solo si esa pantalla le corresponde a quien lee.
  const puedeIr = (t) => yo && t.ruta && (t.requiere === 'lider' ? esLider : t.requiere === 'cargo' ? Boolean(yo.cargo_id) : true);

  const tarjeta = (t, n) => {
    const hecha = hechas.has(t.id);
    return `
      <details class="ayuda-tarea${hecha ? ' ayuda-tarea--hecha' : ''}" id="tarea-${t.id}">
        <summary class="ayuda-tarea__cabeza">
          <span class="ayuda-tarea__num" aria-hidden="true">${hecha ? icon('check') : n}</span>
          <span class="ayuda-tarea__titulos">
            <h3 class="ayuda-tarea__titulo">${esc(t.titulo)}<span class="sr-only ayuda-tarea__estado">${hecha ? ' (entendida)' : ''}</span></h3>
            <span class="ayuda-tarea__para">${esc(t.para)}</span>
          </span>
          <span class="ayuda-tarea__tiempo">tarda unos ${t.minutos} min</span>
          ${icon('chevronRight', { className: 'ayuda-tarea__flecha' })}
        </summary>
        <div class="ayuda-tarea__cuerpo${t.img ? ' ayuda-tarea__cuerpo--con-imagen' : ''}">
          <div class="ayuda-tarea__texto">
            <ol class="ayuda-pasos">${t.pasos.map((p) => `<li>${p}</li>`).join('')}</ol>
            <p class="callout${t.aviso.peligro ? ' callout--warning' : ''} ayuda-aviso">${icon(t.aviso.peligro ? 'alert' : 'info')}<span>${esc(t.aviso.texto)}</span></p>
            ${pregunta(t.id, t.pregunta)}
            ${puedeIr(t) ? `<a class="btn btn--secondary btn--sm" href="${t.ruta}" data-ir="${t.ruta}">Ir a hacerlo, con visita guiada</a>` : ''}
          </div>
          ${t.img ? captura(t.img, t.marca, t.alt) : ''}
        </div>
      </details>`;
  };

  const notaRol = () => (rol === 'lider'
    ? 'Como líder también te evalúan: ves tus tareas y las de tu equipo.'
    : 'Lo que necesitas para evaluarte, ver tu resultado y tu plan.');

  const textoAvance = () => {
    const v = visibles(); const n = v.filter((t) => hechas.has(t.id)).length;
    return { n, total: v.length };
  };

  return {
    html: `
      <div class="page-header ayuda-cabecera">
        <h1 class="page-header__title">Cómo usar Desarrollo de Carrera</h1>
        <p class="ayuda-cabecera__lede">Abre solo la tarea que necesitas: cada una se lee en un minuto.</p>
        <div class="ayuda-rol" role="radiogroup" aria-labelledby="ayuda-rol-etiqueta">
          <span id="ayuda-rol-etiqueta" class="ayuda-rol__etiqueta">Ver las tareas de</span>
          ${ROLES.map((r) => `<button type="button" role="radio" aria-checked="${r === rol}" tabindex="${r === rol ? 0 : -1}" data-rol="${r}">${r === 'lider' ? 'Líder' : 'Colaborador o colaboradora'}</button>`).join('')}
        </div>
      </div>

      <section class="section" aria-labelledby="t-30s">
        <div class="section__head"><h2 class="section__title" id="t-30s">En 30 segundos</h2></div>
        <ol class="ayuda-ciclo">
          <li class="ayuda-ciclo__paso">${icon('scale')}<b>1. Tu líder asigna tus niveles</b><span>En qué nivel estás hoy en cada habilidad de tu cargo. Lo puede hacer contigo.</span></li>
          <li class="ayuda-ciclo__paso">${icon('clipboard')}<b>2. Te ponen una nota de 1 a 5</b><span>Tú, tu líder y un compañero, sin ver las notas de los otros.</span></li>
          <li class="ayuda-ciclo__paso">${icon('barChart')}<b>3. Tu líder aprueba</b><span>Desde ahí ves tus notas y tu resultado, sin los comentarios.</span></li>
          <li class="ayuda-ciclo__paso">${icon('target')}<b>4. Trabajas tu plan</b><span>Tu líder arma un plan 70/20/10 y tú marcas cómo vas.</span></li>
        </ol>
      </section>

      <section class="section" aria-labelledby="t-tareas">
        <div class="section__head"><h2 class="section__title" id="t-tareas">Paso a paso</h2></div>
        <p class="ayuda-nota" id="ayuda-rol-nota" aria-live="polite">${notaRol()}</p>
        <p class="ayuda-progreso" id="ayuda-progreso" aria-live="polite"></p>
        <div id="ayuda-tareas">${visibles().map((t, i) => tarjeta(t, i + 1)).join('')}</div>
      </section>

      <section class="section" aria-labelledby="t-faq">
        <div class="section__head"><h2 class="section__title" id="t-faq">Si te trabas</h2></div>
        <div class="ayuda-faq">
          ${FAQ.map(([p, r]) => `<details class="ayuda-faq__item"><summary>${esc(p)}${icon('chevronRight', { className: 'ayuda-faq__flecha' })}</summary><p>${esc(r)}</p></details>`).join('')}
        </div>
        <p class="ayuda-nota">¿Otra duda? Escribe a Personas (Recursos Humanos): <a href="mailto:${esc(CORREO_AYUDA)}">${esc(CORREO_AYUDA)}</a>.</p>
      </section>

      <section class="section" aria-labelledby="t-glosario">
        <div class="section__head"><h2 class="section__title" id="t-glosario">Palabras que vas a ver</h2></div>
        <dl class="ayuda-glosario">
          ${GLOSARIO.map(([p, d]) => `<div class="ayuda-glosario__item"><dt>${esc(p)}</dt><dd>${esc(d)}</dd></div>`).join('')}
        </dl>
      </section>`,

    montado(raiz) {
      const zona = raiz.querySelector('#ayuda-tareas');
      const avance = raiz.querySelector('#ayuda-progreso');

      // El progreso aparece cuando hay algo que contar: «0 de 9» al entrar se
      // leía como tarea pendiente.
      const pintarAvance = () => {
        const { n, total } = textoAvance();
        avance.textContent = n ? `Ya entendiste ${n} de ${total} tareas.` : '';
      };

      // Acertar marca la tarea en su lugar: sin repintar la lista, que cerraba
      // las otras tarjetas y borraba las respuestas.
      const marcar = (id) => {
        if (hechas.has(id)) return;
        hechas.add(id); persistir();
        const d = zona.querySelector(`#tarea-${CSS.escape(id)}`);
        d?.classList.add('ayuda-tarea--hecha');
        const num = d?.querySelector('.ayuda-tarea__num');
        if (num) num.innerHTML = icon('check');
        const estado = d?.querySelector('.ayuda-tarea__estado');
        if (estado) estado.textContent = ' (entendida)';
        pintarAvance();
      };

      const conectar = () => {
        conectarPreguntas(zona, preguntas, marcar);
        // «Ir a hacerlo»: la visita de esa pantalla arranca al llegar. Con
        // Ctrl o clic central se abre en otra pestaña: ahí no se deja pedida.
        zona.querySelectorAll('[data-ir]').forEach((a) => a.addEventListener('click', (e) => {
          if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
          try { sessionStorage.setItem('cdp.recorrido-pendiente', a.dataset.ir); } catch { /* sin visita */ }
        }));
      };

      const elegirRol = (b) => {
        rol = b.dataset.rol; persistir();
        raiz.querySelectorAll('[data-rol]').forEach((x) => {
          const si = x === b; x.setAttribute('aria-checked', String(si)); x.tabIndex = si ? 0 : -1;
        });
        raiz.querySelector('#ayuda-rol-nota').textContent = notaRol();
        zona.innerHTML = visibles().map((t, i) => tarjeta(t, i + 1)).join('');
        conectar();
        pintarAvance();
      };
      raiz.querySelectorAll('[data-rol]').forEach((b) => b.addEventListener('click', () => elegirRol(b)));
      // Patrón de grupo de opciones: flechas en las cuatro direcciones.
      raiz.querySelector('.ayuda-rol').addEventListener('keydown', (e) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        const otro = raiz.querySelector('[data-rol][aria-checked="false"]');
        elegirRol(otro); otro.focus();
      });

      conectar();
      pintarAvance();

      if (params?.seccion) {
        const d = raiz.querySelector(`#tarea-${CSS.escape(params.seccion)}`);
        if (d) { d.open = true; d.scrollIntoView({ block: 'start' }); d.querySelector('summary').focus({ preventScroll: true }); }
      }
    },
  };
}

/* ================================================ manual de administración */

// [antes, ahora, captura o null, migrado]. Sin captura y migrado: la parte
// existe pero todavía no tiene imagen en el manual.
const REPORTS = [
  ['PROFILE (cargo, nombre, nivel, puntaje)', '«Nivel frente al cargo»: el nivel primero, comparado con el que pide el cargo; la escala de niveles, la tabla de rangos y cuántas habilidades están en el nivel esperado. El puntaje de 40 a 100 va como detalle.', 'mi-desarrollo', true],
  ['Gráfica de barras del resultado por evaluador', '«Desempeño»: la nota general de 1 a 5 y la de cada categoría, con los tres evaluadores al mismo peso. La persona la ve cuando su líder aprueba.', 'adm-desempeno', true],
  ['Gráfica de radar (Employee, Leader, Peer por categoría)', '«Cómo te ve cada evaluador» (en el detalle: «Cómo ven a… sus evaluadores»): las notas de los tres por categoría, con el valor escrito.', 'adm-miradas', true],
  ['Gráfica de barras del resultado por categoría', '«Cada categoría contra lo que el cargo espera»: el nivel de hoy y la marca de lo esperado, con los rangos.', 'adm-categorias', true],
  ['Summary (Required, Employee, Leader, Peer, Result)', '«Habilidad por habilidad»: las notas de los tres, el desempeño, el nivel de hoy, el esperado y la brecha. El líder y la administración ven también los comentarios.', 'adm-tabla', true],
  ['PROFILE OF LEVEL y Escala', 'Los rangos del nivel aparecen en la gráfica de categorías, y el nivel junto al puntaje de nivel.', 'adm-categorias', true],
  ['Categorize talent (matriz de 9, etiqueta y recomendación)', 'Matriz de talento de cada persona, equipo y organización. Desempeño: promedio de funciones. Potencial: promedio de soft y hard skills.', 'adm-matriz', true],
  ['DISC y Career Roadmap', 'Todavía no se migran: quedan pendientes.', null, false],
];

const REGLAS = [
  ['Qué se califica', 'Cada evaluador elegía un nivel (Basic a Expert) por habilidad', 'El líder asigna el nivel. Después los tres ponen una nota de 1 a 5, con un decimal', true],
  ['Pesos de cada evaluador', 'Líder 35 %, par 35 %, empleado 30 %', 'Los tres pesan lo mismo', true],
  ['Valor de cada nivel', 'Basic 40, Intermediate 70, Advanced 90, Expert 100', 'Básico 40, Intermedio 70, Avanzado 85, Experto 100', true],
  ['Rangos del puntaje de nivel', '0-40, 41-70, 71-90, 91-100', 'Básico 40-60, Intermedio 61-75, Avanzado 76-90, Experto 91-100', true],
  ['Pesos por categoría', 'Escritos (50 / 25 / 25), pero ninguna fórmula los usaba', 'Se aplican al nivel y al desempeño: funciones 50 %, soft skills 25 %, hard skills 25 %', true],
  ['Comentarios', 'Una columna de notas por habilidad', 'Uno por habilidad y por evaluador. Obligatorio con nota menor a 3', true],
  ['Evaluador que falta', 'La celda vacía contaba como 0 y hundía el resultado', 'Una celda vacía es «sin calificar», nunca 0. El 1 es la nota más baja', true],
  ['Conceptos de la nota', 'Critical, Low, Satisfactory, Outstanding, Excellent…', 'Igual, en español', false],
  ['Matriz de 9 casillas', 'Cortes en 3 y 4; etiquetas y recomendaciones', 'Igual. Desempeño: promedio de funciones. Potencial: promedio de soft y hard skills', false],
];

const PREGUNTAS_ADMIN = {
  mastertable: {
    texto: 'Quieres cambiar el nivel que un cargo espera en una habilidad. ¿Dónde lo haces?',
    opciones: [
      { t: 'En Administración › Catálogo.', ok: false, por: 'El Catálogo es lo que significa cada nivel (las hojas Functions, Soft Skills y Hard Skills). Lo que espera cada cargo estaba en MasterTable, hoy Cargos.' },
      { t: 'En Administración › Cargos.', ok: true, por: 'Eso es. Y lo que pongas ahí define qué habilidades se nivelan y califican en cada persona de ese cargo.' },
    ],
  },
  escala: {
    texto: '¿Cuánto pesa la nota del par frente a la del líder?',
    opciones: [
      { t: 'Menos: el líder pesa 35 % y el par algo menos.', ok: false, por: 'Ese era el Excel anterior. En el modelo V6 los tres evaluadores pesan lo mismo.' },
      { t: 'Lo mismo: los tres evaluadores pesan igual.', ok: true, por: 'Correcto. El desempeño de cada habilidad es el promedio simple de quienes calificaron.' },
    ],
  },
};

const HOJAS = [
  {
    id: 'assessment', hoja: 'Assessment - Evaluation', oculta: false, img: 'calificar',
    antes: 'Una hoja por persona: el nivel de cada habilidad, las notas del empleado, del líder y del par, y una columna de notas.',
    ahora: 'Son dos pasos. Primero el líder asigna el nivel de cada habilidad (nivelación). Después la persona, su líder y su par ponen cada uno su nota de 1 a 5 desde su cuenta, con un comentario por habilidad.',
    donde: [['Niveles y notas, desde el detalle de una persona', '#/organizacion'], ['Importar Excel ya diligenciados', '#/admin/importar/evaluaciones']],
    dato: 'Hojas Nivelacion (el nivel de cada habilidad) y Evaluaciones (una fila por nota, con su comentario).',
    cambio: 'Nadie escribe por otro, y nadie ve las notas de los otros hasta que los tres terminan. Al importar un Excel, su columna de notas queda como comentario del líder.',
  },
  {
    id: 'reports', hoja: 'Reports - Dashboard', oculta: false, img: 'adm-reporte',
    antes: 'El reporte de una persona: encabezado con cargo, nivel y puntaje; tres gráficas; el resumen por habilidad; la escala; y la matriz «Categorize talent».',
    ahora: 'Se arma solo en Mi desarrollo (lo que ve la persona) y en el detalle de cada persona (lo que ven su líder y la administración). Nivel y desempeño se muestran por separado. Elige cada parte abajo.',
    donde: [['Mi desarrollo', '#/mi-desarrollo'], ['Organización', '#/organizacion']],
    dato: 'No se guarda: se calcula cada vez con los niveles, las notas y las reglas del modelo.',
    cambio: 'La persona ve sus notas solo cuando su líder aprueba, y nunca los comentarios. La administración ve todo, siempre.',
    extra: 'reports',
  },
  {
    id: 'planning', hoja: 'Planning - Career Plan', oculta: false, img: 'plan-lider',
    antes: 'Hasta seis prioridades, cada una con tres acciones (70 % experiencia, 20 % mentoría, 10 % formación), su resultado esperado y su estado.',
    ahora: 'El líder arma el plan desde el detalle de la persona: hasta dos prioridades activas por categoría. En 70 % y 20 % ve una sugerencia de solo lectura, preparada por la IA en unos minutos, y escribe su propia propuesta. En 10 % agrega cursos de LinkedIn Learning.',
    donde: [['Plan 70/20/10, desde el detalle de una persona', '#/organizacion']],
    dato: 'Hoja Prioridades, que reemplaza a Planes. Las sugerencias de la IA quedan en la hoja SugerenciasIA.',
    cambio: 'La propuesta es obligatoria y no puede ser igual a la sugerencia. Cada acción tiene estado: Sin empezar, En curso, Completado o Cancelado. La persona actualiza el estado; solo el líder cancela. Una prioridad cancelada libera su cupo.',
  },
  {
    id: 'catalogo', hoja: 'Functions · Soft Skills · Hard Skills', oculta: true, img: 'adm-catalogo',
    antes: 'Tres hojas con el catálogo: cada función o habilidad con su departamento, su descripción y lo que significa cada nivel (Basic a Expert).',
    ahora: 'Un solo catálogo con las tres categorías. Se busca, se filtra por categoría y departamento, se edita y se desactiva sin borrar.',
    donde: [['Administración › Catálogo', '#/admin/catalogo']],
    dato: 'Hoja Habilidades: una fila por habilidad, con sus cuatro descripciones de nivel.',
    cambio: 'Si falta la descripción de un nivel, el catálogo lo marca («Falta Avanzado»). Las listas por departamento ya no hacen falta: el catálogo filtra por departamento. Cada cambio queda en Auditoría.',
  },
  {
    id: 'mastertable', hoja: 'MasterTable', oculta: true, img: 'adm-cargos',
    antes: 'Qué funciones y habilidades tiene cada cargo, y en qué nivel se esperan.',
    ahora: 'Cada cargo con sus habilidades y el nivel esperado de cada una. Se cambian varios niveles y se guardan juntos, con una confirmación que los lista.',
    donde: [['Administración › Cargos', '#/admin/cargos']],
    dato: 'Hojas Cargos y CargoHabilidades.',
    cambio: 'Define qué habilidades se nivelan y califican en cada persona de ese cargo.',
    extra: 'pregunta',
  },
  {
    id: 'escala', hoja: 'ESCALA', oculta: true, img: null,
    antes: 'Las reglas del cálculo: pesos de cada evaluador, valor de cada nivel, rangos, conceptos y la tabla de la matriz.',
    ahora: 'Las reglas del modelo V6, aplicadas en cada cálculo. No se editan en pantalla, para que nadie cambie el modelo sin querer.',
    donde: [['Se ven aplicadas en Mi desarrollo', '#/mi-desarrollo']],
    dato: 'Hoja Modelo del Excel de datos. Ahí viven también los pesos por categoría, para poder cambiarlos por área más adelante.',
    cambio: 'Varias reglas cambiaron con el modelo V6. Están marcadas en la tabla.',
    extra: 'reglas',
  },
  {
    id: 'pendientes', hoja: 'DISC · Career Roadmap', oculta: false, img: null,
    antes: 'El perfil DISC de la persona y su ruta de carrera.',
    ahora: 'Todavía no están en el portal. El DISC lo subirá solo la administración, y el líder lo verá si existe. La ruta de carrera se define al final.',
    donde: [],
    dato: 'Por ahora, solo en el Excel original.',
    cambio: 'Pendiente: no se migraron todavía.',
  },
];

const NUEVO = [
  ['lock', 'Ingreso con código', 'Cada persona entra con su correo y un código. Sin contraseñas.'],
  ['users', 'Cada uno ve lo suyo', 'La persona ve su resultado; el líder, a su equipo directo; la administración, todo.'],
  ['eyeOff', 'Evaluación ciega', 'Nadie ve las notas de los otros hasta que los tres terminan. La persona ve sus números cuando su líder aprueba.'],
  ['calendar', 'Rondas', 'Se abre, se cierra y se empieza una ronda nueva sin perder la anterior.'],
  ['userCheck', 'El líder elige al par', 'Un par por persona. La administración también puede asignarlo o cambiarlo.'],
  ['upload', 'Importar desde Excel', 'Personas, el catálogo de un área nueva o evaluaciones ya llenas. Se leen en el navegador: los archivos no se suben ni se guardan.'],
  ['user', 'Líder de cada persona', 'Cada persona tiene su cargo, su área y su líder. Si un líder se va, se le asigna otro a sus personas.'],
  ['clock', 'Auditoría', 'Cada cambio con quién, cuándo, antes, después y motivo. Personas, cargos y habilidades se ocultan sin borrar.'],
];

const TAREAS_ADMIN = [
  ['Agregar o corregir una persona', 'Administración › Personas → «Agregar persona» o «Editar». El cargo define qué habilidades se le evalúan; el líder, quién la evalúa como líder.', '#/admin/personas'],
  ['Cambiar los niveles de un cargo', 'Administración › Cargos → abre el cargo, cambia los niveles y elige «Guardar cambios». Se confirman todos juntos.', '#/admin/cargos'],
  ['Cargar personas desde Excel', 'Administración › Importar Excel › Personas → «Descargar plantilla», llena una fila por persona (nombre, correo, cargo, área y correo del líder) y elige el archivo. Revisa qué pasa con cada fila y elige «Cargar». Si el correo ya existe, se actualiza esa persona. Si una fila tiene un error, no se carga ninguna.', '#/admin/importar'],
  ['Cargar el catálogo de un área nueva', 'Administración › Importar Excel › Catálogo de un área → «Descargar plantilla». En «Habilidades» van las funciones del área y las skills nuevas; en «Cargos», cada cargo con sus habilidades y el nivel que pide. Escribe el área, elige el archivo, revisa y elige «Cargar». Carga el catálogo antes que las personas de esa área.', '#/admin/importar/catalogo'],
  ['Importar evaluaciones ya llenas', 'Administración › Importar Excel › Evaluaciones ya llenas → elige uno o varios .xlsx. Se leen en este navegador, uno por uno: no se suben ni se guardan. Revisa la persona y el par de cada archivo. Si ya se conversaron, deja marcada «Dejarlas aprobadas». Elige «Cargar».', '#/admin/importar/evaluaciones'],
  ['Asignar o cambiar un par', 'Lo normal es que lo elija el líder en el detalle de la persona. También puedes hacerlo en Administración › Pares y evaluaciones: elige a la persona y a quien la evalúa. «Solo quienes no tienen pares» muestra lo pendiente.', '#/admin/pares'],
  ['Reabrir una evaluación aprobada', 'Abre el detalle de la persona (desde Organización) → «Reabrir evaluación». Vuelve a ser ciega, la persona deja de ver sus notas y su líder puede cambiar niveles y notas. Queda en Auditoría.', '#/organizacion'],
  ['Cubrir a un líder que se fue', 'Administración › Personas → filtra por ese líder → «Editar» cada persona y elige el nuevo líder. Para devolverlas, repite con el líder original.', '#/admin/personas'],
  ['Cerrar la ronda', 'Administración › Ronda y ajustes → «Cerrar la ronda». Antes te dice cuántas evaluaciones faltan.', '#/admin/ronda'],
  ['Empezar una ronda nueva', 'Administración › Ronda y ajustes → «Empezar una ronda nueva». Las evaluaciones anteriores quedan en el Excel.', '#/admin/ronda'],
  ['Cambiar un peso o un corte del modelo', 'Administración › Fórmulas → «Cambiar» en la fórmula. Recalcula al instante los resultados de todas las personas, también los de rondas cerradas. Pide motivo, queda en Auditoría y se deshace con «Volver al valor del V6».', '#/admin/formulas'],
  ['Saber quién cambió algo', 'Administración › Auditoría, o «Historial» en la fila de una persona o cargo.', '#/admin/auditoria'],
];

const COMPLEJIDAD = [
  ['Entrar', 'Baja', POR_TEAMS
    ? 'El código llega en un chat nuevo de Power Automate que se confunde con otro aviso; vence a los 10 minutos.'
    : 'El código va a correo no deseado; vence a los 10 minutos.'],
  ['Autoevaluación', 'Media', 'Una nota por habilidad del cargo. Con nota menor a 3 pide comentario. Lo no enviado vive en un solo navegador, y «Salir» a la mitad lo borra.'],
  ['Evaluar a un compañero', 'Media', 'No hay opción «no lo he visto» y el 1 es la nota más baja: se pide la nota que se pueda respaldar.'],
  ['Leer el resultado', 'Media', 'Dos resultados: nivel (40 a 100) y desempeño (1 a 5). Las notas aparecen solo cuando el líder aprueba, y eso genera dudas.'],
  ['Líder: niveles, par y notas', 'Media', 'Tres pasos por persona antes de aprobar. Inicio y Mi equipo dicen en qué paso va cada una.'],
  ['Líder: aprobar', 'Media', 'Después de aprobar ya no se cambia nada; solo la administración la reabre.'],
  ['Líder: armar el plan', 'Media', 'Hasta dos prioridades activas por categoría, y la propuesta no puede copiar la sugerencia.'],
  ['Administración', 'Alta', 'Muchas pantallas; los cambios de cargo, de ronda y las importaciones afectan a mucha gente. Todo pide confirmación y queda en Auditoría.'],
];

const enIngles = (t) => `<span lang="en">${esc(t)}</span>`;

function panelReports(sel) {
  return `
    <div class="reports">
      <ul class="reports__lista">
        ${REPORTS.map(([antes, ahora], i) => `
          <li><button type="button" class="reports__item" data-rep="${i}" ${i === sel ? 'aria-current="true"' : ''}>
            <span class="reports__antes">${i === sel ? icon('check', { className: 'reports__marca' }) : ''}${enIngles(antes)}</span>
            <span class="reports__ahora">${esc(ahora)}</span>
          </button></li>`).join('')}
      </ul>
      <div class="reports__vista" id="rep-vista">${vistaReports(sel)}</div>
    </div>`;
}

function vistaReports(i) {
  const [antes, ahora, img, migrado] = REPORTS[i];
  if (img) return `<p class="reports__titulo">Ahora: ${esc(ahora.split(':')[0])}</p>${captura(img, null, `En el portal: ${antes}`)}`;
  return migrado
    ? `<p class="reports__titulo">Ahora: ${esc(ahora.split(':')[0])}</p><p class="ayuda-sin-captura">Todavía sin captura. Se ve en Mi desarrollo y en el detalle de cada persona.</p>`
    : '<p class="ayuda-sin-captura">Todavía no se migra: queda pendiente.</p>';
}

function tablaReglas() {
  return `
    <div class="table-wrap">
      <table class="table">
        <caption class="sr-only">Cada regla del cálculo en el Excel y en el portal.</caption>
        <thead><tr><th scope="col">Regla</th><th scope="col">En el Excel</th><th scope="col">En el portal</th></tr></thead>
        <tbody>
          ${REGLAS.map(([r, a, b, cambio]) => `<tr${cambio ? ' class="table__row--atencion"' : ''}>
            <th scope="row" class="table__rowhead">${esc(r)}</th><td>${esc(a)}</td>
            <td>${cambio ? `<span class="badge badge--warning">Cambió</span> ${esc(b)}` : `<span class="text-muted">${esc(b)}</span>`}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

function panelHoja(h) {
  return `
    <div class="mapa__flujo">
      <div class="mapa__lado mapa__lado--antes">
        <p class="mapa__etiqueta">En el Excel</p>
        <p>${esc(h.antes)}</p>
      </div>
      <span class="mapa__flecha" aria-hidden="true">${icon('arrowRight')}</span>
      <div class="mapa__lado mapa__lado--ahora">
        <p class="mapa__etiqueta">En el portal</p>
        <p>${esc(h.ahora)}</p>
        ${h.donde.length ? `<ul class="mapa__donde">${h.donde.map(([t, r]) => `<li><a href="${r}">${esc(t)} ${icon('arrowRight')}</a></li>`).join('')}</ul>` : ''}
      </div>
    </div>
    <div class="mapa__cuerpo${h.img ? ' mapa__cuerpo--con-imagen' : ''}">
      <dl class="mapa__detalle">
        <div><dt>Qué cambió</dt><dd>${esc(h.cambio)}</dd></div>
        <div><dt>Dónde vive el dato ahora</dt><dd>${esc(h.dato)}</dd></div>
      </dl>
      ${h.img ? captura(h.img, null, `En el portal: ${h.hoja}`) : ''}
    </div>
    ${h.extra === 'reports' ? panelReports(0) : ''}
    ${h.extra === 'reglas' ? `${tablaReglas()}${pregunta('escala', PREGUNTAS_ADMIN.escala)}` : ''}
    ${h.extra === 'pregunta' ? pregunta('mastertable', PREGUNTAS_ADMIN.mastertable) : ''}`;
}

const SECCIONES_ADMIN = [
  ['t-ideas', 'Lo que cambió'], ['t-tareas-adm', 'Tareas de administración'], ['t-mapa', 'Hoja por hoja'],
  ['t-nuevo', 'Lo que el Excel no tenía'], ['t-complejidad', 'Dónde se traba la gente'],
];

export function vistaAyudaAdmin({ params }) {
  const inicial = HOJAS.find((h) => h.id === params?.seccion) ?? HOJAS[0];

  return {
    html: `
      <div class="page-header ayuda-cabecera">
        <h1 class="page-header__title">Manual de administración: del Excel al portal</h1>
        <p class="ayuda-cabecera__lede">Dónde quedó cada hoja del Career Development Tool V6, qué cambió con el modelo V6 y cómo se hacen las tareas del día a día.</p>
        <nav class="ayuda-indice" aria-label="En esta página">
          <ul>${SECCIONES_ADMIN.map(([id, t]) => `<li><button type="button" class="ayuda-indice__enlace" data-saltar-a="${id}">${esc(t)}</button></li>`).join('')}</ul>
        </nav>
      </div>

      <section class="section" aria-labelledby="t-ideas">
        <div class="section__head"><h2 class="section__title" id="t-ideas" tabindex="-1">Lo que cambió, en tres ideas</h2></div>
        <ol class="ayuda-ciclo">
          <li class="ayuda-ciclo__paso">${icon('users')}<b>Cada uno llena lo suyo, a ciegas</b><span>El líder asigna los niveles. Después la persona, su líder y su par ponen sus notas sin ver las de los otros. El líder revisa y aprueba.</span></li>
          <li class="ayuda-ciclo__paso">${icon('barChart')}<b>Dos resultados que no se mezclan</b><span>Nivel frente al cargo (40 a 100) y desempeño (1 a 5). Se calculan solos para cada persona, equipo y área.</span></li>
          <li class="ayuda-ciclo__paso">${icon('database')}<b>El Excel sigue, como almacén</b><span>Los datos viven en el Excel de OneDrive; el portal es la forma de verlos y cambiarlos. Nadie edita el Excel a mano.</span></li>
        </ol>
      </section>

      <section class="section" aria-labelledby="t-tareas-adm">
        <div class="section__head"><h2 class="section__title" id="t-tareas-adm" tabindex="-1">Tareas de administración</h2></div>
        <div class="ayuda-faq">
          ${TAREAS_ADMIN.map(([t, d, r]) => `
            <details class="ayuda-faq__item"><summary>${esc(t)}${icon('chevronRight', { className: 'ayuda-faq__flecha' })}</summary>
              <p>${esc(d)} <a href="${r}">Ir ahí</a></p></details>`).join('')}
        </div>
      </section>

      <section class="section" aria-labelledby="t-mapa">
        <div class="section__head"><h2 class="section__title" id="t-mapa" tabindex="-1">Hoja por hoja</h2></div>
        <p class="ayuda-nota">Elige una hoja, como en el Excel. Las que estaban ocultas lo dicen.</p>
        <div class="mapa">
          <div class="mapa__pestanas" role="tablist" aria-label="Hojas del Excel">
            ${HOJAS.map((h) => `
              <button type="button" role="tab" class="mapa__pestana" id="pest-${h.id}"
                      aria-selected="${h.id === inicial.id}" aria-controls="mapa-panel" tabindex="${h.id === inicial.id ? 0 : -1}"
                      data-hoja="${h.id}">${enIngles(h.hoja)}${h.oculta ? '<span class="mapa__oculta">oculta</span>' : ''}</button>`).join('')}
          </div>
          <div class="mapa__panel" role="tabpanel" id="mapa-panel" aria-labelledby="pest-${inicial.id}" tabindex="0">${panelHoja(inicial)}</div>
        </div>
      </section>

      <section class="section" aria-labelledby="t-nuevo">
        <div class="section__head"><h2 class="section__title" id="t-nuevo" tabindex="-1">Lo que el Excel no tenía</h2></div>
        <ul class="ayuda-nuevo">
          ${NUEVO.map(([ic, t, d]) => `<li class="ayuda-nuevo__item">${icon(ic)}<span><b>${esc(t)}.</b> ${esc(d)}</span></li>`).join('')}
        </ul>
      </section>

      <section class="section" aria-labelledby="t-complejidad">
        <div class="section__head"><h2 class="section__title" id="t-complejidad" tabindex="-1">Dónde se traba la gente</h2></div>
        <p class="ayuda-nota">Para acompañar a las personas en la primera ronda. Cada punto está explicado en el <a href="#/ayuda">Manual de uso</a>.</p>
        <div class="table-wrap">
          <table class="table">
            <caption class="sr-only">Esfuerzo de cada tarea y dónde suelen aparecer dudas.</caption>
            <thead><tr><th scope="col">Tarea</th><th scope="col">Esfuerzo</th><th scope="col">Dónde aparecen dudas</th></tr></thead>
            <tbody>${COMPLEJIDAD.map(([t, c, d]) => `<tr><th scope="row" class="table__rowhead">${esc(t)}</th>
              <td>${c === 'Alta' ? `<b>${c}</b>` : c}</td><td>${esc(d)}</td></tr>`).join('')}</tbody>
          </table>
        </div>
      </section>`,

    montado(raiz) {
      const panel = raiz.querySelector('#mapa-panel');
      const pestanas = [...raiz.querySelectorAll('[role="tab"]')];
      const preguntas = PREGUNTAS_ADMIN;

      const conectarPanel = () => {
        conectarPreguntas(panel, preguntas);
        panel.querySelectorAll('[data-rep]').forEach((b) => b.addEventListener('click', () => {
          const i = Number(b.dataset.rep);
          panel.querySelectorAll('[data-rep]').forEach((x) => {
            const si = x === b;
            if (si) x.setAttribute('aria-current', 'true'); else x.removeAttribute('aria-current');
            x.querySelector('.reports__marca')?.remove();
            if (si) x.querySelector('.reports__antes').insertAdjacentHTML('afterbegin', icon('check', { className: 'reports__marca' }));
          });
          const vista = panel.querySelector('#rep-vista');
          vista.innerHTML = vistaReports(i);
          // En angosto la vista queda debajo de la lista: se lleva a la vista.
          if (matchMedia('(max-width: 48rem)').matches) vista.scrollIntoView({ block: 'nearest' });
        }));
        sincronizarScrollables(panel);
      };

      const elegir = (b, foco = false) => {
        pestanas.forEach((x) => { const si = x === b; x.setAttribute('aria-selected', String(si)); x.tabIndex = si ? 0 : -1; });
        panel.setAttribute('aria-labelledby', b.id);
        panel.innerHTML = panelHoja(HOJAS.find((h) => h.id === b.dataset.hoja));
        conectarPanel();
        if (foco) b.focus();
      };
      pestanas.forEach((b) => b.addEventListener('click', () => elegir(b)));
      raiz.querySelector('[role="tablist"]').addEventListener('keydown', (e) => {
        const i = pestanas.indexOf(document.activeElement);
        if (i < 0) return;
        const j = e.key === 'ArrowRight' ? (i + 1) % pestanas.length : e.key === 'ArrowLeft' ? (i - 1 + pestanas.length) % pestanas.length
          : e.key === 'Home' ? 0 : e.key === 'End' ? pestanas.length - 1 : null;
        if (j === null) return;
        e.preventDefault(); elegir(pestanas[j], true);
      });

      // Índice de la página: botones y no enlaces con #, que el ruteo leería
      // como otra pantalla.
      raiz.querySelectorAll('[data-saltar-a]').forEach((b) => b.addEventListener('click', () => {
        const destino = raiz.querySelector(`#${b.dataset.saltarA}`);
        destino?.scrollIntoView({ block: 'start' });
        destino?.focus({ preventScroll: true });
      }));

      conectarPanel();
      sincronizarScrollables(raiz);
      if (params?.seccion) {
        raiz.querySelector('.mapa').scrollIntoView({ block: 'start' });
        raiz.querySelector(`#pest-${inicial.id}`)?.focus({ preventScroll: true });
      }
    },
  };
}
