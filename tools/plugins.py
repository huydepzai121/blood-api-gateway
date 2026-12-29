#!/usr/bin/env python3
"""Checks task plugins on a throwaway database against a stand-in provider: the list, uploads, versions and switches; orders at
the gateway's and at the plugins' own addresses, prices, results and refunds. Usage: python3 tools/plugins.py PATH_TO_SERVER_BINARY"""
import hashlib, http.server, json, os, sqlite3, subprocess, sys, tempfile, threading, time, urllib.error, urllib.request

PORT, UP = 3294, 9135
seen, replies = [], {}
MP4 = bytes(range(256)) * 8

class Upstream(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def answer(self):
        raw = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        seen.append((self.command, self.path, dict(self.headers), raw))
        if self.path.startswith('/file.mp4'): status, kind, data = 200, 'video/mp4', MP4
        else:
            got = next((replies[k] for k in sorted(replies, key=len, reverse=True) if f'{self.command} {self.path}'.startswith(k)), (404, {'error': {'message': 'gone'}}))
            if callable(got): got = got(raw)
            status, kind, data = got[0], 'application/json', json.dumps(got[1]).encode()
        self.send_response(status); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data)
    do_GET = do_POST = answer

def call(m, path, body=None, head={}, raw=False):
    data = body if isinstance(body, bytes) or body is None else json.dumps(body).encode()
    r = urllib.request.Request(f'http://127.0.0.1:{PORT}{path}', method=m, data=data, headers={'Content-Type': 'application/json', **head} if data is not None else head)
    class Stay(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a): return None
    try: a = urllib.request.build_opener(Stay).open(r)
    except urllib.error.HTTPError as e: a = e
    text = a.read()
    if raw: return a.status, dict(a.headers), text
    return {'status_code': a.status, **(j if isinstance(j := json.loads(text), dict) else {'list': j})}

bad = 0
def check(name, ok, got=''):
    global bad
    print(('ok   ' if ok else 'FAIL ') + name + ('' if ok else f'  got {got!r}'[:1200]), flush=True)
    bad += not ok

threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', UP), Upstream).serve_forever, daemon=True).start()
tmp = tempfile.mkdtemp()
server = subprocess.Popen([sys.argv[1]], env={**os.environ, 'PORT': str(PORT), 'SQLITE_PATH': tmp + '/t.db', 'WEB_DIR': tmp, 'PLUGINS_DIR': os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'plugins')}, stderr=open(tmp + '/log', 'w'))
def ask(q):
    c = sqlite3.connect(tmp + '/t.db', timeout=10); r = c.execute(q).fetchall(); c.commit(); c.close(); return r
def until(f, most=45):
    end = time.time() + most
    while time.time() < end:
        if f(): return True
        time.sleep(.3)
    return False

