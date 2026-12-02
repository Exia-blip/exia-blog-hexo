/**
 * 追番页分页依赖客户端 pug 编译模板，hexo-bilibili-bangumi 把
 * https://pugjs.org/js/pug.js 硬编码在模板里。国内访问 pugjs.org 时常
 * 超时，一旦加载失败，分页脚本里的 waitForPug 会无限轮询，页面永远
 * 停在前 10 条。
 *
 * 这里在渲染完成后把外链替换成本地 /js/pug.js（source/js/pug.js，
 * 913KB，由 Cloudflare 边缘自动 gzip/brotli 压到 150KB 左右）。
 * 只处理含该外链的页面，其他页面不受影响。
 */
hexo.extend.filter.register('after_render:html', function (str) {
  if (!str || !str.includes('pugjs.org/js/pug.js')) return str;
  const root = (this.config.root || '/').replace(/\/?$/, '/');
  return str.replace(/https:\/\/pugjs\.org\/js\/pug\.js/g, `${root}js/pug.js`);
});
