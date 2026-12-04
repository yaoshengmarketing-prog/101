// live-data-trigger：Cloudflare Worker，只負責定時檢查、派送 GitHub Actions 和留紀錄。
// 原棒球時段每 15 分鐘派送 live-data；足球在獨立分支檢查開球前 90／30 分鐘。
// 抓賽事資料與 QA 由各自 GitHub Actions 執行，網站發布另由 site-pages 整合；GitHub 原生排程照舊。
//
// 紀錄（D1，binding DB，表 triggers，一次觸發一列）：
//   id＝"cf <排定時間 UTC>"，也放進 run 名稱（live-data cf 2026-09-24T13:15Z），GitHub 那邊看得到是哪一次觸發
//   送出：sent_at、http（GitHub 回應碼；null＝沒有回應）、ms（耗時）、error（逾時／錯誤內容）
//   對應：run_id；之後每次觸發會回頭補查未結束的 run：run_status、conclusion、run_started_at、run_updated_at
//         conclusion＝cancelled 通常是「排隊時被更新的觸發取代」，這是預期行為（只需要最新的一次跑完）
//   判定：run 成功後讀它的步驟紀錄，result＝changed（資料有變動並提交）／unchanged（成功檢查、資料沒變、不提交）／
//         unknown（找不到判定步驟，例如舊版 workflow）；這是該次 run 自己的判定，不是從 manifest 時間推測
// 公開：GET /log 回傳最近 200 列 JSON（不含任何密鑰）。101 的 live-data 會讀它做健康檢查，並隨資料一起存進 repo。
// 密鑰：GH_TOKEN＝站長自建的 fine-grained token（只限 101、Actions 讀寫），設在 Cloudflare Secret，不進 repo。
import { LIVE_LEAGUE_IDS, LEAGUES, PREMATCH_MINUTES } from "../../football/scripts/football-leagues.mjs";

