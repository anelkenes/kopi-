// Сервер копилки: вход по личному ключу из ссылки или по подписи Telegram, данные в Upstash Redis. Без зависимостей.
const crypto = require('crypto');
const TOKEN = process.env.BOT_TOKEN || '';
const RURL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const RTOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const TG = process.env.TG_API || 'https://api.telegram.org';
const MAX = { jars: 20, members: 20, items: 200, deps: 3000, pics: 60 };

class Err extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }

async function redis(cmds, tx = true) {
  if (!cmds.length) return [];
  const r = await fetch(RURL + (tx ? '/multi-exec' : '/pipeline'), {
    method: 'POST', headers: { Authorization: 'Bearer ' + RTOK, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds.map(c => c.map(String))) });
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error('redis: ' + (j.error || r.status));
  return j.map(x => { if (x.error) throw new Error('redis: ' + x.error); return x.result; });
}
const one = async (...c) => (await redis([c], false))[0];
const obj = a => { if (!Array.isArray(a)) return a || {}; const o = {}; for (let i = 0; i < a.length; i += 2) o[a[i]] = a[i + 1]; return o; };
const json = s => { try { return JSON.parse(s); } catch { return null; } };

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
// В базе лежит только хеш ключа, сам ключ есть лишь у владельца ссылки.
const keyRef = k => { if (!/^[\w-]{43}$/.test(k || '')) throw new Err('Ссылка для входа не работает', 401); return 'a:' + sha(k); };
async function keyAuth(b) {
  const id = await one('GET', keyRef(b.key));
  if (!id) throw new Err('Ссылка для входа не работает', 401);
  return { id, web: true, name: (await one('HGET', `u:${id}`, 'name')) || 'Без имени' };
}
async function start(b, ip) {
  const name = text(b.name, 40); if (!name) throw new Err('Напиши, как тебя зовут');
  const ref = keyRef(b.key), day = `n:${sha(ip).slice(0, 20)}:${Math.floor(Date.now() / 864e5)}`;
  const [n] = await redis([['INCR', day], ['EXPIRE', day, 90000]]);
  if (n > 40) throw new Err('Слишком много новых копилок с этого адреса. Попробуй завтра', 429);
  const id = 'w' + newId();
  if (!(await one('SET', ref, id, 'NX'))) throw new Err('Попробуй ещё раз');
  await one('HSET', `u:${id}`, 'name', name, 'ref', ref);
}
function auth(init) {
  if (!TOKEN) throw new Err('Открой копилку по обычной ссылке', 401);
  const p = new URLSearchParams(String(init || '')), hash = p.get('hash') || '';
  p.delete('hash');
  const str = [...p].map(([k, v]) => k + '=' + v).sort().join('\n');
  const key = crypto.createHmac('sha256', 'WebAppData').update(TOKEN).digest();
  const mine = crypto.createHmac('sha256', key).update(str).digest();
  const theirs = /^[0-9a-f]{64}$/.test(hash) ? Buffer.from(hash, 'hex') : Buffer.alloc(32);
  if (!crypto.timingSafeEqual(mine, theirs)) throw new Err('Открой копилку через бота в Telegram', 401);
  const age = Date.now() / 1000 - Number(p.get('auth_date'));
  if (!(age < 172800)) throw new Err('Сессия устарела. Закрой копилку и открой снова', 401);
  const u = json(p.get('user'));
  if (!u || !Number.isSafeInteger(u.id)) throw new Err('Не получилось узнать пользователя', 401);
  return { id: String(u.id), name: text([u.first_name, u.last_name].filter(Boolean).join(' '), 40) || 'Без имени' };
}

