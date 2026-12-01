/* color-picker.js necesita un objeto LED con clamp() ya definido al cargarse.
   Está en un archivo aparte porque las extensiones (MV3) no permiten
   scripts escritos directamente dentro del HTML. */
window.LED = { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) };
