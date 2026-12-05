# 文字接龍詞庫 / Word Chain dictionary

`words.txt` and `pinyin.txt` are derived from **CC-CEDICT** (https://cc-cedict.org/,
via the `cedict-json` npm package), © MDBG and the CC-CEDICT contributors, licensed
under **Creative Commons Attribution-ShareAlike 4.0** (https://creativecommons.org/licenses/by-sa/4.0/).

Changes: kept Traditional Chinese headwords of 2–4 CJK characters, added a few common
Taiwanese words, and extracted per-character pinyin readings. These derived lists are
distributed under the same CC BY-SA 4.0 license.

Regenerate with `node scripts/build-wordchain-dict.mjs path/to/cedict.json`.
