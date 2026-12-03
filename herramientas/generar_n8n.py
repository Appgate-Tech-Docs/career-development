"""
Genera n8n/cdp-sugerencias.json: el workflow de n8n que prepara, en diferido,
las sugerencias del plan 70/20/10 con un modelo de Bedrock.

Uso:
    python herramientas/generar_n8n.py

Nadie entra a n8n ni lo llama desde el navegador. El workflow trabaja solo:

    cada 5 minutos ──(ia.pendientes + clave)──► flujo de Power Automate ──► motor.ts
        motor.ts entrega hasta 5 solicitudes pendientes con su contexto, sin
        nombres ni correos, y las marca «procesando».
    por cada una ──► Bedrock ──► { sugerencia70, sugerencia20, cursos }
    ──(ia.guardar + clave)──► flujo ──► motor.ts la deja «lista» en el Excel.

El portal la lee de ahí: el líder la ve en el plan sin hablar con n8n.

La clave de servicio va en una credencial de n8n del tipo «Custom Auth»
(CREDENCIAL_CLAVE) con este JSON, y la misma clave en la hoja Config
(ia_clave):  {"body": {"clave": "<la clave>"}}
La URL del flujo se lee de docs/config.js (ya es pública: sirve para llamar al
flujo, no para leer datos).
"""

import json
import re
import uuid
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
SALIDA = RAIZ / "n8n" / "cdp-sugerencias.json"
MODELO = "global.anthropic.claude-opus-4-8"
CREDENCIAL_BEDROCK = {"id": "t0ah1nVeiHYhejm7", "name": "Bedrock Documentation"}
CREDENCIAL_CLAVE = {"name": "CDP - clave de servicio"}
CADA_MINUTOS = 5
# Solo en horario laboral: cada vuelta gasta una ejecución de Office Scripts
# (Power Automate permite 1.600 al día). Así son 144 al día, de lunes a viernes.
HORARIO = f"*/{CADA_MINUTOS} 7-19 * * 1-5"
ZONA = "America/Bogota"
POR_VUELTA = 5   # solicitudes por ejecución: 5 × ~30 s cabe holgado en 5 minutos

api = re.search(r"API_URL = '([^']+)'", (RAIZ / "docs" / "config.js").read_text(encoding="utf-8")).group(1)

SEPARAR = r"""
// El flujo responde { ok, pendientes: [{ id, contexto }] }. Sin pendientes no
// sale ningún ítem y la ejecución termina acá, sin llamar al modelo.
const r = $json;
if (!r.ok) throw new Error('El flujo no entregó las pendientes: ' + JSON.stringify(r.error ?? r));
return (r.pendientes ?? []).map((p) => ({ json: { id: p.id, contexto: p.contexto } }));
""".strip()

SISTEMA = """Eres especialista en desarrollo de talento y en el modelo 70/20/10. Recibes el contexto de UNA habilidad de UNA persona de AppGate, sin datos personales, y propones acciones para su plan de desarrollo.

Cómo leer el contexto:
- nivel_asignado y nivel_requerido van de Basic a Expert (Básico, Intermedio, Avanzado, Experto). La habilidad trae la descripción de cada nivel.
- notas: desempeño de 1 a 5 según la autoevaluación (Employee), el líder (Leader) y un par (Peer). desempeno es el promedio. Una nota menor a nota_baja (3 si no viene) es baja.
- comentarios: lo que escribieron quienes evaluaron.

Cruza nivel y desempeño:
- Por debajo del nivel y desempeño bajo: subir conocimiento y acompañar su aplicación.
- Por debajo del nivel y buen desempeño: reforzar el conocimiento que le falta; ya muestra disposición.
- En el nivel y desempeño bajo: entender qué le impide aplicar lo que sabe.
- Por encima del nivel y desempeño bajo: tiene el conocimiento pero no se ve en su trabajo.
- En o por encima del nivel con buen desempeño: un reto del nivel siguiente o un camino de especialización.
Usa la descripción del nivel siguiente (o del requerido, si está por debajo) como meta concreta.

Responde SOLO con JSON válido, sin texto antes ni después, en español claro y sin tecnicismos:
{"sugerencia70": "...", "sugerencia20": "...", "cursos": [{"titulo": "...", "busqueda": "..."}]}
- sugerencia70 (experiencia, 70 %): un proyecto, reto o responsabilidad real en su trabajo, concreto y medible, de 2 o 3 frases.
- sugerencia20 (mentoría, 20 %): con qué tipo de persona aprender, cada cuánto y sobre qué, de 1 o 2 frases. No inventes nombres.
- cursos (formación, 10 %): de 3 a 5 temas de cursos que existan en LinkedIn Learning. "titulo" es el tema en español; "busqueda" son 2 a 5 palabras en inglés para buscarlo en LinkedIn Learning. No inventes URLs.
Nunca menciones nombres, correos ni datos personales."""

