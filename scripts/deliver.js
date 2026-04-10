#!/usr/bin/env node

/**
 * deliver.js
 * Reads { text, mode, itemCount, sourceCount } JSON from stdin (output of generate.js).
 * Prints digest to stdout and saves to output/latest-digest.md.
 * Updates state.json with run metadata.
 *
 * TODO: route to push channels (Telegram, email, Slack) based on config.delivery
 */

const fs = require('fs');
const path = require('path');

const STATE_PATH = path.join(__dirname, '../state.json');
const OUTPUT_DIR = path.join(__dirname, '../output');
const OUTPUT_FILE = path.join(OUTPUT_DIR, 'latest-digest.md');

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { raw += chunk; });
process.stdin.on('end', () => {
  let result;
  try {
    result = JSON.parse(raw);
  } catch {
    process.stderr.write('[deliver] Failed to parse input JSON.\n');
    process.exit(1);
  }

  const { text = '', mode = 'unknown', itemCount = 0, sourceCount = 0 } = result;

  // Print to stdout (chat / terminal)
  process.stdout.write(text + '\n');

  // Save to output/latest-digest.md
  if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, text, 'utf8');

  // Update state.json
  fs.writeFileSync(STATE_PATH, JSON.stringify({
    lastRun: new Date().toISOString(),
    itemCount,
    sourceCount,
    modeUsed: mode,
  }, null, 2));

  process.stderr.write(`[deliver] Saved → output/latest-digest.md (mode: ${mode}, items: ${itemCount})\n`);
});
