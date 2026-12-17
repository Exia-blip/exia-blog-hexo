/**
 * 从 source/_data/revisions.yml 读「结论变更台账」，按当前文章的 slug 数出修订次数。
 *
 * 为什么要有可见标记：台账不进构建流程就会腐烂——写进 yml 里没人看，半年后
 * 既没人维护也没人知道。把「本文修订 N 次」放到文章页上，读者能看见、作者每次
 * 改结论会想起来记一笔，台账才真的活着。
 *
 * 计数口径：按条目数（一次结论更正算一次），不是按 status。status 是收敛状态，
 * 不代表「改过没改过」。同一篇多次更正就显示多次。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const YAML = require('js-yaml');

hexo.extend.helper.register('revisionCount', function () {
  const page = this.page;
  if (!page || !page.source) return 0;
  const file = path.join(hexo.source_dir, '_data', 'revisions.yml');
  if (!fs.existsSync(file)) return 0;
  let data;
  try {
    data = YAML.load(fs.readFileSync(file, 'utf8')) || {};
  } catch {
    return 0;
  }
  const entries = Array.isArray(data.entries) ? data.entries : [];
  const slug = page.source.replace(/^_posts\//, '').replace(/\.md$/i, '');
  return entries.filter((e) => e && e.post === slug).length;
});
