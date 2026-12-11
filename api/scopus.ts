// Vercel Serverless Function (Node.js runtime, AWS IPv4 egress)
// Avoids Cloudflare Worker cross-zone IPv6 (2a06:98c0:3600::103) rejection by Elsevier API.

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Accept',
    },
  });
}

export async function GET(request: Request) {
  const rawKey = process.env.SCOPUS_API_KEY?.trim() || '';
  const apiKey = rawKey.replace(/^["']|["']$/g, '').trim();
  const rawInstToken = process.env.SCOPUS_INSTTOKEN?.trim() || '';
  const instToken = rawInstToken.replace(/^["']|["']$/g, '').trim();

  if (!apiKey) {
    return new Response(
      JSON.stringify({
        error: 'SCOPUS_API_KEY environment variable is not configured.',
      }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }

  try {
    const url = new URL(request.url);
    const searchParams = url.searchParams;

    const query = searchParams.get('query');
    if (!query || typeof query !== 'string' || !query.trim()) {
      return new Response(JSON.stringify({ error: 'Missing required "query" parameter' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (query.length > 2000) {
      return new Response(JSON.stringify({ error: 'Query exceeds maximum allowed length of 2000 characters' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const upstreamUrl = new URL('https://api.elsevier.com/content/search/scopus');
    upstreamUrl.searchParams.set('query', query.trim());

    const countParam = searchParams.get('count');
    const parsedCount = countParam ? parseInt(countParam, 10) : 25;
    upstreamUrl.searchParams.set('count', String(!isNaN(parsedCount) && parsedCount > 0 && parsedCount <= 25 ? parsedCount : 25));

    const startParam = searchParams.get('start');
    const parsedStart = startParam ? parseInt(startParam, 10) : 0;
    upstreamUrl.searchParams.set('start', String(!isNaN(parsedStart) && parsedStart >= 0 && parsedStart <= 5000 ? parsedStart : 0));

    let requestedView = searchParams.get('view')?.toUpperCase();
    if (requestedView !== 'COMPLETE' && requestedView !== 'STANDARD') {
      requestedView = 'STANDARD';
    }
    upstreamUrl.searchParams.set('view', requestedView);

    async function executeUpstreamFetch(targetUrl: string) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      try {
        const headers: Record<string, string> = {
          'X-ELS-APIKey': apiKey,
          'Accept': 'application/json',
          'User-Agent': 'EPIC-Paper/1.0',
        };
        if (instToken) {
          headers['X-ELS-Insttoken'] = instToken;
        }
        return await fetch(targetUrl, {
          method: 'GET',
          headers,
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeoutId);
      }
    }

    let upstreamResponse = await executeUpstreamFetch(upstreamUrl.toString());

    if (!upstreamResponse.ok && requestedView === 'COMPLETE' && (upstreamResponse.status === 401 || upstreamResponse.status === 403 || upstreamResponse.status === 500)) {
      upstreamUrl.searchParams.set('view', 'STANDARD');
      upstreamResponse = await executeUpstreamFetch(upstreamUrl.toString());
    }

    if (!upstreamResponse.ok && upstreamResponse.status >= 500 && upstreamResponse.status <= 504) {
      await new Promise((r) => setTimeout(r, 600));
      upstreamResponse = await executeUpstreamFetch(upstreamUrl.toString());
    }

    if (!upstreamResponse.ok) {
      let safeErrorDetail = `Upstream Scopus API error (${upstreamResponse.status})`;
      try {
        const errJson: any = await upstreamResponse.json();
        const msg =
          errJson?.['service-error']?.status?.statusText ||
          errJson?.['error-response']?.['error-message'] ||
          errJson?.message;
        if (msg && typeof msg === 'string') {
          safeErrorDetail = msg;
        }
      } catch {
        safeErrorDetail = upstreamResponse.statusText || safeErrorDetail;
      }

      return new Response(
        JSON.stringify({
          error: safeErrorDetail,
          status: upstreamResponse.status,
        }),
        {
          status: upstreamResponse.status,
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
          },
        }
      );
    }

    const data = await upstreamResponse.text();
    return new Response(data, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (err: any) {
    const isTimeout = err?.name === 'AbortError';
    const message = isTimeout
      ? 'Scopus API request timed out (15s).'
      : 'Internal error processing Scopus request.';

    return new Response(
      JSON.stringify({
        error: message,
      }),
      {
        status: isTimeout ? 504 : 500,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        },
      }
    );
  }
}
