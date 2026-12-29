/**
 * Exact TypeScript port of daosub/cleaning/ (ad_patterns.py, ad_model.py, pipeline.py).
 */
import type { Cue, OcrSample, SamplesData } from "@/lib/types";
import { buildCues, CJK_RE, mergeNeighbours, sequenceRatio } from "./cues";

export const AD_PATTERNS: string[] = [
  "(?:投注|官方|官网|网址)\\s*[:：]?\\s*\\S*?\\.(?:com|net|cn|cc|vip|top|xyz)\\S*",
  "[A-Za-z0-9-]*\\d{3,}[A-Za-z0-9-]*\\.(?:com|net|cn|cc|vip|top|xyz)\\b[A-Za-z0-9/._-]*",
  "彩票棋牌百家乐",
  "篮球足球世界杯",
  "合法合规博彩平台",
  "值得信赖姚记娱乐",
  "(?:本?内容?由?\\s*)?[AＡ][IlＩ1|]\\s*生成[，,。.、\\s]*(?:内容)?[，,。.、\\s]*(?:纯属虚[构拟]|仅供娱乐)?[，,。.、\\s]*(?:请?勿当真|切勿当真|请?不要当真)?[，,。.、\\s]*",
  "纯属虚[构拟][，,。.、\\s]*(?:请?勿当真|切勿当真|请?不要当真)?[，,。.、\\s]*",
];

export const DOMAIN_RE = /[A-Za-z0-9-]*\d{3,}[A-Za-z0-9-]*\.(?:com|net|cn|cc|vip|top|xyz)\b/g;
export const AD_WORDS_RE =
  /博彩|百家乐|彩票|棋牌|投注|下注|赢家之路|赞助播出|姚记|直营|电竞|小赌怡情|提现|注册即送|立即注册/;
export const SUSPECT_RE =
  /\.(?:com|net|cn|cc|vip|top|xyz)\b|www\.|博彩|彩票|百家乐|棋牌|公众号|微信|订阅/;

function buildAdRegex(extra: string[] = []): RegExp {
  const validExtra: string[] = [];
  for (const p of extra) {
    if (!p.trim()) continue;
    try {
      new RegExp(p);
      validExtra.push(p);
    } catch {
      // Ignore malformed user regex rather than crashing cleaning
    }
  }
  const all = [...AD_PATTERNS, ...validExtra];
  return new RegExp(all.map((p) => `(?:${p})`).join("|"), "g");
}

export function stripAds(text: string, extra: string[] = []): string {
  return text.replace(buildAdRegex(extra), " ").replace(/\s+/g, " ").trim();
}

export function looksLikeAd(s: string): boolean {
  DOMAIN_RE.lastIndex = 0;
  return AD_WORDS_RE.test(s) || DOMAIN_RE.test(s);
}

export interface AdModel {
  domains: Set<string>;
  banners: Set<string>;
  short: Set<string>;
  learned: string[];
}

export function learnAdModel(cues: Cue[]): AdModel {
  const texts = cues.map((c) => c.zh);
  const durs = cues.map((c) => Math.max(0.0, c.end - c.start));

  function stats(rows: number[], keysFn: (text: string) => string[]) {
    const n = new Map<string, number>();
    const sec = new Map<string, number>();
    for (const k of rows) {
      const unique = new Set(keysFn(texts[k]));
      for (const key of unique) {
        n.set(key, (n.get(key) || 0) + 1);
        sec.set(key, (sec.get(key) || 0) + durs[k]);
      }
    }
    return { n, sec };
  }

  const allRows = texts.map((_, i) => i);
  const { n: nDom } = stats(allRows, (x) => x.match(DOMAIN_RE) || []);
  const domains = new Set(Array.from(nDom.entries()).filter(([, c]) => c >= 3).map(([d]) => d));

  const { n: nTok, sec: secTok } = stats(allRows, (x) =>
    x.split(/\s+/).filter((tk) => tk.length >= 4)
  );
  const banners = new Set(
    Array.from(nTok.keys()).filter(
      (tk) =>
        looksLikeAd(tk) &&
        ((nTok.get(tk) || 0) >= 5 || ((nTok.get(tk) || 0) >= 3 && (secTok.get(tk) || 0) >= 12))
    )
  );

  const adRows = allRows.filter((k) => {
    const x = texts[k];
    for (const d of domains) if (x.includes(d)) return true;
    for (const tk of x.split(/\s+/)) if (banners.has(tk)) return true;
    return false;
  });

  if (adRows.length === 0) {
    return { domains, banners, short: new Set(), learned: [] };
  }

  const { n: nAd, sec: secAd } = stats(adRows, (x) => x.split(/\s+/).filter(Boolean));
  const learned: string[] = Array.from(nAd.keys()).filter(
    (tk) =>
      tk.length >= 4 &&
      ((looksLikeAd(tk) && (nAd.get(tk) || 0) >= 2 && (secAd.get(tk) || 0) >= 10) ||
        ((nAd.get(tk) || 0) >= 3 && (secAd.get(tk) || 0) >= 30))
  );

  const sufN = new Map<string, number>();
  const preN = new Map<string, number>();
  const afSec = new Map<string, number>();
  for (const k of adRows) {
    const sufs = new Set<string>();
    const pres = new Set<string>();
    for (const tk of texts[k].split(/\s+/)) {
      for (let L = 5; L < Math.min(16, tk.length); L++) {
        sufs.add(tk.slice(tk.length - L));
        pres.add(tk.slice(0, L));
      }
    }
    for (const s of sufs) sufN.set(s, (sufN.get(s) || 0) + 1);
    for (const p of pres) preN.set(p, (preN.get(p) || 0) + 1);
    const union = new Set([...sufs, ...pres]);
    for (const af of union) afSec.set(af, (afSec.get(af) || 0) + durs[k]);
  }

  const isSlogan = (af: string, counts: Map<string, number>, shorter: string) =>
    af.length >= 6 &&
    looksLikeAd(af) &&
    (counts.get(af) || 0) >= 3 &&
    (afSec.get(af) || 0) >= 10 &&
    (counts.get(af) || 0) >= 0.6 * (counts.get(shorter) || 0);

  for (const af of sufN.keys()) {
    if (isSlogan(af, sufN, af.slice(1)) && !learned.some((ph) => ph.includes(af))) {
      learned.push(af);
    }
  }
  for (const af of preN.keys()) {
    if (isSlogan(af, preN, af.slice(0, -1)) && !learned.some((ph) => ph.includes(af))) {
      learned.push(af);
    }
  }

  const short = new Set(
    Array.from(nAd.keys()).filter(
      (tk) =>
        tk.length >= 2 &&
        tk.length < 4 &&
        (nAd.get(tk) || 0) >= 5 &&
        (secAd.get(tk) || 0) >= 60
    )
  );

  const uniqueLearned = Array.from(new Set(learned)).sort((a, b) => b.length - a.length);
  return { domains, banners, short, learned: uniqueLearned };
}

