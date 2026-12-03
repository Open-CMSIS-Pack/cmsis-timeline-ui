'use strict';

// The lossless record scanner is shared with the ctrace report compiler.
const fail = (message) => {
  throw new Error(message);
};
/** CSV records retain original newline bytes and their first physical line. */
function csvRecords(raw) {
  const input = raw.replace(/^\uFEFF+/, '');
  const records = [];
  let cells = [],
    field = '',
    state = 'start',
    line = 1,
    start = 1,
    touched = false;
  const finishField = () => {
    cells.push(field);
    field = '';
    state = 'start';
  };
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const newline = ch === '\r' || ch === '\n';
    const ending = ch === '\r' && input[i + 1] === '\n' ? '\r\n' : ch;
    if (state === 'quoted') {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else state = 'closed';
      } else if (newline) {
        field += ending;
        line++;
        if (ending.length === 2) i++;
      } else field += ch;
      continue;
    }
    if (newline) {
      if (touched || cells.length) finishField();
      records.push({ cells, row: start });
      cells = [];
      field = '';
      state = 'start';
      touched = false;
      line++;
      start = line;
      if (ending.length === 2) i++;
      continue;
    }
    touched = true;
    if (ch === ',') {
      finishField();
      continue;
    }
    if (state === 'closed') fail("',' expected after '\"'");
    if (ch === '"' && state === 'start') state = 'quoted';
    else {
      field += ch;
      state = 'unquoted';
    }
  }
  if (state === 'quoted') throw new Error('Unexpected end of quoted CSV field.');
  if (touched || cells.length) {
    finishField();
    records.push({ cells, row: start });
  }
  return records;
}

module.exports = { csvRecords };
