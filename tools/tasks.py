#!/usr/bin/env python3
"""Checks, on a throwaway database and against a stand-in provider, orders for pictures (Midjourney) and videos: what is
passed on, what they cost, how they end and what is given back. Usage: python3 tools/tasks.py PATH_TO_SERVER_BINARY"""
import http.server, json, os, sqlite3, subprocess, sys, tempfile, threading, time, urllib.error, urllib.request

PORT, UP = 3293, 9134
seen, state, submit = [], {}, {}
MP4 = bytes(range(256)) * 8

class Upstream(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def say(self, body, status=200, kind='application/json', **head):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(data)))
        for k, v in head.items(): self.send_header(k.replace('_', '-'), v)
        self.end_headers(); self.wfile.write(data)
    def do_GET(self):
        seen.append(('GET', self.path, dict(self.headers), None))
        if self.path == '/moved.png': return self.say(b'', 302, Location=f'http://127.0.0.1:{UP}/pic.png')
        if self.path == '/pic.png': return self.say(b'PNG', kind='image/png', Set_Cookie='a=b')
        if self.path.endswith('/content'):
            r = self.headers.get('Range')
            return self.say(MP4[2:6], 206, 'video/mp4', Content_Range=f'bytes 2-5/{len(MP4)}') if r else self.say(MP4, kind='video/mp4')
        if self.path.endswith('/image-seed'): return self.say({'code': 1, 'description': 'ok', 'result': '4242'})
        got = state.get(self.path.split('/')[-1])
        return self.say(got[1], got[0]) if got else self.say({'error': {'message': 'gone'}}, 404)
    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        body = raw if 'multipart' in (self.headers.get('Content-Type') or '') else json.loads(raw)
        seen.append(('POST', self.path, dict(self.headers), body))
        if self.path.endswith('list-by-condition'): return self.say([state[i] for i in body['ids'] if i in state])
        got = submit.get('next') or [200, {'code': 1, 'description': 'Submit success', 'result': '100'}]
        if isinstance(got, list) and got and isinstance(got[0], list): got = got.pop(0)
        self.say(got[1], got[0])

def call(m, path, body=None, head={}, raw=False):
    data = body if isinstance(body, bytes) or body is None else json.dumps(body).encode()
    r = urllib.request.Request(f'http://127.0.0.1:{PORT}{path}', method=m, data=data, headers={'Content-Type': 'application/json', **head})
    try: a = urllib.request.urlopen(r)
    except urllib.error.HTTPError as e: a = e
    text = a.read()
    if raw: return a.status, dict(a.headers), text
    return {'status_code': a.status, **(j if isinstance(j := json.loads(text), dict) else {'list': j})}

bad = 0
def check(name, ok, got=''):
    global bad
    print(('ok   ' if ok else 'FAIL ') + name + ('' if ok else f'  got {got!r}'[:900]))
    bad += not ok

threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', UP), Upstream).serve_forever, daemon=True).start()
tmp = tempfile.mkdtemp()
server = subprocess.Popen([sys.argv[1]], env={**os.environ, 'PORT': str(PORT), 'SQLITE_PATH': tmp + '/t.db', 'WEB_DIR': tmp}, stderr=open(tmp + '/log', 'w'))
def ask(q):
    c = sqlite3.connect(tmp + '/t.db', timeout=10); r = c.execute(q).fetchall(); c.commit(); c.close(); return r
def until(f, most=40):
    end = time.time() + most
    while time.time() < end:
        if f(): return True
        time.sleep(.3)
    return False
