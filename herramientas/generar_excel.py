"""
Genera los libros de datos de la herramienta a partir del Excel del modelo
(Career Development Tool V6.xlsx), que solo se LEE.

Uso:
    python herramientas/generar_excel.py <ruta al Career Development Tool V6.xlsx>

Sale:
    excel/CDP-Datos-prueba.xlsx   catálogo y cargos reales + personas INVENTADAS
                                  y evaluaciones de ejemplo en cada etapa.
    excel/CDP-Datos-inicial.xlsx  catálogo y cargos reales, sin personas ni
                                  evaluaciones: el punto de partida de producción.

Convenciones que el script de Excel (servidor/motor.ts) da por hechas, y que
hay que respetar al cargar los datos reales:

- Una hoja por tabla, con una tabla de Excel del MISMO nombre que empieza en A1.
- La primera columna de cada tabla es su identificador o, en las tablas de
  relación, la primera parte de la clave. Una fila con esa celda vacía se ignora.
- Los encabezados no se traducen ni se renombran: el motor los busca por nombre.
  Se pueden agregar columnas nuevas al final; el motor las ignora.
- Verdadero/falso se guarda como booleano de Excel (VERDADERO/FALSO). El motor
  también acepta "sí"/"no" escritos a mano.
- Las fechas que usa el motor van en milisegundos (columnas ts_*). Las columnas
  "fecha" son solo para leer en Excel.

Los correos de prueba son @example.com, un dominio reservado que nunca entrega
correo. Para probar el ingreso de verdad, cambia el correo de las personas con
las que quieras entrar por uno real.
"""

import json
import random
import re
import sys
import unicodedata
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.table import Table, TableStyleInfo

RAIZ = Path(__file__).resolve().parent.parent
SALIDA_PRUEBA = RAIZ / "excel" / "CDP-Datos-prueba.xlsx"
SALIDA_INICIAL = RAIZ / "excel" / "CDP-Datos-inicial.xlsx"

# --------------------------------------------------------------------------
# Esquema: tabla -> columnas. Es el contrato con servidor/motor.ts.
# --------------------------------------------------------------------------
ESQUEMA = {
    "Config": ["clave", "valor", "nota"],
    "Modelo": ["clave", "valor_json"],
    "Habilidades": ["id", "nombre", "tipo", "departamento", "descripcion",
                    "nivel_basico", "nivel_intermedio", "nivel_avanzado", "nivel_experto",
                    "activa", "oculto"],
    "Cargos": ["id", "nombre", "area", "oculto"],
    "CargoHabilidades": ["cargo_id", "skill_id", "nivel_esperado"],
    "Equipos": ["id", "nombre", "area", "lider_id", "lider_interino_id", "oculto"],
    "Personas": ["id", "nombre", "correo", "cargo_id", "equipo_id", "area", "activo", "oculto"],
    "Administradores": ["persona_id", "activo"],
    "Pares": ["evaluador_id", "evaluado_id", "ronda_id", "activo"],
    "Nivelacion": ["ronda_id", "persona_id", "skill_id", "nivel", "autor_id", "ts", "fecha"],
    "Evaluaciones": ["ronda_id", "evaluado_id", "evaluador_id", "rol", "skill_id", "puntaje", "ts", "fecha",
                     "anulada", "comentario"],
    "Cierres": ["ronda_id", "persona_id", "aprobado_por", "ts", "fecha", "activo"],
    "Prioridades": ["id", "ronda_id", "persona_id", "categoria", "skill_id",
                    "sugerencia70", "propuesta70", "estado70",
                    "sugerencia20", "propuesta20", "estado20",
                    "cursos10", "estado10",
                    "autor_id", "ts_creado", "ts_editado", "oculto"],
    "Codigos": ["correo", "codigo", "ts_creado", "ts_expira", "intentos", "usado"],
    "Sesiones": ["token", "persona_id", "ts_creado", "ts_expira", "activa"],
    "Auditoria": ["ts", "fecha", "actor_id", "actor_nombre", "accion", "entidad", "entidad_id",
                  "entidad_nombre", "campo", "antes", "despues", "equipo_id", "detalle"],
    # Cola de sugerencias de la IA. Si falta, el script la crea (CREAR_SI_FALTA en motor.ts).
    "SugerenciasIA": ["id", "ronda_id", "persona_id", "skill_id", "estado", "origen", "pedida_por", "ts_pedida",
                      "ts_tomada", "ts_lista", "intentos", "sugerencia70", "sugerencia20", "cursos", "error"],
}

