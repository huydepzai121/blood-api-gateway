#!/usr/bin/env python3
"""Runs request processing plugins on real relay requests and compares the outcome with what the original did.
Usage: python3 tools/sieves.py PATH_TO_SERVER_BINARY           (throwaway database, compared with sieves.json)
       python3 tools/sieves.py --record http://localhost:3100  (writes sieves.json from a running original)
       python3 tools/sieves.py --show http://localhost:3200    (compares a running server)"""
import http.server, json, os, re, subprocess, sys, tempfile, threading, time, urllib.error, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
PORT, UP = 3297, 9197
seen, reply = [], {'text': 'hi', 'cut': 3}

class Upstream(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        raw = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))))
        seen.append({'path': self.path, 'body': raw, 'x': {k.lower(): v for k, v in self.headers.items() if k.lower().startswith('x-t-')}})
        t, n = reply['text'], reply['cut']
        parts = [t[i:i + n] for i in range(0, len(t), n)]
        model = raw.get('model', 'm')
        if '/messages' in self.path:
            u = {'input_tokens': 5, 'output_tokens': 7}
            whole = {'id': 'm', 'type': 'message', 'role': 'assistant', 'model': model, 'content': [{'type': 'text', 'text': t}], 'stop_reason': 'end_turn', 'usage': u}
            ev = [{'type': 'message_start', 'message': {**whole, 'content': [], 'stop_reason': None}}, {'type': 'content_block_start', 'index': 0, 'content_block': {'type': 'text', 'text': ''}}] + [{'type': 'content_block_delta', 'index': 0, 'delta': {'type': 'text_delta', 'text': p}} for p in parts] + [{'type': 'content_block_stop', 'index': 0}, {'type': 'message_delta', 'delta': {'stop_reason': 'end_turn'}, 'usage': {'output_tokens': 7}}, {'type': 'message_stop'}]
            stream = ''.join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in ev)
        elif '/responses' in self.path:
            u = {'input_tokens': 5, 'output_tokens': 7, 'total_tokens': 12}
            item = {'id': 'i1', 'type': 'message', 'role': 'assistant', 'status': 'completed', 'content': [{'type': 'output_text', 'text': t, 'annotations': []}]}
            whole = {'id': 'r1', 'object': 'response', 'created_at': 1, 'status': 'completed', 'model': model, 'output': [item], 'usage': u}
            at = {'item_id': 'i1', 'output_index': 0, 'content_index': 0}
            ev = [{'type': 'response.created', 'response': {**whole, 'output': [], 'usage': None}}, {'type': 'response.output_item.added', 'output_index': 0, 'item': {**item, 'content': []}}, {'type': 'response.content_part.added', **at, 'part': {'type': 'output_text', 'text': ''}}] + [{'type': 'response.output_text.delta', **at, 'delta': p} for p in parts] + [{'type': 'response.output_text.done', **at, 'text': t}, {'type': 'response.content_part.done', **at, 'part': item['content'][0]}, {'type': 'response.output_item.done', 'output_index': 0, 'item': item}, {'type': 'response.completed', 'response': whole}]
            stream = ''.join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in ev)
        elif 'enerateContent' in self.path:
            u = {'promptTokenCount': 5, 'candidatesTokenCount': 7, 'totalTokenCount': 12}
            one = lambda p, end: {'candidates': [{'index': 0, 'content': {'role': 'model', 'parts': [{'text': p}]}, **({'finishReason': 'STOP'} if end else {})}], 'usageMetadata': u}
            whole = one(t, True)
            stream = ''.join(f'data: {json.dumps(one(p, i == len(parts) - 1))}\n\n' for i, p in enumerate(parts))
        else:
            u = {'prompt_tokens': 5, 'completion_tokens': 7, 'total_tokens': 12}
            whole = {'id': 'c1', 'object': 'chat.completion', 'created': 1, 'model': model, 'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': t}, 'finish_reason': 'stop'}], 'usage': u}
            c = lambda d, f=None: {'id': 'c1', 'object': 'chat.completion.chunk', 'created': 1, 'model': model, 'choices': [{'index': 0, 'delta': d, 'finish_reason': f}]}
            ev = [c({'role': 'assistant', 'content': ''})] + [c({'content': p}) for p in parts] + [c({}, 'stop'), {**c({}), 'choices': [], 'usage': u}]
            stream = ''.join(f'data: {json.dumps(e)}\n\n' for e in ev) + 'data: [DONE]\n\n'
        live = raw.get('stream') or 'streamGenerate' in self.path
        data = (stream if live else json.dumps(whole)).encode()
        self.send_response(200); self.send_header('Content-Type', 'text/event-stream' if live else 'application/json'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data)

