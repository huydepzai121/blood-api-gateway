"""Runs the same requests against the original New API and this one, and prints where the answers differ.

usage: compare.py ORIGINAL_URL REBUILD_URL UPSTREAM_URL
Both servers must be empty of anything you care about: the script makes a root account, a channel and keys.
"""
import json, sys, time, urllib.request, urllib.error

ORIG, OURS, UP = sys.argv[1:4]
PASSWORD = "rootpass123"

def call(base, method, path, body=None, token=None, raw=False, extra=None):
    h = {"Content-Type": "application/json", **(extra or {})}
    if token: h["Authorization"] = "Bearer " + token
    r = urllib.request.Request(base + path, method=method, headers=h, data=None if body is None else json.dumps(body).encode())
    try:
        with urllib.request.urlopen(r, timeout=20) as x: code, data, hd = x.status, x.read(), x.headers
    except urllib.error.HTTPError as e: code, data, hd = e.code, e.read(), e.headers
    if raw: return code, data.decode(), hd
    try: return code, json.loads(data), hd
    except ValueError: return code, data.decode()[:300], hd

def shape(v, at=""):
    """Every key path with its JSON type."""
    out = {}
    if isinstance(v, dict):
        for k, x in v.items(): out.update(shape(x, f"{at}.{k}"))
        if not v: out[at] = "object"
    elif isinstance(v, list):
        out[at] = "list"
        if v: out.update(shape(v[0], at + "[]"))
    else: out[at] = "null" if v is None else "bool" if isinstance(v, bool) else "number" if isinstance(v, (int, float)) else "string"
    return out

bad = 0
def report(name, a, b, values=()):
    global bad
    sa, sb = shape(a[1]), shape(b[1])
    notes = []
    if a[0] != b[0]: notes.append(f"status {a[0]} vs {b[0]}")
    missing = [k for k in sa if k not in sb]
    extra = [k for k in sb if k not in sa]
    types = [f"{k}: {sa[k]} vs {sb[k]}" for k in sa if k in sb and sa[k] != sb[k]]
    if missing: notes.append("missing " + " ".join(missing))
    if extra: notes.append("extra " + " ".join(extra))
    if types: notes.append("types " + "; ".join(types))
    for v in values:
        x, y = v(a[1]), v(b[1])
        if x != y: notes.append(f"value {x!r} vs {y!r}")
    if notes: bad += 1
    print(("DIFF " if notes else "same ") + name + "".join("\n     " + n for n in notes))

def prepare(base):
    call(base, "POST", "/api/setup", {"username": "root", "password": PASSWORD, "confirmPassword": PASSWORD, "SelfUseModeEnabled": False, "DemoSiteEnabled": False})
    code, r, _ = call(base, "POST", "/api/user/login", {"username": "root", "password": PASSWORD})
    return r["data"]["access_token"]

tok = {b: prepare(b) for b in (ORIG, OURS)}
def both(name, method, path, body=None, auth=True, values=(), key=None, mk=None, extra=None):
    res = []
    for b in (ORIG, OURS):
        p, d = (mk(b) if mk else (path, body))
        res.append(call(b, method, p, d, key[b] if key else tok[b] if auth else None, extra=extra))
    report(name, *res, values=values)
    return dict(zip((ORIG, OURS), res))

stamp = str(int(time.time()))
msg = lambda j: j.get("message") if isinstance(j, dict) else j
ok = lambda j: j.get("success") if isinstance(j, dict) else j
total = lambda j: j["data"]["total"]