# Columnas que NO son texto. Las demás se formatean como texto para que Excel
# no convierta un id o un código en número o en fecha al escribir encima.
NO_TEXTO = {"activa", "oculto", "activo", "usado", "anulada", "puntaje", "intentos", "codigo",
            "ts", "ts_creado", "ts_expira", "ts_editado", "fecha", "ts_pedida", "ts_tomada", "ts_lista"}

NIVELES = ["Basic", "Intermediate", "Advanced", "Expert"]
RONDA_ID = "R2026-1"
TS_BASE = 1767225600000  # 2026-01-01T00:00:00Z: los datos de prueba llevan esta marca

# Reglas del modelo V6 (guia/MODELO-V6.md). Viajan al navegador en `inicio`.
# Deben coincidir con MODELO_V6 de servidor/motor.ts: es la base de Fórmulas.
MODELO = {
    "pesos_evaluador": {"Employee": 1, "Leader": 1, "Peer": 1},
    "pesos_categoria": {"Funcion": 0.5, "Soft Skill": 0.25, "Hard Skill": 0.25},
    # Potencial de la 9-box = blandas y técnicas 50/50 (decisión de HR, 26-11-2026).
    "pesos_potencial": {"Soft Skill": 0.5, "Hard Skill": 0.5},
    "valor_nivel": {"Basic": 40, "Intermediate": 70, "Advanced": 85, "Expert": 100},
    "bandas_total": [
        {"nivel": "Basic", "min": 40, "max": 60},
        {"nivel": "Intermediate", "min": 61, "max": 75},
        {"nivel": "Advanced", "min": 76, "max": 90},
        {"nivel": "Expert", "min": 91, "max": 100},
    ],
    # ESCALA D6:G15: el concepto de una nota de 1 a 5 (el escalón más alto que no la supera).
    "bandas_puntaje": [
        {"puntaje": p, "etiqueta": e} for p, e in (
            (1.0, "Critical (Severe)"), (1.5, "Critical (Moderate)"), (2.0, "Low (Incomplete)"),
            (2.5, "Low (Close to Target)"), (3.0, "Satisfactory"), (3.5, "Good / Satisfactory"),
            (4.0, "Outstanding"), (4.5, "Outstanding +"), (4.8, "Excellent"), (5.0, "Exceptional"))
    ],
    "nota_con_comentario": 3,
    "cortes_matriz": {"medio": 3, "alto": 4},
}


def normalizar(t):
    t = unicodedata.normalize("NFKD", str(t or "")).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", t).strip().lower()


def slug(t):
    return re.sub(r"[^a-z0-9]+", "-", normalizar(t)).strip("-")


def texto(v):
    return "" if v is None else re.sub(r"\s+", " ", str(v)).strip()


# --------------------------------------------------------------------------
# Catálogo y cargos, leídos del Excel del modelo
# --------------------------------------------------------------------------