def raw_call(m, path, body=None, head={}):
    r = urllib.request.Request(BASE + path, method=m, data=None if body is None else json.dumps(body).encode(), headers={'Content-Type': 'application/json', **head})
    try:
        with urllib.request.urlopen(r) as a: return a.status, a.read().decode()
    except urllib.error.HTTPError as e: return e.code, e.read().decode()
def call(*a):
    s, t = raw_call(*a)
    try: return json.loads(t)
    except ValueError: return {'status': s, 'text': t}

def clean(v):
    """Leaves out what differs from run to run."""
    t = json.dumps(v, sort_keys=True, ensure_ascii=False)
    t = re.sub(r'request id: [^)"\\]+', 'request id: R', t)
    t = re.sub(r'rp_[a-z0-9]{8}', 'rp_X', t)
    t = re.sub(r'"(duration_ms|latency_ms|elapsed_ms|channel_id|token_id|user_id)": [0-9.]+', r'"\1": 0', t)
    return tidy(json.loads(t))

def tidy(v):
    """The gateway sends whole sentences, not a pattern and its parts, and no empty settings to Gemini."""
    if isinstance(v, dict): return {k: tidy(x) for k, x in v.items() if k not in ('message_key', 'message_params') and not (k == 'generationConfig' and x == {})}
    return [tidy(x) for x in v] if isinstance(v, list) else v

def text_in(stream):
    """The text of a stream, its closing events and its errors."""
    out, errors, full, kinds = '', [], [], []
    for block in stream.replace('\r', '').split('\n\n'):
        for line in block.split('\n'):
            if not line.startswith('data:'): continue
            d = line[5:].strip()
            if d == '[DONE]': kinds.append('done'); continue
            try: j = json.loads(d)
            except ValueError: continue
            if j.get('error'): errors.append(j['error'])
            for c in j.get('choices') or []: out += (c.get('delta') or {}).get('content') or ''
            for c in j.get('candidates') or []: out += ''.join(p.get('text', '') for p in (c.get('content') or {}).get('parts') or [])
            k = j.get('type')
            if k == 'content_block_delta': out += j['delta'].get('text', '')
            if k == 'response.output_text.delta': out += j['delta']
            if k == 'response.output_text.done': full.append(j['text'])
            if k == 'response.completed': full += [p['text'] for o in j['response']['output'] for p in o.get('content', [])]
            if k and not k.endswith('delta'): kinds.append(k)
    return {'text': out, 'errors': errors, 'full': full, 'kinds': kinds}

def one(plugin, config, **more): return {'id': '', 'name': plugin, 'plugin': plugin, 'enabled': True, 'global': True, 'groups': [], 'models': [], 'config': config, **more}
WAYS = {
    'openai': ('/v1/chat/completions', lambda t, s: {'model': 'sv-o', 'stream': s, 'messages': [{'role': 'user', 'content': t}]}),
    'responses': ('/v1/responses', lambda t, s: {'model': 'sv-o', 'stream': s, 'input': t}),
    'claude': ('/v1/messages', lambda t, s: {'model': 'sv-c', 'stream': s, 'max_tokens': 90, 'messages': [{'role': 'user', 'content': t}]}),
    'gemini': ('/v1beta/models/sv-g', lambda t, s: {'contents': [{'role': 'user', 'parts': [{'text': t}]}]}),
}

