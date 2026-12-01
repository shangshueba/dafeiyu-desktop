/* Status-bar popover interaction controller (bilingual zh / en). */
(async function () {
  'use strict';

  const API = window.DafeiyuPopoverAPI;
  const I18n = window.DafeiyuI18n;
  const MotionUI = window.DafeiyuMotionUI;
  const $ = id => document.getElementById(id);

  const EN_SKIN_NAMES = {
    naiwa: 'Naiwa',
    cz: 'CZ',
    heyi: 'Yi He',
    musk: 'Elon Musk',
    jensen: 'Jensen Huang',
    trump: 'Donald Trump'
  };
  const skinLabel = (skin, lang) => {
    if (!skin) return I18n.t(lang, 'app.name');
    if (lang === 'en') {
      if (skin.id === 'dafeiyu') return I18n.t(lang, 'app.name');
      if (EN_SKIN_NAMES[skin.id]) return EN_SKIN_NAMES[skin.id];
    }
    return skin.name || I18n.t(lang, 'app.name');
  };

  let state = await API.getState();
  const segPill = MotionUI.bindSlidingPill($('pop-click-seg'), 'button', { activeSelector: '.active' });
  MotionUI.enhanceJellySliders(document);

  function render() {
    const s = state.settings || {};
    document.documentElement.dataset.theme = s.uiTheme || 'obsidian';
    document.documentElement.dataset.platform = state.appInfo?.platform || '';
    const lang = I18n.normalizeLang(s.language);
    const t = (key, vars) => I18n.t(lang, key, vars);
    I18n.applyDomI18n(lang, document);

    const newsSt = state.news?.status || {};
    const priceSt = state.price?.status || {};

    $('pop-enabled').checked = Boolean(s.enabled);
    $('pop-pet-state').textContent = !s.enabled
      ? t('pop.stateHidden')
      : s.collapsed
        ? t('pop.statePocket')
        : t('pop.stateActive');

    const pocketBtn = $('pop-pocket-btn');
    pocketBtn.classList.toggle('is-pocket', Boolean(s.collapsed));
    $('pop-pocket-label').textContent = s.collapsed ? t('pop.pocketWake') : t('pop.pocketGo');

    const slider = $('pop-size-slider');
    slider.value = s.size || 180;
    $('pop-size-val').textContent = `${s.size || 180} px`;
    if (slider._syncJellyFill) slider._syncJellyFill();

    $('pop-news-enabled').checked = Boolean(s.newsEnabled);
    const newsDot = $('pop-news-dot');
    newsDot.className = `live-dot ${!s.newsEnabled ? '' : newsSt.wsStatus === 'connected' ? 'on' : newsSt.wsStatus === 'error' ? 'err' : ''}`;
    $('pop-news-sub').textContent = !s.newsEnabled
      ? t('pop.newsOff')
      : newsSt.wsStatus === 'connected'
        ? t('pop.newsLive', { n: newsSt.unreadCount || 0 })
        : t('pop.newsWait');

    const dndChip = $('pop-dnd-chip');
    dndChip.classList.toggle('active', Boolean(s.newsDnd));
    dndChip.textContent = s.newsDnd ? t('pop.dndActive') : t('pop.dnd');

    $('pop-alerts-enabled').checked = Boolean(s.alertsEnabled);
    const priceDot = $('pop-price-dot');
    priceDot.className = `live-dot ${!s.alertsEnabled ? '' : priceSt.wsStatus === 'connected' ? 'on' : priceSt.wsStatus === 'error' ? 'err' : ''}`;
    const symCount = (s.priceWatchSymbols || []).length;
    $('pop-price-sub').textContent = !s.alertsEnabled ? t('pop.alertsOff') : t('pop.alertsCount', { n: symCount });

    $('pop-click-seg').querySelectorAll('button').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === (s.clickMode || 'auto'));
    });
    requestAnimationFrame(() => segPill.update());

    const appLabel = skinLabel(state.activeSkin, lang);
    $('pop-foot-meta').textContent = `v${state.appInfo?.version || '1.0.0'} · ${appLabel}`;

    const skinList = $('pop-skins-list');
    skinList.replaceChildren();
    for (const skin of state.skins || []) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'more-item';
      const active = skin.id === s.skinId;
      b.textContent = skinLabel(skin, lang);
      if (active) {
        const mark = document.createElement('span');
        mark.textContent = '✓';
        b.append(mark);
      }
      b.addEventListener('click', async () => {
        $('pop-more-menu').hidden = true;
        state = await API.setSkin(skin.id);
        render();
      });
      skinList.append(b);
    }
  }

  $('pop-enabled').addEventListener('change', async e => {
    state = await API.patchSettings({ enabled: e.target.checked });
    render();
  });

  $('pop-pocket-btn').addEventListener('click', async () => {
    const collapsed = !state.settings?.collapsed;
    state = await API.patchSettings({ collapsed, enabled: true });
    render();
  });

  document.querySelectorAll('[data-cmd]').forEach(btn => {
    btn.addEventListener('click', async () => {
      await API.quickCommand(btn.dataset.cmd);
      await API.hidePopover();
    });
  });

  const slider = $('pop-size-slider');
  slider.addEventListener('input', () => {
    $('pop-size-val').textContent = `${slider.value} px`;
  });
  slider.addEventListener('change', async () => {
    state = await API.patchSettings({ size: Number(slider.value) });
    render();
  });

  $('pop-news-enabled').addEventListener('change', async e => {
    state = await API.patchSettings({ newsEnabled: e.target.checked });
    render();
  });

  $('pop-dnd-chip').addEventListener('click', async () => {
    state = await API.patchSettings({ newsDnd: !state.settings?.newsDnd });
    render();
  });

  $('pop-alerts-enabled').addEventListener('change', async e => {
    state = await API.patchSettings({ alertsEnabled: e.target.checked });
    render();
  });

  $('pop-click-seg').querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', async () => {
      state = await API.patchSettings({ clickMode: btn.dataset.mode });
      render();
    });
  });

  $('pop-home-btn').addEventListener('click', async () => {
    await API.openHome('room');
    await API.hidePopover();
  });

  $('pop-more-btn').addEventListener('click', e => {
    e.stopPropagation();
    $('pop-more-menu').hidden = !$('pop-more-menu').hidden;
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('#pop-more-menu') && !e.target.closest('#pop-more-btn')) {
      $('pop-more-menu').hidden = true;
    }
  });

  $('pop-reset-pos').addEventListener('click', async () => {
    $('pop-more-menu').hidden = true;
    state = await API.resetPosition();
    render();
  });

  $('pop-open-news').addEventListener('click', async () => {
    $('pop-more-menu').hidden = true;
    await API.openHome('news');
    await API.hidePopover();
  });

  $('pop-quit-btn').addEventListener('click', () => API.quitApp());

  API.onStateChanged(next => {
    state = { ...state, ...next };
    render();
  });
  API.onNewsStatus(status => {
    state = { ...state, news: { ...(state.news || {}), status } };
    render();
  });
  API.onPriceState(price => {
    state = { ...state, price };
    render();
  });

  render();
})();
