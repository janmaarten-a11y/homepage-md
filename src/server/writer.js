/**
 * Markdown write-back for HomepageMD.
 *
 * Modifies bookmark Markdown files by operating on raw lines.
 * Preserves unrecognized content (comments, notes, blank lines).
 */

import { readFile, writeFile, rename } from 'node:fs/promises';
import { join, dirname } from 'node:path';

const HEADING_RE = /^(#{1,3})\s+(.+)$/;
const BOOKMARK_RE = /^-\s+\[([^\]]+)\]\(([^)]+)\)\s*$/;
const METADATA_RE = /^\s+-\s+(description|icon|tags):\s+(.+)$/;

/**
 * Write file atomically: write to a temp file then rename over the original.
 * Prevents corruption if the process crashes mid-write.
 */
async function atomicWriteFile(filePath, content) {
  const tmpPath = filePath + '.tmp';
  await writeFile(tmpPath, content);
  await rename(tmpPath, filePath);
}

/**
 * Serialize a bookmark and its metadata to Markdown lines.
 */
function bookmarkToLines(bookmark) {
  const lines = [`- [${bookmark.title}](${bookmark.url})`];
  if (bookmark.description) {
    lines.push(`  - description: ${bookmark.description}`);
  }
  if (bookmark.icon) {
    lines.push(`  - icon: ${bookmark.icon}`);
  }
  const tags = Array.isArray(bookmark.tags) ? bookmark.tags.join(', ') : (bookmark.tags || '');
  if (tags) {
    lines.push(`  - tags: ${tags}`);
  }
  return lines;
}

/**
 * Find the line range of a bookmark by URL.
 * Returns { start, end } (inclusive) or null if not found.
 * The range includes the bookmark line and any indented metadata lines that follow.
 */
function findBookmarkRange(lines, url) {
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(BOOKMARK_RE);
    if (match && match[2].trim() === url) {
      let end = i;
      for (let next = i + 1; next < lines.length; next++) {
        if (HEADING_RE.test(lines[next]) || BOOKMARK_RE.test(lines[next])) break;
        if (METADATA_RE.test(lines[next])) end = next;
      }
      return { start: i, end };
    }
  }
  return null;
}

/**
 * Find the line index of a heading by level and name.
 * Returns the line index or -1.
 */
function findHeading(lines, level, name) {
  const prefix = '#'.repeat(level);
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(HEADING_RE);
    if (match && match[1].length === level && match[2].trim() === name) {
      return i;
    }
  }
  return -1;
}

/**
 * Create an error that carries an HTTP status for the API layer.
 */
function writerError(message, status) {
  return Object.assign(new Error(message), { status });
}

/**
 * Find a section heading: `## category`, or `### subcategory` inside that category.
 * Returns the line index or -1.
 */
function findSection(lines, category, subcategory) {
  const categoryIdx = findHeading(lines, 2, category);
  if (categoryIdx === -1 || !subcategory) return categoryIdx;
  for (let i = categoryIdx + 1; i < lines.length; i++) {
    const match = lines[i].match(HEADING_RE);
    if (!match) continue;
    if (match[1].length <= 2) break;
    if (match[1].length === 3 && match[2].trim() === subcategory) return i;
  }
  return -1;
}

/**
 * Line indexes of the bookmarks directly under a heading, up to the next heading.
 */
function bookmarkStarts(lines, headingIdx) {
  const starts = [];
  for (let i = headingIdx + 1; i < lines.length; i++) {
    if (HEADING_RE.test(lines[i])) break;
    if (BOOKMARK_RE.test(lines[i])) starts.push(i);
  }
  return starts;
}

/**
 * Return the line index where a section's content ends (the next heading at
 * the same or a higher level, or the end of the file).
 */
function sectionEnd(lines, headingIdx, level) {
  for (let i = headingIdx + 1; i < lines.length; i++) {
    const match = lines[i].match(HEADING_RE);
    if (match && match[1].length <= level) return i;
  }
  return lines.length;
}

