import { config } from "./config.js";

export const state = (() => {
  "use strict";

  const { min, max } = config.dates;
  const state = Object.seal({
    query: "", category: "all", from: min, to: max,
    dateActive: false
  });


  return state;
})();
