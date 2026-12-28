/**
 * @file articles.js
 * @description Controller for the Articles page — wires the Blogger API service, the article-card component, category filters, search, token-based pagination, caching, and hash routing.
 * @module pages/articles
 */

import { mountLayout } from "../components/layout.js";
import { hideLoadingOverlay } from "../components/loading-overlay.js";
import { renderSeriesHeading } from "../components/series-heading.js";
import { fetchArticles, searchArticles } from "../services/blogger-api.js";
import {
  renderArticleCards,
  renderArticleCardSkeletons,
} from "../components/article-card.js";
import { resolveActiveKey } from "../utils/hash-routing.js";
import { escapeHtml } from "../utils/article-utils.js";
import { wrapMyanmarScript } from "../utils/text-utils.js";
import { renderArticlePagination } from "../components/article-pagination.js";

const PAGE_SIZE = 12;
const DEFAULT_HASH = "scholarships";

const CACHE_STORAGE_KEY = "articles-page-cache-v2";
const CACHE_TTL = 10 * 60 * 1000;
const MAX_CACHED_PAGES = 10;

const SEARCH_HASH_PREFIX = "search=";
const SEARCH_DEBOUNCE_MS = 400;
const SEARCH_MAX_LENGTH = 200;
/** Each search request returns one batch; stop after this many so a broad query cannot run away. */
const SEARCH_MAX_REQUESTS = 5;

const ARTICLE_FILTERS = [
  { key: "scholarships", label: "Scholarships" },
  { key: "testing-and-curriculum", label: "Testing & Curriculum" },
  { key: "uk", label: "UK" },
  { key: "us", label: "US" },
  { key: "about-chate", label: "About ချိတ်" },
  { key: "all-articles", label: "All Articles" },
];

const ARTICLE_SERIES = {
  scholarships: { label: "Scholarships", heading: "Scholarships" },
  "testing-and-curriculum": {
    label: "Testing & Curriculum",
    heading: "Testing & Curriculum",
  },
  uk: { label: "UK", heading: "UK" },
  us: { label: "US", heading: "US" },
  "about-chate": {
    label: "About ချိတ် - The Hook",
    heading: "About ချိတ် - The Hook",
  },
  "all-articles": { label: null, heading: "Articles" },
};

const VALID_KEYS = new Set(Object.keys(ARTICLE_SERIES));
const stateByKey = new Map();
const searchStateByQuery = new Map();

/** Reads the hash as either `#search=<query>` or a category key. */
function parseRoute() {
  const hash = location.hash.replace("#", "");

  if (hash.startsWith(SEARCH_HASH_PREFIX)) {
    let query = "";

    try {
      query = decodeURIComponent(hash.slice(SEARCH_HASH_PREFIX.length));
    } catch {
      // Malformed escape sequence: treat as no query.
    }

    query = query.trim().slice(0, SEARCH_MAX_LENGTH);
    if (query) return { key: "search", query };
  }

  return { key: resolveActiveKey(VALID_KEYS, DEFAULT_HASH), query: null };
}

function createState() {
  return { createdAt: Date.now(), pages: [{ token: "" }], totalItems: null };
}

/** Keeps only what the article cards need, so memory and cache stay small. */
function slimArticle({ id, title, published, labels, content }) {
  const image = new DOMParser()
    .parseFromString(content || "", "text/html")
    .querySelector("img");
  const src = image?.getAttribute("src");

  return {
    id,
    title,
    published,
    labels,
    content: src ? `<img src="${escapeHtml(src)}">` : "",
  };
}

/** Returns page `index`, creating its placeholder from the previous page's token. */
function getPage(state, index) {
  if (index < 0) return null;
  if (index === 0) return state.pages[0];

  const previous = state.pages[index - 1];

  if (!previous?.nextToken) return null;

  state.pages[index] ??= { token: previous.nextToken };
  return state.pages[index];
}

