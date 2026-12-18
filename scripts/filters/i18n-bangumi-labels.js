'use strict';

/**
 * /en/bangumis/ 的元数据显示的是 B 站快照里的中文字段（类型/地区/集数/播放量单位），
 * 追番插件的 en 语言包只翻了栏目名。这里只替换元数据和模板里的固定文案；
 * 简介已在生成阶段换成 source/en/bangumis.json 的英译版（首屏 + 客户端分页）。
 * 番剧标题是外部作品专名，保留原名。
 */
const TOKENS = {
  '番剧': 'Anime',
  '国创': 'Chinese animation',
  '日本': 'Japan',
  '中国大陆': 'Mainland China',
  '中国台湾': 'Taiwan, China',
  '美国': 'United States',
  '未完结': 'Ongoing',
  '追番进度': 'Watch progress',
  '追剧进度': 'Watch progress',
};

function compact(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return n;
  if (v >= 1e8) return +(v / 1e8).toFixed(2) + 'B';
  if (v >= 1e4) return +(v / 1e4).toFixed(2) + 'M';
  return String(v);
}

hexo.extend.filter.register('after_render:html', function (str) {
  if (!str || !/<html[^>]*\blang=["']en["']/.test(str)) return str;
  if (!/bangumi-(?:container|picture|tabs)/.test(str)) return str;
  let out = str;
  for (const [zh, en] of Object.entries(TOKENS)) out = out.split(zh).join(en);
  out = out.replace(/(\d+(?:\.\d+)?)\s*亿/g, (_, n) => compact(Number(n) * 1e8));
  out = out.replace(/(\d+(?:\.\d+)?)\s*万/g, (_, n) => compact(Number(n) * 1e4));
  out = out.replace(/全(\d+)话/g, '$1 episodes');
  return out;
}, 25);
