// LEOLASER 홈페이지 예시 사진 고르기 (Netlify Function)
// GET  → 관리자가 고른 사진 목록 (누구나 봄)
// POST → { pw, action:'check' }                비밀번호 확인
//        { pw, action:'upload', data }         내 컴퓨터 사진 올리기 (data = data:image/jpeg;base64,...)
//        { pw, action:'save', name, pick }     한 자리 저장 (pick = null 이면 원래 사진으로)
// 고른 목록은 Cloudinary 에 leo_site_picks.json 파일 하나로 저장. 비밀키는 Netlify 환경변수에만 있음.
const crypto = require('crypto');
const FILE = 'leo_site_picks.json';
const NAMES = ['무대 사진', '전시 사진', '드라마 · 영화 사진', 'CF 사진', '방송 사진', '소개', '서비스 1', '서비스 2', '제작 1', '제작 2', '제작 3'];

const out = (code, body) => ({
  statusCode: code,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body)
});

// 저장된 목록 읽기. 아직 없으면 빈 목록, 연결 오류면 예외 (빈 목록으로 덮어쓰지 않게)
async function load(CLOUD) {
  const r = await fetch(`https://res.cloudinary.com/${CLOUD}/raw/upload/v${Date.now()}/${FILE}`);
  if (r.status === 404) return {};
  if (!r.ok) throw new Error('목록 읽기 ' + r.status);
  return await r.json();
}

// 서명해서 Cloudinary 에 올리기
async function put(CLOUD, KEY, SECRET, type, file, params) {
  const p = Object.assign({}, params, { timestamp: String(Math.floor(Date.now() / 1000)) });
  const toSign = Object.keys(p).sort().map(k => k + '=' + p[k]).join('&') + SECRET;
  const form = new URLSearchParams();
  Object.keys(p).forEach(k => form.append(k, p[k]));
  form.append('file', file);
  form.append('api_key', KEY);
  form.append('signature', crypto.createHash('sha1').update(toSign).digest('hex'));
  const r = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD}/${type}/upload`, { method: 'POST', body: form });
  const j = await r.json();
  if (!j || !j.secure_url) throw new Error((j && j.error && j.error.message) || '올리기 실패');
  return j;
}

exports.handler = async (event) => {
  const CLOUD = process.env.CLOUDINARY_CLOUD_NAME;
  const KEY = process.env.CLOUDINARY_API_KEY;
  const SECRET = process.env.CLOUDINARY_API_SECRET;
  const ADMIN_PW = process.env.GALLERY_PASSWORD;
  if (!CLOUD || !KEY || !SECRET) return out(500, { ok: false, error: '서버 설정 누락' });

  if (event.httpMethod === 'GET') {
    try { return out(200, { ok: true, picks: await load(CLOUD) }); }
    catch (e) { return out(502, { ok: false, error: e.message }); }
  }
  if (event.httpMethod !== 'POST') return out(405, { ok: false, error: 'method not allowed' });

  let d;
  try { d = JSON.parse(event.body || '{}') || {}; } catch (e) { return out(400, { ok: false, error: 'bad request' }); }
  if (!ADMIN_PW || d.pw !== ADMIN_PW) {
    await new Promise(r => setTimeout(r, 700));   // 마구 넣어 보기 늦추기
    return out(403, { ok: false, error: '비밀번호가 맞지 않습니다' });
  }

  try {
    if (d.action === 'check') return out(200, { ok: true });

    if (d.action === 'upload') {
      if (typeof d.data !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(d.data)) return out(400, { ok: false, error: '사진 파일이 아닙니다' });
      const j = await put(CLOUD, KEY, SECRET, 'image', d.data, { tags: 'leosite' });
      return out(200, { ok: true, url: j.secure_url });
    }

    if (d.action === 'save') {
      if (NAMES.indexOf(d.name) < 0) return out(400, { ok: false, error: '없는 자리입니다' });
      const picks = await load(CLOUD);
      if (d.pick === null) delete picks[d.name];
      else {
        const k = d.pick || {}, one = {};
        if (k.u != null) {
          if (typeof k.u !== 'string' || k.u.length > 300 || k.u.indexOf(`https://res.cloudinary.com/${CLOUD}/image/upload/`) !== 0) return out(400, { ok: false, error: '사진 주소가 맞지 않습니다' });
          one.u = k.u;
        }
        if (Array.isArray(k.p) && k.p.length === 2) one.p = k.p.map(x => Math.round(Math.max(0, Math.min(100, Number(x) || 0))));
        picks[d.name] = one;
      }
      await put(CLOUD, KEY, SECRET, 'raw', 'data:application/json;base64,' + Buffer.from(JSON.stringify(picks), 'utf8').toString('base64'), { invalidate: 'true', overwrite: 'true', public_id: FILE });
      return out(200, { ok: true, picks: picks });
    }
    return out(400, { ok: false, error: 'bad request' });
  } catch (e) {
    return out(502, { ok: false, error: '저장 실패: ' + e.message });
  }
};
