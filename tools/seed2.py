"""Adds users, redemption codes and a top-up to a server filled by seed.py.  usage: seed2.py URL"""
import json, sys, urllib.request
BASE = sys.argv[1]
def call(m, p, b=None, t=None, proof=None):
    h = {"Content-Type": "application/json", **({"Authorization": "Bearer " + t} if t else {}), **({"X-Security-Proof": proof} if proof else {})}
    r = urllib.request.Request(BASE + p, method=m, headers=h, data=None if b is None else json.dumps(b).encode())
    try:
        with urllib.request.urlopen(r, timeout=20) as x: return json.loads(x.read())
    except urllib.error.HTTPError as e: return {"status": e.code, **json.loads(e.read() or b"{}")}
P = "rootpass123"
t = call("POST", "/api/user/login", {"username": "root", "password": P})["data"]["access_token"]
def must(r):
    assert r.get("success"), r
    return r.get("data")
def proof(scope, context):
    return must(call("POST", "/api/verify", {"method": "password", "scope": scope, "context": context, "password": P}, t))["proof_token"]
if __name__ == "__main__":
    must(call("POST", "/api/option/payment_compliance", {"confirmed": True}, t))
    must(call("POST", "/api/user/", {"username": "alice", "password": "alicepass1", "display_name": "Alice Nguyen", "role": 1}, t))
    must(call("POST", "/api/user/", {"username": "bob", "password": "bobpass123", "display_name": "", "role": 1}, t))
    must(call("POST", "/api/user/", {"username": "carol", "password": "carolpass1", "display_name": "Carol", "role": 10}, t, proof("admin.user.create", {"role": 10})))
    ids = {u["username"]: u["id"] for u in must(call("GET", "/api/user/?p=1&page_size=20", t=t))["items"]}
    must(call("POST", "/api/user/manage", {"id": ids["alice"], "action": "add_quota", "mode": "add", "value": 5_000_000}, t))
    must(call("POST", "/api/user/manage", {"id": ids["bob"], "action": "disable"}, t, proof("admin.user.manage", {"user_id": ids["bob"], "action": "disable"})))
    must(call("POST", "/api/redemption/", {"name": "welcome", "quota": 500_000, "count": 2, "expired_time": 0}, t))
    codes = must(call("POST", "/api/redemption/", {"name": "vip gift", "quota": 5_000_000, "count": 1, "expired_time": 0}, t))
    must(call("POST", "/api/user/topup", {"key": codes[0]}, t))
    print("seeded", BASE)
