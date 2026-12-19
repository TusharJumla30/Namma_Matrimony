import { test } from 'node:test';
import assert from 'node:assert';
import { PGlite } from '@electric-sql/pglite';
import { prepare } from './lib/db.mjs';
import { createHandler, normalizePhone } from './lib/app.mjs';

const profile = (o) => ({ full_name: 'Asha Rao', gender: 'Female', dob: '1997-05-05', height_cm: 160, marital_status: 'Never married',
  religion: 'Hindu', mother_tongue: 'Tamil', education: "Master's", occupation: 'Engineer', income_lpa: 10, city: 'Chennai',
  state: 'Tamil Nadu', diet: 'Vegetarian', family_details: 'secret family', ...o });

test('verification, matching, privacy and managers', async (t) => {
  const pg = new PGlite();
  const env = { OTP_SECRET: 'x'.repeat(32), MANAGER_EMAILS: 'Boss@x.in, two@x.in', MANAGER_INITIAL_PASSWORD: 'admin123*' };
  const db = await prepare({ query: async (s, p) => (await pg.query(s, p)).rows }, env);
  const sent = []; let breakSms = false;
  const handler = createHandler({ db, env, senders: {
    email: async (to, code) => sent.push({ ch: 'email', to, code }),
    sms: async (to, code) => { if (breakSms) throw new Error('boom'); sent.push({ ch: 'phone', to, code }); } } });
  const client = () => {
    let cookie = '';
    const call = async (method, path, body) => {
      const res = await handler(new Request('https://site.test/api' + path, { method,
        headers: { cookie, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) }));
      cookie = (res.headers.get('set-cookie') || '').split(';')[0] || cookie;
      return { status: res.status, data: await res.json() };
    };
    return call;
  };
  const lastCode = (ch) => sent.filter((s) => s.ch === ch).at(-1).code;

  assert.equal(normalizePhone('+91 98765-43210'), '+919876543210');
  assert.equal(normalizePhone('12345'), null);
  assert.equal(normalizePhone('5876543210'), null);

  // Registration validation
  const a = client();
  assert.equal((await a('POST', '/register', { email: 'a@x.in', phone: '123', password: 'password1' })).status, 400);
  assert.equal((await a('POST', '/register', { email: 'a@x.in', phone: '9876543210', password: 'short' })).status, 400);
  const reg = await a('POST', '/register', { email: 'a@x.in', phone: '9876543210', password: 'password1' });
  assert.deepEqual(reg.data.sent, [true, true]);
  assert.equal((await client()('POST', '/register', { email: 'z@x.in', phone: '+91 98765 43210', password: 'password1' })).status, 409, 'phone unique');
  assert.ok(!JSON.stringify(reg.data).includes(lastCode('email')), 'code never returned to browser');

  // Unverified members are locked out
  assert.equal((await a('PUT', '/profile', profile())).status, 403);
  assert.equal((await a('GET', '/profiles')).status, 403);
  const me = (await a('GET', '/me')).data.user;
  assert.deepEqual([me.emailVerified, me.phoneVerified], [false, false]);

  // OTP rules
  assert.equal((await a('POST', '/otp/verify', { channel: 'email', code: '000000' })).status, 400);
  assert.equal((await a('POST', '/otp/send', { channel: 'email' })).status, 429, 'resend cooldown');
  assert.equal((await a('POST', '/otp/verify', { channel: 'email', code: lastCode('email') })).status, 200);
  for (let i = 0; i < 5; i++) await a('POST', '/otp/verify', { channel: 'phone', code: '111111' });
  assert.equal((await a('POST', '/otp/verify', { channel: 'phone', code: lastCode('phone') })).status, 429, 'locked after 5 wrong tries');
  await db.q(`UPDATE otps SET sent_at=1 WHERE user_id=?`, me.id);
  assert.equal((await a('POST', '/otp/send', { channel: 'phone' })).status, 200);
  assert.equal((await a('POST', '/otp/verify', { channel: 'phone', code: lastCode('phone') })).status, 200);
  assert.equal(sent.find((s) => s.ch === 'phone').to, '+919876543210');

  // Failed SMS delivery is reported, not hidden
  breakSms = true;
  const b = client();
  assert.deepEqual((await b('POST', '/register', { email: 'b@x.in', phone: '9123456780', password: 'password1' })).data.sent, [true, false]);
  breakSms = false;
  await db.q('UPDATE otps SET sent_at=1');
  await b('POST', '/otp/send', { channel: 'phone' });
  await b('POST', '/otp/verify', { channel: 'email', code: lastCode('email') });
  await b('POST', '/otp/verify', { channel: 'phone', code: lastCode('phone') });

  await a('PUT', '/profile', profile());
  assert.equal((await b('PUT', '/profile', profile({ full_name: 'Vik Shah', gender: 'Male', city: 'Mumbai', state: 'Maharashtra', dob: '1994-02-02' }))).status, 200);
  assert.equal((await b('PUT', '/profile', profile({ gender: 'Male', dob: '2007-01-01' }))).status, 400, 'men 21+');

  const found = (await a('GET', '/profiles?city=mum&age_min=25')).data;
  assert.equal(found.length, 1);
  for (const k of ['phone', 'family_details', 'email', 'dob', 'full_name']) assert.ok(!(k in found[0]), k + ' must be hidden');
  const bId = found[0].user_id;
  const aId = (await b('GET', '/profiles')).data[0].user_id;

  // Managers: seeded from settings, forced password change, separate login
  const m = client();
  assert.equal((await m('POST', '/login', { email: 'boss@x.in', password: 'admin123*' })).status, 401, 'manager cannot use member login');
  assert.equal((await m('POST', '/login', { email: 'boss@x.in', password: 'admin123*', as: 'manager' })).status, 200);
  assert.equal((await m('GET', '/manager/matches')).status, 403, 'must change password first');
  assert.equal((await m('POST', '/change-password', { current: 'admin123*', password: 'short' })).status, 400);
  assert.equal((await m('POST', '/change-password', { current: 'admin123*', password: 'Stronger-Pass-9' })).status, 200);
  assert.equal((await client()('POST', '/login', { email: 'a@x.in', password: 'password1', as: 'manager' })).status, 401, 'member cannot use manager login');

  assert.equal((await a('POST', `/likes/${bId}`)).data.matched, false);
  assert.equal((await m('GET', '/manager/matches')).data.length, 0, 'one-sided like is not a match');
  assert.equal((await b('POST', `/likes/${aId}`)).data.matched, true);
  let matches = (await m('GET', '/manager/matches')).data;
  assert.equal(matches.length, 1);
  assert.deepEqual(matches[0].people.map((p) => p.phone).sort(), ['+919123456780', '+919876543210']);
  assert.ok(matches[0].people.every((p) => !('password' in p)));
  assert.equal((await a('GET', '/manager/matches')).status, 403);
  await m('POST', `/manager/matches/${matches[0].id}`, { status: 'Contacting families', note: 'Called' });
  assert.equal((await a('GET', '/connections')).data.matches[0].matchStatus, 'Contacting families');
  await a('DELETE', `/likes/${bId}`);
  matches = (await m('GET', '/manager/matches')).data;
  assert.equal(matches[0].status, 'Withdrawn'); assert.equal(matches[0].notes.length, 1);
  await a('POST', `/likes/${bId}`);
  assert.equal((await m('GET', '/manager/matches')).data[0].status, 'New');

  // Payment, chat and phone numbers
  const mid = (await m('GET', '/manager/matches')).data[0].id;
  const A = (await a('GET', '/connections')).data.matches[0];
  assert.equal(A.chatOpen, false); assert.equal(A.partnerPhone, null);
  assert.equal((await a('GET', `/chats/${mid}/messages`)).status, 404, 'chat closed before payment');
  await m('POST', `/manager/matches/${mid}`, { chat_enabled: true, numbers_shared: true });
  let row = (await m('GET', '/manager/matches')).data[0];
  assert.deepEqual([row.paid, row.chat_enabled, row.numbers_shared], [0, 0, 0], 'cannot unlock without payment');
  await m('POST', `/manager/matches/${mid}`, { paid: true, payment_note: 'UPI ref 123' });
  assert.equal((await a('GET', `/chats/${mid}/messages`)).status, 404, 'paying alone does not open chat');
  await m('POST', `/manager/matches/${mid}`, { chat_enabled: true });
  assert.equal((await a('POST', `/chats/${mid}/messages`, { text: 'Namaste' })).status, 200);
  assert.equal((await a('POST', `/chats/${mid}/messages`, { text: '   ' })).status, 400);
  const first = (await b('GET', `/chats/${mid}/messages`)).data;
  assert.equal(first.messages.length, 1); assert.equal(first.partner.phone, null);
  assert.equal((await b('GET', '/connections')).data.matches[0].unread, 0, 'reading clears unread');
  await b('POST', `/chats/${mid}/messages`, { text: 'Vanakkam' });
  assert.equal((await a('GET', '/connections')).data.matches[0].unread, 1);
  assert.equal((await a('GET', `/chats/${mid}/messages?after=${first.messages[0].id}`)).data.messages.length, 1, 'only new messages');
  const out = client(); await out('POST', '/register', { email: 'c@x.in', phone: '9000000001', password: 'password1' });
  await db.q(`UPDATE users SET email_verified=1, phone_verified=1 WHERE email='c@x.in'`);
  await out('PUT', '/profile', profile({ full_name: 'Ravi K', gender: 'Male', dob: '1993-03-03' }));
  assert.equal((await out('GET', `/chats/${mid}/messages`)).status, 404, 'outsiders cannot read');
  assert.equal((await m('GET', `/manager/matches/${mid}/messages`)).data.messages.length, 2);
  await m('POST', `/manager/matches/${mid}`, { numbers_shared: true });
  assert.equal((await a('GET', '/connections')).data.matches[0].partnerPhone, '+919123456780');
  assert.equal((await b('GET', `/chats/${mid}/messages`)).data.partner.phone, '+919876543210');
  assert.equal((await a('GET', '/profiles')).data.find((p) => p.user_id === bId).partnerPhone, '+919123456780');
  await m('POST', `/manager/matches/${mid}`, { paid: false });
  row = (await m('GET', '/manager/matches')).data[0];
  assert.deepEqual([row.chat_enabled, row.numbers_shared], [0, 0], 'refund closes chat and numbers');
  await m('POST', `/manager/matches/${mid}`, { paid: true, chat_enabled: true, numbers_shared: true });
  await a('DELETE', `/likes/${bId}`);
  assert.equal((await b('GET', `/chats/${mid}/messages`)).status, 404, 'withdrawing closes chat');
  await a('POST', `/likes/${bId}`);
  assert.equal((await b('GET', '/connections')).data.matches[0].partnerPhone, null, 'numbers hidden again until manager re-enables');

  // Password reset by email code; old sessions end
  assert.equal((await client()('POST', '/forgot', { email: 'nobody@x.in' })).status, 200);
  await client()('POST', '/forgot', { email: 'a@x.in' });
  assert.equal((await client()('POST', '/reset', { email: 'a@x.in', code: '000000', password: 'newpassword1' })).status, 400);
  assert.equal((await client()('POST', '/reset', { email: 'a@x.in', code: lastCode('email'), password: 'newpassword1' })).status, 200);
  assert.equal((await a('GET', '/me')).status, 401);
  assert.equal((await client()('POST', '/login', { email: 'a@x.in', password: 'newpassword1' })).status, 200);

  // Login lockout after 5 wrong passwords
  const c = client();
  for (let i = 0; i < 5; i++) await c('POST', '/login', { email: 'a@x.in', password: 'wrong-wrong' });
  assert.equal((await c('POST', '/login', { email: 'a@x.in', password: 'newpassword1' })).status, 429);

  await m('POST', `/manager/members/${bId}`, { active: false });
  assert.equal((await b('GET', '/me')).status, 401);
  assert.equal((await client()('POST', '/login', { email: 'b@x.in', password: 'password1' })).status, 403);
});
