---
title: 举报管理
date: 2026-12-16 00:20:00
comments: false
---

<div id="reports-admin">
  <p>输入管理 key 查看站内举报。举报直接写入独立存储（未启用时降级到 Waline），不经评论审核队列。</p>
  <div class="reports-form">
    <input type="password" id="reports-key" placeholder="管理 key" autocomplete="off">
    <button type="button" id="reports-load">查看举报</button>
  </div>
  <p id="reports-status" class="reports-status"></p>
  <div id="reports-result"></div>
</div>

<style>
  #reports-admin { max-width: 820px; margin: 0 auto; }
  #reports-admin .reports-form { display: flex; gap: 10px; margin: 16px 0; }
  #reports-admin .reports-form input { flex: 1; padding: 8px 12px; border: 1px solid var(--anzhiyu-border); border-radius: 6px; background: var(--anzhiyu-secondbg); color: var(--anzhiyu-fontcolor); }
  #reports-admin .reports-form button { padding: 8px 18px; border: none; border-radius: 6px; background: var(--anzhiyu-theme); color: #fff; cursor: pointer; }
  #reports-admin .reports-status { min-height: 1.2em; color: var(--anzhiyu-secondtext); font-size: 14px; }
  #reports-admin .reports-count { font-size: 14px; color: var(--anzhiyu-secondtext); }
  #reports-admin .reports-list { display: grid; gap: 12px; }
  #reports-admin .reports-item { padding: 14px 16px; border: 1px solid var(--anzhiyu-border); border-radius: 10px; background: var(--anzhiyu-card-bg); }
  #reports-admin .reports-meta { font-size: 12px; color: var(--anzhiyu-secondtext); word-break: break-all; }
  #reports-admin .reports-reason { font-size: 16px; font-weight: 700; margin: 6px 0; }
  #reports-admin .reports-target, #reports-admin .reports-detail { font-size: 14px; line-height: 1.6; margin: 4px 0; white-space: pre-wrap; word-break: break-word; }
  #reports-admin .reports-url { font-size: 13px; margin-top: 8px; }
  #reports-admin .reports-empty { text-align: center; color: var(--anzhiyu-secondtext); padding: 24px; }
</style>

<script data-pjax src="/js/reports-admin.js"></script>
