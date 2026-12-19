# Cutting Hexo's Build Memory by 30%

Hexo consumes far more memory at build time than Hugo — a real problem on low-spec servers (issues #5522 and #2165). This is not Hexo's hard limit. Below are two changes that cut peak memory by about 30%.

## Environment and benchmark

```
OS:   Windows_NT 10.0.22631 x64
CPU:  13th Gen Intel Core i5-13400F
RAM:  32 GB
Node: 20.13.1
Hexo: 7.3.0 (+ a build from test/latest)
Theme: hexo-theme-landscape
Data: hexo-many-posts
```

Benchmark: `test/benchmark.js`, running `hexo c` then `hexo g` with concurrency 20, under `node --trace-gc` for GC logs. Measured at 1x, 4x and 12x the base post count.

## 1. String concatenation (hexo#5620)

The first mid-build spike traces to `PostRenderEscape.escapeAllSwigTags` in `lib/hexo/post.ts`. Hexo renders Markdown in five steps:

1. Highlight code fences with highlight.js / Prism.js
2. Escape Swig tags and highlighted blocks so Markdown leaves them alone
3. Render Markdown to HTML
4. Run nunjucks for Tag tags
5. Unescape the stored fragments

Step 2 uses a state machine that appends into `output` one character at a time with `output += char`. That is the problem.

V8 stores strings several ways: one-byte for ASCII/Latin1, internalized for constants, `CONS_STRING` for concatenations (a rope), `SLICED_STRING` for substrings (pointer + offset). `+=` produces a `CONS_STRING`: a binary tree whose children are the two halves. Concatenation is O(log n) and shared fragments are not copied, so it looks cheap — but every ConsString costs an extra 32 bytes. At 5,000 characters per post and 4,000 posts, that is 5,000 × 4,000 × 32 B = 640 MB just in rope nodes.

Forcing a flatten (`str[0]`, `Number(str)`, `reg.test(str)`) turns a ConsString back into a flat string, but V8 may optimize the access away, so this is unreliable across Node versions.

The robust fix is a hand-written StringBuilder:

```ts
class StringBuilder {
  private buffer: string[] = [];
  append(str: string) { this.buffer.push(str); }
  toString() { return this.buffer.join(''); }
}
```

Replace `output += xxx` with `sb.append(xxx)`, then flatten once with `toString()`. Slight throughput cost, large memory win.

## 2. File writing (warehouse#277)

The second spike happens at the end of generation, when Hexo dumps the whole warehouse into `db.json` for warm starts. The old `Database.exportAsync` walked every model, deep-cloned each record, called `JSON.stringify` on the whole result, and passed the strings through several functions before writing. Keeping the full JSON string alive defeats V8's escape analysis.

The fix is streaming: clone, serialize and write each record inside one loop iteration, waiting for `drain` when the stream backs up.

```ts
function asyncWriteToStream<T>(stream: Writable, chunk: T): Promise<unknown> | null {
  const waitDrain = !stream.write(chunk);
  return waitDrain ? once(stream, 'drain') : null;
}

async toJSONStream(writeStream: Writable): Promise<void> {
  let p: Promise<unknown> | undefined;
  const { data, schema } = this;
  for (const key of this.dataKeys) {
    const raw = data[key];
    if (!raw) continue;
    const prefix = p === undefined ? '' : ',';
    p = asyncWriteToStream(writeStream,
      `${prefix}${JSON.stringify(schema._exportDatabase(cloneDeep(raw)))}`);
    if (p) await p;
  }
  if (p) await p;
}
```

No giant string is built up front; the cloned object and its JSON stay in one call frame, so escape analysis can reclaim them immediately.

## Result

Both changes together cut Hexo's peak build memory by roughly 30% across the 1x / 4x / 12x test sets, with no change to the generated output.