/**
 * Move an index back over blank lines, staying after `floor`.
 */
function skipTrailingBlanks(lines, index, floor) {
  while (index - 1 > floor && lines[index - 1].trim() === '') index--;
  return index;
}

/**
 * Find where a bookmark goes in a section, creating the category or
 * subcategory heading when it doesn't exist. Without a position (or past the
 * end of the section), the bookmark goes after the section's last bookmark,
 * before any subsections. Mutates `lines` when it creates headings.
 * Returns the insertion line index.
 */
function resolveInsertion(lines, { category, subcategory, position }) {
  let categoryIdx = findHeading(lines, 2, category);
  if (categoryIdx === -1) {
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
    lines.push('', `## ${category}`, '');
    categoryIdx = lines.length - 2;
  }

  let sectionIdx = categoryIdx;
  if (subcategory) {
    sectionIdx = findSection(lines, category, subcategory);
    if (sectionIdx === -1) {
      const at = skipTrailingBlanks(lines, sectionEnd(lines, categoryIdx, 2), categoryIdx);
      lines.splice(at, 0, '', `### ${subcategory}`);
      sectionIdx = at + 1;
    }
  }

  if (Number.isInteger(position) && position >= 0) {
    const starts = bookmarkStarts(lines, sectionIdx);
    if (position < starts.length) return starts[position];
  }

  return skipTrailingBlanks(lines, sectionEnd(lines, sectionIdx, 3), sectionIdx);
}

/**
 * Insert bookmark lines, keeping a blank line between them and any adjacent heading.
 */
function insertBlock(lines, at, block) {
  const padded = [...block];
  if (at > 0 && HEADING_RE.test(lines[at - 1])) padded.unshift('');
  if (at < lines.length && HEADING_RE.test(lines[at])) padded.push('');
  lines.splice(at, 0, ...padded);
}

function getUpdatedBookmarkLines(lines, range, updates) {
  const bookmarkMatch = lines[range.start].match(BOOKMARK_RE);
  const current = {
    title: bookmarkMatch[1].trim(),
    url: bookmarkMatch[2].trim(),
    description: null,
    icon: null,
    tags: null,
  };

  for (let i = range.start + 1; i <= range.end; i++) {
    const metaMatch = lines[i].match(METADATA_RE);
    if (metaMatch) current[metaMatch[1]] = metaMatch[2].trim();
  }

  const updated = {
    title: updates.title ?? current.title,
    url: updates.url ?? current.url,
    description: updates.description !== undefined ? updates.description : current.description,
    icon: updates.icon !== undefined ? updates.icon : current.icon,
    tags: updates.tags !== undefined ? updates.tags : current.tags,
  };

  const preserved = lines
    .slice(range.start + 1, range.end + 1)
    .filter((line) => !METADATA_RE.test(line));
  return [...bookmarkToLines(updated), ...preserved];
}

function moveBookmarkRange(lines, range, target) {
  const moved = lines.splice(range.start, range.end - range.start + 1);
  if (lines[range.start - 1]?.trim() === '' && lines[range.start]?.trim() === '') {
    lines.splice(range.start, 1);
  }
  const insertAt = resolveInsertion(lines, target);
  insertBlock(lines, insertAt, moved);
}

/**
 * Add a bookmark to a Markdown file under the specified category and subcategory.
 * Creates the category/subcategory heading if it doesn't exist.
 *
 * @param {string} filePath - Absolute path to the .md file
 * @param {object} bookmark - { title, url, description?, icon?, category, subcategory?, position? }
 *   `position` is the 0-based index among the section's bookmarks; omit it to append.
 */
export async function addBookmark(filePath, bookmark) {
  const source = await readFile(filePath, 'utf-8');
  const lines = source.split('\n');

  const insertAt = resolveInsertion(lines, bookmark);
  insertBlock(lines, insertAt, bookmarkToLines(bookmark));

  await atomicWriteFile(filePath, lines.join('\n'));
}

