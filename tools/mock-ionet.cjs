// A pretend io.net, for the tests. Usage: node mock-ionet.cjs — listens on 9180; start the gateway with IONET_URL=http://127.0.0.1:9180.
// GET /seen lists the calls it got; /twist?to=down makes it fail, /reset puts everything back. A name with "taken" is taken.
const http = require('http');
const KEY = 'ionet_test_only', IN = '/v1/io-cloud/caas';
const at = (hours) => new Date(Date.UTC(2026, 11, 28, 12) - hours * 3600e3).toISOString().slice(0, 19);
const fresh = () => [
  ['d-run-1', 'llama-chat', 'running', 2, 'RTX 4090', 25, 4215, 2], ['d-ask-2', 'whisper', 'deployment requested', 1, 'RTX A6000', 0, 60, 5],
  ['d-bad-3', 'sdxl', 'failed', 4, 'H100', 10, 0, 30], ['d-end-4', 'old-model', 'completed', 1, 'L40S', 100, 0, 200], ['d-bye-5', 'gone', 'Termination Requested', 8, 'A100', 50, 45, 300], ['d-off-6', 'smoke', 'destroyed', 1, 'RTX 4090', 100, 0, 400],
].map(([id, name, status, hardware_quantity, hardware_name, completed_percent, compute_minutes_remaining, hours]) => ({ id, name, status, completed_percent, hardware_quantity, brand_name: 'NVIDIA', hardware_name, served: '', remaining: '', compute_minutes_served: 60, compute_minutes_remaining, created_at: at(hours) }));
let rigs = fresh(), seen = [], twist = '', count = 0;
const hardware = [[12, 'RTX 4090', 'NVIDIA', 8, 31], [15, 'H100', 'NVIDIA', 4, 0], [18, '', '', 2, 3]].map(([hardware_id, hardware_name, brand_name, max_gpus_per_container, available]) => ({ hardware_id, hardware_name, brand_name, max_gpus_per_container, available }));
const detail = (d) => ({ id: d.id, status: d.status, created_at: d.created_at, started_at: null, amount_paid: 12.5, completed_percent: d.completed_percent, total_gpus: d.hardware_quantity, gpus_per_container: 1, total_containers: 2, hardware_name: d.hardware_name, hardware_id: d.id === 'd-bad-3' ? 0 : 12, locations: [{ id: 3, iso2: 'US', name: 'United States' }, { id: 7, iso2: 'DE', name: 'Germany' }], brand_name: d.brand_name, compute_minutes_served: 60, compute_minutes_remaining: d.compute_minutes_remaining, container_config: { entrypoint: ['bash', '-lc'], env_variables: { MODE: 'fast', N: 3 }, traffic_port: 11434, image_url: 'ollama/ollama:latest' } });
const boxes = (d) => d.status === 'running' ? ['a', 'b'].map((x, i) => ({ device_id: `dev-${x}`, container_id: `box-${x}`, hardware: d.hardware_name, brand_name: 'NVIDIA', created_at: d.created_at, uptime_percent: 99, gpus_per_container: 1, status: i ? 'Pending' : 'Running', container_events: [{ time: '2026-12-28T10:00:00.123456', message: 'started' }], public_url: i ? '' : 'https://box-a.example.com' })) : [];
http.createServer((req, res) => {
  let body = '';
  req.on('data', (x) => { body += x; }).on('end', () => {
    const url = new URL(req.url, 'http://x'), q = Object.fromEntries(url.searchParams);
    const json = (o, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (url.pathname === '/seen') return json(seen);
    if (url.pathname === '/twist') { twist = q.to || ''; return json({ twist }); }
    if (url.pathname === '/reset') { rigs = fresh(); seen = []; twist = ''; return json({}); }
    const inner = url.pathname.startsWith('/enterprise' + IN), path = url.pathname.replace('/enterprise', '').replace(IN, ''), way = `${req.method} ${path}`;
    const f = body ? JSON.parse(body) : null;
    seen.push({ way, q, body: f, enterprise: inner });
    if (twist === 'down') { res.writeHead(500, { 'content-type': 'text/plain' }); return res.end('oops'); }
    if (req.headers['x-api-key'] !== KEY) return json({ detail: 'Invalid API key' }, 401);
    if (inner === (path === '/locations' || path.includes('/log/'))) return json({ detail: 'wrong place' }, 404);
    if (way === 'GET /hardware/max-gpus-per-container') return json({ data: { hardware, total: 0 } });
    if (way === 'GET /locations') return json({ data: { locations: [{ id: 3, name: 'United States', iso2: 'us', available: 5 }, { id: 7, name: 'Germany', iso2: 'de', available: null }] } });
    if (way === 'GET /available-replicas') return json({ data: [{ id: 3, iso2: 'US', name: 'United States', available_replicas: 5 }, { id: 7, iso2: 'DE', name: 'Germany', available_replicas: 2 }] });
    if (way === 'GET /price') { const c = q.replica_count * q.hardware_qty * q.duration_hours * 0.5; return json({ data: { total_cost_usdc: c + 0.25, ionet_fee: 0.25, currency_conversion_fee: 0 } }); }
    if (way === 'GET /clusters/check_cluster_name_availability') return json(!q.cluster_name.includes('taken'));
    if (way === 'GET /deployments') {
      const all = rigs.filter((d) => !q.status || d.status.toLowerCase() === q.status).sort((a, b) => b.created_at.localeCompare(a.created_at)), n = Number(q.page_size);
      return json({ data: { deployments: all.slice((q.page - 1) * n, q.page * n), total: all.length, statuses: [] } });
    }
    if (way === 'POST /deploy') { const id = `d-new-${++count}`; rigs.push({ ...rigs[0], id, name: f.resource_private_name, status: 'deployment requested', hardware_quantity: f.gpus_per_container * f.container_config.replica_count, completed_percent: 0, compute_minutes_remaining: f.duration_hours * 60, created_at: new Date().toISOString().slice(0, 19) }); return json({ status: 'ok', deployment_id: id }); }
    const [, kind, id, part, box] = path.split('/'), d = rigs.find((x) => x.id === decodeURIComponent(id || ''));
    if (!d) return json({ detail: 'Deployment not found' }, 404);
    if (kind === 'clusters') { d.name = f.cluster_name; return json({ status: 'ok', message: 'renamed' }); }
    if (!part && req.method === 'GET') return json({ data: detail(d) });
    if (!part && req.method === 'PATCH') return json({ status: 'ok', deployment_id: d.id });
    if (!part && req.method === 'DELETE') { d.status = 'termination requested'; return json({ status: 'ok', deployment_id: d.id }); }
    if (part === 'extend') { d.compute_minutes_remaining += f.duration_hours * 60; return json({ data: detail(d) }); }
    if (part === 'containers') return json({ data: { total: boxes(d).length, workers: boxes(d) } });
    if (part === 'container') { const b = boxes(d).find((x) => x.container_id === box); return b ? json(b) : json({ detail: 'Container not found' }, 404); }
    if (part === 'log') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(q.stream === 'stderr' ? '' : Array.from({ length: 40 }, (_, i) => `[${box}] line ${i + 1} <b>of ${q.stream || 'all'}</b>`).join('\r\n')); }
    json({ detail: 'not found' }, 404);
  });
}).listen(9180, '127.0.0.1', () => console.log('mock io.net on 9180'));