both("status", "GET", "/api/status", auth=False)
both("setup", "GET", "/api/setup", auth=False)
both("wrong password", "POST", "/api/user/login", {"username": "root", "password": "nope12345"}, auth=False, values=[msg, ok])
both("self", "GET", "/api/user/self", values=[lambda j: j["data"]["role"]])
both("self, no token", "GET", "/api/user/self", auth=False, values=[msg])
both("groups", "GET", "/api/group/", values=[lambda j: sorted(j["data"])])
both("self groups", "GET", "/api/user/self/groups")
both("user models", "GET", "/api/user/models")
ch = {"mode": "single", "channel": {"name": "cmp" + stamp, "type": 1, "key": "sk-upstream", "base_url": UP, "models": "gpt-4o,gpt-4o-mini", "group": "default", "groups": ["default"], "priority": 0, "weight": 0, "status": 1}}
both("add channel", "POST", "/api/channel/", ch, values=[msg, ok])
ls = both("channels", "GET", "/api/channel/?p=1&page_size=20&sort_by=priority&sort_order=desc")
cid = {b: next(c["id"] for c in ls[b][1]["data"]["items"] if c["name"] == "cmp" + stamp) for b in ls}
both("channel search", "GET", f"/api/channel/search?keyword=cmp{stamp}&p=1&page_size=20", values=[total])
both("channel", "GET", "", mk=lambda b: (f"/api/channel/{cid[b]}", None))
both("disable channel", "POST", "", mk=lambda b: (f"/api/channel/{cid[b]}/status", {"status": 2}), values=[msg, ok, lambda j: j["data"]])
both("enable channel", "POST", "", mk=lambda b: (f"/api/channel/{cid[b]}/status", {"status": 1}), values=[msg, ok, lambda j: j["data"]])
tk = {"name": "cmp" + stamp, "remain_quota": 0, "unlimited_quota": True, "expired_time": -1, "model_limits_enabled": False, "model_limits": "", "allow_ips": "", "group": ""}
both("add key", "POST", "/api/token/", tk, values=[msg, ok])
both("add poor key", "POST", "/api/token/", {**tk, "name": "poor" + stamp, "unlimited_quota": False, "remain_quota": 0}, values=[msg, ok])
both("add limited key", "POST", "/api/token/", {**tk, "name": "lim" + stamp, "model_limits_enabled": True, "model_limits": "gpt-4o"}, values=[msg, ok])
both("status through edit", "PUT", "", mk=lambda b: ("/api/channel/", {"id": cid[b], "status": 2}), values=[msg, ok])
ls = both("keys", "GET", "/api/token/?p=1&size=20")
def key_of(name):
    out = {}
    for b in (ORIG, OURS):
        i = next(t["id"] for t in ls[b][1]["data"]["items"] if t["name"] == name + stamp)
        out[b] = "sk-" + call(b, "POST", f"/api/token/{i}/key", {}, tok[b])[1]["data"]["key"]
    return out
key, poor, lim = key_of("cmp"), key_of("poor"), key_of("lim")
both("key search", "GET", f"/api/token/search?keyword=cmp{stamp}&token=&p=1&size=20", values=[total])

chat = {"model": "gpt-4o", "messages": [{"role": "user", "content": "Hello"}]}
both("chat", "POST", "/v1/chat/completions", chat, key=key, values=[lambda j: j["usage"]["total_tokens"]])
code = lambda j: (j["error"].get("code"), j["error"].get("type"))
import re
emsg = lambda j: re.sub(r"request id: \w+", "request id", j["error"]["message"]).strip()
both("chat, bad key", "POST", "/v1/chat/completions", chat, key={ORIG: "sk-bad", OURS: "sk-bad"}, values=[code, emsg])
both("chat, no key", "POST", "/v1/chat/completions", chat, auth=False, values=[code, emsg])
both("chat, unknown model", "POST", "/v1/chat/completions", {**chat, "model": "nope"}, key=key, values=[code, emsg])
both("chat, empty key", "POST", "/v1/chat/completions", chat, key=poor, values=[code, emsg])
both("chat, model not allowed", "POST", "/v1/chat/completions", {**chat, "model": "gpt-4o-mini"}, key=lim, values=[code, emsg])
both("chat, no model", "POST", "/v1/chat/completions", {"messages": []}, key=key, values=[code, emsg])
both("models", "GET", "/v1/models", key=key)
for usage in (False, True):
    body = {**chat, "model": "gpt-4o-mini", "stream": True, **({"stream_options": {"include_usage": True}} if usage else {})}
    got = {b: call(b, "POST", "/v1/chat/completions", body, key[b], raw=True) for b in (ORIG, OURS)}
    norm = {b: [("usage" in l and '"usage":{' in l.replace(" ", ""), l == "data: [DONE]") for l in got[b][1].splitlines() if l.startswith("data:")] for b in got}
    same = norm[ORIG] == norm[OURS] and got[ORIG][0] == got[OURS][0]
    bad += not same
    print(("same " if same else "DIFF ") + f"stream usage={usage} type={got[OURS][2].get('content-type')}" + ("" if same else f"\n{got[ORIG][1]}\n---\n{got[OURS][1]}"))
time.sleep(1.5)
now = int(time.time())
q = f"p=1&page_size=100&start_timestamp={now-3600}&end_timestamp={now+3600}&token_name=cmp{stamp}"
quotas = lambda j: [(l["model_name"], l["quota"], l["prompt_tokens"], l["completion_tokens"], l["is_stream"]) for l in j["data"]["items"] if l["type"] == 2]
both("logs", "GET", "/api/log/?type=0&" + q, values=[quotas])
both("log totals", "GET", "/api/log/stat?type=2&" + q, values=[lambda j: j["data"]["quota"]])
both("own logs", "GET", "/api/log/self?type=0&" + q, values=[quotas])
both("delete channel", "DELETE", "", mk=lambda b: (f"/api/channel/{cid[b]}", None), values=[msg, ok])
both("unknown api", "GET", "/api/nothing-here", values=[msg])
print(f"\n{bad} differences")