/**
 * Loads one page. Concurrent calls for the same page share one request.
 * Resolves to the page, or to null when the page turned out to be empty (in which case the previous page becomes the last one).
 */
function loadPage(state, activeKey, index) {
  const page = getPage(state, index);

  if (!page) return Promise.resolve(null);
  if (page.items) return Promise.resolve(page);

  if (!page.request) {
    page.request = fetchArticles({
      maxResults: PAGE_SIZE,
      pageToken: page.token,
      label: ARTICLE_SERIES[activeKey].label,
    })
      .then((response) => {
        const items = (response.items || []).map(slimArticle);

        if (!items.length && index > 0) {
          state.pages.length = index;
          state.pages[index - 1].nextToken = "";
          state.totalItems = index * PAGE_SIZE;
          return null;
        }

        page.items = items;
        page.nextToken = response.nextPageToken || "";

        if (!page.nextToken) {
          state.totalItems = index * PAGE_SIZE + items.length;
        }

        return page;
      })
      .finally(() => {
        page.request = null;
      });
  }

  return page.request;
}

function readCacheStore() {
  try {
    const store = JSON.parse(sessionStorage.getItem(CACHE_STORAGE_KEY));
    return store && typeof store === "object" ? store : {};
  } catch {
    return {};
  }
}

function loadCachedState(activeKey) {
  const entry = readCacheStore()[activeKey];

  if (
    !entry ||
    Date.now() - entry.createdAt > CACHE_TTL ||
    !Array.isArray(entry.pages) ||
    !entry.pages.length ||
    entry.pages.some((page) => page.items && !Array.isArray(page.items))
  ) {
    return null;
  }

  return {
    createdAt: entry.createdAt,
    totalItems: entry.totalItems ?? null,
    pages: entry.pages.map(({ token, items, nextToken }) =>
      items ? { token, items, nextToken } : { token },
    ),
  };
}

function saveCachedState(activeKey, state) {
  const entry = {
    createdAt: state.createdAt,
    totalItems: state.totalItems,
    pages: state.pages
      .slice(0, MAX_CACHED_PAGES)
      .map(({ token, items, nextToken }) =>
        items ? { token, items, nextToken } : { token },
      ),
  };

  const store = {};
  const existing = readCacheStore();

  Object.keys(existing).forEach((key) => {
    if (Date.now() - existing[key]?.createdAt <= CACHE_TTL) {
      store[key] = existing[key];
    }
  });
  store[activeKey] = entry;

  try {
    sessionStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Storage full or unavailable: keep only this category, or give up quietly.
    try {
      sessionStorage.setItem(
        CACHE_STORAGE_KEY,
        JSON.stringify({ [activeKey]: entry }),
      );
    } catch {
      console.warn("Articles cache could not be saved:", error);
    }
  }
}

/**
 * Blogger's search endpoint returns results in its own batch sizes, so all batches are fetched up front and split into pages here.
 * This also gives search an exact result count. Results are kept in memory only.
 */
async function fetchSearchState(query) {
  const items = [];
  const seen = new Set();
  let pageToken = "";

  for (let request = 0; request < SEARCH_MAX_REQUESTS; request += 1) {
    const response = await searchArticles({ query, pageToken });

    (response.items || []).forEach((item) => {
      if (seen.has(item.id)) return;
      seen.add(item.id);
      items.push(slimArticle(item));
    });

    pageToken = response.nextPageToken || "";
    if (!pageToken) break;
  }

  const chunks = [];
  for (let start = 0; start < items.length; start += PAGE_SIZE) {
    chunks.push(items.slice(start, start + PAGE_SIZE));
  }
  if (!chunks.length) chunks.push([]);

  return {
    createdAt: Date.now(),
    totalItems: items.length,
    // A non-empty nextToken only marks "another page exists"; every page is already loaded.
    pages: chunks.map((pageItems, index) => ({
      token: "",
      items: pageItems,
      nextToken: index < chunks.length - 1 ? "local" : "",
    })),
  };
}

