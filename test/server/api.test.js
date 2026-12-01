import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildPagesPayload, buildPagePayload } from '../../src/server/api.js';

describe('buildPagesPayload', () => {
  const pages = [
    { slug: 'work', name: 'Work' },
    { slug: 'homepage', name: 'Home' },
    { slug: 'admin', name: 'Admin' },
  ];

  it('places the default page first, then sorts by name', () => {
    const result = buildPagesPayload({ pages, defaultPage: 'homepage', themes: ['default'], authRequired: false });
    assert.deepEqual(result.pages.map((p) => p.slug), ['homepage', 'admin', 'work']);
    assert.equal(result.defaultPage, 'homepage');
  });

  it('falls back to the first page when the default page does not exist', () => {
    const result = buildPagesPayload({ pages, defaultPage: 'missing', themes: [], authRequired: true });
    assert.equal(result.defaultPage, 'admin');
    assert.equal(result.authRequired, true);
  });

  it('uses slug order for the fallback default before sorting navigation by name', () => {
    const result = buildPagesPayload({
      pages: [
        { slug: 'zebra', name: 'Alpha' },
        { slug: 'apple', name: 'Zulu' },
      ],
      defaultPage: 'missing',
      themes: [],
      authRequired: false,
    });
    assert.equal(result.defaultPage, 'apple');
    assert.deepEqual(result.pages.map((page) => page.slug), ['apple', 'zebra']);
  });

  it('returns a null default page when there are no pages', () => {
    const result = buildPagesPayload({ pages: [], defaultPage: 'homepage', themes: [], authRequired: false });
    assert.equal(result.defaultPage, null);
  });
});

describe('buildPagePayload', () => {
  const pageData = {
    title: 'Home',
    location: 'Seattle, WA',
    access: null,
    welcome: null,
    categories: [{
      name: 'Media',
      id: 'media',
      icon: 'tv',
      subtitle: 'Streaming',
      bookmarks: [{ title: 'Plex', url: 'https://plex.tv', description: null, icon: null, tags: ['video'] }],
      subcategories: [{
        name: 'Music',
        id: 'media-music',
        icon: null,
        subtitle: null,
        bookmarks: [{ title: 'Navidrome', url: 'https://music.local', description: 'Tunes', icon: null, tags: ['audio', 'video'] }],
      }],
    }],
  };

  it('attaches favicons, falling back to the default icon', () => {
    const result = buildPagePayload(pageData, {
      slug: 'homepage',
      faviconUrls: { 'https://plex.tv': '/favicon-cache/plex.tv.png' },
      canEdit: true,
    });
    assert.equal(result.categories[0].bookmarks[0].favicon, '/favicon-cache/plex.tv.png');
    assert.equal(result.categories[0].subcategories[0].bookmarks[0].favicon, '/icons/default.svg');
  });

  it('attaches resolved section icons and collects unique sorted tags', () => {
    const result = buildPagePayload(pageData, {
      slug: 'homepage',
      categoryIcons: { media: '<svg></svg>' },
      canEdit: false,
    });
    assert.equal(result.categories[0].iconSvg, '<svg></svg>');
    assert.equal(result.categories[0].subcategories[0].iconSvg, null);
    assert.deepEqual(result.tags, ['audio', 'video']);
    assert.equal(result.canEdit, false);
  });

  it('uses the slug when the page has no title', () => {
    const result = buildPagePayload({ ...pageData, title: null }, { slug: 'homepage', canEdit: true });
    assert.equal(result.title, 'homepage');
  });
});
