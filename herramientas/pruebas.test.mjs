/* =========================================================================
   PRUEBAS DEL MOTOR — npm run probar
   =========================================================================
   Corren el motor compilado sobre el Excel de prueba, igual que el flujo.
   Lo que más importa probar es lo que el front NO puede garantizar: que
   nadie reciba datos de un equipo que no lidera, aunque llame al flujo a mano.
   ========================================================================= */

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { cargarMotor, cargarMain, libroSimulado, leerLibro, fuenteSobre, entropia } from './libro.mjs';

const ejecutar = cargarMotor();
let tablas;
let fuente;
let reloj = Date.UTC(2026, 10, 10, 15, 0, 0);

before(async () => {
  tablas = await leerLibro();
  fuente = fuenteSobre(tablas);
});

function llamar(peticion, { crudo = false } = {}) {
  reloj += 61_000; // más que la espera entre códigos
  const salida = JSON.parse(ejecutar(fuente, crudo ? peticion : JSON.stringify(peticion), entropia(), reloj));
  return salida;
}

const r = (accion, datos = {}, token = undefined) => llamar({ accion, token, datos }).respuesta;

function entrarComo(correo) {
  reloj += 3_600_000; // cada ingreso en otra hora: el límite de códigos por hora no interfiere entre pruebas
  const s = llamar({ accion: 'solicitarCodigo', datos: { correo } });
  assert.ok(s.correo, `no salió correo para ${correo}`);
  const codigo = s.correo.html.match(/>(\d{6})</)[1];
  const v = r('verificarCodigo', { correo, codigo });
  assert.equal(v.ok, true, JSON.stringify(v));
  return v.token;
}

const ids = (lista) => lista.map((p) => p.id).sort();

/** Habilidades del cargo de una persona, según lo que ve quien pregunta. */
function skillsDe(d, personaId) {
  const p = d.personas.find((x) => x.id === personaId);
  return d.cargos.find((c) => c.id === p.cargo_id).habilidades.map((h) => h.skill_id);
}
const todas = (skills, valor) => Object.fromEntries(skills.map((s) => [s, valor]));

/* ------------------------------------------------------------- ingreso */

test('un correo que no existe recibe la misma respuesta y ningún correo', () => {
  const s = llamar({ accion: 'solicitarCodigo', datos: { correo: 'nadie@example.com' } });
  assert.equal(s.correo, null);
  assert.equal(s.respuesta.ok, true);
  const real = llamar({ accion: 'solicitarCodigo', datos: { correo: 'marcela.duarte@example.com' } });
  assert.deepEqual(real.respuesta, s.respuesta, 'la respuesta no debe delatar si el correo existe');
});

test('la respuesta al navegador nunca incluye el código', () => {
  const s = llamar({ accion: 'solicitarCodigo', datos: { correo: 'ivan.restrepo@example.com' } });
  const codigo = s.correo.html.match(/>(\d{6})</)[1];
  assert.ok(!JSON.stringify(s.respuesta).includes(codigo));
});

test('código equivocado: se rechaza y se invalida tras los intentos máximos', () => {
  const correo = 'andres.villalba@example.com';
  const s = llamar({ accion: 'solicitarCodigo', datos: { correo } });
  const bueno = s.correo.html.match(/>(\d{6})</)[1];
  const malo = bueno === '111111' ? '222222' : '111111';
  for (let i = 0; i < 5; i += 1) assert.equal(r('verificarCodigo', { correo, codigo: malo }).error.codigo, 'codigo');
  assert.equal(r('verificarCodigo', { correo, codigo: bueno }).error.codigo, 'codigo', 'tras 5 intentos el código bueno ya no sirve');
});

test('un código nuevo invalida el anterior y un código no sirve dos veces', () => {
  const correo = 'tomas.bedoya@example.com';
  const viejo = llamar({ accion: 'solicitarCodigo', datos: { correo } }).correo.html.match(/>(\d{6})</)[1];
  const nuevo = llamar({ accion: 'solicitarCodigo', datos: { correo } }).correo.html.match(/>(\d{6})</)[1];
  if (viejo !== nuevo) assert.equal(r('verificarCodigo', { correo, codigo: viejo }).ok, false);
  assert.equal(r('verificarCodigo', { correo, codigo: nuevo }).ok, true);
  assert.equal(r('verificarCodigo', { correo, codigo: nuevo }).ok, false);
});

test('límite de códigos por hora', () => {
  const correo = 'lorena.cespedes@example.com';
  let enviados = 0;
  for (let i = 0; i < 8; i += 1) if (llamar({ accion: 'solicitarCodigo', datos: { correo } }).correo) enviados += 1;
  assert.equal(enviados, 5);
  reloj += 3_600_000;
});

test('sin sesión no hay datos', () => {
  assert.equal(r('inicio', {}, 'x'.repeat(48)).error.codigo, 'sesion');
  assert.equal(r('inicio').error.codigo, 'sesion');
});

test('la petición envuelta en $content base64 (como puede llegar del flujo) se entiende', () => {
  const t = entrarComo('mateo.sanchez@example.com');
  const json = JSON.stringify({ accion: 'inicio', token: t });
  const envuelto = JSON.stringify({ '$content-type': 'text/plain', '$content': Buffer.from(json, 'utf8').toString('base64') });
  assert.equal(llamar(envuelto, { crudo: true }).respuesta.ok, true);
});

/* --------------------------------------------------------------- alcance */

test('una líder ve a sus reportes directos y a nadie de otro equipo', () => {
  const t = entrarComo('rocio.tamayo@example.com');
  const d = r('inicio', {}, t);
  const reportes = d.personas.filter((p) => p.relacion === 'reporte');
  assert.deepEqual(ids(reportes),
    ['andres-villalba', 'ivan-restrepo', 'lorena-cespedes', 'marcela-duarte', 'paula-salgado', 'tomas-bedoya']);
  // Claudia y Ximena reportan a Paula, que reporta a Rocío: fuera del alcance.
  const todas = ids(d.personas);
  for (const ajena of ['claudia-ferrer', 'ximena-robledo', 'sergio-maldonado', 'diego-castano']) {
    assert.ok(!todas.includes(ajena), `${ajena} no debería llegar`);
    assert.ok(!d.evaluaciones.filas.some((e) => e[0] === ajena), `evaluaciones de ${ajena} no deberían llegar`);
  }
  assert.ok(d.usuario.roles.includes('lider'));
  assert.ok(!d.usuario.roles.includes('admin'));
  assert.equal(d.administracion, undefined);
});

test('con la evaluación aprobada, la persona ve las notas de los tres sin quién ni comentarios', () => {
  const t = entrarComo('andres.villalba@example.com');
  const d = r('inicio', {}, t);
  const ajenas = d.evaluaciones.filas.filter((e) => e[4] !== 'yo');
  assert.ok(ajenas.length > 0);
  assert.ok(ajenas.every((e) => e[4] === ''), 'el evaluador ajeno debe llegar vacío');
  assert.ok(ajenas.every((e) => e[5] === ''), 'los comentarios ajenos no llegan a la persona');
  assert.deepEqual([...new Set(d.evaluaciones.filas.map((e) => e[2]))].sort(), ['Employee', 'Leader', 'Peer']);
  assert.equal(d.progreso['andres-villalba'].aprobada, true);
  assert.equal(d.progreso['andres-villalba'].par_id, null, 'la persona no sabe quién fue su par');
  assert.ok(d.personas.filter((p) => p.id !== 'andres-villalba').every((p) => p.correo === undefined));
  // Su plan llega, sin las sugerencias.
  assert.ok(d.prioridades.length > 0);
  assert.ok(d.prioridades.every((x) => !('sugerencia70' in x)));
});

