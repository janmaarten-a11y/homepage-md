import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import {
  addBookmark,
  removeBookmark,
  updateBookmark,
  updateBookmarkAndMove,
  addSection,
  renameSection,
  removeSection,
} from '../../src/server/writer.js';
import { parseMarkdown } from '../../src/server/parser.js';

let testDir;
let testFile;

async function setupFile(content) {
  testDir = join(tmpdir(), `homepage-md-test-${randomUUID()}`);
  await mkdir(testDir, { recursive: true });
  testFile = join(testDir, 'test.md');
  await writeFile(testFile, content);
  return testFile;
}

async function readAndParse(filePath) {
  const source = await readFile(filePath, 'utf-8');
  return parseMarkdown(source);
}

const SAMPLE_MD = `# Test Bookmarks

## Streaming

- [Netflix](https://www.netflix.com)
  - description: Family streaming account
- [YouTube](https://www.youtube.com)

### Music

- [Spotify](https://open.spotify.com)
  - description: Family plan
  - icon: https://example.com/spotify.png

## School

- [School Portal](https://school.example.com)
  - description: Grades and attendance
`;

describe('addBookmark', () => {
  it('adds a bookmark to an existing category', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await addBookmark(fp, {
      title: 'Disney+',
      url: 'https://www.disneyplus.com',
      description: 'Kids profile',
      category: 'Streaming',
    });
    const result = await readAndParse(fp);
    const streaming = result.categories[0];
    const titles = streaming.bookmarks.map((b) => b.title);
    assert.ok(titles.includes('Disney+'));
  });

  it('adds a bookmark to an existing subcategory', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await addBookmark(fp, {
      title: 'Bandcamp',
      url: 'https://bandcamp.com',
      category: 'Streaming',
      subcategory: 'Music',
    });
    const result = await readAndParse(fp);
    const music = result.categories[0].subcategories[0];
    const titles = music.bookmarks.map((b) => b.title);
    assert.ok(titles.includes('Bandcamp'));
  });

  it('creates a new category if it does not exist', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await addBookmark(fp, {
      title: 'New Link',
      url: 'https://newlink.com',
      category: 'New Category',
    });
    const result = await readAndParse(fp);
    const names = result.categories.map((c) => c.name);
    assert.ok(names.includes('New Category'));
    const newCat = result.categories.find((c) => c.name === 'New Category');
    assert.equal(newCat.bookmarks[0].title, 'New Link');
  });

  it('creates a new subcategory if it does not exist', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await addBookmark(fp, {
      title: 'Podcast App',
      url: 'https://podcasts.example.com',
      category: 'Streaming',
      subcategory: 'Podcasts',
    });
    const result = await readAndParse(fp);
    const streaming = result.categories[0];
    const subNames = streaming.subcategories.map((s) => s.name);
    assert.ok(subNames.includes('Podcasts'));
  });

  it('preserves description and icon metadata', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await addBookmark(fp, {
      title: 'Custom',
      url: 'https://custom.example.com',
      description: 'A custom bookmark',
      icon: 'https://example.com/icon.png',
      category: 'School',
    });
    const result = await readAndParse(fp);
    const school = result.categories[1];
    const custom = school.bookmarks.find((b) => b.title === 'Custom');
    assert.equal(custom.description, 'A custom bookmark');
    assert.equal(custom.icon, 'https://example.com/icon.png');
  });

  it('preserves existing bookmarks', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await addBookmark(fp, {
      title: 'New',
      url: 'https://new.example.com',
      category: 'Streaming',
    });
    const result = await readAndParse(fp);
    const streaming = result.categories[0];
    assert.ok(streaming.bookmarks.some((b) => b.title === 'Netflix'));
    assert.ok(streaming.bookmarks.some((b) => b.title === 'YouTube'));
  });

  it('preserves the page title', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await addBookmark(fp, {
      title: 'New',
      url: 'https://new.example.com',
      category: 'Streaming',
    });
    const result = await readAndParse(fp);
    assert.equal(result.title, 'Test Bookmarks');
  });
});

