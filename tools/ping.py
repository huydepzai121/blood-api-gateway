#!/usr/bin/env python3
"""Checks, on a throwaway database, that a quiet stream gets its pings, between whole events only.
Usage: python3 tools/ping.py PATH_TO_SERVER_BINARY"""
import http.server, json, os, subprocess, sys, tempfile, threading, time, urllib.request
PORT, UP = 3293, 9134
bad = 0
def ok(name, yes, more=''):
    global bad
    bad += not yes; print('ok  ' if yes else 'FAIL', name, '' if yes else more)
class Upstream(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        text = json.loads(self.rfile.read(int(self.headers['Content-Length'])))['messages'][-1]['content']
        torn = 'torn' in str(text)
        self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
        event = lambda w, end=None: 'data: ' + json.dumps({'id': 'c', 'object': 'chat.completion.chunk', 'choices': [{'index': 0, 'delta': {'content': w}, 'finish_reason': end}]}) + '\n\n'
        first = event('one')
        for part in ([first[:20], first[20:]] if torn else [first]) + [event(' two', 'stop'), 'data: [DONE]\n\n']:
            self.wfile.write(part.encode()); self.wfile.flush()
            if part != 'data: [DONE]\n\n': time.sleep(2.5)
threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', UP), Upstream).serve_forever, daemon=True).start()
def call(m, path, body=None, head={}):
    r = urllib.request.Request(f'http://127.0.0.1:{PORT}{path}', method=m, data=None if body is None else json.dumps(body).encode(), headers={'Content-Type': 'application/json', **head})
    return urllib.request.urlopen(r).read().decode()
with tempfile.TemporaryDirectory() as d:
    server = subprocess.Popen([os.path.abspath(sys.argv[1])], env={**os.environ, 'PORT': str(PORT), 'SQLITE_PATH': d + '/p.db', 'WEB_DIR': d}, stdout=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try: call('GET', '/api/status'); break
            except OSError: time.sleep(.1)
        call('POST', '/api/setup', {'username': 'root', 'password': 'rootpass123', 'confirmPassword': 'rootpass123', 'SelfUseModeEnabled': True})
        me = {'Authorization': 'Bearer ' + json.loads(call('POST', '/api/user/login', {'username': 'root', 'password': 'rootpass123'}))['data']['access_token']}
        put = lambda k, v: json.loads(call('PUT', '/api/option/', {'key': k, 'value': v}, me))['success']
        call('POST', '/api/channel/', {'mode': 'single', 'channel': {'type': 1, 'name': 'u', 'key': 'k', 'base_url': f'http://127.0.0.1:{UP}', 'models': 'm', 'group': 'default'}}, me)
        call('POST', '/api/token/', {'name': 't', 'unlimited_quota': True, 'expired_time': -1}, me)
        key = json.loads(call('POST', f"/api/token/{json.loads(call('GET', '/api/token/?p=1', None, me))['data']['items'][0]['id']}/key", {}, me))['data']['key']
        user = {'Authorization': 'Bearer ' + key}
        ask = lambda path, text: call('POST', path, {'model': 'm', 'stream': True, 'max_tokens': 9, 'messages': [{'role': 'user', 'content': text}]}, user)
        ok('no pings unless wanted', 'PING' not in ask('/v1/chat/completions', 'hi'))
        ok('an interval below a second is refused', not put('general_setting.ping_interval_seconds', '0'))
        put('general_setting.ping_interval_enabled', 'true'); put('general_setting.ping_interval_seconds', '1')
        got = ask('/v1/chat/completions', 'hi')
        ok('two pauses of 2.5 seconds hold four pings', got.count(': PING\n\n') == 4, got)
        ok('and all events are whole', all(e.startswith(('data: ', ': PING')) for e in got.strip().split('\n\n')) and got.endswith('data: [DONE]\n\n'), got)
        got = ask('/v1/chat/completions', 'torn')
        ok('no ping inside a torn event', got.count(': PING\n\n') == 4 and got.startswith('data: {"id"') and '"one"' in got.split('\n\n')[0], got)
        got = ask('/v1/messages', 'hi')
        ok('Claude clients get them too', got.count(': PING\n\n') >= 4 and 'message_stop' in got, got)
    finally: server.terminate(); server.wait()
print(f'{bad} failed' if bad else 'all ok'); sys.exit(bad > 0)
