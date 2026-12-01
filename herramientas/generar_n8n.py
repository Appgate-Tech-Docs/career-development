"""
Genera n8n/cdp-sugerencias.json: el workflow de n8n que sugiere acciones del
plan 70/20/10 con un modelo de Bedrock.

Uso:
    python herramientas/generar_n8n.py

Recorrido de una petición:
    navegador ──(token, persona, habilidad)──► webhook de n8n
    n8n ──(accion: contextoIA, token)──► flujo de Power Automate ──► motor.ts
        motor.ts valida que quien pide sea el líder de la persona y devuelve
        el contexto, sin nombres ni correos.
    n8n ──► Bedrock ──► { sugerencia70, sugerencia20, cursos } ──► navegador

La URL del flujo se lee de docs/config.js (ya es pública: sirve para llamar
al flujo, no para leer datos). La credencial de Bedrock se elige al importar.
"""

import json
import re
import uuid
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
SALIDA = RAIZ / "n8n" / "cdp-sugerencias.json"
ORIGENES = "https://appgate-tech-docs.github.io,http://localhost:8130"
MODELO = "global.anthropic.claude-opus-4-8"
CREDENCIAL_BEDROCK = {"id": "t0ah1nVeiHYhejm7", "name": "Bedrock Documentation"}

api = re.search(r"API_URL = '([^']+)'", (RAIZ / "docs" / "config.js").read_text(encoding="utf-8")).group(1)

LEER = r"""
// El navegador manda text/plain para evitar la consulta previa de CORS.
let b = $json.body ?? {};
if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
const token = String(b.token ?? '');
const personaId = String(b.personaId ?? '');
const skillId = String(b.skillId ?? '');
const valido = /^[0-9a-f]{32,64}$/.test(token) && /^[\w.-]{1,120}$/.test(personaId) && /^[\w.-]{1,160}$/.test(skillId);
return [{ json: { valido, peticion: JSON.stringify({ accion: 'contextoIA', token, datos: { personaId, skillId } }) } }];
""".strip()

SISTEMA = """Eres especialista en desarrollo de talento y en el modelo 70/20/10. Recibes el contexto de UNA habilidad de UNA persona de AppGate, sin datos personales, y propones acciones para su plan de desarrollo.

Cómo leer el contexto:
- nivel_asignado y nivel_requerido van de Basic a Expert (Básico, Intermedio, Avanzado, Experto). La habilidad trae la descripción de cada nivel.
- notas: desempeño de 1 a 5 según la autoevaluación (Employee), el líder (Leader) y un par (Peer). desempeno es el promedio. Menos de 3 es bajo.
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

PARSEAR = r"""
const crudo = String($json.output ?? $json.text ?? '');
const m = crudo.match(/\{[\s\S]*\}/);
let r = {};
try { r = JSON.parse(m ? m[0] : crudo); } catch { r = {}; }
const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const cursos = (Array.isArray(r.cursos) ? r.cursos : []).slice(0, 5)
  .map((c) => ({ titulo: txt(c?.titulo, 200), busqueda: txt(c?.busqueda, 80) }))
  .filter((c) => c.titulo);
const s70 = txt(r.sugerencia70, 1200);
const s20 = txt(r.sugerencia20, 800);
return [{ json: s70 && s20
  ? { ok: true, sugerencia70: s70, sugerencia20: s20, cursos }
  : { ok: false, error: { codigo: 'ia', mensaje: 'La IA no devolvió una sugerencia válida. Intenta de nuevo.' } } }];
