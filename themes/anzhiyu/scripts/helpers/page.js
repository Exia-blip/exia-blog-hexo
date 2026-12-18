/**
 * AnZhiYu
 * @example
 *  page_description()
 *  cloudTags(source, minfontsize, maxfontsize, limit)
 */

"use strict";

const { stripHTML, escapeHTML, prettyUrls } = require("hexo-util");
const crypto = require("crypto");

// 插件生成的页面没有 front-matter 可写，生成器一抓正文就把导航、页码和番剧简介拼成
// 一段乱码式 description。这类页面按路径写死固定文案。
const FIXED_DESCRIPTIONS = {
  'bangumis/index.html': '追番列表：想看、在看、已看三组静态快照，共 421 部番剧；数据每周离线更新，页面加载不请求 B 站接口。',
  'en/bangumis/index.html': 'Anime list: static snapshots of wish, watching and watched, with 421 titles. Data is refreshed offline each week; the page makes no live Bilibili API calls.',
};

hexo.extend.helper.register('page_description', function () {
  const { config, page } = this

  const fixedKey = (page.path || this.path || '').replace(/^\//, '');
  if (FIXED_DESCRIPTIONS[fixedKey]) return FIXED_DESCRIPTIONS[fixedKey];

  // 列表页（首页分页 / 归档 / 标签 / 分类）带 paginator 字段但没有 description，
  // 主题原本回落到 config.description → 几十个页面在搜索结果里是同一句。
  if (page.current && page.total) {
    const pageLang = typeof this.i18n_lang === 'function' ? this.i18n_lang() : config.language
    const isOther = pageLang !== config.language
    const taxName = (n) => (typeof this.i18n_taxonomy_name === 'function' ? this.i18n_taxonomy_name(n) : n)
    let scope
    if (isOther) {
      if (page.tag) scope = `Tag "${taxName(page.tag)}"`
      else if (page.category) scope = `Category "${taxName(page.category)}"`
      else if (page.month) scope = `Archive ${page.year}-${String(page.month).padStart(2, '0')}`
      else if (page.year) scope = `Archive ${page.year}`
      else if (this.is_home && this.is_home()) scope = 'Home'
      else scope = 'All posts'
      const where = page.total > 1 ? `page ${page.current} of ${page.total}` : 'all posts'
      const siteName = typeof this.i18n_site_title === 'function' ? this.i18n_site_title() : config.title
      return `${siteName} · ${scope}, ${where}: tech notes, tinkering logs and postmortems.`
    }
    if (page.tag) scope = `标签「${page.tag}」`
    else if (page.category) scope = `分类「${page.category}」`
    else if (page.month) scope = `${page.year} 年 ${page.month} 月归档`
    else if (page.year) scope = `${page.year} 年归档`
    else if (this.is_home && this.is_home()) scope = '首页'
    else scope = '文章列表'
    const where = page.total > 1 ? `第 ${page.current} 页，共 ${page.total} 页` : '全部文章'
    return `${config.title} · ${scope}${where}：技术笔记、折腾记录和踩坑复盘。`
  }

  let description = page.description || page.content || page.title || config.description

  if (description) {
    // 不要在 helper 里预先 escapeHTML：调用方（Open_Graph.pug）用的是 content=xxx，
    // Pug 会自动做一次 HTML 属性转义，对 & < > " ' 已经足够。
    // hexo-util 的 escapeHTML 额外把 / 转成 &#x2F;、= 转成 &#x3D;，
    // 经过 Pug 二次转义就变成 &amp;#x2F;，浏览器里显示成字面实体
    // （-moz-/-ms-/-o-、/posts/xxx/、text/html 这类技术写法全被破坏）。
    // 追番页把整段主题 CSS 内联进 content，不清掉会被 stripHTML 当成正文描述。
    description = String(description).replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    description = stripHTML(description).substring(0, 150)
      .trim()
      .replace(/\n/g, ' ')
    return description
  }
})

hexo.extend.helper.register("get_page_fill_description", function () {
  const { config, page } = this;
  // 非默认语言页：原文没有中文标题可拼，直接取描述纯文本（否则全被汉字过滤洗成空串）
  const pageLang = typeof this.i18n_lang === 'function' ? this.i18n_lang() : config.language;
  if (pageLang && pageLang !== config.language) {
    const src = page.description || page.content || config.description || '';
    return stripHTML(String(src).replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')).replace(/\s+/g, ' ').trim().slice(0, 150);
  }
  let description = page.content || page.description || page.title || config.description;

  if (description) {
    // 使用正则表达式匹配 h1-h6 标签中的文本内容
    const regex = /<h[1-6][^>]*>(.*?)<\/h[1-6]>/g;
    const headings = [];
    let match;
    while ((match = regex.exec(description))) {
      headings.push(match[0]);
    }

    const contents = headings.map(heading => {
      // 去掉 a 标签及其内容
      const text = heading.replace(/<a[^>]*>.*?<\/a>/g, "");
      // 去除特殊符号 &,:,; 等
      return text.replace(/<\/?[^>]+>|&|:|;|quot;|，|,|“|”|"|'|#/g, "");
    });

    // 排除 div.post-ai-description 元素中的内容
    const excludedDivRegex = /<div[^>]*class="?post-ai-description"?.*?>[\s\S]*?<\/div>/gi;
    description = description.replace(excludedDivRegex, "");

    description = escapeHTML(stripHTML(description).trim())
      .replace(/\n/g, " ")
      .replace(/[^\u4e00-\u9fa5]/gi, "");

    return contents.join(", ") + description;
  }
});

hexo.extend.helper.register("cloudTags", function (options = {}) {
  const env = this;
  let source = options.source;
  const minfontsize = options.minfontsize;
  const maxfontsize = options.maxfontsize;
  const limit = options.limit;
  const unit = options.unit || "px";
  const colorful = options.color || false;
  const highlightTags = options.highlightTags || [];

  let result = "";
  if (limit > 0) {
    source = source.limit(limit);
  }

  const sizes = [];
  source.sort("length").forEach(tag => {
    const { length } = tag;
    if (sizes.includes(length)) return;
    sizes.push(length);
  });

  const length = sizes.length - 1;
  source.sort("name").forEach(tag => {
    const ratio = length ? sizes.indexOf(tag.length) / length : 0;
    const size = minfontsize + (maxfontsize - minfontsize) * ratio;
    let style = `font-size: ${parseFloat(size.toFixed(2))}${unit};`;
    if (colorful) {
      const color =
        "rgb(" +
        Math.floor(Math.random() * 201) +
        ", " +
        Math.floor(Math.random() * 201) +
        ", " +
        Math.floor(Math.random() * 201) +
        ")"; // 0,0,0 -> 200,200,200
      style += ` color: ${color};`;
    }

    const matchingTag = highlightTags.find(highlightTag => highlightTag === tag.name);
    if (matchingTag) {
      style += ` font-weight: 500; color: var(--anzhiyu-lighttext)`;
    }
    result += `<a href="${env.url_for(tag.path)}" style="${style}">${tag.name}<sup>${tag.length}</sup></a>`;
  });
  return result;
});

hexo.extend.helper.register("urlNoIndex", function (url = null) {
  return prettyUrls(url || this.url, { trailing_index: false, trailing_html: true });
});

hexo.extend.helper.register("md5", function (path) {
  return crypto
    .createHash("md5")
    .update(decodeURI(this.url_for(path)))
    .digest("hex");
});

hexo.extend.helper.register('injectHtml', function (data) {
  if (!data) return ''
  return data.join('')
})

hexo.extend.helper.register("findArchivesTitle", function (page, menu, date) {
  if (page.year) {
    const dateStr = page.month ? `${page.year}-${page.month}` : `${page.year}`;
    const date_format = page.month ? hexo.theme.config.aside.card_archives.format : "YYYY";
    return date(dateStr, date_format);
  }

  const defaultTitle = this._p("page.archives");
  if (!menu) return defaultTitle;

  const loop = m => {
    for (const key in m) {
      if (typeof m[key] === "object") {
        loop(m[key]);
      }

      if (/\/archives\//.test(m[key])) {
        return key;
      }
    }
  };

  return loop(menu) || defaultTitle;
});

hexo.extend.helper.register('isImgOrUrl', function (path) {
  const imgTestReg = /\.(png|jpe?g|gif|svg|webp)(\?.*)?$/i
  return path.indexOf('//') !== -1 || imgTestReg.test(path)
})