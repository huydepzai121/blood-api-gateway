// A stand-in for GitHub, Discord, Linux DO and an OpenID Connect provider. It checks what the gateway sends and
// hands out the person named by the code, such as code "ann". Run: node tools/mock-oauth.cjs [port]
const http = require('http');
const port = +(process.argv[2] || 9140);
const secret = 'client-secret';
http.createServer((q, r) => {
  let body = '';
  q.on('data', d => body += d).on('end', () => {
    const say = (status, data) => { r.writeHead(status, { 'content-type': 'application/json' }); r.end(JSON.stringify(data)); };
    const url = new URL(q.url, 'http://x');
    const [, who, what] = url.pathname.split('/');
    if (what === 'authorize') {
      // The visit of the browser: comes back at once, as if the person had agreed.
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('code', 'ann');
      back.searchParams.set('state', url.searchParams.get('state'));
      r.writeHead(302, { location: back.href });
      return r.end();
    }
    if (what === 'token') {
      let f, ok;
      if (who === 'github') { f = JSON.parse(body); ok = f.client_secret === secret && f.client_id === 'client-id'; }
      else {
        f = Object.fromEntries(new URLSearchParams(body));
        ok = f.grant_type === 'authorization_code' && f.redirect_uri.endsWith(who === 'linuxdo' ? '/api/oauth/linuxdo' : `/oauth/${who}`)
          && (who === 'linuxdo' ? q.headers.authorization === 'Basic ' + Buffer.from('client-id:' + secret).toString('base64') : f.client_secret === secret);
      }
      if (!ok || f.code === 'wrong') return say(200, { error: 'bad_verification_code' });
      return say(200, { access_token: `${who}-${f.code}`, token_type: 'bearer' });
    }
    const name = (q.headers.authorization || '').replace(`Bearer ${who}-`, '');
    if (!name || name.includes(' ')) return say(401, { message: 'Bad credentials' });
    const id = [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 1e9, 7);
    if (name === 'nobody') return say(200, {});
    if (who === 'github') return say(200, { id, login: name, name: null, email: `${name}@${who}.test` });
    if (who === 'discord') return say(200, { id: `${id}`, username: name, global_name: name.toUpperCase() });
    if (who === 'linuxdo') return say(200, { id, username: name, name: '', trust_level: name === 'newbie' ? 0 : 3 });
    return say(200, { sub: `sub-${id}`, preferred_username: name, name: `${name} of OIDC`, email: `${name}@${who}.test` });
  });
}).listen(port, '127.0.0.1');