ARMAR = r"""
// Una salida por solicitud, en el mismo orden. Si el modelo falló o no
// devolvió JSON útil, se avisa el error y el motor la reintenta (hasta 3 veces).
const pedidas = $('Separar pendientes').all();
const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
return $input.all().map((it, i) => {
  const id = pedidas[i].json.id;
  if (it.json.error) {
    return { json: { accion: 'ia.guardar', datos: { id, error: txt(it.json.error.message ?? it.json.error, 400) } } };
  }
  const crudo = String(it.json.output ?? it.json.text ?? '');
  const m = crudo.match(/\{[\s\S]*\}/);
  let r = {};
  try { r = JSON.parse(m ? m[0] : crudo); } catch { r = {}; }
  const cursos = (Array.isArray(r.cursos) ? r.cursos : []).slice(0, 5)
    .map((c) => ({ titulo: txt(c?.titulo, 200), busqueda: txt(c?.busqueda, 80) }))
    .filter((c) => c.titulo);
  const s70 = txt(r.sugerencia70, 1200);
  const s20 = txt(r.sugerencia20, 800);
  return { json: { accion: 'ia.guardar', datos: s70 && s20
    ? { id, sugerencia70: s70, sugerencia20: s20, cursos }
    : { id, error: 'La IA no devolvió una sugerencia válida.' } } };
});
""".strip()


def nodo(nombre, tipo, version, x, y, parametros, **extra):
    return {"parameters": parametros, "id": str(uuid.uuid5(uuid.NAMESPACE_URL, f"cdp-sug/{nombre}")),
            "name": nombre, "type": tipo, "typeVersion": version, "position": [x, y], **extra}


def al_flujo(cuerpo):
    """POST al flujo con la clave de servicio, que agrega la credencial Custom Auth al cuerpo."""
    return {
        "method": "POST", "url": api,
        "authentication": "genericCredentialType", "genericAuthType": "httpCustomAuth",
        "sendBody": True, "specifyBody": "json", "jsonBody": cuerpo,
        "options": {"timeout": 120000, "response": {"response": {"responseFormat": "json"}}},
    }


nodos = [
    nodo(f"Cada {CADA_MINUTOS} minutos, horario laboral", "n8n-nodes-base.scheduleTrigger", 1.2, 0, 300, {
        "rule": {"interval": [{"field": "cronExpression", "expression": HORARIO}]},
    }),
    nodo("Pedir pendientes", "n8n-nodes-base.httpRequest", 4.2, 220, 300,
         al_flujo(f"={{{{ JSON.stringify({{ accion: 'ia.pendientes', datos: {{ max: {POR_VUELTA} }} }}) }}}}"),
         credentials={"httpCustomAuth": CREDENCIAL_CLAVE}),
    nodo("Separar pendientes", "n8n-nodes-base.code", 2, 440, 300, {"jsCode": SEPARAR}),
    nodo("Sugerir", "@n8n/n8n-nodes-langchain.agent", 1.7, 660, 300, {
        "promptType": "define",
        "text": "=Contexto de la habilidad (JSON):\n{{ JSON.stringify($json.contexto) }}",
        "options": {"systemMessage": SISTEMA},
    }, onError="continueRegularOutput"),
    # Sin temperature: Bedrock la rechaza para este modelo («`temperature` is
    # deprecated for this model»).
    nodo("Modelo Bedrock", "@n8n/n8n-nodes-langchain.lmChatAwsBedrock", 1.2, 660, 520, {
        "model": MODELO, "options": {},
    }, credentials={"aws": CREDENCIAL_BEDROCK}),
    nodo("Armar resultado", "n8n-nodes-base.code", 2, 880, 300, {"jsCode": ARMAR}),
    nodo("Guardar en el Excel", "n8n-nodes-base.httpRequest", 4.2, 1100, 300,
         al_flujo("={{ JSON.stringify($json) }}"),
         credentials={"httpCustomAuth": CREDENCIAL_CLAVE}),
]
inicio = nodos[0]["name"]
conexiones = {
    inicio: {"main": [[{"node": "Pedir pendientes", "type": "main", "index": 0}]]},
    "Pedir pendientes": {"main": [[{"node": "Separar pendientes", "type": "main", "index": 0}]]},
    "Separar pendientes": {"main": [[{"node": "Sugerir", "type": "main", "index": 0}]]},
    "Sugerir": {"main": [[{"node": "Armar resultado", "type": "main", "index": 0}]]},
    "Armar resultado": {"main": [[{"node": "Guardar en el Excel", "type": "main", "index": 0}]]},
    "Modelo Bedrock": {"ai_languageModel": [[{"node": "Sugerir", "type": "ai_languageModel", "index": 0}]]},
}
flujo = {"name": "CDP - Sugerencias del plan 70/20/10", "nodes": nodos, "connections": conexiones,
         "settings": {"executionOrder": "v1", "timezone": ZONA}, "active": False}
SALIDA.parent.mkdir(exist_ok=True)
SALIDA.write_text(json.dumps(flujo, ensure_ascii=False, indent=2), encoding="utf-8")
print(SALIDA.relative_to(RAIZ))
