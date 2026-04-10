#!/usr/bin/env node

/**
 * fetch.js
 * Fetches real RSS/Atom items from enabled sources in config/default-sources.json.
 * Normalizes all items to a common shape and writes JSON array to stdout.
 *
 * Each item shape: { title, url, summary, sourceName, publishedAt, tags }
 */

const fs = require('fs');
const path = require('path');
const RSSParser = require('rss-parser');

const SOURCES_PATH = path.join(__dirname, '../config/default-sources.json');
const ITEMS_PER_SOURCE = 2;
const SUMMARY_MAX = 250;
const parser = new RSSParser({ timeout: 8000 });

function loadSources() {
  const { sources } = JSON.parse(fs.readFileSync(SOURCES_PATH, 'utf8'));
  return sources.filter(s => s.enabled);
}

// Strip HTML tags and decode common entities
function stripHtml(text) {
  if (!text) return '';
  return text
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#\d+;/g, '').replace(/&\w+;/g, '')
    .replace(/\s+/g, ' ').trim();
}

// Return the first clean sentence or up to SUMMARY_MAX chars
function cleanSummary(raw) {
  const text = stripHtml(raw);
  if (!text) return '';
  // Try to end at a sentence boundary within the limit
  const cut = text.slice(0, SUMMARY_MAX);
  const dot = cut.lastIndexOf('. ');
  if (dot > 60) return cut.slice(0, dot + 1);
  return cut + (text.length > SUMMARY_MAX ? '…' : '');
}

async function fetchSource(source) {
  try {
    const feed = await parser.parseURL(source.url);
    return (feed.items || []).slice(0, ITEMS_PER_SOURCE).map(item => ({
      title: stripHtml(item.title || '').trim() || '(no title)',
      url: item.link || source.url,
      // contentSnippet is rss-parser's plain-text version; fall back to content/summary
      summary: cleanSummary(item.contentSnippet || item.content || item.summary || ''),
      sourceName: source.name,
      publishedAt: item.pubDate || item.isoDate || new Date().toISOString(),
      tags: source.tags,
    }));
  } catch (err) {
    process.stderr.write(`[fetch] SKIP ${source.name}: ${err.message}\n`);
    return [];
  }
}

async function main() {
  const sources = loadSources();
  if (sources.length === 0) {
    process.stderr.write('[fetch] No enabled sources. Edit config/default-sources.json.\n');
    process.stdout.write('[]');
    return;
  }

  const results = await Promise.all(sources.map(fetchSource));
  const items = results.flat();

  // Deduplicate by URL
  const seen = new Set();
  const unique = items.filter(item => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });

  // Sort newest first
  unique.sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));

  if (unique.length === 0) {
    process.stderr.write('[fetch] All sources failed or returned no items.\n');
  }

  process.stdout.write(JSON.stringify(unique));
}

main().catch(err => {
  process.stderr.write(`[fetch] Fatal: ${err.message}\n`);
  process.stdout.write('[]');
  process.exit(0); // non-fatal: let pipeline continue with empty set
});
