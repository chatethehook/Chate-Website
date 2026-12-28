/**
 * @file series-heading.js
 * @description Renders a shared heading and filter navigation for series pages, with an optional search box.
 * @module components/series-heading
 */

import { wrapMyanmarScript } from "../utils/text-utils.js";

const SEARCH_ICON = `
  <svg class="series-heading__search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </svg>`;

/** Renders a search form. `search` is { id, label, placeholder, maxLength }. */
function renderSearch({ id, label, placeholder, maxLength = 200 }) {
  return `
    <form class="series-heading__search" role="search">
      <label class="visually-hidden" for="${id}">${label}</label>
      <input
        id="${id}"
        class="series-heading__search-input"
        type="search"
        name="q"
        placeholder="${placeholder}"
        maxlength="${maxLength}"
        autocomplete="off"
        enterkeyhint="search"
      />
      <button class="series-heading__search-button" type="submit" aria-label="${label}">
        ${SEARCH_ICON}
      </button>
    </form>`;
}

export function renderSeriesHeading({
  titleMain,
  titleAccent,
  filters,
  search = null,
}) {
  const filterButtons = filters
    .map(
      ({ key, label, lang }) => `
        <button id="${key}-button" class="selector" type="button">
          <span class="fw-bold"${lang ? ` lang="${lang}"` : ""}>${wrapMyanmarScript(label)}</span>
        </button>
      `,
    )
    .join("");

  return `
    <section class="series-heading">
      <h1 class="series-heading__title">
        ${wrapMyanmarScript(titleMain)}
        <span class="series-heading__highlight">${wrapMyanmarScript(titleAccent)}</span>
      </h1>
      <nav class="series-heading__filters" aria-label="Series category filter">
        ${filterButtons}
      </nav>
      ${search ? renderSearch(search) : ""}
    </section>`;
}
