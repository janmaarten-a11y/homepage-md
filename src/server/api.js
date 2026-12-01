/**
 * JSON payload builders for the read-only API used by external clients
 * such as browser extensions.
 *
 * These functions are pure so they can be unit tested without starting the
 * HTTP server.
 */

const DEFAULT_FAVICON = '/icons/default.svg';

/**
 * Order pages for navigation: the default page first, then by name.
 *
 * @param {Array<{name: string, slug: string}>} pages
 * @param {string} defaultPage
 */
export function sortPages(pages, defaultPage) {
  return [...pages].sort((a, b) => {
    if (a.slug === defaultPage && b.slug !== defaultPage) return -1;
    if (b.slug === defaultPage && a.slug !== defaultPage) return 1;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Pick the default page: the configured slug when it exists, otherwise
 * the first slug in code-unit order (matching the page directory listing).
 *
 * @param {string[]} slugs
 * @param {string} defaultPage
 * @returns {string|null}
 */
export function resolveDefaultPage(slugs, defaultPage) {
  if (slugs.includes(defaultPage)) return defaultPage;
  return [...slugs].sort()[0] ?? null;
}

/**
 * Build the `GET /api/pages` response body.
 */
export function buildPagesPayload({ pages, defaultPage, themes, authRequired }) {
  const resolvedDefault = resolveDefaultPage(pages.map((p) => p.slug), defaultPage);
  const sorted = sortPages(pages, resolvedDefault);
  return {
    defaultPage: resolvedDefault,
    pages: sorted.map((p) => ({ slug: p.slug, name: p.name })),
    themes,
    authRequired,
  };
}

function mapBookmark(bookmark, faviconUrls) {
  return {
    title: bookmark.title,
    url: bookmark.url,
    description: bookmark.description,
    icon: bookmark.icon,
    tags: bookmark.tags || [],
    favicon: faviconUrls[bookmark.url] || DEFAULT_FAVICON,
  };
}

/**
 * Build the `GET /api/pages/{slug}` response body.
 *
 * Favicon paths stay relative to the server origin; clients resolve them.
 * `iconSvg` holds server-resolved Lucide SVG markup (or null).
 */
export function buildPagePayload(pageData, { slug, faviconUrls = {}, categoryIcons = {}, canEdit }) {
  const tags = new Set();
  const categories = pageData.categories.map((cat) => {
    for (const b of cat.bookmarks) for (const t of b.tags || []) tags.add(t);
    return {
      name: cat.name,
      id: cat.id,
      subtitle: cat.subtitle,
      iconSvg: categoryIcons[cat.id] || null,
      bookmarks: cat.bookmarks.map((b) => mapBookmark(b, faviconUrls)),
      subcategories: cat.subcategories.map((sub) => {
        for (const b of sub.bookmarks) for (const t of b.tags || []) tags.add(t);
        return {
          name: sub.name,
          id: sub.id,
          subtitle: sub.subtitle,
          iconSvg: categoryIcons[sub.id] || null,
          bookmarks: sub.bookmarks.map((b) => mapBookmark(b, faviconUrls)),
        };
      }),
    };
  });

  return {
    slug,
    title: pageData.title || slug,
    welcome: pageData.welcome,
    access: pageData.access,
    canEdit,
    categories,
    tags: [...tags].sort(),
  };
}
