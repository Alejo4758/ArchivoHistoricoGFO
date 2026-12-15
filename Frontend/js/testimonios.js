import { config } from "./config.js";
import { utils } from "./utils.js";
import { cardsAPI } from "./tarjetas.js";
import "./cabecera.js";

/*
 * Testimonios (testimonios.html): los registros que son audio o video.
 * Pide /api/testimonios al servidor, que filtra, busca, ordena y pagina. Cada tarjeta abre el
 * detalle del registro (detalle.html), donde está el reproductor.
 */
(() => {
  "use strict";

  const { escapeHTML, iconHTML, imageUrl, recordDate, detailUrl } = utils;
  const $ = id => document.getElementById(id);

  const TAMANIO = 24;
  const TIMEOUT_MS = 15000;
  const ESPERA_BUSQUEDA_MS = 250;
  const MEDIOS = ["audio", "video"];
  const ORDENES = ["recientes", "antiguos", "titulo"];

  const grilla = $("pGrilla");
  const cuenta = $("pCuenta");
  const paginasNav = $("pPaginas");
  const pestanias = $("tPestanias");
  const campoBuscar = $("pBuscar");
  const campoOrden = $("pOrden");
  if (!grilla) return;

  const estado = { q: "", medio: "todos", orden: "recientes", pagina: 1 };
  let pedidoActual = 0;
  let controlador = null;
  let temporizadorBusqueda = null;

  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const iconos = () => window.GabIcons?.scan?.();

  /* ---------- Estado <-> dirección de la página ---------- */

  function leerUrl() {
    const parametros = new URL(location.href).searchParams;
    const medio = parametros.get("medio");
    const orden = parametros.get("orden");
    const pagina = parseInt(parametros.get("pagina"), 10);
    estado.q = (parametros.get("q") || "").trim().slice(0, 80);
    estado.medio = MEDIOS.includes(medio) ? medio : "todos";
    estado.orden = ORDENES.includes(orden) ? orden : "recientes";
    estado.pagina = Number.isFinite(pagina) && pagina > 0 ? pagina : 1;
  }

  function escribirUrl() {
    const url = new URL(location.href);
    ["q", "medio", "orden", "pagina"].forEach(clave => url.searchParams.delete(clave));
    if (estado.q) url.searchParams.set("q", estado.q);
    if (estado.medio !== "todos") url.searchParams.set("medio", estado.medio);
    if (estado.orden !== "recientes") url.searchParams.set("orden", estado.orden);
    if (estado.pagina > 1) url.searchParams.set("pagina", String(estado.pagina));
    history.replaceState(null, "", url);
  }

  function sincronizarControles() {
    campoBuscar.value = estado.q;
    campoOrden.value = estado.orden;
  }

  /* ---------- Dibujo ---------- */

  function pintarPestanias(cantidades) {
    const opciones = [
      { medio: "todos", texto: "Todos", icono: "layers", cantidad: cantidades.todos },
      { medio: "audio", texto: "Audios", icono: "music", cantidad: cantidades.audio },
      { medio: "video", texto: "Videos", icono: "video", cantidad: cantidades.video }
    ];
    pestanias.innerHTML = opciones.map(o => {
      const activa = estado.medio === o.medio;
      return `<button type="button" class="t-tab${activa ? " is-active" : ""}" data-medio="${o.medio}" aria-pressed="${activa}">
        ${iconHTML(o.icono)}<span>${o.texto}</span><span class="t-tab-count">${o.cantidad}</span>
      </button>`;
    }).join("");
  }

  function tarjeta(registro) {
    const { icon, label } = cardsAPI.tipoVisual(registro);
    const imagen = registro.imagen
      ? `<img src="${escapeHTML(imageUrl(registro.imagen))}" alt="" loading="lazy" decoding="async" onerror="this.remove()">`
      : "";
    const lugar = registro.lugar
      ? `<span class="p-reg-meta">${iconHTML("map-pin")}<span class="t-ellipsis">${escapeHTML(registro.lugar)}</span></span>` : "";
    const resto = registro.personas_total - registro.personas.length;
    const personas = registro.personas.length
      ? `<span class="p-reg-meta">${iconHTML("users")}<span class="t-ellipsis">${escapeHTML(registro.personas.join(", "))}${resto > 0 ? ` +${resto}` : ""}</span></span>` : "";

    return `<a class="p-reg t-reg" href="${escapeHTML(detailUrl(registro.id))}">
      <span class="p-reg-media"><span class="p-reg-placeholder">${iconHTML(icon)}</span>${imagen}
        <span class="t-play" aria-hidden="true">${iconHTML(registro.medio === "audio" ? "headphones" : "play")}</span>
        <span class="p-reg-type" title="${escapeHTML(label)}">${iconHTML(icon)}</span></span>
      <span class="p-reg-body">
        <span class="p-reg-title">${escapeHTML(registro.titulo)}</span>
        <span class="p-reg-meta">${iconHTML(icon)}${escapeHTML(label)}</span>
        <span class="p-reg-meta">${iconHTML("calendar-days")}${escapeHTML(recordDate(registro))}</span>
        ${lugar}${personas}
      </span>
    </a>`;
  }

  function pintarCargando() {
    grilla.setAttribute("aria-busy", "true");
    grilla.innerHTML = Array.from({ length: 8 }, () =>
      `<div class="p-reg p-skeleton" aria-hidden="true"><span class="p-reg-media"></span><span class="p-reg-body"><i></i><i></i></span></div>`
    ).join("");
  }

  function pintarEstado(titulo, texto, boton) {
    grilla.setAttribute("aria-busy", "false");
    grilla.innerHTML = `<div class="p-state">
      <span class="p-state-icon">${iconHTML("mic")}</span>
      <p class="p-state-title">${escapeHTML(titulo)}</p>
      <p>${escapeHTML(texto)}</p>
      ${boton ? `<button type="button" class="p-btn" data-accion="${boton.accion}">${escapeHTML(boton.texto)}</button>` : ""}
    </div>`;
    iconos();
  }

  function textoCuenta(datos) {
    if (!datos.total) return "";
    const desde = (datos.pagina - 1) * datos.limite + 1;
    const hasta = Math.min(datos.pagina * datos.limite, datos.total);
    const rango = datos.total > datos.limite ? `Mostrando ${desde}–${hasta} de ${datos.total}` : `${datos.total}`;
    const cosa = datos.medio === "audio" ? ["audio", "audios"] : datos.medio === "video" ? ["video", "videos"] : ["testimonio", "testimonios"];
    return `${rango} ${datos.total === 1 ? cosa[0] : cosa[1]}${datos.q ? ` · «${datos.q}»` : ""}`;
  }

  function pintar(datos) {
    estado.pagina = datos.pagina;
    escribirUrl();

    const { testimonios, audios, videos } = datos.totales;
    $("tStats").textContent = testimonios
      ? `${plural(testimonios, "testimonio", "testimonios")} · ${plural(audios, "audio", "audios")} · ${plural(videos, "video", "videos")}`
      : "";

    pintarPestanias(datos.cantidades);
    cuenta.textContent = textoCuenta(datos);

    if (!datos.total) {
      paginasNav.classList.add("p-hide");
      if (!datos.totales.testimonios) {
        pintarEstado("Todavía no hay testimonios",
          "Los audios y videos aparecen acá cuando se cargan desde el gestor del archivo.");
      } else if (estado.q) {
        pintarEstado("No encontramos testimonios con ese criterio",
          "Probá con otra palabra o cambiá entre Todos, Audios y Videos.",
          { accion: "limpiar", texto: "Quitar la búsqueda" });
      } else {
        pintarEstado(`Todavía no hay ${estado.medio === "audio" ? "audios" : "videos"}`,
          "Mirá todos los testimonios para ver lo que hay cargado.",
          { accion: "todos", texto: "Ver todos los testimonios" });
      }
      return;
    }

    grilla.setAttribute("aria-busy", "false");
    grilla.innerHTML = datos.registros.map(tarjeta).join("");

    paginasNav.classList.toggle("p-hide", datos.paginas <= 1);
    $("pPaginaInfo").textContent = `Página ${datos.pagina} de ${datos.paginas}`;
    $("pAnterior").disabled = datos.pagina <= 1;
    $("pSiguiente").disabled = datos.pagina >= datos.paginas;
    iconos();
  }

  /* ---------- Pedido al servidor ---------- */

  async function cargar() {
    const id = ++pedidoActual;
    controlador?.abort();
    const esteControlador = new AbortController();
    controlador = esteControlador;
    const vence = setTimeout(() => esteControlador.abort(), TIMEOUT_MS);

    pintarCargando();
    cuenta.textContent = "";

    try {
      const url = new URL(`${config.backendUrl}/api/testimonios`);
      if (estado.q) url.searchParams.set("q", estado.q);
      if (estado.medio !== "todos") url.searchParams.set("medio", estado.medio);
      if (estado.orden !== "recientes") url.searchParams.set("orden", estado.orden);
      url.searchParams.set("pagina", String(estado.pagina));
      url.searchParams.set("limite", String(TAMANIO));

      const respuesta = await fetch(url, { signal: esteControlador.signal });
      if (!respuesta.ok) throw new Error(`El servidor respondió ${respuesta.status}`);
      const datos = await respuesta.json();
      if (id !== pedidoActual) return;          // llegó un pedido más nuevo
      pintar(datos);
    } catch (error) {
      if (id !== pedidoActual) return;
      paginasNav.classList.add("p-hide");
      pestanias.innerHTML = "";
      pintarEstado("No pudimos cargar los testimonios",
        "Revisá tu conexión o probá de nuevo en unos minutos.",
        { accion: "reintentar", texto: "Reintentar" });
    } finally {
      clearTimeout(vence);
    }
  }

  function cambiar(cambios) {
    Object.assign(estado, cambios);
    escribirUrl();
    cargar();
  }

  /* ---------- Eventos ---------- */

  $("pForm").addEventListener("submit", event => {
    event.preventDefault();
    clearTimeout(temporizadorBusqueda);
    cambiar({ q: campoBuscar.value.trim(), pagina: 1 });
  });

  campoBuscar.addEventListener("input", () => {
    clearTimeout(temporizadorBusqueda);
    temporizadorBusqueda = setTimeout(() => {
      const q = campoBuscar.value.trim();
      if (q !== estado.q) cambiar({ q, pagina: 1 });
    }, ESPERA_BUSQUEDA_MS);
  });

  campoOrden.addEventListener("change", () => cambiar({ orden: campoOrden.value, pagina: 1 }));

  pestanias.addEventListener("click", event => {
    const boton = event.target.closest("[data-medio]");
    if (boton && boton.dataset.medio !== estado.medio) cambiar({ medio: boton.dataset.medio, pagina: 1 });
  });

  const irAPagina = numero => {
    cambiar({ pagina: numero });
    $("pForm").scrollIntoView({ block: "start" });
  };
  $("pAnterior").addEventListener("click", () => irAPagina(Math.max(1, estado.pagina - 1)));
  $("pSiguiente").addEventListener("click", () => irAPagina(estado.pagina + 1));

  grilla.addEventListener("click", event => {
    const accion = event.target.closest("[data-accion]")?.dataset.accion;
    if (accion === "reintentar") cargar();
    if (accion === "limpiar") {
      campoBuscar.value = "";
      cambiar({ q: "", pagina: 1 });
    }
    if (accion === "todos") cambiar({ medio: "todos", pagina: 1 });
  });

  window.addEventListener("popstate", () => {
    leerUrl();
    sincronizarControles();
    cargar();
  });

  leerUrl();
  sincronizarControles();
  cargar();
})();