try:
    time.sleep(1)
    call('POST', '/api/setup', {'username': 'root', 'password': 'rootpass123', 'confirmPassword': 'rootpass123', 'SelfUseModeEnabled': False})
    R = {'Authorization': 'Bearer ' + call('POST', '/api/user/login', {'username': 'root', 'password': 'rootpass123'})['data']['access_token']}
    def put(**kv):
        r = call('PUT', '/api/option/batch', [{'key': k.replace('__', '.'), 'value': v} for k, v in kv.items()], R); assert r['success'], r
    def channel(kind, models, **more):
        r = call('POST', '/api/channel', {'mode': 'single', 'channel': {'type': kind, 'name': models, 'key': 'upkey', 'base_url': f'http://127.0.0.1:{UP}', 'models': models, 'group': 'default', **more}}, R)
        assert r['success'], r
    channel(2, 'mj_imagine,mj_upscale,mj_variation,mj_reroll,mj_upload,mj_describe,mj_inpaint,mj_modal,swap_face')
    channel(55, 'sora-2,my-video', model_mapping=json.dumps({'my-video': 'sora-2-pro'}))
    put(ServerAddress=f'http://127.0.0.1:{PORT}', fetch_setting__allowed_ports=f'80,443,{UP}')
    call('POST', '/api/token', {'name': 'main', 'unlimited_quota': False, 'expired_time': -1, 'remain_quota': 50_000_000}, R)
    tid = call('GET', '/api/token', head=R)['data']['items'][0]['id']
    key = call('POST', f'/api/token/{tid}/key', head=R)['data']['key'].removeprefix('sk-')
    K = {'Authorization': 'Bearer sk-' + key}
    ask('update users set quota = 100000000'); ask("insert into model_prices(model_name, per_call, input, completion, cache) values('my-video', 0.5, 0, 0, 0)")
    money = lambda: ask('select quota, used_quota, request_count from users where id = 1')[0] + ask('select remain_quota, used_quota from tokens')[0]
    row = lambda id: ask(f"select status, progress, quota, fail_reason, code, image_url from midjourneys where mj_id = '{id}' order by id desc limit 1")[0]
    last = lambda: ask('select type, model_name, quota, content, other from logs order by id desc limit 1')[0]

    # Pictures
    start = money()
    r = call('POST', '/mj/submit/imagine', {'prompt': 'a cat --fast', 'notifyHook': 'http://me', 'accountFilter': {'a': 1}, 'base64Array': []}, {'mj-api-secret': 'sk-' + key})
    check('an order is accepted, with the key as mj-api-secret', r.get('code') == 1 and r.get('result') == '100', r)
    m, path, head, body = seen[-1]
    check('it is passed on without hook and filter', path == '/mj/submit/imagine' and body == {'prompt': 'a cat --fast', 'base64Array': []}, (path, body))
    check('the channel gets its own key', head.get('mj-api-secret') == 'upkey' and 'Authorization' not in head, head)
    after = money()
    check('an order costs its price: balance, key, totals', (start[0] - after[0], after[1] - start[1], after[2] - start[2], start[3] - after[3], after[4] - start[4]) == (50000, 50000, 1, 50000, 50000), (start, after))
    l = last(); check('the log tells of it', l[:4] == (2, 'mj_imagine', 50000, 'Model fixed price 0.10, group ratio 1.00, action IMAGINE, ID 100'), l)
    check('and nothing stays set aside', ask('select count(*) from holds') == [(0,)])
    now = int(time.time() * 1000)
    state['100'] = {'id': '100', 'action': 'IMAGINE', 'status': 'SUCCESS', 'progress': '100%', 'promptEn': 'a cat', 'submitTime': now, 'startTime': now, 'finishTime': now + 5, 'imageUrl': f'http://127.0.0.1:{UP}/moved.png', 'buttons': [{'customId': 'MJ::JOB::upsample::1::x', 'label': 'U1'}], 'properties': {'finalPrompt': 'a cat'}}
    check('the gateway asks how it is going', until(lambda: row('100')[0] == 'SUCCESS'), row('100'))
    r = call('GET', '/mj/task/100/fetch', head=K)
    check('the caller hears it', r['status'] == 'SUCCESS' and r['imageUrl'] == f'http://127.0.0.1:{PORT}/mj/image/100' and r['buttons'][0]['label'] == 'U1' and r['properties']['finalPrompt'] == 'a cat', r)
    r = call('POST', '/mj/task/list-by-condition', {'ids': ['100', '7']}, K); check('also in a list', [x['id'] for x in r['list']] == ['100'], r)
    s, h, b = call('GET', '/mj/image/100', raw=True)
    check('a private address is refused by the settings', s == 403 and b'request blocked' in b, (s, b))
    put(fetch_setting__allow_private_ip='true')
    s, h, b = call('GET', '/mj/image/100', raw=True)
    check('the picture is passed on, also when it moved', s == 200 and b == b'PNG' and h.get('Content-Type') == 'image/png' and 'Set-Cookie' not in h, (s, h, b))
    check('an unknown picture', call('GET', '/mj/image/9')['error'] == 'midjourney_task_not_found')
    submit['next'] = [200, {'code': 22, 'description': 'queued', 'result': '101', 'properties': {'numberOfQueues': 1}}]
    r = call('POST', '/mj-fast/mj/submit/action', {'taskId': '100', 'customId': 'MJ::JOB::upsample::2::3dbb'}, K)
    check('a button is an order, and "queued" counts as accepted', r.get('code') == 1 and seen[-1][1] == '/mj/submit/action' and ask("select action, prompt, quota from midjourneys where mj_id='101'") == [('UPSCALE', 'a cat --fast', 25000)], (r, seen[-1][:2]))
    r = call('POST', '/mj/submit/simple-change', {'content': '101 V1'}, K); check('no change of a picture that is not done', r.get('description') == 'task_status_not_success ', r)
    r = call('POST', '/mj/submit/change', {'taskId': '5', 'action': 'UPSCALE', 'index': 1}, K); check('nor of one that is not there', r.get('description') == 'task_not_found ' and r['status_code'] == 400, r)
    before = money()
    state['101'] = {'id': '101', 'action': 'UPSCALE', 'status': 'FAILURE', 'progress': '30%', 'failReason': 'banned word'}
    check('a failed picture ends', until(lambda: row('101')[:2] == ('FAILURE', '100%')), row('101'))
    after = money(); check('and its price is given back', (after[0] - before[0], before[1] - after[1], after[3] - before[3]) == (25000, 25000, 25000) and row('101')[2] == 0, (before, after))
    l = last(); check('with a line in the log', l[0] == 6 and l[2] == 25000 and json.loads(l[4]) == {'task_id': '101', 'reason': 'Composition failed'}, l)
    submit['next'] = [200, {'code': 24, 'description': 'sensitive word', 'properties': {'bannedWord': 'x'}}]
    before = money(); r = call('POST', '/mj/submit/imagine', {'prompt': 'x'}, K)
    check('a refused order is free', r.get('code') == 24 and money() == before and ask("select fail_reason, status from midjourneys order by id desc limit 1") == [('sensitive word', 'FAILURE')], r)
    submit['next'] = [200, {'code': 21, 'description': 'exists', 'result': '102', 'properties': {'status': 'SUCCESS', 'imageUrl': 'http://x/y.png'}}]
    r = call('POST', '/mj/submit/imagine', {'prompt': 'x'}, K); check('a picture the provider had already', r.get('code') == 1 and row('102')[:2] == ('SUCCESS', '100%'), r)
    submit['next'] = [200, {'code': 1, 'description': 'ok', 'result': ['http://x/1.png']}]
    r = call('POST', '/mj/submit/upload-discord-images', {'base64Array': ['x']}, K); check('an upload is done at once', r.get('result') == ['http://x/1.png'] and ask("select action, status, mj_id from midjourneys order by id desc limit 1") == [('UPLOAD', 'SUCCESS', '')], r)
    r = call('GET', '/mj/task/100/image-seed', head=K); check('the seed of a picture', r.get('result') == '4242' and seen[-1][2].get('mj-api-secret') == 'upkey', r)
    check('an empty order', call('POST', '/mj/submit/imagine', {}, K)['description'] == 'prompt_is_required ')
    ask('update users set quota = 10'); r = call('POST', '/mj/submit/imagine', {'prompt': 'x'}, K); check('without money', r.get('description') == 'quota_not_enough ', r); ask('update users set quota = 100000000')
    r = call('GET', '/api/mj/self?p=1&page_size=3', head=R)['data']; check('the list for the console', r['total'] == ask('select count(*) from midjourneys')[0][0] and len(r['items']) == 3, r)

    # Videos
    submit['next'] = [200, {'id': 'video_1', 'object': 'video', 'status': 'queued', 'progress': 0, 'model': 'sora-2', 'seconds': '8', 'size': '720x1280'}]
    before = money()
    r = call('POST', '/v1/videos', {'model': 'sora-2', 'prompt': 'a boat', 'seconds': '8'}, K)
    vid = r['id']; after = money()
    check('a video order is accepted', vid.startswith('task_') and r['status'] == 'queued' and r['object'] == 'video' and r['model'] == 'sora-2', r)
    check('it goes on to the channel', seen[-1][1] == '/v1/videos' and seen[-1][3] == {'model': 'sora-2', 'prompt': 'a boat', 'seconds': '8'} and seen[-1][2].get('Authorization') == 'Bearer upkey', seen[-1])
    check('it costs its price for each second', (before[0] - after[0], before[3] - after[3], after[2] - before[2]) == (1200000, 1200000, 1), (before, after))
    l = last(); check('the log tells of it', l[:4] == (2, 'sora-2', 1200000, 'Action text_to_video, Billing parameters: seconds: 8.00') and json.loads(l[4])['task_id'] == vid, l)
    r = call('GET', f'/v1/videos/{vid}/content', head=K); check('nothing to see yet', r['status_code'] == 400 and 'not completed' in r['error']['message'], r)
    state['video_1'] = (200, {'id': 'video_1', 'object': 'video', 'status': 'in_progress', 'progress': 42, 'seconds': '8'})
    check('its progress is followed', until(lambda: call('GET', f'/v1/videos/{vid}', head=K)['progress'] == 42))
    r = call('GET', f'/v1/videos/{vid}', head=K); check("in the provider's words, with our id", r['status'] == 'in_progress' and r['id'] == vid and r['seconds'] == '8', r)
    state['video_1'] = (200, {'id': 'video_1', 'object': 'video', 'status': 'completed', 'progress': 100, 'seconds': '8'})
    check('until it is done', until(lambda: call('GET', f'/v1/videos/{vid}', head=K)['status'] == 'completed'))
    s, h, b = call('GET', f'/v1/videos/{vid}/content', head=K, raw=True); check('the file', s == 200 and b == MP4 and seen[-1][1] == '/v1/videos/video_1/content' and seen[-1][2].get('Authorization') == 'Bearer upkey', (s, h))
    s, h, b = call('GET', f'/v1/videos/{vid}/content', head={**K, 'Range': 'bytes=2-5'}, raw=True); check('a part of it', s == 206 and b == MP4[2:6] and h.get('Content-Range'), (s, h))
    r = call('GET', f'/api/task/{vid}/artifacts', head=R); url = r['data']['artifacts'][0]['content_url']; check('its address for the console', r['success'] and url.startswith(f'http://127.0.0.1:{PORT}/v1/tasks/{vid}/artifacts/video/content?access='), r)
    path = url.split(str(PORT), 1)[1]
    s, h, b = call('GET', path, raw=True); check('opens without a key', s == 200 and b == MP4 and h.get('Cache-Control') == 'private, no-store', (s, h))
    s, h, b = call('GET', path[:-3] + 'abc', raw=True); check('but not when it was changed', s == 404, (s, b))
    s, h, b = call('GET', f'/v1/videos/{vid}/content', raw=True); check('and the other one needs a key', s == 401, (s, b))
    r = call('GET', f'/v1/video/generations/{vid}', head=K); check("the original's own form", r.get('code') == 'success' and r['data']['status'] == 'SUCCESS' and r['data']['result_url'].endswith(f'/v1/videos/{vid}/content'), r)
    r = call('GET', '/api/task/self', head=R)['data']['items'][0]; check('the list for the console', r['task_id'] == vid and r['data'] is None and 'result_url' not in r and r['admin_info']['task_plugin']['key'] == 'sora' and r['root_info']['upstream_task_id'] == 'video_1', r)
    submit['next'] = [200, {'id': 'video_2', 'status': 'queued'}]
    form = b'--zz\r\nContent-Disposition: form-data; name="model"\r\n\r\nmy-video\r\n--zz\r\nContent-Disposition: form-data; name="prompt"\r\n\r\na dog\r\n--zz\r\nContent-Disposition: form-data; name="input_reference"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n\x89PNG\x00\xff\r\n--zz--\r\n'
    before = money(); r = call('POST', '/v1/videos', form, {**K, 'Content-Type': 'multipart/form-data; boundary=zz'}); two = r.get('id')
    check('a form with a file, and a model with another name', seen[-1][3] == form.replace(b'my-video', b'sora-2-pro') and r['model'] == 'my-video', (r, seen[-1][3]))
    after = money(); check('four seconds when it says nothing', before[0] - after[0] == 1000000, (before, after))
    state['video_2'] = (200, {'id': 'video_2', 'status': 'failed', 'error': {'code': 'x', 'message': 'the prompt was refused'}})
    check('a failed video ends', until(lambda: call('GET', f'/v1/videos/{two}', head=K)['status'] == 'failed'))
    check('and its price is given back', money()[0] == before[0] and money()[3] == before[3] and last()[0] == 6 and json.loads(last()[4])['reason'] == 'the prompt was refused', (before, money(), last()))
    submit['next'] = [200, {'id': 'video_3', 'status': 'queued'}]
    before = money(); r = call('POST', f'/v1/videos/{vid}/remix', {'prompt': 'at night'}, K)
    check('a remix goes where the first was made', seen[-1][1] == '/v1/videos/video_1/remix' and seen[-1][3] == {'prompt': 'at night', 'model': 'sora-2'} and before[0] - money()[0] == 1200000 and r['status'] == 'queued', (r, seen[-1]))
    three = r['id']
    check('one that the provider lost', until(lambda: call('GET', f'/v1/videos/{three}', head=K)['status'] == 'failed') and money()[0] == before[0])
    check('is told in the list', call('GET', f'/api/task/self?task_id={three}', head=R)['data']['items'][0]['fail_reason'] == 'Upstream task not found')
    submit['next'] = [400, {'error': {'message': 'bad size'}}]
    before = money(); r = call('POST', '/v1/videos', {'model': 'sora-2', 'prompt': 'x'}, K); check('a refused order is free', r['status_code'] == 400 and r['message'] == 'bad size' and money() == before and ask('select count(*) from holds') == [(0,)], r)
    for body, why in (({'model': 'sora-2', 'prompt': 'x', 'seconds': 0}, 'seconds must be between 1 and 3600'), ({'model': 'sora-2'}, 'field prompt is required')):
        r = call('POST', '/v1/videos', body, K); check(why, r['message'] == why, r)
    r = call('POST', '/v1/videos/nope/remix', {'prompt': 'x'}, K); check('a remix of nothing', r.get('code') == 'task_not_exist', r)
    channel(1, 'sora-2', priority=10)
    submit['next'] = [[503, {'error': {'message': 'busy'}}], [200, {'id': 'video_4', 'status': 'queued'}]]; put(RetryTimes='2')
    n = len(seen); r = call('POST', '/v1/videos', {'model': 'sora-2', 'prompt': 'x'}, K); check('the next channel takes over', r.get('status') == 'queued' and len([x for x in seen[n:] if x[0] == 'POST']) == 2 and ask("select channel_id from tasks where upstream_id='video_4'") == [(2,)], r)
except Exception as e:
    bad += 1; print("stopped:", repr(e))
finally:
    server.kill()
    if bad: print(open(tmp + '/log').read()[-1500:])
print('all good' if not bad else f'{bad} failed'); sys.exit(bad > 0)
