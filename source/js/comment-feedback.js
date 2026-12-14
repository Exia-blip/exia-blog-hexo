/**
 * 单条评论举报按钮。
 *
 * 为什么自己写：Waline 原生只有点赞（.wl-like -> /api/comment/{id}/like），
 * 前台没有举报接口。这里给每条评论注入一个举报入口，点开填原因与说明，
 * 以专用 path=/feedback/ 提交一条评论——举报内容沉淀在 Waline 后台，
 * 站长在管理端按 path 就能看到，不需要新增反代端点或数据库写权限。
 *
 * 幂等 + MutationObserver：Waline 是异步渲染且 PJAX 会重建评论区，
 * 用标记位防重复注入，用子树监听兜住后续出现的评论卡片。
 */
(function () {
  'use strict';

  if (window.__cfCommentFeedback) return;
  window.__cfCommentFeedback = true;

  var API = '/api/waline/api/comment';
  var REPORT_PATH = '/feedback/';
  var REASONS = ['垃圾广告', '人身攻击', '无关内容', '其他'];
  var FLAG = 'data-cf-report';

  var modal = null;
  var pending = null;

  function snack(msg) {
    if (typeof window.snackbarShow === 'function') window.snackbarShow(msg);
    else console.info('[comment-feedback] ' + msg);
  }

  function textOf(card, sel) {
    var el = card.querySelector(sel);
    return el ? (el.textContent || '').trim() : '';
  }

  function buildModal() {
    var wrap = document.createElement('div');
    wrap.className = 'cf-report-modal';
    wrap.setAttribute('hidden', '');

    var box = document.createElement('div');
    box.className = 'cf-report-box';

    var title = document.createElement('h3');
    title.className = 'cf-report-title';
    title.textContent = '举报这条评论';

    var desc = document.createElement('p');
    desc.className = 'cf-report-desc';
    desc.textContent = '举报会提交给站长审核，不会公开显示。';

    var reasons = document.createElement('div');
    reasons.className = 'cf-report-reasons';
    REASONS.forEach(function (r, i) {
      var label = document.createElement('label');
      var input = document.createElement('input');
      input.type = 'radio';
      input.name = 'cf-report-reason';
      input.value = r;
      if (i === 0) input.checked = true;
      label.appendChild(input);
      label.appendChild(document.createTextNode(r));
      reasons.appendChild(label);
    });

    var extra = document.createElement('textarea');
    extra.className = 'cf-report-extra';
    extra.rows = 3;
    extra.maxLength = 500;
    extra.placeholder = '补充说明（可选，最多 500 字）';

    var actions = document.createElement('div');
    actions.className = 'cf-report-actions';
    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'cf-report-cancel';
    cancel.textContent = '取消';
    var submit = document.createElement('button');
    submit.type = 'button';
    submit.className = 'cf-report-submit';
    submit.textContent = '提交举报';
    actions.appendChild(cancel);
    actions.appendChild(submit);

    box.appendChild(title);
    box.appendChild(desc);
    box.appendChild(reasons);
    box.appendChild(extra);
    box.appendChild(actions);
    wrap.appendChild(box);

    cancel.addEventListener('click', closeModal);
    wrap.addEventListener('click', function (e) {
      if (e.target === wrap) closeModal();
    });
    submit.addEventListener('click', function () {
      var checked = box.querySelector('input[name="cf-report-reason"]:checked');
      var reason = checked ? checked.value : REASONS[REASONS.length - 1];
      submitReport(reason, extra.value.trim());
    });

    document.body.appendChild(wrap);
    modal = { wrap: wrap, extra: extra, submit: submit };
  }

  function openModal(card) {
    if (!modal) buildModal();
    pending = {
      nick: textOf(card, '.wl-nick') || '匿名',
      time: textOf(card, '.wl-time'),
      content: textOf(card, '.wl-content').slice(0, 300)
    };
    modal.extra.value = '';
    var first = modal.wrap.querySelector('input[name="cf-report-reason"]');
    if (first) first.checked = true;
    modal.wrap.removeAttribute('hidden');
    modal.extra.focus();
  }

  function closeModal() {
    if (modal) modal.wrap.setAttribute('hidden', '');
    pending = null;
  }

  function submitReport(reason, extra) {
    if (!pending || !modal) return;
    var url = location.href;
    var lines = [
      '【评论举报】',
      '文章：' + url,
      '评论者：' + pending.nick + (pending.time ? '（' + pending.time + '）' : ''),
      '评论内容：' + (pending.content || '（空）'),
      '举报原因：' + reason,
      '补充说明：' + (extra || '（无）')
    ];

    var btn = modal.submit;
    btn.disabled = true;
    btn.textContent = '提交中…';

    fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        comment: lines.join('\n'),
        nick: '举报反馈',
        mail: 'report@exia.dpdns.org',
        link: '',
        path: REPORT_PATH
      })
    })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (data && data.errno) throw new Error(data.errmsg || 'unknown');
        closeModal();
        snack('举报已提交，感谢反馈');
      })
      .catch(function (err) {
        snack('举报提交失败，请稍后再试');
        console.warn('[comment-feedback]', err);
      })
      .then(function () {
        btn.disabled = false;
        btn.textContent = '提交举报';
      });
  }

  function makeButton() {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'wl-like cf-report-btn';
    btn.setAttribute(FLAG, '1');
    btn.title = '举报这条评论';
    btn.innerHTML =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" ' +
      'stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
      'stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"></path>' +
      '<line x1="4" y1="22" x2="4" y2="15"></line></svg><span>举报</span>';
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      var card = btn.closest('.wl-card-item');
      if (card) openModal(card);
    });
    return btn;
  }

  function scan() {
    var cards = document.querySelectorAll('.wl-card-item');
    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      // 只挂在属于自己的操作区，避免命中嵌套子评论的操作区
      var actions = null;
      var candidates = card.querySelectorAll('.wl-comment-actions');
      for (var j = 0; j < candidates.length; j++) {
        if (candidates[j].closest('.wl-card-item') === card) {
          actions = candidates[j];
          break;
        }
      }
      if (!actions) continue;
      if (actions.querySelector('[' + FLAG + ']')) continue;
      actions.appendChild(makeButton());
    }
  }

  var scheduled = false;
  function scheduleScan() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      scan();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scheduleScan);
  } else {
    scheduleScan();
  }

  var observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();