def leer_modelo(ruta):
    wb = load_workbook(ruta, data_only=True, read_only=True)
    habilidades = {}   # id -> fila
    claves = {}        # (tipo, área normalizada o '', nombre normalizado) -> id

    def agregar(tipo, prefijo, depto, nombre, descripcion, niveles):
        nombre = texto(nombre)
        if not nombre:
            return
        hid = f"{prefijo}-{slug((depto + ' ' if depto else '') + nombre)}"
        if hid in habilidades:
            return
        habilidades[hid] = [hid, nombre, tipo, depto, texto(descripcion), *[texto(n) for n in niveles], True, False]
        claves[(tipo, normalizar(depto), normalizar(nombre))] = hid

    ws = wb["Functions"]
    for f in ws.iter_rows(min_row=7, values_only=True):
        # B Key, C Department, D Function, E Description, F..I niveles
        if f[2] and f[3]:
            agregar("Funcion", "f", texto(f[2]), f[3], f[4], f[5:9])
    ws = wb["Soft Skills"]
    for f in ws.iter_rows(min_row=6, values_only=True):
        # C Soft Skill, D Description, E..H niveles
        if f[2]:
            agregar("Soft Skill", "s", "", f[2], f[3], f[4:8])
    ws = wb["Hard Skills"]
    for f in ws.iter_rows(min_row=4, values_only=True):
        # A Key, B Department, C Name, D Description, E..H niveles
        if f[1] and f[2]:
            agregar("Hard Skill", "h", texto(f[1]), f[2], f[3], f[4:8])

    cargos, cargo_hab, sin_resolver = [], [], []
    ws = wb["MasterTable"]
    for f in ws.iter_rows(min_row=5, values_only=True):
        nombre, area = texto(f[2]), texto(f[3])
        if not nombre or nombre == "0":
            continue
        cid = slug(nombre)
        cargos.append([cid, nombre, area, False])

        def pares(desde, hasta):
            for k in range(desde, hasta, 2):
                n, nivel = texto(f[k]), texto(f[k + 1])
                if n and n != "0" and nivel in NIVELES:
                    yield n, nivel

        vistos = set()
        # E..AT funciones (columnas 4..45), AW..BL blandas (48..63), BP..CQ técnicas (67..94)
        for tipo, desde, hasta, con_area in (("Funcion", 4, 46, True), ("Soft Skill", 48, 64, False),
                                             ("Hard Skill", 67, 95, True)):
            for n, nivel in pares(desde, hasta):
                hid = claves.get((tipo, normalizar(area) if con_area else "", normalizar(n)))
                if not hid:
                    sin_resolver.append(f"{nombre} · {tipo} · {n}")
                    continue
                if hid in vistos:
                    continue
                vistos.add(hid)
                cargo_hab.append([cid, hid, nivel])
    return list(habilidades.values()), cargos, cargo_hab, sin_resolver


# --------------------------------------------------------------------------
# Personas y evaluaciones de prueba (inventadas)
# --------------------------------------------------------------------------

# id, nombre, área, cargo (nombre del MasterTable), líder
PERSONAS = [
    ("gabriela-montoya", "Gabriela Montoya", "Dirección", None, None),
    ("fabian-otero", "Fabián Otero", "Personas", None, None),
    ("rocio-tamayo", "Rocío Tamayo", "Support", "App Support Sr Engr L2", "gabriela-montoya"),
    ("marcela-duarte", "Marcela Duarte", "Support", "App Support Jr Engr L1", "rocio-tamayo"),
    ("ivan-restrepo", "Iván Restrepo", "Support", "App Support Adv Engr L1", "rocio-tamayo"),
    ("paula-salgado", "Paula Salgado", "Support", "App Support Sr Engr L1", "rocio-tamayo"),
    ("andres-villalba", "Andrés Villalba", "Support", "App Support Jr Engr L2", "rocio-tamayo"),
    ("lorena-cespedes", "Lorena Céspedes", "Support", "App Support Adv Engr L2", "rocio-tamayo"),
    ("tomas-bedoya", "Tomás Bedoya", "Support", "App Support Sr Engr L2", "rocio-tamayo"),
    ("claudia-ferrer", "Claudia Ferrer", "Support", "App Support Jr Engr L1", "paula-salgado"),
    ("ximena-robledo", "Ximena Robledo", "Support", "App Support Jr Engr L2", "paula-salgado"),
    ("camilo-estrada", "Camilo Estrada", "Engineering", "QA IC5", "gabriela-montoya"),
    ("sergio-maldonado", "Sergio Maldonado", "Engineering", "QA IC3", "camilo-estrada"),
    ("natalia-ospina", "Natalia Ospina", "Engineering", "QA IC2", "camilo-estrada"),
    ("julian-arboleda", "Julián Arboleda", "Engineering", "QA IC4", "camilo-estrada"),
    ("daniela-rincon", "Daniela Rincón", "Engineering", "QA IC1", "camilo-estrada"),
    ("valentina-guerrero", "Valentina Guerrero", "Documentation", "Manager Training & Documentation", "gabriela-montoya"),
    ("diego-castano", "Diego Castaño", "Documentation", "Senior Technical Writer", "valentina-guerrero"),
    ("laura-pineda", "Laura Pineda", "Documentation", "Intermediate Technical Writer", "valentina-guerrero"),
    ("mateo-sanchez", "Mateo Sánchez", "Documentation", "Junior Technical Writer", "valentina-guerrero"),
]
ADMINISTRADORES = ["fabian-otero"]

