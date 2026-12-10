import { config } from "./config.js";
import { state as sharedState } from "./estado.js";

(() => {
    "use strict";

    const toggle = document.querySelector(".menu-toggle");
    const navigation = document.querySelector(".main-navigation");
    if (!toggle || !navigation) return;

    const breakpoint = window.matchMedia("(max-width: 960px)");

    const setMenu = open => {
        navigation.classList.toggle("is-open", open);
        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute("aria-label", open ? "Cerrar menú" : "Abrir menú");
    };

    toggle.addEventListener("click", () => {
        setMenu(toggle.getAttribute("aria-expanded") !== "true");
    });

    navigation.addEventListener("click", event => {
        const link = event.target.closest("a");
        if (!link) return;

        navigation.querySelectorAll("a").forEach(item => item.classList.remove("active"));
        link.classList.add("active");
        setMenu(false);
    });

    document.addEventListener("click", event => {
        if (!navigation.contains(event.target) && !toggle.contains(event.target)) setMenu(false);
    });

    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && breakpoint.matches) {
            setMenu(false);
            toggle.focus();
        }
    });

    breakpoint.addEventListener("change", () => setMenu(false));
    setMenu(false);
})();

export const navigationAPI = (() => {
  const state = sharedState;
  const { min, max } = config.dates;
  function sync(view) {
    const url = new URL(location.href);
    ["q", "categoria", "desde", "hasta", "orden", "vista", "pagina"].forEach(k => url.searchParams.delete(k));
    if (view === "preview") {
      url.searchParams.set("q", state.query);
      if (state.category !== "all") url.searchParams.set("categoria", state.category);
      if (state.dateActive) {
        url.searchParams.set("desde", state.from);
        url.searchParams.set("hasta", state.to);
      }
    }
    history.replaceState({ view }, "", url);
  }
  function restore() {
    const params = new URL(location.href).searchParams;
    const query = (params.get("q") || "").trim();
    const category = params.get("categoria");
    const clamp = (value, fallback) => {
      const year = Number(value || fallback);
      return Number.isFinite(year) ? Math.min(max, Math.max(min, Math.round(year))) : fallback;
    };
    const from = clamp(params.get("desde"), min);
    const to = clamp(params.get("hasta"), max);
    Object.assign(state, { query, category: Object.hasOwn(config.categories, category) ? category : "all",
      dateActive: params.has("desde") && params.has("hasta"), from: Math.min(from,to), to: Math.max(from,to) });
    document.dispatchEvent(new CustomEvent("archive:sync-search-controls"));
    if (query.length >= config.minQueryLength) document.dispatchEvent(new CustomEvent("archive:preview-request"));
    else { document.dispatchEvent(new CustomEvent("archive:go-home")); sync("home"); }
  }
  window.addEventListener("popstate", restore);
  queueMicrotask(restore);
  return Object.freeze({ syncPreview: () => sync("preview"), syncHome: () => sync("home") });
})();