test('evaluación ciega: sin aprobar, la persona solo ve lo suyo; el líder no ve lo ajeno hasta que los tres terminan', () => {
  const sergio = r('inicio', {}, entrarComo('sergio.maldonado@example.com'));
  assert.ok(sergio.evaluaciones.filas.every((e) => e[4] === 'yo'));
  assert.equal(sergio.prioridades.length, 0);

  // Sergio: autoevaluación y líder enviadas, falta el par.
  const camilo = r('inicio', {}, entrarComo('camilo.estrada@example.com'));
  const deSergio = camilo.evaluaciones.filas.filter((e) => e[0] === 'sergio-maldonado');
  assert.ok(deSergio.length > 0 && deSergio.every((e) => e[4] === 'yo' && e[2] === 'Leader'));
  assert.equal(camilo.progreso['sergio-maldonado'].completa, false);
  assert.ok(camilo.progreso['sergio-maldonado'].Employee > 0, 'el líder sí ve que la persona ya envió');
  assert.equal(camilo.progreso['sergio-maldonado'].par_id, 'julian-arboleda');

  // Lorena: los tres terminaron. Rocío ve todo, con comentarios y sin quién.
  const rocio = r('inicio', {}, entrarComo('rocio.tamayo@example.com'));
  const deLorena = rocio.evaluaciones.filas.filter((e) => e[0] === 'lorena-cespedes');
  assert.deepEqual([...new Set(deLorena.map((e) => e[2]))].sort(), ['Employee', 'Leader', 'Peer']);
  assert.ok(deLorena.some((e) => e[5]), 'llegan los comentarios de las notas bajas');
  assert.equal(rocio.progreso['lorena-cespedes'].completa, true);
  // Nivelación: la ve el líder.
  assert.ok(rocio.nivelacion.filas.some((n) => n[0] === 'lorena-cespedes'));
});

test('a un par solo le llegan sus propias respuestas, y no ve la nivelación', () => {
  const t = entrarComo('tomas.bedoya@example.com');
  const d = r('inicio', {}, t);
  const deLorena = d.evaluaciones.filas.filter((e) => e[0] === 'lorena-cespedes');
  assert.ok(deLorena.length > 0);
  assert.ok(deLorena.every((e) => e[4] === 'yo' && e[2] === 'Peer'));
  assert.ok(!d.nivelacion.filas.some((n) => n[0] === 'lorena-cespedes'));
  assert.equal(d.progreso['lorena-cespedes'], undefined);
});

test('no se puede evaluar a alguien fuera del alcance, aunque se pida a mano', () => {
  const t = entrarComo('rocio.tamayo@example.com');
  const e = r('guardarEvaluacion', { evaluadoId: 'claudia-ferrer', respuestas: { 'f-support-x': 4 } }, t);
  assert.equal(e.error.codigo, 'permiso');
});

test('el rol sale de la relación, no de la petición; reenviar no duplica', () => {
  const t = entrarComo('rocio.tamayo@example.com');
  const d = r('inicio', {}, t);
  const resp = todas(skillsDe(d, 'marcela-duarte'), 3);
  const antes = tablas.Evaluaciones.valores.length;
  const g = r('guardarEvaluacion', { evaluadoId: 'marcela-duarte', rol: 'Employee', respuestas: resp }, t);
  assert.equal(g.rol, 'Leader');
  const despues = tablas.Evaluaciones.valores.length;
  r('guardarEvaluacion', { evaluadoId: 'marcela-duarte', respuestas: resp }, t);
  assert.equal(tablas.Evaluaciones.valores.length, despues, 'reenviar no agrega filas');
  assert.ok(despues >= antes);
});

test('notas: de 1 a 5 con un decimal; bajo 3 exigen comentario; habilidades ajenas se rechazan', () => {
  const t = entrarComo('rocio.tamayo@example.com');
  const [sid] = skillsDe(r('inicio', {}, t), 'marcela-duarte');
  const g = (v) => r('guardarEvaluacion', { evaluadoId: 'marcela-duarte', respuestas: { [sid]: v } }, t);
  assert.equal(g(9).error.codigo, 'datos');
  assert.equal(g(0).error.codigo, 'datos', 'el 0 no existe: el mínimo es 1');
  assert.equal(g(3.25).error.codigo, 'datos', 'un solo decimal');
  assert.equal(g({ puntaje: 2.4 }).error.codigo, 'comentario');
  assert.equal(g({ puntaje: 2.4, comentario: 'Escaló casos simples durante el trimestre.' }).ok, true);
  assert.equal(g({ puntaje: '3,7' }).ok, true, 'acepta coma decimal');
  assert.equal(r('guardarEvaluacion', { evaluadoId: 'marcela-duarte', respuestas: { 'no-existe': 3 } }, t).error.codigo, 'datos');
});

test('nivelación: solo el líder la asigna, con niveles válidos', () => {
  const rocio = entrarComo('rocio.tamayo@example.com');
  const skills = skillsDe(r('inicio', {}, rocio), 'marcela-duarte');
  assert.equal(r('guardarNivelacion', { personaId: 'marcela-duarte', niveles: { [skills[0]]: 'Genius' } }, rocio).error.codigo, 'datos');
  const ok = r('guardarNivelacion', { personaId: 'marcela-duarte', niveles: todas(skills, 'Intermediate') }, rocio);
  assert.equal(ok.cambios, skills.length);
  const marcela = entrarComo('marcela.duarte@example.com');
  assert.equal(r('guardarNivelacion', { personaId: 'marcela-duarte', niveles: todas(skills, 'Expert') }, marcela).error.codigo, 'permiso');
  assert.ok(r('inicio', {}, marcela).nivelacion.filas.some((n) => n[0] === 'marcela-duarte'), 'la persona ve sus niveles');
});

test('el par lo elige el líder; cambiarlo anula lo que calificó el anterior', () => {
  const rocio = entrarComo('rocio.tamayo@example.com');
  assert.equal(r('elegirPar', { evaluadoId: 'marcela-duarte', evaluadorId: 'marcela-duarte' }, rocio).error.codigo, 'datos');
  assert.equal(r('elegirPar', { evaluadoId: 'marcela-duarte', evaluadorId: 'rocio-tamayo' }, rocio).error.codigo, 'datos', 'el líder no es par');
  assert.equal(r('elegirPar', { evaluadoId: 'marcela-duarte', evaluadorId: 'ivan-restrepo' }, rocio).cambios, 1);
  const ivan = entrarComo('ivan.restrepo@example.com');
  const skills = skillsDe(r('inicio', {}, ivan), 'marcela-duarte');
  assert.equal(r('guardarEvaluacion', { evaluadoId: 'marcela-duarte', respuestas: todas(skills, 4) }, ivan).rol, 'Peer');

  const cambio = r('elegirPar', { evaluadoId: 'marcela-duarte', evaluadorId: 'tomas-bedoya' }, rocio);
  assert.equal(cambio.anuladas, skills.length);
  assert.equal(r('guardarEvaluacion', { evaluadoId: 'marcela-duarte', respuestas: todas(skills, 4) }, ivan).error.codigo, 'permiso');
  const camilo = entrarComo('camilo.estrada@example.com');
  assert.equal(r('elegirPar', { evaluadoId: 'marcela-duarte', evaluadorId: 'sergio-maldonado' }, camilo).error.codigo, 'permiso');
});

