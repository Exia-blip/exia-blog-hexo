/**
 * 举报后台页脚本：输入管理 key，拉取 /api/reports/list 并渲染。
 * key 只存在当前页面内存，不写 localStorage，避免长期驻留。
 */
(function () {
  'use strict';

  var KEY_STORAGE = 'cf-report-admin-key';

  function el(id) { return document.getElementById(id); }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function render(rows, count) {
    var box = el('reports-result');
    if (!box) return;
    if (!rows || !rows.length) {
      box.innerHTML = '<p class="reports-empty">暂无举报。</p>';
      return;
    }
    var html = '<p class="reports-count">共 ' + count + ' 条</p>';
    html += '<div class="reports-list">';
    rows.forEach(function (r) {
      var time = r.time ? new Date(r.time).toLocaleString('zh-CN', { hour12: false }) : '—';
      var mode = r.mode === 'kv' ? '独立存储' : 'Waline 降级';
      html += '<div class="reports-item">';
      html += '<div class="reports-meta">' + escapeHtml(time) + ' · ' + escapeHtml(mode) + ' · ' + escapeHtml(r.id) + '</div>';
      html += '<div class="reports-reason">' + escapeHtml(r.reason) + '</div>';
      if (r.targetText) html += '<div class="reports-target">' + escapeHtml(r.targetText) + '</div>';
      if (r.detail) html += '<div class="reports-detail">' + escapeHtml(r.detail) + '</div>';
      if (r.url) html += '<div class="reports-url"><a href="' + escapeHtml(r.url) + '" target="_blank" rel="noopener">查看原文</a></div>';
      html += '</div>';
    });
    html += '</div>';
    box.innerHTML = html;
  }

  function load() {
    var keyEl = el('reports-key');
    var key = keyEl ? keyEl.value.trim() : '';
    var status = el('reports-status');
    if (!key) {
      if (status) status.textContent = '请输入管理 key';
      return;
    }
    if (status) status.textContent = '加载中…';
    try { localStorage.setItem(KEY_STORAGE, key); } catch (e) {}

    fetch('/api/reports/list?key=' + encodeURIComponent(key), { cache: 'no-store' })
      .then(function (res) {
        if (res.status === 401) {
          try { localStorage.removeItem(KEY_STORAGE); } catch (e) {}
          throw new Error('管理 key 已失效，请重新输入');
        }
        return res.json();
      })
      .then(function (data) {
        if (data && data.errno) throw new Error(data.errmsg || '加载失败');
        render(data.data || [], data.count || 0);
        if (status) status.textContent = '';
      })
      .catch(function (err) {
        if (status) status.textContent = '加载失败：' + (err && err.message ? err.message : '未知错误');
      });
  }

  function init() {
    var btn = el('reports-load');
    var keyEl = el('reports-key');
    if (!btn || !keyEl) return;
    try {
      var saved = localStorage.getItem(KEY_STORAGE);
      if (saved) keyEl.value = saved;
    } catch (e) {}
    btn.addEventListener('click', load);
    keyEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') load();
    });
    if (keyEl.value) load();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
