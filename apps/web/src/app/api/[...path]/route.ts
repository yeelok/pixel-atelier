/**
 * Proxies /api/* to the orchestrator, so the browser talks to one origin and SSE streams
 * pass through unbuffered. The orchestrator URL is server-side config only.
 */
const UPSTREAM = (process.env.ORCHESTRATOR_URL ?? 'http://localhost:4000').replace(/\/$/, '');

export const dynamic = 'force-dynamic';

const FORWARD_REQUEST = ['accept', 'content-type', 'last-event-id'];
// The PM's question pictures carry their own CSP (ADR-0011).
const FORWARD_RESPONSE = [
  'content-type',
  'cache-control',
  'content-security-policy',
  'x-content-type-options',
];

async function proxy(
  req: Request,
  ctx: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await ctx.params;
  const search = new URL(req.url).search;
  const target = `${UPSTREAM}/api/${path.map(encodeURIComponent).join('/')}${search}`;

  const headers = new Headers();
  for (const h of FORWARD_REQUEST) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      signal: req.signal,
      cache: 'no-store',
      ...(hasBody && { body: await req.text() }),
    });
  } catch {
    return Response.json({ error: 'The orchestrator is not reachable.' }, { status: 502 });
  }

  const out = new Headers();
  for (const h of FORWARD_RESPONSE) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  if (out.get('content-type')?.startsWith('text/event-stream')) {
    out.set('cache-control', 'no-cache, no-transform');
    out.set('x-accel-buffering', 'no');
  }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export { proxy as DELETE, proxy as GET, proxy as POST, proxy as PUT };
