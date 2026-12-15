import { config } from "./config.js";
import { utils } from "./utils.js";
import { cardsAPI } from "./tarjetas.js";
import "./cabecera.js";

/*
 * Fotografías (fotografias.html) y documentos escaneados (documentos.html): una sola pantalla para las dos
 * secciones. La página indica cuál es con <body data-coleccion="fotografia|documento">. El servidor busca,
 * filtra por década, ordena y pagina (/api/fotografias y /api/documentos). Cada tarjeta abre el detalle.
 */
(() => {
  "use strict";

  const { escapeHTML, iconHTML, imageUrl, recordDate, detailUrl } = utils;
  const $ = id => document.getElementById(id);

  const SECCIONES = {
    fotografia: { api: "fotografias", uno: "fotografía", varios: "fotografías" },
    documento: { api: "documentos", uno: "documento", varios: "documentos" }
  };
  const seccion = SECCIONES[document.body.dataset.coleccion];
  const grilla = $("pGrilla");
  if (!seccion || !grilla) return;

  const TAMANIO = 24;
  const TIMEOUT_MS = 15000;
  const ESPERA_BUSQUEDA_MS = 250;
  const ORDENES = ["recientes", "antiguos", "titulo"];

  const cuenta = $("pCuenta");
  const paginasNav = $("pPaginas");
  const pestanias = $("tPestanias");
  const campoBuscar = $("pBuscar");
  const campoOrden = $("pOrden");

  const estado = { q: "", decada: "todas", orden: "recientes", pagina: 1 };
  let pedidoActual = 0;
  let controlador = null;
  let temporizadorBusqueda = null;

  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const iconos = () => window.GabIcons?.scan?.();

  /* ---------- Estado <-> dirección de la página ---------- */

  function leerUrl() {
    const parametros = new URL(location.href).searchParams;
    const decada = parametros.get("decada") || "";
    const orden = parametros.get("orden");
    const pagina = parseInt(parametros.get("pagina"), 10);
    estado.q = (parametros.get("q") || "").trim().slice(0, 80);
    estado.decada = decada === "sin-fecha" || /^\d{4}$/.test(decada) ? decada : "todas";
    estado.orden = ORDENES.includes(orden) ? orden : "recientes";
    estado.pagina = Number.isFinite(pagina) && pagina > 0 ? pagina : 1;
  }

  function escribirUrl() {
    const url = new URL(location.href);
    ["q", "decada", "orden", "pagina"].forEach(clave => url.searchParams.delete(clave));
    if (estado.q) url.searchParams.set("q", estado.q);
    if (estado.decada !== "todas") url.searchParams.set("decada", estado.decada);
    if (estado.orden !== "recientes") url.searchParams.set("orden", estado.orden);
    if (estado.pagina > 1) url.searchParams.set("pagina", String(estado.pagina));
    history.replaceState(null, "", url);
  }

  function sincronizarControles() {
    campoBuscar.value = estado.q;
    campoOrden.value = estado.orden;
  }

  /* ---------- Dibujo ---------- */

  function pintarDecadas(datos) {
    const opciones = [{ valor: "todas", texto: "Todas", cantidad: datos.cantidad }];
    datos.decadas.forEach(d => opciones.push({ valor: String(d.decada), texto: String(d.decada), cantidad: d.cantidad }));
    if (datos.sin_fecha) opciones.push({ valor: "sin-fecha", texto: "Sin fecha", cantidad: datos.sin_fecha });

    pestanias.innerHTML = opciones.map(o => {
      const activa = estado.decada === o.valor;
      return `<button type="button" class="t-tab${activa ? " is-active" : ""}" data-decada="${o.valor}" aria-pressed="${activa}">
        <span>${escapeHTML(o.texto)}</span><span class="t-tab-count">${o.cantidad}</span>
      </button>`;
    }).join("");
    pestanias.classList.toggle("p-hide", datos.cantidad === 0 && !estado.q);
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

    return `<a class="p-reg k-reg" href="${escapeHTML(detailUrl(registro.id))}">
      <span class="p-reg-media"><span class="p-reg-placeholder">${iconHTML(icon)}</span>${imagen}
        <span class="p-reg-type" title="${escapeHTML(label)}">${iconHTML(icon)}</span></span>
      <span class="p-reg-body">
        <span class="p-reg-title">${escapeHTML(registro.titulo)}</span>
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
      <span class="p-state-icon">${iconHTML(seccion.api === "documentos" ? "file-text" : "image")}</span>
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
    const partes = [`${rango} ${datos.total === 1 ? seccion.uno : seccion.varios}`];
    if (datos.decada === "sin-fecha") partes.push("sin fecha");
    else if (datos.decada !== "todas") partes.push(`década de ${datos.decada}`);
    if (datos.q) partes.push(`«${datos.q}»`);
    return partes.join(" · ");
  }

  function pintar(datos) {
    estado.pagina = datos.pagina;
    escribirUrl();

    const total = datos.totales.registros;
    $("tStats").textContent = total ? plural(total, seccion.uno, seccion.varios) : "";

    pintarDecadas(datos);
    cuenta.textContent = textoCuenta(datos);

    if (!datos.total) {
      paginasNav.classList.add("p-hide");
      if (!total) {
        pintarEstado(`Todavía no hay ${seccion.varios}`, seccion.api === "documentos"
          ? "Los documentos aparecen acá cuando se carga un registro y se elige «Documento escaneado» en el gestor del archivo."
          : "Las fotografías aparecen acá cuando se cargan desde el gestor del archivo.");
      } else if (estado.q) {
        pintarEstado(`No encontramos ${seccion.varios} con ese criterio`,
          "Probá con otra palabra o elegí otra década.",
          { accion: "limpiar", texto: "Quitar la búsqueda" });
      } else {
        pintarEstado("No hay registros en esa década", "Mirá todas las décadas para ver lo que hay cargado.",
          { accion: "todas", texto: "Ver todas las décadas" });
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
      const url = new URL(`${config.backendUrl}/api/${seccion.api}`);
      if (estado.q) url.searchParams.set("q", estado.q);
      if (estado.decada !== "todas") url.searchParams.set("decada", estado.decada);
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
      pintarEstado(`No pudimos cargar ${seccion.varios}`,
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
    const boton = event.target.closest("[data-decada]");
    if (boton && boton.dataset.decada !== estado.decada) cambiar({ decada: boton.dataset.decada, pagina: 1 });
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
    if (accion === "todas") cambiar({ decada: "todas", pagina: 1 });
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