# Pares que eligió cada líder: evaluado -> par
PARES = {
    "ivan-restrepo": "paula-salgado",
    "lorena-cespedes": "tomas-bedoya",
    "andres-villalba": "marcela-duarte",
    "sergio-maldonado": "julian-arboleda",
    "laura-pineda": "diego-castano",
}

# Cada persona en una etapa distinta, para ver todas las pantallas:
#   nivelada  el líder ya asignó niveles
#   roles     quiénes ya enviaron sus notas
#   aprobada  el líder cerró la evaluación
ETAPAS = {
    "ivan-restrepo": {"nivelada": True, "roles": ["Employee"]},
    "lorena-cespedes": {"nivelada": True, "roles": ["Employee", "Leader", "Peer"]},
    "andres-villalba": {"nivelada": True, "roles": ["Employee", "Leader", "Peer"], "aprobada": True},
    "sergio-maldonado": {"nivelada": True, "roles": ["Employee", "Leader"]},
    "laura-pineda": {"nivelada": True, "roles": ["Employee", "Leader", "Peer"], "aprobada": True},
}

COMENTARIOS_BAJOS = [
    "En los últimos dos meses escaló casos que podía resolver con la guía del equipo.",
    "Le cuesta priorizar cuando llegan varios pedidos a la vez; se nota en los tiempos de respuesta.",
    "Conoce la herramienta, pero todavía no la usa en los casos de mayor complejidad.",
]


def correo_de(nombre):
    return f"{normalizar(nombre).replace(' ', '.')}@example.com"


def fecha_legible(ms):
    from datetime import datetime, timezone
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).strftime("%Y-%m-%d %H:%M UTC")