""".strip()


def nodo(nombre, tipo, version, x, y, parametros, **extra):
    return {"parameters": parametros, "id": str(uuid.uuid5(uuid.NAMESPACE_URL, f"cdp-sug/{nombre}")),
            "name": nombre, "type": tipo, "typeVersion": version, "position": [x, y], **extra}


cors = {"responseHeaders": {"entries": [{"name": "Cache-Control", "value": "no-store"}]}}
nodos = [
    nodo("Webhook", "n8n-nodes-base.webhook", 2, 0, 300, {
        "httpMethod": "POST", "path": "cdp-sugerencias", "responseMode": "responseNode",
        "options": {"allowedOrigins": ORIGENES},
    }, webhookId=str(uuid.uuid5(uuid.NAMESPACE_URL, "cdp-sugerencias"))),
    nodo("Leer petición", "n8n-nodes-base.code", 2, 220, 300, {"jsCode": LEER}),
    nodo("¿Petición válida?", "n8n-nodes-base.if", 2, 440, 300, {
        "conditions": {"options": {"caseSensitive": True, "typeValidation": "loose"}, "combinator": "and",
                       "conditions": [{"id": "v", "leftValue": "={{ $json.valido }}", "rightValue": True,
                                       "operator": {"type": "boolean", "operation": "true", "singleValue": True}}]},
    }),
    nodo("Validar sesión y traer contexto", "n8n-nodes-base.httpRequest", 4.2, 660, 200, {
        "method": "POST", "url": api, "sendBody": True, "contentType": "raw", "rawContentType": "text/plain",
        "body": "={{ $json.peticion }}", "options": {"timeout": 60000, "response": {"response": {"responseFormat": "json"}}},
    }),
    nodo("¿Puede pedirla?", "n8n-nodes-base.if", 2, 880, 200, {
        "conditions": {"options": {"caseSensitive": True, "typeValidation": "loose"}, "combinator": "and",
                       "conditions": [{"id": "ok", "leftValue": "={{ $json.ok }}", "rightValue": True,
                                       "operator": {"type": "boolean", "operation": "true", "singleValue": True}}]},
    }),
    nodo("Sugerir", "@n8n/n8n-nodes-langchain.agent", 1.7, 1100, 100, {
        "promptType": "define",
        "text": "=Contexto de la habilidad (JSON):\n{{ JSON.stringify($json.contexto) }}",
        "options": {"systemMessage": SISTEMA},
    }),
    # Sin temperature: Bedrock la rechaza para este modelo («`temperature` is
    # deprecated for this model»). Igual que el nodo que quedó en producción.
    nodo("Modelo Bedrock", "@n8n/n8n-nodes-langchain.lmChatAwsBedrock", 1.2, 1100, 320, {
        "model": MODELO, "options": {},
    }, credentials={"aws": CREDENCIAL_BEDROCK}),
    nodo("Leer respuesta", "n8n-nodes-base.code", 2, 1320, 100, {"jsCode": PARSEAR}),
    nodo("Responder", "n8n-nodes-base.respondToWebhook", 1.1, 1540, 100, {
        "respondWith": "json", "responseBody": "={{ $json }}", "options": cors}),
    nodo("Responder sin permiso", "n8n-nodes-base.respondToWebhook", 1.1, 1100, 520, {
        "respondWith": "json",
        "responseBody": "={{ { ok: false, error: $json.error ?? { codigo: 'permiso', mensaje: 'No se pudo validar la sesión.' } } }}",
        "options": cors}),
    nodo("Responder petición inválida", "n8n-nodes-base.respondToWebhook", 1.1, 660, 460, {
        "respondWith": "json",
        "responseBody": "={{ { ok: false, error: { codigo: 'peticion', mensaje: 'La petición no tiene el formato esperado.' } } }}",
        "options": {**cors, "responseCode": 400}}),
]
conexiones = {
    "Webhook": {"main": [[{"node": "Leer petición", "type": "main", "index": 0}]]},
    "Leer petición": {"main": [[{"node": "¿Petición válida?", "type": "main", "index": 0}]]},
    "¿Petición válida?": {"main": [[{"node": "Validar sesión y traer contexto", "type": "main", "index": 0}],
                                   [{"node": "Responder petición inválida", "type": "main", "index": 0}]]},
    "Validar sesión y traer contexto": {"main": [[{"node": "¿Puede pedirla?", "type": "main", "index": 0}]]},
    "¿Puede pedirla?": {"main": [[{"node": "Sugerir", "type": "main", "index": 0}],
                                 [{"node": "Responder sin permiso", "type": "main", "index": 0}]]},
    "Sugerir": {"main": [[{"node": "Leer respuesta", "type": "main", "index": 0}]]},
    "Leer respuesta": {"main": [[{"node": "Responder", "type": "main", "index": 0}]]},
    "Modelo Bedrock": {"ai_languageModel": [[{"node": "Sugerir", "type": "ai_languageModel", "index": 0}]]},
}
flujo = {"name": "CDP - Sugerencias del plan 70/20/10", "nodes": nodos, "connections": conexiones,
         "settings": {"executionOrder": "v1"}, "active": False}
SALIDA.parent.mkdir(exist_ok=True)
SALIDA.write_text(json.dumps(flujo, ensure_ascii=False, indent=2), encoding="utf-8")
print(SALIDA.relative_to(RAIZ))
