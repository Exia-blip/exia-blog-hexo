/**
 * AnZhiYu
 * for aside categories
 */

'use strict'

const path = require('path')

hexo.extend.helper.register('aside_categories', function (categories, options) {
  if (!options && (!categories || !Object.prototype.hasOwnProperty.call(categories, 'length'))
  ) {
    options = categories
    categories = this.site.categories
  }

  if (!categories || !categories.length) return ''
  options = options || {}
  const { config } = this
  const i18nLib = require(path.join(hexo.base_dir, 'scripts/lib/i18n'))
  const i18nCfg = i18nLib.getI18nConfig(config)
  const lang = typeof this.i18n_lang === 'function' ? this.i18n_lang() : i18nCfg.defaultLang
  const isOther = i18nLib.isOtherLang(lang, i18nCfg)

  // 当前语言下每个分类的文章数（英文只数英文文章）
  let counts = null
  if (i18nCfg.enabled && i18nCfg.postEnabled) {
    counts = new Map()
    for (const p of i18nLib.postsOfLang(this.site.posts, lang, i18nCfg)) {
      for (const c of i18nLib.toArray(p.categories)) {
        const n = c && (c.name || c)
        if (n) counts.set(n, (counts.get(n) || 0) + 1)
      }
    }
  }
  const view = (cat) => {
    const length = counts ? counts.get(cat.name) || 0 : cat.length
    return {
      raw: cat,
      length,
      name: i18nLib.taxonomyLabel(cat.name, lang, i18nCfg),
      path: (isOther ? lang + '/' : '') + String(cat.path || '').replace(/^\/+/, ''),
    }
  }

  const showCount = Object.prototype.hasOwnProperty.call(options, 'show_count')
    ? options.show_count
    : true
  const depth = options.depth ? parseInt(options.depth, 10) : 0
  const orderby = options.orderby || 'name'
  const order = options.order || 1
  const allViews = typeof categories.toArray === 'function' ? categories.toArray() : Array.from(categories)
  const visibleTotal = allViews.filter((c) => (counts ? counts.get(c.name) || 0 : c.length) > 0).length
  const limit = options.limit === 0 ? categories.length : options.limit || categories.length
  const isExpand = options.expand !== 'none'
  const expandClass = isExpand && options.expand === true ? 'expand' : ''
  const buttonLabel = this._p('aside.more_button')
  const catDirClean = String(config.category_dir || 'categories').replace(/^\/+|\/+$/g, '')
  const categoryMoreUrl = this.url_for((isOther ? lang + '/' : '') + catDirClean + '/')
  const prepareQuery = (parent) => {
    const query = {}
    if (parent) { query.parent = parent } else { query.parent = { $exists: false } }
    const found = categories.find(query).sort(orderby, order)
    const arr = found && typeof found.toArray === 'function' ? found.toArray() : Array.from(found || [])
    return arr.map(view).filter((cat) => cat.length > 0)
  }
  let expandBtn = ''

  const hierarchicalList = (t, level, parent, topparent = true) => {
    let result = ''
    const isTopParent = topparent
    if (t > 0) {
      prepareQuery(parent).forEach((cat) => {
        if (t > 0) {
          t = t - 1
          let child
          if (!depth || level + 1 < depth) {
            const childList = hierarchicalList(t, level + 1, cat.raw._id, false)
            child = childList[0]
            t = childList[1]
          }

          const parentClass = isExpand && isTopParent && child ? 'parent' : ''

          result += `<li class="card-category-list-item ${parentClass}">`

          result += `<a class="card-category-list-link" href="${this.url_for(cat.path)}">`

          result += `<span class="card-category-list-name">${cat.name}</span>`

          if (showCount) {
            result += `<span class="card-category-list-count">${cat.length}</span>`
          }

          if (isExpand && isTopParent && child) {
            expandBtn = ' expandBtn'
            result += `<i class="anzhiyufont anzhiyu-icon-caret-left ${expandClass}"></i>`
          }

          result += '</a>'

          if (child) {
            result += `<ul class="card-category-list child">${child}</ul>`
          }

          result += '</li>'
        }
      })
    }

    return [result, t]
  }

  const list = hierarchicalList(limit, 0)

  const moreButton = function () {
    if (visibleTotal <= limit) return ''
    const moreHtml = `<a class="card-more-btn" href="${categoryMoreUrl}" title="${buttonLabel}">
    <i class="anzhiyufont anzhiyu-icon-angle-right"></i></a>`

    return moreHtml
  }

  return `<div class="item-headline">
            <i class="anzhiyufont anzhiyu-icon-folder-open"></i>
            <span>${this._p('aside.card_categories')}</span>
            ${moreButton()}
            </div>
            <ul class="card-category-list${expandBtn}" id="aside-cat-list">
            ${list[0]}
            </ul>`
})