DEMO = '''export const meta = {apiVersion: 1, key: "demo", name: {en: "Demo", zh: "Mau"}, version: "1.0.0", author: {name: "Tester"}, models: ["demo-1"], channelTypes: [8],
  fetchMode: "per_task", auth: "api_key", protocols: ["openai_video"], allowedHosts: []};
export function buildSubmitRequest(ctx) { return {url: (ctx.requestBody.evil ? "http://evil.test" : ctx.baseUrl) + "/demo/make", headers: {"X-Key": ctx.apiKey}, bodyType: "multipart",
  parts: [{name: "prompt", value: ctx.requestBody.prompt}].concat((ctx.files || []).map(f => ({name: "image", fileRef: f.ref})))}; }
export function parseSubmitResponse(ctx, resp) { return {taskId: resp.body.id, taskData: resp.body, state: {n: 1}}; }
export function buildQueryRequest(ctx) { return {url: ctx.baseUrl + "/demo/state/" + ctx.taskId + "?n=" + ctx.state.n}; }
export function parseTaskResult(ctx, body) { return {status: body.s, url: body.url || "", state: {n: ctx.state.n + 1}, totalTokens: body.tokens || 0, reason: body.why || ""}; }
export function extractUsage(ctx) { return {seconds: Number(ctx.requestBody.seconds || 5)}; }
export function listArtifacts(task) { return [{key: "video", type: "video", mimeType: "video/mp4"}]; }
export function buildContentRequest(ctx) { return {url: ctx.baseUrl + "/file.mp4", headers: {"X-Key": ctx.apiKey}}; }
export const protocols = {openai_video: {
  decodeRequest(ctx) { const b = ctx.body.kind === "json" ? ctx.body.value : {model: ctx.body.fields.model[0], prompt: ctx.body.fields.prompt[0]};
    if (!b.prompt) throw new Error("prompt is required"); return {kind: "submit", model: b.model, action: "text_to_video", requestBody: b}; },
  render(ctx, task) { return {id: "x", extra: task.data.id}; }}};
'''
try:
    until(lambda: 'ready' in open(tmp + '/log').read(), 20)
    call('POST', '/api/setup', {'username': 'root', 'password': 'rootpass123', 'confirmPassword': 'rootpass123', 'SelfUseModeEnabled': False})
    R = {'Authorization': 'Bearer ' + call('POST', '/api/user/login', {'username': 'root', 'password': 'rootpass123'})['data']['access_token']}
    def put(**kv):
        r = call('PUT', '/api/option/batch', [{'key': k.replace('__', '.'), 'value': v} for k, v in kv.items()], R); assert r['success'], r
    def channel(kind, models, key='upkey', **more):
        r = call('POST', '/api/channel', {'mode': 'single', 'channel': {'type': kind, 'name': models, 'key': key, 'base_url': f'http://127.0.0.1:{UP}', 'models': models, 'group': 'default', **more}}, R)
        assert r['success'], r
        return r['data']['id']
    put(ServerAddress=f'http://127.0.0.1:{PORT}', fetch_setting__allow_private_ip='true', fetch_setting__allowed_ports=f'80,443,{UP}')
    call('POST', '/api/token', {'name': 'main', 'unlimited_quota': False, 'expired_time': -1, 'remain_quota': 500_000_000}, R)
    tid = call('GET', '/api/token', head=R)['data']['items'][0]['id']
    key = call('POST', f'/api/token/{tid}/key', head=R)['data']['key'].removeprefix('sk-')
    K = {'Authorization': 'Bearer sk-' + key}
    ask('update users set quota = 1000000000')
    def price(model, per_call=-1, ratio=0): ask(f"insert into model_prices(model_name, per_call, input, completion, cache) values('{model}', {per_call}, {ratio}, 1, 1)")
    money = lambda: ask('select quota, used_quota, request_count from users where id = 1')[0] + ask('select remain_quota, used_quota from tokens')[0]
    task = lambda id: ask(f"select status, progress, quota, fail_reason, result_url, plugin, state, ratios, upstream_id from tasks where task_id = '{id}'")[0]
    last = lambda: ask('select type, model_name, quota, content, other from logs order by id desc limit 1')[0]
    P = '/api/plugin/task'

    # The list and uploads
    items = call('GET', P, head=R)['data']
    check('seventeen built-in plugins are ready', len(items) == 17 and all(i['source'] == 'factory' and i['runtime_status'] == 'registered' for i in items), [i['meta']['key'] for i in items])
    check('only a super administrator sees them', call('GET', P, head=K)['status_code'] in (401, 403))
    up = lambda source, **more: call('POST', P, {'source': source, 'enabled': True, **more}, R)
    check('a plugin without a model list is refused', up(DEMO.replace('models: ["demo-1"], ', ''))['message'] == 'plugin meta models must contain at least one model')
    check('a wrong checksum is refused', up(DEMO, sourceSha256='00')['message'] == 'plugin source sha256 mismatch')
    check('a syntax error is refused', not up('export const meta = {')['success'])
    r = up(DEMO, remark='mine', sourceSha256=hashlib.sha256(DEMO.encode()).hexdigest())
    check('a plugin is uploaded', r['success'] and r['data']['meta']['name'] == 'Demo' and r['data']['plugin']['active'], r)
    check('the same version with other code is refused', up(DEMO + '//')['message'] == 'plugin key and version already exist with different source')
    check('a picture that runs scripts is refused', 'script' in up(DEMO, icon='data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Lz48L3N2Zz4=')['message'])
    up(DEMO, icon='data:image/svg+xml;base64,PHN2Zy8+')
    s, h, b = call('GET', P + '/demo/icon', head=R, raw=True)
    check('its picture is served', s == 200 and b == b'<svg/>' and h['Content-Type'] == 'image/svg+xml' and 'sandbox' in h['Content-Security-Policy'], (s, h))
    check('a second version waits', up(DEMO.replace('1.0.0', '1.1.0'))['data']['plugin']['active'] is False)
    check('and is taken into use', call('POST', P + '/demo/activate', {'version': '1.1.0'}, R)['success'] and call('GET', P + '/demo', head=R)['data']['plugin']['version'] == '1.1.0')
    check('both versions are listed', [v['version'] for v in call('GET', P + '/demo/versions', head=R)['data']] == ['1.1.0', '1.0.0'])
    r = call('POST', P + '/demo/dryrun', {'hook': 'extractUsage', 'args': [{'requestBody': {'seconds': 7}}]}, R)
    check('a function can be tried', r['data'] == {'seconds': 7}, r)
    r = call('POST', P + '/kling/status', {'enabled': False}, R)
    check('a built-in plugin is turned off', r['success'] and [i['runtime_status'] for i in call('GET', P, head=R)['data'] if i['meta']['key'] == 'kling'] == ['disabled'], r)
    check('and stays off in the settings', json.loads(ask("select value from options where key = 'TaskPluginDisabledFactoryKeys'")[0][0]) == ['kling'])
    call('POST', P + '/kling/status', {'enabled': True}, R)

    # The gateway's own address, price per call times seconds
    channel(8, 'demo-1,demo-alias', key='demokey', model_mapping=json.dumps({'demo-alias': 'demo-1'})); price('demo-1', 0.01); price('demo-alias', ratio=2)
    replies['POST /demo/make'] = (200, {'id': 'up1'})
    replies['GET /demo/state/up1'] = (200, {'s': 'IN_PROGRESS'})
    before = money()
    r = call('POST', '/v1/videos', {'model': 'demo-1', 'prompt': 'a cat', 'seconds': 8}, K)
    check('an order at /v1/videos', r.get('object') == 'video' and r['status'] == 'queued' and r['id'].startswith('task_'), r)
    made = r['id']
    m, path, head, body = seen[-1]
    check('the plugin wrote the call', path == '/demo/make' and head['X-Key'] == 'demokey' and b'name="prompt"\r\n\r\na cat' in body, (path, head, body))
    after = money()
    check('it costs the price times the seconds', before[0] - after[0] == 40_000 and after[4] - before[4] == 40_000 and after[2] == before[2] + 1, (before, after))
    l = last(); o = json.loads(l[4])
    check('the log tells of plugin and seconds', l[2] == 40_000 and o['seconds'] == 8 and o['admin_info']['task_plugin'] == {'key': 'demo', 'name': 'Demo', 'version': '1.1.0'} and 'seconds: 8.00' in l[3], l)
    r = call('POST', '/v1/videos', {'model': 'demo-1', 'prompt': ''}, K)
    check('the words of the plugin reach the caller', r['status_code'] == 400 and r['error']['message'] == 'prompt is required', r)
    r = call('POST', '/v1/videos', {'model': 'demo-1', 'prompt': 'x', 'evil': 1}, K)
    check('other hosts are refused', 'plugin request host "evil.test" is not allowed' in json.dumps(r).replace('\\"', '"') and money() == after, r)
    form = b'--b\r\nContent-Disposition: form-data; name="model"\r\n\r\ndemo-1\r\n--b\r\nContent-Disposition: form-data; name="prompt"\r\n\r\nx\r\n--b\r\nContent-Disposition: form-data; name="ref"; filename="a.png"\r\nContent-Type: image/png\r\n\r\nPNG\0\xff\r\n--b--\r\n'
    replies['POST /demo/make'] = (200, {'id': 'up2'}); replies['GET /demo/state/up2'] = (200, {'s': 'FAILURE', 'why': 'too dark'})
    before = money()
    r = call('POST', '/v1/videos', form, {**K, 'Content-Type': 'multipart/form-data; boundary=b'}); failed = r.get('id')
    check('files are passed on', b'name="image"; filename="a.png"\r\nContent-Type: image/png\r\n\r\nPNG\0\xff\r\n' in seen[-1][3] and failed, (r, seen[-1][3]))
    replies['POST /demo/make'] = (200, {'id': 'up3'}); replies['GET /demo/state/up3'] = (200, {'s': 'SUCCESS', 'url': 'data:video/mp4;base64,AA', 'tokens': 1000})
    r = call('POST', '/v1/videos', {'model': 'demo-alias', 'prompt': 'x', 'seconds': 2}, K); tokens = r.get('id')
    check('another name for a model works', tokens and task(tokens)[2] == 1 * 500_000 * 2, (r, tokens and task(tokens)))
    check('the task that failed ends', until(lambda: task(failed)[0] == 'FAILURE') and task(failed)[3] == 'too dark', task(failed))
    check('a task by tokens ends', until(lambda: task(tokens)[0] == 'SUCCESS') and task(tokens)[2] == 1000 * 2 * 2, task(tokens))
    now = money()
    check('what was too much is given back', before[0] - now[0] == 4000, (before, now))
    check('a running task shows its progress and keeps its memory', until(lambda: task(made)[0] == 'IN_PROGRESS') and task(made)[1] == '30%' and json.loads(task(made)[6])['n'] >= 2, task(made))
    r = call('GET', f'/v1/videos/{made}', head=K)
    check('the video object carries what the plugin adds', r['id'] == made and r['status'] == 'in_progress' and 'extra' not in r or r.get('extra') is None, r)
    r = call('GET', f'/v1/tasks/{tokens}/artifacts', head=K)
    check('results are listed', len(r['artifacts']) == 1 and r['artifacts'][0]['key'] == 'video', r)
    s, h, b = call('GET', f'/v1/videos/{tokens}/content', head=K, raw=True)
    check('and fetched with the key of the channel', s == 200 and b == MP4 and seen[-1][2].get('X-Key') == 'demokey', (s, h))
    s, h, b = call('GET', r['artifacts'][0]['content_url'].split(str(PORT))[1], raw=True)
    check('a signed address needs no key', s == 200 and b == MP4, s)
    r = call('GET', '/api/task', head=R)['data']['items'][0]
    check('Task Logs name the plugin', r['admin_info']['task_plugin']['name'] == 'Demo' and r['platform'] == 'demo' and r['root_info']['upstream_task_id'] == 'up3', r)

    # In use, off, gone
    r = call('POST', P + '/demo/status', {'enabled': False}, R)
    check('a plugin with open tasks asks first', not r['success'] and r['message'] == 'task plugin is still in use' and r['data']['in_flight_count'] == 1, r)
    r = call('POST', P + '/demo/status?cascade=true&force=true', {'enabled': False}, R)
    check('unless it is forced', r['success'], r)
    r = call('POST', '/v1/videos', {'model': 'demo-1', 'prompt': 'x'}, K)
    check('its models are then refused', r['status_code'] == 503, r)
    call('POST', P + '/demo/status', {'enabled': True}, R)
    put(TaskPluginEnabled='false')
    check('one switch turns all off', call('POST', '/v1/videos', {'model': 'demo-1', 'prompt': 'x'}, K)['status_code'] == 503)
    put(TaskPluginEnabled='true')
    r = call('DELETE', P + '/demo/versions/1.1.0?force=true', head=R)
    check('the version before takes over', r['success'] and call('GET', P + '/demo', head=R)['data']['plugin']['version'] == '1.0.0', r)
    check('built-in versions stay', 'factory plugins cannot be deleted' in call('DELETE', P + '/kling/versions/1.0.0', head=R)['message'])

    # Addresses of the providers: Vidu, xAI, Suno, Google, Kling
    channel(52, 'viduq3-pro', key='vk'); price('viduq3-pro', 0.1)
    replies['POST /ent/v2/text2video'] = (200, {'task_id': 'v1', 'state': 'created', 'model': 'viduq3-pro'})
    replies['GET /ent/v2/tasks/v1/creations'] = (200, {'id': 'v1', 'state': 'success', 'creations': [{'id': 'c', 'url': f'http://127.0.0.1:{UP}/file.mp4'}]})
    r = call('POST', '/ent/v2/text2video', {'model': 'viduq3-pro', 'prompt': 'sea', 'duration': 4}, {'Authorization': 'Token sk-' + key}); vidu = r.get('task_id')
    check("an order at Vidu's address, with its kind of key", vidu and vidu.startswith('task_') and seen[-1][2]['Authorization'] == 'Token vk', r)
    check('under the name of the plugin too', call('POST', '/vidu/ent/v2/text2video', {'model': 'viduq3-pro', 'prompt': 'sea'}, K).get('task_id', '').startswith('task_'))
    r = call('POST', '/ent/v2/text2video', {'model': 'nope', 'prompt': 'sea'}, K)
    check('an unknown model is refused', r['status_code'] == 400 and 'is not served by this plugin' in json.dumps(r), r)
    check('a key is needed', call('POST', '/ent/v2/text2video', {'model': 'viduq3-pro'})['status_code'] == 401)
    check('it ends', until(lambda: task(vidu)[0] == 'SUCCESS'), task(vidu))
    r = call('GET', f'/ent/v2/tasks/{vidu}/creations', head=K)
    check("the state in Vidu's form, with our id", r['id'] == vidu and r['state'] == 'success' and r['creations'][0]['url'], r)
    s, h, b = call('GET', f'/v1/videos/{vidu}/content', head=K, raw=True)
    check('a public result goes through without a key', s == 200 and b == MP4 and 'Authorization' not in seen[-1][2], s)
    check('an unknown task', call('GET', '/ent/v2/tasks/nope/creations', head=K)['status_code'] == 404)

    channel(48, 'grok-imagine-video', key='xk'); price('grok-imagine-video', 0.05)
    replies['POST /v1/videos/generations'] = (200, {'request_id': 'x1'})
    replies['GET /v1/videos/x1'] = (202, {'status': 'pending', 'progress': 40})
    r = call('POST', '/v1/videos/generations', {'model': 'grok-imagine-video', 'prompt': 'sky', 'duration': 6}, K); xai = r.get('request_id')
    check("an order at xAI's address", xai and xai.startswith('task_'), r)
    until(lambda: task(xai)[0] == 'IN_PROGRESS')
    r = call('GET', f'/v1/videos/{xai}', head=K)
    check('its state in the same form, with status 202', r['status_code'] == 202 and r['status'] == 'pending', r)
    check('while other tasks keep the form of OpenAI', call('GET', f'/v1/videos/{made}', head=K).get('object') == 'video')

    channel(36, 'suno_music,suno_lyrics', key='sk'); price('suno_music', 0.2)
    replies['POST /suno/submit/MUSIC'] = (200, {'code': 'success', 'message': 'hi', 'data': 's1'})
    replies['POST /suno/fetch'] = lambda raw: (200, {'code': 'success', 'data': [{'task_id': i, 'action': 'MUSIC', 'status': 'SUCCESS', 'data': [{'id': 'clip', 'audio_url': f'http://127.0.0.1:{UP}/file.mp4', 'title': 'Song'}]} for i in json.loads(raw)['ids']]})
    r = call('POST', '/suno/submit/music', {'prompt': 'la la', 'mv': 'chirp-v4'}, K); suno = r.get('data')
    check("a song at Suno's address", r['code'] == 'success' and suno.startswith('task_') and r['message'] == 'hi', r)
    check('its end is heard from a list', until(lambda: task(suno)[0] == 'SUCCESS'), task(suno))
    r = call('POST', '/suno/fetch', {'ids': [suno]}, K)
    check('several at once', r['code'] == 'success' and r['data'][0]['task_id'] == suno and r['data'][0]['data'][0]['title'] == 'Song', r)
    r = call('GET', f'/suno/fetch/{suno}', head=K)
    check('or one', r['data']['status'] == 'SUCCESS', r)

    channel(24, 'veo-3.0-generate-001,veo-3.1-generate-preview', key='gk'); price('veo-3.1-generate-preview', 0.3)
    replies['POST /v1beta/models/veo-3.1-generate-preview:predictLongRunning'] = (200, {'name': 'models/veo-3.1-generate-preview/operations/op1'})
    replies['GET /v1beta/models/veo-3.1-generate-preview/operations/op1'] = (200, {'name': 'x', 'done': True, 'response': {'generateVideoResponse': {'generatedSamples': [{'video': {'uri': f'http://127.0.0.1:{UP}/file.mp4'}}]}}})
    r = call('POST', '/v1beta/models/veo-3.1-generate-preview:predictLongRunning', {'instances': [{'prompt': 'sun'}]}, {'x-goog-api-key': 'sk-' + key})
    check("an order at Google's address", '/operations/task_' in r.get('name', ''), r)
    google = r.get('name', '/').split('/')[-1]
    check('it ends', until(lambda: task(google)[0] == 'SUCCESS'), task(google))
    r = call('GET', f'/v1beta/models/veo-3.1-generate-preview/operations/{google}', head=K)
    check('the operation is done', r.get('done') is True and google in r['name'], r)

    channel(50, 'kling-v2-5-turbo', key='ak|secret'); price('kling-v2-5-turbo', 0.1)
    replies['POST /v1/videos/text2video'] = (200, {'code': 0, 'data': {'task_id': 'k1', 'task_status': 'submitted'}})
    r = call('POST', '/v1/videos/text2video', {'model_name': 'kling-v2-5-turbo', 'prompt': 'dog'}, K)
    check("an order at Kling's address with a signed key", r.get('data', {}).get('task_id', '').startswith('task_') and seen[-1][2]['Authorization'].count('.') == 2, r)
    replies['POST /v1/videos/text2video'] = (500, {'message': 'broken'})
    before = money(); r = call('POST', '/v1/videos/text2video', {'model_name': 'kling-v2-5-turbo', 'prompt': 'dog'}, K)
    check('an error of the provider costs nothing', r['status_code'] == 500 and money()[0] == before[0], r)

    # The page of plugin sources
    r = call('GET', P + '/marketplace/sources', head=R)
    check('three plugin markets are known', [s['name'] for s in r['data']] == ['Official', 'GitHub', 'Community'], r)
    check('a market needs an address', call('PUT', P + '/marketplace/sources', [{'name': 'a', 'index_url': 'ftp://x'}], R)['message'] == 'marketplace source index_url must be an absolute http(s) URL')
    left = ask('select count(*) from holds')[0][0]
    check('nothing is left set aside', left == 0, left)
finally:
    server.terminate(); server.wait()
    if bad: print(open(tmp + '/log').read()[-3000:])
print('all passed' if not bad else f'{bad} failed'); sys.exit(bool(bad))