describe('removeBookmark', () => {
  it('removes a bookmark by URL', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await removeBookmark(fp, 'https://www.netflix.com');
    const result = await readAndParse(fp);
    const streaming = result.categories[0];
    const urls = streaming.bookmarks.map((b) => b.url);
    assert.ok(!urls.includes('https://www.netflix.com'));
  });

  it('removes the bookmark and its metadata lines', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await removeBookmark(fp, 'https://open.spotify.com');
    const source = await readFile(fp, 'utf-8');
    assert.ok(!source.includes('open.spotify.com'));
    assert.ok(!source.includes('Family plan'));
    assert.ok(!source.includes('spotify.png'));
  });

  it('preserves other bookmarks', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await removeBookmark(fp, 'https://www.netflix.com');
    const result = await readAndParse(fp);
    const streaming = result.categories[0];
    assert.ok(streaming.bookmarks.some((b) => b.title === 'YouTube'));
  });

  it('rejects with status 404 when the bookmark is not found', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await assert.rejects(
      () => removeBookmark(fp, 'https://nonexistent.example.com'),
      { status: 404 }
    );
  });
});

describe('updateBookmark', () => {
  it('updates the title', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await updateBookmark(fp, 'https://www.netflix.com', { title: 'Netflix HD' });
    const result = await readAndParse(fp);
    const netflix = result.categories[0].bookmarks.find((b) => b.url === 'https://www.netflix.com');
    assert.equal(netflix.title, 'Netflix HD');
  });

  it('updates the URL', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await updateBookmark(fp, 'https://www.netflix.com', { url: 'https://netflix.com/browse' });
    const result = await readAndParse(fp);
    const urls = result.categories[0].bookmarks.map((b) => b.url);
    assert.ok(urls.includes('https://netflix.com/browse'));
    assert.ok(!urls.includes('https://www.netflix.com'));
  });

  it('updates the description', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await updateBookmark(fp, 'https://www.netflix.com', { description: 'Updated description' });
    const result = await readAndParse(fp);
    const netflix = result.categories[0].bookmarks.find((b) => b.url === 'https://www.netflix.com');
    assert.equal(netflix.description, 'Updated description');
  });

  it('adds a description where there was none', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await updateBookmark(fp, 'https://www.youtube.com', { description: 'Video site' });
    const result = await readAndParse(fp);
    const youtube = result.categories[0].bookmarks.find((b) => b.url === 'https://www.youtube.com');
    assert.equal(youtube.description, 'Video site');
  });

  it('removes description when set to null', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await updateBookmark(fp, 'https://www.netflix.com', { description: null });
    const result = await readAndParse(fp);
    const netflix = result.categories[0].bookmarks.find((b) => b.url === 'https://www.netflix.com');
    assert.equal(netflix.description, null);
  });

  it('preserves fields not included in updates', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await updateBookmark(fp, 'https://open.spotify.com', { title: 'Spotify Premium' });
    const result = await readAndParse(fp);
    const spotify = result.categories[0].subcategories[0].bookmarks[0];
    assert.equal(spotify.title, 'Spotify Premium');
    assert.equal(spotify.description, 'Family plan');
    assert.equal(spotify.icon, 'https://example.com/spotify.png');
  });

  it('preserves comments between metadata when updating a bookmark', async () => {
    const fp = await setupFile(`# Test

## Links

- [Example](https://example.com)
<!-- description note -->
  - description: Example description

## Other
`);
    await updateBookmark(fp, 'https://example.com', { title: 'Updated' });
    assert.match(
      await readFile(fp, 'utf-8'),
      /- \[Updated\]\(https:\/\/example\.com\)\n<!-- description note -->\n  - description: Example description\n/,
    );
  });

  it('keeps blank lines, comments, and metadata in place when changing fields', async () => {
    const fp = await setupFile(`# Test

## Links

- [Example](https://example.com)

<!-- icon note -->
  - icon: https://example.com/old.png
<!-- tags note -->
  - tags: one
- [Next](https://next.example.com)
`);
    await updateBookmark(fp, 'https://example.com', {
      icon: 'https://example.com/new.png',
      tags: null,
      description: 'Added',
    });
    assert.match(
      await readFile(fp, 'utf-8'),
      /- \[Example\]\(https:\/\/example\.com\)\n\n<!-- icon note -->\n  - icon: https:\/\/example\.com\/new\.png\n  - description: Added\n<!-- tags note -->\n- \[Next\]/,
    );
  });

  it('rejects with status 404 when the bookmark is not found', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await assert.rejects(
      () => updateBookmark(fp, 'https://nonexistent.example.com', { title: 'X' }),
      { status: 404 }
    );
  });

  it('round-trips: parse → update → parse preserves structure', async () => {
    const fp = await setupFile(SAMPLE_MD);
    const before = await readAndParse(fp);
    await updateBookmark(fp, 'https://www.netflix.com', { title: 'Netflix Updated' });
    const after = await readAndParse(fp);

    assert.equal(after.title, before.title);
    assert.equal(after.categories.length, before.categories.length);
    assert.equal(after.categories[0].subcategories.length, before.categories[0].subcategories.length);
  });
});