def datos_de_prueba(cargos, cargo_hab, habilidades):
    rnd = random.Random(20261126)
    filas = {t: [] for t in ("Equipos", "Personas", "Administradores", "Pares", "Nivelacion",
                             "Evaluaciones", "Cierres", "Prioridades")}
    id_cargo = {c[1]: c[0] for c in cargos}
    tipo_de = {h[0]: h[2] for h in habilidades}
    por_id = {p[0]: p for p in PERSONAS}

    equipos = {}
    for pid, nombre, area, cargo, lider in PERSONAS:
        if lider and lider not in equipos:
            l = por_id[lider]
            equipos[lider] = [f"eq-{lider}", "Dirección de Operaciones" if lider == "gabriela-montoya"
                              else f"{l[2]} · equipo de {l[1]}", "Dirección" if lider == "gabriela-montoya" else l[2],
                              lider, "", False]
    filas["Equipos"] = list(equipos.values())

    for pid, nombre, area, cargo, lider in PERSONAS:
        if cargo and cargo not in id_cargo:
            raise SystemExit(f"El cargo «{cargo}» no está en el MasterTable.")
        filas["Personas"].append([pid, nombre, correo_de(nombre), id_cargo.get(cargo, ""),
                                  f"eq-{lider}" if lider else "", area, True, False])
    filas["Administradores"] = [[a, True] for a in ADMINISTRADORES]
    for evaluado, par in PARES.items():
        filas["Pares"].append([par, evaluado, RONDA_ID, True])

    ts = TS_BASE
    for pid, etapa in ETAPAS.items():
        _, nombre, _, cargo, lider = por_id[pid]
        skills = [(s, nivel) for c, s, nivel in cargo_hab if c == id_cargo[cargo]]
        asignado = {}
        if etapa.get("nivelada"):
            for s, esperado in skills:
                i = NIVELES.index(esperado) + rnd.choice([-1, 0, 0, 0, 1])
                asignado[s] = NIVELES[max(0, min(3, i))]
                ts += 1000
                filas["Nivelacion"].append([RONDA_ID, pid, s, asignado[s], lider, ts, fecha_legible(ts)])
        autores = {"Employee": pid, "Leader": lider, "Peer": PARES.get(pid)}
        for rol in etapa.get("roles", []):
            sesgo = {"Employee": 0.3, "Leader": 0.0, "Peer": -0.2}[rol]
            for s, _ in skills:
                base = 3.6 + (NIVELES.index(asignado.get(s, "Intermediate")) - 1) * 0.3
                nota = round(max(1.0, min(5.0, base + sesgo + rnd.uniform(-1.1, 0.9))), 1)
                comentario = rnd.choice(COMENTARIOS_BAJOS) if nota < 3 else ""
                ts += 1000
                filas["Evaluaciones"].append([RONDA_ID, pid, autores[rol], rol, s, nota, ts, fecha_legible(ts),
                                              False, comentario])
        if etapa.get("aprobada"):
            ts += 60000
            filas["Cierres"].append([RONDA_ID, pid, lider, ts, fecha_legible(ts), True])

    # Un plan de ejemplo, ya aprobado, con una prioridad por categoría.
    andres = [(s, n) for c, s, n in cargo_hab if c == id_cargo["App Support Jr Engr L2"]]
    por_tipo = {}
    for s, _ in andres:
        por_tipo.setdefault(tipo_de[s], s)
    ejemplos = {
        "Funcion": ("Liderar durante un mes la guardia de casos de nivel 2, con revisión semanal de los casos cerrados.",
                    "Sesiones quincenales con Tomás para revisar los casos que escaló y por qué.",
                    "En curso"),
        "Soft Skill": ("Preparar y dar la actualización semanal del equipo a Producto durante el trimestre.",
                       "Feedback de Rocío después de cada actualización: qué se entendió y qué no.",
                       "Sin empezar"),
        "Hard Skill": ("Automatizar el informe semanal de casos con un script y documentarlo en la base de conocimiento.",
                       "Revisión del script con alguien de Ingeniería antes de usarlo en el equipo.",
                       "Completado"),
    }
    for i, (cat, s) in enumerate(por_tipo.items()):
        p70, p20, estado = ejemplos[cat]
        ts += 60000
        filas["Prioridades"].append([
            f"pri-ejemplo-{i + 1}", RONDA_ID, "andres-villalba", cat, s,
            "", p70, estado, "", p20, "Sin empezar",
            json.dumps([{"titulo": "Buscar en LinkedIn Learning", "url": "https://www.linkedin.com/learning/search?keywords="
                         + re.sub(r"\s+", "%20", texto(next(h[1] for h in habilidades if h[0] == s)))}], ensure_ascii=False),
            "Sin empezar", "rocio-tamayo", ts, ts, False,
        ])
    return filas


