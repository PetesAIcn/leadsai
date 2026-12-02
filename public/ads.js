/* LeadsAI · Adsterra slots (responsive, low-intrusion)
 * ------------------------------------------------------------------
 * Only ONE slot is mounted per page, in a non-critical bottom area:
 *   - Desktop (>=768px): 728x90 leaderboard
 *   - Mobile  (<768px) : 320x50 mobile banner
 *
 * Deliberately NOT used:
 *   - abscloud.org/1  -> Popunder, opens a new tab/window
 *   - bauval.org/14   -> Social Bar, fixed floating overlay
 *   - 160x300/160x600 -> tall skyscrapers, no suitable sidebar
 *   - bauval.org/21   -> 340px native card, kept as backup only
 *
 * Every page shows at most one slot, so reusing one atOptions key per
 * breakpoint is safe.
 * ------------------------------------------------------------------
 */
(function () {
  function iframeAd(key, width, height) {
    return '<script>\n' +
      '  atOptions = {\n' +
      "    'key' : '" + key + "',\n" +
      "    'format' : 'iframe',\n" +
      '    \'height\' : ' + height + ',\n' +
      '    \'width\' : ' + width + ',\n' +
      "    'params' : {}\n" +
      '  };\n' +
      '</script>\n' +
      '<script data-cfasync="false" src="https://bauval.org/22/' + key + '"></script>';
  }

  // Active units
  var BANNER_PC_728 = iframeAd('76d8c9d64ea16f19a92e9ac5650a9c37', 728, 90);
  var BANNER_MOBILE_320 = iframeAd('f5a5841706633b69f29a43c299fb3fb7', 320, 50);

  // Backup units (not mounted yet): square, half-page, 468 banner, 160 skyscrapers, native card.
  // var SQUARE_300 = iframeAd('c974309222276b8d3e99b94fa2987fbc', 300, 250);
  // var BANNER_PC_468 = iframeAd('21772225642fc150d4a82726f86e288c', 468, 60);
  // var SKY_160x300 = iframeAd('4ca672ef019e800a0b6ca4d273172057', 160, 300);
  // var SKY_160x600 = iframeAd('73a17ea6e4350a45864a5feba8ac22fa', 160, 600);
  // var NATIVE_340 = '<script async fetchpriority="high" data-cfasync="false" src="https://bauval.org/21/7af777e62b792fe4e0a302e81aaebf50"></script>' +
  //   '<div id="container-7af777e62b792fe4e0a302e81aaebf50"></div>';
  // Note: popunder https://abscloud.org/1/a4698e17bae34283be89418c887259bd and social bar
  //       https://bauval.org/14/a6b62380f4eebfc16be601d56b3a0927 stay unused on purpose.

  function responsive(mobile, desktop) {
    return { mobile: mobile, desktop: desktop };
  }

  window.LEADSAI_ADS = {
    homeBottom: responsive(BANNER_MOBILE_320, BANNER_PC_728),
    termsBottom: responsive(BANNER_MOBILE_320, BANNER_PC_728),
    privacyBottom: responsive(BANNER_MOBILE_320, BANNER_PC_728),
    appLeadsBottom: responsive(BANNER_MOBILE_320, BANNER_PC_728),
    publicPush: '',
  };

  /* ---- injection logic ------------------------------------------------ */
  var CFG = window.LEADSAI_ADS || {};
  var MAP = {
    'slot-home-bottom': 'homeBottom',
    'slot-terms-bottom': 'termsBottom',
    'slot-privacy-bottom': 'privacyBottom',
    'slot-app-leads-bottom': 'appLeadsBottom',
    'slot-public-push': 'publicPush',
  };
  var mq = window.matchMedia ? window.matchMedia('(max-width: 767px)') : null;
  var mountedMode = {};

  function isMobile() {
    return mq ? mq.matches : window.innerWidth < 768;
  }

  function pick(entry) {
    if (!entry) return '';
    if (typeof entry === 'string') return entry;
    var mobile = isMobile();
    return (mobile ? (entry.mobile || entry.desktop) : (entry.desktop || entry.mobile)) || '';
  }

  var FB_KEY = 'leadsai_fb_until';

  function fallbackCSS() {
    if (document.getElementById('lsfb-css')) return;
    var st = document.createElement('style');
    st.id = 'lsfb-css';
    st.textContent =
      '.lsfb{position:relative;display:flex;align-items:center;justify-content:center;gap:14px;' +
      'flex-wrap:wrap;text-align:left;padding:13px 34px 13px 16px;border:1px solid #dbe6fb;' +
      'border-radius:14px;background:linear-gradient(180deg,#f7faff,#eef4ff)}' +
      '.lsfb-t{display:flex;flex-direction:column;gap:3px;max-width:600px}' +
      '.lsfb-t strong{font:700 14.5px/1.35 inherit;color:#12203a}' +
      '.lsfb-t span{font:400 12.5px/1.5 inherit;color:#5b6b85}' +
      '.lsfb-a{display:inline-block;background:#1f4fd8;color:#fff;padding:9px 15px;border-radius:10px;' +
      'font:700 13px/1 inherit;text-decoration:none;white-space:nowrap}' +
      '.lsfb-a:hover{background:#1a43b8;text-decoration:none;color:#fff}' +
      '.lsfb-x{position:absolute;top:5px;right:7px;border:0;background:none;color:#93a1b8;' +
      'font:400 15px/1 inherit;cursor:pointer;padding:3px}' +
      '@media(max-width:640px){.lsfb{flex-direction:column;align-items:stretch;gap:10px}' +
      '.lsfb-a{text-align:center}}';
    document.head.appendChild(st);
  }

  function mountFallback(el) {
    var until = 0;
    try { until = Number(localStorage.getItem(FB_KEY) || 0); } catch (e) { /* private mode */ }
    if (until > Date.now()) { el.style.display = 'none'; el.innerHTML = ''; return; }
    fallbackCSS();
    el.innerHTML =
      '<div class="lsfb">' +
        '<div class="lsfb-t">' +
          '<strong>Still deciding? Read a full record first</strong>' +
          '<span>20 sample pages — company, deadline, contact and source URL exactly as they appear in the workspace. No sign-up.</span>' +
        '</div>' +
        '<a class="lsfb-a" href="/leads/">Open the library &rarr;</a>' +
        '<button class="lsfb-x" type="button" aria-label="Dismiss">&times;</button>' +
      '</div>';
    el.style.display = 'block';
    var x = el.querySelector('.lsfb-x');
    if (x) {
      x.onclick = function () {
        el.style.display = 'none';
        el.innerHTML = '';
        try { localStorage.setItem(FB_KEY, String(Date.now() + 86400000)); } catch (e) { /* ignore */ }
      };
    }
  }

  function debounce(fn, ms) {
    var t = null;
    return function () {
      clearTimeout(t);
      t = setTimeout(fn, ms);
    };
  }

  function mount() {
    var mode = isMobile() ? 'mobile' : 'desktop';
    Object.keys(MAP).forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      if (mountedMode[id] === mode) return; // no need to re-insert on same breakpoint
      mountedMode[id] = mode;

      var code = pick(CFG[MAP[id]]);
      if (!code || !String(code).trim()) {
        el.style.display = 'none';
        el.innerHTML = '';
        return;
      }

      el.style.display = 'block';
      el.innerHTML = code;
      // If the network has no fill (typical for CN traffic on Adsterra), swap the
      // empty slot for our own sample-library promo instead of leaving a blank band.
      if (el._fillTimer) clearTimeout(el._fillTimer);
      el._fillTimer = setTimeout(function () {
        var ifr = el.querySelector('iframe');
        if (ifr && ifr.offsetHeight >= 10) return;
        mountFallback(el);
      }, 6000);
      // innerHTML-inserted scripts do not execute; recreate each node.
      var scripts = el.querySelectorAll('script');
      for (var i = 0; i < scripts.length; i++) {
        var old = scripts[i];
        var s = document.createElement('script');
        for (var j = 0; j < old.attributes.length; j++) {
          s.setAttribute(old.attributes[j].name, old.attributes[j].value);
        }
        s.textContent = old.textContent;
        old.parentNode.replaceChild(s, old);
      }
    });
  }

  var onBreakpoint = debounce(mount, 150);
  if (mq) {
    if (mq.addEventListener) mq.addEventListener('change', onBreakpoint);
    else if (mq.addListener) mq.addListener(onBreakpoint);
  } else {
    window.addEventListener('resize', onBreakpoint);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();
