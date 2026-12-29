#!/usr/bin/env python3
"""Checks, on a throwaway database, how requests are passed on (thinking, limits, embeddings) and what they
cost (cache writes, group rules, the auto group). Usage: python3 tools/billing.py PATH_TO_SERVER_BINARY"""
import http.server, json, os, subprocess, sys, tempfile, threading, time, urllib.error, urllib.request

PORT, UP = 3292, 9132
seen, usage = [], {}

class Upstream(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        raw = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))))
        seen.append((self.path, raw))
        if '/fail/' in self.path or self.path.startswith('/fail'):
            self.send_response(500); self.send_header('Content-Length', '2'); self.end_headers(); self.wfile.write(b'{}'); return
        if 'batchEmbed' in self.path: body = {'embeddings': [{'values': [0.25, 1]} for _ in raw['requests']]}
        elif '/messages' in self.path: body = {'id': 'm', 'type': 'message', 'role': 'assistant', 'content': [{'type': 'text', 'text': 'hi'}], 'stop_reason': 'end_turn', 'usage': usage.get('c', {'input_tokens': 5, 'output_tokens': 2})}
        elif ':generate' in self.path: body = {'candidates': [{'content': {'role': 'model', 'parts': [{'text': 'hi'}]}, 'finishReason': 'STOP'}], 'usageMetadata': {'promptTokenCount': 5, 'candidatesTokenCount': 2}}
        else: body = {'id': 'x', 'object': 'chat.completion', 'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': 'hi'}, 'finish_reason': 'stop'}], 'usage': usage.get('o', {'prompt_tokens': 5, 'completion_tokens': 2})}
        data = json.dumps(body).encode()
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data)

def call(m, path, body=None, head={}):
    r = urllib.request.Request(f'http://127.0.0.1:{PORT}{path}', method=m, data=None if body is None else json.dumps(body).encode(), headers={'Content-Type': 'application/json', **head})
    try: return json.loads(urllib.request.urlopen(r).read())
    except urllib.error.HTTPError as e: return {'status': e.code, **json.loads(e.read())}

bad = 0
def check(name, ok, got=''):
    global bad
    print(('ok   ' if ok else 'FAIL ') + name + ('' if ok else f'  got {json.dumps(got)}'))
    bad += not ok

threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', UP), Upstream).serve_forever, daemon=True).start()
tmp = tempfile.mkdtemp()
server = subprocess.Popen([sys.argv[1]], env={**os.environ, 'PORT': str(PORT), 'SQLITE_PATH': tmp + '/t.db', 'WEB_DIR': tmp}, stderr=open(tmp + '/log', 'w'))
try:
    time.sleep(1)
    call('POST', '/api/setup', {'username': 'root', 'password': 'rootpass123', 'confirmPassword': 'rootpass123', 'SelfUseModeEnabled': True})
    R = {'Authorization': 'Bearer ' + call('POST', '/api/user/login', {'username': 'root', 'password': 'rootpass123'})['data']['access_token']}
    def put(**kv):
        r = call('PUT', '/api/option/batch', [{'key': k.replace('__', '.'), 'value': v if isinstance(v, str) else json.dumps(v)} for k, v in kv.items()], R)
        assert r['success'], r
    def channel(kind, models, group='default', **more):
        r = call('POST', '/api/channel', {'mode': 'single', 'channel': {'type': kind, 'name': models, 'key': 'k', 'base_url': f'http://127.0.0.1:{UP}/{kind}', 'models': models, 'group': group, **more}}, R)
        assert r['success'], r
    def key(name, group=''):
        call('POST', '/api/token', {'name': name, 'unlimited_quota': True, 'expired_time': -1, 'remain_quota': 0, 'group': group}, R)
        tid = next(t['id'] for t in call('GET', '/api/token', head=R)['data']['items'] if t['name'] == name)
        k = call('POST', f'/api/token/{tid}/key', head=R)['data']
        return {'Authorization': 'Bearer sk-' + (k['key'] if isinstance(k, dict) else k).removeprefix('sk-')}
    channel(1, 'gpt-5,gpt-5-high,gpt-4o,gpt-5.1,o3-mini,claude-opus-5')
    put(gemini__thinking_adapter_enabled='true')
    channel(20, 'router-model')
    channel(14, 'claude-opus-4-6,claude-sonnet-4-5,gpt-5-low', model_mapping=json.dumps({'gpt-5-low': 'claude-opus-4-6'}))
    channel(24, 'gemini-2.5-pro,gemini-3-pro,gemini-embedding-001')
    K = key('main')
    says = [{'role': 'user', 'content': 'hi'}]
    chat = lambda model, **more: (call('POST', '/v1/chat/completions', {'model': model, 'messages': says, **more}, K), seen[-1][1])[1]
    claude = lambda model, **more: (call('POST', '/v1/messages', {'model': model, 'max_tokens': 9000, 'messages': says, **more}, K), seen[-1][1])[1]

    # Thinking
    b = chat('gpt-5-high', max_tokens=50, temperature=0.5)
    check('a name sets the effort', (b['model'], b['reasoning_effort'], b.get('max_completion_tokens')) == ('gpt-5', 'high', 50) and 'max_tokens' not in b and 'temperature' not in b, b)
    b = chat('gpt-4o', reasoning_effort='low', max_tokens=50, temperature=0.5)
    check('other models keep their fields', (b['reasoning_effort'], b['max_tokens'], b['temperature']) == ('low', 50, 0.5), b)
    b = chat('gpt-5.1', reasoning={'effort': 'medium'})
    check("OpenRouter's object becomes an effort", b.get('reasoning_effort') == 'medium' and 'reasoning' not in b, b)
    b = chat('router-model', reasoning_effort='high')
    check('and an effort becomes the object', b.get('reasoning') == {'enabled': True, 'effort': 'high'} and 'reasoning_effort' not in b, b)
    b = chat('claude-opus-4-6', reasoning_effort='xhigh', temperature=0.5)
    check('effort for a Claude model that adapts', b.get('thinking') == {'type': 'adaptive'} and b.get('output_config') == {'effort': 'max'} and 'temperature' not in b, b)
    b = chat('claude-sonnet-4-5', reasoning_effort='medium', max_tokens=10000)
    check('effort for one that takes a budget', b.get('thinking') == {'type': 'enabled', 'budget_tokens': 5000}, b)
    b = chat('gpt-5-low')
    check('the name asked for counts behind a redirect', b['model'] == 'claude-opus-4-6' and b.get('output_config') == {'effort': 'low'}, b)
    b = claude('claude-sonnet-4-5-thinking-2048', temperature=0.5)
    check('a Claude name for a Claude channel', b['model'] == 'claude-sonnet-4-5' and b['thinking']['budget_tokens'] == 2048 and 'temperature' not in b, b)
    b = claude('claude-opus-5')
    check('a model that thinks unasked is copied', b.get('reasoning_effort') == 'high', b)
    b = claude('gemini-2.5-pro', thinking={'type': 'enabled', 'budget_tokens': 3000})
    check('a budget goes on to Gemini', b['generationConfig'].get('thinkingConfig') == {'thinkingBudget': 3000}, b)
    b = chat('gemini-3-pro', reasoning_effort='low')
    check('or a level', b['generationConfig'].get('thinkingConfig') == {'thinkingLevel': 'low'}, b)
    r = call('POST', '/v1beta/models/gemini-2.5-pro-thinking-512:generateContent', {'contents': [{'parts': [{'text': 'hi'}]}], 'generationConfig': {'topK': 3}}, K)
    p, b = seen[-1]
    check('a Gemini name for a Gemini channel', 'gemini-2.5-pro:' in p and b['generationConfig'] == {'topK': 3, 'thinkingConfig': {'thinkingBudget': 512, 'includeThoughts': True}}, [r, seen[-1]])
    n = len(seen); r = call('POST', '/v1/chat/completions', {'model': 'claude-opus-4-6', 'messages': says, 'reasoning_effort': 'huge'}, K)
    check('an unknown effort is refused', r.get('status') == 400 and len(seen) == n, r)

    # Embeddings
    r = call('POST', '/v1/embeddings', {'model': 'gemini-embedding-001', 'input': ['a', 'b'], 'dimensions': 2}, K)
    check('Gemini embeds', [d['embedding'] for d in r.get('data', [])] == [[0.25, 1], [0.25, 1]] and r['usage']['prompt_tokens'] > 0, r)
    check('with the size asked for', seen[-1][0].endswith('gemini-embedding-001:batchEmbedContents') and seen[-1][1]['requests'][1]['outputDimensionality'] == 2, seen[-1])
    r = call('POST', '/v1/embeddings', {'model': 'gemini-embedding-001', 'input': [{'type': 'image'}]}, K)
    check('pictures are refused', r.get('status') == 400, r)

    # Prices
    last = lambda: call('GET', '/api/log?p=1&page_size=1', head=R)['data']['items'][0]
    r = call('POST', '/api/models/price', {'model_name': 'claude-opus-4-6', 'input': 2, 'output': 10, 'cache_read': 0.2, 'cache_write': 3}, R)
    assert r['success'], r
    usage['c'] = {'input_tokens': 1000, 'cache_read_input_tokens': 1000, 'cache_creation_input_tokens': 2000, 'cache_creation': {'ephemeral_5m_input_tokens': 1000, 'ephemeral_1h_input_tokens': 1000}, 'output_tokens': 100}
    r = call('POST', '/v1/messages', {'model': 'claude-opus-4-6', 'max_tokens': 90, 'messages': says}, K); l = last(); o = json.loads(l['other'])
    # 1000 + 1000 * .1 + 1000 * 1.5 + 1000 * 1.5 * 1.6 + 100 * 5
    check('cache writes cost more', l['quota'] == 5500, l['quota'])
    check('and are in the log', (o['cache_creation_tokens'], o['cache_creation_tokens_5m'], o['cache_creation_tokens_1h'], round(o['cache_creation_ratio_1h'], 6)) == (2000, 1000, 1000, 2.4), o)
    r = call('POST', '/v1/chat/completions', {'model': 'claude-opus-4-6', 'messages': says}, K)
    check('callers in another format see them', r['usage']['prompt_tokens'] == 4000 and r['usage']['prompt_tokens_details'] == {'cached_tokens': 1000, 'cached_creation_tokens': 2000}, r['usage'])
    call('POST', '/v1/messages', {'model': 'claude-opus-4-6-thinking', 'max_tokens': 90, 'messages': says}, K)
    check('a name with an ending costs the same', last()['quota'] == 5500, last()['quota'])
    usage['c'] = {'input_tokens': 1000, 'output_tokens': 0}

    # Groups
    assert call('POST', '/api/models/price', {'model_name': 'claude-sonnet-4-5', 'input': 3, 'output': 15}, R)['success']
    put(GroupGroupRatio={'default': {'vip': 0.5}}, AutoGroups=['svip', 'vip', 'default'])
    channel(14, 'claude-sonnet-4-5', 'vip,svip')
    V = key('vip key', 'vip')
    call('POST', '/v1/messages', {'model': 'claude-sonnet-4-5', 'max_tokens': 90, 'messages': says}, V); l = last(); o = json.loads(l['other'])
    check('a special ratio replaces that of the group', l['group'] == 'vip' and l['quota'] == 750 and o['user_group_ratio'] == 0.5, l)
    check('and is told in the group list', call('GET', '/api/user/self/groups', head=R)['data']['vip']['ratio'] == 0.5)
    A = key('auto key', 'auto')
    call('POST', '/v1/messages', {'model': 'claude-sonnet-4-5', 'max_tokens': 90, 'messages': says}, A)
    check('auto takes the first open group with the model', last()['group'] == 'vip', last()['group'])
    call('POST', '/v1/messages', {'model': 'claude-opus-4-6', 'max_tokens': 90, 'messages': says}, A)
    check('and goes on when it has none', last()['group'] == 'default', last()['group'])
    check('lists the models of all', {'claude-sonnet-4-5', 'gpt-4o'} <= {m['id'] for m in call('GET', '/v1/models', head=A)['data']})
    put(**{'group_ratio_setting__group_special_usable_group': {'default': {'-:vip': '', '+:svip': 'For friends'}}})
    g = call('GET', '/api/user/self/groups', head=R)['data']
    check('visibility rules hide and show groups', 'vip' not in g and g['svip']['desc'] == 'For friends', g)
    call('POST', '/v1/messages', {'model': 'claude-sonnet-4-5', 'max_tokens': 90, 'messages': says}, A)
    check('auto follows them', last()['group'] == 'svip', last()['group'])

    # An auto order of the key itself
    put(**{'group_ratio_setting__group_special_usable_group': {}}, GroupGroupRatio={}, AutoGroups=['vip', 'default'], MaxTokenAutoGroups='2')
    r = call('GET', '/api/token/auto-groups', head=R)['data']
    check('the order of the settings is told', r == {'groups': ['vip', 'default'], 'max_count': 2}, r)
    new = lambda groups, **more: call('POST', '/api/token', {'name': 'own ' + '-'.join(groups), 'unlimited_quota': True, 'expired_time': -1, 'remain_quota': 0, 'group': 'auto', 'auto_groups': groups, **more}, R)
    check('a key lists no group twice', not new(['vip', 'vip'])['success'])
    check('nor more than allowed', not new(['vip', 'default', 'x'])['success'])
    check('nor one of others', 'unavailable' in new(['svip'])['message'])
    def own(groups, **more):
        assert new(groups, **more)['success']
        t = call('GET', '/api/token', head=R)['data']['items'][0]
        k = call('POST', f"/api/token/{t['id']}/key", head=R)['data']
        return t, {'Authorization': 'Bearer sk-' + (k['key'] if isinstance(k, dict) else k).removeprefix('sk-')}
    channel(1, 'both', 'default'); channel(1, 'both', 'vip', base_url=f'http://127.0.0.1:{UP}/fail')
    ask = lambda k: call('POST', '/v1/chat/completions', {'model': 'both', 'messages': says}, k)
    t, k = own(['default', 'vip'])
    check('a key keeps its order', t['auto_groups'] == ['default', 'vip'] and not t['cross_group_retry'], t)
    r = ask(k); check('and is served by it', 'choices' in r and last()['group'] == 'default', r)
    t, k = own(['vip', 'default']); r = ask(k)
    check('a failing group ends the request', r.get('status') == 500, r)
    t, k = own(['vip', 'default'], cross_group_retry=True); r = ask(k); l = last()
    check('unless the key goes on to the next', 'choices' in r and l['group'] == 'default', r)
    r = call('PUT', '/api/token', {**t, 'group': 'vip'}, R)['data']
    check('another group forgets the order', r['auto_groups'] is None and not r['cross_group_retry'], r)
finally:
    server.terminate()
print('all ok' if not bad else f'{bad} failed'); sys.exit(bool(bad))
