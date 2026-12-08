import {createHash} from 'node:crypto';
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export async function readBackfillJson(file) {
  try { return JSON.parse(await readFile(file,'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export async function writeBackfillJson(file,value) {
  const temporary = file + '.' + process.pid + '.tmp';
  await writeFile(temporary,JSON.stringify(value)+'\n');
  await rename(temporary,file);
}

const challenge = /<title[^>]*>[^<]*(?:just a moment|access denied|verify (?:you|that)|captcha|attention required)/i;
const userAgent = 'Yuncai101OddsBackfill/1.0 (+https://github.com/yaoshengmarketing-prog/101)';
export function cachedBackfillRequest(cacheDir,{fetcher = fetch, interval = 1250, wait = delay} = {}) {
  const last = new Map();
  return async (url,type,maxAge = 12*3600000) => {
    const host = new URL(url).hostname;
    const stopFile = join(cacheDir,host+'.blocked.json');
    const blocked = await readBackfillJson(stopFile);
    if (blocked) throw new Error(host+' 已停止，'+blocked.reason);
    const file = join(cacheDir,createHash('sha256').update(url).digest('hex')+'.json');
    const prior = await readBackfillJson(file);
    if (prior && Date.now()-Date.parse(prior.checkedAt) < maxAge) return prior;
    const remaining = (last.get(host) ?? 0) + interval - Date.now();
    if (remaining > 0) await wait(remaining);
    last.set(host,Date.now());
    const headers = {'User-Agent':userAgent, Accept:type};
    if (prior?.etag) headers['If-None-Match'] = prior.etag;
    if (prior?.modified) headers['If-Modified-Since'] = prior.modified;
    const response = await fetcher(url,{headers,signal:AbortSignal.timeout(15000)});
    const checkedAt = new Date().toISOString();
    if (response.status === 304 && prior) {
      const current = {...prior,checkedAt};
      await writeBackfillJson(file,current);
      return current;
    }
    const body = await response.text();
    if ([401,403,429].includes(response.status) || response.headers.has('cf-mitigated') || challenge.test(body)) {
      const reason = 'HTTP '+response.status+'，來源限制或要求驗證';
      await mkdir(cacheDir,{recursive:true});
      await writeBackfillJson(stopFile,{checkedAt,reason});
      throw new Error(host+' '+reason);
    }
    if (!response.ok) throw new Error(host+' HTTP '+response.status);
    const contentType = response.headers.get('content-type') ?? '';
    if (type !== 'text/html' && contentType.includes('text/html')) throw new Error(host+' 內容格式不符');
    const current = {body,fetchedAt:checkedAt,checkedAt,etag:response.headers.get('etag'),
      modified:response.headers.get('last-modified')};
    await mkdir(cacheDir,{recursive:true});
    await writeBackfillJson(file,current);
    return current;
  };
}
