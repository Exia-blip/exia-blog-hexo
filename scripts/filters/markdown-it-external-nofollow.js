/* global hexo */

'use strict';

/**
 * 正文里的站外链接补 rel="noopener noreferrer nofollow"。
 *
 * Hexo 的 external_link 只负责加 target="_blank"，不加 rel；主题给友链卡片、
 * 页脚徽标都加了 nofollow，唯独 markdown 正文里的裸链接漏着。这类链接最容易
 * 被当成「你在给对方投票」，尤其是引用官方文档、工具站的时候。
 *
 * 挂在 markdown-it:renderer 上，改的是渲染期规则，不碰主题模板；站内的
 * /posts/... 和同域绝对地址一律跳过（它们不是外链，不该被 nofollow）。
 */
const SITE_HOST = (() => {
  try {
    return new URL(hexo.config.url || 'https://hexnote.cv').hostname;
  } catch {
    return 'hexnote.cv';
  }
})();

function isExternal(href) {
  if (!href || /^(#|mailto:|tel:|javascript:)/i.test(href)) return false;
  try {
    return new URL(href, 'https://' + SITE_HOST).hostname !== SITE_HOST;
  } catch {
    return false;
  }
}

hexo.extend.filter.register('markdown-it:renderer', (parser) => {
  const original = parser.renderer.rules.link_open;
  parser.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const href = token.attrGet('href') || '';
    if (isExternal(href)) {
      const rel = token.attrGet('rel') || '';
      const parts = new Set(rel.toLowerCase().split(/\s+/).filter(Boolean));
      for (const v of ['noopener', 'noreferrer', 'nofollow']) parts.add(v);
      token.attrSet('rel', [...parts].join(' '));
    }
    return original ? original(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options);
  };
});
