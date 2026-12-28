"""Fills an empty server with the same small data set, so screenshots can be compared.  usage: seed.py URL UPSTREAM_URL"""
import json, sys, time, urllib.request
BASE, UP = sys.argv[1:3]
def call(m, p, b=None, t=None):
    h = {"Content-Type": "application/json", **({"Authorization": "Bearer " + t} if t else {})}
    r = urllib.request.Request(BASE + p, method=m, headers=h, data=None if b is None else json.dumps(b).encode())
    with urllib.request.urlopen(r, timeout=20) as x:
        text = x.read().decode()
        return json.loads(text) if "json" in x.headers["content-type"] else text
P = "rootpass123"
call("POST", "/api/setup", {"username": "root", "password": P, "confirmPassword": P, "SelfUseModeEnabled": False, "DemoSiteEnabled": False})
t = call("POST", "/api/user/login", {"username": "root", "password": P})["data"]["access_token"]
def channel(name, kind, models, status=1, priority=0, base=UP):
    r = call("POST", "/api/channel/", {"mode": "single", "channel": {"name": name, "type": kind, "key": "sk-upstream", "base_url": base, "models": models, "group": "default", "groups": ["default"], "priority": priority, "weight": 0, "status": 1}}, t)
    assert r["success"], r
    if status != 1: call("POST", f"/api/channel/{r['data']['id']}/status", {"status": status}, t)
channel("OpenAI mock", 1, "gpt-4o,gpt-4o-mini")
channel("DeepSeek backup", 43, "deepseek-chat", status=2, priority=5)
channel("Local Ollama", 4, "llama3.1", base="http://127.0.0.1:11434")
def key(name, **k):
    r = call("POST", "/api/token/", {"name": name, "remain_quota": 0, "unlimited_quota": True, "expired_time": -1, "model_limits_enabled": False, "model_limits": "", "allow_ips": "", "group": "", **k}, t)
    assert r["success"], r
key("demo")
key("limited", unlimited_quota=False, remain_quota=5_000_000)
key("mini only", model_limits_enabled=True, model_limits="gpt-4o-mini")
i = next(x["id"] for x in call("GET", "/api/token/?p=1&size=20", t=t)["data"]["items"] if x["name"] == "demo")
k = call("POST", f"/api/token/{i}/key", {}, t)["data"]["key"]
for model, stream in (("gpt-4o-mini", False), ("gpt-4o", True), ("gpt-4o", False)):
    call("POST", "/v1/chat/completions", {"model": model, "stream": stream, "messages": [{"role": "user", "content": "Hello"}]}, "sk-" + k)
    time.sleep(1.1)
print("seeded", BASE)
