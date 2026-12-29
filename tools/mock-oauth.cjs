// A stand-in for GitHub, Discord, Linux DO, an OpenID Connect provider, Telegram, a provider the administrator adds
// ("corp", with an odd reply and a secret in the header) and the helper server for WeChat. It checks what the gateway
// sends and hands out the person named by the code, such as code "ann". Run: node tools/mock-oauth.cjs [port]
const http = require('http');
const crypto = require('crypto');
const port = +(process.argv[2] || 9140);
const secret = 'client-secret';
const signer = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = v => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const visits = new Map();
const idToken = (who, name, id) => {
  const now = Math.floor(Date.now() / 1000);
  const text = b64({ alg: 'RS256', kid: 'k1' }) + '.' + b64({ iss: `http://127.0.0.1:${port}/telegram`, aud: name === 'other' ? 'someone-else' : 'client-id', exp: now + (name === 'late' ? -5 : 300), iat: now, sub: `s-${id}`, id, name: `${name} of Telegram`, preferred_username: name });
  return text + '.' + crypto.sign('sha256', Buffer.from(name === 'forged' ? 'x' : text), signer.privateKey).toString('base64url');
};
http.createServer((q, r) => {
  let body = '';
  q.on('data', d => body += d).on('end', () => {
    const say = (status, data) => { r.writeHead(status, { 'content-type': 'application/json' }); r.end(JSON.stringify(data)); };
    const url = new URL(q.url, 'http://x');
    const [, who, what] = url.pathname.split('/');
    if (url.pathname === '/qr.svg') { r.writeHead(200, { 'content-type': 'image/svg+xml' }); return r.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path fill="#fff" d="M0 0h8v8H0z"/><path d="M1 1h2v2H1zM5 1h2v2H5zM1 5h2v2H1zM4 4h1v1H4zM6 6h1v1H6z"/></svg>'); }
    if (url.pathname === '/corp/.well-known/openid-configuration') {
      const at = `http://127.0.0.1:${port}/corp`;
      return say(200, { issuer: at, authorization_endpoint: `${at}/authorize`, token_endpoint: `${at}/token`, userinfo_endpoint: `${at}/user`, scopes_supported: ['openid', 'email', 'groups', 'profile'] });
    }
    if (url.pathname === '/telegram/.well-known/jwks.json') return say(200, { keys: [{ ...signer.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] });
    if (url.pathname === '/api/wechat/user') {
      if (q.headers.authorization !== 'wechat-token') return say(200, { success: false, message: 'Unauthorized' });
      const code = url.searchParams.get('code');
      return say(200, code === 'expired' ? { success: true, message: '', data: '' } : { success: true, message: '', data: `wx-${code}` });
    }
    if (who === 'telegram' && what === 'auth') {
      const back = new URL(url.searchParams.get('redirect_uri'));
      visits.set(url.searchParams.get('state'), 1);
      visits.challenge = url.searchParams.get('code_challenge_method') === 'S256' ? url.searchParams.get('code_challenge') : '';
      back.searchParams.set('code', visits.next || 'ann');
      back.searchParams.set('state', url.searchParams.get('state'));
      r.writeHead(302, { location: back.href });
      return r.end();
    }
    if (who === 'next') { visits.next = what; return say(200, {}); }
    if (what === 'authorize') {
      // The visit of the browser: comes back at once, as if the person had agreed.
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('code', visits.next || 'ann');
      back.searchParams.set('state', url.searchParams.get('state'));
      r.writeHead(302, { location: back.href });
      return r.end();
    }
    if (what === 'token') {
      let f, ok;
      if (who === 'github') { f = JSON.parse(body); ok = f.client_secret === secret && f.client_id === 'client-id'; }
      else {
        f = Object.fromEntries(new URLSearchParams(body));
        ok = f.grant_type === 'authorization_code' && (who === 'corp' || f.redirect_uri.endsWith(who === 'linuxdo' ? '/api/oauth/linuxdo' : `/oauth/${who}`))
          && (who === 'telegram' ? crypto.createHash('sha256').update(f.code_verifier || '').digest('base64url') === visits.challenge : true)
          && (who === 'linuxdo' || who === 'telegram' || who === 'corp' ? q.headers.authorization === 'Basic ' + Buffer.from('client-id:' + secret).toString('base64') : f.client_secret === secret);
      }
      if (!ok || f.code === 'wrong') return say(200, { error: 'bad_verification_code' });
      if (who === 'telegram') return say(200, { access_token: 'unused', token_type: 'bearer', id_token: idToken(who, f.code, [...f.code].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 1e9, 7)) });
      if (who === 'corp') { r.writeHead(200, { 'content-type': 'application/x-www-form-urlencoded' }); return r.end(`access_token=corp-${f.code}&token_type=Bearer`); }
      return say(200, { access_token: `${who}-${f.code}`, token_type: 'bearer' });
    }
    const name = (q.headers.authorization || '').replace(`Bearer ${who}-`, '');
    if (!name || name.includes(' ')) return say(401, { message: 'Bad credentials' });
    const id = [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 1e9, 7);
    if (name === 'nobody') return say(200, {});
    if (who === 'github') return say(200, { id, login: name, name: null, email: `${name}@${who}.test` });
    if (who === 'discord') return say(200, { id: `${id}`, username: name, global_name: name.toUpperCase() });
    if (who === 'linuxdo') return say(200, { id, username: name, name: '', trust_level: name === 'newbie' ? 0 : 3 });
    if (who === 'corp') return say(200, { ocs: { data: { id, login: name, displayname: `${name} of Corp`, email: `${name}@corp.test` } }, level: name === 'newbie' ? 1 : 3, roles: ['dev', 'ops'] });
    return say(200, { sub: `sub-${id}`, preferred_username: name, name: `${name} of OIDC`, email: `${name}@${who}.test` });
  });
}).listen(port, '127.0.0.1');
