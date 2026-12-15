/* Main controller for "大肥鱼的小屋" across all 6 workspace tabs with bilingual zh/en & frosted glass tooltips. */
(async function () {
  'use strict';

  const API = window.DafeiyuHomeAPI;
  const C = window.DafeiyuCore;
  const I18n = window.DafeiyuI18n;
  const F = window.TrenchFinance;
  const NewsCore = window.DafeiyuNews;
  const AlertsCore = window.DafeiyuAlerts;
  const SmartMoney = window.DafeiyuSmartMoney;
  const MotionUI = window.DafeiyuMotionUI;
  const Sound = window.DafeiyuSound;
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

  const $ = id => document.getElementById(id);

  let state = await API.getState();
  document.documentElement.dataset.platform = state.appInfo?.platform || '';
  let settings = C.sanitizeSettings(state.settings);
  let activeSkin = state.activeSkin;
  let newsState = state.news || { status: {}, items: [] };
  let priceState = state.price || { status: {}, tickers: [], triggers: [] };
  let smartMoneyState = state.smartMoney || { status: {}, events: [] };
  let caHistory = state.caHistory || [];
  let caLastResult = null;

  let currentTab = 'room';
  let currentAction = 'idle';
  let currentAccount = 'gmgn';
  let currentNewsFilter = 'all';
  let currentSmFilter = 'all';
  let currentSmAddMode = 'single';
  let currentSmWalletChainFilter = 'all';
  let currentSmWalletSearch = '';
  const SM_PAGE_SIZE = 100;
  let smVisibleLimit = SM_PAGE_SIZE;
  let smEditingWalletId = '';
  let currentRuleType = 'target';
  let toastTimer = 0;
  let lastTickerPrices = new Map();
  let windowVisible = !document.hidden;

  // GMGN form state
  let gmgnConn = {};
  let gmgnReport = null;
  let gmgnDrafts = {};
  let gmgnEditingChain = 'bsc';
  let gmgnBusy = false;

  // Binance form state
  let binanceConn = {};
  let binanceBusy = false;

  // Rigs
  const roomCanvas = $('room-canvas');
  const galleryCanvas = $('gallery-canvas');
  const roomRig = WhaleRig.create(roomCanvas, activeSkin);
  const galleryRig = WhaleRig.create(galleryCanvas, activeSkin);
  let roomActionTimer = 0;
  let galleryActionTimer = 0;

  let clickAudioCtx = null;
  let clickBuffer = null;
  let clickUrlLoaded = '';

  const tr = (key, vars) => I18n.t(settings.language, key, vars);
  const EN_SKIN_NAMES = {
    naiwa: 'Naiwa',
    cz: 'CZ',
    heyi: 'Yi He',
    musk: 'Elon Musk',
    jensen: 'Jensen Huang',
    trump: 'Donald Trump'
  };
  function skinDisplayName(skin) {
    if (!skin) return tr('app.name');
    if (settings.language === 'en') {
      if (skin.id === 'dafeiyu') return tr('app.name');
      if (EN_SKIN_NAMES[skin.id]) return EN_SKIN_NAMES[skin.id];
    }
    return skin.name || tr('app.name');
  }

  function localizedEncryptionStatus() {
    const raw = String(state.appInfo?.encryptionStatus || '');
    if (raw.includes('macOS') || state.appInfo?.platform === 'darwin') return tr('enc.full.keychain');
    if (raw.includes('DPAPI') || state.appInfo?.platform === 'win32') return tr('enc.full.dpapi');
    return tr('enc.full.fallback');
  }

  function toast(text, isError = false) {
    const el = $('toast');
    el.textContent = text;
    el.classList.toggle('error', Boolean(isError));
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  // Sliding pills & floating frosted ? tooltips
  const navPill = MotionUI.bindSlidingPill($('sidebar-nav'), '.nav-item', { activeSelector: '.active', magnify: true });
  const langPill = MotionUI.bindSlidingPill($('lang-switch'), 'button', { activeSelector: '.active' });
  const newsFilterPill = MotionUI.bindSlidingPill($('news-filter-tabs'), 'button', { activeSelector: '.active' });
  const smFilterPill = MotionUI.bindSlidingPill($('sm-filter-tabs'), 'button', { activeSelector: '.active' });
  const smAddModePill = MotionUI.bindSlidingPill($('sm-add-mode-tabs'), 'button', { activeSelector: '.active' });
  const smWalletChainPill = MotionUI.bindSlidingPill($('sm-wallet-chain-tabs'), 'button', { activeSelector: '.active' });
  const ruleTypePill = MotionUI.bindSlidingPill($('rule-type-tabs'), 'button', { activeSelector: '.active' });
  const accountPill = MotionUI.bindSlidingPill($('account-tabs'), 'button', { activeSelector: '[aria-selected="true"]' });
  const posPill = MotionUI.bindSlidingPill($('position-buttons'), 'button', { activeSelector: '.active' });

  MotionUI.bindMagneticButtons(document);
  MotionUI.enhanceJellySliders(document);
  MotionUI.initGlassTooltips(document);

  document.querySelectorAll('.help-tip').forEach(btn => {
    btn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
    });
  });

  // Top-right Language Switcher
  $('lang-switch').querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextLang = btn.dataset.lang;
      if (nextLang !== settings.language) {
        patch({ language: nextLang }).catch(err => toast(err.message, true));
      }
    });
  });

  // Tag inputs for Equation News
  const highlightTagInput = MotionUI.createTagInput({
    container: $('news-highlight-tags'),
    placeholder: tr('news.highlightPh'),
    initialTags: settings.newsHighlightKeywords,
    onChange: tags => patch({ newsHighlightKeywords: tags })
  });

  const blockTagInput = MotionUI.createTagInput({
    container: $('news-block-tags'),
    placeholder: tr('news.blockPh'),
    initialTags: settings.newsBlockKeywords,
    onChange: tags => patch({ newsBlockKeywords: tags })
  });

  async function patch(change) {
    const res = await API.patchSettings(change);
    applyStatePayload(res);
    return res;
  }

  async function playStageSound() {
    if (!settings.interactionSound || !activeSkin?.clickSoundUrl) return;
    try {
      clickAudioCtx ||= new AudioContext();
      if (clickAudioCtx.state === 'suspended') await clickAudioCtx.resume().catch(() => {});
      if (!clickBuffer || clickUrlLoaded !== activeSkin.clickSoundUrl) {
        clickUrlLoaded = activeSkin.clickSoundUrl;
        const resp = await fetch(clickUrlLoaded);
        if (!resp.ok) return;
        clickBuffer = await clickAudioCtx.decodeAudioData(await resp.arrayBuffer());
      }
      const src = clickAudioCtx.createBufferSource();
      const gain = clickAudioCtx.createGain();
      src.buffer = clickBuffer;
      gain.gain.value = 0.55;
      src.connect(gain);
      gain.connect(clickAudioCtx.destination);
      src.start();
    } catch {}
  }

  function refreshStageActionText(action) {
    $('pose-badge').textContent = I18n.actionName(settings.language, action);
    const enPhrase = I18n.EN_PHRASES?.[action]?.[0];
    $('stage-whisper').textContent = settings.language === 'en' && enPhrase
      ? enPhrase
      : (C.ACTIONS[action]?.phrase || '');
  }

  function playRig(targetRig, isGallery, action, { sound = false } = {}) {
    if (!C.ACTIONS[action]) return;
    targetRig.play(action);
    if (!isGallery) {
      currentAction = action;
      refreshStageActionText(action);
      clearTimeout(roomActionTimer);
      if (C.ACTIONS[action].duration > 0) {
        roomActionTimer = setTimeout(() => playRig(roomRig, false, 'idle'), C.ACTIONS[action].duration);
      }
    } else {
      clearTimeout(galleryActionTimer);
      if (C.ACTIONS[action].duration > 0) {
        galleryActionTimer = setTimeout(() => playRig(galleryRig, true, 'idle'), C.ACTIONS[action].duration);
      }
    }
    if (sound) playStageSound();
  }

  function setupStageInteraction(hitEl, targetRig, isGallery) {
    let ptr = null;
    hitEl.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      hitEl.setPointerCapture(e.pointerId);
      ptr = { id: e.pointerId, startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastTime: performance.now(), moved: false };
    });
    hitEl.addEventListener('pointermove', e => {
      if (!ptr || ptr.id !== e.pointerId) return;
      if (!ptr.moved && Math.hypot(e.clientX - ptr.startX, e.clientY - ptr.startY) > 6) {
        ptr.moved = true;
        playRig(targetRig, isGallery, 'drag');
      }
      if (ptr.moved) {
        const now = performance.now();
        const dt = Math.max(8, now - ptr.lastTime);
        targetRig.drag(((e.clientX - ptr.lastX) / dt) * 1000 * 2.4);
        ptr.lastX = e.clientX;
        ptr.lastTime = now;
      }
    });
    const release = e => {
      if (!ptr || ptr.id !== e.pointerId) return;
      const moved = ptr.moved;
      ptr = null;
      if (moved) {
        playRig(targetRig, isGallery, 'idle');
      } else {
        playRig(targetRig, isGallery, 'pat', { sound: true });
      }
    };
    hitEl.addEventListener('pointerup', release);
    hitEl.addEventListener('pointercancel', release);
  }

  setupStageInteraction($('room-hit'), roomRig, false);
  setupStageInteraction($('gallery-hit'), galleryRig, true);

  document.addEventListener('pointermove', e => {
    if (currentTab === 'room') {
      const r = roomCanvas.getBoundingClientRect();
      if (r.width) roomRig.gaze((e.clientX - (r.left + r.width / 2)) / 260, (e.clientY - (r.top + r.height * 0.45)) / 260);
    } else if (currentTab === 'skins') {
      const r = galleryCanvas.getBoundingClientRect();
      if (r.width) galleryRig.gaze((e.clientX - (r.left + r.width / 2)) / 240, (e.clientY - (r.top + r.height * 0.45)) / 240);
    }
  }, { passive: true });

  function syncRigActivity() {
    const reduced = settings.reducedMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const visible = windowVisible && !document.hidden;
    roomRig.configure({ size: 230, enabled: visible && currentTab === 'room', reduced });
    galleryRig.configure({ size: 190, enabled: visible && currentTab === 'skins', reduced });
  }

  // Navigation
  function activateTab(tab, updateHash = true) {
    const aliases = { 'gmgn-settings': 'finance', 'binance-settings': 'finance', 'click-settings': 'settings' };
    if (aliases[tab]) {
      if (tab.startsWith('binance')) switchAccount('binance');
      else if (tab.startsWith('gmgn')) switchAccount('gmgn');
      tab = aliases[tab];
    }
    const valid = ['room', 'news', 'alerts', 'smartmoney', 'finance', 'skins', 'settings'];
    if (!valid.includes(tab)) tab = 'room';
    currentTab = tab;

    document.querySelectorAll('.tab-panel').forEach(p => { p.hidden = p.id !== `tab-${tab}`; });
    document.querySelectorAll('[data-tab]').forEach(b => {
      const active = b.dataset.tab === tab;
      b.classList.toggle('active', active);
      b.setAttribute('aria-current', active ? 'page' : 'false');
    });
    $('breadcrumb').textContent = tr(`nav.${tab}`);
    if (updateHash) history.replaceState(null, '', `#${tab}`);
    const scroller = $('main-scroll');
    if (scroller) scroller.scrollTop = 0;

    syncRigActivity();
    if (tab === 'alerts') {
      renderPriceState();
    } else if (tab === 'smartmoney') {
      renderSmartMoney();
    }

    requestAnimationFrame(() => {
      navPill.update();
      langPill.update();
      if (tab === 'news') newsFilterPill.update();
      if (tab === 'alerts') ruleTypePill.update();
      if (tab === 'smartmoney') {
        smFilterPill.update();
        smAddModePill.update();
        smWalletChainPill.update();
      }
      if (tab === 'finance') accountPill.update();
      if (tab === 'settings') posPill.update();
    });
  }

  document.querySelectorAll('[data-tab],[data-goto]').forEach(btn => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab || btn.dataset.goto));
  });

  function populateRuleDirections(isTarget) {
    const dirSelect = $('rule-direction');
    const prev = dirSelect.value;
    dirSelect.replaceChildren();
    const opts = isTarget
      ? [['above', tr('alerts.dir.above')], ['below', tr('alerts.dir.below')]]
      : [['both', tr('alerts.dir.both')], ['up', tr('alerts.dir.up')], ['down', tr('alerts.dir.down')]];
    for (const [val, label] of opts) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      dirSelect.append(opt);
    }
    if (opts.some(([v]) => v === prev)) dirSelect.value = prev;
  }

  function applyLanguage() {
    const lang = I18n.normalizeLang(settings.language);
    I18n.applyDomI18n(lang, document);
    document.title = tr('app.windowTitle');

    document.querySelectorAll('[data-tip-i18n]').forEach(el => {
      el.dataset.tipText = tr(el.dataset.tipI18n);
    });

    $('lang-switch').querySelectorAll('button').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.lang === lang);
    });

    populateAllSoundSelects?.();

    highlightTagInput.setPlaceholder(tr('news.highlightPh'));
    blockTagInput.setPlaceholder(tr('news.blockPh'));
    $('breadcrumb').textContent = tr(`nav.${currentTab}`);
    populateRuleDirections(currentRuleType === 'target');
    refreshStageActionText(currentAction);
  }

  // Render Settings & Status
  function renderSettings() {
    const reduced = settings.reducedMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.documentElement.classList.toggle('reduced', reduced);
    const theme = settings.uiTheme || 'obsidian';
    document.documentElement.dataset.theme = theme;
    $('theme-picker')?.querySelectorAll('[data-theme-id]').forEach(btn => {
      const active = btn.dataset.themeId === theme;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    applyLanguage();
    if ($('ca-privacy-note')) {
      $('ca-privacy-note').textContent = settings.caAutoClipboard ? tr('ca.privacyAutoOn') : tr('ca.privacyKeep');
    }

    document.querySelectorAll('[data-setting]').forEach(el => {
      const key = el.dataset.setting;
      const val = settings[key];
      if (el.type === 'checkbox') el.checked = Boolean(val);
      else el.value = val ?? '';
      if (el._syncJellyFill) el._syncJellyFill();
    });

    $('size-value').textContent = `${settings.size} px`;
    $('news-seconds-val').textContent = tr('news.secondsVal', { n: settings.newsBubbleSeconds });
    if ($('notification-volume-val')) {
      $('notification-volume-val').textContent = `${settings.notificationVolume}%`;
    }
    $('sound-settings-panel')?.classList.toggle('is-muted', !settings.sound);
    $('site-click-rules').hidden = settings.clickMode !== 'auto';

    $('sidebar-pet-dot').classList.toggle('off', !settings.enabled);
    $('sidebar-status-text').textContent = !settings.enabled
      ? tr('status.hidden')
      : settings.collapsed
        ? tr('status.pocket')
        : tr('status.running');

    const activeSkinName = skinDisplayName(activeSkin);
    $('room-skin-name').textContent = activeSkinName;
    $('room-active-skin').textContent = activeSkinName;
    $('app-version').textContent = state.appInfo?.version || '1.0.0';
    const encFull = localizedEncryptionStatus();
    $('footer-encryption').textContent = tr('footer.encryption', { status: encFull });
    $('room-enc-short').textContent = state.appInfo?.platform === 'darwin'
      ? tr('enc.short.darwin')
      : state.appInfo?.platform === 'win32'
        ? tr('enc.short.win32')
        : tr('enc.short.other');

    highlightTagInput.setTags(settings.newsHighlightKeywords);
    blockTagInput.setTags(settings.newsBlockKeywords);
    renderChannels();
    renderAlertRules();
    renderSmartMoney();
    renderSkins();
    renderActionGallery();
    renderGmgn();
    renderBinance();
    if (caLastResult) renderCaResult(caLastResult);

    syncRigActivity();

    requestAnimationFrame(() => {
      navPill.update();
      langPill.update();
      if (currentTab === 'news') newsFilterPill.update();
      if (currentTab === 'alerts') ruleTypePill.update();
      if (currentTab === 'smartmoney') smFilterPill.update();
      if (currentTab === 'finance') accountPill.update();
      if (currentTab === 'settings') posPill.update();
    });
  }

  // Quick play buttons in Room
  document.querySelectorAll('[data-play]').forEach(btn => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.play;
      playRig(roomRig, false, act, { sound: act === 'pat' });
      API.playDemoAction(act, $('demo-chain').value).catch(() => {});
    });
  });

  // Channels & News
  function renderChannels() {
    const grid = $('news-channels-grid');
    grid.replaceChildren();
    const lang = settings.language;
    for (const ch of NewsCore.AVAILABLE_CHANNELS) {
      const label = document.createElement('label');
      label.className = 'channel-item';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = settings.newsChannels.includes(ch.id);
      box.addEventListener('change', () => {
        const next = box.checked
          ? [...new Set([...settings.newsChannels, ch.id])]
          : settings.newsChannels.filter(id => id !== ch.id);
        patch({ newsChannels: next }).catch(err => toast(err.message, true));
      });
      const textWrap = document.createElement('span');
      textWrap.className = 'channel-item-label';
      const strong = document.createElement('strong');
      strong.textContent = I18n.channelName(lang, ch.id) || ch.name;
      const tip = document.createElement('button');
      tip.type = 'button';
      tip.className = 'help-tip';
      tip.textContent = '?';
      tip.setAttribute('aria-label', '?');
      tip.dataset.tipText = I18n.channelDesc(lang, ch.id) || ch.description;
      tip.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
      });
      textWrap.append(strong, tip);
      label.append(box, textWrap);
      grid.append(label);
    }
  }

  function renderNewsStatus() {
    const st = newsState.status || {};
    const wsKey = st.wsStatus === 'connected'
      ? 'news.ws.connected'
      : st.wsStatus === 'connecting'
        ? 'news.ws.connecting'
        : st.wsStatus === 'error'
          ? 'news.ws.error'
          : 'news.ws.disconnected';
    const text = tr(wsKey);

    $('room-news-status').textContent = settings.newsEnabled ? text : tr('news.ws.off');
    const pill = $('news-ws-pill');
    pill.className = `ws-status-pill ${st.wsStatus === 'connected' ? 'connected' : st.wsStatus === 'error' ? 'error' : ''}`;
    pill.querySelector('span').textContent = settings.newsEnabled ? text : tr('news.ws.pillOff');

    const unread = Number.isFinite(st.unreadCount)
      ? st.unreadCount
      : (newsState.items || []).filter(i => !i.read).length;
    $('news-unread-count').textContent = tr('news.unreadCount', { n: unread });
    const badge = $('nav-news-badge');
    badge.textContent = unread > 99 ? '99+' : String(unread);
    badge.hidden = unread <= 0;
    $('room-news-summary').textContent = unread > 0
      ? tr('room.dest.newsUnread', { count: unread })
      : tr('room.dest.newsSub');
  }

  function renderNewsList() {
    const query = ($('news-search').value || '').trim().toLowerCase();
    const listEl = $('news-list');
    const items = (newsState.items || []).filter(item => {
      if (currentNewsFilter === 'unread' && item.read) return false;
      if (['main', 'binance', 'tradfi'].includes(currentNewsFilter) && !(item.channels || []).includes(currentNewsFilter)) return false;
      if (query) {
        const blob = `${item.displayTitle} ${item.titleZh} ${item.titleEn} ${item.source} ${(item.coins || []).join(' ')} ${item.aiSummary}`.toLowerCase();
        if (!blob.includes(query)) return false;
      }
      return true;
    });

    listEl.replaceChildren();
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'microcopy';
      empty.textContent = tr('news.empty');
      listEl.append(empty);
      return;
    }

    const locale = settings.language === 'en' ? 'en-US' : 'zh-CN';
    for (const item of items.slice(0, 80)) {
      const card = document.createElement('div');
      card.className = `news-item ${item.read ? '' : 'unread'}`;

      const top = document.createElement('div');
      top.className = 'news-item-top';
      const timeStr = new Date(item.timestampMs).toLocaleString(locale, { hour12: false });
      const avatarKey = NewsCore.detectTweetAvatar ? NewsCore.detectTweetAvatar(item) : '';
      if (avatarKey && TWEET_AVATARS[avatarKey]) {
        const av = document.createElement('img');
        av.className = 'news-item-avatar';
        av.src = TWEET_AVATARS[avatarKey];
        av.alt = '';
        av.width = 16;
        av.height = 16;
        top.append(av);
      }
      const meta = document.createElement('span');
      meta.textContent = `${item.source} · ${timeStr} · ${(item.channels || []).join(', ')}`;
      top.append(meta);

      const title = document.createElement('div');
      title.className = 'news-item-title';
      title.textContent = settings.language === 'en'
        ? (item.titleEn || item.displayTitle)
        : (item.titleZh || item.displayTitle);

      card.append(top, title);

      if (item.coins?.length) {
        const coins = document.createElement('div');
        coins.className = 'news-item-coins';
        for (const c of item.coins) {
          const pillEl = document.createElement('span');
          pillEl.className = 'mini-coin';
          pillEl.textContent = c;
          coins.append(pillEl);
        }
        card.append(coins);
      }

      let accordion = null;
      if (item.aiSummary) {
        accordion = document.createElement('div');
        accordion.className = 'news-accordion';
        const inner = document.createElement('div');
        inner.className = 'news-accordion-inner';
        const p = document.createElement('p');
        p.textContent = item.aiSummary;
        inner.append(p);
        accordion.append(inner);
        card.append(accordion);
      }

      const foot = document.createElement('div');
      foot.className = 'news-item-foot';
      const openLink = document.createElement('button');
      openLink.type = 'button';
      openLink.className = 'ghost-btn';
      openLink.textContent = tr('news.openBtn');
      openLink.addEventListener('click', () => {
        API.openExternal(NewsCore.preferredNewsUrl(item, settings.newsOpenTarget));
        API.newsMarkRead(item.id);
      });
      foot.append(openLink);

      if (accordion) {
        const aiBtn = document.createElement('button');
        aiBtn.type = 'button';
        aiBtn.className = 'ghost-btn';
        aiBtn.textContent = tr('news.aiShow');
        aiBtn.addEventListener('click', () => {
          const open = accordion.classList.toggle('open');
          aiBtn.textContent = open ? tr('news.aiHide') : tr('news.aiShow');
        });
        foot.append(aiBtn);
      }

      const replayBtn = document.createElement('button');
      replayBtn.type = 'button';
      replayBtn.className = 'ghost-btn news-replay-btn';
      replayBtn.textContent = tr('news.replayBtn');
      replayBtn.addEventListener('click', () => {
        API.newsReplay(item.id)
          .then(() => toast(tr('news.replayToast')))
          .catch(err => toast(err.message, true));
      });
      foot.append(replayBtn);

      if (!item.read) {
        const markBtn = document.createElement('button');
        markBtn.type = 'button';
        markBtn.className = 'ghost-btn news-mark-read-btn';
        markBtn.textContent = tr('news.markRead');
        markBtn.addEventListener('click', () => API.newsMarkRead(item.id));
        foot.append(markBtn);
      }

      card.append(foot);
      listEl.append(card);
    }
  }

  function renderNews() {
    renderNewsStatus();
    renderNewsList();
  }

  $('news-search').addEventListener('input', renderNewsList);
  $('news-filter-tabs').querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      currentNewsFilter = btn.dataset.newsFilter;
      $('news-filter-tabs').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      newsFilterPill.update();
      renderNews();
    });
  });

  $('news-sync-btn').addEventListener('click', () => {
    MotionUI.runMorphButton($('news-sync-btn'), async () => {
      await API.newsSync();
    }, { loadingText: tr('news.syncing'), successText: tr('news.synced'), errorText: tr('common.error') })
      .catch(err => toast(err.message, true));
  });

  $('news-demo-btn').addEventListener('click', () => {
    API.newsDemoPush().then(() => toast(tr('news.demoToast'))).catch(err => toast(err.message, true));
  });

  $('news-read-all-btn').addEventListener('click', () => {
    MotionUI.runMorphButton($('news-read-all-btn'), () => API.newsMarkAllRead(), {
      loadingText: tr('news.marking'),
      successText: tr('news.markedAll'),
      errorText: tr('common.error')
    });
  });

  // Price Alerts & Tickers
  function renderPriceState() {
    const st = priceState.status || {};
    const wsKey = st.wsStatus === 'connected'
      ? 'alerts.ws.connected'
      : st.wsStatus === 'connecting'
        ? 'alerts.ws.connecting'
        : st.wsStatus === 'error'
          ? 'alerts.ws.error'
          : 'alerts.ws.disconnected';
    const text = settings.alertsEnabled ? tr(wsKey) : tr('alerts.ws.off');

    $('room-price-status').textContent = text;
    const pill = $('price-ws-pill');
    pill.className = `ws-status-pill ${st.wsStatus === 'connected' ? 'connected' : st.wsStatus === 'error' ? 'error' : ''}`;
    pill.querySelector('span').textContent = text;

    if (document.activeElement !== $('watch-symbols-input')) {
      $('watch-symbols-input').value = (settings.priceWatchSymbols || []).join(', ');
    }
    const enabledCount = (settings.priceAlertRules || []).filter(r => r.enabled).length;
    $('room-alerts-summary').textContent = tr('room.dest.alertsSub', {
      watch: (settings.priceWatchSymbols || []).length,
      rules: enabledCount
    });

    if (currentTab !== 'alerts' || !windowVisible || document.hidden) {
      return;
    }

    const grid = $('ticker-cards-grid');
    grid.replaceChildren();
    for (const ticker of priceState.tickers || []) {
      const card = document.createElement('div');
      card.className = 'ticker-card';

      const top = document.createElement('div');
      top.className = 'ticker-card-top';
      const sym = document.createElement('span');
      sym.textContent = ticker.symbol;
      const delta = document.createElement('span');
      const pct = ticker.changePercent24h;
      delta.className = `ticker-delta ${pct == null ? '' : pct >= 0 ? 'up' : 'down'}`;
      delta.textContent = pct == null ? '--' : `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
      top.append(sym, delta);

      const priceEl = document.createElement('strong');
      priceEl.className = 'ticker-price';
      priceEl.textContent = ticker.price != null ? AlertsCore.formatPrice(ticker.price) : tr('alerts.waitingPrice');

      card.append(top, priceEl);
      grid.append(card);

      const prev = lastTickerPrices.get(ticker.symbol);
      if (prev != null && ticker.price != null && ticker.price !== prev) {
        MotionUI.flashStatCard(card, ticker.price > prev ? 'up' : 'down');
      }
      if (ticker.price != null) lastTickerPrices.set(ticker.symbol, ticker.price);
    }
  }

  function renderAlertRules() {
    const list = $('alert-rules-list');
    list.replaceChildren();
    const rules = settings.priceAlertRules || [];
    if (!rules.length) {
      const empty = document.createElement('p');
      empty.className = 'microcopy';
      empty.textContent = tr('alerts.noRules');
      list.append(empty);
      return;
    }
    for (const rule of rules) {
      const row = document.createElement('div');
      row.className = 'rule-row';
      const info = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = rule.type === 'target'
        ? tr('alerts.ruleTargetDesc', {
            symbol: rule.symbol,
            dir: rule.direction === 'above' ? tr('alerts.dir.above') : tr('alerts.dir.below'),
            price: AlertsCore.formatPrice(rule.targetPrice)
          })
        : tr('alerts.ruleVolDesc', {
            symbol: rule.symbol,
            min: rule.windowMinutes,
            dir: rule.direction === 'up'
              ? tr('alerts.ruleVolUp')
              : rule.direction === 'down'
                ? tr('alerts.ruleVolDown')
                : tr('alerts.ruleVolBoth'),
            pct: rule.thresholdPercent
          });
      const sub = document.createElement('small');
      sub.textContent = rule.type === 'target'
        ? (rule.repeat === 'once' ? tr('alerts.ruleOnceSub') : tr('alerts.ruleCdSub'))
        : tr('alerts.ruleCdSub');
      info.append(title, sub);

      const actions = document.createElement('div');
      actions.className = 'rule-row-actions';
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.setAttribute('role', 'switch');
      toggle.checked = Boolean(rule.enabled);
      toggle.addEventListener('change', () => API.priceToggleRule(rule.id).then(applyStatePayload));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'ghost-btn';
      del.textContent = tr('alerts.ruleDelete');
      del.addEventListener('click', () => API.priceDeleteRule(rule.id).then(applyStatePayload));
      actions.append(toggle, del);

      row.append(info, actions);
      list.append(row);
    }
  }

  $('rule-type-tabs').querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      currentRuleType = btn.dataset.ruleType;
      $('rule-type-tabs').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      ruleTypePill.update();
      const isTarget = currentRuleType === 'target';
      $('rule-target-fields').hidden = !isTarget;
      $('rule-volatility-fields').hidden = isTarget;
      populateRuleDirections(isTarget);
    });
  });

  $('watch-symbols-form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const res = await API.priceSetSymbols($('watch-symbols-input').value);
      applyStatePayload(res);
      toast(tr('alerts.watchUpdated'));
    } catch (err) { toast(err.message, true); }
  });

  $('alert-rule-form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const payload = currentRuleType === 'target'
        ? {
            type: 'target',
            symbol: $('rule-symbol').value,
            direction: $('rule-direction').value,
            targetPrice: Number($('rule-target-price').value),
            repeat: $('rule-repeat').value
          }
        : {
            type: 'volatility',
            symbol: $('rule-symbol').value,
            direction: $('rule-direction').value,
            windowMinutes: Number($('rule-window').value),
            thresholdPercent: Number($('rule-threshold').value)
          };
      const res = await API.priceAddRule(payload);
      applyStatePayload(res);
      $('rule-target-price').value = '';
      toast(tr('alerts.addedToast'));
    } catch (err) { toast(err.message, true); }
  });

  $('alert-demo-up').addEventListener('click', () => API.priceDemoAlert('up').then(() => toast(tr('alerts.demoUpToast'))));
  $('alert-demo-down').addEventListener('click', () => API.priceDemoAlert('down').then(() => toast(tr('alerts.demoDownToast'))));

  // CA Lookup
  function renderCaResult(snapshot) {
    caLastResult = snapshot || null;
    const card = $('ca-result-card');
    if (!snapshot) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    card.replaceChildren();

    const head = document.createElement('div');
    head.className = 'section-head-inline';
    const title = document.createElement('strong');
    title.textContent = `${snapshot.symbol} · ${snapshot.name || snapshot.chainLabel}`;
    const tag = document.createElement('span');
    tag.className = 'soft-tag';
    tag.textContent = `${snapshot.chainLabel}${snapshot.dexId ? ' · ' + snapshot.dexId : ''}`;
    head.append(title, tag);

    const grid = document.createElement('div');
    grid.className = 'ca-stats-grid';
    const items = [
      [tr('ca.statPrice'), snapshot.priceText],
      [tr('ca.stat24h'), snapshot.change24h?.text || '-'],
      [tr('ca.statFdv'), snapshot.marketCapText],
      [tr('ca.statLiqVol'), `${snapshot.liquidityText} / ${snapshot.volume24hText}`]
    ];
    for (const [k, v] of items) {
      const box = document.createElement('div');
      box.className = 'ca-stat-box';
      const s = document.createElement('span'); s.textContent = k;
      const b = document.createElement('strong'); b.textContent = v;
      box.append(s, b);
      grid.append(box);
    }

    const row = document.createElement('div');
    row.className = 'btn-row';
    const gmgnBtn = document.createElement('button');
    gmgnBtn.type = 'button'; gmgnBtn.className = 'primary'; gmgnBtn.textContent = tr('ca.openGmgn');
    gmgnBtn.addEventListener('click', () => API.openExternal(snapshot.gmgnUrl));

    const dexBtn = document.createElement('button');
    dexBtn.type = 'button'; dexBtn.className = 'secondary'; dexBtn.textContent = tr('ca.openDex');
    dexBtn.addEventListener('click', () => API.openExternal(snapshot.dexScreenerUrl));

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button'; copyBtn.className = 'secondary'; copyBtn.textContent = tr('ca.copy');
    MotionUI.bindCopyMorph(copyBtn, () => snapshot.address, text => API.writeClipboard(text), {
      getCopiedText: () => tr('ca.copied')
    });

    row.append(gmgnBtn, dexBtn, copyBtn);
    card.append(head, grid, row);
  }

  function renderCaHistory() {
    const list = $('ca-history-list');
    list.replaceChildren();
    if (!caHistory.length) {
      const p = document.createElement('p');
      p.className = 'microcopy';
      p.textContent = tr('ca.historyEmpty');
      list.append(p);
      return;
    }
    for (const item of caHistory.slice(0, 12)) {
      const row = document.createElement('div');
      row.className = 'ca-history-item';
      const left = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = `${item.symbol} (${item.chainLabel}) `;
      const code = document.createElement('code');
      code.textContent = `${item.address.slice(0, 6)}...${item.address.slice(-4)}`;
      left.append(strong, code);

      const right = document.createElement('div');
      right.className = 'btn-row';
      right.style.marginTop = '0';
      const priceSpan = document.createElement('span');
      priceSpan.textContent = item.priceText;
      const openBtn = document.createElement('button');
      openBtn.type = 'button'; openBtn.className = 'ghost-btn'; openBtn.textContent = 'GMGN ↗';
      openBtn.addEventListener('click', () => API.openExternal(item.gmgnUrl));
      right.append(priceSpan, openBtn);

      row.append(left, right);
      list.append(row);
    }
  }

  $('ca-lookup-form').addEventListener('submit', e => {
    e.preventDefault();
    MotionUI.runMorphButton($('ca-search-btn'), async () => {
      const res = await API.caLookup($('ca-input').value);
      caHistory = res.history || caHistory;
      renderCaResult(res.snapshot);
      renderCaHistory();
    }, { loadingText: tr('ca.searching'), successText: tr('ca.found'), errorText: tr('common.error') })
      .catch(err => toast(err.message, true));
  });

  $('ca-clip-btn').addEventListener('click', () => {
    MotionUI.runMorphButton($('ca-clip-btn'), async () => {
      const res = await API.caLookupClipboard();
      caHistory = res.history || caHistory;
      $('ca-input').value = res.snapshot.address;
      renderCaResult(res.snapshot);
      renderCaHistory();
    }, { loadingText: tr('ca.reading'), successText: tr('ca.pushed'), errorText: tr('common.error') })
      .catch(err => toast(err.message, true));
  });

  // Smart Money Tracker & Dynamic Sound Pickers
  function populateSoundSelect(selectEl, { includeDefault = false } = {}) {
    if (!selectEl) return;
    const prev = selectEl.value;
    selectEl.replaceChildren();
    if (includeDefault) {
      const defOpt = document.createElement('option');
      defOpt.value = '';
      defOpt.textContent = tr('sound.defaultInherit');
      selectEl.append(defOpt);
    }
    const presets = C.SOUND_PRESETS || ['chime', 'crystal', 'coin', 'radar', 'bubble', 'marimba', 'pulse', 'siren', 'none'];
    for (const id of presets) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = tr(`sound.${id}`);
      selectEl.append(opt);
    }
    if (prev && [...selectEl.options].some(o => o.value === prev)) {
      selectEl.value = prev;
    } else if (includeDefault) {
      selectEl.value = '';
    }
  }

  function populateAllSoundSelects() {
    for (const id of ['sound-tweet-select', 'sound-news-select', 'sound-alert-select', 'sound-sm-select']) {
      populateSoundSelect($(id), { includeDefault: false });
    }
    for (const id of ['sm-sound-select', 'sm-import-sound-select']) {
      populateSoundSelect($(id), { includeDefault: true });
    }
  }

  function previewSoundId(presetId, { silentNone = false } = {}) {
    const resolved = presetId === '' ? (settings.smartMoneySound || 'siren') : presetId;
    if (!resolved || resolved === 'none') {
      if (!silentNone) toast(tr('sound.none'));
      return;
    }
    Sound?.play(resolved, settings.notificationVolume).catch(() => {});
  }

  function syncSmColorUi(color) {
    const clean = SmartMoney?.sanitizeColor ? SmartMoney.sanitizeColor(color) : '#e11d48';
    if ($('sm-color-input')) $('sm-color-input').value = clean;
    if ($('sm-color-preview')) {
      $('sm-color-preview').style.color = clean;
      const typed = ($('sm-label-input')?.value || '').trim();
      $('sm-color-preview').textContent = typed || tr('sm.colorPreviewSample');
    }
    $('sm-color-swatches')?.querySelectorAll('.sm-color-swatch').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.color?.toLowerCase() === clean.toLowerCase());
    });
  }

  function initSmColorSwatches() {
    const wrap = $('sm-color-swatches');
    if (!wrap || wrap.children.length) return;
    const colors = SmartMoney?.PRESET_COLORS || ['#e11d48', '#2563eb', '#059669', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#181c24'];
    for (const hex of colors) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sm-color-swatch';
      btn.dataset.color = hex;
      btn.style.background = hex;
      btn.setAttribute('aria-label', hex);
      btn.addEventListener('click', () => syncSmColorUi(hex));
      wrap.append(btn);
    }
    syncSmColorUi(colors[0]);
  }
  initSmColorSwatches();

  $('sm-color-input')?.addEventListener('input', e => syncSmColorUi(e.target.value));
  $('sm-label-input')?.addEventListener('input', () => syncSmColorUi($('sm-color-input')?.value));
  $('sm-address-input')?.addEventListener('input', e => {
    const val = (e.target.value || '').trim();
    if (!val || !SmartMoney) return;
    if (SmartMoney.isValidAddress('sol', val)) {
      $('sm-chain-select').value = 'sol';
    } else if (/^0x[0-9a-fA-F]{40}$/.test(val)) {
      $('sm-chain-select').value = 'evm';
    }
  });
  $('sm-sound-select')?.addEventListener('change', e => previewSoundId(e.target.value, { silentNone: true }));
  $('sm-import-sound-select')?.addEventListener('change', e => previewSoundId(e.target.value, { silentNone: true }));
  $('sm-sound-preview-btn')?.addEventListener('click', () => previewSoundId($('sm-sound-select')?.value ?? ''));
  $('sm-import-sound-preview')?.addEventListener('click', () => previewSoundId($('sm-import-sound-select')?.value ?? ''));

  $('sm-add-mode-tabs')?.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      currentSmAddMode = btn.dataset.smAddMode === 'import' ? 'import' : 'single';
      $('sm-add-mode-tabs').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      if ($('sm-single-panel')) $('sm-single-panel').hidden = currentSmAddMode !== 'single';
      if ($('sm-import-panel')) $('sm-import-panel').hidden = currentSmAddMode !== 'import';
      smAddModePill.update();
    });
  });

  function getSelectedImportEvmChains() {
    return SmartMoney?.sanitizeEvmChains
      ? SmartMoney.sanitizeEvmChains(settings.smartMoneyEvmChains)
      : ['bsc', 'eth', 'base', 'hyperevm', 'robinhood', 'elysium', 'xlayer'];
  }

  function renderSmartMoneyEvmChains() {
    const wrap = $('sm-evm-chains-pills');
    if (!wrap || !SmartMoney?.DEFAULT_EVM_CHAINS) return;
    const enabledSet = new Set(getSelectedImportEvmChains());
    const chainStatuses = smartMoneyState.status?.chainStatuses || {};
    wrap.replaceChildren();
    for (const chainId of SmartMoney.DEFAULT_EVM_CHAINS) {
      const info = SmartMoney.CHAINS?.[chainId];
      if (!info) continue;
      const active = enabledSet.has(chainId);
      const wsSt = chainStatuses[chainId] || '';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sm-chain-toggle-pill${active ? ' active' : ''}`;
      btn.dataset.chainId = chainId;

      if (CHAIN_ICONS[chainId]) {
        const img = document.createElement('img');
        img.className = 'sm-chain-icon';
        img.src = CHAIN_ICONS[chainId];
        img.alt = info.name;
        btn.append(img);
      }

      const lbl = document.createElement('span');
      lbl.textContent = info.name;
      btn.append(lbl);

      if (active && wsSt) {
        const statusDot = document.createElement('i');
        statusDot.className = `sm-chain-ws-dot ${wsSt}`;
        statusDot.title = wsSt;
        btn.append(statusDot);
      }

      btn.addEventListener('click', async () => {
        const nextSet = new Set(getSelectedImportEvmChains());
        if (nextSet.has(chainId)) {
          if (nextSet.size <= 1) {
            toast(tr('sm.evmChainMinOne'), true);
            return;
          }
          nextSet.delete(chainId);
        } else {
          nextSet.add(chainId);
        }
        const ordered = SmartMoney.DEFAULT_EVM_CHAINS.filter(c => nextSet.has(c));
        try {
          const res = await API.updateSettings({ smartMoneyEvmChains: ordered });
          applyStatePayload(res);
        } catch (err) {
          toast(err.message, true);
        }
      });

      wrap.append(btn);
    }
  }

  let smImportPreviewTimer = 0;
  function updateSmImportPreview() {
    const el = $('sm-import-preview');
    if (!el || !SmartMoney?.parseWalletImport) return;
    const raw = ($('sm-import-text')?.value || '').trim();
    if (!raw) {
      el.textContent = tr('sm.importPreviewEmpty');
      return;
    }
    const parsed = SmartMoney.parseWalletImport(raw, {
      defaultEvmChains: getSelectedImportEvmChains()
    });
    el.textContent = parsed.wallets.length
      ? tr('sm.importPreview', { total: parsed.wallets.length, evm: parsed.evmCount, sol: parsed.solCount })
      : tr('sm.importPreviewEmpty');
  }

  $('sm-import-text')?.addEventListener('input', () => {
    clearTimeout(smImportPreviewTimer);
    smImportPreviewTimer = setTimeout(updateSmImportPreview, 120);
  });
  $('sm-import-evm-chains')?.addEventListener('change', updateSmImportPreview);

  $('sm-import-file-btn')?.addEventListener('click', () => $('sm-import-file')?.click());
  $('sm-import-file')?.addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      if ($('sm-import-text')) $('sm-import-text').value = content;
      updateSmImportPreview();
    } catch (err) {
      toast(err.message, true);
    } finally {
      e.target.value = '';
    }
  });

  $('sm-import-submit')?.addEventListener('click', async () => {
    try {
      const text = ($('sm-import-text')?.value || '').trim();
      const res = await API.smartMoneyImportWallets({
        text,
        defaultEvmChains: getSelectedImportEvmChains(),
        defaultSound: $('sm-import-sound-select')?.value || ''
      });
      if ($('sm-import-text')) $('sm-import-text').value = '';
      if ($('sm-import-sound-select')) $('sm-import-sound-select').value = '';
      updateSmImportPreview();
      applyStatePayload(res);
      const sum = res.summary || {};
      if (!sum.added && sum.skippedDuplicate > 0) {
        toast(tr('sm.importAllDup', { dup: sum.skippedDuplicate }));
      } else if (sum.skippedDuplicate > 0) {
        toast(tr('sm.importSuccessDetail', { added: sum.added || 0, dup: sum.skippedDuplicate }));
      } else {
        toast(tr('sm.importSuccess', { added: sum.added || 0 }));
      }
    } catch (err) {
      toast(err.message, true);
    }
  });

  function renderSmartMoneyStatus() {
    const st = smartMoneyState.status || {};
    const pill = $('sm-status-pill');
    if (!pill) return;
    const wallets = settings.smartMoneyWallets || [];
    const activeWallets = wallets.filter(w => w.enabled);
    let label = tr('sm.ws.disconnected');
    let cls = '';
    if (!settings.smartMoneyEnabled) {
      label = tr('sm.ws.off');
    } else if (!activeWallets.length) {
      label = tr('sm.ws.idle');
    } else if (st.wsStatus === 'connected') {
      label = tr('sm.ws.connected', { n: st.connectedChains || (st.activeChains || []).length || 1 });
      cls = 'connected';
    } else if (st.wsStatus === 'connecting') {
      label = tr('sm.ws.connecting');
    } else if (st.wsStatus === 'error') {
      label = tr('sm.ws.error');
      cls = 'error';
    }
    pill.className = `ws-status-pill ${cls}`;
    pill.querySelector('span').textContent = label;
    if ($('sm-wallets-count')) $('sm-wallets-count').textContent = String(wallets.length);
  }

  function renderSmartMoneyWallets(preserveScroll = true) {
    const list = $('sm-wallets-list');
    const moreWrap = $('sm-wallets-more');
    if (!list) return;
    const prevScroll = preserveScroll ? list.scrollTop : 0;

    const wallets = settings.smartMoneyWallets || [];
    let evmCount = 0;
    let solCount = 0;
    for (const w of wallets) {
      if (SmartMoney?.CHAINS?.[w.chain]?.type === 'solana') solCount++;
      else evmCount++;
    }

    if ($('sm-filter-all-btn')) $('sm-filter-all-btn').textContent = `${tr('sm.walletFilterAll')} (${wallets.length})`;
    if ($('sm-filter-evm-btn')) $('sm-filter-evm-btn').textContent = `${tr('sm.walletFilterEvm')} (${evmCount})`;
    if ($('sm-filter-sol-btn')) $('sm-filter-sol-btn').textContent = `${tr('sm.walletFilterSol')} (${solCount})`;
    requestAnimationFrame(() => smWalletChainPill.update());

    list.replaceChildren();
    if (moreWrap) {
      moreWrap.replaceChildren();
      moreWrap.hidden = true;
    }

    if (!wallets.length) {
      const empty = document.createElement('p');
      empty.className = 'microcopy';
      empty.textContent = tr('sm.walletsEmpty');
      list.append(empty);
      return;
    }

    const q = currentSmWalletSearch;
    const filtered = wallets.filter(w => {
      const isSol = SmartMoney?.CHAINS?.[w.chain]?.type === 'solana';
      if (currentSmWalletChainFilter === 'evm' && isSol) return false;
      if (currentSmWalletChainFilter === 'sol' && !isSol) return false;
      if (q) {
        const hay = `${w.label} ${w.address} ${w.chain} ${SmartMoney?.CHAINS?.[w.chain]?.name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      const empty = document.createElement('p');
      empty.className = 'microcopy';
      empty.textContent = tr('sm.searchEmpty');
      list.append(empty);
      return;
    }

    const visible = filtered.slice(0, smVisibleLimit);
    const frag = document.createDocumentFragment();

    for (const wallet of visible) {
      const wrap = document.createElement('div');
      wrap.className = 'sm-wallet-row-wrap';

      const row = document.createElement('div');
      row.className = `sm-wallet-row${wallet.enabled ? '' : ' is-disabled'}`;

      // 1. Remark Name (first on the line)
      const nameEl = document.createElement('strong');
      nameEl.className = 'sm-wallet-name';
      nameEl.textContent = wallet.label;
      nameEl.title = wallet.label;
      nameEl.style.color = wallet.color;

      // Chain badge
      const chainTag = document.createElement('span');
      chainTag.className = 'sm-chain-tag';
      chainTag.textContent = wallet.chain === 'sol' ? 'SOL' : 'EVM';

      // 2. Wallet Address
      const addrEl = document.createElement('code');
      addrEl.className = 'sm-wallet-addr';
      addrEl.textContent = SmartMoney?.shortAddress ? SmartMoney.shortAddress(wallet.address) : wallet.address;
      addrEl.title = wallet.address;
      addrEl.addEventListener('click', () => {
        API.writeClipboard(wallet.address).then(() => toast(tr('ca.copied'))).catch(() => {});
      });

      row.append(nameEl, chainTag, addrEl);

      if (wallet.sound) {
        const soundBadge = document.createElement('span');
        soundBadge.className = 'sm-sound-badge';
        soundBadge.textContent = `♪ ${tr(`sound.${wallet.sound}`)}`;
        row.append(soundBadge);
      }

      // 3. Edit Remark -> 4. Enable Switch -> 5. Delete Button (all on the same single row)
      const actions = document.createElement('div');
      actions.className = 'sm-row-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'ghost-btn sm-row-edit-btn';
      editBtn.textContent = tr('sm.editBtn');
      editBtn.addEventListener('click', () => {
        smEditingWalletId = smEditingWalletId === wallet.id ? '' : wallet.id;
        renderSmartMoneyWallets(true);
      });

      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.className = 'sm-row-switch';
      toggle.setAttribute('role', 'switch');
      toggle.checked = Boolean(wallet.enabled);
      toggle.addEventListener('change', () => {
        API.smartMoneyUpdateWallet({ id: wallet.id, enabled: toggle.checked })
          .then(applyStatePayload)
          .catch(err => toast(err.message, true));
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'ghost-btn sm-row-del-btn';
      delBtn.textContent = tr('alerts.ruleDelete');
      delBtn.addEventListener('click', () => {
        if (smEditingWalletId === wallet.id) smEditingWalletId = '';
        API.smartMoneyDeleteWallet(wallet.id)
          .then(res => { applyStatePayload(res); toast(tr('sm.deletedToast')); })
          .catch(err => toast(err.message, true));
      });

      actions.append(editBtn, toggle, delBtn);
      row.append(actions);
      wrap.append(row);

      if (smEditingWalletId === wallet.id) {
        const editBar = document.createElement('div');
        editBar.className = 'sm-wallet-edit-bar';

        const labelInput = document.createElement('input');
        labelInput.type = 'text';
        labelInput.maxLength = 32;
        labelInput.value = wallet.label;
        labelInput.placeholder = tr('sm.remarkPlaceholderShort');

        const colorInput = document.createElement('input');
        colorInput.type = 'color';
        colorInput.className = 'sm-color-input';
        colorInput.value = wallet.color;

        const soundSelect = document.createElement('select');
        populateSoundSelect(soundSelect, { includeDefault: true });
        soundSelect.value = wallet.sound || '';
        soundSelect.addEventListener('change', () => previewSoundId(soundSelect.value, { silentNone: true }));

        const soundTestBtn = document.createElement('button');
        soundTestBtn.type = 'button';
        soundTestBtn.className = 'secondary sound-preview-btn';
        soundTestBtn.textContent = tr('settings.soundPreview');
        soundTestBtn.addEventListener('click', () => previewSoundId(soundSelect.value));

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'primary';
        saveBtn.style.padding = '5px 11px';
        saveBtn.style.fontSize = '11.5px';
        saveBtn.textContent = tr('sm.saveBtn');
        saveBtn.addEventListener('click', () => {
          API.smartMoneyUpdateWallet({
            id: wallet.id,
            label: labelInput.value,
            color: colorInput.value,
            sound: soundSelect.value
          }).then(res => {
            smEditingWalletId = '';
            applyStatePayload(res);
            toast(tr('sm.updatedToast'));
          }).catch(err => toast(err.message, true));
        });

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'ghost-btn';
        cancelBtn.textContent = tr('sm.cancelBtn');
        cancelBtn.addEventListener('click', () => {
          smEditingWalletId = '';
          renderSmartMoneyWallets(true);
        });

        editBar.append(labelInput, colorInput, soundSelect, soundTestBtn, saveBtn, cancelBtn);
        wrap.append(editBar);
      }

      frag.append(wrap);
    }

    list.append(frag);
    if (preserveScroll) list.scrollTop = prevScroll;

    if (moreWrap && filtered.length > smVisibleLimit) {
      const remaining = filtered.length - smVisibleLimit;
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'secondary';
      moreBtn.textContent = tr('sm.loadMore', { n: remaining });
      moreBtn.addEventListener('click', () => {
        smVisibleLimit += SM_PAGE_SIZE;
        renderSmartMoneyWallets(true);
      });

      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = 'ghost-btn';
      allBtn.textContent = tr('sm.showAll');
      allBtn.addEventListener('click', () => {
        smVisibleLimit = filtered.length;
        renderSmartMoneyWallets(true);
      });

      moreWrap.append(moreBtn, allBtn);
      moreWrap.hidden = false;
    }
  }

  $('sm-wallet-chain-tabs')?.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      currentSmWalletChainFilter = btn.dataset.smChainFilter || 'all';
      smVisibleLimit = SM_PAGE_SIZE;
      $('sm-wallet-chain-tabs').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      smWalletChainPill.update();
      renderSmartMoneyWallets(false);
    });
  });

  let smSearchTimer = 0;
  $('sm-wallet-search')?.addEventListener('input', e => {
    clearTimeout(smSearchTimer);
    smSearchTimer = setTimeout(() => {
      currentSmWalletSearch = (e.target.value || '').trim().toLowerCase();
      smVisibleLimit = SM_PAGE_SIZE;
      renderSmartMoneyWallets(false);
    }, 80);
  });

  function renderSmartMoneyEvents() {
    const list = $('sm-events-list');
    if (!list) return;
    list.replaceChildren();
    const items = (smartMoneyState.events || []).filter(evt => currentSmFilter === 'all' || evt.side === currentSmFilter);
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'microcopy';
      empty.textContent = tr('sm.feedEmpty');
      list.append(empty);
      return;
    }

    const locale = settings.language === 'en' ? 'en-US' : 'zh-CN';
    for (const evt of items.slice(0, 60)) {
      const card = document.createElement('div');
      card.className = 'news-item unread';

      const top = document.createElement('div');
      top.className = 'news-item-top';
      const chainIconUrl = CHAIN_ICONS[String(evt.chain || '').toLowerCase()] || '';
      if (chainIconUrl) {
        const iconImg = document.createElement('img');
        iconImg.className = 'sm-chain-icon';
        iconImg.src = chainIconUrl;
        iconImg.alt = evt.chainName || evt.chain || '';
        top.append(iconImg);
      }
      const chainTag = document.createElement('span');
      chainTag.className = 'sm-chain-tag';
      chainTag.textContent = evt.chainName || evt.chain;

      const sideBadge = document.createElement('span');
      sideBadge.className = `sm-side-badge ${evt.side === 'sell' ? 'sell' : 'buy'}`;
      sideBadge.textContent = evt.side === 'sell' ? tr('sm.sell') : tr('sm.buy');

      const timeEl = document.createElement('span');
      timeEl.textContent = new Date(evt.timestampMs || Date.now()).toLocaleString(locale, { hour12: false });
      top.append(chainTag, sideBadge, timeEl);

      const title = document.createElement('div');
      title.className = 'news-item-title';
      const nameEl = document.createElement('strong');
      nameEl.className = 'sm-wallet-name';
      nameEl.textContent = evt.walletLabel;
      nameEl.style.color = evt.walletColor || '#e11d48';
      const verb = document.createTextNode(` ${evt.side === 'sell' ? tr('sm.actionSell') : tr('sm.actionBuy')} `);
      const symEl = document.createElement('strong');
      symEl.textContent = evt.tokenSymbol;
      const cleanMc = evt.marketCapText && evt.marketCapText !== '-' ? evt.marketCapText : '';
      const details = [
        evt.quoteAmountText ? `${evt.quoteAmountText} ${evt.quoteSymbol}` : '',
        evt.tokenAmountText ? `${evt.tokenAmountText} ${evt.tokenSymbol}` : '',
        cleanMc ? `FDV ${cleanMc}` : ''
      ].filter(Boolean).join(' · ');
      title.append(nameEl, verb, symEl);
      if (details) {
        const dEl = document.createElement('small');
        dEl.style.display = 'block';
        dEl.style.color = '#64748b';
        dEl.style.fontWeight = '500';
        dEl.textContent = details;
        title.append(dEl);
      }

      const foot = document.createElement('div');
      foot.className = 'news-item-foot';
      const gmgnBtn = document.createElement('button');
      gmgnBtn.type = 'button';
      gmgnBtn.className = 'sm-btn-gmgn';
      gmgnBtn.textContent = tr('sm.openGmgn');
      gmgnBtn.addEventListener('click', () => API.openExternal(evt.gmgnUrl));
      foot.append(gmgnBtn);

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'sm-btn-copy-ca';
      copyBtn.textContent = tr('ca.copy');
      MotionUI.bindCopyMorph(copyBtn, () => evt.tokenAddress, text => API.writeClipboard(text), {
        getCopiedText: () => tr('ca.copied')
      });
      foot.append(copyBtn);

      if (evt.explorerUrl) {
        const txBtn = document.createElement('button');
        txBtn.type = 'button';
        txBtn.className = 'ghost-btn';
        txBtn.textContent = 'Tx ↗';
        txBtn.addEventListener('click', () => API.openExternal(evt.explorerUrl));
        foot.append(txBtn);
      }

      card.append(top, title, foot);
      list.append(card);
    }
  }

  function renderSmartMoney() {
    renderSmartMoneyStatus();
    renderSmartMoneyEvmChains();
    renderSmartMoneyWallets(true);
    renderSmartMoneyEvents();
    syncSmColorUi($('sm-color-input')?.value);
    updateSmImportPreview();
  }

  $('sm-add-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const payload = {
        chain: $('sm-chain-select').value,
        address: $('sm-address-input').value.trim(),
        label: $('sm-label-input').value.trim(),
        color: $('sm-color-input').value,
        sound: $('sm-sound-select')?.value || ''
      };
      const res = await API.smartMoneyAddWallet(payload);
      const added = res.settings?.smartMoneyWallets?.[0];
      $('sm-address-input').value = '';
      $('sm-label-input').value = '';
      if ($('sm-sound-select')) $('sm-sound-select').value = '';
      applyStatePayload(res);
      toast(tr('sm.addedToast', { name: added?.label || payload.label || '' }));
    } catch (err) {
      toast(err.message, true);
    }
  });

  $('sm-filter-tabs')?.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      currentSmFilter = btn.dataset.smFilter || 'all';
      $('sm-filter-tabs').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      smFilterPill.update();
      renderSmartMoneyEvents();
    });
  });

  $('sm-clear-events')?.addEventListener('click', () => {
    API.smartMoneyClearEvents().then(res => {
      if (res?.smartMoney) smartMoneyState = res.smartMoney;
      renderSmartMoneyEvents();
      toast(tr('sm.clearedToast'));
    }).catch(err => toast(err.message, true));
  });

  $('sm-demo-buy')?.addEventListener('click', () => {
    API.smartMoneyDemoEvent('buy').then(() => toast(tr('sm.demoBuyToast'))).catch(err => toast(err.message, true));
  });
  $('sm-demo-sell')?.addEventListener('click', () => {
    API.smartMoneyDemoEvent('sell').then(() => toast(tr('sm.demoSellToast'))).catch(err => toast(err.message, true));
  });
  $('sm-reconnect-btn')?.addEventListener('click', () => {
    API.smartMoneyReconnect().then(res => {
      if (res?.smartMoney) smartMoneyState = res.smartMoney;
      renderSmartMoneyStatus();
      renderSmartMoneyEvmChains();
      toast(tr('sm.reconnectedToast'));
    }).catch(err => toast(err.message, true));
  });

  // Finance: GMGN & Binance
  for (const id of ['gmgn-wallet-chain', 'gmgn-default-chain']) {
    for (const [chain, [name]] of Object.entries(F.CHAINS)) {
      const opt = document.createElement('option');
      opt.value = chain;
      opt.textContent = name;
      $(id).append(opt);
    }
  }

  function switchAccount(name) {
    currentAccount = name === 'binance' ? 'binance' : 'gmgn';
    document.querySelectorAll('[data-account-panel]').forEach(p => {
      p.hidden = p.dataset.accountPanel !== currentAccount;
    });
    document.querySelectorAll('[data-account]').forEach(btn => {
      btn.setAttribute('aria-selected', String(btn.dataset.account === currentAccount));
    });
    accountPill.update();
  }

  document.querySelectorAll('[data-account]').forEach(btn => {
    btn.addEventListener('click', () => switchAccount(btn.dataset.account));
  });

  function fillGmgnDrafts() {
    const saved = gmgnConn.manualWallets;
    gmgnDrafts = Object.fromEntries(
      Object.entries(saved?.chains || {}).filter(([c]) => F.CHAINS[c]).map(([c, g]) => [c, g.addresses.join('\n')])
    );
    gmgnEditingChain = saved?.defaultChain || (gmgnDrafts.bsc ? 'bsc' : Object.keys(gmgnDrafts)[0]) || 'bsc';
    $('gmgn-wallet-chain').value = gmgnEditingChain;
    $('gmgn-default-chain').value = gmgnEditingChain;
    $('gmgn-addresses').value = gmgnDrafts[gmgnEditingChain] || '';
  }

  function renderGmgn() {
    const ready = gmgnConn.configured && !!gmgnConn.manualWallets;
    $('gmgn-badge').textContent = gmgnBusy
      ? tr('finance.badgeChecking')
      : ready
        ? tr('finance.badgeReady')
        : gmgnConn.configured
          ? tr('finance.badgeNeedAddr')
          : tr('finance.badgeUnset');
    $('gmgn-result-title').textContent = gmgnBusy
      ? tr('finance.badgeChecking')
      : ready
        ? tr('finance.badgeReady')
        : gmgnConn.configured
          ? tr('finance.badgeNeedAddr')
          : tr('finance.gmgnWaitTitle');
    if (!gmgnBusy && !gmgnReport && !gmgnConn.configured) {
      $('gmgn-feedback').textContent = tr('finance.gmgnWaitMsg');
      $('gmgn-feedback').classList.remove('error-text');
    }
    $('gmgn-key').placeholder = gmgnConn.configured ? tr('finance.keyPhSaved') : tr('finance.keyPhEmpty');
    $('gmgn-reveal').textContent = $('gmgn-key').type === 'text' ? tr('finance.hide') : tr('finance.show');
    $('gmgn-test').disabled = gmgnBusy || !ready;
    $('gmgn-clear').disabled = gmgnBusy || !gmgnConn.configured;
    $('gmgn-export').disabled = !gmgnReport;

    const chainsEl = $('gmgn-wallet-chains');
    chainsEl.replaceChildren();
    for (const [chain, group] of Object.entries(gmgnConn.manualWallets?.chains || {})) {
      const tag = document.createElement('span');
      tag.className = 'soft-tag';
      tag.textContent = tr('finance.gmgnWalletCount', {
        chain: F.CHAINS[chain]?.[0] || chain,
        count: group.addresses.length
      });
      chainsEl.append(tag);
    }
    $('gmgn-scope').textContent = gmgnConn.manualWallets
      ? tr('finance.gmgnScope', { chain: F.CHAINS[gmgnConn.manualWallets.defaultChain]?.[0] || gmgnConn.manualWallets.defaultChain })
      : '';
    const locale = settings.language === 'en' ? 'en-US' : 'zh-CN';
    $('gmgn-tested-at').textContent = gmgnReport
      ? tr('finance.gmgnTestedAt', { time: new Date(gmgnReport.testedAt).toLocaleString(locale) })
      : '';
  }

  async function loadFinanceStatuses() {
    const [gRes, gRep, bRes] = await Promise.all([
      API.gmgnStatus().catch(() => ({ connection: {} })),
      API.gmgnReport().catch(() => ({ report: null })),
      API.binanceStatus().catch(() => ({ connection: {} }))
    ]);
    gmgnConn = gRes.connection || {};
    gmgnReport = gRep.report || null;
    binanceConn = bRes.connection || {};
    fillGmgnDrafts();
    renderGmgn();
    renderBinance();
  }

  $('gmgn-wallet-chain').addEventListener('change', () => {
    gmgnDrafts[gmgnEditingChain] = $('gmgn-addresses').value;
    gmgnEditingChain = $('gmgn-wallet-chain').value;
    $('gmgn-addresses').value = gmgnDrafts[gmgnEditingChain] || '';
  });

  $('gmgn-reveal').addEventListener('click', () => {
    const show = $('gmgn-key').type === 'password';
    $('gmgn-key').type = show ? 'text' : 'password';
    $('gmgn-reveal').textContent = show ? tr('finance.hide') : tr('finance.show');
    $('gmgn-reveal').setAttribute('aria-pressed', String(show));
  });

  function collectGmgnManual() {
    gmgnDrafts[gmgnEditingChain] = $('gmgn-addresses').value;
    if (!Object.values(gmgnDrafts).some(t => t.trim()) && !gmgnConn.manualWallets) return null;
    return F.manualWallets(gmgnDrafts, $('gmgn-default-chain').value);
  }

  async function saveAndTestGmgn(shouldTest) {
    if (gmgnBusy) return;
    gmgnBusy = true;
    renderGmgn();
    try {
      const manual = collectGmgnManual();
      const res = await API.gmgnSave({
        apiKey: $('gmgn-key').value.trim(),
        addresses: manual ? gmgnDrafts : undefined,
        defaultChain: $('gmgn-default-chain').value
      });
      gmgnConn = res.connection;
      $('gmgn-key').value = '';
      fillGmgnDrafts();
      if (shouldTest && gmgnConn.manualWallets) {
        $('gmgn-feedback').textContent = tr('finance.gmgnQuerying');
        $('gmgn-feedback').classList.remove('error-text');
        const testRes = await API.gmgnTest();
        gmgnReport = testRes.report;
        const d = gmgnReport?.finance;
        $('gmgn-feedback').textContent = d
          ? `${d.name} · ${d.count}: ${d.symbol} ${F.format(d.balance, 8) ?? tr('finance.unavailable')}; 1D PnL ${F.format(d.pnl, 2, true) ?? tr('finance.unavailable')}. ${d.reason || ''}`
          : gmgnReport?.message || tr('common.done');
        $('gmgn-feedback').classList.toggle('error-text', Boolean(d?.reason || !gmgnReport?.account?.ok));
      } else {
        $('gmgn-feedback').textContent = gmgnConn.manualWallets ? tr('finance.gmgnSavedToast') : tr('finance.gmgnNeedAddrToast');
        $('gmgn-feedback').classList.remove('error-text');
      }
      await loadFinanceStatuses();
    } catch (err) {
      $('gmgn-feedback').textContent = err.message;
      $('gmgn-feedback').classList.add('error-text');
      throw err;
    } finally {
      gmgnBusy = false;
      renderGmgn();
    }
  }

  $('gmgn-form').addEventListener('submit', e => {
    e.preventDefault();
    MotionUI.runMorphButton($('gmgn-submit-btn'), () => saveAndTestGmgn(true), {
      loadingText: tr('finance.checkingBtn'),
      successText: tr('finance.doneBtn'),
      errorText: tr('common.error')
    }).catch(() => {});
  });
  $('gmgn-save').addEventListener('click', () => saveAndTestGmgn(false).catch(() => {}));
  $('gmgn-test').addEventListener('click', () => saveAndTestGmgn(true).catch(() => {}));
  $('gmgn-clear').addEventListener('click', async () => {
    gmgnConn = (await API.gmgnClear()).connection;
    gmgnReport = null;
    $('gmgn-feedback').textContent = tr('finance.gmgnCleared');
    renderGmgn();
  });
  $('gmgn-export').addEventListener('click', () => {
    if (!gmgnReport) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(gmgnReport, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `dafeiyu-gmgn-report-${gmgnReport.testedAt}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  });
  $('gmgn-open-site').addEventListener('click', () => API.openExternal('https://gmgn.ai/ai'));

  function renderBinance() {
    $('binance-badge').textContent = binanceBusy
      ? tr('finance.badgeChecking')
      : binanceConn.configured
        ? tr('finance.badgeSaved')
        : tr('finance.badgeUnset');
    $('binance-key').placeholder = binanceConn.configured ? tr('finance.binanceKeyPhSaved') : tr('finance.binanceKeyPhEmpty');
    $('binance-secret').placeholder = binanceConn.configured ? tr('finance.binanceSecretPhSaved') : tr('finance.binanceSecretPhEmpty');
    $('binance-test').disabled = binanceBusy || !binanceConn.configured;
    $('binance-clear').disabled = binanceBusy || !binanceConn.configured;
    if (!binanceBusy && !binanceConn.configured && !$('binance-feedback').children.length) {
      $('binance-feedback').textContent = tr('finance.binanceWaitMsg');
    }
  }

  async function queryBinance() {
    $('binance-feedback').textContent = tr('finance.binanceQuerying');
    const { finance } = await API.binanceQuery(settings.binanceView);
    if (finance.scope) $('binance-scope').textContent = finance.scope;
    const node = $('binance-feedback');
    node.replaceChildren();
    for (const row of finance.rows || []) {
      const line = document.createElement('span');
      line.className = 'binance-feedback-row';
      const amount = document.createElement('strong');
      amount.textContent = `${F.format(row.amount, 2) ?? tr('finance.unavailable')}${row.amount == null ? '' : ' ' + row.unit}`;
      amount.className = row.amount == null ? '' : row.pnl ? (Number(row.amount) < 0 ? 'negative' : Number(row.amount) > 0 ? 'positive' : '') : '';
      line.append(document.createTextNode(`${row.label}：`), amount);
      node.append(line);
    }
    const note = document.createElement('p');
    note.className = `microcopy ${finance.reason ? 'error-text' : ''}`;
    note.textContent = finance.reason || tr('finance.binanceSuccess');
    node.append(note);
  }

  $('binance-form').addEventListener('submit', e => {
    e.preventDefault();
    MotionUI.runMorphButton($('binance-submit-btn'), async () => {
      binanceBusy = true;
      renderBinance();
      try {
        const apiKey = $('binance-key').value.trim();
        const secret = $('binance-secret').value.trim();
        if (apiKey || secret) {
          binanceConn = (await API.binanceSave({ apiKey, secret })).connection;
          $('binance-key').value = '';
          $('binance-secret').value = '';
        } else if (!binanceConn.configured) {
          throw new Error(tr('finance.binanceNeedCreds'));
        }
        await queryBinance();
        await loadFinanceStatuses();
      } catch (err) {
        $('binance-feedback').textContent = err.message;
        $('binance-feedback').classList.add('error-text');
        throw err;
      } finally {
        binanceBusy = false;
        renderBinance();
      }
    }, { loadingText: tr('finance.badgeChecking'), successText: tr('finance.connectedBtn'), errorText: tr('common.error') }).catch(() => {});
  });

  $('binance-test').addEventListener('click', async () => {
    binanceBusy = true;
    renderBinance();
    try { await queryBinance(); } catch (err) { $('binance-feedback').textContent = err.message; }
    finally { binanceBusy = false; renderBinance(); }
  });
  $('binance-clear').addEventListener('click', async () => {
    binanceConn = (await API.binanceClear()).connection;
    $('binance-feedback').textContent = tr('finance.binanceCleared');
    renderBinance();
  });
  $('binance-open-api').addEventListener('click', () => API.openExternal('https://www.binance.com/zh-CN/my/settings/api-management'));

  // Skins & 12 Action Gallery
  const preloadedAtlases = new Map();
  function preloadAtlas(url) {
    if (!url) return Promise.resolve();
    if (preloadedAtlases.has(url)) return preloadedAtlases.get(url);
    const p = new Promise(resolve => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (typeof img.decode === 'function') img.decode().catch(() => {}).finally(resolve);
        else resolve();
      };
      img.onerror = () => resolve();
      img.src = url;
    });
    preloadedAtlases.set(url, p);
    return p;
  }

  function renderSkins() {
    const grid = $('skins-grid');
    grid.replaceChildren();
    for (const skin of state.skins || []) {
      preloadAtlas(skin.atlasUrl);
      const isSelected = skin.id === settings.skinId;
      const displayName = skinDisplayName(skin);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `skin-card ${isSelected ? 'active' : ''}`;
      card.setAttribute('aria-pressed', String(isSelected));
      card.setAttribute('aria-label', displayName);

      const wrap = document.createElement('div');
      wrap.className = 'skin-avatar-wrap';
      const frame = document.createElement('div');
      frame.className = 'sprite-frame';
      frame.style.backgroundImage = `url("${skin.atlasUrl || ''}")`;
      WhaleSprite.paint(frame, 0, 136, skin.grid || { cols: 4, rows: 3 }, skin.id === 'dafeiyu' ? undefined : { width: 0, height: 0 });
      wrap.append(frame);

      const title = document.createElement('strong');
      title.className = 'skin-name';
      title.textContent = displayName;

      if (isSelected) {
        const badge = document.createElement('span');
        badge.className = 'skin-active-badge';
        badge.textContent = tr('skins.useActive');
        card.append(badge, wrap, title);
      } else {
        card.append(wrap, title);
      }

      card.addEventListener('click', () => {
        if (isSelected) return;
        API.skinsSetActive(skin.id).then(res => {
          applyStatePayload(res);
          toast(tr('skins.switchToast', { name: displayName }));
        }).catch(err => toast(err.message, true));
      });

      grid.append(card);
    }
  }

  let renderedGalleryKey = '';
  function renderActionGallery() {
    const lang = I18n.normalizeLang(settings.language);
    const skinKey = `${lang}:${activeSkin?.id || ''}:${activeSkin?.atlasUrl || ''}`;
    if (renderedGalleryKey === skinKey) return;
    renderedGalleryKey = skinKey;
    const container = $('action-gallery');
    container.replaceChildren();
    for (const [key, act] of Object.entries(C.ACTIONS)) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'action-card';
      card.dataset.playGallery = key;

      const num = document.createElement('span');
      num.className = 'action-number';
      num.textContent = String(act.index + 1).padStart(2, '0');

      const wrap = document.createElement('div');
      wrap.className = 'action-sprite-wrap';
      const frame = document.createElement('div');
      frame.className = 'sprite-frame';
      frame.style.backgroundImage = `url("${activeSkin?.atlasUrl || ''}")`;
      WhaleSprite.paint(
        frame,
        act.index,
        132,
        activeSkin?.grid || { cols: 4, rows: 3 },
        activeSkin?.id === 'dafeiyu' ? undefined : { width: 0, height: 0 }
      );
      wrap.append(frame);

      const name = document.createElement('strong');
      name.textContent = I18n.actionName(lang, key);
      const cap = document.createElement('small');
      cap.textContent = I18n.actionDesc(lang, key);

      card.append(num, wrap, name, cap);
      card.addEventListener('click', () => {
        document.querySelectorAll('.action-card').forEach(el => el.classList.toggle('active', el === card));
        playRig(galleryRig, true, key, { sound: key === 'pat' });
        API.playDemoAction(key, $('demo-chain').value).catch(() => {});
      });
      container.append(card);
    }
  }

  $('stop-action').addEventListener('click', () => {
    playRig(galleryRig, true, 'idle');
    document.querySelectorAll('.action-card').forEach(el => el.classList.remove('active'));
  });

  $('import-skin-btn').addEventListener('click', () => {
    MotionUI.runMorphButton($('import-skin-btn'), async () => {
      const res = await API.skinsImportDialog();
      if (!res.canceled) {
        applyStatePayload(res);
        toast(tr('skins.importToast', { name: res.imported?.name || '' }));
      }
    }, { loadingText: tr('skins.importing'), successText: tr('skins.importedBtn'), errorText: tr('common.error') })
      .catch(err => toast(err.message, true));
  });

  // Settings & Context Detector Test
  $('test-context-btn').addEventListener('click', () => {
    MotionUI.runMorphButton($('test-context-btn'), async () => {
      const res = await API.testContextDetection();
      const box = $('context-test-result');
      box.hidden = false;
      const ctx = res.context || {};
      const lines = [
        `App: ${ctx.appName || '-'}`,
        ctx.url ? `URL: ${ctx.url}` : ctx.title ? `Title: ${ctx.title}` : '',
        `${ctx.kind}${ctx.chain ? ' (' + ctx.chain + ')' : ''} → ${res.routedAction}`
      ].filter(Boolean);
      if (ctx.permissionError === 'automation') {
        lines.push(settings.language === 'en'
          ? '⚠ macOS Automation permission not granted: enable Dafeiyu under System Settings → Privacy & Security → Automation.'
          : '⚠ macOS 提示未授予“自动化”控制浏览器的权限：请在 系统设置 → 隐私与安全性 → 自动化 中允许「大肥鱼」控制 Chrome/Safari。');
      }
      box.textContent = lines.join(' | ');
    }, { loadingText: tr('settings.testing'), successText: tr('settings.tested'), errorText: tr('common.error') })
      .catch(err => toast(err.message, true));
  });

  document.querySelectorAll('[data-setting]').forEach(el => {
    el.addEventListener('change', async () => {
      const key = el.dataset.setting;
      let val;
      if (el.type === 'checkbox') val = el.checked;
      else if (el.type === 'range') val = Number(el.value);
      else val = el.value;
      try {
        await patch({ [key]: val });
        if (['tweetSound', 'newsSound', 'alertSound', 'smartMoneySound'].includes(key) && val !== 'none') {
          Sound?.play(val, settings.notificationVolume).catch(() => {});
        } else if (key === 'notificationVolume' && val > 0) {
          const sample = settings.tweetSound !== 'none'
            ? settings.tweetSound
            : settings.newsSound !== 'none'
              ? settings.newsSound
              : 'chime';
          Sound?.play(sample, val).catch(() => {});
        }
        toast(tr('settings.savedToast'));
      } catch (err) {
        renderSettings();
        toast(err.message, true);
      }
    });
    if (el.type === 'range') {
      el.addEventListener('input', () => {
        if (el.dataset.setting === 'size') $('size-value').textContent = `${el.value} px`;
        if (el.dataset.setting === 'newsBubbleSeconds') $('news-seconds-val').textContent = tr('news.secondsVal', { n: el.value });
        if (el.dataset.setting === 'notificationVolume' && $('notification-volume-val')) {
          $('notification-volume-val').textContent = `${el.value}%`;
        }
      });
    }
  });

  document.querySelectorAll('[data-sound-preview]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.soundPreview;
      const preset = settings[key];
      if (!preset || preset === 'none') {
        toast(tr('sound.none'));
        return;
      }
      Sound?.play(preset, settings.notificationVolume).catch(() => {});
    });
  });

  $('theme-picker')?.querySelectorAll('[data-theme-id]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const nextTheme = btn.dataset.themeId;
      if (!nextTheme || nextTheme === settings.uiTheme) return;
      try {
        await patch({ uiTheme: nextTheme });
        toast(tr('settings.savedToast'));
      } catch (err) {
        renderSettings();
        toast(err.message, true);
      }
    });
  });

  $('position-buttons').querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', async () => {
      $('position-buttons').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      posPill.update();
      await API.resetPosition(btn.dataset.position).then(applyStatePayload);
      toast(tr('settings.posToast'));
    });
  });

  // Updates Dialog & Author X Circle Link
  $('author-x-link').addEventListener('click', e => {
    e.preventDefault();
    API.openExternal('https://x.com/shangshuss');
  });

  const updateDialog = $('update-dialog');
  $('update-close').addEventListener('click', () => updateDialog.close());
  $('update-release-link').addEventListener('click', e => {
    e.preventDefault();
    API.openExternal('https://github.com/shangshueba/dafeiyu-desktop/releases/latest');
  });

  $('check-updates').addEventListener('click', async () => {
    $('update-current').textContent = tr('update.current', { v: state.appInfo?.version || '1.0.0' });
    $('update-status').textContent = tr('update.checking');
    $('update-status').classList.remove('error');
    $('update-hint').textContent = '';
    $('update-download').hidden = true;
    updateDialog.showModal();

    try {
      const info = await API.checkUpdates();
      if (info.available) {
        $('update-status').textContent = tr('update.found', { v: info.version });
        $('update-hint').textContent = info.cached ? tr('update.cachedHint') : tr('update.readyHint');
        const asset = state.appInfo?.platform === 'darwin'
          ? ((state.appInfo?.arch === 'arm64' ? info.assets?.macArm64 : info.assets?.macX64) || info.assets?.mac || info.assets?.universal)
          : (info.assets?.win || info.assets?.winPortable || info.assets?.universal);
        const dlBtn = $('update-download');
        dlBtn.hidden = false;
        dlBtn.onclick = () => API.openExternal(asset?.url || info.url);
      } else {
        $('update-status').textContent = tr('update.latest', { v: info.currentVersion });
        $('update-hint').textContent = tr('update.latestHint', { v: info.version });
      }
    } catch (err) {
      $('update-status').textContent = err.message;
      $('update-status').classList.add('error');
    }
  });

  // Global state sync
  function applyStatePayload(nextPayload) {
    if (!nextPayload) return;
    state = { ...state, ...nextPayload };
    if (state.appInfo?.platform) {
      document.documentElement.dataset.platform = state.appInfo.platform;
    }
    settings = C.sanitizeSettings(state.settings);
    if (nextPayload.activeSkin && nextPayload.activeSkin.id !== activeSkin?.id) {
      activeSkin = nextPayload.activeSkin;
      roomRig.setSkin(activeSkin);
      galleryRig.setSkin(activeSkin);
      clickUrlLoaded = '';
    } else if (nextPayload.activeSkin) {
      activeSkin = nextPayload.activeSkin;
    }
    if (nextPayload.news) newsState = nextPayload.news;
    if (nextPayload.price) priceState = nextPayload.price;
    if (nextPayload.smartMoney) smartMoneyState = nextPayload.smartMoney;
    if (nextPayload.caHistory) caHistory = nextPayload.caHistory;

    renderSettings();
    renderNews();
    renderPriceState();
    renderSmartMoney();
    renderCaHistory();
  }

  API.onStateChanged(applyStatePayload);
  API.onNewsUpdate(nextNews => {
    newsState = nextNews;
    renderNews();
  });
  API.onNewsStatus(nextStatus => {
    newsState = { ...newsState, status: nextStatus };
    renderNewsStatus();
  });
  API.onPriceState(nextPrice => {
    priceState = nextPrice;
    renderPriceState();
  });
  API.onSmartMoneyState?.(nextSm => {
    smartMoneyState = nextSm;
    renderSmartMoneyStatus();
    renderSmartMoneyEvents();
  });
  API.onVisibilityChanged?.(({ visible }) => {
    windowVisible = Boolean(visible);
    syncRigActivity();
    if (windowVisible) {
      renderNewsStatus();
      if (currentTab === 'alerts') renderPriceState();
    }
  });
  document.addEventListener('visibilitychange', () => {
    windowVisible = !document.hidden;
    syncRigActivity();
    if (windowVisible) {
      renderNewsStatus();
      if (currentTab === 'alerts') renderPriceState();
    }
  });
  API.onNavigateTab(tab => activateTab(tab));

  renderSettings();
  renderNews();
  renderPriceState();
  renderCaHistory();
  await loadFinanceStatuses();

  const initialTab = location.hash ? location.hash.slice(1) : 'room';
  activateTab(initialTab, false);

  window.__DAFEIYU_HOME_DEBUG__ = {
    activateTab,
    setLanguage: lang => patch({ language: lang }),
    get currentTab() { return currentTab; },
    roomReady: () => roomRig.ready,
    galleryReady: () => galleryRig.ready,
    skinsReady: () => Promise.all([...preloadedAtlases.values()])
  };
})();