describe('addBookmark position', () => {
  it('inserts at the given index within a section', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await addBookmark(fp, { title: 'Disney+', url: 'https://www.disneyplus.com', category: 'Streaming', position: 1 });
    const result = await readAndParse(fp);
    assert.deepEqual(result.categories[0].bookmarks.map((b) => b.title), ['Netflix', 'Disney+', 'YouTube']);
    assert.equal(result.categories[0].bookmarks[0].description, 'Family streaming account');
  });

  it('appends when the position is past the end', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await addBookmark(fp, { title: 'Tidal', url: 'https://tidal.com', category: 'Streaming', subcategory: 'Music', position: 5 });
    const result = await readAndParse(fp);
    assert.deepEqual(result.categories[0].subcategories[0].bookmarks.map((b) => b.title), ['Spotify', 'Tidal']);
  });
});

describe('updateBookmarkAndMove', () => {
  it('reorders within a section and keeps metadata with its bookmark', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await updateBookmarkAndMove(fp, 'https://www.youtube.com', {}, { category: 'Streaming', position: 0 });
    const result = await readAndParse(fp);
    const streaming = result.categories[0];
    assert.deepEqual(streaming.bookmarks.map((b) => b.title), ['YouTube', 'Netflix']);
    assert.equal(streaming.bookmarks[1].description, 'Family streaming account');
    assert.equal(streaming.bookmarks[0].description, null);
  });

  it('moves to another section at a position with all metadata', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await updateBookmarkAndMove(fp, 'https://open.spotify.com', {}, { category: 'School', position: 0 });
    const result = await readAndParse(fp);
    assert.equal(result.categories[0].subcategories[0].bookmarks.length, 0);
    const school = result.categories[1].bookmarks;
    assert.deepEqual(school.map((b) => b.title), ['Spotify', 'School Portal']);
    assert.equal(school[0].description, 'Family plan');
    assert.equal(school[0].icon, 'https://example.com/spotify.png');
  });

  it('moves metadata separated from its bookmark by blank lines and comments', async () => {
    const fp = await setupFile(`# Test

## Streaming

- [Documented](https://documented.example.com)

<!-- bookmark metadata -->
  - description: Keep this with the bookmark
<!-- more metadata -->
  - icon: https://example.com/documented.png
  - tags: saved, useful
- [Next](https://next.example.com)

## School
`);
    await updateBookmarkAndMove(fp, 'https://documented.example.com', {}, { category: 'School' });
    const result = await readAndParse(fp);
    const moved = result.categories[1].bookmarks[0];
    assert.equal(moved.title, 'Documented');
    assert.equal(moved.description, 'Keep this with the bookmark');
    assert.equal(moved.icon, 'https://example.com/documented.png');
    assert.deepEqual(moved.tags, ['saved', 'useful']);
    assert.deepEqual(result.categories[0].bookmarks.map((bookmark) => bookmark.title), ['Next']);
  });

  it('updates and moves the original bookmark when its new URL already exists', async () => {
    const fp = await setupFile(`# Test

## Streaming

- [Original](https://original.example.com)

## School

- [Existing](https://existing.example.com)
`);
    await updateBookmarkAndMove(
      fp,
      'https://original.example.com',
      { url: 'https://existing.example.com' },
      { category: 'School' },
    );
    const result = await readAndParse(fp);
    assert.deepEqual(result.categories[0].bookmarks, []);
    assert.deepEqual(
      result.categories[1].bookmarks.map(({ title, url }) => ({ title, url })),
      [
        { title: 'Existing', url: 'https://existing.example.com' },
        { title: 'Original', url: 'https://existing.example.com' },
      ],
    );
  });

  it('appends to a section that does not exist yet', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await updateBookmarkAndMove(fp, 'https://www.netflix.com', {}, { category: 'School', subcategory: 'Fun' });
    const result = await readAndParse(fp);
    assert.deepEqual(result.categories[0].bookmarks.map((b) => b.title), ['YouTube']);
    assert.equal(result.categories[1].subcategories[0].name, 'Fun');
    assert.equal(result.categories[1].subcategories[0].bookmarks[0].title, 'Netflix');
  });

  it('keeps blank lines around headings when moving into an empty section', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await addSection(fp, { name: 'Podcasts', parent: 'Streaming' });
    await updateBookmarkAndMove(fp, 'https://www.youtube.com', {}, { category: 'Streaming', subcategory: 'Podcasts' });
    assert.match(await readFile(fp, 'utf-8'), /### Podcasts\n\n- \[YouTube\]\(https:\/\/www\.youtube\.com\)\n\n## School/);
  });

  it('rejects with status 404 when the bookmark is not found', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await assert.rejects(
      () => updateBookmarkAndMove(fp, 'https://nonexistent.example.com', {}, { category: 'School' }),
      { status: 404 }
    );
  });
});

