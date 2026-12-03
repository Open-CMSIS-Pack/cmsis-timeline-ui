'use strict';

// Preserve unquoted int64 tokens, including timestamps, while leaving JSON strings untouched.
function parseExact(text) {
  const tokens = /"(?:\\.|[^"\\])*"|(?<![\w.])-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  return JSON.parse(
    text.replace(tokens, (token) =>
      /^-?\d{16,}$/.test(token) && !Number.isSafeInteger(Number(token)) ? JSON.stringify(token) : token,
    ),
  );
}
module.exports = { parseExact };
