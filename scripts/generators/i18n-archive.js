'use strict';

/**
 * 归档生成器（接替 hexo-generator-archive），按语言分组。
 * 默认语言沿用原路径；其它语言前缀 /<lang>/（如 /en/archives/、/en/archives/2026/）。
 * 只有该语言有文章时才生成对应归档页。
 */
const pagination = require('hexo-pagination');
const { getI18nConfig, postsOfLang, prefixOf } = require('../lib/i18n');

const fmtNum = (num) => num.toString().padStart(2, '0');

hexo.extend.generator.register('archive', function (locals) {
  const config = this.config;
  const cfg = getI18nConfig(config);
  const ag = config.archive_generator || {};
  if (ag.enabled === false) return [];

  const perPage = ag.per_page != null ? ag.per_page : config.per_page;
  const orderBy = ag.order_by || '-date';
  const paginationDir = config.pagination_dir || 'page';
  const archiveDirRaw = String(config.archive_dir || 'archives');
  const archiveDir = archiveDirRaw.endsWith('/') ? archiveDirRaw : archiveDirRaw + '/';
  const langs = cfg.enabled && cfg.postEnabled ? cfg.languages : [cfg.defaultLang];
  const { Query } = this.model('Post');
  const result = [];

  for (const lang of langs) {
    const arr = cfg.enabled ? postsOfLang(locals.posts, lang, cfg) : locals.posts.toArray();
    if (!arr.length) continue;

    const allPosts = new Query(arr);
    allPosts.sort(orderBy);
    const prefix = prefixOf(lang, cfg);
    const langData = lang === cfg.defaultLang ? {} : { lang };

    function generate(path, posts, options = {}) {
      result.push(
        ...pagination(prefix + path, posts, {
          perPage,
          layout: ['archive', 'index'],
          format: paginationDir + '/%d/',
          data: Object.assign({ archive: true }, options, langData),
        })
      );
    }

    generate(archiveDir, allPosts);
    if (!ag.yearly) continue;

    const byYear = {};
    allPosts.forEach((post) => {
      const year = post.date.year();
      const month = post.date.month() + 1;
      if (!byYear[year]) byYear[year] = Array.from({ length: 13 }, () => []);
      byYear[year][0].push(post);
      byYear[year][month].push(post);
      if (ag.daily) {
        const day = post.date.date();
        if (!byYear[year][month].day) byYear[year][month].day = {};
        (byYear[year][month].day[day] || (byYear[year][month].day[day] = [])).push(post);
      }
    });

    for (const yearKey of Object.keys(byYear)) {
      const year = +yearKey;
      const data = byYear[year];
      if (!data[0].length) continue;
      generate(archiveDir + year + '/', new Query(data[0]), { year });

      if (!ag.monthly && !ag.daily) continue;
      for (let month = 1; month <= 12; month++) {
        const monthData = data[month];
        if (!monthData.length) continue;
        if (ag.monthly) {
          generate(archiveDir + year + '/' + fmtNum(month) + '/', new Query(monthData), { year, month });
        }
        if (ag.daily && monthData.day) {
          for (const dayKey of Object.keys(monthData.day)) {
            const day = +dayKey;
            generate(
              archiveDir + year + '/' + fmtNum(month) + '/' + fmtNum(day) + '/',
              new Query(monthData.day[dayKey]),
              { year, month, day }
            );
          }
        }
      }
    }
  }
  return result;
});
