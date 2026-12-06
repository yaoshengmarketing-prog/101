const upstream = 'https://local-global.flashscore.ninja/2/x/feed/';
const list = /^\/football\/list\/(-1|0|1)$/;
const match = /^\/football\/match\/([A-Za-z0-9]{8})$/;

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const origins = (env.ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim());
    const headers = new Headers({ 'Vary':'Origin', 'Cache-Control':'no-store' });
    if (!origin || !origins.includes(origin)) return new Response(null,{ status:403,headers });
    headers.set('Access-Control-Allow-Origin',origin);

    const url = new URL(request.url);
    const listRoute = url.pathname.match(list);
    const matchRoute = url.pathname.match(match);
    if (url.search || (!listRoute && !matchRoute)) return new Response(null,{ status:404,headers });
    if (request.method !== 'GET') {
      headers.set('Allow','GET');
      return new Response(null,{ status:405,headers });
    }
    if (!env.FLASHSCORE_FSIGN) return new Response(null,{ status:503,headers });

    const feed = listRoute ? `f_1_${listRoute[1]}_3_en_1` : `dc_1_${matchRoute[1]}`;
    const signal = AbortSignal.timeout(2500);
    try {
      const response = await fetch(upstream + feed,{
        headers:{ 'x-fsign':env.FLASHSCORE_FSIGN },
        redirect:'error',
        signal
      });
      if (!response.ok || !response.body || !/^text\/plain(?:;|$)/i.test(response.headers.get('Content-Type') ?? '')) {
        await response.body?.cancel();
        return new Response(null,{ status:502,headers });
      }
      headers.set('Content-Type','text/plain; charset=utf-8');
      return new Response(response.body,{ headers });
    } catch {
      return new Response(null,{ status:signal.aborted ? 504 : 502,headers });
    }
  }
};
