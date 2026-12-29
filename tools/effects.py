#!/usr/bin/env python3
"""Checks, on a throwaway database, that settings do what they say: invitation rewards, scheduled
channel tests, session affinity, model options, limits, legal texts and status pages.
Usage: python3 tools/effects.py PATH_TO_SERVER_BINARY"""
import http.server, json, os, subprocess, sys, tempfile, threading, time, urllib.error, urllib.request

PORT, UP = 3291, 9131
seen, mode = [], {'a': 'ok', 'b': 'ok'}

class Upstream(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status); self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data)
    def do_GET(self):
        if '/heartbeat/' in self.path:
            return self.send(200, {'heartbeatList': {'7': [{'status': 0}, {'status': 1}]}, 'uptimeList': {'7_24': 0.9975}})
        self.send(200, {'publicGroupList': [{'name': 'API', 'monitorList': [{'id': 7, 'name': 'Chat'}]}]})
    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get('Content-Length', 0))).decode()
        _, who, path = self.path.split('/', 2)
        seen.append((who, '/' + path, json.loads(raw), dict(self.headers), raw))
        if mode.get(who) == 'dead': return self.send(401, {'error': {'message': 'invalid key'}})
        if mode.get(who) == 'slow': time.sleep(1.5)
        if mode.get(who) == 'busy': return self.send(500, {'error': {'message': 'busy'}})
        if 'messages' in path and who == 'c':
            return self.send(200, {'id': 'm', 'type': 'message', 'role': 'assistant', 'content': [{'type': 'text', 'text': 'hi'}], 'stop_reason': 'end_turn', 'usage': {'input_tokens': 5, 'output_tokens': 2}})
        if who == 'g':
            return self.send(200, {'candidates': [{'content': {'role': 'model', 'parts': [{'text': 'hi'}]}, 'finishReason': 'STOP'}], 'usageMetadata': {'promptTokenCount': 5, 'candidatesTokenCount': 2}})
        if 'responses' in path:
            return self.send(200, {'id': 'r', 'object': 'response', 'status': 'completed', 'output': [], 'usage': {'input_tokens': 5, 'output_tokens': 2}})
        self.send(200, {'id': 'x', 'object': 'chat.completion', 'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': 'hi'}, 'finish_reason': 'stop'}], 'usage': {'prompt_tokens': 5, 'completion_tokens': 2}})

def call(m, path, body=None, head={}):
    r = urllib.request.Request(f'http://127.0.0.1:{PORT}{path}', method=m, data=None if body is None else json.dumps(body).encode(), headers={'Content-Type': 'application/json', **head})
    try: return json.loads(urllib.request.urlopen(r).read())
    except urllib.error.HTTPError as e: return json.loads(e.read())

def login(u, p):
    return {'Authorization': 'Bearer ' + call('POST', '/api/user/login', {'username': u, 'password': p})['data']['access_token']}

bad = 0
def check(name, ok, got=''):
    global bad
    print(('ok   ' if ok else 'FAIL ') + name + ('' if ok else f'  got {got}'))
    bad += not ok

def until(f, seconds=12):
    end = time.time() + seconds
    while time.time() < end:
        if f(): return True
        time.sleep(.3)
    return False

threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', UP), Upstream).serve_forever, daemon=True).start()
tmp = tempfile.mkdtemp()
server = subprocess.Popen([sys.argv[1]], env={**os.environ, 'PORT': str(PORT), 'SQLITE_PATH': tmp + '/t.db', 'WEB_DIR': tmp}, stderr=open(tmp + '/log', 'w'))
try:
    time.sleep(1)
    call('POST', '/api/setup', {'username': 'root', 'password': 'rootpass123', 'confirmPassword': 'rootpass123', 'SelfUseModeEnabled': True})
    R = login('root', 'rootpass123')
    def put(**kv):
        r = call('PUT', '/api/option/batch', [{'key': k.replace('__', '.'), 'value': v if isinstance(v, str) else json.dumps(v)} for k, v in kv.items()], R)
        assert r['success'], r

    # Invitations
    code = call('GET', '/api/user/aff', head=R)['data']
    put(QuotaForNewUser='1000', QuotaForInviter='600000', QuotaForInvitee='2000')
    call('POST', '/api/user/register', {'username': 'early', 'password': 'password1', 'aff_code': code})
    me = lambda h: call('GET', '/api/user/self', head=h)['data']
    check('no reward before the payment terms are accepted', me(R)['aff_quota'] == 0 and me(login('early', 'password1'))['quota'] == 1000)
    call('POST', '/api/option/payment_compliance', {'confirmed': True}, R)
    call('POST', '/api/user/register', {'username': 'guest', 'password': 'password1', 'aff_code': code})
    G = login('guest', 'password1'); g, r = me(G), me(R)
    check('the invited person gets both bonuses', g['quota'] == 3000 and g['inviter_id'] == r['id'], g)
    check('the inviter is credited', (r['aff_count'], r['aff_quota'], r['aff_history_quota']) == (1, 600000, 600000), r)
    check('too little cannot be transferred', not call('POST', '/api/user/aff_transfer', {'quota': 1000}, R)['success'])
    check('nor more than there is', not call('POST', '/api/user/aff_transfer', {'quota': 700000}, R)['success'])
    check('rewards move to the balance', call('POST', '/api/user/aff_transfer', {'quota': 600000}, R)['success'] and me(R)['quota'] == r['quota'] + 600000 and me(R)['aff_quota'] == 0)
    check('and only once', not call('POST', '/api/user/aff_transfer', {'quota': 600000}, R)['success'])
    logs = [l['content'] for l in call('GET', '/api/log/self', head=G)['data']['items']]
    check('both bonuses are in the log', any('sign-up bonus' in l for l in logs) and any('Invitation code bonus' in l for l in logs), logs)

    # Channels
    def channel(name, kind, models, priority=0):
        return call('POST', '/api/channel', {'mode': 'single', 'channel': {'type': kind, 'name': name, 'key': 'k', 'base_url': f'http://127.0.0.1:{UP}/{name}', 'models': models, 'group': 'default', 'priority': priority}}, R)['data']['id']
    a, b = channel('a', 1, 'gpt-x', 5), channel('b', 1, 'gpt-x')
    c, gm = channel('c', 14, 'claude-x'), channel('g', 24, 'gemini-2.5-x-thinking,gemini-draw')
    call('POST', '/api/token', {'name': 't', 'unlimited_quota': True, 'expired_time': -1, 'remain_quota': 0}, R)
    tid = call('GET', '/api/token', head=R)['data']['items'][0]['id']
    k = call('POST', f'/api/token/{tid}/key', head=R)['data']
    K = {'Authorization': 'Bearer sk-' + (k['key'] if isinstance(k, dict) else k).removeprefix('sk-')}
    ask = lambda who: call('POST', '/v1/responses', {'model': 'gpt-x', 'input': 'hi', 'prompt_cache_key': who}, K)
    last = lambda: seen[-1]

    # Session affinity
    put(RetryTimes='1')
    ask('s1'); check('first turn goes to the best channel', last()[0] == 'a', last()[0])
    mode['a'] = 'busy'; ask('s1'); mode['a'] = 'ok'
    ask('s1'); check('the session stays where it was answered', last()[0] == 'b', last()[0])
    ask('s2'); check('other sessions are not tied to it', last()[0] == 'a', last()[0])
    put(channel_affinity_setting__session_mode='strict')
    mode['b'] = 'busy'; n = len(seen); r = ask('s1'); mode['b'] = 'ok'
    check('a strict session does not move on', len(seen) == n + 1 and 'error' in r, r)
    call('POST', f'/api/channel/{b}/status', {'status': 2}, R)
    check('a strict session fails without its channel', ask('s1').get('error', {}).get('code') == 'strict_session_binding_unavailable')
    call('POST', f'/api/channel/{b}/status', {'status': 1}, R)
    put(channel_affinity_setting__session_mode='off')

    # Model options
    put(claude__model_headers_settings={'claude-x': {'anthropic-beta': ['one', 'two']}}, gemini__thinking_adapter_enabled='true', gemini__supported_imagine_models=['gemini-draw'])
    chat = lambda model, **more: call('POST', '/v1/chat/completions', {'model': model, 'messages': [{'role': 'user', 'content': 'hi'}], **more}, K)
    call('POST', '/v1/messages', {'model': 'claude-x', 'max_tokens': 9, 'messages': [{'role': 'user', 'content': 'hi'}]}, {**K, 'anthropic-beta': 'two,three'})
    head = {x.lower(): v for x, v in last()[3].items()}
    check('Claude headers are joined', head.get('anthropic-beta') == 'two,three,one', head.get('anthropic-beta'))
    chat('gemini-2.5-x-thinking', max_tokens=1000)
    check('Gemini thinks for its share', last()[2]['generationConfig'].get('thinkingConfig', {}).get('thinkingBudget') == 600, last()[2])
    put(global__thinking_model_blacklist=['gemini-2.5-x-thinking'])
    chat('gemini-2.5-x-thinking', max_tokens=1000)
    check('names on the exception list are kept whole', 'gemini-2.5-x-thinking:' in last()[1] and 'thinkingConfig' not in last()[2]['generationConfig'], last()[1])
    chat('gemini-draw')
    check('drawing models are asked for pictures', last()[2]['generationConfig'].get('responseModalities') == ['TEXT', 'IMAGE'], last()[2])
    put(global__pass_through_request_enabled='true')
    chat('gpt-x', odd={'b': 1, 'a': 2}); check('requests pass through unchanged', '"odd": {"b": 1, "a": 2}' in last()[4] and last()[4].startswith('{"model": "gpt-x"'), last()[4])

    # Balance endpoints
    sub, use = call('GET', '/v1/dashboard/billing/subscription', head=K), call('GET', '/dashboard/billing/usage', head=K)
    check('OpenAI balance endpoints answer', sub.get('object') == 'billing_subscription' and use.get('object') == 'list', (sub, use))
    check('and need a key', 'error' in call('GET', '/v1/dashboard/billing/usage'))

    # Limits, dashboard, legal texts
    put(log_setting__max_range_days='7', legal__user_agreement='# Rules', DataExportEnabled='false')
    now = int(time.time())
    check('long log ranges are refused', not call('GET', f'/api/log/self?start_timestamp={now - 30 * 86400}', head=R)['success'])
    check('short ones are not', call('GET', f'/api/log/self?start_timestamp={now - 86400}', head=R)['success'])
    check('dashboard data can be switched off', call('GET', f'/api/data/self?start_timestamp=0&end_timestamp={now}', head=R)['data'] == [])
    st = call('GET', '/api/status')['data']
    check('the agreement is announced', st['user_agreement_enabled'] and not st['privacy_policy_enabled'] and call('GET', '/api/user-agreement')['data'] == '# Rules')

    # Status pages and scheduled tests
    put(console_setting__uptime_kuma_enabled='true', list__uptime=[{'category': 'Core', 'url': f'http://127.0.0.1:{UP}/', 'slug': 'main'}])
    up = lambda: call('GET', '/api/uptime/status', head=R)['data']
    check('status pages reach the dashboard', until(lambda: up()) and up()[0]['monitors'][0] == {'name': 'Chat', 'uptime': 0.9975, 'status': 1, 'group': 'API'}, up())
    state = lambda i: call('GET', f'/api/channel/{i}', head=R)['data']['status']
    mode['a'] = 'dead'; mode['b'] = 'slow'
    put(AutomaticDisableChannelEnabled='true', ChannelDisableThreshold='1', monitor_setting__auto_test_channel_minutes='0.1', monitor_setting__auto_test_channel_enabled='true')
    check('a failing channel is turned off', until(lambda: state(a) == 3, 25), state(a))
    check('a slow channel is turned off', until(lambda: state(b) == 3, 25), state(b))
    check('healthy ones stay on', state(c) == 1 and state(gm) == 1, (state(c), state(gm)))
    mode['a'] = 'ok'; time.sleep(8)
    check('it stays off until recovery is allowed', state(a) == 3)
    put(AutomaticEnableChannelEnabled='true')
    check('a recovered channel is turned on', until(lambda: state(a) == 1, 25), state(a))
    call('POST', f'/api/channel/{c}/status', {'status': 2}, R); time.sleep(5); n = len([s for s in seen if s[0] == 'c']); time.sleep(12)
    check('channels turned off by hand are left alone', state(c) == 2 and len([s for s in seen if s[0] == 'c']) == n)
finally:
    server.terminate()
    code = server.wait(10)
    print('server log:', open(tmp + '/log').read())
check('the server stops cleanly', code in (0, -15), code)
print('all good' if not bad else f'{bad} failed'); sys.exit(bool(bad))