test('aprobar: solo con los tres completos; después la persona ve sus notas y nadie puede editar', () => {
  const rocio = entrarComo('rocio.tamayo@example.com');
  assert.equal(r('aprobarEvaluacion', { personaId: 'ivan-restrepo' }, rocio).error.codigo, 'incompleta');
  const lorena = entrarComo('lorena.cespedes@example.com');
  assert.ok(r('inicio', {}, lorena).evaluaciones.filas.every((e) => e[4] === 'yo'));
  assert.equal(r('aprobarEvaluacion', { personaId: 'lorena-cespedes' }, lorena).error.codigo, 'permiso');

  assert.equal(r('aprobarEvaluacion', { personaId: 'lorena-cespedes' }, rocio).ok, true);
  const d = r('inicio', {}, lorena);
  assert.deepEqual([...new Set(d.evaluaciones.filas.map((e) => e[2]))].sort(), ['Employee', 'Leader', 'Peer']);
  const skills = skillsDe(d, 'lorena-cespedes');
  assert.equal(r('guardarEvaluacion', { evaluadoId: 'lorena-cespedes', respuestas: todas(skills, 4) }, lorena).error.codigo, 'aprobada');

  const admin = entrarComo('fabian.otero@example.com');
  assert.equal(r('admin.reabrirEvaluacion', { personaId: 'lorena-cespedes', motivo: 'prueba' }, admin).cambios, 1);
  assert.ok(r('inicio', {}, lorena).evaluaciones.filas.every((e) => e[4] === 'yo'), 'reabierta vuelve a ser ciega');
});

test('las acciones de administración se niegan a quien no es admin', () => {
  const t = entrarComo('rocio.tamayo@example.com');
  const a = r('admin.actualizar', { entidad: 'persona', id: 'claudia-ferrer', cambios: { nombre: 'X' } }, t);
  assert.equal(a.error.codigo, 'permiso');
  assert.equal(r('admin.auditoria', {}, t).error.codigo, 'permiso');
});

/* -------------------------------------------- administración y auditoría */

test('sin equipos: cada persona tomó como líder al titular de su equipo, una sola vez', () => {
  entrarComo('fabian.otero@example.com');
  const P = tablas.Personas;
  const col = (c) => P.columnas.indexOf(c);
  const fila = (id) => P.valores.find((v) => v[0] === id);
  assert.ok(col('lider_id') >= 0, 'la columna lider_id se crea sola');
  assert.equal(fila('marcela-duarte')[col('lider_id')], 'rocio-tamayo');
  assert.equal(fila('marcela-duarte')[col('equipo_id')], '', 'el equipo se borra para no migrar dos veces');
  assert.equal(fila('gabriela-montoya')[col('lider_id')], '', 'quien no tenía equipo queda sin líder');
});

test('cambiar el líder de una persona: lo ve el nuevo, deja de verlo el anterior y queda auditado', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const g = entrarComo('gabriela.montoya@example.com');
  const paula = entrarComo('paula.salgado@example.com');
  const reportes = (t) => ids(r('inicio', {}, t).personas.filter((p) => p.relacion === 'reporte'));
  assert.ok(reportes(paula).includes('claudia-ferrer') && !reportes(g).includes('claudia-ferrer'));

  const a = r('admin.actualizar', {
    entidad: 'persona', id: 'claudia-ferrer', cambios: { lider_id: 'gabriela-montoya' }, motivo: 'Paula de licencia',
  }, admin);
  assert.equal(a.cambios, 1);
  assert.ok(reportes(g).includes('claudia-ferrer') && !reportes(paula).includes('claudia-ferrer'));

  const aud = r('admin.auditoria', { filtros: { liderId: 'paula-salgado' } }, admin);
  const cambio = aud.filas.find((f) => f.accion === 'cambiar-lider' && f.entidad_id === 'claudia-ferrer');
  assert.ok(cambio, 'el cambio aparece al filtrar por el líder anterior');
  assert.equal(cambio.despues, 'gabriela-montoya');
  assert.equal(cambio.detalle, 'Paula de licencia');

  r('admin.actualizar', { entidad: 'persona', id: 'claudia-ferrer', cambios: { lider_id: 'paula-salgado' } }, admin);
  assert.ok(reportes(paula).includes('claudia-ferrer'));
});

test('el líder no puede ser la misma persona ni alguien que depende de ella', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const mismo = r('admin.actualizar', { entidad: 'persona', id: 'paula-salgado', cambios: { lider_id: 'paula-salgado' } }, admin);
  assert.equal(mismo.ok, false);
  const ciclo = r('admin.actualizar', { entidad: 'persona', id: 'paula-salgado', cambios: { lider_id: 'claudia-ferrer' } }, admin);
  assert.equal(ciclo.ok, false);
  assert.equal(ciclo.error.codigo, 'datos');
  assert.match(ciclo.error.mensaje, /depende de/);
  const equipo = r('admin.crear', { entidad: 'equipo', valores: { nombre: 'Ya no existe' } }, admin);
  assert.equal(equipo.ok, false, 'ya no se crean equipos');
});

test('ocultar a una persona la saca del tablero de su líder; renombrar queda auditado', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const rocio = entrarComo('rocio.tamayo@example.com');
  r('admin.actualizar', { entidad: 'persona', id: 'ivan-restrepo', cambios: { oculto: true } }, admin);
  assert.ok(!ids(r('inicio', {}, rocio).personas).includes('ivan-restrepo'));
  r('admin.actualizar', { entidad: 'persona', id: 'ivan-restrepo', cambios: { oculto: false, nombre: 'Iván Restrepo Gil' } }, admin);
  const d = r('inicio', {}, rocio);
  assert.equal(d.personas.find((p) => p.id === 'ivan-restrepo').nombre, 'Iván Restrepo Gil');
  const aud = r('admin.auditoria', { filtros: { entidadId: 'ivan-restrepo' } }, admin);
  assert.deepEqual(aud.filas.map((f) => f.accion).slice(0, 3), ['renombrar', 'mostrar', 'ocultar']);
  assert.equal(aud.filas[0].antes, 'Iván Restrepo');
});

test('desactivar a alguien corta su sesión abierta', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const t = entrarComo('daniela.rincon@example.com');
  assert.equal(r('inicio', {}, t).ok, true);
  r('admin.actualizar', { entidad: 'persona', id: 'daniela-rincon', cambios: { activo: false } }, admin);
  assert.equal(r('inicio', {}, t).error.codigo, 'sesion');
  r('admin.actualizar', { entidad: 'persona', id: 'daniela-rincon', cambios: { activo: true } }, admin);
});

test('validaciones: correo duplicado, líder miembro de su propio equipo, desactivarse a sí mismo', () => {
  const admin = entrarComo('fabian.otero@example.com');
  assert.equal(r('admin.actualizar', { entidad: 'persona', id: 'mateo-sanchez', cambios: { correo: 'laura.pineda@example.com' } }, admin).error.codigo, 'datos');
  assert.equal(r('admin.actualizar', { entidad: 'equipo', id: 'eq-rocio-tamayo', cambios: { lider_id: 'marcela-duarte' } }, admin).error.codigo, 'datos');
  assert.equal(r('admin.actualizar', { entidad: 'persona', id: 'fabian-otero', cambios: { activo: false } }, admin).error.codigo, 'datos');
  assert.equal(r('admin.actualizar', { entidad: 'persona', id: 'mateo-sanchez', cambios: { salario: 1 } }, admin).error.codigo, 'datos');
});

test('a un cargo solo se le agregan funciones de su área', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const d = r('inicio', {}, admin);
  const c = d.cargos.find((x) => x.area === 'Support');
  const usadas = new Set((c.habilidades_todas ?? c.habilidades).map((h) => h.skill_id));
  const ajena = d.catalogo.find((s) => s.tipo === 'Funcion' && s.departamento === 'HR');
  const propia = d.catalogo.find((s) => s.tipo === 'Funcion' && s.departamento === 'Support' && !usadas.has(s.id));
  const mal = r('admin.cargoHabilidad', { cargoId: c.id, skillId: ajena.id, nivel: 'Basic' }, admin);
  assert.equal(mal.ok, false);
  assert.match(mal.error.mensaje, /función de HR/);
  const bien = r('admin.cargoHabilidad', { cargoId: c.id, skillId: propia.id, nivel: 'Basic' }, admin);
  assert.equal(bien.ok, true, JSON.stringify(bien));
  r('admin.cargoHabilidad', { cargoId: c.id, skillId: propia.id, nivel: '' }, admin);
});