def config():
    return [
        ["ronda_id", RONDA_ID, "Ronda activa. Las evaluaciones, la nivelación y los pares se guardan con este id."],
        ["ronda_nombre", "Evaluación 2026", "Nombre que ve la gente."],
        ["ronda_inicio", "2026-12-01", ""],
        ["ronda_cierre", "2027-01-31", ""],
        ["ronda_abierta", True, "FALSO cierra la ronda: nadie puede enviar ni cambiar evaluaciones."],
        ["sesion_horas", 8, "Cuánto dura una sesión antes de pedir otro código."],
        ["codigo_minutos", 10, "Cuánto vale un código de ingreso."],
        ["codigo_intentos", 5, "Intentos fallidos antes de invalidar el código."],
        ["codigo_espera_segundos", 60, "Tiempo mínimo entre dos códigos al mismo correo."],
        ["codigo_max_hora", 5, "Códigos por correo y por hora."],
        ["nombre_herramienta", "Desarrollo de Carrera", "Asunto y firma del correo."],
        ["ia_clave", "", "Clave de servicio de n8n para las sugerencias de la IA (32 caracteres o más). "
                         "La misma va en la credencial de n8n. Vacío: sugerencias por reglas, sin IA."],
        ["ia_max_hora", 40, "Sugerencias que un líder puede pedir a la IA por hora."],
        ["ia_al_aprobar", 3, "Al aprobar una evaluación, cuántas de las brechas más grandes se piden solas a la IA."],
    ]


def escribir(filas, salida):
    wb = Workbook()
    wb.remove(wb.active)
    cabecera = Font(bold=True, color="FAFAFA")
    fondo = PatternFill("solid", fgColor="081339")

    for tabla, columnas in ESQUEMA.items():
        ws = wb.create_sheet(tabla)
        ws.append(columnas)
        datos = filas.get(tabla, [])
        for f in datos:
            ws.append(f)
        # Una tabla de Excel necesita al menos una fila de datos. Las tablas que
        # nacen vacías llevan una fila en blanco; el motor ignora las filas sin
        # identificador.
        ultima = max(2, len(datos) + 1)
        t = Table(displayName=tabla, ref=f"A1:{get_column_letter(len(columnas))}{ultima}")
        t.tableStyleInfo = TableStyleInfo(name="TableStyleLight9", showRowStripes=True)
        ws.add_table(t)

        for j, col in enumerate(columnas, start=1):
            letra = get_column_letter(j)
            ws[f"{letra}1"].font = cabecera
            ws[f"{letra}1"].fill = fondo
            ancho = max(len(col) + 2, min(60, max((len(str(f[j - 1] or "")) for f in datos), default=0) + 2))
            ws.column_dimensions[letra].width = min(ancho, 60)
            if col not in NO_TEXTO:
                for fila in range(2, ultima + 1):
                    ws[f"{letra}{fila}"].number_format = "@"
        ws.freeze_panes = "A2"

    salida.parent.mkdir(parents=True, exist_ok=True)
    wb.save(salida)


def main():
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    habilidades, cargos, cargo_hab, sin_resolver = leer_modelo(sys.argv[1])
    base = {
        "Config": config(),
        "Modelo": [[k, json.dumps(v, ensure_ascii=False)] for k, v in MODELO.items()],
        "Habilidades": habilidades,
        "Cargos": cargos,
        "CargoHabilidades": cargo_hab,
    }
    escribir(base, SALIDA_INICIAL)
    prueba = {**base, **datos_de_prueba(cargos, cargo_hab, habilidades)}
    escribir(prueba, SALIDA_PRUEBA)

    for salida, filas in ((SALIDA_INICIAL, base), (SALIDA_PRUEBA, prueba)):
        print(salida.relative_to(RAIZ))
        for t in ESQUEMA:
            if filas.get(t):
                print(f"  {t:<17} {len(filas[t]):>5} filas")
    if sin_resolver:
        print(f"\n{len(sin_resolver)} habilidades del MasterTable no están en el catálogo (no se cargaron):")
        for s in sin_resolver:
            print(f"  - {s}")


if __name__ == "__main__":
    main()