/**
 * Remove a bookmark from a Markdown file by URL.
 *
 * @param {string} filePath - Absolute path to the .md file
 * @param {string} url - The bookmark URL to remove
 */
export async function removeBookmark(filePath, url) {
  const source = await readFile(filePath, 'utf-8');
  const lines = source.split('\n');
  const range = findBookmarkRange(lines, url);

  if (!range) {
    throw new Error(`Bookmark not found: ${url}`);
  }

  lines.splice(range.start, range.end - range.start + 1);
  await atomicWriteFile(filePath, lines.join('\n'));
}

/**
 * Update a bookmark's properties in a Markdown file.
 * Only the provided fields in `updates` are changed.
 *
 * @param {string} filePath - Absolute path to the .md file
 * @param {string} url - The current bookmark URL (used as identifier)
 * @param {object} updates - { title?, url?, description?, icon? }
 */
export async function updateBookmark(filePath, url, updates) {
  const source = await readFile(filePath, 'utf-8');
  const lines = source.split('\n');
  const range = findBookmarkRange(lines, url);

  if (!range) {
    throw new Error(`Bookmark not found: ${url}`);
  }

  const newLines = getUpdatedBookmarkLines(lines, range, updates);
  lines.splice(range.start, range.end - range.start + 1, ...newLines);

  await atomicWriteFile(filePath, lines.join('\n'));
}

/**
 * Update and move a bookmark in one write, identifying it by its original URL.
 *
 * @param {string} filePath - Absolute path to the .md file
 * @param {string} url - The current bookmark URL (used as identifier)
 * @param {object} updates - Bookmark fields to update
 * @param {object} target - { category, subcategory?, position? }
 */
export async function updateBookmarkAndMove(filePath, url, updates, target) {
  const source = await readFile(filePath, 'utf-8');
  const lines = source.split('\n');
  const range = findBookmarkRange(lines, url);

  if (!range) {
    throw writerError(`Bookmark not found: ${url}`, 404);
  }

  const hasUpdates = Object.values(updates).some((value) => value !== undefined);
  if (hasUpdates) {
    const updatedLines = getUpdatedBookmarkLines(lines, range, updates);
    lines.splice(range.start, range.end - range.start + 1, ...updatedLines);
    range.end = range.start + updatedLines.length - 1;
  }

  moveBookmarkRange(lines, range, target);
  await atomicWriteFile(filePath, lines.join('\n'));
}

/**
 * Move a bookmark (with its metadata lines) to a section, creating the
 * category or subcategory heading if it doesn't exist.
 *
 * @param {string} filePath - Absolute path to the .md file
 * @param {string} url - The bookmark URL (used as identifier)
 * @param {object} target - { category, subcategory?, position? }
 *   `position` is the final 0-based index among the section's bookmarks; omit it to append.
 */
export async function moveBookmark(filePath, url, target) {
  const source = await readFile(filePath, 'utf-8');
  const lines = source.split('\n');
  const range = findBookmarkRange(lines, url);

  if (!range) {
    throw writerError(`Bookmark not found: ${url}`, 404);
  }

  moveBookmarkRange(lines, range, target);

  await atomicWriteFile(filePath, lines.join('\n'));
}

function requireSectionName(name) {
  if (typeof name !== 'string' || !name.trim()) {
    throw writerError('Section name is required', 400);
  }
  return name.trim();
}

/**
 * Add an empty section: a `##` category at the end of the file, or a `###`
 * subcategory at the end of its parent category.
 *
 * @param {string} filePath - Absolute path to the .md file
 * @param {object} section - { name, parent? }
 */
