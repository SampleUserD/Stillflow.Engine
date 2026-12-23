import { ForFlags, IfFlags } from '@/stillflow-final-compiler/00-core/hir.core'

export interface HelperManifest {
  readonly for_flags: ReadonlySet<number>
  readonly if_flags: ReadonlySet<number>
}

export function synthesize_helpers_module(manifest: HelperManifest): string {
  const out: string[] = []

  for (const flags of manifest.if_flags) {
    out.push(build_if_helper(flags))
  }

  for (const flags of manifest.for_flags) {
    out.push(build_for_helper(flags))
  }

  return out.join('\n\n')
}

export function build_if_helper(flags: number): string {
  const excl = (flags & IfFlags.IS_EXCLUSIVE) !== 0
  const has_unmount = (flags & IfFlags.HAS_UNMOUNT) !== 0
  const params = excl ? 'st, p, br, d = 0x7fffffff' : 'st, p, bef, br, d = 0x7fffffff'
  const unmount_prop = has_unmount ? `, unmount() { this.u?.unmount?.(); }` : ''

  const init_stmt = excl
    ? `if (!st) st = { a: -1, u: null, br${unmount_prop} };`
    : `if (!st) { const s = document.createComment(''); p.insertBefore(s, bef); st = { a: -1, u: null, br, s${unmount_prop} }; }`

  const clear_old = excl
    ? `st.u?.unmount?.(); p.textContent = '';`
    : `st.u?.unmount?.(); for (let c = st.s.nextSibling; c && c !== bef; ) { const n = c.nextSibling; p.removeChild(c); c = n; }`

  const render_call = excl ? 'b[m][1](p)' : 'b[m][1](p, bef)'

  return `export function __if_${flags}(${params}) {
  ${init_stmt}
  const b = st.br;
  let m = -1;
  for (let i = 0; i < b.length; i++) {
    const c = b[i][0];
    if (c === null || c()) { m = i; break; }
  }
  if (m === st.a) { st.u?.(d); return st; }
  if (st.a !== -1) { ${clear_old} st.u = null; }
  st.a = m;
  if (m !== -1) { st.u = ${render_call}; }
  return st;
}`
}

