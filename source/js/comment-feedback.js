/**
 * 举报入口：文章级 + 每条评论级。
 *
 * 提交走自建 /api/reports（独立存储）：
 *   - KV 绑定后：提交即入库，不经评论审核队列，返回 id + token 可撤回；
 *   - 未绑定时：后端自动降级到 Waline /feedback/ 评论，功能不空窗。
 * 弹窗在提交成功后切换成「已提交 + 撤回」区，点撤回带 token 删记录。
 *
 * 幂等 + MutationObserver：Waline 异步渲染 + PJAX 重建，标记位防重复注入。
 */
(function () {
  'use strict';

  if (window.__cfCommentFeedback) return;
  window.__cfCommentFeedback = true;

  var API = '/api/reports';
  var REASONS = ['垃圾广告', '人身攻击', '无关内容', '其他'];
  var FLAG = 'data-cf-report';
  var ADMIN_KEY = 'exia-report-2026';

  var modal = null;
  var pending = null;
  var lastReport = null; // {id, token, mode}

  function snack(msg) {
    if (typeof window.snackbarShow === 'function') window.snackbarShow(msg);
    else console.info('[report] ' + msg);
  }

  function textOf(card, sel) {
    var el = card.querySelector(sel);
    return el ? (el.textContent || '').trim() : '';
  }

  function post(path, body) {
    return fetch(API + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (res) { return res.json(); });
  }

  function label(text, extraClass) {
    var l = document.createElement('label');
    if (extraClass) l.className = extraClass;
    l.appendChild(document.createTextNode(text));
    return l;
  }

  function button(text, cls) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = text;
    return b;
  }

  function buildModal() {
    var wrap = document.createElement('div');
    wrap.className = 'cf-report-modal';
    wrap.setAttribute('hidden', '');

    var box = document.createElement('div');
    box.className = 'cf-report-box';

    var title = document.createElement('h3');
    title.className = 'cf-report-title';
    title.textContent = '举报内容';

    var desc = document.createElement('p');
    desc.className = 'cf-report-desc';
    desc.textContent = '举报直接提交给站长审核，不会公开显示。';

    var reasons = document.createElement('div');
    reasons.className = 'cf-report-reasons';
    REASONS.forEach(function (r, i) {
      var l = label(r);
      var input = document.createElement('input');
      input.type = 'radio';
      input.name = 'cf-report-reason';
      input.value = r;
      if (i === 0) input.checked = true;
      l.insertBefore(input, l.firstChild);
      reasons.appendChild(l);
    });

    var extra = document.createElement('textarea');
    extra.className = 'cf-report-extra';
    extra.rows = 3;
    extra.maxLength = 500;
    extra.placeholder = '补充说明（可选，最多 500 字）';

    var actions = document.createElement('div');
    actions.className = 'cf-report-actions';
    var cancel = button('取消', 'cf-report-cancel');
    var submit = button('提交举报', 'cf-report-submit');
    actions.appendChild(cancel);
    actions.appendChild(submit);

    // 成功区：提交后出现，带撤回按钮
    var done = document.createElement('div');
    done.className = 'cf-report-done';
    done.setAttribute('hidden', '');
    var doneText = document.createElement('p');
    doneText.className = 'cf-report-done-text';
    var withdraw = button('撤回举报', 'cf-report-withdraw');
    var doneClose = button('关闭', 'cf-report-cancel');
    done.appendChild(doneText);
    done.appendChild(withdraw);
    done.appendChild(doneClose);

    box.appendChild(title);
    box.appendChild(desc);
    box.appendChild(reasons);
    box.appendChild(extra);
    box.appendChild(actions);
    box.appendChild(done);
    wrap.appendChild(box);

    function hide() {
      wrap.setAttribute('hidden', '');
      pending = null;
      // 恢复提交态，便于下次举报
      reasons.removeAttribute('hidden');
      extra.removeAttribute('hidden');
      actions.removeAttribute('hidden');
      done.setAttribute('hidden', '');
      desc.removeAttribute('hidden');
      title.textContent = '举报内容';
      submit.disabled = false;
      submit.textContent = '提交举报';
    }

    cancel.addEventListener('click', hide);
    doneClose.addEventListener('click', hide);
    wrap.addEventListener('click', function (e) {
      if (e.target === wrap) hide();
    });

    submit.addEventListener('click', function () {
      if (!pending) return;
      var checked = box.querySelector('input[name="cf-report-reason"]:checked');
      var reason = checked ? checked.value : REASONS[REASONS.length - 1];
      submit.disabled = true;
      submit.textContent = '提交中…';

      post('', {
        target: pending.target,
        targetText: pending.targetText,
        url: location.href,
        reason: reason,
        detail: extra.value.trim()
      })
        .then(function (data) {
          if (data && data.errno) throw new Error(data.errmsg || 'unknown');
          lastReport = { id: data.id, token: data.token, mode: data.mode };
          // 切换成功态
          reasons.setAttribute('hidden', '');
          extra.setAttribute('hidden', '');
          actions.setAttribute('hidden', '');
          desc.setAttribute('hidden', '');
          done.removeAttribute('hidden');
          title.textContent = '举报已提交';
          if (data.mode === 'kv' && data.token) {
            doneText.textContent = '编号 ' + data.id.slice(0, 8) + '，已直接同步到后台。可撤回：';
            withdraw.removeAttribute('hidden');
          } else {
            doneText.textContent = '已提交到后台队列（当前通道不支持撤回）。';
            withdraw.setAttribute('hidden', '');
          }
          snack('举报已提交，感谢反馈');
        })
        .catch(function (err) {
          snack('举报提交失败，请稍后再试');
          console.warn('[report]', err);
        })
        .then(function () {
          submit.disabled = false;
          submit.textContent = '提交举报';
        });
    });

    withdraw.addEventListener('click', function () {
      if (!lastReport || !lastReport.token) return;
      withdraw.disabled = true;
      withdraw.textContent = '撤回中…';
      post('/withdraw', { id: lastReport.id, token: lastReport.token })
        .then(function (data) {
          if (data && data.errno) throw new Error(data.errmsg || 'unknown');
          lastReport = null;
          doneText.textContent = '已撤回，举报记录已删除。';
          withdraw.setAttribute('hidden', '');
          snack('举报已撤回');
        })
        .catch(function (err) {
          snack('撤回失败：' + (err && err.message ? err.message : '请稍后重试'));
          withdraw.disabled = false;
          withdraw.textContent = '撤回举报';
        });
    });

    document.body.appendChild(wrap);
    modal = { wrap: wrap, extra: extra, submit: submit, hide: hide };
  }

  function openModal(info) {
    if (!modal) buildModal();
    modal.hide();
    pending = info;
    modal.wrap.removeAttribute('hidden');
    modal.extra.focus();
  }

  function openForComment(card) {
    openModal({
      target: 'comment',
      targetText: (textOf(card, '.wl-nick') || '匿名') + '：' + textOf(card, '.wl-content').slice(0, 200),
      url: location.href
    });
  }

  function openForArticle() {
    var title = (document.querySelector('h1.post-title, .post-title h1, article h1') || {}).textContent || document.title;
    openModal({ target: 'article', targetText: String(title).trim().slice(0, 200), url: location.href });
  }

  function makeCommentButton() {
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
      if (card) openForComment(card);
    });
    return btn;
  }

  function makeArticleButton() {
    var btn = document.createElement('a');
    btn.href = 'javascript:void(0)';
    btn.className = 'cf-report-article';
    btn.setAttribute(FLAG + '-article', '1');
    btn.title = '反馈或举报这篇文章';
    btn.textContent = '反馈此文';
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      openForArticle();
    });
    return btn;
  }

  function scan() {
    // 1. 每条评论
    var cards = document.querySelectorAll('.wl-card-item');
    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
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
      actions.appendChild(makeCommentButton());
    }

    // 2. 文章级入口：挂在评论区标题行，没评论区就挂在文章底部
    if (!document.querySelector('[' + FLAG + '-article]')) {
      var head = document.querySelector('#post-comment .comment-headline');
      if (head) head.appendChild(makeArticleButton());
      else {
        var post = document.querySelector('article.post, #article-container');
        if (post) post.appendChild(makeArticleButton());
      }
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
