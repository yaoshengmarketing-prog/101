import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,rename,unlink} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

// Keep the browser's offline copy exactly identical to Node's canonical JSON.
export const jsText = value => 'window.__PHASE1__=' + JSON.stringify(value).replaceAll('<','\\u003c') + ';\n';
const jsonText = value => JSON.stringify(value,null,2) + '\n';
const validDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const readOptional = async path => readFile(path).catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});
async function writeChanged(path,body,prior) {
  if (prior?.equals(Buffer.from(body))) return;
  await mkdir(dirname(path),{recursive:true});
  const temp = path + '.' + process.pid + '.tmp';
  try {
    await writeFile(temp,body);
    await rename(temp,path);
  } finally {
    await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

// Python's v2 fallback runs after the main Node build. Its status upgrade must
// produce all three representations of the same current day's feed. Refuse a
// stale date, a changed source snapshot or a mismatched archive before writing.
export async function writeV2ScheduleSnapshot(dataDir,{snapshot,expectedDate,expectedSha256}) {
  if (!validDay(expectedDate) || snapshot?.date !== expectedDate) throw new Error('v2 當日日期不符，未寫入');
  const todayFile = join(dataDir,'today.json');
  const dailyFile = join(dataDir,'daily',expectedDate + '.json');
  const jsFile = join(dataDir,'today.js');
  const [oldToday,oldDaily,oldJs] = await Promise.all([todayFile,dailyFile,jsFile].map(readOptional));
  if (!oldToday || createHash('sha256').update(oldToday).digest('hex') !== expectedSha256 ||
      JSON.parse(oldToday).date !== expectedDate) {
    throw new Error('v2 當日來源在同步前已變動，未寫入：' + expectedDate);
  }
  if (oldDaily && JSON.parse(oldDaily).date !== expectedDate) {
    throw new Error('v2 每日封存日期不符，未寫入：' + expectedDate);
  }
  const json = jsonText(snapshot), js = jsText(snapshot);
  await writeChanged(dailyFile,json,oldDaily);
  await writeChanged(jsFile,js,oldJs);
  await writeChanged(todayFile,json,oldToday);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('v2 同步缺少資料目錄');
  await writeV2ScheduleSnapshot(process.argv[2],JSON.parse(readFileSync(0,'utf8')));
}