test('crear una persona con su líder: el líder la ve', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const p = r('admin.crear', { entidad: 'persona', valores: { nombre: 'Sofía Prueba', correo: 'sofia.prueba@example.com', cargo_id: 'qa-ic1', lider_id: 'julian-arboleda', area: 'Engineering' } }, admin);
  assert.equal(p.ok, true);
  const julian = entrarComo('julian.arboleda@example.com');
  assert.ok(ids(r('inicio', {}, julian).personas.filter((x) => x.relacion === 'reporte')).includes(p.id));
  const sofia = entrarComo('sofia.prueba@example.com');
  assert.ok(r('inicio', {}, sofia).usuario.roles.includes('colaborador'));
});

test('anular la evaluación de un evaluador la saca del cálculo y queda auditado', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const d = r('inicio', {}, admin);
  const deLorena = d.evaluaciones.filas.filter((e) => e[0] === 'lorena-cespedes' && e[2] === 'Peer');
  const evaluador = deLorena[0][4];
  const a = r('admin.anularEvaluacion', { evaluadoId: 'lorena-cespedes', evaluadorId: evaluador, rol: 'Peer', motivo: 'par mal asignado' }, admin);
  assert.ok(a.cambios > 0);
  const d2 = r('inicio', {}, admin);
  assert.ok(!d2.evaluaciones.filas.some((e) => e[0] === 'lorena-cespedes' && e[2] === 'Peer' && e[4] === evaluador));
  assert.equal(r('inicio', {}, admin).progreso['lorena-cespedes'].completa, false, 'sin el par, la evaluación deja de estar completa');
  r('admin.anularEvaluacion', { evaluadoId: 'lorena-cespedes', evaluadorId: evaluador, rol: 'Peer', anulada: false }, admin);
  assert.equal(r('inicio', {}, admin).progreso['lorena-cespedes'].completa, true);
});

test('ocultar una habilidad la saca de los cargos para todos menos el admin', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const t = entrarComo('rocio.tamayo@example.com');
  const cargo = r('inicio', {}, t).cargos.find((c) => c.habilidades.length);
  const sid = cargo.habilidades[0].skill_id;
  r('admin.actualizar', { entidad: 'habilidad', id: sid, cambios: { oculto: true } }, admin);
  const c2 = r('inicio', {}, t).cargos.find((c) => c.id === cargo.id);
  assert.ok(!c2.habilidades.some((h) => h.skill_id === sid));
  const cAdmin = r('inicio', {}, admin).cargos.find((c) => c.id === cargo.id);
  assert.ok(cAdmin.habilidades_todas.some((h) => h.skill_id === sid));
  r('admin.actualizar', { entidad: 'habilidad', id: sid, cambios: { oculto: false } }, admin);
});

test('ronda cerrada: no se aceptan evaluaciones', () => {
  const admin = entrarComo('fabian.otero@example.com');
  r('admin.actualizar', { entidad: 'config', id: 'ronda_abierta', cambios: { valor: false } }, admin);
  const t = entrarComo('rocio.tamayo@example.com');
  const [sid] = skillsDe(r('inicio', {}, t), 'marcela-duarte');
  assert.equal(r('guardarEvaluacion', { evaluadoId: 'marcela-duarte', respuestas: { [sid]: 3 } }, t).error.codigo, 'ronda');
  r('admin.actualizar', { entidad: 'config', id: 'ronda_abierta', cambios: { valor: true } }, admin);
});

test('ronda por área: cerrar un área bloquea solo a sus personas, y «como la ronda» vuelve a lo general', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const d0 = r('inicio', {}, admin);
  const marcela = d0.personas.find((p) => p.id === 'marcela-duarte');
  const area = marcela.area;
  assert.ok(!d0.ronda.calendario.some((a) => a.area === area));

  const c = r('admin.rondaArea', { area, inicio: '2027-02-01', cierre: '2027-01-01', estado: 'cerrada' }, admin);
  assert.equal(c.ok, false, 'el cierre antes del inicio no vale');
  assert.equal(r('admin.rondaArea', { area, inicio: '2027-01-10', cierre: '2027-02-28', estado: 'cerrada', motivo: 'Cierre adelantado' }, admin).ok, true);
  const a = r('inicio', {}, admin).ronda.calendario.find((x) => x.area === area);
  assert.deepEqual([a.inicio, a.cierre, a.estado], ['2027-01-10', '2027-02-28', 'cerrada']);

  const t = entrarComo('rocio.tamayo@example.com');
  const [sid] = skillsDe(r('inicio', {}, t), 'marcela-duarte');
  assert.equal(r('guardarEvaluacion', { evaluadoId: 'marcela-duarte', respuestas: { [sid]: 3 } }, t).error.codigo, 'ronda');
  // Otra área sigue abierta.
  assert.equal(r('inicio', {}, admin).ronda.calendario.length, 1, 'las otras áreas siguen como la ronda');

  assert.equal(r('admin.rondaArea', { area, inicio: '', cierre: '', estado: '' }, admin).ok, true);
  const b = r('inicio', {}, admin).ronda.calendario.find((x) => x.area === area);
  assert.deepEqual([b.inicio, b.cierre, b.estado], ['', '', '']);
  const aud = r('admin.auditoria', { filtros: { accion: 'ronda-area' } }, admin);
  assert.ok(aud.filas.some((f) => f.detalle === 'Cierre adelantado'));
});

test('plan: hasta dos prioridades activas por categoría, propuesta propia y estados', () => {
  const t = entrarComo('rocio.tamayo@example.com');
  const d = r('inicio', {}, t);
  // Iván no tiene la evaluación completa: todavía no hay plan.
  const [sidIvan] = skillsDe(d, 'ivan-restrepo');
  const base = { propuesta70: 'Proyecto real', propuesta20: 'Mentoría con Tomás' };
  assert.equal(r('guardarPrioridad', { personaId: 'ivan-restrepo', skillId: sidIvan, ...base }, t).error.codigo, 'incompleta');

  const funciones = skillsDe(d, 'lorena-cespedes').filter((s) => d.catalogo.find((h) => h.id === s).tipo === 'Funcion');
  const sug = { sugerencia70: 'Liderar un proyecto de mejora del equipo.', sugerencia20: 'Mentoría quincenal.' };
  const copia = r('guardarPrioridad', { personaId: 'lorena-cespedes', skillId: funciones[0], ...sug,
    propuesta70: 'liderar un proyecto de mejora del equipo', propuesta20: 'Con Tomás, cada quince días' }, t);
  assert.equal(copia.error.codigo, 'copia', 'copiar la sugerencia no vale');

  const a = r('guardarPrioridad', { personaId: 'lorena-cespedes', skillId: funciones[0], ...sug, ...base,
    cursos10: [{ titulo: 'Curso A', url: 'https://www.linkedin.com/learning/curso-a' }, { titulo: 'Raro', url: 'https://malo.example.com' }] }, t);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(a.prioridad.cursos10[1].url, '', 'solo enlaces de LinkedIn');
  assert.equal(r('guardarPrioridad', { personaId: 'lorena-cespedes', skillId: funciones[1], ...base }, t).ok, true);
  assert.equal(r('guardarPrioridad', { personaId: 'lorena-cespedes', skillId: funciones[2], ...base }, t).error.codigo, 'cupo');

  // Cancelar las tres acciones libera el cupo.
  for (const metodo of ['70', '20', '10']) r('estadoPrioridad', { id: a.prioridad.id, metodo, estado: 'Cancelado' }, t);
  assert.equal(r('guardarPrioridad', { personaId: 'lorena-cespedes', skillId: funciones[2], ...base }, t).ok, true);
  assert.equal(r('estadoPrioridad', { id: a.prioridad.id, metodo: '70', estado: 'En curso' }, t).error.codigo, 'cupo');

  // La persona avanza su plan, pero no lo cancela. Otro líder no lo toca.
  const andres = entrarComo('andres.villalba@example.com');
  const suya = r('inicio', {}, andres).prioridades[0];
  assert.equal(r('estadoPrioridad', { id: suya.id, metodo: '20', estado: 'En curso' }, andres).ok, true);
  assert.equal(r('estadoPrioridad', { id: suya.id, metodo: '20', estado: 'Cancelado' }, andres).error.codigo, 'permiso');
  const camilo = entrarComo('camilo.estrada@example.com');
  assert.equal(r('borrarPrioridad', { id: suya.id }, camilo).error.codigo, 'permiso');
});

