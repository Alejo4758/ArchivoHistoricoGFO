import { config } from "./config.js";
import { state as sharedState } from "./estado.js";

(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const form = $("archiveSearch");
  const input = $("searchInput");
  const add = $("searchAdd");
  const menu = $("searchMenu");
  const dateFrom = $("dateFrom");
  const dateTo = $("dateTo");
  const dateFromLabel = $("dateFromLabel");
  const dateToLabel = $("dateToLabel");
  const dateSelected = $("dateSelected");
  const dateClear = $("dateClear");

  if (!form || !input || !add || !menu) return;

  const MIN_YEAR = config.dates.min;
  const MAX_YEAR = config.dates.max;
  const placeholders = config.placeholders;
  const state = sharedState;
  const menuIsOpen = () => !menu.classList.contains("hidden");

  function publishFilters() {
    document.dispatchEvent(new CustomEvent("archive:search-state-change", {
      detail: { category: state.category, dateActive: state.dateActive, from: state.from, to: state.to }
    }));
  }

  function publishQuery() {
    state.query = input.value.trim();
    document.dispatchEvent(new CustomEvent("archive:query-change", {
      detail: { query: state.query }
    }));
  }

  function syncCategory() {
    menu.querySelectorAll(".search-option").forEach(option => {
      const active = option.dataset.type === state.category;
      option.classList.toggle("active", active);
      option.setAttribute("aria-pressed", String(active));
      option.querySelector(".option-check")?.classList.toggle("hidden", !active);
    });
    form.dataset.type = state.category;
    input.placeholder = placeholders[state.category] || placeholders.all;
    input.setAttribute("aria-label", input.placeholder);
  }

  function renderDate() {
    const span = MAX_YEAR - MIN_YEAR;
    const left = Math.max(0, Math.min(100, ((state.from - MIN_YEAR) / span) * 100));
    const right = Math.max(left, Math.min(100, ((state.to - MIN_YEAR) / span) * 100));
    dateSelected?.style.setProperty("--date-left", `${left}%`);
    dateSelected?.style.setProperty("--date-right", `${right}%`);
    if (dateFromLabel) dateFromLabel.textContent = state.from;
    if (dateToLabel) dateToLabel.textContent = state.to;
    dateClear?.classList.toggle("hidden", !state.dateActive);
  }

  function openMenu() {
    menu.classList.remove("hidden");
    add.setAttribute("aria-expanded", "true");
  }

  function closeMenu() {
    menu.classList.add("hidden");
    add.setAttribute("aria-expanded", "false");
  }

  add.addEventListener("click", () => menuIsOpen() ? closeMenu() : openMenu());
  document.addEventListener("click", event => {
    if (!event.target.closest("#searchAdd, #searchMenu")) closeMenu();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") closeMenu();
  });

  menu.addEventListener("click", event => {
    const option = event.target.closest(".search-option");
    if (!option) return;
    state.category = option.dataset.type;
    syncCategory();
    publishFilters();
    closeMenu();
  });

  function updateDate(changed) {
    let from = Number(dateFrom.value);
    let to = Number(dateTo.value);
    if (from > to) {
      if (changed === dateFrom) { to = from; dateTo.value = to; }
      else { from = to; dateFrom.value = from; }
    }
    state.from = from;
    state.to = to;
    state.dateActive = true;
    renderDate();
    publishFilters();
  }

  dateFrom.min = dateTo.min = MIN_YEAR;
  dateFrom.max = dateTo.max = MAX_YEAR;
  dateFrom.value = MIN_YEAR;
  dateTo.value = MAX_YEAR;
  dateFrom.addEventListener("input", () => updateDate(dateFrom));
  dateTo.addEventListener("input", () => updateDate(dateTo));

  dateClear?.addEventListener("click", () => {
    state.dateActive = false;
    state.from = MIN_YEAR;
    state.to = MAX_YEAR;
    dateFrom.value = MIN_YEAR;
    dateTo.value = MAX_YEAR;
    renderDate();
    publishFilters();
  });

  input.addEventListener("input", publishQuery);
  form.addEventListener("submit", event => {
    event.preventDefault();
    closeMenu();
    publishQuery();
    document.dispatchEvent(new CustomEvent("archive:preview-request"));
  });

  $("searchSettings")?.addEventListener("click", () => openMenu());

  document.addEventListener("archive:sync-search-controls", () => {
    input.value = state.query;
    dateFrom.value = state.from;
    dateTo.value = state.to;
    syncCategory();
    renderDate();
  });

  document.addEventListener("archive:go-home", closeMenu);
  syncCategory();
  renderDate();
})();
