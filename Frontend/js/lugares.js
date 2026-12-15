import { config } from "./config.js";
import { utils } from "./utils.js";
import "./cabecera.js";

/*
 * Directorio de lugares (lugares.html).
 * Pide /api/lugares al servidor, que ya devuelve cada lugar una sola vez (agrupados por el
 * "lugar representado" de los registros) con la cantidad de registros asociados.
 */
(() => {
  "use strict";

  const { escapeHTML, iconHTML, imageUrl } = utils;
  const $ = id => document.getElementById(id);

  const TAMANIO = 24;
  const TIMEOUT_MS = 15000;
  const ESPERA_BUSQUEDA_MS = 250;
  const ORDENES = ["nombre", "registros"];

  const grilla = $("pGrilla");
  const cuenta = $("pCuenta");
  const paginasNav = $("pPaginas");
  const campoBuscar = $("pBuscar");
  const campoOrden = $("pOrden");
  if (!grilla) return;

  const estado = { q: "", orden: "nombre", pagina: 1 };
  let pedidoActual = 0;
  let controlador = null;
  let temporizadorBusqueda = null;

  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const iconos = () => window.GabIcons?.scan?.();

  /* ---------- Estado <-> dirección de la página ---------- */

  function leerUrl() {
    const parametros = new URL(location.href).searchParams;
    const orden = parametros.get("orden");
    const pagina = parseInt(parametros.get("pagina"), 10);
    estado.q = (parametros.get("q") || "").trim().slice(0, 80);
    estado.orden = ORDENES.includes(orden) ? orden : "nombre";
    estado.pagina = Number.isFinite(pagina) && pagina > 0 ? pagina : 1;
  }

  function escribirUrl() {
    const url = new URL(location.href);
    ["q", "orden", "pagina"].forEach(clave => url.searchParams.delete(clave));
    if (estado.q) url.searchParams.set("q", estado.q);
    if (estado.orden !== "nombre") url.searchParams.set("orden", estado.orden);
    if (estado.pagina > 1) url.searchParams.set("pagina", String(estado.pagina));
    history.replaceState(null, "", url);
  }

  function sincronizarControles() {
    campoBuscar.value = estado.q;
    campoOrden.value = estado.orden;
  }

  /* ---------- Dibujo ---------- */

  const periodo = lugar => !lugar.desde ? "" : lugar.desde === lugar.hasta
    ? String(lugar.desde) : `${lugar.desde}–${lugar.hasta}`;

  function tarjeta(lugar) {
    const href = `lugar.html?l=${encodeURIComponent(lugar.clave)}`;
    const foto = lugar.portada
      ? `<img src="${escapeHTML(imageUrl(lugar.portada))}" alt="" loading="lazy" decoding="async" onerror="this.remove()">`
      : "";
    const fechas = periodo(lugar)
      ? `<li>${iconHTML("calendar-days")}${escapeHTML(periodo(lugar))}</li>` : "";

    return `<a class="p-card" href="${escapeHTML(href)}">
      <span class="p-card-media" aria-hidden="true"><span class="p-card-initials p-card-pin">${iconHTML("map-pin")}</span>${foto}</span>
      <span class="p-card-body">
        <h3>${escapeHTML(lugar.nombre)}</h3>
        <ul class="p-card-meta">
          <li>${iconHTML("images")}${plural(lugar.registros, "registro", "registros")}</li>
          ${fechas}
        </ul>
      </span>
    </a>`;
  }

  function pintarCargando() {
    grilla.setAttribute("aria-busy", "true");
    grilla.innerHTML = Array.from({ length: 8 }, () =>
      `<div class="p-card p-skeleton" aria-hidden="true"><span class="p-card-media"></span><span class="p-card-body"><i></i><i></i></span></div>`
    ).join("");
  }

  function pintarEstado(titulo, texto, boton) {
    grilla.setAttribute("aria-busy", "false");
    grilla.innerHTML = `<div class="p-state">
      <span class="p-state-icon">${iconHTML("map-pin")}</span>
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
    return `${rango} ${datos.total === 1 ? "lugar" : "lugares"}${datos.q ? ` · «${datos.q}»` : ""}`;
  }

  function pintar(datos) {
    estado.pagina = datos.pagina;
    escribirUrl();

    const { lugares: cantidadLugares, registros: cantidadRegistros } = datos.totales;
    $("pStats").textContent = cantidadLugares
      ? `${plural(cantidadLugares, "lugar", "lugares")} · ${plural(cantidadRegistros, "registro asociado", "registros asociados")}`
      : "";

    cuenta.textContent = textoCuenta(datos);

    if (!datos.total) {
      paginasNav.classList.add("p-hide");
      if (estado.q) {
        pintarEstado("No encontramos lugares con ese criterio",
          "Probá con otra palabra del nombre del lugar.",
          { accion: "limpiar", texto: "Quitar la búsqueda" });
      } else {
        pintarEstado("Todavía no hay lugares cargados",
          "Los lugares aparecen acá cuando se indica el lugar representado al cargar un registro.");
      }
      return;
    }

    grilla.setAttribute("aria-busy", "false");
    grilla.innerHTML = datos.lugares.map(tarjeta).join("");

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
      const url = new URL(`${config.backendUrl}/api/lugares`);
      if (estado.q) url.searchParams.set("q", estado.q);
      if (estado.orden !== "nombre") url.searchParams.set("orden", estado.orden);
      url.searchParams.set("pagina", String(estado.pagina));
      url.searchParams.set("limite", String(TAMANIO));

      const respuesta = await fetch(url, { signal: esteControlador.signal });
      if (!respuesta.ok) throw new Error(`El servidor respondió ${respuesta.status}`);
      const datos = await respuesta.json();
      if (id !== pedidoActual) return;          // llegó una búsqueda más nueva
      pintar(datos);
    } catch (error) {
      if (id !== pedidoActual) return;
      paginasNav.classList.add("p-hide");
      pintarEstado("No pudimos cargar los lugares",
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
