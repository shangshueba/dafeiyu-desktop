/* DesignBookmark Motion inspired UI micro-interactions (spring pills, magnetic buttons, morphing states, jelly sliders, animated tags). */
(function (root) {
  'use strict';

  const prefersReduced = () =>
    document.documentElement.classList.contains('reduced') ||
    matchMedia('(prefers-reduced-motion: reduce)').matches;

  function bindSlidingPill(container, itemSelector, { activeSelector = '.active, [aria-selected="true"], [aria-pressed="true"]', pillClass = 'sliding-pill', magnify = false } = {}) {
    if (!container) return { update: () => {}, destroy: () => {} };
    let pill = container.querySelector(`:scope > .${pillClass}`);
    if (!pill) {
      pill = document.createElement('span');
      pill.className = pillClass;
      pill.setAttribute('aria-hidden', 'true');
      container.prepend(pill);
    }

    let rafId = 0;
    let settleTimer = 0;

    function stopLensTracking() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      clearTimeout(settleTimer);
      settleTimer = 0;
      container.classList.remove('is-lens-tracking');
      pill.classList.remove('is-sliding');
    }

    function setRestingMagnification(items, active) {
      stopLensTracking();
      if (!magnify) return;
      for (const item of items) {
        item.style.setProperty('--lens-mag', item === active ? '1' : '0');
      }
    }

    function sampleLensFrame(items) {
      const pillRect = pill.getBoundingClientRect();
      if (!pillRect.height) return;
      const pillCenterY = pillRect.top + pillRect.height / 2;
      const radius = Math.max(24, pillRect.height * 0.96);
      for (const item of items) {
        const r = item.getBoundingClientRect();
        if (!r.height) continue;
        const itemCenterY = r.top + r.height / 2;
        const dist = Math.abs(itemCenterY - pillCenterY) / radius;
        const mag = dist >= 1 ? 0 : Math.pow(Math.cos(dist * Math.PI * 0.5), 1.35);
        item.style.setProperty('--lens-mag', mag.toFixed(3));
      }
    }

    function startLensTracking(items, active) {
      stopLensTracking();
      container.classList.add('is-lens-tracking');
      pill.classList.add('is-sliding');
      const tick = () => {
        sampleLensFrame(items);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
      settleTimer = setTimeout(() => {
        setRestingMagnification(items, active);
      }, 430);
    }

    function update(immediate = false) {
      const items = [...container.querySelectorAll(itemSelector)];
      const active = items.find(el => el.matches(activeSelector));
      if (!active || active.offsetParent === null) {
        stopLensTracking();
        if (magnify) {
          for (const item of items) item.style.setProperty('--lens-mag', '0');
        }
        pill.style.opacity = '0';
        return;
      }
      if (immediate || prefersReduced()) {
        pill.style.transition = 'none';
      } else {
        pill.style.transition = '';
      }
      pill.style.opacity = '1';
      pill.style.width = `${active.offsetWidth}px`;
      pill.style.height = `${active.offsetHeight}px`;
      pill.style.transform = `translate3d(${active.offsetLeft}px, ${active.offsetTop}px, 0)`;
      if (immediate) {
        void pill.offsetWidth;
        pill.style.transition = '';
      }
      if (magnify) {
        if (immediate || prefersReduced()) {
          setRestingMagnification(items, active);
        } else {
          startLensTracking(items, active);
        }
      }
    }

    const ro = new ResizeObserver(() => update(true));
    ro.observe(container);
    update(true);
    return {
      update,
      destroy: () => {
        stopLensTracking();
        ro.disconnect();
      }
    };
  }

  function bindMagneticButtons(rootEl = document, selector = '.magnetic-btn') {
    rootEl.querySelectorAll(selector).forEach(btn => {
      if (btn.dataset.magBound) return;
      btn.dataset.magBound = '1';
      btn.addEventListener('pointermove', event => {
        if (prefersReduced() || btn.disabled) return;
        const rect = btn.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const dx = ((event.clientX - rect.left) / rect.width - 0.5) * 5;
        const dy = ((event.clientY - rect.top) / rect.height - 0.5) * 4;
        btn.style.setProperty('--mag-x', `${dx.toFixed(2)}px`);
        btn.style.setProperty('--mag-y', `${dy.toFixed(2)}px`);
      });
      const reset = () => {
        btn.style.setProperty('--mag-x', '0px');
        btn.style.setProperty('--mag-y', '0px');
      };
      btn.addEventListener('pointerleave', reset);
      btn.addEventListener('pointercancel', reset);
      btn.addEventListener('blur', reset);
    });
  }

  const CHECK_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5l3.2 3.2L13 4.8"/></svg>';
  const SPIN_SVG = '<svg class="morph-spin" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 2a6 6 0 1 0 5.6 3.8"/></svg>';

  async function runMorphButton(button, asyncFn, { loadingText = '处理中…', successText = '已完成', errorText = '失败', resetMs = 1500 } = {}) {
    if (!button) return asyncFn();
    if (button.dataset.morphActive === '1') return;
    const originalNodes = [...button.childNodes].map(n => n.cloneNode(true));
    const hadDisabled = button.disabled;
    clearTimeout(Number(button.dataset.morphTimer || 0));

    button.dataset.morphActive = '1';
    button.disabled = true;
    button.classList.remove('is-success', 'is-error');
    button.classList.add('is-loading');
    button.innerHTML = `${SPIN_SVG}<span>${loadingText}</span>`;

    try {
      const result = await asyncFn();
      button.classList.remove('is-loading');
      button.classList.add('is-success');
      button.innerHTML = `${CHECK_SVG}<span>${successText}</span>`;
      const timer = setTimeout(() => {
        button.classList.remove('is-success');
        button.replaceChildren(...originalNodes);
        button.disabled = hadDisabled;
        delete button.dataset.morphActive;
      }, resetMs);
      button.dataset.morphTimer = String(timer);
      return result;
    } catch (error) {
      button.classList.remove('is-loading');
      button.classList.add('is-error');
      button.textContent = errorText;
      const timer = setTimeout(() => {
        button.classList.remove('is-error');
        button.replaceChildren(...originalNodes);
        button.disabled = hadDisabled;
        delete button.dataset.morphActive;
      }, resetMs);
      button.dataset.morphTimer = String(timer);
      throw error;
    }
  }

  function bindCopyMorph(button, getText, copyFn, { getCopiedText } = {}) {
    if (!button) return;
    button.addEventListener('click', async () => {
      const text = typeof getText === 'function' ? getText() : String(getText || '');
      if (!text) return;
      await copyFn(text);
      const orig = [...button.childNodes].map(n => n.cloneNode(true));
      clearTimeout(Number(button.dataset.copyTimer || 0));
      button.classList.add('is-copied');
      const copiedLabel = typeof getCopiedText === 'function' ? getCopiedText() : '已复制';
      button.innerHTML = `${CHECK_SVG}<span>${copiedLabel}</span>`;
      const timer = setTimeout(() => {
        button.classList.remove('is-copied');
        button.replaceChildren(...orig);
      }, 1500);
      button.dataset.copyTimer = String(timer);
    });
  }

  function enhanceJellySliders(rootEl = document) {
    rootEl.querySelectorAll('input[type="range"]').forEach(slider => {
      if (slider.dataset.jellyBound) return;
      slider.dataset.jellyBound = '1';
      let lastX = 0;
      let snapTimer = 0;
      const syncFill = () => {
        const min = Number(slider.min || 0);
        const max = Number(slider.max || 100);
        const val = Number(slider.value || min);
        const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
        slider.style.setProperty('--slider-pct', `${pct.toFixed(2)}%`);
      };
      syncFill();
      slider.addEventListener('input', () => {
        syncFill();
        if (prefersReduced()) return;
        const cur = Number(slider.value);
        const delta = cur - lastX;
        lastX = cur;
        const stretch = Math.min(1.18, 1 + Math.abs(delta) * 0.015);
        slider.style.setProperty('--jelly-sx', stretch.toFixed(3));
        slider.style.setProperty('--jelly-sy', (1 / Math.sqrt(stretch)).toFixed(3));
        clearTimeout(snapTimer);
        snapTimer = setTimeout(() => {
          slider.style.setProperty('--jelly-sx', '1');
          slider.style.setProperty('--jelly-sy', '1');
        }, 120);
      });
      slider.addEventListener('pointerup', () => {
        slider.style.setProperty('--jelly-sx', '1');
        slider.style.setProperty('--jelly-sy', '1');
      });
      slider._syncJellyFill = syncFill;
    });
  }

  function createTagInput({ container, placeholder = '输入后按回车添加…', initialTags = [], onChange }) {
    if (!container) return { setTags: () => {}, getTags: () => [] };
    container.classList.add('tag-input-box');
    const chipsWrap = document.createElement('div');
    chipsWrap.className = 'tag-chips-wrap';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'tag-raw-input';
    input.placeholder = placeholder;
    input.autocomplete = 'off';
    input.spellcheck = false;
    chipsWrap.append(input);
    container.replaceChildren(chipsWrap);

    let tags = [...initialTags];

    function render(animateTag = '') {
      const existing = [...chipsWrap.querySelectorAll('.tag-chip')];
      existing.forEach(node => node.remove());
      for (const tag of tags) {
        const chip = document.createElement('span');
        chip.className = 'tag-chip' + (tag === animateTag ? ' is-entering' : '');
        const label = document.createElement('span');
        label.textContent = tag;
        const del = document.createElement('button');
        del.type = 'button';
        del.setAttribute('aria-label', `删除 ${tag}`);
        del.textContent = '×';
        del.addEventListener('click', () => {
          if (prefersReduced()) {
            tags = tags.filter(t => t !== tag);
            render();
            onChange?.(tags.slice());
            return;
          }
          chip.classList.add('is-leaving');
          setTimeout(() => {
            tags = tags.filter(t => t !== tag);
            render();
            onChange?.(tags.slice());
          }, 170);
        });
        chip.append(label, del);
        chipsWrap.insertBefore(chip, input);
      }
    }

    function commitRaw(raw) {
      const parts = String(raw || '').split(/[\n,，;；]+/).map(s => s.trim()).filter(Boolean);
      if (!parts.length) return;
      let lastAdded = '';
      for (const p of parts) {
        const val = p.slice(0, 40);
        if (val && !tags.includes(val) && tags.length < 40) {
          tags.push(val);
          lastAdded = val;
        }
      }
      input.value = '';
      if (lastAdded) {
        render(lastAdded);
        onChange?.(tags.slice());
      }
    }

    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ',') {
        event.preventDefault();
        commitRaw(input.value);
      } else if (event.key === 'Backspace' && !input.value && tags.length) {
        tags.pop();
        render();
        onChange?.(tags.slice());
      }
    });
    input.addEventListener('blur', () => commitRaw(input.value));
    chipsWrap.addEventListener('click', event => {
      if (event.target === chipsWrap) input.focus();
    });

    render();
    return {
      setTags(next) {
        tags = Array.isArray(next) ? [...new Set(next.map(s => String(s).trim()).filter(Boolean))] : [];
        render();
      },
      setPlaceholder(text) {
        input.placeholder = String(text || '');
      },
      getTags: () => tags.slice()
    };
  }

  function flashStatCard(card, direction) {
    if (!card || prefersReduced()) return;
    card.classList.remove('flash-up', 'flash-down');
    void card.offsetWidth;
    card.classList.add(direction === 'down' ? 'flash-down' : 'flash-up');
  }

  function initGlassTooltips(rootDoc = document) {
    if (!rootDoc?.body) return { hide: () => {} };
    let tipEl = rootDoc.getElementById('glass-tooltip');
    if (!tipEl) {
      tipEl = rootDoc.createElement('div');
      tipEl.id = 'glass-tooltip';
      tipEl.className = 'glass-tooltip';
      tipEl.setAttribute('role', 'tooltip');
      tipEl.hidden = true;
      rootDoc.body.append(tipEl);
    }

    let activeAnchor = null;
    let hideTimer = 0;

    function position(anchor) {
      const rect = anchor.getBoundingClientRect();
      const pad = 12;
      const gap = 8;
      const tw = tipEl.offsetWidth || 200;
      const th = tipEl.offsetHeight || 36;
      const preferBelow = rect.top < th + 18;
      const top = preferBelow ? rect.bottom + gap : rect.top - th - gap;
      const rawLeft = rect.left + rect.width / 2 - tw / 2;
      const left = Math.max(pad, Math.min(window.innerWidth - tw - pad, rawLeft));
      tipEl.style.left = `${Math.round(left)}px`;
      tipEl.style.top = `${Math.round(Math.max(8, Math.min(window.innerHeight - th - 8, top)))}px`;
      tipEl.dataset.placement = preferBelow ? 'bottom' : 'top';
    }

    function showFor(anchor) {
      if (!anchor) return;
      const text = anchor.dataset.tipText || anchor.dataset.tip || '';
      if (!text) return;
      clearTimeout(hideTimer);
      activeAnchor = anchor;
      tipEl.textContent = text;
      tipEl.hidden = false;
      tipEl.classList.add('is-visible');
      position(anchor);
    }

    function hideNow() {
      clearTimeout(hideTimer);
      activeAnchor = null;
      tipEl.classList.remove('is-visible');
      tipEl.hidden = true;
    }

    rootDoc.addEventListener('mouseover', event => {
      const anchor = event.target?.closest?.('.help-tip, [data-tip-i18n], [data-tip-text], [data-tip]');
      if (anchor) showFor(anchor);
    });
    rootDoc.addEventListener('mouseout', event => {
      if (!activeAnchor) return;
      const rel = event.relatedTarget;
      if (rel && activeAnchor.contains(rel)) return;
      const fromAnchor = event.target?.closest?.('.help-tip, [data-tip-i18n], [data-tip-text], [data-tip]');
      if (fromAnchor === activeAnchor) hideNow();
    });
    rootDoc.addEventListener('focusin', event => {
      const anchor = event.target?.closest?.('.help-tip, [data-tip-i18n], [data-tip-text], [data-tip]');
      if (anchor) showFor(anchor);
    });
    rootDoc.addEventListener('focusout', () => hideNow());
    rootDoc.addEventListener('scroll', hideNow, true);
    window.addEventListener('blur', hideNow);
    window.addEventListener('resize', () => {
      if (activeAnchor && !tipEl.hidden) position(activeAnchor);
    });

    return { showFor, hide: hideNow };
  }

  root.DafeiyuMotionUI = {
    bindSlidingPill,
    bindMagneticButtons,
    runMorphButton,
    bindCopyMorph,
    enhanceJellySliders,
    createTagInput,
    flashStatCard,
    initGlassTooltips
  };
})(globalThis);
