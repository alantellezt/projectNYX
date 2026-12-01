/* =====================================================================
   design-settings.js — modelo de datos y lógica compartida del diseño de
   páginas web. Lo cargan el script que se inyecta en las páginas
   (darkmode.js), el popup y la página de personalización, para que los
   tres usen exactamente las mismas reglas.

   Un DISEÑO es un conjunto de ajustes con nombre. Hay diseños
   prediseñados (fijos, definidos aquí) y diseños propios (los crea el
   usuario). Cada sitio puede tener asignado un diseño; los demás usan el
   diseño predeterminado.

   Se guarda en chrome.storage.local bajo la clave "design":
     { enabled, designs: [{id, name, s}], defaultId, sites: {dominio: id} }
   ===================================================================== */
(function (root) {
    'use strict';

    const NONE = 'none';   // "Sin cambios": el sitio se deja como está

    // Un diseño tiene dos modos:
    //  - "filter": conserva los colores de cada sitio y los oscurece/tiñe con filtros.
    //  - "colors": impone TU paleta (fondo, superficies, texto, enlaces, acento) y,
    //    si quieres, un resplandor neón. Sirve para temas neón, gamer, terminal…
    const COLOR_KEYS = Object.freeze(['bg', 'surface', 'text', 'link', 'accent']);
    const COLOR_DEFAULTS = Object.freeze({ bg: '#0b0e14', surface: '#141a24', text: '#e6edf3', link: '#4da3ff', accent: '#00e5ff' });

    const SETTING_DEFAULTS = Object.freeze({
        mode: 'filter',       // 'filter' | 'colors'
        // --- modo filtro ---
        dark: true,           // modo oscuro (invierte la página)
        brightness: 100,      // 50-150 %
        contrast: 100,        // 50-150 %
        soft: 10,             // 0-40: suaviza el negro/blanco puros (solo modo oscuro)
        sepia: 0,             // 0-100 %: tono cálido
        grayscale: 0,         // 0-100 %
        keepMedia: true,      // imágenes y videos conservan sus colores (solo modo oscuro)
        skipDarkSites: true,  // no invertir páginas que ya son oscuras
        // --- modo colores ---
        colors: COLOR_DEFAULTS,
        glow: 0,              // 0-100: resplandor neón alrededor de enlaces, títulos y controles
    });

    const num = (v, lo, hi, def) => {
        v = Number(v);
        return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : def;
    };
    const cleanName = v => String(v == null ? '' : v).trim().slice(0, 40);

    // "https://www.Ejemplo.com:8080/ruta?x" -> "ejemplo.com"  ('' si no es un dominio válido)
    function normalizeHost(input) {
        let h = String(input == null ? '' : input).trim().toLowerCase();
        h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
        h = h.split(/[\/?#]/)[0].replace(/:\d+$/, '').replace(/^www\./, '');
        if (!/^[a-z0-9.-]+$/.test(h) || h.includes('..') || h.startsWith('.') || h.endsWith('.')) return '';
        return (h.includes('.') || h === 'localhost') ? h : '';
    }

    // ---- Utilidades de color ----
    // Acepta "#abc", "abc", "#AABBCC"… y devuelve "#aabbcc" (o def si no es válido).
    function normalizeHex(v, def) {
        let t = String(v == null ? '' : v).trim().toLowerCase();
        const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(t);
        if (!m) return def;
        t = m[1];
        if (t.length === 3) t = t.split('').map(ch => ch + ch).join('');
        return '#' + t;
    }
    const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    const toHex = rgb => '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
    // t = 0 → a, t = 1 → b
    const mix = (a, b, t) => { const x = rgbOf(a), y = rgbOf(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); };
    const rgba = (hex, alpha) => 'rgba(' + rgbOf(hex).join(',') + ',' + alpha + ')';
    function luminance(hex) {
        const [r, g, b] = rgbOf(hex).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    // Relación de contraste WCAG (1 a 21). Menos de 3 cuesta leer.
    function contrastRatio(a, b) {
        const la = luminance(a), lb = luminance(b);
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    }

    // Ajustes de UN diseño: completa lo que falte y limita cada valor a su rango.
    function normalizeSettings(raw) {
        const r = raw && typeof raw === 'object' ? raw : {};
        const D = SETTING_DEFAULTS;
        const bool = k => (typeof r[k] === 'boolean' ? r[k] : D[k]);
        const rc = r.colors && typeof r.colors === 'object' ? r.colors : {};
        const colors = {};
        COLOR_KEYS.forEach(k => { colors[k] = normalizeHex(rc[k], D.colors[k]); });
        return {
            mode: r.mode === 'colors' ? 'colors' : 'filter',
            dark: bool('dark'),
            brightness: num(r.brightness, 50, 150, D.brightness),
            contrast: num(r.contrast, 50, 150, D.contrast),
            soft: num(r.soft, 0, 40, D.soft),
            sepia: num(r.sepia, 0, 100, D.sepia),
            grayscale: num(r.grayscale, 0, 100, D.grayscale),
            keepMedia: bool('keepMedia'),
            skipDarkSites: bool('skipDarkSites'),
            colors,
            glow: num(r.glow, 0, 100, D.glow),
        };
    }
    // Copia profunda (los ajustes tienen un objeto anidado: la paleta).
    const cloneSettings = s => normalizeSettings(JSON.parse(JSON.stringify(s)));

    // ---- Diseños prediseñados (solo lectura) ----
    const deepFreeze = s => { Object.freeze(s.colors); return Object.freeze(s); };
    const preset = (group, id, name, desc, s) =>
        Object.freeze({ id, name, desc, group, preset: true, s: deepFreeze(normalizeSettings(s)) });
    const neon = (bg, surface, text, link, accent, glow) => ({ mode: 'colors', colors: { bg, surface, text, link, accent }, glow });
    const PRESET_GROUPS = Object.freeze([
        { id: 'classic', title: 'Clásicos (filtro): conservan los colores de cada sitio' },
        { id: 'neon', title: 'Neón y gamer (colores): imponen su propia paleta' },
    ]);
    const PRESETS = Object.freeze([
        preset('classic', 'preset-oscuro',    'Oscuro suave',     'Fondo casi negro y texto claro, sin extremos.', {}),
        preset('classic', 'preset-profundo',  'Negro profundo',   'Negro puro y algo más de contraste; va bien en pantallas OLED.', { soft: 0, contrast: 105, brightness: 95 }),
        preset('classic', 'preset-carbon',    'Gris carbón',      'Un oscuro más gris y descansado para la vista.', { soft: 30, contrast: 95 }),
        preset('classic', 'preset-noche',     'Noche cálida',     'Oscuro con tono ámbar para leer de noche.', { sepia: 30, brightness: 90, soft: 15 }),
        preset('classic', 'preset-lectura',   'Lectura',          'Fondo claro con tono cálido, como papel.', { dark: false, sepia: 35, brightness: 95, contrast: 95 }),
        preset('classic', 'preset-grises',    'Escala de grises', 'Sin color: solo tonos de gris.', { dark: false, grayscale: 100 }),
        preset('classic', 'preset-contraste', 'Alto contraste',   'Oscuro con mucho contraste entre fondo y texto.', { soft: 0, contrast: 130, brightness: 105 }),
        preset('neon', 'preset-neon-cian',   'Neón cian',     'Negro azulado con cian eléctrico y brillo.',            neon('#05070d', '#0b1220', '#d7f9ff', '#00e5ff', '#00e5ff', 60)),
        preset('neon', 'preset-cyberpunk',   'Cyberpunk',     'Violeta oscuro, enlaces cian y acentos rosa fucsia.',   neon('#0b0614', '#17102b', '#fdf6ff', '#05d9e8', '#ff2a6d', 70)),
        preset('neon', 'preset-matrix',      'Matrix',        'Negro puro con verde de terminal.',                     neon('#000000', '#04110a', '#00ff41', '#9bffb0', '#00ff41', 45)),
        preset('neon', 'preset-gamer-rojo',  'Gamer rojo',    'Negro con rojo intenso, estilo teclado gamer.',         neon('#0a0a0a', '#160a0a', '#f2eaea', '#ff3b3b', '#ff1744', 55)),
        preset('neon', 'preset-synthwave',   'Synthwave',     'Morado profundo, rosa neón y cian de los 80.',          neon('#241734', '#2f1d4a', '#fce4ff', '#36f9f6', '#ff7edb', 65)),
        preset('neon', 'preset-hacker',      'Hacker ámbar',  'Fósforo ámbar sobre negro, como un monitor antiguo.',   neon('#0a0700', '#140e00', '#ffb000', '#ffd166', '#ffb000', 35)),
        preset('neon', 'preset-veneno',      'Veneno',        'Negro con verde lima ácido.',                           neon('#060a05', '#0e1a0b', '#e8ffe0', '#b6ff00', '#76ff03', 60)),
        preset('neon', 'preset-dracula',     'Dracula',       'Violeta y cian suaves, sin resplandor.',                neon('#282a36', '#343746', '#f8f8f2', '#8be9fd', '#bd93f9', 0)),
    ]);

    function newId() { return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

    // Estado completo. Acepta también el formato anterior (ajustes sueltos +
    // lista "excluded"), que se convierte en un diseño "Mi diseño".
    function normalizeState(raw) {
        const r = raw && typeof raw === 'object' ? raw : {};
        const enabled = typeof r.enabled === 'boolean' ? r.enabled : true;
        let designs = [], defaultId, sites = {};

        if (Array.isArray(r.designs)) {
            const seen = new Set(PRESETS.map(p => p.id));
            for (const d of r.designs) {
                if (!d || typeof d !== 'object') continue;
                const id = typeof d.id === 'string' && /^[\w-]{1,40}$/.test(d.id) ? d.id : null;
                if (!id || seen.has(id) || id === NONE) continue;
                seen.add(id);
                designs.push({ id, name: cleanName(d.name) || 'Mi diseño', s: normalizeSettings(d.s) });
            }
            defaultId = r.defaultId;
            sites = r.sites;
        } else {
            designs = [{ id: 'mine', name: 'Mi diseño', s: normalizeSettings(r) }];
            defaultId = 'mine';
            (Array.isArray(r.excluded) ? r.excluded : []).forEach(h => {
                h = normalizeHost(h);
                if (h) sites[h] = NONE;
            });
        }

        const valid = id => typeof id === 'string' &&
            (id === NONE || PRESETS.some(p => p.id === id) || designs.some(d => d.id === id));
        if (!valid(defaultId)) defaultId = designs[0] ? designs[0].id : PRESETS[0].id;

        const cleanSites = {};
        if (sites && typeof sites === 'object') {
            for (const [h, id] of Object.entries(sites)) {
                const nh = normalizeHost(h);
                if (nh && valid(id)) cleanSites[nh] = id;
            }
        }
        return { enabled, designs, defaultId, sites: cleanSites };
    }

    // Prediseñados + propios, con la misma forma: {id, name, s, preset, desc?}
    function allDesigns(state) {
        return [...PRESETS, ...state.designs.map(d => ({ id: d.id, name: d.name, s: d.s, preset: false }))];
    }
    function designById(state, id) { return allDesigns(state).find(d => d.id === id) || null; }

    // Dominio asignado que cubre este sitio (el más específico gana).
    function matchSite(state, host) {
        host = String(host || '').toLowerCase().replace(/^www\./, '');
        let best = null;
        for (const d of Object.keys(state.sites)) {
            if ((host === d || host.endsWith('.' + d)) && (!best || d.length > best.length)) best = d;
        }
        return best;
    }
    function designIdFor(state, host) {
        const d = matchSite(state, host);
        return d ? state.sites[d] : state.defaultId;
    }
    // Ajustes que hay que aplicar en este sitio, o null si no se toca nada.
    function resolveFor(state, host) {
        if (!state.enabled) return null;
        const id = designIdFor(state, host);
        if (id === NONE) return null;
        const d = designById(state, id);
        return d ? d.s : null;
    }

    // Valor de la propiedad CSS "filter" para la página completa.
    // Modo oscuro = invertir colores y girar el tono 180° (para que los
    // azules sigan siendo azules). "soft" baja el contraste final para que
    // el fondo no sea negro puro ni el texto blanco puro.
    function filterValue(s) {
        const p = [];
        if (s.dark) p.push('invert(1)', 'hue-rotate(180deg)');
        if (s.brightness !== 100) p.push('brightness(' + s.brightness + '%)');
        const c = s.dark ? Math.round(s.contrast * (100 - s.soft) / 100) : s.contrast;
        if (c !== 100) p.push('contrast(' + c + '%)');
        if (s.sepia) p.push('sepia(' + s.sepia + '%)');
        if (s.grayscale) p.push('grayscale(' + s.grayscale + '%)');
        return p.length ? p.join(' ') : 'none';
    }

    // Filtro que "deshace" la inversión en imágenes y videos para que se
    // vean con sus colores reales (invertir dos veces = original).
    function mediaFilter(s) {
        return (s.dark && s.keepMedia) ? 'invert(1) hue-rotate(180deg)' : 'none';
    }

    function filterCss(s) {
        const f = filterValue(s);
        if (f === 'none') return '';
        let css = 'html{filter:' + f + ' !important;}';
        const m = mediaFilter(s);
        if (m !== 'none') css += 'img,video,canvas,embed,object{filter:' + m + ' !important;}';
        return css;
    }

    // ---- Modo colores: hoja de estilos con la paleta del usuario ----
    // Las reglas base van dentro de :where() (especificidad 0) para que las
    // reglas concretas de abajo (enlaces, títulos, botones…) siempre las superen.
    // scope = null → la página completa; scope = "#algo" → solo ese contenedor
    // (así se hace la vista previa con exactamente las mismas reglas).
    function colorsCss(s, scope) {
        const c = s.colors, g = s.glow;
        const bg = c.bg, surface = c.surface, text = c.text, link = c.link, acc = c.accent;
        const border = mix(bg, acc, 0.45);
        const dim = mix(bg, text, 0.55);
        const R = scope || 'body';
        const TOP = scope || 'html,body';
        const sc = list => list.split(',').map(x => R + ' ' + x.trim()).join(',');
        const EXCL = ':not(img,video,canvas,picture,source,svg,svg *,iframe,embed,object)';
        const SURF = 'header,nav,aside,footer,table,thead,th,pre,code,kbd,blockquote,details,summary,dialog,fieldset,[role=dialog],[role=menu],[role=listbox],[role=tooltip]';
        const CTRL = 'button,input,select,textarea,[role=button]';
        const HEAD = 'h1,h2,h3,h4,h5,h6';
        const out = [];
        out.push(':where(' + TOP + '){background-color:' + bg + ' !important;color:' + text + ' !important;}');
        out.push(':where(' + R + ' *' + EXCL + '){background-color:' + bg + ' !important;color:' + text + ' !important;border-color:' + border + ' !important;}');
        out.push(sc(SURF) + '{background-color:' + surface + ' !important;}');
        out.push(sc('a,a *') + '{color:' + link + ' !important;}');
        out.push(sc(HEAD) + '{color:' + acc + ' !important;}');
        out.push(sc(CTRL) + '{background-color:' + surface + ' !important;color:' + text + ' !important;border-color:' + acc + ' !important;}');
        out.push(sc('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]),select,textarea') + '{border:1px solid ' + acc + ' !important;}');
        if (g > 0) {
            const k = g / 100;
            const glow = rgba(acc, 0.9);
            const t1 = (k * 8).toFixed(1) + 'px', t2 = (k * 18).toFixed(1) + 'px';
            out.push(sc('a,' + HEAD + ',button') + '{text-shadow:0 0 ' + t1 + ' ' + glow + (k > 0.5 ? ',0 0 ' + t2 + ' ' + glow : '') + ' !important;}');
            out.push(sc(CTRL) + '{box-shadow:0 0 ' + (k * 14).toFixed(1) + 'px ' + rgba(acc, 0.6) + ' !important;}');
            out.push(sc('button:focus-visible,input:focus,select:focus,textarea:focus,a:focus-visible') + '{outline:2px solid ' + acc + ' !important;box-shadow:0 0 ' + (4 + k * 14).toFixed(1) + 'px ' + glow + ' !important;}');
        }
        if (!scope) {
            out.push(':root{color-scheme:' + (luminance(bg) < 0.4 ? 'dark' : 'light') + ';scrollbar-color:' + acc + ' ' + surface + ';caret-color:' + acc + ';}');
            out.push('::selection{background:' + acc + ' !important;color:' + bg + ' !important;}');
            out.push('::placeholder{color:' + dim + ' !important;opacity:1;}');
        }
        return out.join('\n');
    }

    // Hoja de estilos de la página para estos ajustes ('' si no hay nada que aplicar).
    function buildCss(s) { return s.mode === 'colors' ? colorsCss(s, null) : filterCss(s); }
    // Igual, pero limitada a un contenedor (vista previa). En modo filtro la vista
    // previa usa el filtro directamente, así que no hay hoja.
    function buildScopedCss(s, scope) { return s.mode === 'colors' ? colorsCss(s, scope) : ''; }

    const api = {
        NONE, SETTING_DEFAULTS, COLOR_KEYS, COLOR_DEFAULTS, PRESETS, PRESET_GROUPS, newId, cleanName,
        normalizeHost, normalizeHex, normalizeSettings, cloneSettings, normalizeState,
        contrastRatio, luminance, mix,
        allDesigns, designById, matchSite, designIdFor, resolveFor,
        filterValue, mediaFilter, buildCss, buildScopedCss,
    };
    root.LEDDesign = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
