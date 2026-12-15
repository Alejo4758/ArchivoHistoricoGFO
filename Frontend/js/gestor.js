import { config } from "./config.js";

/*
 * Gestor de carga: crea un registro con fotografías, audios y videos.
 * Habla con el servidor (POST /api/registros) usando los mismos nombres de campo de siempre.
 */
(() => {
  "use strict";

  /* ============================================================
     Sesión: solo entra quien inició sesión (como antes)
  ============================================================ */

  const usuario = localStorage.getItem("usuario_ahgfo");
  const usuarioId = localStorage.getItem("id_usuario_ahgfo");
  const rol = localStorage.getItem("rol_ahgfo") || "";
  if (!usuario || !usuarioId) {
    window.location.replace("index.html");
    return;
  }
  const esAdmin = ["super_admin", "administrador"].includes(rol);

  const $ = id => document.getElementById(id);
  const MB = 1024 * 1024;

  /* ============================================================
     Encabezado: menú de usuario y menú de celular
  ============================================================ */

  const botonUsuario = $("userButton");
  const menuUsuario = $("userMenu");
  $("userLabel").textContent = usuario;
  $("userMenuName").textContent = `Hola, ${usuario}`;
  menuUsuario.querySelectorAll("[data-solo-admin]").forEach(item => item.classList.toggle("hidden", !esAdmin));

  function abrirMenuUsuario(abrir) {
    menuUsuario.classList.toggle("hidden", !abrir);
    botonUsuario.setAttribute("aria-expanded", String(abrir));
  }
  botonUsuario.addEventListener("click", () => abrirMenuUsuario(menuUsuario.classList.contains("hidden")));
  document.addEventListener("click", e => { if (!e.target.closest(".user-area")) abrirMenuUsuario(false); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") abrirMenuUsuario(false); });

  $("userLogout").addEventListener("click", () => {
    ["usuario_ahgfo", "id_usuario_ahgfo", "rol_ahgfo"].forEach(k => localStorage.removeItem(k));
    window.location.href = "index.html";
  });

  // Si cierran la sesión en otra pestaña, esta vuelve al inicio
  window.addEventListener("storage", e => {
    if ((e.key === null || e.key === "usuario_ahgfo") && !localStorage.getItem("usuario_ahgfo")) {
      window.location.replace("index.html");
    }
  });

  const toggle = document.querySelector(".menu-toggle");
  const navegacion = $("main-navigation");
  toggle?.addEventListener("click", () => {
    const abierto = !navegacion.classList.contains("is-open");
    navegacion.classList.toggle("is-open", abierto);
    toggle.setAttribute("aria-expanded", String(abierto));
  });

  /* ============================================================
     Formatos y límites (el servidor manda los suyos; estos son el respaldo)
  ============================================================ */

  const FORMATOS_BASE = {
    jpg: ["imagen", "jpg", true], jpeg: ["imagen", "jpg", true], png: ["imagen", "png", true],
    webp: ["imagen", "webp", true], gif: ["imagen", "gif", true], tif: ["imagen", "tiff", false], tiff: ["imagen", "tiff", false],
    mp3: ["audio", "mp3", true], m4a: ["audio", "m4a", true], aac: ["audio", "aac", true], ogg: ["audio", "ogg", true],
    oga: ["audio", "ogg", true], opus: ["audio", "opus", true], wav: ["audio", "wav", false], flac: ["audio", "flac", false],
    aif: ["audio", "aiff", false], aiff: ["audio", "aiff", false],
    mp4: ["video", "mp4", true], m4v: ["video", "m4v", true], webm: ["video", "webm", true], mov: ["video", "mov", false],
    avi: ["video", "avi", false], mkv: ["video", "mkv", false], mpg: ["video", "mpg", false], mpeg: ["video", "mpg", false],
    ogv: ["video", "ogv", false], wmv: ["video", "wmv", false]
  };

  const ajustes = {
    formatos: Object.fromEntries(Object.entries(FORMATOS_BASE).map(([ext, [clase, formato, web]]) => [ext, { clase, formato, web }])),
    limitesMB: { imagen: 500, audio: 300, video: 1024 },
    conversion: false          // ¿el servidor puede convertir audio y video para la web?
  };

  const NOMBRE_CLASE = { imagen: "Imagen", audio: "Audio", video: "Video" };
  const CODIGO_CLASE = { imagen: "FOT", documento: "DOC", audio: "AUD", video: "VID" };

  function pintarFormatos() {
    const aceptados = Object.keys(ajustes.formatos).map(ext => "." + ext);
    $("inputArchivos").setAttribute("accept", aceptados.join(","));
    const l = ajustes.limitesMB;
    $("textoFormatos").textContent =
      `Imágenes (JPG, PNG, TIFF…) hasta ${l.imagen} MB · Audio (MP3, M4A, WAV…) hasta ${l.audio} MB · Video (MP4, MOV, WEBM…) hasta ${l.video >= 1024 ? (l.video / 1024).toLocaleString("es-AR", { maximumFractionDigits: 1 }) + " GB" : l.video + " MB"}`;
  }

  async function cargarAjustes() {
    pintarFormatos();
    try {
      const r = await fetch(`${config.backendUrl}/api/config-carga`);
      if (!r.ok) return;
      const datos = await r.json();
      if (datos.formatos) ajustes.formatos = datos.formatos;
      if (datos.limites_mb) ajustes.limitesMB = { ...ajustes.limitesMB, ...datos.limites_mb };
      ajustes.conversion = !!datos.conversion_video_audio;
      pintarFormatos();
      pintarArchivos();
    } catch (_) { /* servidor sin actualizar: se usan los valores de respaldo */ }
  }

  const extension = nombre => (/\.([a-z0-9]+)$/i.exec(nombre) || [, ""])[1].toLowerCase();
  const infoDe = nombre => ajustes.formatos[extension(nombre)] || null;

  function formatearBytes(bytes) {
    if (bytes >= 1024 * MB) return (bytes / (1024 * MB)).toLocaleString("es-AR", { maximumFractionDigits: 2 }) + " GB";
    if (bytes >= MB) return (bytes / MB).toLocaleString("es-AR", { maximumFractionDigits: 1 }) + " MB";
    return Math.max(1, Math.round(bytes / 1024)).toLocaleString("es-AR") + " KB";
  }

  function formatearDuracion(segundos) {
    if (!isFinite(segundos)) return "";
    const s = Math.max(1, Math.round(segundos));
    if (s < 60) return `${s} s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} min ${String(s % 60).padStart(2, "0")} s`;
    return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
  }

  /* ============================================================
     Archivos elegidos
  ============================================================ */

  const archivos = [];   // { id, file, info, tipo, url }
  let contador = 0;

  const ICONOS = {
    imagen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/></svg>',
    audio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
    video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 11"/><rect x="2" y="6" width="14" height="12" rx="2"/></svg>',
    quitar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>'
  };

  function el(etiqueta, atributos = {}, hijos = []) {
    const nodo = document.createElement(etiqueta);
    for (const [clave, valor] of Object.entries(atributos)) {
      if (valor === false || valor == null) continue;
      if (clave === "class") nodo.className = valor;
      else if (clave === "text") nodo.textContent = valor;
      else if (clave === "html") nodo.innerHTML = valor;     // solo para los íconos propios de arriba
      else nodo.setAttribute(clave, valor === true ? "" : valor);
    }
    for (const hijo of [].concat(hijos)) if (hijo) nodo.append(hijo);
    return nodo;
  }

  // Qué va a pasar con el archivo en el servidor
  function explicar(info, ext) {
    const { clase, web } = info;
    const conv = ajustes.conversion;
    if (clase === "imagen") {
      return web
        ? "Se muestra directamente en la web."
        : "Los TIFF se guardan como MASTER y el sistema crea solo una copia JPG liviana para la web.";
    }
    if (clase === "audio") {
      if (web) return "Se va a poder escuchar directamente en la web.";
      return conv
        ? `El ${ext.toUpperCase()} se guarda como MASTER y se crea una copia M4A liviana para escuchar en la web.`
        : `El ${ext.toUpperCase()} se guarda como MASTER. Se podrá escuchar si el navegador lo admite; si no, se ofrece para descargar.`;
    }
    if (web) {
      return conv
        ? "Se va a poder ver en la web. Si no es compatible con los navegadores (por ejemplo, grabado en H.265), el servidor crea una copia MP4."
        : "Se va a poder ver en la web si está en un formato compatible (H.264).";
    }
    return conv
      ? `El ${ext.toUpperCase()} se guarda como MASTER y el servidor crea una copia MP4 y una portada para la web.`
      : `El ${ext.toUpperCase()} se guarda como MASTER. Probablemente el navegador no lo reproduzca; se ofrece para descargar.`;
  }

  function claveArchivo(file) { return `${file.name}|${file.size}|${file.lastModified}`; }

  function avisar(mensajes, tipo = "warn") {
    const caja = $("avisosArchivos");
    caja.replaceChildren();
    for (const texto of mensajes) {
      caja.append(el("div", { class: `g-alert g-alert--${tipo}`, role: tipo === "error" ? "alert" : null }, el("p", { text: texto })));
    }
  }

  function agregarArchivos(lista) {
    const rechazos = [];
    for (const file of lista) {
      const info = infoDe(file.name);
      if (!info) {
        rechazos.push(`No se agregó "${file.name}": ese formato no está permitido.`);
        continue;
      }
      const maximo = ajustes.limitesMB[info.clase];
      if (file.size > maximo * MB) {
        rechazos.push(`No se agregó "${file.name}" (${formatearBytes(file.size)}): supera el máximo para ${info.clase === "imagen" ? "imágenes" : info.clase} (${maximo} MB).`);
        continue;
      }
      if (file.size === 0) {
        rechazos.push(`No se agregó "${file.name}": el archivo está vacío.`);
        continue;
      }
      if (archivos.some(a => claveArchivo(a.file) === claveArchivo(file))) {
        rechazos.push(`"${file.name}" ya estaba en la lista.`);
        continue;
      }
      const usaUrl = info.clase !== "imagen" || info.formato !== "tiff";
      const nuevo = {
        id: ++contador,
        file,
        info,
        // Los formatos que el navegador no reproduce son siempre el original de preservación (MASTER)
        tipo: info.web ? "access" : "master",
        url: usaUrl ? URL.createObjectURL(file) : null,
        portada: null,                 // imagen JPG sacada del video (solo videos)
        promesaPortada: null,
        portadaTerminada: info.clase !== "video"
      };
      archivos.push(nuevo);
      prepararPortada(nuevo);
    }
    avisar(rechazos, "warn");
    pintarArchivos();
  }

  /* ------------------------------------------------------------
     Portada del video: un cuadro del propio video, sacado en el navegador.
     Así la portada no depende de que el servidor tenga ffmpeg.
  ------------------------------------------------------------ */

  function capturarPortada(url) {
    return new Promise(resolve => {
      const video = document.createElement("video");
      video.muted = true;
      video.preload = "auto";
      video.setAttribute("playsinline", "");
      let terminado = false;

      const fin = valor => {
        if (terminado) return;
        terminado = true;
        clearTimeout(reloj);
        video.removeAttribute("src");
        video.load();
        resolve(valor);
      };
      const reloj = setTimeout(() => fin(null), 20000);

      video.addEventListener("error", () => fin(null));
      video.addEventListener("loadedmetadata", () => {
        const dur = video.duration;
        video.currentTime = isFinite(dur) && dur > 0 ? Math.min(1, dur / 2) : 0.1;
      }, { once: true });
      video.addEventListener("seeked", () => {
        try {
          const ancho = video.videoWidth, alto = video.videoHeight;
          if (!ancho || !alto) return fin(null);
          const escala = Math.min(1, 1280 / ancho);
          const lienzo = document.createElement("canvas");
          lienzo.width = Math.round(ancho * escala);
          lienzo.height = Math.round(alto * escala);
          lienzo.getContext("2d").drawImage(video, 0, 0, lienzo.width, lienzo.height);
          lienzo.toBlob(blob => fin(blob && blob.size > 0 ? blob : null), "image/jpeg", 0.85);
        } catch (_) {
          fin(null);
        }
      }, { once: true });
      video.src = url;
    });
  }

  let colaPortadas = Promise.resolve();     // de a un video por vez, para no cargar la memoria

  function textoPortada(a) {
    if (!a.portadaTerminada) return "Preparando la portada del video…";
    if (a.portada) return "Portada lista: se sube junto con el video.";
    return ajustes.conversion
      ? "El navegador no pudo sacar la portada; la va a crear el servidor."
      : "El navegador no pudo sacar una portada de este video: el registro quedará sin imagen.";
  }

  function actualizarNotaPortada(a) {
    const nota = document.getElementById(`portada-${a.id}`);
    if (nota) nota.textContent = textoPortada(a);
  }

  function prepararPortada(a) {
    if (a.info.clase !== "video" || !a.url) { a.promesaPortada = Promise.resolve(); return; }
    a.promesaPortada = colaPortadas = colaPortadas
      .then(() => capturarPortada(a.url))
      .catch(() => null)
      .then(blob => {
        a.portada = blob;
        a.portadaTerminada = true;
        actualizarNotaPortada(a);
      });
  }

  function quitarArchivo(id) {
    const i = archivos.findIndex(a => a.id === id);
    if (i < 0) return;
    if (archivos[i].url) URL.revokeObjectURL(archivos[i].url);
    archivos.splice(i, 1);
    avisar([]);
    pintarArchivos();
  }

  function filaArchivo(a) {
    const ext = extension(a.file.name);
    const { clase } = a.info;

    let miniatura;
    if (clase === "imagen" && a.url) {
      miniatura = el("img", { src: a.url, alt: "", loading: "lazy" });
    } else if (clase === "video" && a.url) {
      miniatura = el("video", { src: a.url + "#t=0.5", muted: true, preload: "metadata", playsinline: true, "aria-hidden": "true" });
      miniatura.addEventListener("error", () => miniatura.replaceWith(el("span", { html: ICONOS.video })));
    } else {
      miniatura = el("span", { html: ICONOS[clase] });
    }

    const soloMaster = !a.info.web;
    const selector = el("select", { class: "g-select", id: `tipo-${a.id}`, "aria-label": `Tipo de ${a.file.name}`, disabled: soloMaster }, [
      el("option", { value: "access", text: "ACCESS · consulta", selected: a.tipo === "access" }),
      el("option", { value: "master", text: "MASTER · original", selected: a.tipo === "master" })
    ]);
    selector.addEventListener("change", () => { a.tipo = selector.value; });

    const meta = el("p", { class: "g-file-meta" }, [
      el("span", { class: `g-badge g-badge--${clase}`, text: NOMBRE_CLASE[clase] }),
      el("span", { text: `${ext.toUpperCase()} · ${formatearBytes(a.file.size)}` })
    ]);

    const info = el("div", {}, [
      el("p", { class: "g-file-name", text: a.file.name }),
      meta,
      el("p", { class: "g-file-note", text: explicar(a.info, ext) })
    ]);

    if (clase === "video") {
      info.append(el("p", { class: "g-file-note", id: `portada-${a.id}`, text: textoPortada(a) }));
    }

    if (clase === "audio" && a.url) {
      info.append(el("audio", { controls: true, preload: "none", src: a.url, "aria-label": `Escuchar ${a.file.name}` }));
    }

    // La duración de audio y video se muestra apenas el navegador la conoce
    if (clase !== "imagen" && a.url) {
      const sonda = el(clase === "audio" ? "audio" : "video", { preload: "metadata", src: a.url });
      sonda.addEventListener("loadedmetadata", () => {
        if (isFinite(sonda.duration)) meta.append(el("span", { text: `Duración ${formatearDuracion(sonda.duration)}` }));
      }, { once: true });
    }

    const rolCampo = el("div", { class: "g-file-role" }, [
      el("div", { class: "g-field" }, [
        el("label", { class: "g-label", for: `tipo-${a.id}`, text: "Tipo de archivo" }),
        selector,
        soloMaster ? el("p", { class: "g-hint", text: "Fijo para este formato." }) : null
      ])
    ]);

    const quitar = el("button", { type: "button", class: "g-icon-btn", "aria-label": `Quitar ${a.file.name}`, title: "Quitar", html: ICONOS.quitar });
    quitar.addEventListener("click", () => quitarArchivo(a.id));

    return el("li", { class: "g-file" }, [el("div", { class: "g-thumb" }, miniatura), info, rolCampo, quitar]);
  }

  function pintarArchivos() {
    $("listaArchivos").replaceChildren(...archivos.map(filaArchivo));
    pintarResumen();
  }

  function pintarResumen() {
    const clases = new Set(archivos.map(a => a.info.clase));
    const orden = ["imagen", "audio", "video"].filter(c => clases.has(c));
    const esDocumento = $("tipo_registro").value === "documento";
    const nombres = { imagen: esDocumento ? "Documento escaneado" : "Fotografía", audio: "Audio", video: "Video" };
    $("resMaterial").textContent = orden.length ? orden.map(c => nombres[c]).join(" + ") : "Sin archivos";
    $("resCantidad").textContent = String(archivos.length);
    const total = archivos.reduce((suma, a) => suma + a.file.size, 0);
    $("resTamano").textContent = archivos.length ? formatearBytes(total) : "—";
    const prefijo = clases.has("video") ? CODIGO_CLASE.video : clases.has("audio") ? CODIGO_CLASE.audio
      : esDocumento ? CODIGO_CLASE.documento : CODIGO_CLASE.imagen;
    $("resCodigo").textContent = `AHDGFO-${prefijo}-…`;
    $("notaSinArchivos").classList.toggle("g-hide", archivos.length > 0);
  }
  $("tipo_registro").addEventListener("change", pintarResumen);

  // --- elegir y arrastrar ---

  const inputArchivos = $("inputArchivos");
  inputArchivos.addEventListener("change", () => {
    agregarArchivos([...inputArchivos.files]);
    inputArchivos.value = "";            // permite volver a elegir el mismo archivo
  });

  const zona = $("zonaSoltar");
  ["dragenter", "dragover"].forEach(nombre => zona.addEventListener(nombre, e => {
    e.preventDefault();
    zona.classList.add("is-over");
  }));
  ["dragleave", "drop"].forEach(nombre => zona.addEventListener(nombre, e => {
    e.preventDefault();
    zona.classList.remove("is-over");
  }));
  zona.addEventListener("drop", e => {
    const soltados = [...(e.dataTransfer?.files || [])];
    if (soltados.length) agregarArchivos(soltados);
  });
  // Si se suelta un archivo fuera de la zona, el navegador no debe abandonar la página
  window.addEventListener("dragover", e => e.preventDefault());
  window.addEventListener("drop", e => e.preventDefault());

  /* ============================================================
     Personas
  ============================================================ */

  function filaPersona() {
    const campo = (nombre, etiqueta) => el("div", { class: "g-field" }, [
      el("label", { class: "g-label", text: etiqueta }),
      el("input", { class: "g-input", type: "text", "data-campo": nombre, autocomplete: "off" })
    ]);
    const identificacion = el("select", { class: "g-select", "data-campo": "identificacion" }, [
      el("option", { value: "probable", text: "Probable" }),
      el("option", { value: "confirmada", text: "Confirmada" })
    ]);

    const quitar = el("button", { type: "button", class: "g-icon-btn", "aria-label": "Quitar persona", title: "Quitar", html: ICONOS.quitar });
    const fila = el("div", { class: "g-persona" }, [
      quitar,
      el("div", { class: "g-row-2" }, [campo("nombre", "Nombre"), campo("apellido", "Apellido")]),
      el("div", { class: "g-row-2" }, [
        campo("apodo", "Apodo"),
        el("div", { class: "g-field" }, [el("label", { class: "g-label", text: "Identificación" }), identificacion])
      ])
    ]);
    quitar.addEventListener("click", () => fila.remove());
    return fila;
  }

  $("btnAddPersona").addEventListener("click", () => {
    const fila = filaPersona();
    $("listaPersonas").append(fila);
    fila.querySelector("input").focus();
  });

  /* ============================================================
     Palabras clave
  ============================================================ */

  const existentes = new Map();             // texto en minúsculas -> { id, termino }
  const elegidas = new Map();               // texto en minúsculas -> { id | null, termino }

  fetch(`${config.backendUrl}/api/palabras-clave`)
    .then(r => (r.ok ? r.json() : []))
    .then(lista => {
      const opciones = [];
      for (const { id, termino } of lista) {
        existentes.set(termino.toLowerCase(), { id, termino });
        opciones.push(el("option", { value: termino }));
      }
      $("palabrasExistentes").replaceChildren(...opciones);
    })
    .catch(() => { /* sin la lista igual se pueden escribir palabras nuevas */ });

  function pintarPalabras() {
    $("listaPalabras").replaceChildren(...[...elegidas.entries()].map(([clave, p]) => {
      const x = el("button", { type: "button", "aria-label": `Quitar ${p.termino}`, text: "×" });
      x.addEventListener("click", () => { elegidas.delete(clave); pintarPalabras(); });
      return el("li", { class: `g-chip${p.id == null ? " g-chip--new" : ""}`, title: p.id == null ? "Palabra nueva" : "" }, [el("span", { text: p.termino }), x]);
    }));
  }

  function agregarPalabra() {
    const campo = $("palabraNueva");
    const texto = campo.value.trim().replace(/\s+/g, " ");
    if (!texto) return;
    const clave = texto.toLowerCase();
    if (!elegidas.has(clave)) {
      const ya = existentes.get(clave);
      elegidas.set(clave, ya ? { id: ya.id, termino: ya.termino } : { id: null, termino: texto });
      pintarPalabras();
    }
    campo.value = "";
    campo.focus();
  }

  $("btnAddPalabra").addEventListener("click", agregarPalabra);
  $("palabraNueva").addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); agregarPalabra(); }
  });

  /* ============================================================
     Envío con barra de progreso
  ============================================================ */

  let subiendo = false;
  let xhrActual = null;

  function mostrarError(texto) {
    const caja = $("errorEnvio");
    caja.replaceChildren(el("p", { text: texto }));
    caja.classList.remove("g-hide");
  }

  function mostrarProgreso(texto, porcentaje, detalle = "") {
    const caja = $("progreso");
    const recien = caja.classList.contains("g-hide");
    caja.classList.remove("g-hide");
    if (recien && window.matchMedia("(max-width: 960px)").matches) caja.scrollIntoView({ behavior: "smooth", block: "center" });
    $("progresoTexto").textContent = texto;
    const barra = $("progresoBarra");
    const indeterminada = porcentaje == null;
    barra.classList.toggle("is-indeterminate", indeterminada);
    barra.firstElementChild.style.width = indeterminada ? "" : `${porcentaje}%`;
    if (indeterminada) barra.removeAttribute("aria-valuenow"); else barra.setAttribute("aria-valuenow", String(porcentaje));
    $("progresoDetalle").textContent = detalle;
  }

  const ocultarProgreso = () => $("progreso").classList.add("g-hide");

  function terminarEnvio() {
    subiendo = false;
    xhrActual = null;
    $("btnGuardar").disabled = false;
    $("btnGuardar").textContent = "Guardar registro";
    ocultarProgreso();
  }

  window.addEventListener("beforeunload", e => {
    if (!subiendo) return;
    e.preventDefault();
    e.returnValue = "";   // el navegador avisa que hay una subida en curso
  });

  function armarFormulario() {
    const fd = new FormData();
    for (const campo of ["titulo", "descripcion", "lugar", "fecha", "nombreAportante", "contacto", "autor_fotografia", "informacion_reverso"]) {
      fd.append(campo, $(campo).value.trim());
    }
    fd.append("tipo_registro", $("tipo_registro").value);
    fd.append("id_usuario", usuarioId);

    // Cada archivo viaja con su tipo y su formato, en el mismo orden
    for (const a of archivos) {
      fd.append("archivo[]", a.file, a.file.name);
      fd.append("tipo[]", a.tipo);
      fd.append("formato[]", a.info.formato);
    }

    // Portadas de los videos: viajan como NOMBRE-poster.jpg (así el sitio las reconoce)
    const yaAgregadas = new Set();
    for (const a of archivos) {
      if (!a.portada) continue;
      const nombre = `${a.file.name.replace(/\.[^.]+$/, "")}-poster.jpg`;
      if (yaAgregadas.has(nombre.toLowerCase())) continue;
      yaAgregadas.add(nombre.toLowerCase());
      fd.append("archivo[]", a.portada, nombre);
      fd.append("tipo[]", "access");
      fd.append("formato[]", "jpg");
    }

    for (const fila of document.querySelectorAll("#listaPersonas .g-persona")) {
      const valor = campo => fila.querySelector(`[data-campo="${campo}"]`).value.trim();
      if (!valor("nombre") && !valor("apellido") && !valor("apodo")) continue;
      for (const campo of ["nombre", "apellido", "apodo", "identificacion"]) fd.append(`${campo}[]`, valor(campo));
    }

    for (const p of elegidas.values()) {
      if (p.id != null) fd.append("palabras_clave_ids[]", String(p.id));
      else fd.append("palabras_clave_nuevas[]", p.termino);
    }
    return fd;
  }

  function mensajeDeFallo(estado, datos) {
    if (datos && datos.error) return datos.error;
    if (estado === 413) return "El servidor rechazó el archivo por su tamaño. Probá con uno más liviano o avisá a quien administra el servidor.";
    if ([502, 503, 504].includes(estado)) return `El servidor no respondió (error ${estado}). Si el archivo es muy grande, puede ser que se haya cortado la conexión. Probá de nuevo en unos minutos.`;
    return `El servidor respondió con un error inesperado (HTTP ${estado}).`;
  }

  let cancelarPreparacion = false;

  async function enviar() {
    $("errorEnvio").classList.add("g-hide");

    const titulo = $("titulo");
    const sinTitulo = !titulo.value.trim();
    titulo.setAttribute("aria-invalid", String(sinTitulo));
    $("errorTitulo").classList.toggle("g-hide", !sinTitulo);
    if (sinTitulo) {
      titulo.focus();
      titulo.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    subiendo = true;
    cancelarPreparacion = false;
    $("btnGuardar").disabled = true;

    // Si todavía se está sacando la portada de algún video, se espera (son unos segundos)
    if (archivos.some(a => !a.portadaTerminada)) {
      $("btnGuardar").textContent = "Preparando…";
      mostrarProgreso("Preparando la portada del video…", null);
      await Promise.all(archivos.map(a => a.promesaPortada));
    }
    if (cancelarPreparacion) {
      terminarEnvio();
      mostrarError("Cancelaste la subida. No se guardó nada.");
      return;
    }

    const formulario = armarFormulario();
    const bytesTotales = archivos.reduce((s, a) => s + a.file.size, 0);

    $("btnGuardar").textContent = "Subiendo…";
    mostrarProgreso(archivos.length ? "Subiendo archivos… 0 %" : "Guardando…", archivos.length ? 0 : null);

    const xhr = new XMLHttpRequest();
    xhrActual = xhr;
    xhr.open("POST", `${config.backendUrl}/api/registros`);
    xhr.timeout = 0;   // sin límite de tiempo en el navegador

    // Velocidad: se promedia lo subido en los últimos segundos
    const muestras = [];
    xhr.upload.onprogress = e => {
      if (!e.lengthComputable) return;
      const ahora = performance.now();
      muestras.push([ahora, e.loaded]);
      while (muestras.length > 2 && ahora - muestras[0][0] > 6000) muestras.shift();

      const pct = Math.min(99, Math.floor(e.loaded / e.total * 100));
      $("btnGuardar").textContent = `Subiendo… ${pct} %`;

      let detalle = `${formatearBytes(e.loaded)} de ${formatearBytes(e.total)}`;
      const [t0, b0] = muestras[0];
      const dt = (ahora - t0) / 1000;
      if (dt >= 1.5 && e.loaded > b0) {
        const velocidad = (e.loaded - b0) / dt;
        detalle += ` · ${formatearBytes(velocidad)}/s · faltan ${formatearDuracion((e.total - e.loaded) / velocidad)}`;
      }
      mostrarProgreso(`Subiendo archivos… ${pct} %`, pct, detalle);
    };

    xhr.upload.onload = () => {
      $("btnGuardar").textContent = "Guardando…";
      mostrarProgreso("Subida completa. El servidor está guardando el registro…", null,
        bytesTotales > 200 * MB ? "Con archivos grandes puede demorar un momento." : "");
    };

    xhr.onload = () => {
      terminarEnvio();
      let datos = null;
      try { datos = JSON.parse(xhr.responseText); } catch (_) { /* respuesta que no es JSON */ }

      if (datos && datos.success) {
        registroGuardado(datos);
      } else {
        mostrarError(mensajeDeFallo(xhr.status, datos));
      }
    };

    xhr.onerror = () => {
      terminarEnvio();
      mostrarError("No se pudo completar la subida: se cortó la conexión con el servidor. Si el archivo es muy grande, el servidor web puede estar rechazando ese tamaño. Probá de nuevo o con un archivo más liviano.");
    };

    xhr.onabort = () => {
      terminarEnvio();
      mostrarError("Cancelaste la subida. No se guardó nada.");
    };

    xhr.send(formulario);
  }

  $("btnCancelar").addEventListener("click", () => {
    cancelarPreparacion = true;      // si todavía no empezó la subida, no empieza
    xhrActual?.abort();
  });

  $("formRegistro").addEventListener("submit", e => {
    e.preventDefault();
    if (!subiendo) enviar();
  });
  $("titulo").addEventListener("input", () => {
    $("titulo").setAttribute("aria-invalid", "false");
    $("errorTitulo").classList.add("g-hide");
  });

  /* ============================================================
     Después de guardar
  ============================================================ */

  function limpiarFormulario() {
    $("formRegistro").reset();
    archivos.splice(0).forEach(a => a.url && URL.revokeObjectURL(a.url));
    elegidas.clear();
    pintarPalabras();
    $("listaPersonas").replaceChildren();
    $("errorEnvio").classList.add("g-hide");
    avisar([]);
    pintarArchivos();
  }

  function registroGuardado(datos) {
    $("codigoGuardado").textContent = datos.codigo;
    $("avisoProcesando").classList.toggle("g-hide", !datos.procesando_medios);
    const ver = $("verRegistro");
    ver.classList.toggle("g-hide", datos.id == null);
    if (datos.id != null) ver.href = `${config.detailPage}?id=${encodeURIComponent(datos.id)}`;

    limpiarFormulario();
    const aviso = $("alertaExito");
    aviso.classList.remove("g-hide");
    aviso.scrollIntoView({ behavior: "smooth", block: "start" });
    aviso.focus({ preventScroll: true });
  }

  $("cargarOtro").addEventListener("click", () => {
    $("alertaExito").classList.add("g-hide");
    $("titulo").focus();
  });

  /* ============================================================
     Inicio
  ============================================================ */

  $("listaPersonas").append(filaPersona());
  pintarResumen();
  cargarAjustes();
})();
