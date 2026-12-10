import { beginQuery } from "./carga.js";
import { config } from "./config.js";
import { utils } from "./utils.js";
import { state as sharedState } from "./estado.js";
import { archive } from "./archivo.js";
import { cardsAPI } from "./tarjetas.js";
import { navigationAPI } from "./navegacion.js";

(() => {
  "use strict";

  const section = document.getElementById("searchPreview");
  const title = document.getElementById("searchPreviewTitle");
  const count = document.getElementById("searchPreviewCount");
  const cards = document.getElementById("searchPreviewCards");
  const empty = document.getElementById("searchPreviewEmpty");
  const allButton = document.getElementById("searchPreviewAll");
  const input = document.getElementById("searchInput");
  const form = document.getElementById("archiveSearch");
  if (!section || !archive || !input || !form) return;

  const PAGE_PREVIEW = config.pagination.preview;
  let timer = null;
  let scrollOnRender = false;
  let requestId = 0;
  let renderedCards = null;
  let finishQuery = () => {};
  let statusTimer;
  const status = document.getElementById("searchPreviewStatus");

  function clearPending() {
    finishQuery();
    clearTimeout(statusTimer);
    status.classList.add("hidden");
    section.removeAttribute("aria-busy");
  }
  
  const state = sharedState;
  const { searchCriteria } = utils;
  const { preview: card } = cardsAPI;
  const criteria = query => searchCriteria(query, state.category, state);

  function hide() {
    ++requestId;
    scrollOnRender = false;
    clearTimeout(timer);
    clearPending();
    section.classList.add("hidden");
    cards.replaceChildren();
    renderedCards = null;
    empty.classList.add("hidden");
  }

  async function render() {
    const query = state.query;
    const id = ++requestId;
    if (query.length < config.minQueryLength) {
      hide();
      if (query.length < config.minQueryLength) navigationAPI.syncHome();
      return;
    }

    clearPending();
    finishQuery = beginQuery();
    section.setAttribute("aria-busy", "true");
    statusTimer = setTimeout(() => {
      if (id !== requestId) return;
      status.textContent = "Consultando el archivo…";
      status.classList.remove("hidden");
      if (section.classList.contains("hidden")) {
        title.textContent = `Resultados para «${query}»`;
        count.textContent = "";
        allButton.classList.add("hidden");
        section.classList.remove("hidden");
      }
    }, 250);
    try {
      const matches = await archive.buscar(criteria(query));
      if (id !== requestId || state.query !== query) return;

      clearPending();
      allButton.classList.remove("hidden");
      title.textContent = `Resultados para «${query}»`;
      count.textContent = `${matches.length} ${matches.length === 1 ? "coincidencia" : "coincidencias"}`;
      const html = matches.slice(0, PAGE_PREVIEW).map(card).join("");
      const cardsChanged = html !== renderedCards;
      if (cardsChanged) {
        cards.innerHTML = html;
        renderedCards = html;
      }
      empty.classList.toggle("hidden", matches.length !== 0);
      section.classList.remove("hidden");
      navigationAPI.syncPreview();
      if (scrollOnRender) { scrollOnRender = false; section.scrollIntoView({behavior:"instant",block:"start"}); allButton.focus({preventScroll:true}); }
      if (cardsChanged) {
        if (window.GabIcons) window.GabIcons.scan();
        else if (window.Iconify) window.Iconify.scan(section);
      }
    } catch (error) {
      if (id !== requestId) return;
      clearPending();
      cards.replaceChildren();
      renderedCards = null;
      empty.classList.add("hidden");
      allButton.classList.add("hidden");
      title.textContent = `Resultados para «${query}»`;
      count.textContent = "";
      status.innerHTML = 'No pudimos consultar el archivo. <button type="button">Reintentar</button>';
      status.querySelector("button").addEventListener("click", () => schedule(0));
      status.classList.remove("hidden");
      section.classList.remove("hidden");
    }
  }

  function schedule(delay = 280) {
    ++requestId;
    clearTimeout(timer);
    clearPending();
    timer = setTimeout(render, delay);
  }

  document.addEventListener("archive:query-change", () => schedule());
  document.addEventListener("archive:search-state-change", () => {
    schedule(100);
  });
  document.addEventListener("archive:preview-request", event => { scrollOnRender = !!event.detail?.scroll; schedule(0); });
  document.addEventListener("archive:go-home", hide);


})();