def run():
    found = {}
    noted = [x['id'] for x in call('GET', '/api/log/?p=1&page_size=1', None, root)['data']['items'] or []]
    def put(list_): return call('PUT', '/api/request_plugin/instances', {'instances': list_}, root)
    def log():
        time.sleep(.4)
        got = (call('GET', '/api/log/?p=1&page_size=1', None, root)['data']['items'] or [None])[0]
        # The original writes down failed requests only when ERROR_LOG_ENABLED is set.
        if not got or got['type'] != 2 or got['id'] in noted: return None
        noted.append(got['id'])
        o = json.loads(got['other'] or '{}')
        return {'admin': (o.get('admin_info') or {}).get('request_plugins'), 'own': o.get('request_plugins')}
    def ask(name, way, text, stream=False, body=None, model=None):
        path, make = WAYS[way]
        b = make(text, stream); b.update(body or {})
        if model: b['model'] = model
        if way == 'gemini': path += ':streamGenerateContent?alt=sse' if stream else ':generateContent'
        seen.clear()
        s, t = raw_call('POST', path, b, key)
        try: got = json.loads(t)
        except ValueError: got = text_in(t)
        sent = [{'body': x['body'], 'x': x['x']} for x in seen]
        found[name] = clean({'status': s, 'got': got, 'sent': sent, 'log': log()})
    bad_words = one('request-filter', {'rules': [{'pattern': 'internal use only', 'id': 'memo'}, {'pattern': r'proj-\d{3}', 'type': 'regex'}], 'keywords': 'forbidden\nbanana split', 'replies': True})
    redact = one('request-redact', {'categories': ['email', 'phone', 'ipv4'], 'replies': True})
    found['save bad name'] = clean(put([one('request-filter', {}, name='')]))
    found['save bad regex'] = clean(put([one('request-filter', {'rules': [{'pattern': '(', 'type': 'regex'}]})]))
    found['save bad model'] = clean(put([one('request-filter', {}, models=['re:('])]))
    found['save unknown'] = clean(put([one('nothing', {})]))
    found['save bad config'] = clean(put([one('request-filter', {'rules': 'x'})]))
    found['save'] = clean(put([bad_words, redact]))
    for way in WAYS:
        reply.update(text='A calm answer that nobody has to look at twice, really.', cut=5)
        ask(f'{way} filter stops', way, 'this is Internal Use Only, friend')
        ask(f'{way} redacts', way, 'write to jane.doe@example.com or 10.20.30.40')
        for stream in (False, True):
            kind = 'stream' if stream else 'whole'
            reply.update(text='Ask jane.doe@example.com for more. She answers from 10.20.30.40 in the evening, mostly.', cut=4)
            ask(f'{way} {kind} masked', way, 'hello', stream)
            reply.update(text='The long story begins here and it says that proj-123 is what we all call it.', cut=6)
            ask(f'{way} {kind} stopped', way, 'hello', stream)
    put([one('param-override', {'override': {'operations': [{'path': 'temperature', 'mode': 'set', 'value': 0.7}, {'path': 'metadata', 'mode': 'delete'}, {'path': 'X-T-Source', 'mode': 'set_header', 'value': 'new-api'}, {'path': 'messages.0.content', 'mode': 'prepend', 'value': 'P:'}]}})])
    ask('override', 'openai', 'hello', body={'metadata': {'a': 1}})
    ask('override claude', 'claude', 'hello', body={'temperature': 0.1})
    put([one('auto-reasoning', {})])
    ask('effort short', 'openai', 'hi', model='o3')
    ask('effort long', 'openai', 'Prove that there are infinitely many primes. ' * 150, model='o3')
    put([one('request-filter', {'keywords': 'hello'}, **{'global': False, 'groups': ['vip']})])
    ask('other group', 'openai', 'hello')
    put([one('request-filter', {'keywords': 'hello'}, models=['re:^sv-c'])])
    ask('other model', 'openai', 'hello')
    ask('same model', 'claude', 'hello')
    dry = lambda **b: clean(call('POST', '/api/request_plugin/dry_run', b, root))
    found['dry stop'] = dry(instance=bad_words, format='openai', model='sv-o', group='default', body=WAYS['openai'][1]('internal use only', False))
    found['dry redact'] = dry(instance=redact, format='claude', model='sv-c', group='default', body=WAYS['claude'][1]('mail a@example.com', False), reply='call a@example.com')
    found['dry reply stop'] = dry(instance=bad_words, format='gemini', model='sv-g', group='default', body=WAYS['gemini'][1]('x', False), reply='a banana split')
    put([bad_words, redact])
    found['dry all saved'] = dry(format='openai_responses', model='sv-o', group='default', body=WAYS['responses'][1]('mail a@example.com', False), reply='proj-1 a@example.com')
    put([one('auto-reasoning', {}), one('param-override', {'override': {'top_p': 0.5}})])
    found['dry effort'] = dry(format='openai', model='o3', group='default', body=WAYS['openai'][1]('Prove that there are infinitely many primes. ' * 150, False))
    put([])
    ask('none', 'openai', 'internal use only a@example.com')
    return found