/** Concurrent calls for the same query share one request. Failed searches are forgotten so "Try again" refetches. */
function getSearchState(query) {
  const cacheKey = query.toLocaleLowerCase();
  const existing = searchStateByQuery.get(cacheKey);

  if (existing && Date.now() - existing.createdAt <= CACHE_TTL) {
    return existing.promise;
  }

  const promise = fetchSearchState(query).catch((error) => {
    searchStateByQuery.delete(cacheKey);
    throw error;
  });

  searchStateByQuery.set(cacheKey, { createdAt: Date.now(), promise });
  return promise;
}

/** Memory first, then sessionStorage, otherwise a fresh state. Expired states are dropped. */
function getState(activeKey) {
  const existing = stateByKey.get(activeKey);

  if (existing && Date.now() - existing.createdAt <= CACHE_TTL) {
    return existing;
  }

  const state = loadCachedState(activeKey) ?? createState();
  stateByKey.set(activeKey, state);
  return state;
}

async function initArticlesPage() {
  try {
    await mountLayout();
  } catch (err) {
    console.error("Failed to mount layout:", err);
  }

  const articlesPanel = document.getElementById("article-cards");
  const articleHeading = document.getElementById("article-heading");
  const pagination = document.getElementById("article-pagination");

  let currentRoute = { key: DEFAULT_HASH, query: null };
  let lastCategoryKey = DEFAULT_HASH;
  let currentIndex = -1;
  let requestedIndex = 0;
  let navigationId = 0;
  let searchTimer = null;

  // The heading is rendered once so the search box keeps focus while the user types.
  articleHeading.innerHTML = renderSeriesHeading({
    titleMain: "All",
    titleAccent: ARTICLE_SERIES[DEFAULT_HASH].heading,
    filters: ARTICLE_FILTERS,
    search: {
      id: "article-search",
      label: "Search articles",
      placeholder: "Search articles",
      maxLength: SEARCH_MAX_LENGTH,
    },
  });

  const headingTitle = articleHeading.querySelector(".series-heading__title");
  const searchForm = articleHeading.querySelector(".series-heading__search");
  const searchInput = document.getElementById("article-search");

  ARTICLE_FILTERS.forEach(({ key }) => {
    document.getElementById(`${key}-button`)?.addEventListener("click", () => {
      clearTimeout(searchTimer);
      searchInput.value = "";
      location.hash = key;
    });
  });

  function updateHeading(route) {
    if (route.query) {
      headingTitle.innerHTML = `Search results for <span class="series-heading__highlight">“${wrapMyanmarScript(escapeHtml(route.query))}”</span>`;
    } else {
      headingTitle.innerHTML = `All <span class="series-heading__highlight">${wrapMyanmarScript(ARTICLE_SERIES[route.key].heading)}</span>`;
    }

    ARTICLE_FILTERS.forEach(({ key }) => {
      const button = document.getElementById(`${key}-button`);
      const isActive = !route.query && key === route.key;
      button?.classList.toggle("is-active", isActive);
      button?.setAttribute("aria-pressed", String(isActive));
    });

    // Do not overwrite what the user is typing.
    if (document.activeElement !== searchInput) {
      searchInput.value = route.query ?? "";
    }
  }

  function renderPagination(state, activeIndex) {
    const page = state.pages[activeIndex];
    const startItem =
      state.pages
        .slice(0, activeIndex)
        .reduce((total, previous) => total + (previous.items?.length || 0), 0) +
      1;

    pagination.innerHTML = renderArticlePagination({
      activePage: activeIndex,
      hasNextPage: Boolean(page?.nextToken),
      startItem,
      endItem: startItem + (page?.items?.length || 0) - 1,
      totalItems: state.totalItems,
    });
  }

  function renderEmptyState(route) {
    if (route.query) {
      return `<p class="series-state series-state--empty">No articles found for “${wrapMyanmarScript(escapeHtml(route.query))}”. Try a different word, or <button type="button" class="series-state__retry" data-clear-search>browse all articles</button></p>`;
    }

    return `<p class="series-state series-state--empty">No articles here yet.</p>`;
  }

  function scrollToListingTop() {
    const reduceMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    articleHeading.scrollIntoView({
      block: "start",
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }

  async function showPage(route, index, { scroll = false } = {}) {
    const navigation = ++navigationId;

    requestedIndex = index;

    try {
      let state;

      if (route.query) {
        articlesPanel.innerHTML = renderArticleCardSkeletons(PAGE_SIZE);
        pagination.setAttribute("aria-busy", "true");
        state = await getSearchState(route.query);
        if (navigation !== navigationId) return;
      } else {
        state = getState(route.key);
      }

      const page = getPage(state, index);

      if (!page) return;

      if (!page.items) {
        articlesPanel.innerHTML = renderArticleCardSkeletons(PAGE_SIZE);
        pagination.setAttribute("aria-busy", "true");
      }

      const loadedPage = route.query
        ? page
        : await loadPage(state, route.key, index);

      if (navigation !== navigationId) return;

      // The page was empty, so the previous page is the real last page.
      if (!loadedPage) {
        await showPage(route, index - 1, { scroll });
        return;
      }

      currentRoute = route;
      currentIndex = index;
      articlesPanel.innerHTML = loadedPage.items.length
        ? renderArticleCards(loadedPage.items)
        : renderEmptyState(route);
      renderPagination(state, index);

      if (!route.query) saveCachedState(route.key, state);

      if (scroll) scrollToListingTop();
    } catch (error) {
      if (navigation !== navigationId) return;

      console.error("Failed to load articles:", error);
      articlesPanel.innerHTML = `<p class="series-state series-state--error">Articles could not be loaded right now. <button type="button" class="series-state__retry" data-retry>Try again</button></p>`;
    } finally {
      if (navigation === navigationId) {
        pagination.removeAttribute("aria-busy");
        hideLoadingOverlay();
      }
    }
  }

  function updateArticlesPage() {
    const route = parseRoute();

    if (!route.query) lastCategoryKey = route.key;

    currentRoute = route;
    currentIndex = -1;
    pagination.innerHTML = "";

    updateHeading(route);
    showPage(route, 0);
  }

  /** Moves to the search for `value`, or back to the last category when it is empty. */
  function navigateToSearch(value) {
    const query = value.trim().slice(0, SEARCH_MAX_LENGTH);

    if (!query) {
      if (currentRoute.query) location.hash = lastCategoryKey;
      return;
    }

    if (query === currentRoute.query) return;

    const hash = `#${SEARCH_HASH_PREFIX}${encodeURIComponent(query)}`;

    if (currentRoute.query) {
      // Refining a search replaces the history entry instead of adding one per pause in typing.
      history.replaceState(null, "", hash);
      updateArticlesPage();
    } else {
      location.hash = hash;
    }
  }

  searchInput.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(
      () => navigateToSearch(searchInput.value),
      SEARCH_DEBOUNCE_MS,
    );
  });

  searchForm.addEventListener("submit", (event) => {
    event.preventDefault();
    clearTimeout(searchTimer);
    navigateToSearch(searchInput.value);
  });

  // One delegated listener instead of re-binding on every render.
  pagination.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-page]");

    if (!button || button.disabled) return;

    const index = Number(button.dataset.page);

    if (!Number.isInteger(index) || index === currentIndex) return;

    showPage(currentRoute, index, { scroll: true });
  });

  articlesPanel.addEventListener("click", (event) => {
    if (event.target.closest("[data-retry]")) {
      showPage(currentRoute, requestedIndex);
    }

    if (event.target.closest("[data-clear-search]")) {
      searchInput.value = "";
      location.hash = "all-articles";
    }
  });

  window.addEventListener("hashchange", updateArticlesPage);
  updateArticlesPage();
}

initArticlesPage();
