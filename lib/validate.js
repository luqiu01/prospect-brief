// Tiny schema checker (no dependencies) for request bodies and LLM JSON.
// shape(schema, value) -> {value, errors}. Unknown keys are dropped, strings trimmed and capped,
// enums enforced, arrays capped. Required fields that are missing are errors.
//
// Schema forms:
//   S.str({max, enum, def, required, nullable})   S.num({min, max, int, def, nullable})
//   S.bool({def})   S.arr(itemSchema, {max})   S.obj({key: schema}, {required: [...]})

export const S = {
  str: (o = {}) => ({ t: "str", ...o }),
  num: (o = {}) => ({ t: "num", ...o }),
  bool: (o = {}) => ({ t: "bool", ...o }),
  arr: (items, o = {}) => ({ t: "arr", items, ...o }),
  obj: (props, o = {}) => ({ t: "obj", props, ...o }),
};

function walk(s, v, path, errs) {
  const missing = v === undefined || v === null || v === "";
  if (missing) {
    if (s.def !== undefined) return typeof s.def === "function" ? s.def() : s.def;
    if (s.required) errs.push(`${path || "value"} is required`);
    if (s.nullable || s.t === "str" || s.t === "num") return s.t === "arr" ? [] : null;
    return s.t === "arr" ? [] : s.t === "obj" ? walk(s, {}, path, errs) : s.t === "bool" ? false : null;
  }
  switch (s.t) {
    case "str": {
      if (typeof v === "object") { errs.push(`${path} must be text`); return null; }
      let x = String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f​-‏‪-‮⁦-⁩﻿]/g, "").trim();
      if (s.max && x.length > s.max) x = x.slice(0, s.max);
      if (s.enum && !s.enum.includes(x)) {
        const hit = s.enum.find((e) => e.toLowerCase() === x.toLowerCase());
        if (hit) return hit;
        if (s.fallback !== undefined) return s.fallback;
        errs.push(`${path} must be one of ${s.enum.join(", ")}`);
        return null;
      }
      return x;
    }
    case "num": {
      const n = Number(v);
      if (!Number.isFinite(n)) { if (s.required) errs.push(`${path} must be a number`); return s.def ?? null; }
      let x = s.int ? Math.round(n) : n;
      if (s.min !== undefined) x = Math.max(s.min, x);
      if (s.max !== undefined) x = Math.min(s.max, x);
      return x;
    }
    case "bool": return v === true || v === "true" || v === 1;
    case "arr": {
      const a = Array.isArray(v) ? v : [v];
      return a.slice(0, s.max || 100).map((x, i) => walk(s.items, x, `${path}[${i}]`, errs)).filter((x) => x !== null && x !== "");
    }
    case "obj": {
      if (typeof v !== "object" || Array.isArray(v)) { errs.push(`${path || "value"} must be an object`); return {}; }
      const out = {};
      for (const [k, ks] of Object.entries(s.props)) out[k] = walk(Object.assign({}, ks, (s.required || []).includes(k) ? { required: true } : {}), v[k], path ? `${path}.${k}` : k, errs);
      return out;
    }
    default: return null;
  }
}

export function shape(schema, value) {
  const errors = [];
  const out = walk(schema, value, "", errors);
  return { value: out, errors };
}