const REPO = "yaoshengmarketing-prog/101", WF = "live-data.yml", API = "https://api.github.com";
const call = (env, path, init = {}) => fetch(API + path, { ...init, signal: AbortSignal.timeout(15000),
  headers: { authorization: `Bearer ${env.GH_TOKEN}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "live-data-trigger" } });
const errText = e => e?.name === "TimeoutError" ? "逾時（15 秒沒有回應）" : String(e?.message || e).slice(0, 300);
const BASEBALL_CRON = "*/15 0-3,13-23 * * *", FOOTBALL_EXTRA_CRON = "*/15 8-12 * * *";
const TAIWAN_OFFSET_MS = 8 * 60 * 60 * 1000;
const WORKFLOW_WAKES = [
  {
    workflow: "nba-post-card.yml",
    from: "11:45",
    through: "15:45",
    inputsByTime: { "15:45": { fallback: "true" } },
  },
  {
    workflow: "nfl-odds.yml",
    times: ["10:00", "16:00", "22:00"],
  },
];
const FOOTBALL_WF = "football-data.yml", FOOTBALL_API = "https://site.api.espn.com/apis/site/v2/sports/soccer";
const footballDay = ms => new Date(ms).toISOString().slice(0, 10).replaceAll("-", "");
export function footballDue(kickoff, scheduledTime) {
  const minutes = (Date.parse(kickoff) - scheduledTime) / 60000;
  if (Math.abs(minutes - PREMATCH_MINUTES[0]) <= 8) return PREMATCH_MINUTES[0];
  if (Math.abs(minutes - PREMATCH_MINUTES[1]) <= 8) return PREMATCH_MINUTES[1];
  return null;
}

// 足球另用一張表；賽程檢查失敗只留紀錄，絕不觸發 football-data 的失敗發布。
export async function checkFootball(env, scheduledTime, fetcher = fetch, leagueIds = LIVE_LEAGUE_IDS) {
  const at = new Date(scheduledTime).toISOString(), days = [footballDay(scheduledTime), footballDay(scheduledTime + 86400000)];
  let fixtures;
  try {
    const checked = await Promise.allSettled(leagueIds.flatMap(league => days.map(async day => {
      if (!LEAGUES[league]) throw new Error(`未知目標聯賽 ${league}`);
      const response = await fetcher(`${FOOTBALL_API}/${league}/scoreboard?dates=${day}`, { signal: AbortSignal.timeout(12000), headers: { accept: "application/json" } });
      if (!response.ok) throw new Error(`ESPN ${league} ${day} HTTP ${response.status}`);
      return { league, board: await response.json() };
    })));
    const boards = checked.filter(row => row.status === 'fulfilled').map(row => row.value);
    const failures = checked.filter(row => row.status === 'rejected').map(row => errText(row.reason));
    if (!boards.length) throw new Error(failures.join('；'));
    if (failures.length) await env.DB.prepare("INSERT OR IGNORE INTO football_triggers (id, kind, scheduled_at, checked_at, error) VALUES (?, 'check_failure', ?, ?, ?)")
      .bind(`check cf ${at.slice(0, 16)}Z`, at, new Date().toISOString(), failures.join('；')).run();
    else await env.DB.prepare("INSERT OR IGNORE INTO football_triggers (id, kind, scheduled_at, checked_at) VALUES (?, 'check_ok', ?, ?)")
      .bind(`check cf ${at.slice(0, 16)}Z`, at, new Date().toISOString()).run();
    fixtures = [...new Map(boards.flatMap(({ league, board }) => (board.events || [])
      .map(game => [`${league}:${game.id}`, { ...game, league }]))).values()];
  } catch (e) {
    await env.DB.prepare("INSERT OR IGNORE INTO football_triggers (id, kind, scheduled_at, checked_at, error) VALUES (?, 'check_failure', ?, ?, ?)")
      .bind(`check cf ${at.slice(0, 16)}Z`, at, new Date().toISOString(), errText(e)).run();
    console.log("football check 失敗：" + errText(e));
    return;
  }
  const due = fixtures.map(game => ({ game, windowMinutes: footballDue(game.date, scheduledTime) })).filter(item => item.windowMinutes);
  if (due.length) {
    // 一次完整重建涵蓋整個賽程；同時開球的多場只派送一次，避免 Actions 互相排隊。
    const { game, windowMinutes } = due[0], matchIds = due.map(item => `${item.game.league}:${item.game.id}`);
    const targetMatches = due.map(item => ({ league: item.game.league, id: String(item.game.id), windowMinutes: item.windowMinutes }));
    const id = `cf ${at.slice(0, 16)}Z ${game.league}/${game.id} ${windowMinutes}`;
    const ins = await env.DB.prepare("INSERT OR IGNORE INTO football_triggers (id, kind, scheduled_at, match_id, match_ids, kickoff_utc, window_minutes, checked_at) VALUES (?, 'dispatch', ?, ?, ?, ?, ?, ?)")
      .bind(id, at, String(game.id), JSON.stringify(matchIds), game.date, windowMinutes, new Date().toISOString()).run();
    if (!ins.meta.changes) return;
    let http = null, error = null, runId = null;
    const sentAt = new Date().toISOString();
    try {
      if (!env.GH_TOKEN) throw new Error("GH_TOKEN 尚未設定");
      const response = await call(env, `/repos/${REPO}/actions/workflows/${FOOTBALL_WF}/dispatches`, { method: "POST",
        body: JSON.stringify({ ref: "main", inputs: { trigger_matches_json: JSON.stringify(targetMatches), trigger_id: id }, return_run_details: true }) });
      http = response.status;
      const body = await response.text();
      if (response.ok) { try { runId = JSON.parse(body).workflow_run_id ?? null; } catch {} }
      else error = body.slice(0, 300);
    } catch (e) { error = errText(e); }
    await env.DB.prepare("UPDATE football_triggers SET sent_at=?, http=?, error=?, run_id=? WHERE id=?")
      .bind(sentAt, http, error, runId, id).run();
  }
}

export async function resolveFootball(env) {
  // 資料產生完成後仍可能等待發布；按最久未回查的列輪轉，避免舊成功批次佔滿每輪名額。
  const { results } = await env.DB.prepare("SELECT id, match_id, match_ids, run_id FROM football_triggers WHERE kind='dispatch' AND http BETWEEN 200 AND 299 AND (conclusion IS NULL OR (conclusion='success' AND public_generated_at IS NULL)) AND scheduled_at > ? ORDER BY COALESCE(checked_at, scheduled_at), scheduled_at, id LIMIT 20")
    .bind(new Date(Date.now() - 86400000).toISOString()).all();
  if (!results.length) return;
  const response = await call(env, `/repos/${REPO}/actions/workflows/${FOOTBALL_WF}/runs?event=workflow_dispatch&per_page=100`);
  if (!response.ok) throw new Error(`football runs HTTP ${response.status}`);
  const runs = (await response.json()).workflow_runs;
  for (const row of results) {
    const checkedAt = new Date().toISOString();
    const run = runs.find(item => row.run_id ? item.id === row.run_id : (item.display_title || "").endsWith(row.id));
    if (!run) {
      await env.DB.prepare("UPDATE football_triggers SET checked_at=? WHERE id=?").bind(checkedAt, row.id).run();
      continue;
    }
    let publicGeneratedAt = null, lineupStatus = null, lineupCheckedAt = null;
    try {
      if (run.status === "completed" && run.conclusion === "success") {
        const base = 'https://yaoshengmarketing-prog.github.io/101/football/data';
        const manifestResponse = await fetch(`${base}/manifest.json?cf=${run.id}`, { cache: "no-store" });
        if (manifestResponse.ok) {
          const manifest = await manifestResponse.json();
          const matchIds = JSON.parse(row.match_ids || JSON.stringify([String(row.match_id)]));
          const qualified = matchIds.map(key => key.includes(':') ? key : `eng.1:${key}`);
          if (String(manifest.runId) === String(run.id) && qualified.every(key => {
            const [league, id] = key.split(':');
            return manifest.leagues?.[league]?.gameIds?.includes(id);
          })) {
            const first = qualified[0], [league, id] = first.split(':');
            const dir = league === 'eng.1' ? base : `${base}/leagues/${league}`;
            const [statusResponse, gameResponse] = await Promise.all([
              fetch(`${dir}/status.json?cf=${run.id}`, { cache: "no-store" }),
              fetch(`${dir}/games/${id}.json?cf=${run.id}`, { cache: "no-store" }),
            ]);
            if (statusResponse.ok && gameResponse.ok) {
              const status = await statusResponse.json(), game = await gameResponse.json();
              if (status.generatedAt === manifest.generatedAt && game.generatedAt === manifest.generatedAt
                && String(game.target?.id) === id && game.target?.league === league) {
                publicGeneratedAt = manifest.generatedAt;
                lineupStatus = game.lineupStatus;
                lineupCheckedAt = game.lineupCheckedAt;
              }
            }
          }
        }
      }
    } catch (error) {
      // 公開檔暫不可讀只代表本次無法確認發布，仍保存已查到的 producer 結果並繼續其他列。
      console.log(`football 公開回查失敗 ${run.id}：${errText(error)}`);
    }
    await env.DB.prepare("UPDATE football_triggers SET run_id=?, run_status=?, conclusion=?, run_started_at=?, run_updated_at=?, public_generated_at=?, lineup_status=?, lineup_checked_at=?, checked_at=? WHERE id=?")
      .bind(run.id, run.status, run.conclusion, run.run_started_at, run.updated_at, publicGeneratedAt, lineupStatus, lineupCheckedAt, checkedAt, row.id).run();
  }
}

async function trigger(env, scheduledTime) {
  const at = new Date(scheduledTime).toISOString(), id = `cf ${at.slice(0, 16)}Z`;
  const ins = await env.DB.prepare("INSERT OR IGNORE INTO triggers (id, scheduled_at) VALUES (?, ?)").bind(id, at).run();
  if (!ins.meta.changes) return; // Cloudflare 對同一時段重送：不重複觸發
  const t0 = Date.now(), sent = new Date().toISOString();
  let http = null, error = null, runId = null;
  try {
    if (!env.GH_TOKEN) throw new Error("GH_TOKEN 尚未設定");
    const r = await call(env, `/repos/${REPO}/actions/workflows/${WF}/dispatches`, { method: "POST",
      body: JSON.stringify({ ref: "main", inputs: { trigger: id }, return_run_details: true }) });
    http = r.status; const body = await r.text();
    if (r.ok) { try { runId = JSON.parse(body).workflow_run_id ?? null; } catch {} } else error = body.slice(0, 300);
  } catch (e) { error = errText(e); }
  await env.DB.prepare("UPDATE triggers SET sent_at=?, http=?, ms=?, error=?, run_id=? WHERE id=?").bind(sent, http, Date.now() - t0, error, runId, id).run();
}

// 回頭補查：24 小時內送出成功、還沒有最終結果的觸發 → 對到 GitHub run（有 run_id 用 id，沒有就用 run 名稱裡的觸發編號）
async function resolve(env) {
  const { results } = await env.DB.prepare("SELECT id, run_id FROM triggers WHERE http BETWEEN 200 AND 299 AND (conclusion IS NULL OR (conclusion = 'success' AND result IS NULL)) AND scheduled_at > ?")
    .bind(new Date(Date.now() - 864e5).toISOString()).all();
  if (!results.length) return;
  const r = await call(env, `/repos/${REPO}/actions/workflows/${WF}/runs?event=workflow_dispatch&per_page=60`);
  if (!r.ok) throw new Error(`runs HTTP ${r.status}`);
  const runs = (await r.json()).workflow_runs, now = new Date().toISOString();
  for (const t of results) {
    const run = runs.find(x => t.run_id ? x.id === t.run_id : (x.display_title || "").endsWith(t.id));
    if (!run) { await env.DB.prepare("UPDATE triggers SET checked_at=? WHERE id=?").bind(now, t.id).run(); continue; }
    let result = null;
    if (run.status === "completed" && run.conclusion === "success") {
      const j = await call(env, `/repos/${REPO}/actions/runs/${run.id}/jobs`);
      if (j.ok) {
        const steps = (await j.json()).jobs.flatMap(x => x.steps || []), ran = p => steps.some(s => s.name.startsWith(p) && s.conclusion === "success");
        result = ran("判定：資料有變動") ? "changed" : ran("判定：資料沒有變動") ? "unchanged" : "unknown";
      }
    }
    await env.DB.prepare("UPDATE triggers SET run_id=?, run_status=?, conclusion=?, run_created_at=?, run_started_at=?, run_updated_at=?, result=?, checked_at=? WHERE id=?")
      .bind(run.id, run.status, run.conclusion, run.created_at, run.run_started_at, run.updated_at, result, now, t.id).run();
  }
}

// 預覽頁與定時叫醒的 workflow 各走獨立 waitUntil，失敗只寫 console。
async function dispatchWorkflow(env, { workflow, inputs, label = workflow }, caller = call) {
  try {
    if (!env.GH_TOKEN) throw new Error("GH_TOKEN 尚未設定");
    const response = await caller(env, `/repos/${REPO}/actions/workflows/${workflow}/dispatches`, {
      method: "POST", body: JSON.stringify({ ref: "main", inputs }),
    });
    if (!response.ok) console.log(`${label} dispatch HTTP ${response.status}：${(await response.text()).slice(0, 200)}`);
    return response.status;
  } catch (e) { console.log(`${label} dispatch 失敗：` + errText(e)); return null; }
}

export function dispatchPreview(env, caller = call) {
  return dispatchWorkflow(env, { workflow: "preview-phase1-data.yml", label: "preview" }, caller);
}

export default {
  async scheduled(event, env, ctx) {
    const isOriginalCron = event.cron === BASEBALL_CRON || event.cron === FOOTBALL_EXTRA_CRON;
    if (isOriginalCron) ctx.waitUntil(dispatchPreview(env));

    const taiwanTime = new Date(event.scheduledTime + TAIWAN_OFFSET_MS).toISOString().slice(11, 16);
    for (const { workflow, from, through, times, inputsByTime } of WORKFLOW_WAKES) {
      if (times ? times.includes(taiwanTime) : from <= taiwanTime && taiwanTime <= through) {
        ctx.waitUntil(dispatchWorkflow(env, { workflow, inputs: inputsByTime?.[taiwanTime] }));
      }
    }

    if (!isOriginalCron) return;
    ctx.waitUntil((async () => {
      if (event.cron === BASEBALL_CRON) {
        try { await resolve(env); } catch (e) { console.log("resolve 失敗：" + errText(e)); } // 原棒球路徑不變
        await trigger(env, event.scheduledTime);
        await env.DB.prepare("DELETE FROM triggers WHERE scheduled_at < ?").bind(new Date(Date.now() - 30 * 864e5).toISOString()).run();
      }
      const hour = new Date(event.scheduledTime).getUTCHours();
      if (hour >= 8 && hour <= 22) {
        try { await resolveFootball(env); } catch (e) { console.log("football resolve 失敗：" + errText(e)); }
        try { await checkFootball(env, event.scheduledTime); } catch (e) { console.log("football check 寫錄失敗：" + errText(e)); }
        await env.DB.prepare("DELETE FROM football_triggers WHERE scheduled_at < ?").bind(new Date(Date.now() - 30 * 864e5).toISOString()).run();
      }
    })());
  },
  async fetch(req, env) {
    const pathname = new URL(req.url).pathname;
    if (pathname === "/football-log") {
      const { results } = await env.DB.prepare("SELECT * FROM football_triggers ORDER BY scheduled_at DESC LIMIT 200").all();
      return Response.json({ now: new Date().toISOString(), triggers: results }, { headers: { "access-control-allow-origin": "*", "cache-control": "no-store" } });
    }
    if (pathname !== "/log") return new Response("live-data-trigger：GET /log 看最近的觸發紀錄\n", { headers: { "content-type": "text/plain; charset=utf-8" } });
    const { results } = await env.DB.prepare("SELECT * FROM triggers ORDER BY scheduled_at DESC LIMIT 200").all();
    return Response.json({ now: new Date().toISOString(), triggers: results }, { headers: { "access-control-allow-origin": "*", "cache-control": "no-store" } });
  },
};
