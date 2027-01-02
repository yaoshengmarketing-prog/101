// 只替換指定欄位，保留 Python 寫出的數字格式及其他原始文字。
export function replaceJsonField(original, keys, value) {
  let found = null;
  const ws = i => { while (/\s/.test(original[i] ?? '') && i < original.length) i++; return i; };
  const stringEnd = i => {
    i++;
    while (i < original.length) {
      if (original[i] === '\\') { i += 2; continue; }
      if (original[i] === '"') return i + 1;
      i++;
    }
    throw new Error('JSON 字串未結束');
  };
  function valueEnd(i, depth, active) {
    i = ws(i);
    const begin = i;
    if (original[i] === '"') i = stringEnd(i);
    else if (original[i] === '{') {
      i = ws(i + 1);
      while (original[i] !== '}') {
        const keyStart = i;
        const keyEnd = stringEnd(i);
        const key = JSON.parse(original.slice(keyStart, keyEnd));
        i = ws(keyEnd);
        if (original[i] !== ':') throw new Error('JSON 格式錯誤');
        i = ws(i + 1);
        i = ws(valueEnd(i, depth + 1, active && key === keys[depth]));
        if (original[i] === ',') i = ws(i + 1);
        else if (original[i] !== '}') throw new Error('JSON 格式錯誤');
      }
      i++;
    } else if (original[i] === '[') {
      i = ws(i + 1);
      while (original[i] !== ']') {
        i = ws(valueEnd(i, depth + 1, false));
        if (original[i] === ',') i = ws(i + 1);
        else if (original[i] !== ']') throw new Error('JSON 格式錯誤');
      }
      i++;
    } else {
      while (i < original.length && !/[\s,\]}]/.test(original[i])) i++;
    }
    if (active && depth === keys.length) found = [begin, i];
    return i;
  }
  valueEnd(0, 0, true);
  if (!found) return null;
  const [begin, end] = found;
  const lineStart = original.lastIndexOf('\n', begin - 1) + 1;
  const indent = /^[ ]*/.exec(original.slice(lineStart, begin))[0];
  const replacement = JSON.stringify(value, null, 2).split('\n').map((line, i) => i ? indent + line : line).join('\n');
  return original.slice(0, begin) + replacement + original.slice(end);
}

