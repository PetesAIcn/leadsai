/* LeadsAI · sponsor / affiliate slot
 * ------------------------------------------------------------------
 * One unobtrusive strip near the bottom of a page. No third-party
 * requests, no tracking pixels — just a link you paste in.
 *
 * To go live with a partner, edit CONFIG.slots below:
 *
 *   home: [{
 *     label: 'Sponsored',                       // or 'Partner'
 *     brand: 'Acme Leads',                      // small eyebrow text
 *     title: 'Find verified emails in one click',
 *     desc:  'Acme enriches any company domain. 30% off for LeadsAI users.',
 *     url:   'https://acme.example/?ref=leadsai',
 *     cta:   'Learn more'
 *   }]
 *
 * Multiple entries in one slot rotate by day, so two partners can share.
 * Empty array -> the slot renders nothing and the page stays clean.
 * ------------------------------------------------------------------
 */
(function () {
  var CONFIG = {
    enabled: true,
    // Days a dismissed slot stays hidden before it shows again.
    dismissDays: 7,
    slots: {
      home: [
        {
          label: 'House',
          brand: 'LeadsAI',
          title: 'Read a full record before you buy credits',
          desc: '20 sample pages — company, deadline, role contact and source URL exactly as they appear in the workspace. No sign-up.',
          url: '/leads/',
          cta: 'Open the library',
          zh: {
            label: '自有推荐',
            title: '买额度前先看完整记录',
            desc: '20 条样本页 —— 公司、截止日期、职能联系方式、来源链接，与工作台里看到的完全一致，无需注册。',
            cta: '打开样本库'
          }
        }
      ],
      app: [
        {
          label: 'House',
          brand: 'LeadsAI',
          title: 'Know the cost before you pull in the team',
          desc: 'One credit unlocks one lead\'s contacts, permanently. All three plans and every spend entry sit on the Credits page.',
          url: '/app/#credits',
          cta: 'See credits and pricing',
          zh: {
            label: '自有推荐',
            title: '先算清成本，再拉同事一起干',
            desc: '1 个额度解锁 1 条线索的联系方式，解锁后永久可查。三档套餐和每一笔消耗都在额度页列清楚。',
            cta: '看额度与价格'
          }
        }
      ]
    }
  };

  if (!CONFIG.enabled) return;

  // Same precedence as the dashboard: ?lang= -> referrer site -> saved choice.
  function isZh() {
    try {
      var q = new URLSearchParams(location.search).get('lang');
      if (q === 'zh') return true;
      if (q === 'en') return false;
      // The site the visitor arrived from beats a stale saved choice, or an
      // English landing-page click would keep loading a Chinese dashboard.
      var ref = String(document.referrer || '');
      if (/(^|\/\/)(www\.)?(leadsai\.cc|xdcodes\.leadsai\.cc)/i.test(ref)) {
        return /\/zh(\/|\?|#|$)/i.test(ref);
      }
      if (localStorage.getItem('ls_lang') === 'zh') return true;
    } catch (e) { /* private mode */ }
    return false;
  }

  var STYLE_ID = 'ls-sponsor-css';
  var DAY = 86400000;

  function css() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent =
      '.ls-sp{position:relative;display:grid;grid-template-columns:1fr auto;align-items:center;gap:18px;' +
      'max-width:728px;margin:26px auto 30px;padding:14px 40px 14px 18px;' +
      'border:1px solid #dfe6f3;border-radius:14px;background:linear-gradient(180deg,#f8faff,#f1f5fd);' +
      'text-align:left;font:inherit}' +
      '.ls-sp .ls-sp-label{position:absolute;top:-9px;left:14px;font:700 9.5px/1 inherit;letter-spacing:.09em;' +
      'text-transform:uppercase;color:#8d9ab1;background:#fff;padding:3px 7px;border:1px solid #e3e9f4;border-radius:5px}' +
      '.ls-sp .ls-sp-txt{display:flex;flex-direction:column;gap:4px;min-width:0}' +
      '.ls-sp .ls-sp-brand{font:600 11px/1.2 inherit;letter-spacing:.02em;color:#6d7b93}' +
      '.ls-sp .ls-sp-title{font:700 15px/1.35 inherit;color:#12203a;margin:0}' +
      '.ls-sp .ls-sp-desc{font:400 12.5px/1.55 inherit;color:#5b6b85;margin:0}' +
      '.ls-sp .ls-sp-cta{flex:0 0 auto;display:inline-block;background:#1f4fd8;color:#fff;' +
      'padding:10px 16px;border-radius:10px;font:700 13px/1 inherit;text-decoration:none;white-space:nowrap}' +
      '.ls-sp .ls-sp-cta:hover{background:#1a43b8;color:#fff;text-decoration:none}' +
      '.ls-sp .ls-sp-x{position:absolute;top:6px;right:8px;border:0;background:none;color:#9aa6bb;' +
      'font:400 15px/1 inherit;cursor:pointer;padding:4px}' +
      '@media(max-width:640px){.ls-sp{grid-template-columns:1fr;align-items:stretch;gap:11px;padding:16px 36px 16px 16px}' +
      '.ls-sp .ls-sp-cta{text-align:center}}';
    document.head.appendChild(st);
  }

  function pick(list) {
    if (!list || !list.length) return null;
    var idx = Math.floor(Date.now() / DAY) % list.length;
    return list[idx] || list[0];
  }

  function safeUrl(u) {
    var s = String(u || '').trim();
    if (!s) return '';
    if (s.charAt(0) === '/') return s;                 // same-site path
    if (/^https:\/\//i.test(s)) return s;              // https only
    return '';
  }

  function withUtm(url, slot) {
    if (url.charAt(0) === '/') return url;
    var sep = url.indexOf('?') === -1 ? '?' : '&';
    return url + sep + 'utm_source=leadsai&utm_medium=sponsor&utm_campaign=' + encodeURIComponent(slot);
  }

  function dismissed(slot) {
    try {
      var until = Number(localStorage.getItem('ls_sp_' + slot) || 0);
      return until > Date.now();
    } catch (e) { return false; }
  }

  function render(el, slot) {
    var item = pick(CONFIG.slots[slot]);
    if (!item) { el.style.display = 'none'; return; }
    if (item.zh && isZh()) {
      item = Object.assign({}, item, item.zh);
      if (item.zh) delete item.zh;
    }
    var url = safeUrl(item.url);
    if (!url) { el.style.display = 'none'; return; }
    if (dismissed(slot)) { el.style.display = 'none'; return; }

    css();
    el.style.display = '';  // let .ls-sp own the layout (grid)
    el.className = 'ls-sp';

    var label = document.createElement('span');
    label.className = 'ls-sp-label';
    label.textContent = item.label || 'Sponsored';

    var txt = document.createElement('div');
    txt.className = 'ls-sp-txt';

    if (item.brand) {
      var brand = document.createElement('span');
      brand.className = 'ls-sp-brand';
      brand.textContent = item.brand;
      txt.appendChild(brand);
    }
    var title = document.createElement('p');
    title.className = 'ls-sp-title';
    title.textContent = item.title || '';
    txt.appendChild(title);

    if (item.desc) {
      var desc = document.createElement('p');
      desc.className = 'ls-sp-desc';
      desc.textContent = item.desc;
      txt.appendChild(desc);
    }

    var cta = document.createElement('a');
    cta.className = 'ls-sp-cta';
    cta.href = withUtm(url, slot);
    cta.textContent = item.cta || 'Learn more';
    if (url.charAt(0) === '/') {
      cta.removeAttribute('target');
    } else {
      cta.target = '_blank';
      cta.rel = 'sponsored nofollow noopener noreferrer';
    }

    var x = document.createElement('button');
    x.className = 'ls-sp-x';
    x.type = 'button';
    x.setAttribute('aria-label', isZh() ? '隐藏推荐位' : 'Hide sponsor');
    x.innerHTML = '&times;';
    x.onclick = function () {
      el.style.display = 'none';
      el.innerHTML = '';
      try {
        localStorage.setItem('ls_sp_' + slot,
          String(Date.now() + (CONFIG.dismissDays || 7) * DAY));
      } catch (e) { /* private mode */ }
    };

    el.textContent = '';
    el.appendChild(label);
    el.appendChild(txt);
    el.appendChild(cta);
    el.appendChild(x);
  }

  function init() {
    var nodes = document.querySelectorAll('[data-sponsor-slot]');
    for (var i = 0; i < nodes.length; i++) {
      var slot = nodes[i].getAttribute('data-sponsor-slot');
      if (!slot || !CONFIG.slots[slot]) { nodes[i].style.display = 'none'; continue; }
      render(nodes[i], slot);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
