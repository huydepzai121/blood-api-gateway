// Deployments at a pretend io.net over the API alone. Usage: node rigs.mjs [http://localhost:3200], with tools/mock-ionet.cjs
// running, the gateway started with IONET_URL=http://127.0.0.1:9180, and the accounts root and alice of pay-flow.cjs.
const base = process.argv[2] || 'http://localhost:3200', mock = 'http://127.0.0.1:9180';
const at = async (path) => (await fetch(mock + path)).json();
const enter = async (username, password) => (await (await fetch(base + '/api/user/login', { method: 'POST', body: JSON.stringify({ username, password }) })).json()).data.access_token;
const root = await enter('root', 'rootpass123'), alice = await enter('alice', 'alicepass1');
const call = async (method, path, body, who = root) => (await fetch(base + '/api' + path, { method, headers: { Authorization: `Bearer ${who}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
const set = async (values) => { for (const [key, value] of Object.entries(values)) { const r = await call('PUT', '/option', { key, value: String(value) }); if (!r.success) throw new Error(`${key}: ${r.message}`); } };
let bad = 0;
const step = async (name, work) => { try { await work(); console.log('ok  ', name); } catch (e) { bad += 1; console.log('FAIL', name, e.message); } };
const same = (a, b, what = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what} ${JSON.stringify(a)} is not ${JSON.stringify(b)}`); };
const last = async () => (await at('/seen')).pop();
const D = '/deployments';
await at('/reset');

await step('off, without a key, and for administrators only', async () => {
  await set({ 'model_deployment.ionet.enabled': 'false', 'model_deployment.ionet.api_key': '' });
  same((await call('GET', `${D}/settings`)).data, { can_connect: false, configured: false, enabled: false, provider: 'io.net' });
  same((await call('GET', `${D}/`)).message, 'io.net model deployment is not enabled or api key missing');
  same((await call('POST', `${D}/settings/test-connection`, {})).message, 'api_key is required');
  same((await call('GET', `${D}/settings`, undefined, alice)).success, false);
  same((await at('/seen')).length, 0);
});
await step('a key is tried before it is saved', async () => {
  same((await call('POST', `${D}/settings/test-connection`, { api_key: 'wrong' })).message, 'Invalid API key');
  same((await call('POST', `${D}/settings/test-connection`, { api_key: 'ionet_test_only' })).data, { hardware_count: 3, total_available: 34 });
  await set({ 'model_deployment.ionet.enabled': 'true', 'model_deployment.ionet.api_key': 'ionet_test_only' });
  same((await call('POST', `${D}/settings/test-connection`, {})).success, true);
  same((await call('GET', '/option/?keys=model_deployment.ionet.api_key')).data[0].value, '');
});
await step('the list, by page, state and name', async () => {
  const r = (await call('GET', `${D}/?p=1&page_size=4`)).data;
  same([r.items.length, r.total, r.page, r.page_size, r.status_counts.all, r.status_counts.running], [4, 6, 1, 4, 6, 1]);
  const d = r.items[0];
  same([d.id, d.container_name, d.status, d.time_remaining, d.hardware_info, d.completed_percent, d.provider], ['d-run-1', 'llama-chat', 'running', '70 hour 15 minutes', 'NVIDIA RTX 4090 x2', 25, 'io.net']);
  same(d.created_at, Date.UTC(2026, 11, 28, 10) / 1000, 'time without a zone');
  same((await call('GET', `${D}/?p=2&page_size=4`)).data.items.map((x) => x.status), ['termination requested', 'destroyed']);
  same((await call('GET', `${D}/?status=deployment%20requested`)).data.items.map((x) => x.id), ['d-ask-2']);
  const s = (await call('GET', `${D}/search?keyword=OLD`)).data;
  same([s.items.map((x) => x.id), s.total], [['d-end-4'], 1]);
});
await step('hardware, places, replicas, prices and names', async () => {
  const h = (await call('GET', `${D}/hardware-types`)).data;
  same([h.total, h.total_available, h.hardware_types[2].name, h.hardware_types[1].available, h.hardware_types[0].available_count], [3, 34, 'Hardware 18', false, 31]);
  same((await call('GET', `${D}/locations`)).data, { locations: [{ id: 3, name: 'United States', iso2: 'US', available: 5 }, { id: 7, name: 'Germany', iso2: 'DE' }], total: 5 });
  same((await call('GET', `${D}/available-replicas?hardware_id=12&gpu_count=2`)).data.replicas[0], { location_id: 3, location_name: 'United States', hardware_id: 12, hardware_name: '', available_count: 5, max_gpus: 2 });
  same((await call('GET', `${D}/available-replicas?hardware_id=x`)).message, 'invalid hardware_id parameter');
  const p = await call('POST', `${D}/price-estimation`, { location_ids: [3, 7], hardware_id: 12, gpus_per_container: 2, duration_hours: 10, replica_count: 2 });
  same(p.data, { estimated_cost: 20.25, currency: 'USDC', price_breakdown: { compute_cost: 20, total_cost: 20.25, hourly_rate: 2.025 }, estimation_valid: true });
  same((await last()).q.location_ids, '[3,7]');
  same((await call('POST', `${D}/price-estimation`, { hardware_id: 12 })).message, 'location_ids is required');
  same([(await call('GET', `${D}/check-name?name=mine`)).data, (await call('GET', `${D}/check-name?name=taken%20one`)).data.available], [{ available: true, name: 'mine' }, false]);
});
const wish = { resource_private_name: 'fresh', duration_hours: 3, gpus_per_container: 2, hardware_id: 12, location_ids: [3], container_config: { replica_count: 2, traffic_port: 8000, env_variables: { A: '1' }, secret_env_variables: { S: 'x' }, entrypoint: ['bash'], args: ['-c'], junk: 1 }, registry_config: { image_url: 'ollama/ollama:latest', registry_username: 'me', registry_secret: 'word' } };
let id;
await step('a deployment is started, looked at, changed, renamed, extended and ended', async () => {
  for (const [change, why] of [[{ location_ids: [] }, 'location_ids is required'], [{ duration_hours: 0 }, 'duration_hours must be at least 1'], [{ registry_config: {} }, 'registry_config.image_url is required']]) same((await call('POST', `${D}/`, { ...wish, ...change })).message, why);
  const r = await call('POST', `${D}/`, wish);
  same([r.success, r.data.message], [true, 'Deployment created successfully'], JSON.stringify(r));
  id = r.data.deployment_id;
  const { junk, ...config } = wish.container_config;
  same(Object.entries((await last()).body.container_config).sort(), Object.entries(config).sort());
  const d = (await call('GET', `${D}/${id}`)).data;
  same([d.id, d.total_gpus, d.locations[1].iso2, d.container_config.env_variables, d.container_config.traffic_port], [id, 4, 'DE', { MODE: 'fast', N: 3 }, 11434]);
  same((await call('PUT', `${D}/${id}`, { image_url: 'x/y:1', traffic_port: 9, command: '' })).data, { deployment_id: id, status: 'ok' });
  same([(await last()).way, (await last()).body], [`PATCH /deployment/${id}`, { traffic_port: 9, image_url: 'x/y:1' }]);
  same((await call('PUT', `${D}/${id}/name`, { name: ' taken ' })).message, 'deployment name is not available, please choose a different name');
  same((await call('PUT', `${D}/${id}/name`, { name: ' better ' })).data, { id, message: 'renamed', name: 'better', status: 'ok' });
  same((await call('POST', `${D}/${id}/extend`, { duration_hours: 2 })).data.time_remaining, '5 hour 0 minutes');
  same((await call('POST', `${D}/${id}/extend`, {})).success, false);
  same((await call('POST', `${D}/${id}/delete`)).data.message, 'Deployment termination requested successfully');
  same((await call('GET', `${D}/search?keyword=better`)).data.items[0].status, 'termination requested');
});
await step('containers and their logs', async () => {
  const r = (await call('GET', `${D}/d-run-1/containers`)).data;
  same([r.total, r.containers[0].container_id, r.containers[1].status, r.containers[0].events], [2, 'box-a', 'pending', [{ message: 'started', time: Date.UTC(2026, 11, 28, 10) / 1000 }]]);
  same((await call('GET', `${D}/d-run-1/containers/box-a`)).data.deployment_id, 'd-run-1');
  same((await call('GET', `${D}/d-run-1/containers/none`)).message, 'failed to get container details: Container not found');
  same((await call('GET', `${D}/d-run-1/logs`)).message, 'container_id parameter is required');
  const l = await call('GET', `${D}/d-run-1/logs?container_id=box-a&stream=stdout&limit=5000`);
  if (!l.data.startsWith('[box-a] line 1 <b>of stdout</b>\r\n')) throw new Error(l.data);
  same((await last()).q, { limit: '1000', stream: 'stdout' });
});
await step('failures say what went wrong', async () => {
  same((await call('GET', `${D}/nothing`)).message, 'failed to get deployment details: Deployment not found');
  await at('/twist?to=down');
  same((await call('GET', `${D}/`)).message, 'failed to list deployments: API request failed with status 500: oops');
  await at('/twist');
});
await step('the audit log keeps the changes, not the secrets', async () => {
  const text = JSON.stringify((await call('GET', '/audit?p=1&page_size=60')).data);
  for (const w of ['deployment.create', 'deployment.update', 'deployment.delete', '/api/deployments/:id/extend']) if (!text.includes(w)) throw new Error(`${w} is missing`);
  if (text.includes('ionet_test_only')) throw new Error('the key is in it');
});
await at('/reset');
console.log(bad ? `${bad} failed` : 'all ok');
process.exit(bad ? 1 : 0);
