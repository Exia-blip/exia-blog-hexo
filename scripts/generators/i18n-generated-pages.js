'use strict';

/**
 * 插件直接 route.set 出来的页面没有 front-matter，i18n-page 生成器碰不到。
 * 这里给 /bangumis/ 与 /comments/ 各补一份英文路由：
 * - 追番：复用插件生成器本身，只把 config.language 临时换成 en（插件自带 en 语言包），
 *   title / quote / path 换成英文版；用 Object.create 造一个上下文副本，不动全局 config。
 * - 留言板：用插件的 pug 模板重新渲染英文文案。
 */
const path = require('path');
const pug = require('pug');

function enabled(hexo) {
  const cfg = hexo.config.i18n || {};
  const langs = Array.isArray(cfg.languages) ? cfg.languages : [];
  return Boolean(cfg.enable) && langs.length >= 2 && langs[0] === hexo.config.language &&
    Array.isArray(cfg.type) && cfg.type.includes('page');
}

hexo.extend.generator.register('i18n-generated-pages', async function (locals) {
  if (!enabled(this)) return [];
  const cfg = this.config.i18n || {};
  const lang = cfg.languages[1];
  if (lang !== 'en') return [];
  const out = [];

  // ---- /en/bangumis/ ----
  if (this.config.bangumi && this.config.bangumi.enable) {
    try {
      const gen = require('hexo-bilibili-bangumi/lib/bangumi-generator');
      const ctx = Object.create(this);
      ctx.config = {
        ...this.config,
        language: lang,
        bangumi: {
          ...this.config.bangumi,
          path: `${lang}/bangumis/index.html`,
          title: 'Anime list',
          quote: 'Half of it is late nights, half of it is procrastination',
        },
      };
      const route = await gen.call(ctx, locals, 'bangumi');
      if (route) {
        route.data.lang = lang;
        route.data.path = `${lang}/bangumis/index.html`;
        route.data.canonical_path = 'bangumis/index.html';
        out.push(route);
      }
    } catch (e) {
      hexo.log.warn('[i18n] bangumis 英文页生成失败：%s', e.message);
    }
  }

  // ---- /en/comments/ ----
  const envelope = this.config.envelope_comment;
  if (envelope && envelope.enable) {
    const urlFor = this.extend.helper.get('url_for').bind(this);
    const asset = (p, fallback) => (p && urlFor(p)) || fallback;
    let content = pug.renderFile(path.join(hexo.base_dir, 'node_modules/hexo-butterfly-envelope/lib/html.pug'), {
      author: this.config.author,
      cover: asset(envelope.custom_pic && envelope.custom_pic.cover),
      line: asset(envelope.custom_pic && envelope.custom_pic.line),
      beforeimg: asset(envelope.custom_pic && envelope.custom_pic.beforeimg),
      afterimg: asset(envelope.custom_pic && envelope.custom_pic.afterimg),
      message: [
        'Got a question?',
        'Something on your mind?',
        'Complaints are welcome too',
        'Even if it is just about what to eat — tell me here',
      ],
      bottom: 'The automated secretary is at your service.',
      height: envelope.height || '1050px',
    });
    // 插件模板把这个标题写死成中文，英文路由里换掉
    content = content.replace(`来自${this.config.author}的留言:`, `A note from ${this.config.author}:`);
    out.push({
      path: `${lang}/comments/index.html`,
      data: {
        title: 'Guestbook',
        comments: true,
        top_img: false,
        type: 'envelope',
        lang,
        path: `${lang}/comments/index.html`,
        canonical_path: 'comments/index.html',
        content,
      },
      layout: ['page', 'post'],
    });
  }

  return out;
});
