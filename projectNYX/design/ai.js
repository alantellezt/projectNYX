/* =====================================================================
   ai.js — "Crear diseño con IA". Manda la descripción del usuario a la
   API de Anthropic y recibe de vuelta los ajustes del diseño.

   - La clave de API es del propio usuario (se guarda solo en este
     navegador). Lo único que se envía es el texto que él escribe.
   - La respuesta siempre se valida y se limita a los rangos permitidos
     (LEDDesign.normalizeSettings): la IA solo puede mover los controles
     que ya existen, nunca ejecutar nada.
   ===================================================================== */
(function (root) {
    'use strict';

    const ENDPOINT = 'https://api.anthropic.com/v1/messages';
    const MODEL = 'claude-haiku-5-5';

    const SYSTEM = [
        'Eres el asistente de una extensión de navegador que cambia el diseño de las páginas web.',
        'Recibirás la descripción de un diseño y debes elegir los valores de los controles disponibles.',
        'Responde ÚNICAMENTE con un objeto JSON, sin texto antes ni después y sin bloques de código, con esta forma exacta:',
        '{"name": "...", "explanation": "...", "settings": {"mode": "colors", "colors": {"bg": "#0b0614", "surface": "#17102b", "text": "#fdf6ff", "link": "#05d9e8", "accent": "#ff2a6d"}, "glow": 60, "dark": true, "brightness": 100, "contrast": 100, "soft": 10, "sepia": 0, "grayscale": 0, "keepMedia": true}}',
        '',
        'Hay dos modos (campo "mode"):',
        '- "colors": se impone una paleta propia. Úsalo siempre que se pidan colores concretos o estilos como neón, gamer, cyberpunk, terminal, retro, etc.',
        '  - colors.bg: fondo de la página. colors.surface: fondo de barras, tablas, cuadros de código y botones (un poco más claro que bg).',
        '  - colors.text: color del texto. colors.link: enlaces. colors.accent: títulos, bordes de botones y campos, y color del resplandor.',
        '  - Todos los colores en formato #rrggbb. El texto debe contrastar bien con el fondo (relación de contraste de al menos 4.5); los enlaces y el acento también deben leerse sobre bg.',
        '  - glow (0-100): resplandor neón alrededor de enlaces, títulos y botones. 0 = ninguno; 40-70 para un aspecto neón.',
        '- "filter": conserva los colores originales de cada sitio y solo los oscurece o tiñe. Úsalo para peticiones generales (oscuro, cálido, sepia, grises) sin colores concretos.',
        '  - dark (true/false): modo oscuro; invierte los colores de la página.',
        '  - brightness (50-150) y contrast (50-150): 100 = sin cambio.',
        '  - soft (0-40): solo con dark. 0 = negro puro, 40 = fondo gris.',
        '  - sepia (0-100): tono cálido amarillento. grayscale (0-100): quita el color.',
        '  - keepMedia (true/false): solo con dark; imágenes y videos conservan sus colores.',
        '',
        'Incluye siempre "mode". Con "colors" los campos de filtro se ignoran, y con "filter" se ignoran colors y glow, pero puedes dejarlos con valores neutros.',
        '"name": nombre corto del diseño en español (máximo 30 caracteres). "explanation": una sola frase en español que diga qué hace el diseño.',
    ].join('\n');

    class AIError extends Error {
        constructor(message, kind) { super(message); this.name = 'AIError'; this.kind = kind; }
    }

    // El modelo debería devolver solo JSON, pero por si acaso se toma lo que hay entre la primera { y la última }.
    function extractJson(text) {
        const a = text.indexOf('{'), b = text.lastIndexOf('}');
        if (a < 0 || b < a) return null;
        try { return JSON.parse(text.slice(a, b + 1)); } catch (e) { return null; }
    }

    // Devuelve { name, explanation, settings } o lanza AIError con un mensaje listo para mostrar.
    async function generate({ apiKey, prompt, fetchFn }) {
        apiKey = String(apiKey || '').trim();
        prompt = String(prompt || '').trim().slice(0, 600);
        if (!apiKey) throw new AIError('Falta la clave de API de Anthropic.', 'nokey');
        if (!prompt) throw new AIError('Describe cómo quieres que se vea.', 'noprompt');
        const doFetch = fetchFn || ((...a) => root.fetch(...a));

        let res;
        try {
            res = await doFetch(ENDPOINT, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'x-api-key': apiKey,
                    'anthropic-version': '2023-06-01',
                    // Sin esta cabecera la API rechaza las llamadas hechas desde un navegador.
                    'anthropic-dangerous-direct-browser-access': 'true',
                },
                body: JSON.stringify({
                    model: MODEL,
                    // El pensamiento también cuenta para max_tokens: se deja margen de sobra.
                    max_tokens: 4096,
                    output_config: { effort: 'low' },
                    system: SYSTEM,
                    messages: [{ role: 'user', content: prompt }],
                }),
            });
        } catch (e) {
            throw new AIError('No se pudo conectar con Anthropic. Revisa tu conexión a internet.', 'network');
        }

        let data = null;
        try { data = await res.json(); } catch (e) { /* respuesta sin JSON */ }

        if (!res.ok) {
            const detail = data && data.error && data.error.message;
            if (res.status === 401) throw new AIError('La clave de API no es válida.', 'auth');
            if (res.status === 403) throw new AIError('Esa clave no tiene permiso para usar la API.', 'auth');
            if (res.status === 429) throw new AIError('Se alcanzó el límite de uso. Espera un momento e inténtalo de nuevo.', 'rate');
            throw new AIError('La API respondió con error ' + res.status + (detail ? ': ' + detail : '.'), 'http');
        }
        if (!data) throw new AIError('La respuesta de la API no se pudo leer.', 'parse');
        if (data.stop_reason === 'refusal') {
            throw new AIError('El modelo no quiso procesar esa descripción. Prueba a decirlo de otra forma.', 'refusal');
        }

        // El primer bloque puede ser de "pensamiento": se buscan los de tipo texto.
        const text = (data.content || []).filter(b => b && b.type === 'text').map(b => b.text).join('');
        const obj = extractJson(text);
        if (!obj || !obj.settings || typeof obj.settings !== 'object') {
            throw new AIError(data.stop_reason === 'max_tokens'
                ? 'La respuesta se cortó antes de terminar. Inténtalo de nuevo.'
                : 'No pude interpretar la respuesta de la IA. Inténtalo de nuevo.', 'parse');
        }
        const D = root.LEDDesign;
        return {
            name: D.cleanName(obj.name) || 'Diseño con IA',
            explanation: String(obj.explanation == null ? '' : obj.explanation).trim().slice(0, 300),
            settings: D.normalizeSettings(obj.settings),
        };
    }

    const api = { generate, AIError, MODEL, ENDPOINT, SYSTEM };
    root.LEDDesignAI = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
