#!/usr/bin/env node
/**
 * Build the 文字接龍 dictionary from CC-CEDICT.
 *
 *   npm pack cedict-json && tar xzf cedict-json-*.tgz
 *   node scripts/build-wordchain-dict.mjs package/cedict.json
 *
 * Writes (Traditional Chinese only — the game's input is Traditional):
 *   public/wordchain/words.txt   one 2–4 character word per line (machine-judged as real words)
 *   public/wordchain/pinyin.txt  "字 xin1 xing2" per line (readings, for 同音接龍)
 *
 * Data: CC-CEDICT, https://cc-cedict.org/ — licensed CC BY-SA 4.0
 * (https://creativecommons.org/licenses/by-sa/4.0/). The generated lists are a
 * derivative and carry the same license; see public/wordchain/LICENSE.md.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const source = process.argv[2];
if (!source) {
  console.error("usage: node scripts/build-wordchain-dict.mjs path/to/cedict.json");
  process.exit(1);
}

const CJK_CHAR = /^[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]$/u;
const CJK_WORD = /^[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]{2,4}$/u;

/**
 * Common Taiwanese words CC-CEDICT does not list. Anything else missing still
 * goes to a quick table vote in game, so this only needs the obvious ones.
 */
const SUPPLEMENT = ["滷肉飯", "雞排", "鹹酥雞", "珍珠", "手搖飲", "豆花", "蚵仔煎", "臭豆腐", "刈包", "肉圓"];

const entries = JSON.parse(readFileSync(source, "utf8"));
const words = new Set(SUPPLEMENT);
/** char -> Set of numbered pinyin syllables, e.g. 心 -> { "xin1" } */
const readings = new Map();

const syllable = (raw) =>
  raw
    .toLowerCase()
    .replace(/u:/g, "v")
    .replace(/[^a-zv0-5]/g, "");

for (const entry of entries) {
  const word = String(entry.traditional ?? "");
  const pinyin = String(entry.pinyin ?? "").trim().split(/\s+/);
  if (CJK_WORD.test(word)) words.add(word);
  // Collect per-character readings from every entry whose syllables line up.
  const chars = [...word];
  if (chars.length !== pinyin.length) continue;
  chars.forEach((char, i) => {
    if (!CJK_CHAR.test(char)) return;
    const s = syllable(pinyin[i]);
    if (!/^[a-zv]+[1-5]$/.test(s)) return;
    // A neutral tone inside a word (東西 dong1 xi5) is not the character's own reading.
    if (s.endsWith("5") && chars.length > 1) return;
    if (!readings.has(char)) readings.set(char, new Set());
    readings.get(char).add(s);
  });
}

const out = path.resolve("public/wordchain");
mkdirSync(out, { recursive: true });
const wordList = [...words].sort();
writeFileSync(path.join(out, "words.txt"), wordList.join("\n") + "\n");
const pinyinList = [...readings.entries()]
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  .map(([char, set]) => `${char} ${[...set].sort().join(" ")}`);
writeFileSync(path.join(out, "pinyin.txt"), pinyinList.join("\n") + "\n");
console.log(`words: ${wordList.length}, characters with readings: ${pinyinList.length}`);