const text = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const money = (v, zero) => { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < (zero ? 0 : 1) || n > 1e12) throw new Err('Проверь сумму'); return n; };
// Эмодзи через пробел: код страны для флага или сам эмодзи. Остальной текст отбрасывается.
const emoji = s => text(s, 400).split(' ').filter(x => /^[a-z]{2}$/.test(x) || (x.length <= 30 && /\p{Extended_Pictographic}|\u20e3/u.test(x) && !/[\p{L}<>&"']/u.test(x))).slice(0, 12).join(' ');
const date = s => (/^20\d\d-\d\d-\d\d$/.test(s || '') && !isNaN(Date.parse(s)) ? s : '');
const newId = () => crypto.randomBytes(9).toString('base64url');
// Деньги лежат «кучками»: на цели, на категории или без цели. В общей копилке у каждого свои.
const pile = (deps, uid, i, g) => deps.filter(x => x && x.u === uid && (x.i || '') === (i || '') && (i || (x.g || '') === (g || ''))).reduce((s, x) => s + x.a, 0);
const account = (deps, items, c) => deps.filter(x => x && (x.c || '') === (c || '') && !(x.i && items[x.i]?.done)).reduce((s, x) => s + x.a, 0);
const idOk = s => { if (!/^[\w-]{1,60}$/.test(s || '')) throw new Err('Не найдено', 404); return s; };
const sh = v => v >= 1e6 ? (Math.round(v / 1e4) / 100).toLocaleString('ru-RU') + ' млн ₸' : Math.round(v).toLocaleString('ru-RU') + ' ₸';

const J = id => 'j:' + id, I = id => `j:${id}:i`, D = id => `j:${id}:d`, M = id => `j:${id}:m`, P = id => `j:${id}:p`;

async function ledger(id) {
  const [d, i] = await redis([['HVALS', D(id)], ['HGETALL', I(id)]], false), items = obj(i);
  for (const k in items) items[k] = json(items[k]);
  return [d.map(json), items];
}
async function personal(u) {
  const k = `u:${u.id}:p`;
  let id = await one('GET', k);
  if (!id) { await one('SET', k, newId(), 'NX'); id = await one('GET', k);
    await redis([['HSETNX', J(id), 'title', 'Моя копилка'], ['HSETNX', J(id), 'target', 0], ['HSETNX', J(id), 'owner', u.id], ['HSETNX', J(id), 'personal', 1],
      ['HSET', M(id), u.id, u.name], ['SADD', `u:${u.id}:j`, id]]); }
  return id;
}

async function state(u) {
  const mine = await personal(u), ids = await one('SMEMBERS', `u:${u.id}:j`);
  const r = await redis(ids.flatMap(id => [['HGETALL', J(id)], ['HGETALL', I(id)], ['HGETALL', D(id)], ['HGETALL', M(id)]]).concat([['HGETALL', `u:${u.id}`]]), false);
  const jars = [];
  ids.forEach((id, n) => {
    const [j, it, d, m] = r.slice(n * 4, n * 4 + 4).map(obj);
    if (!j.owner || !m[u.id]) return;
    const list = o => Object.entries(o).map(([k, v]) => ({ ...json(v), id: k }));
    jars.push({ id, title: j.title, target: +j.target || 0, deadline: j.deadline || '', owner: j.owner, personal: id === mine || !!j.personal, main: id === mine, created: +j.created || 0,
      items: list(it).sort((a, b) => a.o - b.o), deps: list(d).sort((a, b) => b.at - a.at), members: Object.entries(m).map(([k, name]) => ({ id: k, name })) });
  });
  jars.sort((a, b) => b.main - a.main || a.created - b.created);
  const s = obj(r[r.length - 1]);
  return { me: { id: u.id, name: u.name, web: !!u.web, remind: s.remind === '1', notify: s.notify !== '0' }, jars };
}

async function jar(u, id, owner) {
  const [j, m] = await redis([['HGETALL', J(idOk(id))], ['HGETALL', M(id)]], false).then(a => a.map(obj));
  if (!j.owner || !m[u.id]) throw new Err('Копилка не найдена', 404);
  if (owner && j.owner !== u.id) throw new Err('Это может только создатель копилки', 403);
  return { ...j, id, m };
}
async function dropJar(id, members, code) {
  await redis([['DEL', J(id), I(id), D(id), M(id), P(id), ...(code ? ['i:' + code] : [])], ...members.map(x => ['SREM', `u:${x}:j`, id])]);
}
async function leave(uid, j) {
  await redis([['HDEL', M(j.id), uid], ['SREM', `u:${uid}:j`, j.id]]);
}
async function invited(code) {
  const id = /^[\w-]{10,40}$/.test(code || '') && await one('GET', 'i:' + code);
  if (!id) throw new Err('Приглашение больше не работает. Попроси новую ссылку', 404);
  const [j, m] = (await redis([['HGETALL', J(id)], ['HGETALL', M(id)]], false)).map(obj);
  if (!j.owner || j.personal) throw new Err('Копилка уже закрыта', 404);
  return { ...j, id, m };
}

async function tg(method, body) {
  const r = await fetch(`${TG}/bot${TOKEN}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(4000) });
  return r.json();
}
let bot;
const link = async code => { bot = bot || (await tg('getMe')).result?.username; if (!bot) throw new Err('Бот не отвечает. Попробуй позже', 502); return `https://t.me/${bot}?startapp${code ? '=' + code : ''}`; };
async function send(uid, msg) {
  if (!TOKEN || !/^\d+$/.test(uid)) return null;
  const url = await link();
  return tg('sendMessage', { chat_id: uid, text: msg, reply_markup: { inline_keyboard: [[{ text: 'Открыть копилку', url }]] } });
}

const ops = {
  async load() {},
  async create(u, b) {
    const title = text(b.title, 60); if (!title) throw new Err('Впиши название');
    if (await one('SCARD', `u:${u.id}:j`) >= MAX.jars) throw new Err('Копилок уже максимум: ' + MAX.jars);
    const id = newId();
    await redis([['HSET', J(id), 'title', title, 'target', money(b.target), 'deadline', date(b.deadline), 'owner', u.id, 'created', Date.now(), ...(b.solo ? ['personal', 1] : [])], ['HSET', M(id), u.id, u.name], ['SADD', `u:${u.id}:j`, id]]);
    return { open: id };
  },
  async edit(u, b) {
    const j = await jar(u, b.jar, true), title = text(b.title, 60) || j.title;
    await one('HSET', J(j.id), 'title', title, 'target', money(b.target), 'deadline', date(b.deadline));
  },
  async dep(u, b) {
    const j = await jar(u, b.jar), id = newId(), back = Number(b.at) > 1.7e12 && Number(b.at) <= Date.now() ? Math.round(Number(b.at)) : 0; let a = money(b.a); // back: возврат удалённой записи
    const to = {}; let n = text(b.n, 80);
    if (b.i) { const it = json(await one('HGET', I(j.id), idOk(b.i))); if (!it) throw new Err('Эту цель уже удалили', 404); to.i = b.i; to.g = it.g || ''; n = it.t; }
    else if (b.g) { to.g = text(b.g, 40); n = to.g; }
    if (await one('HLEN', D(j.id)) >= MAX.deps) throw new Err('В этой копилке слишком много пополнений');
    if (j.personal) { const c = text(b.c, 30), w = text(b.w, 80); if (c) to.c = c; if (w) to.w = w; }
    if (b.out) {
      const [deps, items] = await ledger(j.id), has = pile(deps, u.id, to.i, to.g);
      if (has < a) throw new Err(`${n ? `На «${n}»` : 'Без цели'} отложено ${sh(Math.max(0, has))}. ${n ? 'Больше снять нельзя' : 'Выбери цель, с которой снять'}`);
      if (j.personal) { const on = account(deps, items, to.c); if (on < a) throw new Err(`${to.c ? `На счёте «${to.c}»` : 'Без счёта'} ${sh(Math.max(0, on))}. Выбери другой счёт`); }
      a = -a;
    }
    await one('HSET', D(j.id), id, JSON.stringify({ u: u.id, a, n, at: back || Date.now(), ...to }));
    const others = back ? [] : Object.keys(j.m).filter(x => x !== u.id);
    if (others.length) {
      const s = await redis(others.map(x => ['HGET', `u:${x}`, 'notify']), false);
      await Promise.allSettled(others.filter((_, i) => s[i] !== '0').map(x => send(x, `${u.name}: ${a < 0 ? '−' : '+'}${sh(Math.abs(a))}, копилка «${j.title}»`)));
    }
    return { dep: id };
  },
  async undep(u, b) {
    const j = await jar(u, b.jar), d = json(await one('HGET', D(j.id), idOk(b.id)));
    if (d && d.u !== u.id && j.owner !== u.id) throw new Err('Удалить можно только своё пополнение', 403);
    const [deps, items] = await ledger(j.id);
    if (d && d.a > 0 && (pile(deps, d.u, d.i, d.g) < d.a || (j.personal && !(d.i && items[d.i]?.done) && account(deps, items, d.c) < d.a))) throw new Err('Эти деньги уже потрачены. Сначала удали трату');
    await one('HDEL', D(j.id), b.id);
  },
  async item(u, b) {
    const j = await jar(u, b.jar), id = b.id ? idOk(b.id) : newId(), old = b.id && json(await one('HGET', I(j.id), id));
    if (b.id && !old) throw new Err('Эту цель уже удалили', 404);
    if (!old && await one('HLEN', I(j.id)) >= MAX.items) throw new Err('Целей уже максимум: ' + MAX.items);
    const x = old || { g: '', f: '', s: 0, done: false, a: 0, o: Date.now() };
    if (b.t !== undefined) { x.t = text(b.t, 120); if (!x.t) throw new Err('Впиши название цели'); }
    if (b.a !== undefined) x.a = money(b.a, true);
    if (b.g !== undefined) { const g = text(b.g, 40); if (old && g !== (x.g || '')) x.o = Date.now(); x.g = g; }
    if (b.v !== undefined) { if (b.v) x.v = Date.now(); else delete x.v; } // избранное: чем позже отмечено, тем выше
    if (b.by !== undefined) { x.by = date(b.by); if (!x.by) delete x.by; } // к какой дате накопить на эту цель
    if (b.f !== undefined) x.f = emoji(b.f);
    if (b.done !== undefined) x.done = !!b.done;
    if (b.in !== undefined) x.in = !!b.in;
    if (!x.t) throw new Err('Впиши название цели');
    await one('HSET', I(j.id), id, JSON.stringify(x));
  },
  async unitem(u, b) { const j = await jar(u, b.jar); await redis([['HDEL', I(j.id), idOk(b.id)], ['HDEL', P(j.id), b.id]]); },
  // Фото целей лежат отдельно, чтобы не грузить их при каждом обновлении. x.p меняется вместе с фото.
  async pic(u, b) {
    const j = await jar(u, b.jar), id = idOk(b.id), x = json(await one('HGET', I(j.id), id));
    if (!x) throw new Err('Эту цель уже удалили', 404);
    if (!b.data) { delete x.p; await redis([['HSET', I(j.id), id, JSON.stringify(x)], ['HDEL', P(j.id), id]]); return; }
    if (typeof b.data !== 'string' || b.data.length > 220000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(b.data)) throw new Err('Это фото не подходит. Попробуй другое');
    if (!x.p && await one('HLEN', P(j.id)) >= MAX.pics) throw new Err('Фото уже максимум: ' + MAX.pics);
    x.p = newId().slice(0, 8);
    await redis([['HSET', P(j.id), id, b.data], ['HSET', I(j.id), id, JSON.stringify(x)]]);
  },
  async pics(u, b) {
    const j = await jar(u, b.jar), ids = (Array.isArray(b.ids) ? b.ids : []).slice(0, 8).map(idOk);
    const r = await redis(ids.map(id => ['HGET', P(j.id), id]), false);
    return { only: true, pics: Object.fromEntries(ids.map((id, n) => [id, r[n]])) };
  },
  async invite(u, b) {
    const j = await jar(u, b.jar, !!b.reset); if (j.personal) throw new Err('Личную копилку нельзя открыть другим. Создай общую');
    let code = !b.reset && j.code;
    if (!code) { code = crypto.randomBytes(12).toString('base64url');
      await redis([...(j.code ? [['DEL', 'i:' + j.code]] : []), ['HSET', J(j.id), 'code', code], ['SET', 'i:' + code, j.id]]); }
    return u.web ? { code } : { link: await link(code) };
  },
  async peek(u, b) { const j = await invited(b.code); return { peek: { title: j.title, target: +j.target || 0, from: j.m[j.owner] || '', names: Object.values(j.m), joined: !!j.m[u.id], id: j.id } }; },
  async join(u, b) {
    const j = await invited(b.code);
    if (!j.m[u.id]) {
      if (Object.keys(j.m).length >= MAX.members) throw new Err('В копилке уже максимум людей');
      if (await one('SCARD', `u:${u.id}:j`) >= MAX.jars) throw new Err('Копилок уже максимум: ' + MAX.jars);
      await redis([['HSET', M(j.id), u.id, u.name], ['SADD', `u:${u.id}:j`, j.id]]);
    }
    return { open: j.id };
  },
  async leave(u, b) {
    const j = await jar(u, b.jar); if (j.owner === u.id) throw new Err('Создатель может только удалить копилку');
    await leave(u.id, j);
  },
  async kick(u, b) {
    const j = await jar(u, b.jar, true), who = idOk(b.user); if (who === u.id) throw new Err('Себя убрать нельзя');
    await leave(who, j);
    if (j.code) await redis([['DEL', 'i:' + j.code], ['HDEL', J(j.id), 'code']]); // старая ссылка больше не пускает
  },
  async drop(u, b) { const j = await jar(u, b.jar, true); if (j.id === await personal(u)) throw new Err('Главную копилку удалить нельзя'); await dropJar(j.id, Object.keys(j.m), j.code); },
  async prefs(u, b) {
    const c = [];
    if (b.remind !== undefined) c.push(['HSET', `u:${u.id}`, 'remind', b.remind ? 1 : 0], [b.remind ? 'SADD' : 'SREM', 'remind', u.id]);
    if (b.notify !== undefined) c.push(['HSET', `u:${u.id}`, 'notify', b.notify ? 1 : 0]);
    await redis(c);
  },
  async import(u, b) { // код копии из первой версии копилки
    const id = await personal(u), src = b.data && typeof b.data === 'object' ? b.data : {}, c = [], had = obj(await one('HGETALL', I(id))); let items = 0, deps = 0;
    for (const [k, v] of Object.entries(src)) {
      const m = k.match(/^(goals|deposits|settings)\/([\w-]{1,60})$/); if (!m || !v || typeof v !== 'object') continue;
      if (m[1] === 'settings' && v.target) c.push(['HSET', J(id), 'target', money(v.target)]);
      if (m[1] === 'goals' && text(v.t, 120) && items++ < MAX.items) { const q = json(had[m[2]]) || {}; c.push(['HSET', I(id), m[2], JSON.stringify({ ...(q.p && { p: q.p }), ...(q.v && { v: q.v }), ...(q.by && { by: q.by }), t: text(v.t, 120), a: money(v.a || 0, true), g: text(v.g, 40), f: text(v.f, 60), s: Math.min(6, Math.max(0, v.s | 0)), done: !!v.done, in: !!v.in, o: Number(v.o) || 0 })]); } // фото и сердечко уже существующей цели остаются
      if (m[1] === 'deposits' && deps++ < 1000) c.push(['HSET', D(id), m[2], JSON.stringify({ u: u.id, a: money(v.a), n: text(v.n, 80), at: Number(v.at) || Date.now() })]);
    }
    if (!c.length) throw new Err('В коде нет целей');
    await redis(c); return { open: id };
  },
  async rename(u, b) {
    if (!u.web) throw new Err('Имя берётся из Telegram');
    const name = text(b.name, 40); if (!name) throw new Err('Напиши имя');
    const ids = await one('SMEMBERS', `u:${u.id}:j`); u.name = name;
    await redis([['HSET', `u:${u.id}`, 'name', name], ...ids.map(id => ['HSET', M(id), u.id, name])]);
  },
  async rekey(u, b) { // новая личная ссылка, старая перестаёт работать
    if (!u.web) throw new Err('Не найдено', 404);
    const ref = keyRef(b.next), old = await one('HGET', `u:${u.id}`, 'ref');
    if (!(await one('SET', ref, u.id, 'NX'))) throw new Err('Попробуй ещё раз');
    await redis([['HSET', `u:${u.id}`, 'ref', ref], ['DEL', old]]);
    return { rekeyed: true };
  },
  async wipe(u) {
    const ids = await one('SMEMBERS', `u:${u.id}:j`), p = await personal(u);
    for (const id of ids) { const [j, m, d] = (await redis([['HGETALL', J(id)], ['HGETALL', M(id)], ['HGETALL', D(id)]], false)).map(obj);
      if (id === p || j.owner === u.id) await dropJar(id, Object.keys(m), j.code);
      else { const own = Object.keys(d).filter(k => json(d[k])?.u === u.id); if (own.length) await one('HDEL', D(id), ...own); await leave(u.id, { id }); } }
    const ref = u.web && await one('HGET', `u:${u.id}`, 'ref');
    await redis([['DEL', ...(ref ? [ref] : []), `u:${u.id}`, `u:${u.id}:p`, `u:${u.id}:j`], ['SREM', 'remind', u.id]]);
    return { wiped: true };
  },
};

async function cron(req, res) {
  const s = process.env.CRON_SECRET;
  if (!s || req.headers.authorization !== 'Bearer ' + s) return res.status(401).json({ error: 'no' });
  const ids = await one('SMEMBERS', 'remind'); let sent = 0;
  for (let i = 0; i < ids.length; i += 20) {
    const r = await Promise.allSettled(ids.slice(i, i + 20).map(async id => {
      const p = await one('GET', `u:${id}:p`); if (!p) return;
      const [t, d, itm] = await redis([['HGET', J(p), 'target'], ['HVALS', D(p)], ['HGETALL', I(p)]], false);
      const deps = d.map(json).filter(Boolean), got = {}; let sum = 0;
      for (const x of deps) { sum += x.a; if (x.i) got[x.i] = (got[x.i] || 0) + x.a; }
      for (const [k, v] of Object.entries(obj(itm))) { const x = json(v); if (x?.done && !x.in) sum += Math.max(0, (x.a || 0) - (got[k] || 0)); }
      return send(id, `Неделя прошла. В копилке ${sh(sum)}${+t ? ' из ' + sh(+t) : ''}. Добавишь что-нибудь?`);
    }));
    sent += r.filter(x => x.value?.ok).length;
    await new Promise(r => setTimeout(r, 1000));
  }
  res.status(200).json({ sent });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (!RURL || !RTOK) throw new Err('База ещё не подключена', 503);
    if (req.method === 'GET') return req.query?.cron ? await cron(req, res) : res.status(200).json({ db: (await one('PING')) === 'PONG' });
    if (req.method !== 'POST') throw new Err('Не найдено', 405);
    const b = typeof req.body === 'string' ? json(req.body) || {} : req.body || {};
    const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0];
    if (b.op === 'start') { await start(b, ip); b.op = 'load'; }
    const u = b.init ? auth(b.init) : await keyAuth(b);
    if (!Object.hasOwn(ops, b.op)) throw new Err('Не найдено', 404);
    const rk = `r:${u.id}:${Math.floor(Date.now() / 60000)}`, [n] = await redis([['INCR', rk], ['EXPIRE', rk, 120]]);
    if (n > 120) throw new Err('Слишком часто. Подожди минуту', 429);
    const extra = await ops[b.op](u, b);
    res.status(200).json({ ...(extra?.wiped || extra?.only ? {} : await state(u)), ...extra });
  } catch (e) {
    if (!(e instanceof Err)) console.error(e);
    res.status(e instanceof Err ? e.code : 500).json({ error: e instanceof Err ? e.message : 'Что-то сломалось. Попробуй ещё раз' });
  }
};
