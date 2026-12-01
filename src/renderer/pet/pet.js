/* Desktop Pet runtime: dynamic click-through, cross-screen dragging, context routing, news/alert/CA bubbles. */
(async function () {
  'use strict';

  const API = window.DafeiyuPetAPI;
  const C = window.DafeiyuCore;
  const I18n = window.DafeiyuI18n;
  const F = window.TrenchFinance;
  const NewsCore = window.DafeiyuNews;
  const SmartMoney = window.DafeiyuSmartMoney;
  const MotionUI = window.DafeiyuMotionUI;
  const Sound = window.DafeiyuSound;

  const RESULT_VISIBLE_MS = 5000;
  const WIN_W = 440;
  const WIN_H = 520;
  const PROVIDER_ICONS = {
    gmgn: '../../../assets/icons/provider-gmgn.png',
    binance: '../../../assets/icons/provider-binance.png'
  };
  const TWEET_AVATARS = {
    cz: '../../../assets/icons/avatar-cz.png',
    heyi: '../../../assets/icons/avatar-heyi.png',
    elon: '../../../assets/icons/avatar-elon.png'
  };
  const CHAIN_ICONS = {
    bsc: '../../../assets/icons/chains/bsc.png',
    sol: '../../../assets/icons/chains/sol.png',
    eth: '../../../assets/icons/chains/eth.png',
    base: '../../../assets/icons/chains/base.png',
    hyperevm: '../../../assets/icons/chains/hyperevm.png',
    robinhood: '../../../assets/icons/chains/robinhood.png',
    elysium: '../../../assets/icons/chains/elysium.png',
    xlayer: '../../../assets/icons/chains/xlayer.png',
    arbitrum: '../../../assets/icons/chains/arbitrum.png'
  };

  const world = document.getElementById('pet-world');
  const petBox = document.getElementById('pet-box');
  const motionEl = document.getElementById('pet-motion');
  const canvas = document.getElementById('pet-canvas');
  const hit = document.getElementById('pet-hit');
  const pocket = document.getElementById('pet-pocket');
  const bubble = document.getElementById('pet-bubble');
  const bubbleThoughts = document.getElementById('bubble-thoughts');
  const bubbleDotBig = document.getElementById('bubble-dot-big');
  const bubbleDotSmall = document.getElementById('bubble-dot-small');
  const bubbleHead = document.getElementById('bubble-head');
  const bubbleBody = document.getElementById('bubble-body');
  const bubbleActions = document.getElementById('bubble-actions');
  const bubbleClose = document.getElementById('bubble-close');
  const menu = document.getElementById('pet-menu');
  const menuGrid = document.getElementById('menu-grid');
  const menuDndBtn = document.getElementById('menu-dnd-btn');

  let state = await API.getState();
  document.documentElement.dataset.platform = state.appInfo?.platform || '';
  let settings = C.sanitizeSettings(state.settings);
  let activeSkin = state.activeSkin;
  const buildSpeaker = (skin, lang) => {
    const custom = { ...(skin?.phrases || {}) };
    if (lang === 'en' && I18n?.EN_PHRASES && (!skin || skin.id === 'dafeiyu')) {
      Object.assign(custom, I18n.EN_PHRASES);
    }
    return C.createSpeaker(Math.random, custom);
  };
  let speaker = buildSpeaker(activeSkin, settings.language);
  const tr = (key, vars) => I18n ? I18n.t(settings.language, key, vars) : key;
  const rig = WhaleRig.create(canvas, activeSkin);

  let action = 'idle';
  let sleeping = false;
  let actionTimer = 0;
  let bubbleTimer = 0;
  let idleTimer = 0;
  let financeTimer = 0;
  let financeGeneration = 0;
  let pointer = null;
  let clicks = [];
  let petBounds = { x: 130, y: 310, size: 180 };

  let audioCtx = null;
  let clickBuffer = null;
  let clickLoading = null;
  let clickSoundUrlLoaded = '';
  let clickSource = null;
  let audioGeneration = 0;

  // News + Smart Money queues & active mode tracking
  const newsQueue = [];
  const smartMoneyQueue = [];
  let activeBubbleMode = ''; // '' | 'companion' | 'finance' | 'news' | 'alert' | 'ca' | 'smartmoney'
  let lastInteractive = false;
  let lastHitSig = '';
  let powerPaused = false;
  let petXOverride = Number.isFinite(state.petLayout?.petX) ? state.petLayout.petX : null;
  let petYOverride = Number.isFinite(state.petLayout?.petY) ? state.petLayout.petY : null;

  function applyTheme(skin) {
    const t = skin?.bubbleTheme || {};
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--bubble-stroke', t.stroke || '#243468');
    rootStyle.setProperty('--bubble-fill', t.fill || '#ffffff');
    rootStyle.setProperty('--bubble-text', t.text || '#253858');
    rootStyle.setProperty('--bubble-accent', t.accent || '#4667a7');
  }

  function setInteractive(flag) {
    const next = Boolean(flag);
    if (lastInteractive === next) return;
    lastInteractive = next;
    API.setInteractive(next);
  }

  function isPointInRect(x, y, el, pad = 4) {
    if (!el || el.hidden) return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
  }

  function reportHitRects() {
    if (!API.setHitRects) return;
    const rects = [];
    if (settings.enabled) {
      if (settings.collapsed) {
        if (!pocket.hidden) {
          const r = pocket.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            rects.push({ left: Math.round(r.left - 6), top: Math.round(r.top - 6), right: Math.round(r.right + 6), bottom: Math.round(r.bottom + 6) });
          }
        }
      } else {
        for (const [el, pad] of [[hit, 6], [bubble, 6], [menu, 6]]) {
          if (!el || el.hidden) continue;
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            rects.push({ left: Math.round(r.left - pad), top: Math.round(r.top - pad), right: Math.round(r.right + pad), bottom: Math.round(r.bottom + pad) });
          }
        }
      }
    }
    const sig = JSON.stringify(rects);
    if (sig !== lastHitSig) {
      lastHitSig = sig;
      API.setHitRects(rects);
    }
  }

  function syncHitTesting(clientX, clientY) {
    if (pointer) {
      setInteractive(true);
      return;
    }
    const over =
      isPointInRect(clientX, clientY, hit, 4) ||
      isPointInRect(clientX, clientY, pocket, 4) ||
      isPointInRect(clientX, clientY, bubble, 6) ||
      isPointInRect(clientX, clientY, menu, 6);
    setInteractive(over);
  }

  function placeOverlays() {
    const size = settings.size;
    const defaultPx = Math.round((WIN_W - size) / 2);
    const defaultPy = Math.round(WIN_H - size - 16);
    const px = petXOverride == null
      ? defaultPx
      : C.clamp(Math.round(petXOverride), -Math.round(size * 0.75), WIN_W - Math.round(size * 0.25));
    const py = petYOverride == null
      ? defaultPy
      : C.clamp(Math.round(petYOverride), -Math.round(size * 0.75), defaultPy);
    petBounds = { x: px, y: py, size };
    if (window.DafeiyuPetBounds?.computeRigViewportBounds && typeof rig.setViewportBounds === 'function') {
      rig.setViewportBounds(window.DafeiyuPetBounds.computeRigViewportBounds(px, py, size, WIN_W, WIN_H));
    }

    Object.assign(petBox.style, {
      left: `${px}px`,
      top: `${py}px`,
      width: `${size}px`,
      height: `${size}px`
    });
    Object.assign(pocket.style, {
      right: '',
      bottom: '',
      left: `${C.clamp(Math.round(px + size / 2 - 26), 10, WIN_W - 62)}px`,
      top: `${C.clamp(Math.round(py + size / 2 - 26), 10, WIN_H - 62)}px`
    });

    if (!bubble.hidden) {
      const isRich = bubble.classList.contains('rich-bubble');
      const isFinance = bubble.classList.contains('finance-bubble');
      const bw = isFinance ? 292 : isRich ? 304 : C.clamp(size + 26, 178, 240);
      bubble.style.width = `${bw}px`;
      const bh = bubble.offsetHeight || 96;
      const gap = 24 + size * 0.08;
      const showBelow = py < bh + gap + 10;
      bubble.classList.toggle('bubble-below', showBelow);
      const left = C.clamp(px + size / 2 - bw / 2, 10, WIN_W - bw - 10);
      const top = showBelow
        ? C.clamp(py + size + 16, 10, WIN_H - bh - 10)
        : C.clamp(py - bh - gap, 10, WIN_H - bh - 48);
      bubble.style.left = `${left}px`;
      bubble.style.top = `${top}px`;

      const headX = px + size / 2;
      const relHeadX = headX - left;
      const offset = relHeadX - bw / 2;
      const smallX = C.clamp(Math.round(relHeadX), Math.max(-18, 8 - left), Math.min(bw + 18, WIN_W - 8 - left));
      const bigX = Math.abs(offset) < 24
        ? C.clamp(Math.round(relHeadX - 16), 32, bw - 32)
        : C.clamp(Math.round(relHeadX - Math.sign(offset) * Math.min(34, Math.abs(offset) * 0.28)), 34, bw - 34);
      bubbleThoughts.setAttribute('viewBox', `0 0 ${bw} 36`);
      bubbleDotBig.setAttribute('cx', String(bigX));
      bubbleDotBig.setAttribute('cy', '10');
      bubbleDotSmall.setAttribute('cx', String(smallX));
      bubbleDotSmall.setAttribute('cy', '27');
      bubble.classList.toggle('bubble-flip-outline', offset > 24);
    }

    if (!menu.hidden) {
      const mw = 274;
      const mh = menu.offsetHeight || 280;
      const menuBelow = py < mh + 18;
      menu.style.left = `${C.clamp(px + size / 2 - mw / 2, 10, WIN_W - mw - 10)}px`;
      menu.style.top = `${menuBelow ? C.clamp(py + size + 10, 10, WIN_H - mh - 10) : C.clamp(py - mh - 10, 10, WIN_H - mh - 10)}px`;
    }

    reportHitRects();
  }

  function render() {
    const lang = I18n ? I18n.normalizeLang(settings.language) : 'zh';
    if (I18n) I18n.applyDomI18n(lang, document);
    menuGrid.querySelectorAll('button[data-action]').forEach(btn => {
      btn.textContent = I18n ? I18n.actionName(lang, btn.dataset.action) : btn.textContent;
    });

    const reduced = settings.reducedMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.documentElement.classList.toggle('reduced', reduced);
    world.classList.toggle('reduced', reduced);
    petBox.hidden = settings.collapsed || !settings.enabled;
    pocket.hidden = !settings.collapsed || !settings.enabled;
    if (!settings.enabled || settings.collapsed) {
      bubble.hidden = true;
      menu.hidden = true;
    }
    menuDndBtn.textContent = settings.newsDnd ? tr('pet.menuDndOn') : tr('pet.menuDnd');
    menuDndBtn.classList.toggle('active', Boolean(settings.newsDnd));

    placeOverlays();
    rig.configure({
      size: settings.size,
      enabled: settings.enabled && !settings.collapsed,
      reduced
    });
  }

  function resetBubbleClasses() {
    bubble.classList.remove('finance-bubble', 'rich-bubble', 'news-bubble', 'alert-bubble', 'ca-bubble', 'smart-money-bubble', 'sm-buy', 'sm-sell');
    bubble.removeAttribute('title');
  }

  function hideBubble() {
    clearTimeout(bubbleTimer);
    bubbleTimer = 0;
    activeBubbleMode = '';
    bubble.hidden = true;
    bubbleActions.hidden = true;
    bubbleActions.replaceChildren();
    setInteractive(false);
    reportHitRects();
  }

  function scheduleBubbleClose(ms) {
    clearTimeout(bubbleTimer);
    if (!ms || ms <= 0) {
      bubbleTimer = 0;
      return;
    }
    bubbleTimer = setTimeout(() => {
      if (activeBubbleMode === 'smartmoney') {
        smartMoneyQueue.shift();
        if (smartMoneyQueue.length) {
          showCurrentSmartMoneyBubble();
          return;
        }
      }
      if (activeBubbleMode === 'news') {
        const expired = newsQueue.shift();
        if (expired?.item?.id) API.markNewsRead(expired.item.id).catch(() => {});
        if (newsQueue.length) {
          showCurrentNewsBubble();
          return;
        }
      }
      hideBubble();
      if (smartMoneyQueue.length) showCurrentSmartMoneyBubble();
      else if (newsQueue.length) showCurrentNewsBubble();
    }, ms);
  }

  function say(text, demo = false, duration = RESULT_VISIBLE_MS, chain = '') {
    stopFinance();
    resetBubbleClasses();
    activeBubbleMode = 'companion';
    bubbleHead.textContent = demo
      ? tr('pet.demoHead', { chain: chain ? ` · ${chain === 'bsc' ? 'BSC' : 'Solana'}` : '' })
      : '';
    const p = document.createElement('p');
    p.className = 'bubble-text';
    p.textContent = text;
    bubbleBody.replaceChildren(p);
    bubbleActions.hidden = true;
    bubbleActions.replaceChildren();
    bubble.hidden = false;
    placeOverlays();
    scheduleBubbleClose(duration);
  }

  function stopFinance() {
    financeGeneration++;
    clearTimeout(financeTimer);
    financeTimer = 0;
  }

  function setFinanceHead(provider, text, isStale = false) {
    const key = provider === 'binance' ? 'binance' : 'gmgn';
    const icon = document.createElement('img');
    icon.className = `provider-icon ${key}${isStale ? ' stale' : ''}`;
    icon.src = PROVIDER_ICONS[key];
    icon.alt = '';
    icon.width = 15;
    icon.height = 15;
    const span = document.createElement('span');
    span.textContent = text;
    bubbleHead.replaceChildren(icon, span);
  }

  function renderFinanceRows(rows) {
    bubbleBody.replaceChildren();
    for (const row of rows.slice(0, 2)) {
      const line = document.createElement('div');
      line.className = 'finance-row';
      const lbl = document.createElement('span');
      lbl.textContent = row.label;
      const val = document.createElement('strong');
      val.textContent = row.text;
      val.className = row.amount == null
        ? 'finance-missing'
        : row.pnl && Number(row.amount)
          ? Number(row.amount) > 0 ? 'finance-positive' : 'finance-negative'
          : 'finance-neutral';
      line.append(lbl, val);
      bubbleBody.append(line);
    }
  }

  async function showFinanceBubble(provider, detectedChain = '') {
    stopFinance();
    clearTimeout(bubbleTimer);
    bubbleTimer = 0;
    resetBubbleClasses();
    activeBubbleMode = 'finance';
    bubble.classList.add('rich-bubble', 'finance-bubble');

    const generation = financeGeneration;
    let finished = false;
    let lastData = null;
    const startedAt = Date.now();
    const labelName = provider === 'binance' ? tr('finance.binanceTabTitle') : 'GMGN';

    setFinanceHead(provider, `${labelName} · ${tr('pet.querying')}`);
    const loadingP = document.createElement('p');
    loadingP.className = 'news-title';
    loadingP.textContent = tr('pet.loading');
    bubbleBody.replaceChildren(loadingP);
    bubbleActions.hidden = true;
    bubbleActions.replaceChildren();
    bubble.hidden = false;
    placeOverlays();

    const alive = () => generation === financeGeneration && !pointer && !bubble.hidden && settings.enabled && !settings.collapsed;

    const available = data => provider === 'binance'
      ? data?.rows?.some(r => r.amount != null)
      : data?.balance != null || data?.pnl != null;

    const complete = data => provider === 'binance'
      ? data?.rows?.length === 2 && data.rows.every(r => r.amount != null)
      : data?.balance != null && data?.pnl != null;

    function draw(data) {
      if (!alive()) return;
      lastData = data;
      const time = data?.at ? new Date(data.at).toLocaleTimeString('zh-CN', { hour12: false }) : '';
      const stale = Array.isArray(data?.staleFields) ? data.staleFields : [];
      const stateText = data?.refreshing
        ? (data.cached ? '上次 ' : '') + time + ' · 更新中'
        : stale.length
          ? time + ' · 含上次结果'
          : data?.cached && data?.nextRefreshAt > Date.now()
            ? '上次 ' + time
            : data?.cached
              ? '上次 ' + time + (data?.reason ? ' · 暂未更新' : '')
              : time + (data?.reason ? ' · 未全部更新' : '');

      if (provider === 'gmgn') {
        setFinanceHead('gmgn', 'GMGN' + (data?.name ? ` · ${data.name}` : '') + (time ? ` · ${data?.cached || stale.length ? '上次 ' : ''}${time}` : ''));
        bubble.title = `${data?.name || 'GMGN'} · ${data?.count || 0} 个钱包\n仅汇总当前保存的钱包名单。${data?.reason || ''}`;
      } else {
        setFinanceHead('binance', `币安${stateText ? ' · ' + stateText : ''}`);
        bubble.title = (data?.scope || '') + (data?.reason || '');
      }

      const rows = provider === 'binance'
        ? (data?.rows || []).map(row => ({
            label: row.label,
            amount: row.amount,
            pnl: row.pnl,
            text: row.amount == null
              ? (data?.refreshing ? '更新中…' : '未取得')
              : (row.pnl && Number(row.amount) > 0 ? '+' : '') + F.format(row.amount, 2) + ' ' + row.unit
          }))
        : [
            { label: (data?.symbol || '主币') + '余额', amount: data?.balance, text: F.format(data?.balance, 8) ?? (data?.refreshing ? '更新中…' : '暂未取得') },
            { label: '1日已实现', amount: data?.pnl, pnl: true, text: F.format(data?.pnl, 2, true) ?? (data?.refreshing ? '更新中…' : '暂未取得') }
          ];

      renderFinanceRows(rows);

      if (!available(data) && !data?.refreshing && data?.reason) {
        const errP = document.createElement('p');
        errP.className = 'news-title';
        errP.textContent = data.reason;
        bubbleBody.replaceChildren(errP);
        bubbleActions.replaceChildren();
        const goBtn = document.createElement('button');
        goBtn.className = 'primary-pill';
        goBtn.textContent = tr('pet.goConfig');
        goBtn.addEventListener('click', () => API.openHome(provider === 'binance' ? 'binance-settings' : 'gmgn-settings'));
        bubbleActions.append(goBtn);
        bubbleActions.hidden = false;
      } else {
        bubbleActions.hidden = true;
      }
      placeOverlays();
    }

    function end(data, error) {
      finished = true;
      if (!alive()) return;
      const reason = error?.message || data?.reason || '';
      if (!available(data) && available(lastData)) {
        draw({ ...lastData, cached: true, refreshing: false, reason: reason || tr('pet.interrupted') });
      } else if (data) {
        draw({ ...data, refreshing: false });
      } else {
        setFinanceHead(provider, `${labelName} · ${tr('pet.stale')}`, true);
        const p = document.createElement('p');
        p.className = 'news-title';
        p.textContent = reason || tr('pet.interrupted');
        bubbleBody.replaceChildren(p);
        placeOverlays();
      }
      scheduleBubbleClose(RESULT_VISIBLE_MS);
    }

    async function poll() {
      if (!alive() || finished) return;
      if (Date.now() - startedAt > 150000) {
        end(null, new Error(tr('pet.timeout')));
        return;
      }
      try {
        const res = provider === 'binance'
          ? await API.binancePeek(settings.binanceView)
          : await API.gmgnPeek(detectedChain);
        const finance = res?.finance;
        if (!alive()) return;
        if (!finance || !finance.refreshing) {
          end(finance);
          return;
        }
        if (available(finance) && (!complete(lastData) || complete(finance))) {
          draw(finance);
        }
      } catch (err) {
        end(null, err);
        return;
      }
      if (alive() && !finished) {
        financeTimer = setTimeout(poll, 450);
      }
    }

    try {
      const peekRes = provider === 'binance'
        ? await API.binancePeek(settings.binanceView)
        : await API.gmgnPeek(detectedChain);
      if (alive() && available(peekRes?.finance)) {
        draw({ ...peekRes.finance, cached: true, refreshing: true });
      }
      const startRes = provider === 'binance'
        ? await API.binanceStart(settings.binanceView)
        : await API.gmgnStart(detectedChain);
      if (!alive()) return;
      const finance = startRes?.finance;
      if (available(finance)) draw(finance);
      if (!finance?.refreshing) {
        end(finance);
        return;
      }
      financeTimer = setTimeout(poll, 420);
    } catch (error) {
      end(null, error);
    }
  }

  function showCurrentNewsBubble() {
    if (!newsQueue.length || !settings.enabled || settings.collapsed) return;
    stopFinance();
    clearTimeout(bubbleTimer);
    resetBubbleClasses();
    activeBubbleMode = 'news';
    bubble.classList.add('rich-bubble', 'news-bubble');

    const entry = newsQueue[0];
    const item = entry.item;
    const isUrgent = entry.priority === 'urgent';

    const avatarKey = NewsCore.detectTweetAvatar ? NewsCore.detectTweetAvatar(item) : '';
    let lead;
    if (avatarKey && TWEET_AVATARS[avatarKey]) {
      lead = document.createElement('img');
      lead.className = `provider-icon tweet-avatar avatar-${avatarKey}${isUrgent ? ' urgent' : ''}`;
      lead.src = TWEET_AVATARS[avatarKey];
      lead.alt = '';
      lead.width = 17;
      lead.height = 17;
    } else {
      lead = document.createElement('span');
      lead.className = `live-dot ${isUrgent ? 'urgent' : ''}`;
    }
    const timeStr = new Date(item.timestampMs).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    const titleSpan = document.createElement('span');
    titleSpan.textContent = `${item.source} · ${timeStr}`;

    bubbleHead.replaceChildren(lead, titleSpan);
    if (newsQueue.length > 1) {
      const dots = document.createElement('span');
      dots.className = 'pagination-dots';
      const maxDots = Math.min(5, newsQueue.length);
      for (let i = 0; i < maxDots; i++) {
        const d = document.createElement('span');
        d.className = `pagination-dot ${i === 0 ? 'active' : ''}`;
        dots.append(d);
      }
      bubbleHead.append(dots);
    }

    const p = document.createElement('p');
    p.className = 'news-title';
    p.textContent = settings.language === 'en' ? (item.titleEn || item.displayTitle) : (item.titleZh || item.displayTitle);
    bubbleBody.replaceChildren(p);

    if (item.aiSummary) {
      const ai = document.createElement('div');
      ai.className = 'news-ai-snippet';
      ai.textContent = tr('pet.newsAi', { text: item.aiSummary });
      bubbleBody.append(ai);
    }

    if (item.coins?.length || entry.matchedKeywords?.length) {
      const pills = document.createElement('div');
      pills.className = 'coin-pills';
      for (const kw of (entry.matchedKeywords || []).slice(0, 3)) {
        const span = document.createElement('span');
        span.className = 'coin-pill urgent';
        span.textContent = tr('pet.newsHit', { kw });
        pills.append(span);
      }
      for (const coin of (item.coins || []).slice(0, 4)) {
        const span = document.createElement('span');
        span.className = 'coin-pill';
        span.textContent = coin;
        pills.append(span);
      }
      bubbleBody.append(pills);
    }

    bubbleActions.replaceChildren();
    const openBtn = document.createElement('button');
    openBtn.className = 'primary-pill';
    openBtn.textContent = tr('news.openBtn');
    openBtn.addEventListener('click', async () => {
      const targetUrl = NewsCore.preferredNewsUrl(item, settings.newsOpenTarget);
      await API.openExternal(targetUrl);
      await API.markNewsRead(item.id);
      newsQueue.shift();
      if (newsQueue.length) showCurrentNewsBubble();
      else hideBubble();
    });
    bubbleActions.append(openBtn);

    if (newsQueue.length > 1) {
      const nextBtn = document.createElement('button');
      nextBtn.dataset.newsNext = '1';
      nextBtn.textContent = tr('pet.newsNext', { n: newsQueue.length });
      nextBtn.addEventListener('click', async () => {
        await API.markNewsRead(item.id);
        newsQueue.shift();
        showCurrentNewsBubble();
      });
      bubbleActions.append(nextBtn);
    }

    const clearBtn = document.createElement('button');
    clearBtn.textContent = tr('pet.newsReadAll');
    clearBtn.addEventListener('click', async () => {
      newsQueue.length = 0;
      await API.markAllNewsRead();
      hideBubble();
    });
    bubbleActions.append(clearBtn);

    bubbleActions.hidden = false;
    bubble.hidden = false;
    placeOverlays();
    scheduleBubbleClose(isUrgent ? 0 : (settings.newsBubbleSeconds || 8) * 1000);
  }

  function showPriceAlertBubble(alert) {
    if (!alert || !settings.enabled || settings.collapsed) return;
    stopFinance();
    clearTimeout(bubbleTimer);
    resetBubbleClasses();
    activeBubbleMode = 'alert';
    bubble.classList.add('rich-bubble', 'alert-bubble');

    const isUp = alert.direction === 'above' || alert.direction === 'up';
    const dot = document.createElement('span');
    dot.className = `live-dot ${isUp ? '' : 'urgent'}`;
    const headText = document.createElement('span');
    headText.textContent = tr('pet.alertSource');
    bubbleHead.replaceChildren(dot, headText);

    const title = document.createElement('p');
    title.className = 'news-title';
    title.textContent = alert.title;
    const sub = document.createElement('div');
    sub.className = 'news-ai-snippet';
    sub.textContent = alert.detail;
    bubbleBody.replaceChildren(title, sub);

    bubbleActions.replaceChildren();
    const goBtn = document.createElement('button');
    goBtn.className = 'primary-pill';
    goBtn.textContent = tr('pet.goBinance');
    goBtn.addEventListener('click', () => {
      API.openExternal(alert.tradeUrl);
      hideBubble();
    });
    bubbleActions.append(goBtn);
    bubbleActions.hidden = false;
    bubble.hidden = false;
    placeOverlays();
    scheduleBubbleClose(0);
  }

  function showCaBubble(payload) {
    if (!settings.enabled || settings.collapsed) return;
    stopFinance();
    clearTimeout(bubbleTimer);
    resetBubbleClasses();
    activeBubbleMode = 'ca';
    bubble.classList.add('rich-bubble', 'ca-bubble');

    if (payload?.error) {
      bubbleHead.textContent = tr('pet.caTitle');
      const p = document.createElement('p');
      p.className = 'news-title';
      p.textContent = payload.error;
      bubbleBody.replaceChildren(p);
      bubbleActions.hidden = true;
      bubble.hidden = false;
      placeOverlays();
      scheduleBubbleClose(5500);
      return;
    }

    const s = payload.snapshot;
    bubbleHead.textContent = `${tr('pet.caTitle')} · ${s.chainLabel}${s.dexId ? ' · ' + s.dexId : ''}`;

    const title = document.createElement('p');
    title.className = 'news-title';
    title.textContent = `${s.symbol}${s.name ? ' · ' + s.name : ''}`;

    const grid = document.createElement('div');
    grid.className = 'ca-grid';
    const metrics = [
      { label: tr('ca.statPrice'), value: s.priceText },
      {
        label: tr('ca.stat24h'),
        value: s.change24h?.text || '-',
        cls: s.change24h ? (s.change24h.value >= 0 ? 'up' : 'down') : ''
      },
      { label: tr('ca.statFdv'), value: s.marketCapText },
      { label: tr('ca.statLiqVol'), value: `${s.liquidityText} / ${s.volume24hText}` }
    ];
    for (const m of metrics) {
      const box = document.createElement('div');
      box.className = 'ca-metric';
      const lbl = document.createElement('span');
      lbl.textContent = m.label;
      const val = document.createElement('strong');
      val.textContent = m.value;
      if (m.cls) val.className = m.cls;
      box.append(lbl, val);
      grid.append(box);
    }
    bubbleBody.replaceChildren(title, grid);

    bubbleActions.replaceChildren();
    const gmgnBtn = document.createElement('button');
    gmgnBtn.className = 'btn-gmgn';
    gmgnBtn.textContent = 'GMGN ↗';
    gmgnBtn.addEventListener('click', () => API.openExternal(s.gmgnUrl));

    const dexBtn = document.createElement('button');
    dexBtn.textContent = 'DexScreener ↗';
    dexBtn.addEventListener('click', () => API.openExternal(s.dexScreenerUrl));

    const copyBtn = document.createElement('button');
    copyBtn.className = 'btn-copy-ca';
    copyBtn.textContent = tr('ca.copy');
    MotionUI.bindCopyMorph(copyBtn, () => s.address, text => API.writeClipboard(text), {
      getCopiedText: () => tr('ca.copied')
    });

    bubbleActions.append(gmgnBtn, dexBtn, copyBtn);
    bubbleActions.hidden = false;
    bubble.hidden = false;
    placeOverlays();
    scheduleBubbleClose(18000);
  }

  function showCurrentSmartMoneyBubble() {
    if (!smartMoneyQueue.length || !settings.enabled || settings.collapsed) return;
    stopFinance();
    clearTimeout(bubbleTimer);
    resetBubbleClasses();
    activeBubbleMode = 'smartmoney';

    const evt = smartMoneyQueue[0];
    const isBuy = evt.side !== 'sell';
    bubble.classList.add('rich-bubble', 'smart-money-bubble', isBuy ? 'sm-buy' : 'sm-sell');

    const chainIconUrl = CHAIN_ICONS[String(evt.chain || '').toLowerCase()] || '';
    let leadEl;
    if (chainIconUrl) {
      leadEl = document.createElement('img');
      leadEl.className = 'sm-chain-icon';
      leadEl.src = chainIconUrl;
      leadEl.alt = evt.chainName || evt.chain || '';
    } else {
      leadEl = document.createElement('span');
      leadEl.className = `live-dot ${isBuy ? '' : 'urgent'}`;
    }

    const chainPill = document.createElement('span');
    chainPill.className = 'sm-chain-pill';
    chainPill.textContent = evt.chainName || evt.chain;

    const sidePill = document.createElement('span');
    sidePill.className = `sm-side-pill ${isBuy ? 'buy' : 'sell'}`;
    sidePill.textContent = isBuy ? tr('sm.buy') : tr('sm.sell');

    const timeSpan = document.createElement('span');
    timeSpan.textContent = new Date(evt.timestampMs || Date.now()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    bubbleHead.replaceChildren(leadEl, chainPill, sidePill, timeSpan);
    if (smartMoneyQueue.length > 1) {
      const dots = document.createElement('span');
      dots.className = 'pagination-dots';
      const maxDots = Math.min(5, smartMoneyQueue.length);
      for (let i = 0; i < maxDots; i++) {
        const d = document.createElement('span');
        d.className = `pagination-dot ${i === 0 ? 'active' : ''}`;
        dots.append(d);
      }
      bubbleHead.append(dots);
    }

    const headline = document.createElement('p');
    headline.className = 'sm-headline';

    const nameEl = document.createElement('strong');
    nameEl.className = 'sm-wallet-name';
    nameEl.textContent = evt.walletLabel || SmartMoney?.shortAddress?.(evt.walletAddress) || '';
    nameEl.style.color = SmartMoney?.sanitizeColor ? SmartMoney.sanitizeColor(evt.walletColor) : (evt.walletColor || '#e11d48');

    const verbEl = document.createElement('span');
    verbEl.textContent = ` ${isBuy ? tr('sm.actionBuy') : tr('sm.actionSell')} `;

    const symEl = document.createElement('strong');
    symEl.className = 'sm-token-symbol';
    symEl.textContent = evt.tokenSymbol || SmartMoney?.shortAddress?.(evt.tokenAddress) || '';

    headline.append(nameEl, verbEl, symEl);
    if (evt.tokenName && evt.tokenName !== evt.tokenSymbol) {
      const fullEl = document.createElement('small');
      fullEl.className = 'sm-token-full';
      fullEl.textContent = ` · ${evt.tokenName}`;
      headline.append(fullEl);
    }

    const grid = document.createElement('div');
    grid.className = 'ca-grid';
    const tradeVal = evt.quoteAmountText
      ? `${evt.quoteAmountText} ${evt.quoteSymbol}`
      : `${evt.tokenAmountText || ''} ${evt.tokenSymbol || ''}`.trim() || '-';
    const cleanMc = evt.marketCapText && evt.marketCapText !== '-' ? evt.marketCapText : '';
    const cleanPrice = evt.priceText && evt.priceText !== '-' ? evt.priceText : '';
    const tokenStatLabel = cleanMc ? tr('ca.statFdv') : tr('sm.statToken');
    const tokenStatVal = cleanMc
      ? (cleanPrice ? `${cleanMc} · ${cleanPrice}` : cleanMc)
      : (`${evt.tokenAmountText || ''} ${evt.tokenSymbol || ''}`.trim() || (SmartMoney?.shortAddress?.(evt.tokenAddress) || '-'));

    for (const [label, value] of [
      [tr('sm.statTrade'), tradeVal],
      [tokenStatLabel, tokenStatVal]
    ]) {
      const box = document.createElement('div');
      box.className = 'ca-metric';
      const lbl = document.createElement('span');
      lbl.textContent = label;
      const val = document.createElement('strong');
      val.textContent = value;
      box.append(lbl, val);
      grid.append(box);
    }

    bubbleBody.replaceChildren(headline, grid);

    bubbleActions.replaceChildren();
    const gmgnBtn = document.createElement('button');
    gmgnBtn.className = 'btn-gmgn';
    gmgnBtn.textContent = tr('sm.openGmgn');
    gmgnBtn.addEventListener('click', () => API.openExternal(evt.gmgnUrl));
    bubbleActions.append(gmgnBtn);

    const copyBtn = document.createElement('button');
    copyBtn.className = 'btn-copy-ca';
    copyBtn.textContent = tr('ca.copy');
    MotionUI.bindCopyMorph(copyBtn, () => evt.tokenAddress, text => API.writeClipboard(text), {
      getCopiedText: () => tr('ca.copied')
    });
    bubbleActions.append(copyBtn);

    if (evt.explorerUrl) {
      const txBtn = document.createElement('button');
      txBtn.textContent = 'Tx ↗';
      txBtn.addEventListener('click', () => API.openExternal(evt.explorerUrl));
      bubbleActions.append(txBtn);
    }

    if (smartMoneyQueue.length > 1) {
      const nextBtn = document.createElement('button');
      nextBtn.textContent = tr('pet.newsNext', { n: smartMoneyQueue.length });
      nextBtn.addEventListener('click', () => {
        smartMoneyQueue.shift();
        showCurrentSmartMoneyBubble();
      });
      bubbleActions.append(nextBtn);
    }

    bubbleActions.hidden = false;
    bubble.hidden = false;
    placeOverlays();
    scheduleBubbleClose(18000);
  }

  async function ensureClickBuffer() {
    const url = activeSkin?.clickSoundUrl || '';
    if (!url) return null;
    if (clickBuffer && clickSoundUrlLoaded === url) return clickBuffer;
    clickSoundUrlLoaded = url;
    clickBuffer = null;
    clickLoading = (async () => {
      try {
        audioCtx ||= new AudioContext();
        if (audioCtx.state === 'suspended') await audioCtx.resume().catch(() => {});
        const resp = await fetch(url);
        if (!resp.ok) return null;
        const arr = await resp.arrayBuffer();
        clickBuffer = await audioCtx.decodeAudioData(arr);
        return clickBuffer;
      } catch {
        return null;
      }
    })();
    return clickLoading;
  }

  async function playClickSound() {
    if (!settings.interactionSound) return;
    const generation = ++audioGeneration;
    audioCtx ||= new AudioContext();
    if (audioCtx.state === 'suspended') await audioCtx.resume().catch(() => {});
    const buf = await ensureClickBuffer();
    if (generation !== audioGeneration || !buf || !settings.interactionSound || audioCtx.state !== 'running') return;
    try { clickSource?.stop(); } catch {}
    const source = audioCtx.createBufferSource();
    const gain = audioCtx.createGain();
    source.buffer = buf;
    gain.gain.value = 0.65;
    source.connect(gain);
    gain.connect(audioCtx.destination);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      if (clickSource === source) clickSource = null;
    };
    source.start();
    clickSource = source;
  }

  function playNotificationSound(presetId) {
    if (!settings.sound || !Sound) return;
    const id = presetId || settings.newsSound || 'chime';
    if (id === 'none') return;
    Sound.play(id, settings.notificationVolume).catch(() => {});
  }

  function scheduleIdle() {
    clearTimeout(idleTimer);
    if (powerPaused || settings.energy === 'quiet' || !settings.enabled || settings.collapsed) return;
    const delay = settings.energy === 'lively' ? 18000 + Math.random() * 17000 : 45000 + Math.random() * 40000;
    idleTimer = setTimeout(() => {
      if (!powerPaused && action === 'idle' && !pointer && menu.hidden) {
        play(Math.random() < 0.5 ? 'peek' : 'sleep', { silent: true, temporary: true });
      }
      scheduleIdle();
    }, delay);
  }

  function wakeFromPowerPause() {
    if (!powerPaused) return;
    powerPaused = false;
    rig.setPaused(false);
  }

  function play(next, { demo = false, silent = false, temporary = false, chain = '', phraseKey = '', skipSound = false } = {}) {
    if (!C.ACTIONS[next]) return false;
    wakeFromPowerPause();
    clearTimeout(actionTimer);
    action = next;
    rig.play(next);
    if (next === 'sleep' && !temporary) sleeping = true;
    else if (next !== 'drag') sleeping = false;
    motionEl.dataset.motion = C.ACTIONS[next].motion;
    petBox.dataset.action = next;
    render();
    if (!silent) say(speaker(phraseKey || next), demo, RESULT_VISIBLE_MS, chain);
    if (!skipSound && (next === 'alert' || next === 'profit')) playNotificationSound(settings.alertSound);
    if (next === 'pat' && !silent) playClickSound();
    const duration = temporary ? 6500 : C.ACTIONS[next].duration;
    if (duration) actionTimer = setTimeout(() => play('idle', { silent: true }), duration);
    scheduleIdle();
    return true;
  }

  function toggleMenu() {
    stopFinance();
    clearTimeout(bubbleTimer);
    menu.hidden = !menu.hidden;
    if (!menu.hidden) hideBubble();
    placeOverlays();
    setInteractive(!menu.hidden);
    reportHitRects();
  }

  // Build right-click action grid
  for (const [key, info] of Object.entries(C.ACTIONS)) {
    if (key === 'drag') continue;
    const btn = document.createElement('button');
    btn.textContent = info.name;
    btn.dataset.action = key;
    btn.addEventListener('click', () => {
      menu.hidden = true;
      play(key, { demo: ['buy', 'profit', 'close', 'comfort', 'alert', 'news'].includes(key) });
    });
    menuGrid.append(btn);
  }

  menu.querySelectorAll('[data-quick]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const q = btn.dataset.quick;
      menu.hidden = true;
      if (q === 'binance') {
        play('pat', { silent: true });
        showFinanceBubble('binance');
      } else if (q === 'gmgn') {
        play('pat', { silent: true });
        showFinanceBubble('gmgn');
      } else if (q === 'ca') {
        play('news', { silent: true });
        try {
          await API.lookupClipboardCa();
        } catch (error) {
          showCaBubble({ error: error.message });
        }
      } else if (q === 'news') {
        if (newsQueue.length) {
          showCurrentNewsBubble();
        } else {
          await API.syncNews().catch(() => {});
          const latest = (await API.getState()).news?.items?.[0];
          if (latest) {
            newsQueue.push({ item: latest, priority: 'normal', matchedKeywords: [] });
            play('news', { silent: true });
            showCurrentNewsBubble();
          } else {
            say(tr('pet.noNews'));
          }
        }
      }
    });
  });

  menu.querySelectorAll('[data-tool]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const tool = btn.dataset.tool;
      menu.hidden = true;
      if (tool === 'home') {
        await API.openHome('room');
      } else if (tool === 'collapse') {
        await API.patchSettings({ collapsed: true });
      } else if (tool === 'dnd') {
        await API.patchSettings({ newsDnd: !settings.newsDnd });
      }
    });
  });

  document.getElementById('menu-close').addEventListener('click', () => {
    menu.hidden = true;
    setInteractive(false);
  });

  bubbleClose.addEventListener('click', () => {
    smartMoneyQueue.length = 0;
    if (newsQueue.length) {
      const dismissed = newsQueue.splice(0, newsQueue.length);
      for (const entry of dismissed) {
        if (entry?.item?.id) API.markNewsRead(entry.item.id).catch(() => {});
      }
    }
    stopFinance();
    hideBubble();
  });

  // Pointer drag + left click routing
  hit.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    wakeFromPowerPause();
    hit.setPointerCapture(event.pointerId);
    setInteractive(true);
    menu.hidden = true;
    pointer = {
      id: event.pointerId,
      startScreenX: event.screenX,
      startScreenY: event.screenY,
      lastScreenX: event.screenX,
      lastScreenY: event.screenY,
      lastTime: performance.now(),
      moved: false
    };
    event.preventDefault();
  });

  hit.addEventListener('pointermove', event => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const totalDx = event.screenX - pointer.startScreenX;
    const totalDy = event.screenY - pointer.startScreenY;
    if (!pointer.moved && Math.hypot(totalDx, totalDy) > 5) {
      stopFinance();
      pointer.moved = true;
      API.dragStart();
      play('drag', { silent: true });
      hideBubble();
      petBox.classList.add('dragging');
    }
    if (!pointer.moved) return;
    const dx = event.screenX - pointer.lastScreenX;
    const dy = event.screenY - pointer.lastScreenY;
    const now = performance.now();
    const dt = Math.max(8, now - pointer.lastTime);
    if (dx || dy) {
      rig.drag((dx / dt) * 1000 * 512 / settings.size);
      API.dragMove(dx, dy);
    }
    pointer.lastScreenX = event.screenX;
    pointer.lastScreenY = event.screenY;
    pointer.lastTime = now;
  });

  async function releasePointer(event, cancelled = false) {
    if (!pointer || pointer.id !== event.pointerId) return;
    const wasDragged = pointer.moved;
    pointer = null;
    petBox.classList.remove('dragging');
    if (wasDragged) {
      await API.dragEnd().catch(() => {});
      play('pat', { silent: true });
      return;
    }
    if (cancelled) return;

    const now = Date.now();
    clicks = clicks.filter(t => now - t < 1800);
    clicks.push(now);
    const impatient = clicks.length >= 10;

    // Kick off context probe immediately while playing pat animation & sound
    const probePromise = API.probeClick().catch(() => ({ action: 'companion', context: {} }));
    if (impatient) {
      play('pout');
      playClickSound();
      return;
    }
    play('pat', { silent: true });
    playClickSound();

    const { action: routed, context } = await probePromise;
    if (routed === 'binance') {
      showFinanceBubble('binance');
    } else if (routed === 'gmgn') {
      showFinanceBubble('gmgn', context?.chain || '');
    } else {
      say(speaker('pat'), false, RESULT_VISIBLE_MS);
    }
  }

  hit.addEventListener('pointerup', event => releasePointer(event, false));
  hit.addEventListener('pointercancel', event => releasePointer(event, true));
  hit.addEventListener('lostpointercapture', event => releasePointer(event, true));
  hit.addEventListener('contextmenu', event => {
    event.preventDefault();
    toggleMenu();
  });

  pocket.addEventListener('click', async () => {
    await API.patchSettings({ collapsed: false });
    play('peek');
  });

  document.addEventListener('pointermove', event => {
    syncHitTesting(event.clientX, event.clientY);
    if (!pointer && settings.enabled && !settings.collapsed) {
      rig.gaze(
        (event.clientX - petBounds.x - petBounds.size / 2) / 250,
        (event.clientY - petBounds.y - petBounds.size * 0.45) / 250
      );
    }
  }, { passive: true });

  document.addEventListener('pointerleave', () => {
    if (!pointer) setInteractive(false);
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      menu.hidden = true;
      stopFinance();
      hideBubble();
    }
  });

  // Main-process push subscriptions
  API.onStateChanged(nextState => {
    if (!nextState) return;
    if (nextState.appInfo?.platform) {
      document.documentElement.dataset.platform = nextState.appInfo.platform;
    }
    const prevLang = settings.language;
    settings = C.sanitizeSettings(nextState.settings);
    if (Number.isFinite(nextState.petLayout?.petX)) {
      petXOverride = nextState.petLayout.petX;
    }
    if (Number.isFinite(nextState.petLayout?.petY)) {
      petYOverride = nextState.petLayout.petY;
    }
    const skinChanged = Boolean(nextState.activeSkin && nextState.activeSkin.id !== activeSkin?.id);
    if (skinChanged) {
      activeSkin = nextState.activeSkin;
      applyTheme(activeSkin);
      rig.setSkin(activeSkin);
      clickSoundUrlLoaded = '';
    }
    if (skinChanged || settings.language !== prevLang) {
      speaker = buildSpeaker(activeSkin, settings.language);
    }
    render();
    scheduleIdle();
  });

  API.onPetLayout(layout => {
    let dirty = false;
    if (Number.isFinite(layout?.petX)) {
      petXOverride = layout.petX;
      dirty = true;
    }
    if (Number.isFinite(layout?.petY)) {
      petYOverride = layout.petY;
      dirty = true;
    }
    if (dirty) placeOverlays();
  });

  API.onPowerState?.(payload => {
    powerPaused = Boolean(payload?.paused);
    rig.setPaused(powerPaused);
    if (powerPaused) {
      clearTimeout(idleTimer);
      idleTimer = 0;
    } else {
      scheduleIdle();
    }
  });

  function syncNewsQueueIndicators() {
    if (activeBubbleMode !== 'news' || bubble.hidden) return;
    const existingDots = bubbleHead.querySelector('.pagination-dots');
    if (newsQueue.length > 1) {
      const dots = document.createElement('span');
      dots.className = 'pagination-dots';
      const maxDots = Math.min(5, newsQueue.length);
      for (let i = 0; i < maxDots; i++) {
        const d = document.createElement('span');
        d.className = `pagination-dot ${i === 0 ? 'active' : ''}`;
        dots.append(d);
      }
      if (existingDots) existingDots.replaceWith(dots);
      else bubbleHead.append(dots);
    } else if (existingDots) {
      existingDots.remove();
    }

    const clearBtn = bubbleActions.lastElementChild;
    let nextBtn = bubbleActions.querySelector('button[data-news-next]');
    if (newsQueue.length > 1) {
      const label = tr('pet.newsNext', { n: newsQueue.length });
      if (nextBtn) {
        nextBtn.textContent = label;
      } else {
        nextBtn = document.createElement('button');
        nextBtn.dataset.newsNext = '1';
        nextBtn.textContent = label;
        nextBtn.addEventListener('click', async () => {
          const cur = newsQueue[0];
          if (cur?.item) await API.markNewsRead(cur.item.id);
          newsQueue.shift();
          if (newsQueue.length) showCurrentNewsBubble();
          else hideBubble();
        });
        if (clearBtn) bubbleActions.insertBefore(nextBtn, clearBtn);
        else bubbleActions.append(nextBtn);
      }
    } else if (nextBtn) {
      nextBtn.remove();
    }
  }

  API.onNewsPush(entry => {
    if (!entry?.item || !settings.enabled || settings.collapsed) return;
    const prevFrontId = newsQueue[0]?.item?.id || '';
    if (entry.forceReplay) {
      const idx = newsQueue.findIndex(q => q.item.id === entry.item.id);
      if (idx !== -1) newsQueue.splice(idx, 1);
      newsQueue.unshift(entry);
    } else if (!newsQueue.some(q => q.item.id === entry.item.id)) {
      if (entry.priority === 'urgent') {
        newsQueue.unshift(entry);
      } else {
        const insertAt = newsQueue.findIndex(q => q.priority !== 'urgent');
        newsQueue.splice(insertAt === -1 ? newsQueue.length : insertAt, 0, entry);
      }
      if (newsQueue.length > 15) newsQueue.length = 15;
    }
    const isUrgent = entry.priority === 'urgent';
    const isTweet = (entry.item.channels || []).some(ch => ch === 'cz' || ch === 'elon');
    play('news', { silent: true, skipSound: true });
    playNotificationSound(isTweet ? settings.tweetSound : settings.newsSound);
    if (entry.forceReplay || isUrgent || activeBubbleMode !== 'finance') {
      if (bubble.hidden || activeBubbleMode !== 'news' || newsQueue[0]?.item?.id !== prevFrontId || entry.forceReplay) {
        showCurrentNewsBubble();
      } else {
        syncNewsQueueIndicators();
      }
    }
  });

  API.onNewsCleared?.(() => {
    newsQueue.length = 0;
    if (activeBubbleMode === 'news') hideBubble();
  });

  API.onNewsRead?.(payload => {
    const id = payload?.id;
    if (!id || !newsQueue.length) return;
    const wasFront = newsQueue[0]?.item?.id === id;
    const nextQueue = newsQueue.filter(q => q.item?.id !== id);
    if (nextQueue.length === newsQueue.length) return;
    newsQueue.length = 0;
    newsQueue.push(...nextQueue);
    if (activeBubbleMode === 'news') {
      if (wasFront) {
        if (newsQueue.length) showCurrentNewsBubble();
        else hideBubble();
      } else {
        syncNewsQueueIndicators();
      }
    }
  });

  API.onPriceAlert(alert => {
    if (!alert || !settings.enabled || settings.collapsed) return;
    play(alert.petAction || 'alert', { silent: true, skipSound: true });
    playNotificationSound(settings.alertSound);
    showPriceAlertBubble(alert);
  });

  API.onSmartMoneyEvent?.(evt => {
    if (!evt || !settings.enabled || settings.collapsed) return;
    if (!smartMoneyQueue.some(q => q.id === evt.id)) {
      smartMoneyQueue.unshift(evt);
      if (smartMoneyQueue.length > 10) smartMoneyQueue.length = 10;
    }
    play(evt.side === 'buy' ? 'buy' : 'alert', { silent: true, skipSound: true });
    playNotificationSound(evt.walletSound || settings.smartMoneySound);
    showCurrentSmartMoneyBubble();
  });

  API.onCaResult(payload => {
    if (!settings.enabled || settings.collapsed) return;
    if (!payload?.error) {
      play('news', { silent: true, skipSound: true });
      playNotificationSound(settings.alertSound);
    }
    showCaBubble(payload);
  });

  API.onPetCommand(cmd => {
    if (!cmd) return;
    if (cmd.type === 'query-binance') {
      play('pat', { silent: true });
      showFinanceBubble('binance');
    } else if (cmd.type === 'query-gmgn') {
      play('pat', { silent: true });
      showFinanceBubble('gmgn');
    } else if (cmd.type === 'demo-action' && cmd.event) {
      play(cmd.event.action, { demo: true, chain: cmd.event.chain });
    }
  });

  applyTheme(activeSkin);
  render();
  play('idle', { silent: true });

  // Expose minimal diagnostic hook for automated smoke verification
  window.__DAFEIYU_PET_DEBUG__ = {
    get state() { return { action, activeBubbleMode, bubbleHidden: bubble.hidden, menuHidden: menu.hidden, skinId: activeSkin?.id, rig: rig.state }; },
    get layout() {
      return {
        petX: petBounds.x,
        petY: petBounds.y,
        bubbleRect: bubble.hidden ? null : bubble.getBoundingClientRect().toJSON(),
        bigDotCx: Number(bubbleDotBig.getAttribute('cx')),
        smallDotCx: Number(bubbleDotSmall.getAttribute('cx'))
      };
    },
    ready: () => rig.ready,
    play,
    renderSample(sampleAction, timeSec, dragSwing = 0) {
      rig.particles = [];
      rig.burst = -1;
      rig.model.play(sampleAction);
      rig.model.t = timeSec;
      rig.model.clock = timeSec;
      rig.model.swing = dragSwing;
      rig.model.velocity = 0;
      const f = rig.model.step(0, false);
      if (f.confetti && timeSec > 0.28) {
        rig.updateParticles(f, 0.016);
      }
      rig.draw(f);
      return { state: rig.state, dataUrl: canvas.toDataURL('image/png') };
    },
    showCaBubble,
    showPriceAlertBubble,
    showCurrentNewsBubble,
    showDemoFinanceBubble(provider = 'gmgn') {
      stopFinance();
      clearTimeout(bubbleTimer);
      resetBubbleClasses();
      activeBubbleMode = 'finance';
      bubble.classList.add('rich-bubble', 'finance-bubble');
      const time = '12:34:56';
      if (provider === 'binance') {
        setFinanceHead('binance', `币安 · ${time}`);
        renderFinanceRows([
          { label: '总资产', amount: 18420.5, text: '18,420.50 USDT' },
          { label: '今日总盈亏', amount: 642.8, pnl: true, text: '+642.80 USDT' }
        ]);
      } else {
        setFinanceHead('gmgn', `GMGN · Solana · ${time}`);
        renderFinanceRows([
          { label: 'SOL余额', amount: 18.45, text: '18.4500 SOL' },
          { label: '1日已实现', amount: 3.12, pnl: true, text: '+$3.12' }
        ]);
      }
      bubbleActions.hidden = true;
      bubbleActions.replaceChildren();
      bubble.hidden = false;
      placeOverlays();
    },
    pushDemoNews(entry) {
      newsQueue.unshift(entry);
      showCurrentNewsBubble();
    }
  };
})();