test('persona y rol de administración se guardan juntos: si algo falla, no se guarda nada', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const antes = tablas.Auditoria.valores.length;
  const malo = r('admin.actualizar', { entidad: 'persona', id: 'laura-pineda', cambios: { nombre: 'Laura P.', admin: true, correo: 'diego.castano@example.com' } }, admin);
  assert.equal(malo.error.codigo, 'datos');
  assert.equal(tablas.Auditoria.valores.length, antes, 'un error no deja escrituras a medias');
  const bueno = r('admin.actualizar', { entidad: 'persona', id: 'laura-pineda', cambios: { nombre: 'Laura P.', admin: true } }, admin);
  assert.equal(bueno.cambios, 2);
  assert.ok(r('inicio', {}, admin).personas.find((p) => p.id === 'laura-pineda').admin);
  r('admin.actualizar', { entidad: 'persona', id: 'laura-pineda', cambios: { nombre: 'Laura Pineda', admin: false } }, admin);
});

test('niveles esperados en lote, en una sola ejecución', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const c = r('inicio', {}, admin).cargos.find((x) => x.id === 'qa-ic1');
  const [a, b] = c.habilidades;
  const lote = r('admin.cargoHabilidad', { cargoId: 'qa-ic1', cambios: [{ skillId: a.skill_id, nivel: 'Expert' }, { skillId: b.skill_id, nivel: '' }] }, admin);
  assert.equal(lote.cambios, 2);
  const c2 = r('inicio', {}, admin).cargos.find((x) => x.id === 'qa-ic1');
  assert.equal(c2.habilidades.find((h) => h.skill_id === a.skill_id).nivel_esperado, 'Expert');
  assert.ok(!c2.habilidades.some((h) => h.skill_id === b.skill_id));
  r('admin.cargoHabilidad', { cargoId: 'qa-ic1', cambios: [{ skillId: a.skill_id, nivel: a.nivel_esperado }, { skillId: b.skill_id, nivel: b.nivel_esperado }] }, admin);
});

test('salir invalida el token', () => {
  const t = entrarComo('natalia.ospina@example.com');
  assert.equal(r('salir', {}, t).ok, true);
  assert.equal(r('inicio', {}, t).error.codigo, 'sesion');
});

/* ------------------------------------------------------ ejecuciones cruzadas */

test('dos ejecuciones cruzadas sobre la misma fila no se pisan columnas distintas', () => {
  // El flujo no serializa las peticiones. Se simula la peor intercalación: A
  // lee el libro, B lee, escribe y termina, y después A escribe con lo que leyó.
  const admin = entrarComo('fabian.otero@example.com');
  const foto = Object.fromEntries(Object.entries(tablas).map(([n, t]) => [n, { columnas: [...t.columnas], valores: t.valores.map((f) => [...f]) }]));
  const fuenteVieja = { ...fuente, leer: (n) => ({ columnas: [...foto[n].columnas], valores: foto[n].valores.map((f) => [...f]) }) };

  reloj += 1000;
  const b = JSON.parse(ejecutar(fuente, JSON.stringify({ accion: 'admin.actualizar', token: admin, datos: { entidad: 'persona', id: 'marcela-duarte', cambios: { nombre: 'Marcela Duarte B' } } }), entropia(), reloj));
  assert.equal(b.respuesta.ok, true, JSON.stringify(b.respuesta));
  reloj += 1000;
  const a = JSON.parse(ejecutar(fuenteVieja, JSON.stringify({ accion: 'admin.actualizar', token: admin, datos: { entidad: 'persona', id: 'marcela-duarte', cambios: { area: 'Área A' } } }), entropia(), reloj));
  assert.equal(a.respuesta.ok, true, JSON.stringify(a.respuesta));

  const t = tablas.Personas;
  const fila = t.valores.find((f) => f[t.columnas.indexOf('id')] === 'marcela-duarte');
  assert.equal(fila[t.columnas.indexOf('nombre')], 'Marcela Duarte B', 'A pisó el nombre que cambió B');
  assert.equal(fila[t.columnas.indexOf('area')], 'Área A');
});

/* ------------------------------------------------------------ entrada de Excel */

test('main lee el libro, responde y escribe al final (como dentro de Excel)', () => {
  const main = cargarMain();
  const libro = libroSimulado(tablas);
  const correo = 'valentina.guerrero@example.com';
  const antes = tablas.Codigos.valores.length;
  const s = JSON.parse(main(libro, JSON.stringify({ accion: 'solicitarCodigo', datos: { correo } }), entropia()));
  assert.equal(s.respuesta.ok, true, JSON.stringify(s.respuesta));
  assert.ok(s.correo, 'debía salir el correo con el código');
  assert.equal(tablas.Codigos.valores.length, antes + 1, 'el código nuevo no quedó escrito');

  const v = JSON.parse(main(libro, JSON.stringify({ accion: 'verificarCodigo', datos: { correo, codigo: '000000' } }), entropia()));
  assert.equal(v.respuesta.ok, false);
  const t = tablas.Codigos;
  assert.equal(t.valores[antes][t.columnas.indexOf('intentos')], 1, 'el intento fallido no quedó escrito en la celda');
});

test('con conInicio, el guardado trae los datos ya actualizados; sin pedirlo, no', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const cambio = (nombre, extra = {}) => r('admin.actualizar', {
    entidad: 'persona', id: 'natalia-ospina', cambios: { nombre }, ...extra,
  }, admin);
  const con = cambio('Natalia Ospina R.', { conInicio: true });
  assert.equal(con.ok, true, JSON.stringify(con));
  assert.equal(con.inicio.ok, true);
  assert.equal(con.inicio.personas.find((p) => p.id === 'natalia-ospina').nombre, 'Natalia Ospina R.',
    'el inicio de la respuesta debe traer el cambio que se acaba de guardar');
  const sin = cambio('Natalia Ospina');
  assert.equal(sin.ok, true);
  assert.equal(sin.inicio, undefined, 'sin pedirlo, la respuesta no cambia de forma');
  const falla = r('admin.actualizar', { entidad: 'persona', id: 'nadie', cambios: { nombre: 'X' }, conInicio: true }, admin);
  assert.equal(falla.ok, false);
  assert.equal(falla.inicio, undefined, 'un error no trae datos');
  // El ingreso también: validar el código y cargar los datos en una sola ejecución.
  const correo = 'sergio.maldonado@example.com';
  reloj += 3_600_000;
  const codigo = llamar({ accion: 'solicitarCodigo', datos: { correo } }).correo.html.match(/>(\d{6})</)[1];
  const v = r('verificarCodigo', { correo, codigo, conInicio: true });
  assert.equal(v.ok, true);
  assert.equal(v.inicio.usuario.id, 'sergio-maldonado');
});