def differ(a, b, path=''):
    if isinstance(a, dict) and isinstance(b, dict):
        return [x for k in sorted(set(a) | set(b)) for x in (differ(a[k], b[k], f'{path}/{k}') if k in a and k in b else [f'{path}/{k}: expected {json.dumps(a.get(k), ensure_ascii=False)[:300]}, got {json.dumps(b.get(k), ensure_ascii=False)[:300]}'])]
    if isinstance(a, list) and isinstance(b, list) and len(a) == len(b): return [x for i in range(len(a)) for x in differ(a[i], b[i], f'{path}/{i}')]
    return [] if a == b else [f'{path}: expected {json.dumps(a, ensure_ascii=False)[:400]}, got {json.dumps(b, ensure_ascii=False)[:400]}']

threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', UP), Upstream).serve_forever, daemon=True).start()
mode = sys.argv[1]
proc = None
if mode.startswith('--'): BASE = sys.argv[2].rstrip('/')
else:
    BASE = f'http://127.0.0.1:{PORT}'
    env = {**os.environ, 'PORT': str(PORT), 'SQLITE_PATH': tempfile.mkdtemp() + '/t.db', 'PLUGINS_DIR': os.path.join(HERE, '..', 'plugins')}
    proc = subprocess.Popen([mode], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try: urllib.request.urlopen(BASE + '/api/status'); break
        except Exception: time.sleep(.1)
    call('POST', '/api/setup', {'username': 'root', 'password': 'rootpass123', 'confirmPassword': 'rootpass123'})
made, tok = [], None
try:
    who = call('POST', '/api/user/login', {'username': 'root', 'password': 'rootpass123'})['data']
    root = {'Authorization': 'Bearer ' + who['access_token']}
    before = json.loads({o['key']: o['value'] for o in call('GET', '/api/option/', None, root)['data']}.get('ModelRatio') or '{}')
    call('PUT', '/api/option/', {'key': 'ModelRatio', 'value': json.dumps({**before, 'sv-o': 1, 'sv-c': 1, 'sv-g': 1, 'o3': 1})}, root)
    if proc: print('ratio', call('PUT', '/api/option/', {'key': 'SelfUseModeEnabled', 'value': 'true'}, root).get('success'))
    for name, kind, models in (('sv openai', 1, 'sv-o,o3'), ('sv claude', 14, 'sv-c'), ('sv gemini', 24, 'sv-g')):
        a = call('POST', '/api/channel/', {'mode': 'single', 'channel': {'name': name, 'type': kind, 'key': 'k', 'base_url': f'http://127.0.0.1:{UP}', 'models': models, 'group': 'default', 'groups': ['default'], 'priority': 99}}, root)
        if not a.get('success'): print('channel', a)
    made = [c['id'] for c in call('GET', '/api/channel/?p=1&page_size=100&id_sort=true', None, root)['data']['items'] if c['name'].startswith('sv ')]
    call('POST', '/api/token/', {'name': 'sieves', 'unlimited_quota': True, 'expired_time': -1}, root)
    tok = [t for t in call('GET', '/api/token/?p=1&size=100', None, root)['data']['items'] if t['name'] == 'sieves'][0]
    key = {'Authorization': 'Bearer sk-' + call('POST', f"/api/token/{tok['id']}/key", {}, root)['data']['key']}
    time.sleep(1)
    found = run()
finally:
    if proc is None and 'before' in globals():
        for i in made: call('DELETE', f'/api/channel/{i}', None, root)
        if tok: call('DELETE', f"/api/token/{tok['id']}", None, root)
        call('PUT', '/api/option/', {'key': 'ModelRatio', 'value': json.dumps(before)}, root)
    elif proc: proc.terminate()
file = os.path.join(HERE, 'sieves.json')
if mode == '--record': json.dump(found, open(file, 'w'), indent=1, sort_keys=True, ensure_ascii=False); print(len(found), 'recorded'); sys.exit()
want, bad = json.load(open(file)), 0
for name in want:
    d = differ(want[name], found.get(name))
    print('ok ' if not d else 'BAD', name)
    for x in d[:12]: print('     ', x)
    bad += bool(d)
print(bad, 'of', len(want), 'differ'); sys.exit(bad > 0)