describe('addSection', () => {
  it('adds an empty category at the end of the file', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await addSection(fp, { name: 'Utilities' });
    const result = await readAndParse(fp);
    const last = result.categories.at(-1);
    assert.equal(last.name, 'Utilities');
    assert.equal(last.bookmarks.length, 0);
    assert.ok((await readFile(fp, 'utf-8')).endsWith('Grades and attendance\n\n## Utilities\n'));
  });

  it('adds a subcategory at the end of its parent', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await addSection(fp, { name: 'Podcasts', parent: 'Streaming' });
    const result = await readAndParse(fp);
    assert.deepEqual(result.categories[0].subcategories.map((s) => s.name), ['Music', 'Podcasts']);
    assert.equal(result.categories[0].subcategories[0].bookmarks.length, 1);
    assert.match(await readFile(fp, 'utf-8'), /spotify\.png\n\n### Podcasts\n\n## School/);
  });

  it('rejects a duplicate name with status 409 and a missing parent with 404', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await assert.rejects(() => addSection(fp, { name: 'School' }), { status: 409 });
    await assert.rejects(() => addSection(fp, { name: 'Music', parent: 'Streaming' }), { status: 409 });
    await assert.rejects(() => addSection(fp, { name: 'X', parent: 'Nope' }), { status: 404 });
  });
});

describe('renameSection', () => {
  it('renames a category and a subcategory without moving bookmarks', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await renameSection(fp, { name: 'Streaming', newName: 'Watch' });
    await renameSection(fp, { name: 'Music', parent: 'Watch', newName: 'Listen' });
    const result = await readAndParse(fp);
    assert.equal(result.categories[0].name, 'Watch');
    assert.equal(result.categories[0].bookmarks.length, 2);
    assert.equal(result.categories[0].subcategories[0].name, 'Listen');
    assert.equal(result.categories[0].subcategories[0].bookmarks[0].title, 'Spotify');
  });

  it('rejects a name used by a sibling with status 409', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await assert.rejects(() => renameSection(fp, { name: 'Streaming', newName: 'School' }), { status: 409 });
  });
});

describe('removeSection', () => {
  it('removes an empty section and its metadata', async () => {
    const fp = await setupFile(SAMPLE_MD.replace('## School', '## Empty\n  - icon: box\n\n## School'));
    await removeSection(fp, { name: 'Empty' });
    assert.equal(await readFile(fp, 'utf-8'), SAMPLE_MD);
  });

  it('removes an empty subcategory', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await updateBookmarkAndMove(fp, 'https://open.spotify.com', {}, { category: 'School' });
    await removeSection(fp, { name: 'Music', parent: 'Streaming' });
    const result = await readAndParse(fp);
    assert.equal(result.categories[0].subcategories.length, 0);
    assert.equal(result.categories[0].bookmarks.length, 2);
  });

  it('rejects sections with bookmarks or subsections with status 409', async () => {
    const fp = await setupFile(SAMPLE_MD);
    await assert.rejects(() => removeSection(fp, { name: 'School' }), { status: 409 });
    await assert.rejects(() => removeSection(fp, { name: 'Music', parent: 'Streaming' }), { status: 409 });
    await assert.rejects(() => removeSection(fp, { name: 'Streaming' }), { status: 409 });
  });
});