test('main lee la auditoría y los códigos enteros solo en las acciones que los consultan', () => {
  const main = cargarMain();
  const lecturas = [];
  const base = libroSimulado(tablas);
  const libro = {
    ...base,
    getTable(nombre) {
      const t = base.getTable(nombre);
      if (!t) return t;
      return { ...t, getRange: () => { lecturas.push(nombre); return t.getRange(); } };
    },
  };
  // La sesión se abre con main, que usa la hora real (las otras pruebas usan un reloj simulado).
  const llamarMain = (peticion) => JSON.parse(main(libro, JSON.stringify(peticion), entropia()));
  // Ximena no entra en ninguna otra prueba: ser admin acá no afecta a las demás.
  const adm = tablas.Administradores;
  adm.valores.push(adm.columnas.map((c) => ({ persona_id: 'ximena-robledo', activo: true }[c] ?? '')));
  const correo = 'ximena.robledo@example.com';
  const pedido = llamarMain({ accion: 'solicitarCodigo', datos: { correo } });
  assert.ok(lecturas.includes('Codigos'), 'pedir un código sí lee los códigos');
  const codigo = pedido.correo.html.match(/>(\d{6})</)[1];
  const ingreso = llamarMain({ accion: 'verificarCodigo', datos: { correo, codigo } }).respuesta;
  assert.equal(ingreso.ok, true, JSON.stringify(ingreso));
  const admin = ingreso.token;
  const antes = tablas.Auditoria.valores.length;
  lecturas.length = 0;
  const s = JSON.parse(main(libro, JSON.stringify({
    accion: 'admin.actualizar', token: admin,
    datos: { entidad: 'persona', id: 'natalia-ospina', cambios: { area: 'QA (prueba)' } },
  }), entropia()));
  assert.equal(s.respuesta.ok, true, JSON.stringify(s.respuesta));
  assert.ok(!lecturas.includes('Auditoria'), 'la auditoría no se lee entera para un cambio');
  assert.ok(!lecturas.includes('Codigos'), 'los códigos no se leen enteros fuera del ingreso');
  assert.ok(lecturas.includes('Personas'));
  const t = tablas.Auditoria;
  assert.equal(t.valores.length, antes + 1, 'el cambio debe quedar auditado igual');
  assert.equal(t.valores[antes][t.columnas.indexOf('entidad_id')], 'natalia-ospina', 'la fila nueva respeta las columnas');
  lecturas.length = 0;
  const aud = JSON.parse(main(libro, JSON.stringify({ accion: 'admin.auditoria', token: admin, datos: {} }), entropia()));
  assert.equal(aud.respuesta.ok, true);
  assert.ok(lecturas.includes('Auditoria'), 'la pantalla de Auditoría sí la lee');
  assert.equal(aud.respuesta.filas[0].entidad_id, 'natalia-ospina');
  adm.valores.pop();
});

/* ------------------------------------------------------------ importación */

test('importar un Excel: niveles, notas, par, plan y aprobación; reimportar reemplaza', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const d = r('inicio', {}, admin);
  const skills = skillsDe(d, 'claudia-ferrer');
  const datos = {
    personaId: 'claudia-ferrer', archivo: 'Claudia.xlsx', parId: 'ximena-robledo', aprobar: true,
    niveles: todas(skills, 'Intermediate'),
    notas: { Employee: todas(skills, 4), Leader: todas(skills, 3.5), Peer: todas(skills, 2.5) },
    comentarios: { Peer: { [skills[0]]: 'Del Excel' } },
    prioridades: [{ skillId: skills[0], propuesta70: 'Proyecto', propuesta20: 'Mentoría', cursos10: ['Curso X'], estado70: 'In process' }],
  };
  assert.equal(r('admin.importar', { ...datos, parId: '' }, admin).error.codigo, 'datos', 'notas del par sin par elegido');
  const a = r('admin.importar', datos, admin);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(a.notas, skills.length * 3);
  assert.equal(a.aprobada, true);
  const despues = r('inicio', {}, admin);
  assert.equal(despues.progreso['claudia-ferrer'].completa, true);
  assert.equal(despues.progreso['claudia-ferrer'].aprobada, true);
  const plan = despues.prioridades.filter((x) => x.persona_id === 'claudia-ferrer');
  assert.equal(plan.length, 1);
  assert.equal(plan[0].estado70, 'En curso');
  assert.equal(plan[0].cursos10[0].titulo, 'Curso X');

  const filasAntes = tablas.Evaluaciones.valores.length;
  r('admin.importar', { ...datos, aprobar: false }, admin);
  assert.equal(tablas.Evaluaciones.valores.length, filasAntes, 'reimportar no duplica notas');
  assert.equal(r('inicio', {}, admin).prioridades.filter((x) => x.persona_id === 'claudia-ferrer').length, 1, 'ni prioridades');
  const rocio = entrarComo('rocio.tamayo@example.com');
  assert.equal(r('admin.importar', datos, rocio).error.codigo, 'permiso');
});

/* ------------------------------------------------------------- IA (n8n) */

/** Pone la clave de servicio en Config, como se hace a mano en el Excel. */
const CLAVE_IA = 'k'.repeat(40);
function ponerClaveIA(valor) {
  const t = tablas.Config;
  const [ic, iv] = [t.columnas.indexOf('clave'), t.columnas.indexOf('valor')];
  const fila = t.valores.find((f) => f[ic] === 'ia_clave');
  if (fila) fila[iv] = valor; else t.valores.push(t.columnas.map((c) => (c === 'clave' ? 'ia_clave' : c === 'valor' ? valor : '')));
}
const servicio = (accion, datos = {}, clave = CLAVE_IA) => llamar({ accion, clave, datos }).respuesta;

