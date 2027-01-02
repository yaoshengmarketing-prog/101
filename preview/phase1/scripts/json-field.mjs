const locate=Symbol('locate');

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
  if (value === locate) return found;
  const [begin, end] = found;
  const lineStart = original.lastIndexOf('\n', begin - 1) + 1;
  const indent = /^[ ]*/.exec(original.slice(lineStart, begin))[0];
  const replacement = JSON.stringify(value, null, 2).split('\n').map((line, i) => i ? indent + line : line).join('\n');
  return original.slice(0, begin) + replacement + original.slice(end);
}


// 在既有欄位後方新增、更新或刪除相鄰欄位。
export function setAdjacentJsonField(original, parent, anchor, name, value) {
  const current=replaceJsonField(original,[...parent,name],locate);
  const serialized=JSON.stringify(value);
  if(current){
    if(value!==undefined&&value!==null)return replaceJsonField(original,[...parent,name],value);
    const [begin,end]=current;
    const quoted=JSON.stringify(name);
    const before=original.slice(0,begin);
    const idx=before.lastIndexOf(quoted);
    if(idx<0)return null;
    const comma=before.lastIndexOf(',',idx);
    const after=original.slice(end);
    const trailing=/^\s*,\s*/.exec(after);
    let result;
    const previous=original.slice(0,idx).trimEnd();
    if(previous.endsWith(',')){
      result=previous.slice(0,-1)+after;
    }else if(trailing){
      result=original.slice(0,idx)+after.slice(trailing[0].length);
    }else{
      result=original.slice(0,idx)+after;
    }
    return result;
  }
  if(value===undefined||value===null)return original;
  const at=replaceJsonField(original,[...parent,anchor],locate);
  if(!at)return null;
  const end=at[1];
  // 取得 anchor 鍵所在行的縮排。
  const keyIndex=original.lastIndexOf(JSON.stringify(anchor),at[0]);
  const lineStart=original.lastIndexOf('\n',keyIndex-1)+1;
  const indent=/^[ \t]*/.exec(original.slice(lineStart,keyIndex))[0];
  const multiline=original.slice(0,end).includes('\n');
  const separator=multiline?',\n'+indent:',';
  const text=JSON.stringify(value,null,2).split('\n').map((line,i)=>i?indent+line:line).join('\n');
  return original.slice(0,end)+separator+JSON.stringify(name)+(multiline?': ':':')+text+original.slice(end);
}
