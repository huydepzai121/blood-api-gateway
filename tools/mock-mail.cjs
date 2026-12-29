// A stand-in mail server for the browser tests: takes any mail over SMTP (with AUTH LOGIN and PLAIN) and any
// Resend request over HTTP, and shows them at GET /. Run: node tools/mock-mail.cjs [smtp port] [http port]
const net = require('net'), http = require('http');
const [,, smtp = 9125, web = 9126] = process.argv;
let mails = [];
net.createServer(s => {
  let held = '', data = null, mail = {}, ask = 0;
  s.on('error', () => {});
  s.write('220 mock ESMTP\r\n');
  s.on('data', d => {
    held += d;
    for (let i; (i = held.indexOf('\r\n')) >= 0;) {
      const line = held.slice(0, i); held = held.slice(i + 2);
      if (data !== null) {
        if (line === '.') { mail.raw = data; mails.push(mail); mail = { user: mail.user, pass: mail.pass }; data = null; s.write('250 kept\r\n'); }
        else data += (line.startsWith('.') ? line.slice(1) : line) + '\n';
        continue;
      }
      const text = () => Buffer.from(line, 'base64').toString();
      if (ask === 1) { mail.user = text(); ask = 2; s.write('334 UGFzc3dvcmQ6\r\n'); continue; }
      if (ask === 2) { mail.pass = text(); ask = 0; s.write(mail.pass === 'wrong' ? '535 no\r\n' : '235 ok\r\n'); continue; }
      const word = line.split(' ')[0].toUpperCase();
      if (word === 'EHLO') s.write('250-mock\r\n250-AUTH LOGIN PLAIN\r\n250 8BITMIME\r\n');
      else if (word === 'AUTH' && /PLAIN/i.test(line)) { [, mail.user, mail.pass] = Buffer.from(line.split(' ')[2] || '', 'base64').toString().split('\0'); s.write(mail.pass === 'wrong' ? '535 no\r\n' : '235 ok\r\n'); }
      else if (word === 'AUTH') { ask = 1; s.write('334 VXNlcm5hbWU6\r\n'); }
      else if (word === 'MAIL') { mail.from = line; s.write('250 ok\r\n'); }
      else if (word === 'RCPT') { (mail.to ||= []).push(line); s.write('250 ok\r\n'); }
      else if (word === 'DATA') { data = ''; s.write('354 go\r\n'); }
      else if (word === 'QUIT') { s.end('221 bye\r\n'); }
      else s.write('250 ok\r\n');
    }
  });
}).listen(+smtp, '127.0.0.1');
http.createServer((q, r) => {
  let body = '';
  q.on('data', d => body += d).on('end', () => {
    if (q.method === 'POST') { mails.push({ via: 'resend', key: q.headers.authorization, ...JSON.parse(body) }); r.setHeader('content-type', 'application/json'); return r.end('{"id":"m1"}'); }
    if (q.method === 'DELETE') mails = [];
    r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(mails));
  });
}).listen(+web, '127.0.0.1');
console.log('mock mail on', smtp, web);