function build_for_helper(flags: number): string {
  const excl = (flags & ForFlags.IS_EXCLUSIVE) !== 0
  const is_soa = (flags & ForFlags.IS_SOA) !== 0
  const has_unmount = (flags & ForFlags.HAS_UNMOUNT) !== 0
  const has_patch_all = (flags & ForFlags.HAS_PATCH_ALL) !== 0

  const params = excl ? 'drv, p, src, fn, d = 0x7fffffff' : 'drv, p, bef, src, fn, d = 0x7fffffff'
  const bef_arg = excl ? 'null' : 'bef'

  if (is_soa) {
    const clear_code = excl ? `p.textContent = ''; drv.clear();` : `const r = drv.__roots; for (let i = 0; i < r.length; i++) p.removeChild(r[i]); drv.clear();`
    const patch_all_code = has_patch_all ? `drv.patch_all(d, src);` : ''

    return `export function __for_${flags}(${params}) {
  if (!src) return drv;
  const init = !drv;
  if (init) {
    if (src.size === 0) return fn;
    drv = fn;
  }
  const dl = src.flush();
  if (init || dl.replaces) {
    if (!init) { ${clear_code} }
    const len = src.size;
    if (len === 0) return drv;
    const t = len > 1 ? document.createDocumentFragment() : p;
    const tb = t === p ? ${bef_arg} : null;
    src.for_each((it, i) => t.insertBefore(drv.create(it, i), tb));
    if (t !== p) p.insertBefore(t, ${bef_arg});
    ${patch_all_code}
    return drv;
  }
  if (dl.clears) { ${clear_code} }
  const r = drv.__roots;
  if (dl.removes.size > 0) {
    const rm = Array.from(dl.removes).sort((a, b) => b - a);
    for (let k = 0; k < rm.length; k++) { p.removeChild(r[rm[k]]); drv.remove(rm[k]); }
  }
  if (dl.swaps.size > 0) {
    dl.swaps.forEach((j, i) => {
      if (i === j) return;
      const a = r[i], b = r[j], na = a.nextSibling;
      if (na === b) p.insertBefore(b, a);
      else { const nb = b.nextSibling; p.insertBefore(b, na); p.insertBefore(a, nb); }
      drv.swap(i, j);
    });
  }
  for (let k = 0; k < dl.insert_ids.length; k++) {
    const idx = dl.insert_ids[k];
    const ref = r[idx] ?? ${bef_arg};
    p.insertBefore(drv.insert(idx, dl.insert_items[k], dl.insert_keys?.[k] ?? idx), ref);
  }
  for (let k = 0; k < dl.update_ids.length; k++) {
    const key = dl.update_keys[k];
    drv.patch(dl.update_ids[k], key ? (drv.__masks[key] ?? 0x7fffffff) : 0x7fffffff, dl.update_items[k]);
  }
  if (dl.addes > 0) {
    const len = src.size, start = len - dl.addes;
    const t = dl.addes > 1 ? document.createDocumentFragment() : p;
    const tb = t === p ? ${bef_arg} : null;
    for (let i = start; i < len; i++) t.insertBefore(drv.create(src.at(i), i), tb);
    if (t !== p) p.insertBefore(t, ${bef_arg});
  }
  ${patch_all_code}
  return drv;
}`
  }

  // AoS-специализация (без классов-адаптеров и без WeakMap)
  const unmount_loop = has_unmount ? `for (let i = 0; i < drv.u.length; i++) drv.u[i]?.unmount?.();` : ''
  const unmount_one = has_unmount ? `drv.u[idx]?.unmount?.();` : ''
  const clear_aos = excl
    ? `${unmount_loop} p.textContent = ''; drv.m.length = 0; drv.u.length = 0; drv.s = null;`
    : `${unmount_loop} if (drv.s) { for (let c = drv.s; c && c !== bef; ) { const n = c.nextSibling; p.removeChild(c); c = n; } } drv.m.length = 0; drv.u.length = 0; drv.s = null;`
  const patch_all_aos = has_patch_all ? `for (let i = 0; i < drv.u.length; i++) drv.u[i](d, src.at(i), i);` : ''

  const aos_unmount_prop = has_unmount
    ? `, unmount() { for (let i = 0; i < this.u.length; i++) this.u[i]?.unmount?.(); }`
    : String()

  return `export function __for_${flags}(${params}) {
  if (!src) return drv;
  const init = !drv;
  if (init) {
    if (src.size === 0) return { f: fn, m: [], u: [], s: null, k: fn.__masks ?? {}${aos_unmount_prop} };
    drv = { f: fn, m: [], u: [], s: null, k: fn?.__masks ?? {}${aos_unmount_prop} };
  }
  const spawn = (t, b, it, i) => {
    if (!drv.s) { drv.s = document.createComment(''); t.insertBefore(drv.s, b); }
    const mk = document.createComment('');
    t.insertBefore(mk, b);
    return { mk, up: drv.f(t, mk, it, i) };
  };
  const dl = src.flush();
  if (init || dl.replaces) {
    if (!init) { ${clear_aos} }
    const len = src.size;
    if (len === 0) return drv;
    const t = len > 1 ? document.createDocumentFragment() : p;
    const tb = t === p ? ${bef_arg} : null;
    src.for_each((it, i) => { const r = spawn(t, tb, it, i); drv.m[i] = r.mk; drv.u[i] = r.up; });
    if (t !== p) p.insertBefore(t, ${bef_arg});
    ${patch_all_aos}
    return drv;
  }
  if (dl.clears) { ${clear_aos} }
  if (dl.removes.size > 0) {
    const rm = Array.from(dl.removes).sort((a, b) => b - a);
    for (let k = 0; k < rm.length; k++) {
      const idx = rm[k], mk = drv.m[idx];
      if (!mk) continue;
      ${unmount_one}
      let c = (idx === 0 ? drv.s : drv.m[idx - 1]).nextSibling;
      while (c) { const n = c.nextSibling, end = c === mk; p.removeChild(c); if (end) break; c = n; }
      drv.m.splice(idx, 1); drv.u.splice(idx, 1);
    }
  }
  for (let k = 0; k < dl.insert_ids.length; k++) {
    const idx = dl.insert_ids[k];
    const b = idx < drv.m.length ? (idx === 0 ? drv.s : drv.m[idx - 1]).nextSibling : ${bef_arg};
    const r = spawn(p, b, dl.insert_items[k], idx);
    drv.m.splice(idx, 0, r.mk); drv.u.splice(idx, 0, r.up);
  }
  for (let k = 0; k < dl.update_ids.length; k++) {
    const idx = dl.update_ids[k], key = dl.update_keys[k];
    drv.u[idx]?.(key ? (drv.k[key] ?? 0x7fffffff) : 0x7fffffff, dl.update_items[k], idx);
  }
  if (dl.addes > 0) {
    const len = src.size, start = len - dl.addes;
    const t = dl.addes > 1 ? document.createDocumentFragment() : p;
    const tb = t === p ? ${bef_arg} : null;
    for (let i = start; i < len; i++) { const r = spawn(t, tb, src.at(i), i); drv.m.push(r.mk); drv.u.push(r.up); }
    if (t !== p) p.insertBefore(t, ${bef_arg});
  }
  ${patch_all_aos}
  return drv;
}`
}