test('IA en diferido: el líder pide, n8n procesa con su clave y solo el líder ve el resultado', () => {
  ponerClaveIA('');
  const rocio = entrarComo('rocio.tamayo@example.com');
  const [sid] = skillsDe(r('inicio', {}, rocio), 'lorena-cespedes');
  assert.equal(r('pedirSugerenciaIA', { personaId: 'lorena-cespedes', skillId: sid }, rocio).error.codigo, 'ia', 'sin clave no hay IA');
  assert.equal(servicio('ia.pendientes').error.codigo, 'permiso');

  ponerClaveIA(CLAVE_IA);
  let d = r('inicio', {}, rocio);
  assert.equal(d.ia_activa, true);
  assert.equal(d.ia_url, undefined, 'el navegador ya no recibe la dirección de n8n');

  // El líder pide: queda pendiente; pedirla otra vez no duplica.
  const a = r('pedirSugerenciaIA', { personaId: 'lorena-cespedes', skillId: sid }, rocio);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(a.sugerencia.estado, 'pendiente');
  r('pedirSugerenciaIA', { personaId: 'lorena-cespedes', skillId: sid }, rocio);
  assert.equal(tablas.SugerenciasIA.valores.filter((f) => f[0]).length, 1);

  // Otros no pueden pedir ni consultar.
  const lorena = entrarComo('lorena.cespedes@example.com');
  assert.equal(r('pedirSugerenciaIA', { personaId: 'lorena-cespedes', skillId: sid }, lorena).error.codigo, 'permiso');
  assert.equal(r('sugerenciasIA', { personaId: 'lorena-cespedes' }, lorena).error.codigo, 'permiso');
  assert.equal(r('pedirSugerenciaIA', { personaId: 'ivan-restrepo', skillId: skillsDe(d, 'ivan-restrepo')[0] }, rocio).error.codigo, 'incompleta');

  // n8n: clave equivocada, no; con la buena recibe el contexto sin nombres ni correos.
  assert.equal(servicio('ia.pendientes', {}, 'x'.repeat(40)).error.codigo, 'permiso');
  assert.equal(llamar({ accion: 'ia.pendientes', token: 'x'.repeat(48), datos: {} }).respuesta.error.codigo, 'permiso', 'una sesión no sirve de clave');
  const p = servicio('ia.pendientes', { max: 5 });
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.equal(p.pendientes.length, 1);
  const { id, contexto } = p.pendientes[0];
  assert.ok(contexto.habilidad.nombre && contexto.nivel_requerido && contexto.notas.Peer !== null);
  assert.ok(!JSON.stringify(p).includes('Céspedes') && !JSON.stringify(p).includes('@'), 'sin nombres ni correos');
  assert.equal(servicio('ia.pendientes').pendientes.length, 0, 'lo que está procesando no se entrega dos veces');
  assert.equal(r('sugerenciasIA', { personaId: 'lorena-cespedes' }, rocio).sugerencias[0].estado, 'procesando');

  // Una respuesta vacía se reintenta; una buena queda lista.
  assert.equal(servicio('ia.guardar', { id, error: 'Bedrock no respondió' }).estado, 'pendiente');
  const id2 = servicio('ia.pendientes').pendientes[0].id;
  assert.equal(servicio('ia.guardar', {
    id: id2, sugerencia70: 'Coordinar casos cruzados.', sugerencia20: 'Mentoría quincenal.',
    cursos: [{ titulo: 'Colaboración', busqueda: 'collaboration' }, { titulo: '' }],
  }).estado, 'lista');
  assert.equal(servicio('ia.guardar', { id: id2, sugerencia70: 'Tarde', sugerencia20: 'Tarde' }).ignorada, true, 'una respuesta tardía no pisa');

  d = r('inicio', {}, rocio);
  const s = d.sugerencias_ia.find((x) => x.persona_id === 'lorena-cespedes' && x.skill_id === sid);
  assert.equal(s.estado, 'lista');
  assert.equal(s.sugerencia70, 'Coordinar casos cruzados.');
  assert.deepEqual(s.cursos, [{ titulo: 'Colaboración', busqueda: 'collaboration' }]);

  // La persona no las ve, ni con la evaluación aprobada.
  assert.equal(r('aprobarEvaluacion', { personaId: 'lorena-cespedes' }, rocio).ok, true);
  const propia = r('inicio', {}, lorena);
  assert.equal(propia.sugerencias_ia, undefined);
  assert.ok(!JSON.stringify(propia).includes('Coordinar casos cruzados'));

  // «Pedir otra»: vuelve a pendiente y conserva la anterior a la vista mientras tanto.
  const admin = entrarComo('fabian.otero@example.com');
  r('admin.reabrirEvaluacion', { personaId: 'lorena-cespedes', motivo: 'prueba IA' }, admin);
  const otra = r('pedirSugerenciaIA', { personaId: 'lorena-cespedes', skillId: sid, otra: true }, rocio);
  assert.equal(otra.sugerencia.estado, 'pendiente');
  assert.equal(otra.sugerencia.sugerencia70, 'Coordinar casos cruzados.');
  servicio('ia.guardar', { id: servicio('ia.pendientes').pendientes[0].id, sugerencia70: 'Otra 70', sugerencia20: 'Otra 20' });

  // La clave no viaja al navegador ni se cambia desde el portal.
  const cfg = r('inicio', {}, admin).administracion.config.find((c) => c.clave === 'ia_clave');
  assert.equal(cfg.valor, '(configurada)');
  assert.ok(!JSON.stringify(r('inicio', {}, admin)).includes(CLAVE_IA));
  assert.equal(r('admin.actualizar', { entidad: 'config', id: 'ia_clave', cambios: { valor: 'z'.repeat(40) } }, admin).error.codigo, 'permiso');
});

test('IA al aprobar: se piden solas las brechas más grandes, sin repetir', () => {
  ponerClaveIA(CLAVE_IA);
  const admin = entrarComo('fabian.otero@example.com');
  const d = r('inicio', {}, admin);
  const skills = skillsDe(d, 'claudia-ferrer');
  const bajas = skills.slice(0, 4);
  const notasLider = Object.fromEntries(skills.map((s) => [s, bajas.includes(s) ? 2 : 4.5]));
  r('admin.reabrirEvaluacion', { personaId: 'claudia-ferrer', motivo: 'prueba IA' }, admin);
  const a = r('admin.importar', {
    personaId: 'claudia-ferrer', archivo: 'IA.xlsx', parId: 'ximena-robledo', aprobar: true,
    niveles: todas(skills, 'Expert'),
    notas: { Employee: notasLider, Leader: notasLider, Peer: notasLider },
  }, admin);
  assert.equal(a.ok, true, JSON.stringify(a));
  const pedidas = r('inicio', {}, admin).sugerencias_ia.filter((x) => x.persona_id === 'claudia-ferrer');
  assert.equal(pedidas.length, 3, 'ia_al_aprobar = 3');
  assert.ok(pedidas.every((x) => bajas.includes(x.skill_id) && x.estado === 'pendiente'), 'las de desempeño bajo primero');
  // Que n8n las vacíe, para no dejar la cola sucia para otras pruebas.
  for (const x of servicio('ia.pendientes', { max: 10 }).pendientes) servicio('ia.guardar', { id: x.id, sugerencia70: 'a', sugerencia20: 'b' });
});

test('main crea la tabla SugerenciasIA si el libro no la tiene', () => {
  const main = cargarMain();
  const sin = { ...tablas };
  delete sin.SugerenciasIA;
  const libro = libroSimulado(sin);
  const s = JSON.parse(main(libro, JSON.stringify({ accion: 'ia.pendientes', clave: CLAVE_IA, datos: {} }), entropia()));
  assert.equal(s.respuesta.ok, true, JSON.stringify(s.respuesta));
  assert.ok(sin.SugerenciasIA, 'no creó la tabla');
  assert.equal(sin.SugerenciasIA.columnas[0], 'id');
});

/* --------------------------------------------------------------- fórmulas */

