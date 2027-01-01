/* global hexo */

'use strict';

/**
 * exit 阶段重建 SW 预缓存清单（详见 scripts/lib/sw-manifest.js 头注释）。
 *
 * 本监听器是兜底：保证即使某个 exit 钩子提前 return，清单也会至少被重建
 * 一次。真正的完整性由 a-css-split / a-site-init-extract 收尾处的显式调用
 * 保证——exit 监听器注册顺序跨平台不可靠，不能依赖本钩子恰好最后执行。
 */
const { rebuildSwPrecache } = require('../lib/sw-manifest');

hexo.on('exit', () => {
  try {
    rebuildSwPrecache(hexo);
  } catch (err) {
    hexo.log.error(err && err.message ? err.message : String(err));
    throw err;
  }
});