export async function addSection(filePath, { name, parent }) {
  const sectionName = requireSectionName(name);
  const source = await readFile(filePath, 'utf-8');
  const lines = source.split('\n');

  if (parent) {
    const parentIdx = findHeading(lines, 2, parent);
    if (parentIdx === -1) {
      throw writerError(`Section not found: ${parent}`, 404);
    }
    if (findSection(lines, parent, sectionName) !== -1) {
      throw writerError(`Section already exists: ${sectionName}`, 409);
    }
    let insertAt = sectionEnd(lines, parentIdx, 2);
    while (insertAt > parentIdx + 1 && lines[insertAt - 1].trim() === '') {
      insertAt--;
    }
    const block = ['', `### ${sectionName}`];
    if (insertAt < lines.length && lines[insertAt].trim() !== '') block.push('');
    lines.splice(insertAt, 0, ...block);
  } else {
    if (findHeading(lines, 2, sectionName) !== -1) {
      throw writerError(`Section already exists: ${sectionName}`, 409);
    }
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
      lines.pop();
    }
    lines.push('', `## ${sectionName}`, '');
  }

  await atomicWriteFile(filePath, lines.join('\n'));
}

/**
 * Rename a section. Its bookmarks, metadata, and subsections stay in place.
 *
 * @param {string} filePath - Absolute path to the .md file
 * @param {object} section - { name, parent?, newName }
 */
export async function renameSection(filePath, { name, parent, newName }) {
  const targetName = requireSectionName(newName);
  const source = await readFile(filePath, 'utf-8');
  const lines = source.split('\n');

  const idx = parent ? findSection(lines, parent, name) : findHeading(lines, 2, name);
  if (idx === -1) {
    throw writerError(`Section not found: ${name}`, 404);
  }
  if (targetName === name) return;

  const sibling = parent ? findSection(lines, parent, targetName) : findHeading(lines, 2, targetName);
  if (sibling !== -1) {
    throw writerError(`Section already exists: ${targetName}`, 409);
  }

  lines[idx] = `${parent ? '###' : '##'} ${targetName}`;
  await atomicWriteFile(filePath, lines.join('\n'));
}

/**
 * Remove a section. Only sections without bookmarks or subsections can be removed.
 *
 * @param {string} filePath - Absolute path to the .md file
 * @param {object} section - { name, parent? }
 */
export async function removeSection(filePath, { name, parent }) {
  const source = await readFile(filePath, 'utf-8');
  const lines = source.split('\n');

  const level = parent ? 3 : 2;
  const idx = parent ? findSection(lines, parent, name) : findHeading(lines, 2, name);
  if (idx === -1) {
    throw writerError(`Section not found: ${name}`, 404);
  }

  const end = sectionEnd(lines, idx, level);
  const hasContent = lines.slice(idx + 1, end).some((line) => BOOKMARK_RE.test(line) || HEADING_RE.test(line));
  if (hasContent) {
    throw writerError(`Section is not empty: ${name}`, 409);
  }

  lines.splice(idx, end - idx);
  await atomicWriteFile(filePath, lines.join('\n'));
}

/**
 * Update or add the location metadata in a Markdown file.
 * If location is null/empty, removes the existing location line.
 *
 * @param {string} filePath - Absolute path to the .md file
 * @param {string|null} location - The new location value, or null to remove
 */
export async function updateLocation(filePath, location) {
  const source = await readFile(filePath, 'utf-8');
  const lines = source.split('\n');

  const locationRE = /^\s+-\s+location:\s+.+$/;
  const existingIdx = lines.findIndex((line) => locationRE.test(line));

  if (location) {
    const newLine = `  - location: ${location}`;
    if (existingIdx >= 0) {
      lines[existingIdx] = newLine;
    } else {
      // Insert after the title (first H1) or at line 1
      const titleIdx = lines.findIndex((line) => /^#\s+/.test(line));
      const insertAt = titleIdx >= 0 ? titleIdx + 1 : 1;
      lines.splice(insertAt, 0, newLine);
    }
  } else if (existingIdx >= 0) {
    lines.splice(existingIdx, 1);
  }

  await atomicWriteFile(filePath, lines.join('\n'));
}