test('fórmulas: solo el admin, validadas, con motivo, auditadas y la nota baja manda en el servidor', () => {
  const lider = entrarComo('rocio.tamayo@example.com');
  const admin = entrarComo('fabian.otero@example.com');
  const m = (datos, t = admin) => r('admin.modelo', datos, t);

  assert.equal(m({ clave: 'nota_con_comentario', valor: 2, motivo: 'x' }, lider).error.codigo, 'permiso');
  assert.equal(m({ clave: 'nota_con_comentario', valor: 2 }).error.codigo, 'datos', 'sin motivo no');
  assert.equal(m({ clave: 'no_existe', valor: 1, motivo: 'x' }).error.codigo, 'datos');
  assert.equal(m({ clave: 'pesos_categoria', valor: { Funcion: 0.5, 'Soft Skill': 0.3, 'Hard Skill': 0.3 }, motivo: 'x' }).error.codigo, 'datos', 'deben sumar 100 %');
  assert.equal(m({ clave: 'valor_nivel', valor: { Basic: 40, Intermediate: 30, Advanced: 85, Expert: 100 }, motivo: 'x' }).error.codigo, 'datos', 'crecientes');
  assert.equal(m({ clave: 'cortes_matriz', valor: { medio: 4, alto: 3 }, motivo: 'x' }).error.codigo, 'datos');
  assert.equal(m({ clave: 'bandas_puntaje', valor: [1, 2], motivo: 'x' }).error.codigo, 'datos', 'todos los escalones');

  // Sin cambio no se audita nada.
  assert.equal(m({ clave: 'cortes_matriz', valor: { medio: 3, alto: 4 }, motivo: 'igual' }).cambios, 0);

  const d0 = r('inicio', {}, admin);
  assert.deepEqual(d0.administracion.modelo_v6.cortes_matriz, { medio: 3, alto: 4 });
  assert.deepEqual(d0.modelo.pesos_potencial, { 'Soft Skill': 0.5, 'Hard Skill': 0.5 }, 'lo que el libro no trae vale lo del V6');

  assert.equal(m({ clave: 'bandas_total', valor: [40, 65, 80, 95], motivo: 'HR' }).ok, true);
  assert.deepEqual(r('inicio', {}, admin).modelo.bandas_total.map((b) => [b.min, b.max]), [[40, 64], [65, 79], [80, 94], [95, 100]]);

  // La nota baja la cumple también el servidor.
  assert.equal(m({ clave: 'nota_con_comentario', valor: '2,5', motivo: 'Decisión de HR' }).ok, true);
  const [sid] = skillsDe(r('inicio', {}, lider), 'marcela-duarte');
  assert.equal(r('guardarEvaluacion', { evaluadoId: 'marcela-duarte', respuestas: { [sid]: 2.7 } }, lider).ok, true, '2,7 ya no pide comentario');
  assert.equal(r('guardarEvaluacion', { evaluadoId: 'marcela-duarte', respuestas: { [sid]: 2.4 } }, lider).error.codigo, 'comentario');

  const a = r('admin.auditoria', { filtros: { entidad: 'modelo' } }, admin);
  const filas = (a.eventos ?? a.filas ?? []).filter((e) => (e.entidad_id ?? e[0]) !== undefined);
  assert.ok(JSON.stringify(a).includes('editar-formula'), 'queda en la auditoría');
  assert.ok(filas.length >= 2 || JSON.stringify(a).includes('Decisión de HR'));

  // Volver al V6.
  assert.equal(m({ clave: 'nota_con_comentario', restablecer: true, motivo: 'fin de la prueba' }).ok, true);
  assert.equal(m({ clave: 'bandas_total', restablecer: true, motivo: 'fin de la prueba' }).ok, true);
  assert.equal(r('inicio', {}, admin).modelo.nota_con_comentario, 3);
  assert.equal(r('guardarEvaluacion', { evaluadoId: 'marcela-duarte', respuestas: { [sid]: 2.7 } }, lider).error.codigo, 'comentario');
});

test('importar personas: crea, actualiza, asigna líderes del mismo archivo y no guarda nada si una fila falla', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const d0 = r('inicio', {}, admin);
  const cargo = d0.cargos.find((c) => c.area);
  const existente = d0.personas.find((p) => p.correo && p.id !== 'fabian-otero' && p.activo !== false);
  const filas = [
    { nombre: 'Líder Importada', correo: 'lider.importada@example.com', cargo: cargo.nombre, area: '', lider: '' },
    { nombre: 'Persona Importada', correo: 'persona.importada@example.com', cargo: cargo.nombre.toUpperCase(), area: 'Área Nueva', lider: 'LIDER.importada@example.com' },
    { nombre: existente.nombre, correo: existente.correo, cargo: '', area: 'Área Nueva', lider: 'lider.importada@example.com' },
  ];

  // Un error en una fila: no se guarda ninguna.
  const malo = r('admin.importarPersonas', { filas: [...filas, { nombre: 'X', correo: 'no-es-correo', cargo: '', area: '', lider: '' }] }, admin);
  assert.equal(malo.ok, false);
  assert.match(malo.error.mensaje, /Fila 5/);
  assert.ok(!r('inicio', {}, admin).personas.some((p) => p.correo === 'lider.importada@example.com'));
  assert.match(r('admin.importarPersonas', { filas: [{ nombre: 'Y', correo: 'y@example.com', cargo: 'No existe', area: '', lider: '' }] }, admin).error.mensaje, /no existe el cargo/);
  assert.match(r('admin.importarPersonas', { filas: [{ nombre: 'Y', correo: 'y@example.com', cargo: '', area: '', lider: 'nadie@example.com' }] }, admin).error.mensaje, /no está en el archivo ni en el portal/);

  const ok = r('admin.importarPersonas', { filas }, admin);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual([ok.creadas, ok.actualizadas, ok.lideres], [2, 1, 2]);
  const d = r('inicio', {}, admin);
  const lider = d.personas.find((p) => p.correo === 'lider.importada@example.com');
  const nueva = d.personas.find((p) => p.correo === 'persona.importada@example.com');
  assert.equal(lider.area, cargo.area, 'sin área toma la del cargo');
  assert.deepEqual([nueva.cargo_id, nueva.area, nueva.lider_id], [cargo.id, 'Área Nueva', lider.id]);
  assert.equal(d.personas.find((p) => p.id === existente.id).lider_id, lider.id);

  // Volver a importar lo mismo no cambia nada.
  const otra = r('admin.importarPersonas', { filas }, admin);
  assert.deepEqual([otra.creadas, otra.actualizadas, otra.lideres, otra.sinCambios], [0, 0, 0, 3]);
});

test('importar catálogo de un área nueva: funciones del área, skills reutilizadas y niveles por cargo', () => {
  const admin = entrarComo('fabian.otero@example.com');
  const d0 = r('inicio', {}, admin);
  const soft = d0.catalogo.find((h) => h.tipo === 'Soft Skill');
  const funcionAjena = d0.catalogo.find((h) => h.tipo === 'Funcion');
  const habilidades = [
    { nombre: 'Atención de turnos', tipo: 'Funcion', descripcion: 'Cubre los turnos del área.', nivel_basico: 'Con ayuda', nivel_intermedio: 'Solo', nivel_avanzado: 'Enseña', nivel_experto: 'Diseña' },
    { nombre: soft.nombre, tipo: 'Soft Skill', descripcion: '', nivel_basico: '', nivel_intermedio: '', nivel_avanzado: '', nivel_experto: '' },
  ];
  const cargos = [
    { cargo: 'Analista de Turnos', habilidad: 'atencion de turnos', nivel: 'Intermediate' },
    { cargo: 'Analista de Turnos', habilidad: soft.nombre, nivel: 'Basic' },
    { cargo: 'Líder de Turnos', habilidad: 'Atención de turnos', nivel: 'Expert' },
  ];
  // Una función de otra área no se puede usar sin traerla al archivo.
  const malo = r('admin.importarCatalogo', { area: 'Operaciones', habilidades, cargos: [...cargos, { cargo: 'Líder de Turnos', habilidad: funcionAjena.nombre, nivel: 'Basic' }] }, admin);
  assert.equal(malo.ok, false);
  assert.match(malo.error.mensaje, /Cargos, fila 5/);
  assert.ok(!r('inicio', {}, admin).cargos.some((c) => c.area === 'Operaciones'));

  const ok = r('admin.importarCatalogo', { area: 'Operaciones', habilidades, cargos }, admin);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual([ok.habCreadas, ok.habReutilizadas, ok.cargosCreados, ok.niveles], [1, 1, 2, 3]);
  const d = r('inicio', {}, admin);
  const funcion = d.catalogo.find((h) => h.nombre === 'Atención de turnos');
  assert.equal(funcion.departamento, 'Operaciones');
  const analista = d.cargos.find((c) => c.nombre === 'Analista de Turnos');
  assert.equal(analista.area, 'Operaciones');
  assert.deepEqual(analista.habilidades.map((h) => [h.skill_id, h.nivel_esperado]).sort(),
    [[funcion.id, 'Intermediate'], [soft.id, 'Basic']].sort());
  assert.ok(d.areas_con_cargos.includes('Operaciones'));

  // Reimportar no duplica: reutiliza la función y los cargos.
  const otra = r('admin.importarCatalogo', { area: 'Operaciones', habilidades, cargos }, admin);
  assert.deepEqual([otra.habCreadas, otra.cargosCreados, otra.niveles], [0, 0, 0]);
});
