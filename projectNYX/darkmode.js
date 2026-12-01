/* =====================================================================
   darkmode.js — se inyecta en cada página web (ver content_scripts en
   manifest.json). Aplica el diseño elegido (modo oscuro por defecto)
   con una sola hoja de estilos. No lee ni modifica el contenido de la
   página: solo agrega una etiqueta <style>.
   ===================================================================== */
(function () {
    'use strict';
    if (window.top !== window.self) return;     // solo la página principal; los iframes ya salen filtrados con ella
    const D = window.LEDDesign;
    if (!D) return;

    const STYLE_ID = 'led-design-style';
    let state = D.normalizeState(null);         // por defecto, modo oscuro activado
    let pageIsDark = false;                     // ¿la página ya es oscura de por sí?
    let wanted = false;

    // Hoja de estilos que corresponde a ESTE sitio: el diseño que tenga
    // asignado o, si no tiene, el predeterminado.
    function currentCss() {
        const s = D.resolveFor(state, location.hostname);
        if (!s) return '';
        // Invertir una página que ya es oscura la dejaría clara: se omite. Solo
        // aplica al modo filtro; con tu propia paleta sí se aplica siempre.
        if (s.mode === 'filter' && s.dark && s.skipDarkSites && pageIsDark) return '';
        return D.buildCss(s);
    }

    function apply() {
        const css = currentCss();
        wanted = !!css;
        let el = document.getElementById(STYLE_ID);
        if (!css) { if (el) el.remove(); return; }
        if (!el) {
            // Directamente bajo <html>: así el vigilante de abajo ve si la
            // página la borra, y no depende de que <head> ya exista.
            const parent = document.documentElement;
            if (!parent) return;                // todavía no hay DOM: se reintenta al cargar
            el = document.createElement('style');
            el.id = STYLE_ID;
            parent.appendChild(el);
        }
        if (el.textContent !== css) el.textContent = css;
    }

    // ---- ¿La página ya es oscura? Se mira el fondo real de body/html ----
    function parseRgb(str) {
        const m = /rgba?\(([^)]+)\)/.exec(str || '');
        if (!m) return null;
        const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(parseFloat);
        return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    }
    function bgOf(el) {
        if (!el) return null;
        const c = parseRgb(getComputedStyle(el).backgroundColor);
        return c && c.a > 0.05 ? c : null;
    }
    function detectDark() {
        const c = bgOf(document.body) || bgOf(document.documentElement);
        if (!c) return false;                   // sin fondo propio = blanco del navegador
        return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255 < 0.4;
    }
    function recheck() {
        const d = detectDark();
        if (d !== pageIsDark) { pageIsDark = d; apply(); }
    }

    // ---- Arranque: primero con los valores por defecto (para no mostrar un
    // destello blanco), y enseguida con lo que haya guardado el usuario. ----
    apply();
    chrome.storage.local.get('design', r => { state = D.normalizeState(r && r.design); apply(); });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes.design) { state = D.normalizeState(changes.design.newValue); apply(); }
    });

    document.addEventListener('DOMContentLoaded', () => { apply(); recheck(); });
    window.addEventListener('load', recheck);
    setTimeout(recheck, 1200);

    // Si la página reescribe el documento y se lleva nuestra hoja, se vuelve a poner.
    new MutationObserver(() => { if (wanted && !document.getElementById(STYLE_ID)) apply(); })
        .observe(document.documentElement, { childList: true });
})();
