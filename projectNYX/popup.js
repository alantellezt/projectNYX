/* =====================================================================
   popup.js — el popup NO se conecta por Bluetooth (se cerraría la
   conexión cada vez que el popup pierde el foco). En vez de eso, es un
   control remoto: le manda mensajes a la pestaña de la página completa
   (donde sí vive la conexión Bluetooth) y refleja lo que esa pestaña
   responde.
   ===================================================================== */
(function () {
    'use strict';

    const $ = id => document.getElementById(id);
    const APP_URL = chrome.runtime.getURL('app/index.html');
    const DESIGN_URL = chrome.runtime.getURL('design/design.html');

    // ------------------------------------------------------------------
    // Mensajería con la pestaña de la app (si está abierta)
    // ------------------------------------------------------------------
    async function findTab(url) {
        const tabs = await chrome.tabs.query({ url: url + '*' });
        return tabs[0] || null;
    }
    const findAppTab = () => findTab(APP_URL);

    // Entre páginas de la extensión (popup -> página completa) el camino
    // documentado es runtime.sendMessage. Si la página completa no está
    // abierta nadie responde y se devuelve null.
    function sendToApp(msg) {
        return new Promise(resolve => {
            chrome.runtime.sendMessage(msg, resp => {
                if (chrome.runtime.lastError) { resolve(null); return; }
                resolve(resp || null);
            });
        });
    }

    async function openOrFocus(url) {
        const tab = await findTab(url);
        if (tab) {
            await chrome.tabs.update(tab.id, { active: true });
            if (tab.windowId != null) chrome.windows.update(tab.windowId, { focused: true });
        } else {
            await chrome.tabs.create({ url });
        }
    }
    const openOrFocusApp = () => openOrFocus(APP_URL);

    // ------------------------------------------------------------------
    // Estado reflejado en los 4 botones
    // ------------------------------------------------------------------
    let appTab = null;

    function setHex(swatchEl, r, g, b) {
        swatchEl.style.background = `rgb(${r},${g},${b})`;
    }

    async function refreshStatus() {
        appTab = await findAppTab();
        const noTab = !appTab;
        const resp = appTab ? await sendToApp({ type: 'ledGetStatus' }) : null;
        const noDevices = !resp || resp.connected === 0;

        $('btnColor').disabled = noTab || noDevices;
        $('btnPower').disabled = noTab || noDevices;
        $('btnAmbient').disabled = noTab || noDevices;
        $('hint').classList.toggle('hidden', !(noTab || noDevices));

        if (noTab) {
            $('status').textContent = 'La página completa no está abierta';
        } else if (noDevices) {
            $('status').textContent = 'Abierta, pero sin dispositivos conectados';
        } else {
            $('status').textContent = resp.connected + (resp.connected === 1 ? ' dispositivo conectado' : ' dispositivos conectados');
            $('btnPower').classList.toggle('on', resp.anyOn);
            $('btnAmbient').classList.toggle('ambient-on', resp.ambientOn);
            if (resp.color) {
                setHex($('colorSwatch'), resp.color.r, resp.color.g, resp.color.b);
                if (miniPicker) miniPicker.value = '#' + [resp.color.r, resp.color.g, resp.color.b].map(v => v.toString(16).padStart(2, '0')).join('');
            }
        }
        return resp;
    }

    // ------------------------------------------------------------------
    // Botón Color: despliega un mini selector RGB; cada arrastre manda el
    // color nuevo a la pestaña de la app.
    // ------------------------------------------------------------------
    let miniPicker = null;
    $('btnColor').addEventListener('click', () => {
        const panel = $('colorPanel');
        panel.classList.toggle('hidden');
        if (panel.classList.contains('hidden') || miniPicker) return;
        miniPicker = LED.mountColorPicker($('miniColor'), $('colorSwatch').style.background ? rgbToHex($('colorSwatch')) : '#ff0000');
        $('miniColor').addEventListener('input', async e => {
            const hex = e.target.value;
            const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
            setHex($('colorSwatch'), r, g, b);
            if (appTab) sendToApp({ type: 'ledSetColor', r, g, b });
        });
    });
    function rgbToHex(swatchEl) {
        const m = swatchEl.style.background.match(/\d+/g);
        if (!m) return '#ff0000';
        return '#' + m.slice(0, 3).map(v => (+v).toString(16).padStart(2, '0')).join('');
    }

    // ------------------------------------------------------------------
    // Botón Encender/Apagar
    // ------------------------------------------------------------------
    $('btnPower').addEventListener('click', async () => {
        if (!appTab) return;
        await sendToApp({ type: 'ledTogglePower' });
        refreshStatus();
    });

    // ------------------------------------------------------------------
    // Botón Efecto de pantalla
    // ------------------------------------------------------------------
    $('btnAmbient').addEventListener('click', async () => {
        if (!appTab) return;
        // Abre/enfoca la pestaña primero: activar la captura de pantalla
        // pide permiso del navegador, y ese permiso solo se puede pedir
        // con la pestaña visible, no desde el popup.
        await openOrFocusApp();
        await sendToApp({ type: 'ledToggleAmbient' });
        window.close();
    });

    // ------------------------------------------------------------------
    // Botón Página completa
    // ------------------------------------------------------------------
    $('btnOpen').addEventListener('click', async () => {
        await openOrFocusApp();
        window.close();
    });

    // ------------------------------------------------------------------
    // Páginas web: modo oscuro (interruptor general) y personalizador
    // ------------------------------------------------------------------
    async function readDesign() {
        const r = await chrome.storage.local.get('design');
        return LEDDesign.normalizeState(r && r.design);
    }
    async function refreshDark() {
        const s = await readDesign();
        $('btnDark').classList.toggle('on', s.enabled);
        $('darkState').textContent = s.enabled ? 'Activado' : 'Desactivado';
        return s;
    }
    $('btnDark').addEventListener('click', async () => {
        const s = await readDesign();
        s.enabled = !s.enabled;
        await chrome.storage.local.set({ design: s });   // las pestañas abiertas lo reciben al instante
        refreshDark();
    });
    $('btnDesign').addEventListener('click', async () => {
        await openOrFocus(DESIGN_URL);
        window.close();
    });

    refreshStatus();
    refreshDark();

    // Referencia interna para pruebas automatizadas; no afecta el uso normal.
    window.__popupTestHooks = { refreshStatus, openOrFocusApp, refreshDark };
})();
