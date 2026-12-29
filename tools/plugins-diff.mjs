// Runs the hooks of the built-in task plugins with many inputs in Node and in Blood's own JavaScript, and compares the answers.
// Usage: node tools/plugins-diff.mjs JSRUN, where JSRUN is built with `blood build jsrun.main -o JSRUN`.
import { execFileSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const NOW = 1_700_000_000, b64 = (s, kind = 'base64') => Buffer.from(s).toString(kind);
globalThis.utils = {
  unixNow: () => NOW, base64: (s) => b64(String(s ?? '')), base64URL: (s) => b64(String(s ?? ''), 'base64url'), base64URLDecode: (s) => Buffer.from(s, 'base64url').toString(),
  sha256: (s, how = 'hex') => createHash('sha256').update(s).digest(how), hmacSHA256: (m, k, how = 'hex') => createHmac('sha256', k).update(m).digest(how),
  jwtSignHS256: (claims, key) => { const sorted = Object.fromEntries(Object.entries(claims).sort(([a], [b]) => (a < b ? -1 : 1))); const t = `${b64('{"alg":"HS256","typ":"JWT"}', 'base64url')}.${b64(JSON.stringify(sorted), 'base64url')}`; return `${t}.${createHmac('sha256', key).update(t).digest('base64url')}`; },
  json: { clone: (v) => structuredClone(v) }, hasCapability: () => false,
};
const dir = mkdtempSync(join(tmpdir(), 'plugins-'));
const root = new URL('../plugins/', import.meta.url).pathname;
let bad = 0, all = 0, threw = 0;
for (const key of readdirSync(root)) {
  const source = readFileSync(join(root, key, 'plugin.js'), 'utf8');
  if (source.includes('utils.volcSignV4') && !globalThis.volc) utils.volcSignV4 = () => ({ Authorization: 'skip' });
  const file = join(dir, `${key}.mjs`);
  writeFileSync(file, source);
  const mod = await import(file);
  if (!mod.meta.fetchMode) continue;
  const calls = [], answers = [];
  const run = (path, ...args) => {
    const f = path.split('.').reduce((o, k) => o?.[k], mod);
    if (typeof f !== 'function') return undefined;
    calls.push([path, ...JSON.parse(JSON.stringify(args))]);
    let out;
    try { out = f(...JSON.parse(JSON.stringify(args))); answers.push(JSON.stringify(out) ?? 'undefined'); } catch (e) { answers.push(e instanceof TypeError ? 'error: *' : `error: ${e.message || 'plugin hook failed'}`); return undefined; }
    return out;
  };
  const headers = { 'Content-Type': 'application/json', Accept: '' };
  const models = (mod.meta.models ?? []).slice(0, 60);
  for (const model of models) {
    const drive = (intent, how) => {
      if (!intent || intent.kind !== 'submit') return;
      for (const upstream of ['vendor', 'new_api']) {
        const ctx = { requestBody: intent.requestBody ?? null, requestHeaders: headers, action: intent.action ?? '', model, upstreamModel: model, baseUrl: 'https://api.example.com', apiKey: 'ak|sk', authHeader: 'Bearer ak|sk', upstream: { kind: upstream }, config: {}, channelOther: '', files: how === 'form' ? [{ ref: 'request_file:input_reference', field: 'input_reference', filename: 'a.png', mimeType: 'image/png', size: 9 }] : [], publicTaskId: 'task_abc', originTasks: [] };
        run('resolveAction', ctx); run('validateRequest', ctx);
        run('buildSubmitRequest', ctx); run('extractUsage', ctx);
        for (const body of [{ id: 'up-1', status: 'queued', task_id: 'up-1', code: 0, data: { task_id: 'up-1', task_status: 'submitted' }, output: { task_id: 'up-1', task_status: 'PENDING' }, base_resp: { status_code: 0 }, request_id: 'r1', name: 'operations/up-1', state: 'created' }, { code: 1002, message: 'too many', error: { message: 'bad', code: 'x' } }, {}, { data: [{ url: 'https://x/y.png' }], created: 5, usage: { total_tokens: 7, output_tokens: 9, generated_images: 1 }, model }, 'text']) run('parseSubmitResponse', ctx, { statusCode: 200, headers: {}, body });
      }
      const q = { taskId: 'up-1', publicTaskId: 'task_abc', action: intent.action ?? '', model, upstreamModel: model, baseUrl: 'https://api.example.com', apiKey: 'ak|sk', authHeader: 'Bearer ak|sk', upstream: { kind: 'vendor' }, config: {}, channelOther: '', data: { duration: 5 }, state: null };
      run('buildQueryRequest', q);
      const url = 'https://cdn.example.com/a.mp4';
      for (const body of [{ code: 0, data: { task_id: 'up-1', task_status: 'succeed', task_result: { videos: [{ url, duration: '5' }] }, final_unit_deduction: '3.5', status: 'done', video_url: url } }, { id: 'up-1', status: 'succeeded', content: { video_url: url }, usage: { completion_tokens: 1000, total_tokens: 1100 }, resolution: '720p', duration: 5 }, { id: 'up-1', status: 'completed', video: { url, duration: 6 }, progress: 100, seconds: '8', size: '1280x720' }, { output: { task_status: 'SUCCEEDED', video_url: url, results: [{ url }] }, usage: { video_count: 1, duration: 5, SR: 720 } }, { state: 'success', creations: [{ id: 'c1', url }], credits: 5 }, { status: 'Success', file_id: '9', video_width: 1280, base_resp: { status_code: 0 } }, { done: true, name: 'op', response: { generateVideoResponse: { generatedSamples: [{ video: { uri: url } }] }, videos: [{ gcsUri: 'gs://a/b.mp4', mimeType: 'video/mp4' }] } }, { status: 'failed', error: { message: 'no', code: 'e1' }, base_resp: { status_code: 1026, status_msg: 'unsafe' } }, { status: 'running' }, {}, []]) {
        run('parseTaskResult', q, body, { status: 200, headers: {} });
        run('extractUsageOnComplete', { ...q, data: body, requestBody: intent.requestBody ?? null }, { status: 'SUCCESS', data: body, task_id: 'task_abc' });
        const task = { task_id: 'task_abc', status: 'SUCCESS', progress: '100%', created_at: NOW, updated_at: NOW, data: body, properties: { origin_model_name: model } };
        run('listArtifacts', task); run('buildContentRequest', { ...q, data: body }, { key: 'video', type: 'video' });
        const rc = { protocol: 'openai_video', operation: 'retrieve', model, stream: false, method: 'GET', path: '/', params: {}, query: {}, requestHeaders: headers, body: { kind: 'none' }, artifacts: { video: { key: 'video', type: 'video', url: 'https://gate/x' } } };
        run('protocols.openai_video.render', rc, task); run('protocols.openai_image.render', rc, task); run('protocols.openai_responses.renderFinal', rc, task); run('protocols.openai_responses.renderEvents', rc, task, null);
        for (const r of mod.meta.routes ?? []) if (r.type === 'query') run(`native.${r.render}`, rc, task);
      }
    };
    const url = 'https://img.example.com/a.png';
    const ctx = (protocol, operation, value) => ({ protocol, operation, model, stream: false, method: 'POST', path: '/v1', params: {}, query: {}, requestHeaders: headers, body: { kind: 'json', value } });
    for (const value of [{ model, prompt: 'A cat' }, { model, prompt: '猫😀', seconds: '8', size: '1280x720' }, { model, prompt: 'x', seconds: 10, size: '720x1280', input_reference: { image_url: url }, metadata: { mode: 'pro', resolution: '1080p' } }, { model, prompt: 'x', input_reference: url, seconds: 'abc' }, { model, prompt: '', size: 'big' }, { model, prompt: 'z', duration: 5, resolution: '720p', ratio: '9:16', image: url, images: [url, url], quality: 'high' }]) drive(run('protocols.openai_video.decodeRequest', ctx('openai_video', 'create', value)));
    drive(run('protocols.openai_video.decodeRequest', { ...ctx('openai_video', 'create'), body: { kind: 'multipart', fields: { model: [model], prompt: ['hi'], seconds: ['4'] }, files: [{ ref: 'request_file:input_reference', field: 'input_reference', filename: 'a.png', mimeType: 'image/png', size: 9 }] } }), 'form');
    for (const value of [{ model, prompt: 'A cat', n: 2, size: '1024x1024' }, { model, prompt: 'A', size: 'auto', quality: 'hd', response_format: 'b64_json' }, { model, prompt: 'A', image: [url], n: 0 }]) drive(run('protocols.openai_image.decodeRequest', ctx('openai_image', 'generate', value)));
    for (const value of [{ model, input: 'A cat' }, { model, input: [{ role: 'user', content: [{ type: 'input_text', text: 'Make <b> & "it"' }, { type: 'input_image', image_url: url }] }], size: '16:9', seconds: 5 }, { model, input: [] }]) drive(run('protocols.openai_responses.decodeRequest', ctx('openai_responses', 'create', value)));
    for (const r of mod.meta.routes ?? []) if (r.decode) for (const value of [{ model, model_name: model, prompt: 'p', duration: '5', mode: 'pro', image: url, content: [{ type: 'text', text: 'p --rs 720p --dur 5' }, { type: 'image_url', image_url: { url } }], input: { prompt: 'p', img_url: url }, parameters: { size: '1280*720', duration: 5, resolution: '720P' }, req_key: model, instances: [{ prompt: 'p' }], gpt_description_prompt: 'song', mv: model }, {}])
      drive(run(`native.${r.decode}`, { method: r.method, path: r.path, params: { model, action: 'generate', task_id: 'task_abc' }, query: { model: [model], Action: ['CVSync2AsyncSubmitTask'], Version: ['2022-08-31'] }, requestHeaders: headers, body: { kind: 'json', value } }));
  }
  if (!calls.length) { console.log(key, 'no calls'); continue; }
  const list = join(dir, `${key}.json`);
  writeFileSync(list, JSON.stringify(calls));
  let got;
  try { got = execFileSync(process.argv[2], [join(root, key, 'plugin.js'), list], { maxBuffer: 1 << 30 }).toString().split('\n').slice(0, -1); } catch (e) { console.log(key, 'stopped', String(e.stdout).slice(-300), e.message.slice(0, 200)); bad += 1; continue; }
  let wrong = 0;
  for (let i = 0; i < calls.length; i += 1) {
    if (answers[i].startsWith('error: ')) threw += 1;
    const same = got[i] === answers[i] || (answers[i] === 'error: *' && got[i]?.startsWith('error: ')) || (answers[i].includes('"skip"') && !got[i]?.startsWith('error'));
    if (!same && ++wrong <= 3) console.log(key, JSON.stringify(calls[i]).slice(0, 600), '\n  node ', answers[i].slice(0, 500), '\n  blood', got[i]?.slice(0, 500));
  }
  all += calls.length; bad += wrong;
  console.log(`${key}: ${calls.length} calls, ${wrong} differ`);
}
console.log(bad ? `${bad} differ` : `all ${all} calls agree (${threw} of them refusals)`);
process.exit(bad ? 1 : 0);
