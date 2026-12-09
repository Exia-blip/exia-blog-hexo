/**
 * 闸门自检工具：给「通过」这个词加上可验证的含义。
 *
 * 背景
 *   一个闸门最坏的形态不是报错，是**永远不报错**。它有三种静默坏法：
 *     1) 扫了 0 个文件 —— 路径改了、产物没生成、globbing 写错
 *     2) 判据失效 —— 正则永远匹配不上、比对双方一起错、API 被静默忽略
 *     3) 只检查了自己关心的那部分 —— 剩下 90% 的产物从来没进过视野
 *   三种都会让闸门打印「通过」，而「通过」这个输出本身没有信息量，
 *   除非你能同时证明它有不通过的路径。
 *
 * 所以这里只提供两件事：
 *   selftest()  —— 喂已知该命中的样本，命中才算判据活着
 *   scanAssert() —— 断言扫描量，0 个文件直接判死，不许静默通过
 *
 * 一条硬规则：自检不过 = 闸门不过（exit 1）。
 * 自检如果只打印警告，就等于给自己留了一个"永远绿"的后门。
 */

'use strict';

let selftestFailed = 0;

/**
 * @param {string} gate  闸门名，用于日志前缀
 * @param {Array<[string, () => boolean]>} cases  每条 [描述, 返回 true 表示该条通过]
 */
function selftest(gate, cases) {
  // 用例被删空 = 自检失效。这是最省事的「让闸门重新变绿」的办法，
  // 所以它必须自己也是失败条件。
  if (!Array.isArray(cases) || cases.length === 0) {
    console.error(`[${gate}] 自检用例为空，闸门不可信，拒绝发布`);
    process.exit(1);
  }

  const results = [];
  for (const [name, fn] of cases) {
    let ok = false;
    let detail = '';
    try {
      ok = fn() === true;
    } catch (e) {
      ok = false;
      detail = `（抛异常：${e.message}）`;
    }
    results.push({ name, ok, detail });
    if (!ok) selftestFailed++;
  }

  const pass = results.filter((r) => r.ok).length;
  if (pass === results.length) {
    console.log(`[${gate}] 自检 ${pass}/${results.length} 通过`);
    return;
  }

  console.error(`[${gate}] 自检 ${pass}/${results.length}，有用例没通过 —— 判据本身坏了，闸门结论不可信：`);
  for (const r of results.filter((x) => !x.ok)) console.error(`  ✗ ${r.name}${r.detail}`);
  console.error(`[${gate}] 拒绝发布（自检失败视为闸门失败）`);
  process.exit(1);
}

/**
 * 扫描量断言：扫到的数量低于下限直接判死。
 *
 * 下限用「产物实际存在的数量」作为参照，不用写死的常数 —— 常数会随文章数
 * 增长而失效，然后有人把它改小，闸门就变松了。这里的原则是：
 * 扫到的数量必须和产物目录里**数得出来的**数量对得上。
 *
 * @param {string} gate
 * @param {string} label
 * @param {number} actual
 * @param {number} expected
 */
function scanAssert(gate, label, actual, expected) {
  if (expected <= 0) {
    console.error(`[${gate}] ${label}：参照数量为 0，无法判断（产物没生成？）`);
    process.exit(1);
  }
  if (actual < expected) {
    console.error(`[${gate}] ${label}：只扫到 ${actual} 个，产物里有 ${expected} 个 —— 有文件没进视野，结论不成立`);
    process.exit(1);
  }
}

/** 供闸门在最后统一收口：自检失败过就绝不允许 exit 0 */
function seal(gate, ok, passMsg) {
  if (selftestFailed > 0) {
    console.error(`[${gate}] 自检失败过，闸门结论无效`);
    process.exit(1);
  }
  if (!ok) return;
  console.log(passMsg);
}

module.exports = { selftest, scanAssert, seal };
