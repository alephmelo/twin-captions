import { base } from "./common.js";

const codes = { jpn: "ja", por: "pt", eng: "en", rus: "ru", ara: "ar", ger: "de", deu: "de", fra: "fr", fre: "fr",
  zho: "zh", chi: "zh", spa: "es", kor: "ko", ita: "it" };

export function fileLanguage(name, fallback) {
  const suffix = name.replace(/\.[^.]+$/, "").match(/(?:^|[. _])([a-z]{2,3}(?:[-_][a-z]{2,4})?)$/i)?.[1];
  if (!suffix) return fallback || "und";
  const code = suffix.toLowerCase().replace("_", "-");
  if (Object.hasOwn(codes, code)) return codes[code];
  try {
    const lang = Intl.getCanonicalLocales(code)[0];
    const valid = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" }).of(lang);
    return valid ? lang : fallback || "und";
  } catch { return fallback || "und"; }
}

export async function decodeFile(file, fallback) {
  const data = new Uint8Array(await file.arrayBuffer());
  const lang = fileLanguage(file.name, fallback);
  if (data[0] === 255 && data[1] === 254) return new TextDecoder("utf-16le").decode(data);
  if (data[0] === 254 && data[1] === 255) return new TextDecoder("utf-16be").decode(data);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(data); }
  catch {
    const legacy = { ja: "shift_jis", ko: "euc-kr", zh: /-TW|-HK|-Hant/i.test(lang) ? "big5" : "gb18030",
      ru: "windows-1251", uk: "windows-1251", ar: "windows-1256", el: "windows-1253", he: "windows-1255" };
    return new TextDecoder(legacy[base(lang)] || "windows-1252").decode(data);
  }
}
