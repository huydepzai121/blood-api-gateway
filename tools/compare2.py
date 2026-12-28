"""Runs the account, code and dashboard requests against both servers after seed2.py.  usage: compare2.py ORIGINAL_URL REBUILD_URL"""
import json, sys, time, urllib.request, urllib.error
A, B = sys.argv[1:3]
P = "rootpass123"
def call(base, m, p, b=None, t=None, proof=None):
    h = {"Content-Type": "application/json", **({"Authorization": "Bearer " + t} if t else {}), **({"X-Security-Proof": proof} if proof else {})}
    r = urllib.request.Request(base + p, method=m, headers=h, data=None if b is None else json.dumps(b).encode())
    try:
        with urllib.request.urlopen(r, timeout=20) as x: return x.status, json.loads(x.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b"null")
tok = {b: call(b, "POST", "/api/user/login", {"username": "root", "password": P})[1]["data"]["access_token"] for b in (A, B)}
alice = {b: call(b, "POST", "/api/user/login", {"username": "alice", "password": "alicepass1"})[1]["data"]["access_token"] for b in (A, B)}
bad = 0
def keys(v): return sorted(v) if isinstance(v, dict) else [keys(v[0])] if isinstance(v, list) and v else type(v).__name__
def both(name, m, p, body=None, look=None, t=tok, proof=None):
    global bad
    r = [call(b, m, p, body, t[b], proof[b] if proof else None) for b in (A, B)]
    if look is None: look = lambda j: {"message": j.get("message"), "success": j.get("success"), "code": j.get("code"), "keys": keys(j.get("data"))}
    v = [(c, look(j)) for c, j in r]
    same = v[0] == v[1]; bad += not same
    print("same" if same else "DIFF", name, "" if same else f"\n   {str(v[0])[:700]}\n   {str(v[1])[:700]}")
    return r
def proof(scope, context): return {b: call(b, "POST", "/api/verify", {"method": "password", "scope": scope, "context": context, "password": P}, tok[b])[1]["data"]["proof_token"] for b in (A, B)}
rows = lambda *f: lambda j: (j["data"]["total"], [[x[k] for k in f] for x in j["data"]["items"]])
U = rows("id", "username", "display_name", "role", "status", "quota", "group")
both("users shape", "GET", "/api/user/?p=1&page_size=20", look=lambda j: keys(j["data"]["items"][:1]))
both("users", "GET", "/api/user/?p=1&page_size=20", look=U)
for q in ("keyword=ali", "keyword=2", "role=10", "status=2", "group=vip", "keyword=%25", "status=-1"): both("users " + q, "GET", "/api/user/search?p=1&page_size=20&" + q, look=U)
both("users by name", "GET", "/api/user/?p=1&page_size=20&sort_by=username&sort_order=asc", look=U)
both("user 2", "GET", "/api/user/2")
both("user 99", "GET", "/api/user/99", look=lambda j: j["success"])
both("users as alice", "GET", "/api/user/", t=alice, look=lambda j: j["success"])
both("manage without proof", "POST", "/api/user/manage", {"id": 2, "action": "disable"})
pr = proof("admin.user.manage", {"user_id": 2, "action": "disable"})
both("proof for another action", "POST", "/api/user/manage", {"id": 2, "action": "promote"}, proof=pr)
pr = proof("admin.user.manage", {"user_id": 2, "action": "promote"})
both("promote", "POST", "/api/user/manage", {"id": 2, "action": "promote"}, proof=pr, look=lambda j: (j["success"], j.get("data", {}).get("role")))
both("proof used twice", "POST", "/api/user/manage", {"id": 2, "action": "demote"}, proof=pr)
both("promote again", "POST", "/api/user/manage", {"id": 2, "action": "promote"})
both("demote", "POST", "/api/user/manage", {"id": 2, "action": "demote"}, proof=proof("admin.user.manage", {"user_id": 2, "action": "demote"}), look=lambda j: (j["success"], j.get("data", {}).get("role")))
both("demote user", "POST", "/api/user/manage", {"id": 2, "action": "demote"})
both("disable root", "POST", "/api/user/manage", {"id": 1, "action": "disable"})
both("bad action", "POST", "/api/user/manage", {"id": 2, "action": "x"})
both("quota zero", "POST", "/api/user/manage", {"id": 2, "action": "add_quota", "mode": "add", "value": 0})
both("quota subtract", "POST", "/api/user/manage", {"id": 2, "action": "add_quota", "mode": "subtract", "value": 100})
both("quota override", "POST", "/api/user/manage", {"id": 2, "action": "add_quota", "mode": "override", "value": 5000000})
both("wrong password", "POST", "/api/verify", {"method": "password", "scope": "admin.user.manage", "context": {"user_id": 2, "action": "disable"}, "password": "nope"})
both("verify methods", "GET", "/api/verify/methods?scope=admin.user.delete", look=lambda j: j["data"])
both("create same name", "POST", "/api/user/", {"username": "alice", "password": "alicepass1", "role": 1}, look=lambda j: j["success"])
both("create root", "POST", "/api/user/", {"username": "eve", "password": "alicepass1", "role": 100})
both("edit user", "PUT", "/api/user/", {"id": 2, "username": "alice", "display_name": "Alice Nguyen", "group": "default", "remark": "note"})
both("remark", "GET", "/api/user/2", look=lambda j: j["data"].get("remark"))
both("edit password, no proof", "PUT", "/api/user/", {"id": 2, "username": "alice", "password": "newpass123"})
both("delete without proof", "POST", "/api/user/4/delete")
C = rows("id", "name", "quota", "status", "expired_time", "used_user_id")
both("codes shape", "GET", "/api/redemption/?p=1&page_size=20", look=lambda j: keys(j["data"]["items"][:1]))
for q in ("", "keyword=wel", "keyword=1", "status=1", "status=2", "status=3", "status=expired"): both("codes " + q, "GET", f"/api/redemption/search?p=1&page_size=20&{q}", look=C)
for n, b in {"no name": {"name": "", "quota": 1, "count": 1}, "long name": {"name": "x" * 21, "quota": 1, "count": 1}, "no count": {"name": "x", "quota": 1, "count": 0}, "101": {"name": "x", "quota": 1, "count": 101}, "no quota": {"name": "x", "quota": 0, "count": 1}, "past": {"name": "x", "quota": 1, "count": 1, "expired_time": 5}}.items(): both("code " + n, "POST", "/api/redemption/", b)
both("code edit", "PUT", "/api/redemption/", {"id": 1, "name": "welcome", "quota": 500000, "expired_time": 0})
both("redeem nonsense", "POST", "/api/user/topup", {"key": "x"})
both("topup log", "GET", "/api/log/?p=1&page_size=50&type=1", look=lambda j: [x["content"] for x in j["data"]["items"]][-2:])
both("aff", "GET", "/api/user/aff", look=lambda j: len(j["data"]))
both("sessions", "GET", "/api/user/sessions")
n = int(time.time())
D = lambda j: sorted((x["username"], x["model_name"], x["count"], x["quota"], x["token_used"], x["created_at"] % 3600) for x in j["data"])
for p in ("/api/data/", "/api/data/users", "/api/data/self"): both(p, "GET", f"{p}?start_timestamp={n - 86400}&end_timestamp={n}", look=D)
print("differences:", bad)
