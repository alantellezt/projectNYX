/* =====================================================================
   design.js — página de personalización del diseño de páginas web.
   Guarda todo en chrome.storage.local (clave "design"); el script
   darkmode.js de cada pestaña lo recibe al instante.

   Idea central: el panel de la izquierda edita UN diseño (el
   seleccionado). Si es prediseñado (solo lectura), al tocar cualquier
   control se crea automáticamente tu propia copia. Los diseños se
   asignan al conjunto de todos los sitios o a sitios concretos.
   ===================================================================== */
(function () {
    'use strict';
    const D = window.LEDDesign;
    const AI = window.LEDDesignAI;
    const $ = id => document.getElementById(id);

    const RANGES = ['brightness', 'contrast', 'soft', 'sepia', 'grayscale', 'glow'];
    const SLOTS = [['bg', 'Fondo'], ['surface', 'Superficies'], ['text', 'Texto'], ['link', 'Enlaces'], ['accent', 'Acento']];
    const TOGGLES = ['dark', 'keepMedia', 'skipDarkSites'];

    let state = D.normalizeState(null);
    let selectedId = state.defaultId;       // diseño que se está editando
    let tab = 'presets';
    let slot = 'bg';                        // color de la paleta que se está editando
    let aiKey = '';
    let aiBusy = false;
    let saveTimer = null;
    let lastSavedJson = '';

    // ---- Maqueta de página (la misma en "Original" y "Con tu diseño") ----
    const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="110">' +
        '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff9a4d"/><stop offset="1" stop-color="#ffd86b"/></linearGradient></defs>' +
        '<rect width="320" height="110" fill="url(#g)"/><circle cx="240" cy="40" r="22" fill="#fff3c4"/>' +
        '<path d="M0 110 L0 80 Q60 40 120 78 T240 76 T320 70 L320 110Z" fill="#2f6b4f"/></svg>';
    const MOCK = '<div class="bar"><b>MiSitio</b><span>Inicio</span><span>Blog</span></div>' +
        '<h3>Un titular de ejemplo</h3>' +
        '<p>Así se ve un texto normal con <a href="#" tabindex="-1">un enlace</a> dentro de una página clara.</p>' +
        '<img alt="" src="data:image/svg+xml;utf8,' + encodeURIComponent(SVG) + '">' +
        '<button tabindex="-1">Un botón</button>';
    $('mockBefore').innerHTML = MOCK;
    $('mockAfter').innerHTML = MOCK;

    // ---- Utilidades ----
    const isPreset = d => d.preset === true;
    const find = id => state.designs.find(d => d.id === id) || D.PRESETS.find(p => p.id === id) || null;
    const nameOf = d => d.name || 'Sin nombre';
    const current = () => find(selectedId) || find(state.defaultId) || state.designs[0] || D.PRESETS[0];

    function say(text, kind) { const n = $('note'); n.textContent = text || ''; n.className = 'note' + (kind ? ' ' + kind : ''); }
    function aiSay(text, kind) { const n = $('aiStatus'); n.textContent = text || ''; n.className = 'note' + (kind ? ' ' + kind : ''); }

    function save() {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            saveTimer = null;
            lastSavedJson = JSON.stringify(D.normalizeState(state));
            chrome.storage.local.set({ design: state });
        }, 100);
    }

    // Devuelve el diseño propio que hay que modificar. Si el seleccionado es
    // prediseñado, crea aquí su copia y la selecciona.
    function editable() {
        const d = current();
        if (!isPreset(d)) return d;
        const copy = { id: D.newId(), name: D.cleanName(d.name + ' (copia)'), s: D.cloneSettings(d.s) };
        state.designs.push(copy);
        const wasDefault = state.defaultId === d.id;
        if (wasDefault) state.defaultId = copy.id;
        selectedId = copy.id;
        say('Se creó tu copia «' + copy.name + '»' + (wasDefault
            ? ' y ahora es la que se usa en todos los sitios.'
            : '. Úsala en todos los sitios o asígnala a uno cuando quieras.'), 'ok');
        return copy;
    }

    // ---- Selectores de diseño (predeterminado, nuevo sitio y cada sitio) ----
    function fillSelect(sel, value, fallback) {
        sel.innerHTML = '';
        const group = (label, items) => {
            if (!items.length) return;
            const g = document.createElement('optgroup'); g.label = label;
            items.forEach(([v, text]) => { const o = document.createElement('option'); o.value = v; o.textContent = text; g.appendChild(o); });
            sel.appendChild(g);
        };
        group('Sin cambios', [[D.NONE, 'Sin cambios (excluido)']]);
        group('Prediseñados', D.PRESETS.map(p => [p.id, p.name]));
        group('Mis diseños', state.designs.map(d => [d.id, nameOf(d)]));
        const ok = [...sel.options].some(o => o.value === value);
        sel.value = ok ? value : fallback;
    }

    // ---- Tarjetas de diseño ----
    function thumb(s) {
        const t = document.createElement('div'); t.className = 'dthumb';
        const page = document.createElement('div'); page.className = 'tpage';
        page.innerHTML = '<i class="tbar"></i><i class="tline"></i><i class="tline s"></i><i class="timg"></i>';
        if (s.mode === 'colors') {
            // Se dibuja con la paleta directamente (no hace falta aplicar el motor de CSS a cada miniatura).
            const c = s.colors, glow = s.glow > 0 ? '0 0 ' + Math.round(2 + s.glow / 12) + 'px ' + c.accent : 'none';
            page.style.background = c.bg;
            const bar = page.querySelector('.tbar'); bar.style.background = c.accent; bar.style.boxShadow = glow;
            page.querySelectorAll('.tline').forEach(l => { l.style.background = c.text; l.style.opacity = '.6'; });
            const img = page.querySelector('.timg');
            img.style.background = 'linear-gradient(135deg,' + c.surface + ',' + c.link + ')';
            img.style.border = '1px solid ' + c.accent; img.style.boxShadow = glow;
        } else {
            page.style.filter = D.filterValue(s);
            page.querySelector('.timg').style.filter = D.mediaFilter(s);
        }
        t.appendChild(page);
        return t;
    }
    function usage(id) {
        const tags = [];
        if (state.defaultId === id) tags.push('Predeterminado');
        const n = Object.values(state.sites).filter(v => v === id).length;
        if (n) tags.push(n === 1 ? '1 sitio' : n + ' sitios');
        return tags.join(' · ');
    }
    function card(d) {
        const el = document.createElement('div');
        el.className = 'dcard' + (d.id === selectedId ? ' sel' : '');
        el.dataset.id = d.id;
        if (d.desc) el.title = d.desc;
        el.appendChild(thumb(d.s));
        const meta = document.createElement('div');
        const nm = document.createElement('div'); nm.className = 'dname'; nm.textContent = nameOf(d);
        const tg = document.createElement('small'); tg.className = 'dtags'; tg.textContent = usage(d.id) || (isPreset(d) ? 'Prediseñado' : '');
        meta.append(nm, tg);
        el.appendChild(meta);
        const acts = document.createElement('div'); acts.className = 'dact';
        const add = (label, act, cls) => {
            const b = document.createElement('button');
            b.type = 'button'; b.className = 'btn small' + (cls ? ' ' + cls : ''); b.textContent = label; b.dataset.act = act;
            acts.appendChild(b);
        };
        add('Editar', 'edit'); add('Para todos', 'all'); add('A un sitio', 'site'); add('Duplicar', 'dup');
        if (!isPreset(d)) add('Eliminar', 'del', 'danger');
        el.appendChild(acts);
        return el;
    }
    function renderGalleries() {
        const gp = $('gridPresets'); gp.innerHTML = '';
        D.PRESET_GROUPS.forEach(g => {
            const h = document.createElement('p'); h.className = 'grp'; h.textContent = g.title;
            gp.appendChild(h);
            D.PRESETS.filter(p => p.group === g.id).forEach(p => gp.appendChild(card(p)));
        });
        const gm = $('gridMine'); gm.innerHTML = '';
        if (!state.designs.length) {
            const e = document.createElement('p'); e.className = 'empty';
            e.textContent = 'Todavía no tienes diseños propios. Crea uno con el botón de arriba o elige uno prediseñado y cámbialo.';
            gm.appendChild(e);
        }
        state.designs.forEach(d => gm.appendChild(card(d)));
    }

    function onGridClick(e) {
        const el = e.target.closest('.dcard');
        if (!el) return;
        const btn = e.target.closest('button[data-act]');
        act(btn ? btn.dataset.act : 'edit', el.dataset.id);
    }
    $('gridPresets').addEventListener('click', onGridClick);
    $('gridMine').addEventListener('click', onGridClick);

    function act(action, id) {
        const d = find(id);
        if (!d) return;
        if (action === 'edit') { selectedId = id; renderAll(); return; }
        if (action === 'all') {
            state.defaultId = id;
            say('«' + nameOf(d) + '» se usará en todos los sitios que no tengan uno asignado.', 'ok');
            renderAll(); save(); return;
        }
        if (action === 'site') {
            $('siteDesignSel').value = id;
            const inp = $('siteInput');
            if (inp.scrollIntoView) inp.scrollIntoView({ block: 'center', behavior: 'smooth' });
            inp.focus();
            say('Escribe el sitio abajo, en "Diseño por sitio", y pulsa Asignar.');
            return;
        }
        if (action === 'dup') {
            const copy = { id: D.newId(), name: D.cleanName(nameOf(d) + ' (copia)'), s: D.cloneSettings(d.s) };
            state.designs.push(copy); selectedId = copy.id;
            setTab('mine');
            say('Se creó «' + copy.name + '».', 'ok');
            renderAll(); save(); return;
        }
        if (action === 'del' && !isPreset(d)) removeDesign(d);
    }

    function removeDesign(d) {
        const used = Object.keys(state.sites).filter(h => state.sites[h] === d.id);
        used.forEach(h => delete state.sites[h]);
        state.designs = state.designs.filter(x => x.id !== d.id);
        let msg = '«' + nameOf(d) + '» eliminado.';
        if (state.defaultId === d.id) {
            state.defaultId = state.designs[0] ? state.designs[0].id : D.PRESETS[0].id;
            msg += ' Para todos los sitios ahora se usa «' + nameOf(find(state.defaultId)) + '».';
        }
        if (used.length) msg += ' ' + used.length + (used.length === 1 ? ' sitio vuelve' : ' sitios vuelven') + ' al diseño predeterminado.';
        if (selectedId === d.id) selectedId = find(state.defaultId) ? state.defaultId : (state.designs[0] ? state.designs[0].id : D.PRESETS[0].id);
        say(msg, 'ok');
        renderAll(); save();
    }

    // ---- Diseño por sitio ----
    function renderSites() {
        fillSelect($('defaultSel'), state.defaultId, D.PRESETS[0].id);
        const keep = $('siteDesignSel').value;
        fillSelect($('siteDesignSel'), keep, find(selectedId) ? selectedId : D.PRESETS[0].id);
        const ul = $('siteList'); ul.innerHTML = '';
        const hosts = Object.keys(state.sites).sort();
        if (!hosts.length) {
            const li = document.createElement('li'); li.className = 'none';
            li.textContent = 'Ningún sitio asignado por ahora.';
            ul.appendChild(li); return;
        }
        hosts.forEach(h => {
            const li = document.createElement('li');
            const dom = document.createElement('span'); dom.className = 'dom'; dom.textContent = h;
            const sel = document.createElement('select'); sel.setAttribute('aria-label', 'Diseño para ' + h);
            fillSelect(sel, state.sites[h], D.NONE);
            sel.addEventListener('change', () => { state.sites[h] = sel.value; renderAll(); save(); });
            const x = document.createElement('button'); x.type = 'button'; x.className = 'x'; x.textContent = '✕'; x.title = 'Quitar ' + h;
            x.addEventListener('click', () => { delete state.sites[h]; renderAll(); save(); });
            li.append(dom, sel, x);
            ul.appendChild(li);
        });
    }
    $('defaultSel').addEventListener('change', e => { state.defaultId = e.target.value; renderAll(); save(); });
    function addSite() {
        const host = D.normalizeHost($('siteInput').value);
        if (!host) { $('siteMsg').textContent = 'Escribe un dominio válido, por ejemplo youtube.com'; return; }
        $('siteMsg').textContent = '';
        state.sites[host] = $('siteDesignSel').value;
        $('siteInput').value = '';
        renderAll(); save();
    }
    $('addSite').addEventListener('click', addSite);
    $('siteInput').addEventListener('keydown', e => { if (e.key === 'Enter') addSite(); });

    // ---- Dibujado ----
    function renderPreview() {
        const d = current();
        $('afterCap').textContent = 'Con «' + nameOf(d) + '»';
        const after = $('mockAfter');
        const on = state.enabled;
        const colors = d.s.mode === 'colors';
        // Modo filtro: se aplica el filtro al contenedor. Modo colores: se
        // inyectan las mismas reglas de CSS que usan las páginas, limitadas a este recuadro.
        after.style.filter = (on && !colors) ? D.filterValue(d.s) : 'none';
        const m = (on && !colors) ? D.mediaFilter(d.s) : 'none';
        after.querySelectorAll('img').forEach(img => { img.style.filter = m; });
        $('previewCss').textContent = (on && colors) ? D.buildScopedCss(d.s, '#mockAfter') : '';
    }
    function renderEditor() {
        const d = current();
        const preset = isPreset(d);
        const colors = d.s.mode === 'colors';
        $('enabled').checked = state.enabled;
        $('controls').classList.toggle('off', !state.enabled);

        // Modo
        document.querySelectorAll('.segbtn').forEach(b => {
            const on = b.dataset.mode === d.s.mode;
            b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        $('modeHint').textContent = colors
            ? 'Impone tu propia paleta sobre cada sitio: ideal para temas neón, gamer o de terminal. Es experimental: en sitios con diseños muy complejos puede verse irregular.'
            : 'Conserva los colores de cada sitio y los oscurece o tiñe.';
        $('filterControls').hidden = colors;
        $('colorControls').hidden = !colors;

        // Filtro
        TOGGLES.forEach(k => { $(k).checked = d.s[k]; });
        RANGES.forEach(k => { $(k).value = d.s[k]; $('v-' + k).textContent = d.s[k] + '%'; });
        ['soft', 'keepMedia', 'skipDarkSites'].forEach(k => { $(k).disabled = !d.s.dark; });

        // Colores
        const chips = $('slotChips'); chips.innerHTML = '';
        SLOTS.forEach(([k, label]) => {
            const b = document.createElement('button');
            b.type = 'button'; b.className = 'chip' + (k === slot ? ' sel' : ''); b.dataset.slot = k;
            b.setAttribute('aria-pressed', k === slot ? 'true' : 'false');
            const sw = document.createElement('i'); sw.className = 'sw'; sw.style.background = d.s.colors[k];
            const tx = document.createElement('span'); tx.textContent = label;
            b.append(sw, tx);
            chips.appendChild(b);
        });
        $('slotPicker').value = d.s.colors[slot];
        const hexInput = $('hexInput');
        if (document.activeElement !== hexInput) hexInput.value = d.s.colors[slot];
        $('contrastWarn').textContent = colors ? contrastWarning(d.s.colors) : '';

        // Nombre y etiquetas
        const nameInput = $('designName');
        nameInput.disabled = preset;
        if (document.activeElement !== nameInput) nameInput.value = nameOf(d);
        $('designTag').textContent = preset
            ? 'Prediseñado: al cambiar un control se crea tu propia copia.'
            : 'Tu diseño. Los cambios se aplican en los sitios que lo usan.';
        $('reset').disabled = preset;
    }
    // Aviso si la paleta es difícil de leer (relación de contraste WCAG < 3)
    function contrastWarning(c) {
        if (D.contrastRatio(c.text, c.bg) < 3) return 'Poco contraste entre el texto y el fondo: puede costar leer.';
        if (D.contrastRatio(c.link, c.bg) < 3) return 'Los enlaces casi no se distinguen del fondo.';
        if (D.contrastRatio(c.accent, c.bg) < 3) return 'El acento (títulos y bordes) casi no se distingue del fondo.';
        return '';
    }
    function renderAll() {
        if (!find(selectedId)) selectedId = find(state.defaultId) ? state.defaultId : (state.designs[0] ? state.designs[0].id : D.PRESETS[0].id);
        renderEditor(); renderPreview(); renderGalleries(); renderSites();
    }

    function setTab(t) {
        tab = t;
        document.querySelectorAll('.tab').forEach(b => {
            const on = b.dataset.tab === t;
            b.classList.toggle('active', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        ['presets', 'mine', 'ai'].forEach(n => $('pane-' + n).classList.toggle('active', n === t));
    }
    document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => { setTab(b.dataset.tab); say(''); }));

    // ---- Controles del editor ----
    $('enabled').addEventListener('change', e => { state.enabled = e.target.checked; renderAll(); save(); });
    TOGGLES.forEach(k => $(k).addEventListener('change', e => { editable().s[k] = e.target.checked; renderAll(); save(); }));
    RANGES.forEach(k => $(k).addEventListener('input', e => { editable().s[k] = Number(e.target.value); renderAll(); save(); }));
    // Modo
    document.querySelectorAll('.segbtn').forEach(b => b.addEventListener('click', () => {
        const d = current();
        if (d.s.mode === b.dataset.mode) return;
        editable().s.mode = b.dataset.mode; renderAll(); save();
    }));
    // Paleta: se elige qué color editar, y se cambia con el selector de barras o con el código
    $('slotChips').addEventListener('click', e => {
        const b = e.target.closest('.chip');
        if (!b) return;
        slot = b.dataset.slot; renderEditor();
    });
    function setSlotColor(hex) {
        const d = editable();
        if (d.s.colors[slot] === hex) { renderAll(); return; }
        d.s.colors[slot] = hex;
        renderAll(); save();
    }
    LED.mountColorPicker($('slotPicker'), D.COLOR_DEFAULTS.bg);
    $('slotPicker').addEventListener('input', e => setSlotColor(e.target.value));
    $('hexInput').addEventListener('input', e => {
        const v = e.target.value.trim();
        if (/^#?[0-9a-f]{6}$/i.test(v)) setSlotColor(D.normalizeHex(v, current().s.colors[slot]));
    });
    $('hexInput').addEventListener('change', e => {      // al salir del campo: si no es válido, vuelve al color actual
        const v = D.normalizeHex(e.target.value, null);
        if (v) setSlotColor(v); else e.target.value = current().s.colors[slot];
    });
    $('designName').addEventListener('input', e => {
        const d = current();
        if (isPreset(d)) return;
        d.name = e.target.value.slice(0, 40);
        renderPreview(); renderGalleries(); renderSites(); save();
    });
    $('reset').addEventListener('click', () => {
        const d = current();
        if (isPreset(d)) return;
        d.s = D.cloneSettings(D.PRESETS[0].s);
        say('Se restablecieron los valores de «' + nameOf(d) + '».', 'ok');
        renderAll(); save();
    });
    $('newDesign').addEventListener('click', () => {
        const base = current();
        const d = { id: D.newId(), name: 'Diseño ' + (state.designs.length + 1), s: D.cloneSettings(base.s) };
        state.designs.push(d); selectedId = d.id;
        say('Se creó «' + d.name + '». Cámbiale el nombre y ajusta los controles de la izquierda.', 'ok');
        renderAll(); save();
        $('designName').focus();
    });

    // ---- Crear con IA ----
    function renderKeyState() {
        $('aiKeyState').textContent = aiKey ? 'Clave guardada (termina en ' + aiKey.slice(-4) + ').' : 'Todavía no hay una clave guardada.';
    }
    $('aiKeySave').addEventListener('click', () => {
        const k = $('aiKey').value.trim();
        if (!k || /\s/.test(k)) { $('aiKeyState').textContent = 'Pega la clave completa, sin espacios.'; return; }
        aiKey = k; $('aiKey').value = '';
        chrome.storage.local.set({ aiKey });
        renderKeyState();
        aiSay('Clave guardada. Ya puedes generar un diseño.', 'ok');
    });
    $('aiKeyRemove').addEventListener('click', () => {
        aiKey = ''; chrome.storage.local.set({ aiKey: '' });
        renderKeyState();
    });
    $('aiGenerate').addEventListener('click', async () => {
        if (aiBusy) return;
        const prompt = $('aiPrompt').value.trim();
        if (!aiKey) { aiSay('Primero guarda tu clave de API de Anthropic (abajo).', 'err'); $('aiKeyBox').open = true; return; }
        if (!prompt) { aiSay('Describe cómo quieres que se vea.', 'err'); return; }
        aiBusy = true; $('aiGenerate').disabled = true;
        aiSay('Generando…');
        try {
            const r = await AI.generate({ apiKey: aiKey, prompt });
            const d = { id: D.newId(), name: r.name, s: r.settings };
            state.designs.push(d); selectedId = d.id;
            renderAll(); save();
            aiSay('Listo: «' + d.name + '». ' + r.explanation + ' Está en "Crear diseño"; puedes ajustarlo a la izquierda.', 'ok');
        } catch (e) {
            aiSay((e && e.message) || 'No se pudo generar el diseño.', 'err');
            if (e && e.kind === 'auth') $('aiKeyBox').open = true;
        } finally {
            aiBusy = false; $('aiGenerate').disabled = false;
        }
    });

    // ---- Arranque y sincronía con otras partes (p. ej. el botón del popup) ----
    chrome.storage.local.get(['design', 'aiKey'], r => {
        state = D.normalizeState(r && r.design);
        lastSavedJson = JSON.stringify(state);
        selectedId = find(state.defaultId) ? state.defaultId : (state.designs[0] ? state.designs[0].id : D.PRESETS[0].id);
        aiKey = (r && typeof r.aiKey === 'string') ? r.aiKey : '';
        renderKeyState(); renderAll();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes.aiKey) { aiKey = changes.aiKey.newValue || ''; renderKeyState(); }
        if (!changes.design) return;
        const incoming = D.normalizeState(changes.design.newValue);
        // Lo que acabamos de guardar nosotros, o hay cambios nuestros sin guardar: se ignora.
        if (saveTimer || JSON.stringify(incoming) === lastSavedJson) return;
        state = incoming; lastSavedJson = JSON.stringify(incoming);
        renderAll();
    });
    setTab('presets');
    renderKeyState();
    renderAll();
})();