export function cleanText(
  input: string,
  model: AdModel,
  extra: string[] = []
): { text: string; isAd: boolean; suspect: boolean } {
  let t = input;
  const parts = t.split(/\s+/).filter(Boolean);
  const isAd =
    Array.from(model.domains).some((d) => t.includes(d)) ||
    parts.some((tk) => model.banners.has(tk)) ||
    model.learned.some((ph) => t.includes(ph));

  if (!isAd) {
    return { text: stripAds(t, extra), isAd: false, suspect: false };
  }

  let hit = false;
  for (const ph of model.learned) {
    if (t.includes(ph)) {
      hit = true;
      t = t.split(ph).join(" ");
    }
  }

  const kept: string[] = [];
  let suspect = false;
  for (const tk of t.split(/\s+/).filter(Boolean)) {
    DOMAIN_RE.lastIndex = 0;
    if (
      DOMAIN_RE.test(tk) ||
      Array.from(model.domains).some((d) => tk.includes(d)) ||
      model.short.has(tk)
    ) {
      continue;
    }
    if (tk.length >= 6 && model.learned.some((ph) => sequenceRatio(tk, ph) >= 0.75)) {
      continue;
    }
    if (AD_WORDS_RE.test(tk)) suspect = true;
    kept.push(tk);
  }

  let joined = kept
    .join(" ")
    .replace(/\s*(?:直\s*营?|官\s*方|立即注册)\s*[:：]*\s*$/, "");
  joined = joined.replace(/^[:：，,、\s]+|[:：，,\s]+$/g, "");
  return {
    text: stripAds(joined, extra),
    isAd: true,
    suspect: suspect || (kept.length > 0 && !hit),
  };
}

export interface CleanReport {
  ad: number;
  dropped: number;
  changed: Array<[string, string]>;
  review: string[];
  learned: string[];
}

export function cleanSamples(
  S: SamplesData,
  extra: string[] = []
): { raw: Cue[]; cues: Cue[]; model: AdModel; report: CleanReport } {
  const raw = buildCues(S.samples, S.dt, S.sim, S.min_votes);
  const model = learnAdModel(raw);
  const report: CleanReport = {
    ad: 0,
    dropped: 0,
    changed: [],
    review: [],
    learned: model.learned,
  };

  for (const c of raw) {
    const res = cleanText(c.zh, model, extra);
    if (res.isAd) report.ad += 1;
    if (res.text !== c.zh) {
      report.changed.push([c.zh, res.text]);
      if (!CJK_RE.test(res.text)) report.dropped += 1;
    }
    if (res.isAd && res.suspect && CJK_RE.test(res.text)) {
      report.review.push(res.text);
    }
  }

  const cache = new Map<string, string>();
  function fix(x: string): string {
    if (!cache.has(x)) {
      const y = x ? cleanText(x, model, extra).text : "";
      cache.set(x, CJK_RE.test(y) ? y : "");
    }
    return cache.get(x) || "";
  }

  const cleanedSamples: OcrSample[] = S.samples.map((s) => [
    s[0],
    fix(s[1]),
    s[2],
    s[3],
    s[4],
  ]);
  const cues = mergeNeighbours(buildCues(cleanedSamples, S.dt, S.sim, S.min_votes));
  return { raw, cues, model, report };
}
