// HTML / live.json 与 PPTX 双向转换：支持原生可编辑元素、<p:timing> 动画映射与 MCP 步进拆帧。
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import PptxGenJS from "pptxgenjs";
import JSZip from "jszip";
import { XMLParser } from "fast-xml-parser";
import * as cheerio from "cheerio";

const LAB = {
  bg: "DFE9E3",
  card: "EDF3F0",
  cardStrong: "E4ECE8",
  cardWhite: "F7FBF8",
  fg: "10251F",
  muted: "38574D",
  dim: "52685F",
  amber: "066B5B",
  mint: "087A63",
  line: "BCCAC2",
  hl: "DDFF50",
  singleFill: "EFFF54",
  activeTab: "B0BEB7"
};

const DELAY_CLASS_MS = { d1: 80, d2: 160, d3: 240, d4: 320, d5: 400, d6: 480 };

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function delayMsFromClass(className = "") {
  for (const [key, ms] of Object.entries(DELAY_CLASS_MS)) {
    if (className.split(/\s+/).includes(key)) return ms;
  }
  return className.split(/\s+/).includes("enter") ? 120 : 0;
}

function zhText($, el) {
  const clone = $(el).clone();
  clone.find(".inline-en, .en").remove();
  return clone.text().replace(/\s+/g, " ").trim();
}

function buildRichRuns($, el, baseOpts = {}) {
  const clone = $(el).clone();
  clone.find(".inline-en, .en").remove();
  const runs = [];
  function walk(node, opts) {
    if (node.type === "text") {
      const txt = node.data.replace(/\s+/g, " ");
      if (txt.trim() || txt === " ") runs.push({ text: txt, options: { ...opts } });
      return;
    }
    if (node.type !== "tag") return;
    const tag = node.name.toLowerCase();
    if (tag === "br") {
      runs.push({ text: "\n", options: { ...opts, breakLine: true } });
      return;
    }
    const cls = $(node).attr("class") || "";
    const nextOpts = { ...opts };
    if (tag === "strong" || tag === "b") nextOpts.bold = true;
    if (cls.includes("hl-mark")) {
      nextOpts.highlight = LAB.hl;
      nextOpts.bold = true;
      nextOpts.color = LAB.fg;
    }
    for (const child of node.children || []) walk(child, nextOpts);
  }
  walk(clone[0], baseOpts);
  return runs.length ? runs : [{ text: zhText($, el), options: baseOpts }];
}

function parseHtmlFragments(html) {
  if (!html) return { items: [], tables: [] };
  const $ = cheerio.load(`<div id="root">${html}</div>`);
  const items = [];
  const tables = [];

  $("#root table").each((_, tbl) => {
    const rows = [];
    $(tbl).find("tr").each((__, tr) => {
      const cells = [];
      $(tr).find("th, td").each((___, cell) => {
        cells.push(zhText($, cell));
      });
      if (cells.length) rows.push(cells);
    });
    if (rows.length) tables.push(rows);
  });

  $("#root > *").each((_, el) => {
    const $el = $(el);
    if ($el.is("table") || ($el.find("table").length > 0 && zhText($, $el) === zhText($, $el.find("table")))) {
      return;
    }
    const text = zhText($, $el);
    if (!text) return;
    const cls = $el.attr("class") || "";
    const hasHighlight = $el.find(".hl-mark").length > 0 || cls.includes("hl-mark");
    items.push({
      text,
      delayMs: delayMsFromClass(cls),
      effect: hasHighlight ? "wipe" : "fade"
    });
  });

  if (!items.length && !tables.length) {
    const fallback = zhText($, $("#root"));
    if (fallback) items.push({ text: fallback, delayMs: 120, effect: "fade" });
  }
  return { items, tables };
}

function buildTransitionXml(kind = "fade") {
  if (kind === "push") {
    return `<p:transition spd="med" advClick="1"><p:push dir="r"/></p:transition>`;
  }
  return `<p:transition spd="med" advClick="1"><p:fade thruBlk="0"/></p:transition>`;
}

function buildTimingXml(shapeAnimations) {
  if (!shapeAnimations.length) return "";
  const nodes = shapeAnimations.map((item, idx) => {
    const baseId = 3 + idx * 5;
    const isWipe = item.effect === "wipe";
    const filter = isWipe ? "wipe(right)" : "fade";
    const presetId = isWipe ? 22 : 10;
    const isClick = item.click ?? idx > 0;
    const triggerDelay = isClick ? "indefinite" : String(item.delayMs ?? 120);
    const nodeTypeAttr = isClick ? 'nodeType="clickEffect"' : 'nodeType="afterEffect"';
    return `<p:par>
      <p:cTn id="${baseId}" fill="hold">
        <p:stCondLst><p:cond delay="${triggerDelay}"/></p:stCondLst>
        <p:childTnLst>
          <p:par>
            <p:cTn id="${baseId + 1}" fill="hold">
              <p:stCondLst><p:cond delay="0"/></p:stCondLst>
              <p:childTnLst>
                <p:par>
                  <p:cTn id="${baseId + 2}" presetID="${presetId}" presetClass="entr" presetSubtype="0" fill="hold" grpId="0" ${nodeTypeAttr}>
                    <p:stCondLst><p:cond delay="0"/></p:stCondLst>
                    <p:childTnLst>
                      <p:set>
                        <p:cBhvr>
                          <p:cTn id="${baseId + 3}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>
                          <p:tgtEl><p:spTgt spid="${item.spid}"/></p:tgtEl>
                          <p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst>
                        </p:cBhvr>
                        <p:to><p:strVal val="visible"/></p:to>
                      </p:set>
                      <p:animEffect transition="in" filter="${filter}">
                        <p:cBhvr>
                          <p:cTn id="${baseId + 4}" dur="500"/>
                          <p:tgtEl><p:spTgt spid="${item.spid}"/></p:tgtEl>
                        </p:cBhvr>
                      </p:animEffect>
                    </p:childTnLst>
                  </p:cTn>
                </p:par>
              </p:childTnLst>
            </p:cTn>
          </p:par>
        </p:childTnLst>
      </p:cTn>
    </p:par>`;
  }).join("\n");

  const bldNodes = [...new Set(shapeAnimations.map(a => a.spid))]
    .map(spid => `<p:bldP spid="${spid}" grpId="0"/>`)
    .join("");

  return `<p:timing>
    <p:tnLst>
      <p:par>
        <p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot">
          <p:childTnLst>
            <p:seq concurrent="1" nextAc="seek">
              <p:cTn id="2" dur="indefinite" nodeType="mainSeq">
                <p:childTnLst>
                  ${nodes}
                </p:childTnLst>
              </p:cTn>
              <p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>
              <p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst>
            </p:seq>
          </p:childTnLst>
        </p:cTn>
      </p:par>
    </p:tnLst>
    <p:bldLst>${bldNodes}</p:bldLst>
  </p:timing>`;
}

async function findStepShots(shotsDir, slideId) {
  if (!shotsDir || !existsSync(shotsDir)) return [];
  const entries = (await readdir(shotsDir))
    .filter(name => /\.(png|jpe?g|webp)$/i.test(name))
    .filter(name => name === `${slideId}.png` || name.startsWith(`${slideId}-step-`))
    .sort();
  return entries.map(name => join(shotsDir, name));
}

function addChrome(pptSlide, pptx, meta, slide, index, total, htmlFileName, isInteractive) {
  const curStr = String(index + 1).padStart(2, "0");
  const totStr = String(total).padStart(2, "0");
  const pageLabel = `${curStr} / ${totStr}`;
  pptSlide.background = { color: LAB.bg };

  // 顶栏胶囊与进度提示（对齐 HTML .topbar）
  pptSlide.addShape(pptx.ShapeType.roundRect, {
    x: 0.55, y: 0.2, w: 2.15, h: 0.28,
    fill: { color: LAB.cardStrong }, line: { color: LAB.line, pt: 0.75 }, rectRadius: 0.14
  });
  pptSlide.addText(`LAB DECK · ${pageLabel}`, {
    x: 0.55, y: 0.2, w: 2.15, h: 0.28, align: "center", valign: "middle",
    fontSize: 9, color: LAB.muted, bold: true, fontFace: "Consolas"
  });

  if (htmlFileName && isInteractive) {
    pptSlide.addShape(pptx.ShapeType.roundRect, {
      x: 11.15, y: 0.2, w: 1.63, h: 0.28,
      fill: { color: LAB.amber }, line: { color: LAB.amber, pt: 0.5 }, rectRadius: 0.14
    });
    pptSlide.addText("交互 HTML ↗", {
      x: 11.15, y: 0.2, w: 1.63, h: 0.28, align: "center", valign: "middle",
      fontSize: 9, color: "FFFFFF", bold: true, fontFace: "Microsoft YaHei",
      hyperlink: { url: `${htmlFileName}#${slide.id}` }
    });
  }

  // 主页眉 (.header-zh)
  pptSlide.addText(slide.eyebrow || meta.chapter, {
    x: 0.55, y: 0.56, w: 12.2, h: 0.24,
    fontSize: 10.5, color: LAB.amber, bold: true, fontFace: "Consolas"
  });
  pptSlide.addText(slide.title || meta.deck_title, {
    x: 0.55, y: 0.8, w: 12.2, h: 0.48,
    fontSize: 25, color: LAB.fg, bold: true, fontFace: "Noto Serif SC"
  });
  if (slide.lead) {
    pptSlide.addText(slide.lead, {
      x: 0.55, y: 1.28, w: 12.2, h: 0.32,
      fontSize: 12.5, color: LAB.muted, fontFace: "Microsoft YaHei"
    });
  }

  // 底栏进度条与页脚（对齐 HTML .bottombar）
  const ratio = (index + 1) / Math.max(1, total);
  pptSlide.addShape(pptx.ShapeType.rect, {
    x: 0.55, y: 6.96, w: 12.23, h: 0.03,
    fill: { color: LAB.line }, line: { color: LAB.line, pt: 0 }
  });
  pptSlide.addShape(pptx.ShapeType.rect, {
    x: 0.55, y: 6.96, w: Math.max(0.4, 12.23 * ratio), h: 0.03,
    fill: { color: LAB.amber }, line: { color: LAB.amber, pt: 0 }
  });
  pptSlide.addText(slide.title || meta.deck_title, {
    x: 0.55, y: 7.03, w: 9.8, h: 0.28,
    fontSize: 9.5, color: LAB.muted, fontFace: "Microsoft YaHei"
  });
  pptSlide.addText(pageLabel, {
    x: 11.2, y: 7.03, w: 1.58, h: 0.28, align: "right",
    fontSize: 9.5, color: LAB.muted, bold: true, fontFace: "Consolas"
  });
}

function addTableBlock(pptSlide, rows, box, highlightRowIdx = -1) {
  const formatted = rows.map((row, rIdx) => row.map(cell => ({
    text: cell,
    options: {
      fontSize: rIdx === 0 ? 10.5 : 10,
      bold: rIdx === 0 || (highlightRowIdx >= 0 && rIdx === highlightRowIdx + 1),
      color: rIdx === 0 ? "FFFFFF" : LAB.fg,
      fill: {
        color: rIdx === 0
          ? LAB.amber
          : highlightRowIdx >= 0 && rIdx === highlightRowIdx + 1
            ? "D7EBE2"
            : rIdx % 2 === 1 ? LAB.cardWhite : "EBF2EE"
      },
      border: { pt: 0.75, color: LAB.line },
      valign: "middle"
    }
  })));
  pptSlide.addTable(formatted, {
    x: box.x, y: box.y, w: box.w,
    rowH: Math.min(0.54, Math.max(0.34, box.h / Math.max(1, rows.length))),
    fontFace: "Microsoft YaHei"
  });
}

function renderCardContent(pptSlide, $, container, box) {
  const blocks = $(container).find("h4, p, li").toArray();
  const runs = [];
  blocks.forEach((el, idx) => {
    const tag = el.name.toLowerCase();
    const isHeading = tag === "h4";
    const r = buildRichRuns($, el, {
      fontSize: isHeading ? 14 : 11.5,
      bold: isHeading,
      color: isHeading ? LAB.fg : LAB.muted
    });
    runs.push(...r);
    runs.push({ text: idx === blocks.length - 1 ? "" : "\n", options: { breakLine: true, fontSize: isHeading ? 8 : 6 } });
  });
  if (!runs.length) {
    runs.push({ text: zhText($, container), options: { fontSize: 12, color: LAB.fg } });
  }
  pptSlide.addText(runs, {
    x: box.x, y: box.y, w: box.w, h: box.h,
    valign: "top", fontFace: "Microsoft YaHei", paraSpaceAfter: 6
  });
}

function renderCoverSlide(pptSlide, pptx, meta, slide, animEntries) {
  pptSlide.background = { color: LAB.bg };

  // 左侧区（对齐 .cover-layout 左列）
  pptSlide.addText(`${meta.course} · ${meta.chapter}`, {
    x: 0.65, y: 1.0, w: 6.1, h: 0.35,
    fontSize: 11.5, color: LAB.amber, bold: true, fontFace: "Consolas"
  });
  pptSlide.addText(meta.deck_title, {
    x: 0.65, y: 1.48, w: 6.1, h: 1.65,
    fontSize: 33, color: LAB.fg, bold: true, fontFace: "Noto Serif SC", valign: "top"
  });
  pptSlide.addText(meta.deck_sub, {
    x: 0.65, y: 3.3, w: 6.0, h: 0.78,
    fontSize: 13.5, color: LAB.muted, fontFace: "Microsoft YaHei", valign: "top"
  });

  const metaRows = [
    ["成员", meta.members],
    ["范围", meta.range],
    ["日期", meta.date]
  ];
  metaRows.forEach(([k, v], i) => {
    const y = 4.55 + i * 0.56;
    pptSlide.addShape(pptx.ShapeType.line, {
      x: 0.65, y: y + 0.45, w: 5.9, h: 0, line: { color: LAB.line, pt: 0.75 }
    });
    pptSlide.addText(k, {
      x: 0.65, y, w: 0.7, h: 0.36, fontSize: 11, color: LAB.dim, fontFace: "Consolas", valign: "middle"
    });
    pptSlide.addText(v, {
      x: 1.4, y, w: 5.15, h: 0.36, fontSize: 11.5, color: LAB.muted, fontFace: "Microsoft YaHei", valign: "middle"
    });
  });

  // 右侧 .cover-visual 容器（2x2 指标卡 + 3步路径图）
  const vx = 7.05, vy = 0.85, vw = 5.65, vh = 5.85;
  pptSlide.addShape(pptx.ShapeType.roundRect, {
    x: vx, y: vy, w: vw, h: vh,
    fill: { color: LAB.card }, line: { color: LAB.line, pt: 1 }, rectRadius: 0.14
  });

  const $ = cheerio.load(`<div id="v">${slide.visual_html || ""}</div>`);
  const statCards = $("#v .cover-visual > div").toArray().slice(0, 4);
  const cw = (vw - 0.55) / 2;
  const ch = 1.05;
  statCards.forEach((card, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const cx = vx + 0.2 + col * (cw + 0.15);
    const cy = vy + 0.22 + row * (ch + 0.14);
    const big = zhText($, $(card).find("b").first());
    const label = zhText($, $(card).find("span").first());
    pptSlide.addShape(pptx.ShapeType.roundRect, {
      x: cx, y: cy, w: cw, h: ch,
      fill: { color: LAB.cardWhite }, line: { color: LAB.line, pt: 0.75 }, rectRadius: 0.08
    });
    pptSlide.addText(big, {
      x: cx + 0.15, y: cy + 0.14, w: cw - 0.3, h: 0.45,
      fontSize: 20, color: LAB.fg, bold: true, fontFace: "Consolas"
    });
    pptSlide.addText(label, {
      x: cx + 0.15, y: cy + 0.62, w: cw - 0.3, h: 0.32,
      fontSize: 10.5, color: LAB.dim, fontFace: "Microsoft YaHei"
    });
  });

  // SVG 路径卡片还原
  const svgTexts = $("#v svg text").toArray().map(t => $(t).text().trim()).filter(Boolean);
  const stepPairs = [
    [svgTexts[0] || "01 · 问卷调研", svgTexts[1] || "Survey"],
    [svgTexts[2] || "02 · 学生访谈", svgTexts[3] || "Interviews"],
    [svgTexts[4] || "03 · 案例收集", svgTexts[5] || "Cases"]
  ];
  const stepY = vy + 2.75;
  const sw = 1.56, sh = 0.85, sGap = 0.28;
  stepPairs.forEach(([t1, t2], idx) => {
    const sx = vx + 0.2 + idx * (sw + sGap);
    pptSlide.addShape(pptx.ShapeType.roundRect, {
      x: sx, y: stepY, w: sw, h: sh,
      fill: { color: LAB.cardWhite }, line: { color: LAB.amber, pt: 1.25 }, rectRadius: 0.08
    });
    pptSlide.addText(`${t1}\n`, {
      x: sx + 0.06, y: stepY + 0.12, w: sw - 0.12, h: 0.35,
      align: "center", fontSize: 11, color: LAB.fg, bold: true, fontFace: "Microsoft YaHei"
    });
    pptSlide.addText(t2, {
      x: sx + 0.06, y: stepY + 0.48, w: sw - 0.12, h: 0.26,
      align: "center", fontSize: 9, color: LAB.muted, fontFace: "Consolas"
    });
    if (idx < 2) {
      pptSlide.addShape(pptx.ShapeType.rightArrow, {
        x: sx + sw + 0.04, y: stepY + 0.33, w: 0.2, h: 0.18,
        fill: { color: LAB.amber }, line: { color: LAB.amber, pt: 0 }
      });
    }
  });

  const bannerText = svgTexts[6] || "问题诊断 → 道德法治边界 → 可行方案 → 成果与反思";
  pptSlide.addShape(pptx.ShapeType.roundRect, {
    x: vx + 0.2, y: stepY + 1.2, w: vw - 0.4, h: 0.72,
    fill: { color: "D5E5DD" }, line: { color: LAB.amber, pt: 1.25 }, rectRadius: 0.08
  });
  pptSlide.addText(bannerText, {
    x: vx + 0.3, y: stepY + 1.2, w: vw - 0.6, h: 0.72,
    align: "center", valign: "middle", fontSize: 11.5, color: LAB.fg, bold: true, fontFace: "Microsoft YaHei"
  });

  animEntries.push({ delayMs: 120, effect: "fade" });
  animEntries.push({ delayMs: 240, effect: "fade" });
}

function getInteractiveStateCount(slide) {
  if (!slide.body_html) return 1;
  const $ = cheerio.load(`<div id="root">${slide.body_html}</div>`);
  if ($("#root .ix-table-wrap").length) return Math.max(1, $("#root tbody tr[data-detail-zh]").length || $("#root tbody tr").length);
  if ($("#root .flow-layout").length) return Math.max(1, $("#root [data-flow-node]").length);
  if ($("#root .ethics-lab").length) return Math.max(1, $("#root [data-case-panel]").length);
  if ($("#root .stepper-tabs").length || slide.widget?.key === "stepper") {
    return Math.max(1, $("#root [data-step-panel]").length || $("#root [data-step-tab]").length || $("#root [data-step-item]").length);
  }
  return 1;
}

function renderBodySlide(pptSlide, pptx, slide, animEntries, stateIndex = 0) {
  const $ = cheerio.load(`<div id="root">${slide.body_html || ""}</div>`);

  // 1. 批注讲义 (.concept-annotated) —— 三栏布局
  if ($("#root .concept-annotated").length) {
    const y0 = 1.72, h0 = 5.0;
    // 左栏：页边索引
    pptSlide.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: y0, w: 2.35, h: h0,
      fill: { color: LAB.card }, line: { color: LAB.line, pt: 1 }, rectRadius: 0.08
    });
    const idxTitle = zhText($, $("#root .concept-index-title").first()) || "调研锚点";
    const idxItems = $("#root .concept-index-list > span").toArray().map(el => zhText($, el));
    const idxRuns = [{ text: `${idxTitle}\n`, options: { fontSize: 11.5, bold: true, color: LAB.amber, breakLine: true } }];
    idxItems.forEach(item => idxRuns.push({ text: `${item}\n`, options: { fontSize: 11, color: LAB.muted, breakLine: true } }));
    pptSlide.addText(idxRuns, { x: 0.72, y: y0 + 0.18, w: 2.02, h: h0 - 0.35, valign: "top", fontFace: "Microsoft YaHei", paraSpaceAfter: 8 });

    // 中栏：主线正文 + 荧光笔高亮 + callout
    pptSlide.addShape(pptx.ShapeType.roundRect, {
      x: 3.08, y: y0, w: 6.1, h: h0,
      fill: { color: LAB.cardWhite }, line: { color: LAB.line, pt: 1 }, rectRadius: 0.08
    });
    const mainRuns = [];
    $("#root .concept-main-copy > p").each((_, p) => {
      mainRuns.push(...buildRichRuns($, p, { fontSize: 13.5, color: LAB.fg }));
      mainRuns.push({ text: "\n", options: { breakLine: true, fontSize: 8 } });
    });
    pptSlide.addText(mainRuns, { x: 3.32, y: y0 + 0.2, w: 5.62, h: 3.15, valign: "top", fontFace: "Microsoft YaHei", paraSpaceAfter: 6 });

    const callout = $("#root .concept-callout").first();
    if (callout.length) {
      pptSlide.addShape(pptx.ShapeType.rect, {
        x: 3.32, y: y0 + 3.45, w: 5.62, h: 1.3,
        fill: { color: LAB.card }, line: { color: LAB.line, pt: 0.75 }
      });
      pptSlide.addShape(pptx.ShapeType.rect, {
        x: 3.32, y: y0 + 3.45, w: 0.07, h: 1.3,
        fill: { color: LAB.amber }, line: { color: LAB.amber, pt: 0 }
      });
      pptSlide.addText(buildRichRuns($, callout, { fontSize: 12, color: LAB.fg }), {
        x: 3.5, y: y0 + 3.55, w: 5.32, h: 1.1, valign: "middle", fontFace: "Microsoft YaHei"
      });
    }

    // 右栏：案例与映射卡片
    const railCards = $("#root .concept-example-card").toArray();
    railCards.slice(0, 2).forEach((card, i) => {
      const cy = y0 + i * 2.55;
      const ch = 2.38;
      pptSlide.addShape(pptx.ShapeType.roundRect, {
        x: 9.36, y: cy, w: 3.42, h: ch,
        fill: { color: LAB.cardWhite }, line: { color: LAB.line, pt: 1 }, rectRadius: 0.08
      });
      pptSlide.addShape(pptx.ShapeType.rect, {
        x: 9.36, y: cy, w: 3.42, h: 0.06,
        fill: { color: LAB.amber }, line: { color: LAB.amber, pt: 0 }
      });
      const cTitle = zhText($, $(card).find(".concept-example-title").first());
      const cBody = zhText($, $(card).find("p").first());
      pptSlide.addText([
        { text: `${cTitle}\n`, options: { fontSize: 11.5, bold: true, color: LAB.amber, breakLine: true } },
        { text: cBody, options: { fontSize: 11, color: LAB.muted } }
      ], { x: 9.52, y: cy + 0.16, w: 3.1, h: ch - 0.28, valign: "top", fontFace: "Microsoft YaHei", paraSpaceAfter: 6 });
    });

    animEntries.push({ delayMs: 120, effect: "wipe" });
    animEntries.push({ delayMs: 240, effect: "fade" });
    return;
  }

  // 2. 交互表格 (.ix-table-wrap) —— 左表 + 右详情面板
  if ($("#root .ix-table-wrap").length) {
    const rows = [];
    $("#root table tr").each((_, tr) => {
      const cells = $(tr).find("th, td").toArray().map(c => zhText($, c));
      if (cells.length) rows.push(cells);
    });
    const bodyRows = $("#root tbody tr");
    const activeRow = bodyRows.eq(Math.min(stateIndex, Math.max(0, bodyRows.length - 1)));
    const detailTitle = activeRow.attr("data-title-zh") || "默认选中项详情";
    const detailText = activeRow.attr("data-detail-zh") || "";

    const y0 = 1.75, h0 = 4.95;
    pptSlide.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: y0, w: 12.23, h: h0,
      fill: { color: LAB.card }, line: { color: LAB.line, pt: 1 }, rectRadius: 0.1
    });
    if (rows.length) {
      addTableBlock(pptSlide, rows, { x: 0.75, y: y0 + 0.2, w: 7.1, h: h0 - 0.4 }, stateIndex);
    }
    pptSlide.addShape(pptx.ShapeType.line, {
      x: 8.02, y: y0 + 0.2, w: 0, h: h0 - 0.4, line: { color: LAB.line, pt: 1 }
    });
    pptSlide.addText([
      { text: `${detailTitle}\n`, options: { fontSize: 15, bold: true, color: LAB.fg, breakLine: true } },
      { text: detailText, options: { fontSize: 12.5, color: LAB.muted } }
    ], { x: 8.22, y: y0 + 0.28, w: 4.35, h: h0 - 0.55, valign: "top", fontFace: "Microsoft YaHei", paraSpaceAfter: 10 });

    animEntries.push({ delayMs: 120, effect: "fade" });
    return;
  }

  // 3. 单填充流程图 (.flow-layout) —— 左矢量节点 + 右详情与清单
  if ($("#root .flow-layout").length) {
    const y0 = 1.75, h0 = 4.95;
    pptSlide.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: y0, w: 7.75, h: h0,
      fill: { color: LAB.card }, line: { color: LAB.line, pt: 1 }, rectRadius: 0.1
    });
    const nodes = $("#root [data-flow-node]").toArray();
    const activeNodeIdx = Math.min(stateIndex, Math.max(0, nodes.length - 1));
    nodes.slice(0, 4).forEach((node, idx) => {
      const label = $(node).attr("aria-label") || `阶段 ${idx + 1}`;
      const sub = $(node).find("text").eq(1).text().trim();
      const isLast = idx === 3;
      const isActive = idx === activeNodeIdx;
      const nx = isLast ? 1.45 : 0.78 + idx * 2.48;
      const ny = isLast ? 4.45 : 2.28;
      const nw = isLast ? 5.95 : 2.15;
      const nh = 1.3;
      pptSlide.addShape(pptx.ShapeType.roundRect, {
        x: nx, y: ny, w: nw, h: nh,
        fill: { color: isActive ? LAB.singleFill : LAB.cardWhite },
        line: { color: isActive ? LAB.amber : LAB.line, pt: isActive ? 1.5 : 0.75 },
        rectRadius: 0.08
      });
      pptSlide.addText([
        { text: `${idx + 1}. ${label}\n`, options: { fontSize: 13, bold: true, color: LAB.fg, breakLine: true } },
        { text: sub, options: { fontSize: 10.5, color: LAB.muted } }
      ], { x: nx + 0.1, y: ny + 0.18, w: nw - 0.2, h: nh - 0.3, align: "center", valign: "middle", fontFace: "Microsoft YaHei" });
      if (idx < 2) {
        pptSlide.addShape(pptx.ShapeType.rightArrow, {
          x: nx + nw + 0.05, y: ny + 0.54, w: 0.22, h: 0.2,
          fill: { color: LAB.amber }, line: { color: LAB.amber, pt: 0 }
        });
      }
    });

    // 右侧 .flow-side
    const activeNode = $(nodes[activeNodeIdx]);
    const sideTitle = activeNode.attr("data-title-zh") || "流程节点详情";
    const sideDetail = activeNode.attr("data-detail-zh") || "";
    const preText = $("#root .flow-side pre").text().trim();
    pptSlide.addShape(pptx.ShapeType.roundRect, {
      x: 8.5, y: y0, w: 4.28, h: h0,
      fill: { color: LAB.cardWhite }, line: { color: LAB.line, pt: 1 }, rectRadius: 0.1
    });
    pptSlide.addText([
      { text: `${sideTitle}\n`, options: { fontSize: 13.5, bold: true, color: LAB.fg, breakLine: true } },
      { text: `${sideDetail}\n\n`, options: { fontSize: 11.5, color: LAB.muted, breakLine: true } },
      { text: preText, options: { fontSize: 10, color: LAB.dim, fontFace: "Consolas" } }
    ], { x: 8.7, y: y0 + 0.22, w: 3.88, h: h0 - 0.44, valign: "top", fontFace: "Microsoft YaHei" });

    animEntries.push({ delayMs: 120, effect: "fade" });
    animEntries.push({ delayMs: 240, effect: "fade" });
    return;
  }

  // 4. 案例选项卡 / 递进情景自测 (.ethics-lab)
  if ($("#root .ethics-lab").length) {
    const tabs = $("#root .ethics-tab").toArray();
    const panels = $("#root [data-case-panel]");
    const activeIdx = Math.min(stateIndex, Math.max(0, panels.length - 1));
    const tw = Math.min(2.9, (12.23 - (tabs.length - 1) * 0.14) / Math.max(1, tabs.length));
    tabs.forEach((tab, idx) => {
      const tx = 0.55 + idx * (tw + 0.14);
      const active = idx === activeIdx;
      pptSlide.addShape(pptx.ShapeType.roundRect, {
        x: tx, y: 1.72, w: tw, h: 0.42,
        fill: { color: active ? LAB.activeTab : LAB.cardWhite },
        line: { color: active ? LAB.amber : LAB.line, pt: active ? 1.5 : 0.75 },
        rectRadius: 0.08
      });
      pptSlide.addText(zhText($, tab), {
        x: tx + 0.06, y: 1.72, w: tw - 0.12, h: 0.42,
        align: "center", valign: "middle", fontSize: 10.5, bold: active, color: LAB.fg, fontFace: "Consolas"
      });
    });

    const activePanel = panels.eq(activeIdx);
    pptSlide.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: 2.3, w: 12.23, h: 4.42,
      fill: { color: LAB.card }, line: { color: LAB.line, pt: 1 }, rectRadius: 0.1
    });

    if (activePanel.find(".quiz-q").length) {
      const q = activePanel.find(".quiz-q").first();
      const qText = zhText($, q.find("p").first());
      pptSlide.addText(qText, {
        x: 0.85, y: 2.5, w: 11.6, h: 0.65,
        fontSize: 14, bold: true, color: LAB.fg, fontFace: "Microsoft YaHei"
      });
      q.find(".quiz-option").each((i, opt) => {
        const oy = 3.28 + i * 0.72;
        const ok = $(opt).attr("data-answer") === "true";
        pptSlide.addShape(pptx.ShapeType.roundRect, {
          x: 0.85, y: oy, w: 11.6, h: 0.58,
          fill: { color: ok ? "D8ECE3" : LAB.cardWhite },
          line: { color: ok ? LAB.mint : LAB.line, pt: ok ? 1.25 : 0.75 },
          rectRadius: 0.07
        });
        pptSlide.addText(zhText($, opt), {
          x: 1.05, y: oy, w: 11.2, h: 0.58,
          valign: "middle", fontSize: 12, bold: ok, color: LAB.fg, fontFace: "Microsoft YaHei"
        });
      });
      const okOpt = q.find('.quiz-option[data-answer="true"]').first();
      const explain = okOpt.attr("data-explain") || "";
      if (explain) {
        pptSlide.addShape(pptx.ShapeType.roundRect, {
          x: 0.85, y: 5.58, w: 11.6, h: 0.9,
          fill: { color: "EBF3EE" }, line: { color: LAB.mint, pt: 0.75 }, rectRadius: 0.07
        });
        pptSlide.addText(`参考解析：${explain}`, {
          x: 1.05, y: 5.64, w: 11.2, h: 0.78,
          valign: "middle", fontSize: 11.5, color: LAB.muted, fontFace: "Microsoft YaHei"
        });
      }
    } else {
      renderCardContent(pptSlide, $, activePanel, { x: 0.85, y: 2.52, w: 11.6, h: 4.0 });
    }
    animEntries.push({ delayMs: 120, effect: "fade", click: false });
    if (activePanel.find(".quiz-q").length) {
      animEntries.push({ delayMs: 0, effect: "fade", click: true });
    }
    return;
  }

  // 5. 分步推演器 (stepper)
  if ($("#root .stepper-tabs").length || slide.widget?.key === "stepper") {
    const tabs = $("#root [data-step-tab]").toArray();
    const panels = $("#root [data-step-panel]");
    const activeIdx = Math.min(stateIndex, Math.max(0, Math.max(tabs.length, panels.length) - 1));
    tabs.forEach((tab, idx) => {
      const tx = 0.55 + idx * 2.25;
      const active = idx === activeIdx;
      pptSlide.addShape(pptx.ShapeType.roundRect, {
        x: tx, y: 1.72, w: 2.1, h: 0.4,
        fill: { color: active ? LAB.activeTab : LAB.cardWhite },
        line: { color: active ? LAB.amber : LAB.line, pt: active ? 1.5 : 0.75 },
        rectRadius: 0.07
      });
      pptSlide.addText(zhText($, tab), {
        x: tx + 0.05, y: 1.72, w: 2.0, h: 0.4,
        align: "center", valign: "middle", fontSize: 11, bold: active, color: LAB.fg, fontFace: "Consolas"
      });
    });

    $("#root [data-step-item]").each((idx, item) => {
      const sy = 2.26 + idx * 0.74;
      const active = idx === activeIdx;
      pptSlide.addShape(pptx.ShapeType.roundRect, {
        x: 0.55, y: sy, w: 12.23, h: 0.62,
        fill: { color: active ? LAB.cardWhite : LAB.card },
        line: { color: active ? LAB.amber : LAB.line, pt: active ? 1.5 : 0.75 },
        rectRadius: 0.08
      });
      pptSlide.addText(zhText($, item), {
        x: 0.78, y: sy, w: 11.75, h: 0.62,
        valign: "middle", fontSize: 12.5, bold: active, color: LAB.fg, fontFace: "Microsoft YaHei"
      });
    });

    const activePanel = panels.eq(Math.min(activeIdx, Math.max(0, panels.length - 1)));
    pptSlide.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: 4.56, w: 12.23, h: 2.1,
      fill: { color: LAB.cardStrong }, line: { color: LAB.line, pt: 1 }, rectRadius: 0.08
    });
    pptSlide.addText(buildRichRuns($, activePanel, { fontSize: 12.5, color: LAB.fg }), {
      x: 0.8, y: 4.72, w: 11.7, h: 1.78, valign: "top", fontFace: "Microsoft YaHei", paraSpaceAfter: 6
    });
    animEntries.push({ delayMs: 120, effect: "fade" });
    return;
  }

  // 6. 总结页 (.summary-grid)
  if ($("#root .summary-grid").length) {
    const leadText = zhText($, $("#root .summary-lead").first());
    if (leadText) {
      pptSlide.addShape(pptx.ShapeType.roundRect, {
        x: 0.55, y: 1.78, w: 12.23, h: 0.86,
        fill: { color: LAB.cardWhite }, line: { color: LAB.line, pt: 1 }, rectRadius: 0.08
      });
      pptSlide.addText(leadText, {
        x: 0.8, y: 1.84, w: 11.7, h: 0.74, valign: "middle", fontSize: 12.5, color: LAB.fg, fontFace: "Microsoft YaHei"
      });
    }
    const cards = $("#root .summary-card").toArray();
    const cw = (12.23 - (cards.length - 1) * 0.22) / Math.max(1, cards.length);
    cards.forEach((card, idx) => {
      const cx = 0.55 + idx * (cw + 0.22);
      const cy = 2.86;
      pptSlide.addShape(pptx.ShapeType.roundRect, {
        x: cx, y: cy, w: cw, h: 3.75,
        fill: { color: LAB.card }, line: { color: LAB.line, pt: 1 }, rectRadius: 0.1
      });
      const title = zhText($, $(card).find("b").first());
      const desc = zhText($, $(card).find("p").first());
      pptSlide.addText([
        { text: `${title}\n\n`, options: { fontSize: 15, bold: true, color: LAB.amber, fontFace: "Consolas", breakLine: true } },
        { text: desc, options: { fontSize: 12.5, color: LAB.muted, fontFace: "Microsoft YaHei" } }
      ], { x: cx + 0.22, y: cy + 0.25, w: cw - 0.44, h: 3.25, valign: "top" });
    });
    animEntries.push({ delayMs: 120, effect: "fade", click: false });
    if (cards.length > 1) animEntries.push({ delayMs: 0, effect: "fade", click: true });
    if (cards.length > 2) animEntries.push({ delayMs: 0, effect: "fade", click: true });
    return;
  }

  // 7. 通用兜底（保留给简单文本或测试示例）
  const parsed = parseHtmlFragments(slide.body_html);
  if (parsed.tables.length) {
    addTableBlock(pptSlide, parsed.tables[0], { x: 0.55, y: 1.75, w: 12.23, h: 4.8 });
  } else if (parsed.items.length) {
    pptSlide.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: 1.75, w: 12.23, h: 4.8,
      fill: { color: LAB.card }, line: { color: LAB.line, pt: 1 }, rectRadius: 0.1
    });
    pptSlide.addText(parsed.items.map(i => ({ text: `• ${i.text}\n`, options: { breakLine: true } })), {
      x: 0.8, y: 1.95, w: 11.7, h: 4.4, fontSize: 13, color: LAB.fg, valign: "top", fontFace: "Microsoft YaHei"
    });
    animEntries.push({ delayMs: parsed.items[0].delayMs || 120, effect: parsed.items[0].effect });
  }
}

export async function exportPptx(live, options) {
  const outputPath = resolve(options.outputPath);
  const meta = live.deck.metadata;
  const total = live.deck.slides.length;
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: "LAB_16_9", width: 13.333, height: 7.5 });
  pptx.layout = "LAB_16_9";
  pptx.title = meta.deck_title;
  pptx.subject = `${meta.course} - ${meta.chapter}`;

  const slideAnimations = [];
  let stepFrameSlides = 0;

  for (const [index, slide] of live.deck.slides.entries()) {
    const pptSlide = pptx.addSlide();
    const animEntries = [];

    if (slide.type === "screen-cover") {
      renderCoverSlide(pptSlide, pptx, meta, slide, animEntries);
    } else {
      const shots = await findStepShots(options.shotsDir, slide.id);
      const isInteractive = Boolean(slide.widget || slide.linked_components?.length);
      addChrome(pptSlide, pptx, meta, slide, index, total, options.htmlFileName, isInteractive);

      if (shots.length > 0) {
        pptSlide.addImage({ path: shots[0], x: 0.55, y: 1.72, w: 12.23, h: 5.05, sizing: { type: "contain", w: 12.23, h: 5.05 } });
      } else if (slide.type === "screen-split") {
        const $l = cheerio.load(`<div id="l">${slide.left_html || ""}</div>`);
        const $r = cheerio.load(`<div id="r">${slide.right_html || ""}</div>`);
        const leftBox = { x: 0.55, y: 1.75, w: 5.95, h: 4.95 };
        const rightBox = { x: 6.83, y: 1.75, w: 5.95, h: 4.95 };

        pptSlide.addShape(pptx.ShapeType.roundRect, {
          ...leftBox, fill: { color: LAB.card }, line: { color: LAB.line, pt: 1 }, rectRadius: 0.1
        });
        renderCardContent(pptSlide, $l, "#l", { x: 0.8, y: 1.98, w: 5.45, h: 4.5 });
        animEntries.push({ delayMs: 120, effect: "fade" });

        pptSlide.addShape(pptx.ShapeType.roundRect, {
          ...rightBox, fill: { color: LAB.card }, line: { color: LAB.line, pt: 1 }, rectRadius: 0.1
        });
        renderCardContent(pptSlide, $r, "#r", { x: 7.08, y: 1.98, w: 5.45, h: 4.5 });
        animEntries.push({ delayMs: 240, effect: "fade" });
      } else {
        renderBodySlide(pptSlide, pptx, slide, animEntries, 0);
      }

      const noteParts = [
        `${slide.title || meta.deck_title} / ${slide.title_en || meta.deck_title_en}`,
        slide.lead ? `Lead: ${slide.lead}` : "",
        slide.lead_en ? `Lead (EN): ${slide.lead_en}` : "",
        options.htmlFileName ? `Interactive link: ${options.htmlFileName}#${slide.id}` : ""
      ].filter(Boolean);
      pptSlide.addNotes(noteParts.join("\n"));
      slideAnimations.push(animEntries);

      if (shots.length > 1) {
        for (let sIdx = 1; sIdx < shots.length; sIdx++) {
          const stepSlide = pptx.addSlide();
          addChrome(stepSlide, pptx, meta, { ...slide, title: `${slide.title}（步骤 ${sIdx + 1}/${shots.length}）` }, index, total, options.htmlFileName, false);
          stepSlide.addImage({
            path: shots[sIdx], x: 0.55, y: 1.72, w: 12.23, h: 5.05,
            sizing: { type: "contain", w: 12.23, h: 5.05 }
          });
          stepSlide.addNotes(`Step ${sIdx + 1}/${shots.length} for ${slide.id}`);
          slideAnimations.push([]);
          stepFrameSlides++;
        }
      } else if (shots.length === 0 && slide.type !== "screen-split") {
        const stateCount = getInteractiveStateCount(slide);
        for (let sIdx = 1; sIdx < stateCount; sIdx++) {
          const subSlide = pptx.addSlide();
          const subAnims = [];
          addChrome(
            subSlide,
            pptx,
            meta,
            { ...slide, title: `${slide.title}（交互状态 ${sIdx + 1}/${stateCount}）` },
            index,
            total,
            options.htmlFileName,
            isInteractive
          );
          renderBodySlide(subSlide, pptx, slide, subAnims, sIdx);
          subSlide.addNotes(`Interactive state ${sIdx + 1}/${stateCount} for ${slide.id}`);
          slideAnimations.push(subAnims);
          stepFrameSlides++;
        }
      }
      continue;
    }

    const noteParts = [
      `${slide.title || meta.deck_title} / ${slide.title_en || meta.deck_title_en}`,
      slide.lead ? `Lead: ${slide.lead}` : "",
      slide.lead_en ? `Lead (EN): ${slide.lead_en}` : "",
      options.htmlFileName ? `Interactive link: ${options.htmlFileName}#${slide.id}` : ""
    ].filter(Boolean);
    pptSlide.addNotes(noteParts.join("\n"));
    slideAnimations.push(animEntries);
  }

  const rawBuffer = await pptx.write({ outputType: "nodebuffer" });
  const zip = await JSZip.loadAsync(rawBuffer);
  let timingInjected = 0;
  let transitionInjected = 0;

  for (let i = 0; i < slideAnimations.length; i++) {
    const anims = slideAnimations[i];
    const xmlPath = `ppt/slides/slide${i + 1}.xml`;
    const file = zip.file(xmlPath);
    if (!file) continue;
    let xml = await file.async("string");

    // 1. 注入幻灯片切换动画 (<p:transition>)
    const transitionXml = buildTransitionXml("fade");
    if (!/<p:transition\b/.test(xml)) {
      if (/<p:timing>/.test(xml)) {
        xml = xml.replace("<p:timing>", () => `${transitionXml}<p:timing>`);
      } else {
        xml = xml.replace("</p:sld>", () => `${transitionXml}</p:sld>`);
      }
      transitionInjected++;
    }

    // 2. 注入单页点击分步动画 (<p:timing>)
    if (anims.length) {
      const spMatches = [...xml.matchAll(/<p:sp\b[\s\S]*?<p:cNvPr\b[^>]*\bid="(\d+)"/g)].map(m => m[1]);
      // 跳过前几个页眉/页码/标题形状，匹配主内容形状
      const contentIds = spMatches.slice(Math.max(0, spMatches.length - anims.length));
      const resolved = anims.map((a, idx) => ({
        spid: contentIds[idx] || spMatches[spMatches.length - 1],
        delayMs: a.delayMs,
        effect: a.effect,
        click: a.click
      })).filter(a => a.spid);

      if (resolved.length) {
        const timingXml = buildTimingXml(resolved);
        if (/<p:timing>[\s\S]*?<\/p:timing>/.test(xml)) {
          xml = xml.replace(/<p:timing>[\s\S]*?<\/p:timing>/, () => timingXml);
        } else {
          xml = xml.replace("</p:sld>", () => `${timingXml}</p:sld>`);
        }
        timingInjected++;
      }
    }
    zip.file(xmlPath, xml);
  }

  const finalBuffer = await zip.generateAsync({ type: "nodebuffer" });
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, finalBuffer);

  return {
    outputPath,
    slides: total + stepFrameSlides,
    stepFrameSlides,
    timingInjected,
    transitionInjected
  };
}

function collectTexts(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (typeof node["a:t"] === "string" || typeof node["a:t"] === "number") {
    out.push(String(node["a:t"]));
  }
  for (const val of Object.values(node)) {
    if (Array.isArray(val)) val.forEach(v => collectTexts(v, out));
    else if (val && typeof val === "object") collectTexts(val, out);
  }
  return out;
}

function extractParagraphs(sp) {
  const txBody = sp?.["p:txBody"];
  if (!txBody) return [];
  const ps = Array.isArray(txBody["a:p"]) ? txBody["a:p"] : txBody["a:p"] ? [txBody["a:p"]] : [];
  return ps
    .map(p => collectTexts(p).join("").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function extractTables(spTree) {
  const frames = Array.isArray(spTree?.["p:graphicFrame"])
    ? spTree["p:graphicFrame"]
    : spTree?.["p:graphicFrame"] ? [spTree["p:graphicFrame"]] : [];
  const tables = [];
  for (const frame of frames) {
    const tbl = frame?.["a:graphic"]?.["a:graphicData"]?.["a:tbl"];
    if (!tbl) continue;
    const trs = Array.isArray(tbl["a:tr"]) ? tbl["a:tr"] : tbl["a:tr"] ? [tbl["a:tr"]] : [];
    const rows = trs.map(tr => {
      const tcs = Array.isArray(tr["a:tc"]) ? tr["a:tc"] : tr["a:tc"] ? [tr["a:tc"]] : [];
      return tcs.map(tc => collectTexts(tc).join(" ").replace(/\s+/g, " ").trim());
    }).filter(r => r.length);
    if (rows.length) tables.push(rows);
  }
  return tables;
}

function tableToHtml(rows) {
  const [head, ...body] = rows;
  const thead = `<thead><tr>${head.map(c => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead>`;
  const tbody = `<tbody>${body.map(r => `<tr>${r.map(c => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("")}</tbody>`;
  return `<table>${thead}${tbody}</table>`;
}

export async function importPptx(pptxPath, options = {}) {
  const absPptx = resolve(pptxPath);
  const zip = await JSZip.loadAsync(await readFile(absPptx));
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });

  const slideFiles = Object.keys(zip.files)
    .filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/(\d+)/)[1]) - Number(b.match(/(\d+)/)[1]));

  if (!slideFiles.length) throw new Error("No slides found in PPTX.");

  const mediaDir = options.mediaDir ? resolve(options.mediaDir) : "";
  if (mediaDir) await mkdir(mediaDir, { recursive: true });

  const slides = [];
  let deckTitle = basename(absPptx, ".pptx");

  for (const [idx, slideFile] of slideFiles.entries()) {
    const slideNum = slideFile.match(/(\d+)/)[1];
    const xml = await zip.file(slideFile).async("string");
    const parsed = parser.parse(xml);
    const spTree = parsed?.["p:sld"]?.["p:cSld"]?.["p:spTree"] || {};
    const sps = Array.isArray(spTree["p:sp"]) ? spTree["p:sp"] : spTree["p:sp"] ? [spTree["p:sp"]] : [];
    const hasTiming = Boolean(parsed?.["p:sld"]?.["p:timing"]);

    const textBlocks = sps.map(sp => extractParagraphs(sp)).filter(p => p.length);
    const tables = extractTables(spTree);

    // 提取关联图片
    const relPath = `ppt/slides/_rels/slide${slideNum}.xml.rels`;
    const imageRefs = [];
    if (mediaDir && zip.file(relPath)) {
      const relParsed = parser.parse(await zip.file(relPath).async("string"));
      const rels = Array.isArray(relParsed?.Relationships?.Relationship)
        ? relParsed.Relationships.Relationship
        : relParsed?.Relationships?.Relationship ? [relParsed.Relationships.Relationship] : [];
      for (const rel of rels) {
        if ((rel["@_Type"] || "").endsWith("/image") && rel["@_Target"]) {
          const zipMediaPath = rel["@_Target"].replace(/^\.\.\//, "ppt/");
          const mediaFile = zip.file(zipMediaPath);
          if (mediaFile) {
            const outImgName = `s${idx + 1}-${basename(zipMediaPath)}`;
            await writeFile(join(mediaDir, outImgName), await mediaFile.async("nodebuffer"));
            imageRefs.push(options.mediaRelPrefix ? `${options.mediaRelPrefix}/${outImgName}` : outImgName);
          }
        }
      }
    }

    const title = textBlocks[0]?.[0] || `第 ${idx + 1} 页`;
    if (idx === 0 && textBlocks[0]?.[0]) deckTitle = textBlocks[0][0].split("\n")[0];
    const remainingBlocks = textBlocks.slice(1);
    const animCls = (n) => (hasTiming ? ` class="enter d${Math.min(6, n)}"` : "");

    if (idx === 0) {
      const sub = remainingBlocks.flat().join(" · ") || "Imported from PPTX";
      slides.push({
        id: `s${idx + 1}`,
        type: "screen-cover",
        eyebrow: "01 · 课程导入",
        eyebrow_en: "01 · OVERVIEW",
        title,
        title_en: title,
        lead: sub,
        lead_en: sub,
        visual_html: `<div class="card${hasTiming ? " enter d2" : ""}"><p>${escapeHtml(sub)}</p></div>`
      });
    } else if (tables.length) {
      const intro = remainingBlocks.flat().map((t, i) => `<p${animCls(i + 1)}>${escapeHtml(t)}</p>`).join("");
      slides.push({
        id: `s${idx + 1}`,
        type: "screen-table",
        eyebrow: `${String(idx + 1).padStart(2, "0")} · 数据对照`,
        eyebrow_en: `${String(idx + 1).padStart(2, "0")} · TABLE`,
        title,
        title_en: title,
        lead: remainingBlocks[0]?.[0] || title,
        lead_en: remainingBlocks[0]?.[0] || title,
        body_html: `${intro}${tableToHtml(tables[0])}`
      });
    } else if (imageRefs.length || remainingBlocks.length >= 2) {
      const leftHtml = (remainingBlocks[0] || [title]).map((t, i) => `<p${animCls(i + 1)}>${escapeHtml(t)}</p>`).join("");
      const rightHtml = imageRefs.length
        ? imageRefs.map(src => `<figure class="card"><img src="${escapeHtml(src)}" alt="${escapeHtml(title)}"></figure>`).join("")
        : (remainingBlocks[1] || []).map((t, i) => `<p${animCls(i + 2)}>${escapeHtml(t)}</p>`).join("");
      slides.push({
        id: `s${idx + 1}`,
        type: "screen-split",
        eyebrow: `${String(idx + 1).padStart(2, "0")} · 图文对照`,
        eyebrow_en: `${String(idx + 1).padStart(2, "0")} · SPLIT`,
        title,
        title_en: title,
        lead: remainingBlocks[0]?.[0] || title,
        lead_en: remainingBlocks[0]?.[0] || title,
        left_html: leftHtml,
        right_html: rightHtml
      });
    } else {
      const bodyParas = remainingBlocks.flat();
      const bodyHtml = bodyParas.length
        ? bodyParas.map((t, i) => `<p${animCls(i + 1)}>${escapeHtml(t)}</p>`).join("")
        : `<p${animCls(1)}>${escapeHtml(title)}</p>`;
      slides.push({
        id: `s${idx + 1}`,
        type: "screen-text",
        eyebrow: `${String(idx + 1).padStart(2, "0")} · 讲义内容`,
        eyebrow_en: `${String(idx + 1).padStart(2, "0")} · CONTENT`,
        title,
        title_en: title,
        lead: bodyParas[0] || title,
        lead_en: bodyParas[0] || title,
        body_html: bodyHtml
      });
    }
  }

  if (slides.length === 1) {
    slides.push({
      id: "s2",
      type: "screen-summary",
      eyebrow: "02 · 总结",
      eyebrow_en: "02 · SUMMARY",
      title: "课程小结",
      title_en: "Summary",
      lead: "Imported single-slide deck summary",
      lead_en: "Imported single-slide deck summary",
      body_html: `<div class="card"><p>${escapeHtml(deckTitle)}</p></div>`
    });
  }

  return {
    task_id: options.taskId || "imported-pptx",
    brief: {
      objective: `将 ${basename(absPptx)} 转换为交互式 Lab HTML 课件`,
      audience: "课程学习者",
      scope: `${slides.length} 页 PPTX 导入内容`,
      delivery: "离线双语 Lab HTML 课件"
    },
    deck: {
      theme: "lab",
      metadata: {
        course: deckTitle,
        course_en: deckTitle,
        chapter: "PPTX 导入章节",
        chapter_en: "Imported Chapter",
        part: "第 1 部分",
        part_en: "Part 1",
        range: `1-${slides.length} 页`,
        range_en: `Slides 1-${slides.length}`,
        deck_title: deckTitle,
        deck_title_en: deckTitle,
        deck_sub: "由 PPTX 导入并保留入场动画",
        deck_sub_en: "Imported from PPTX with entry timing",
        date: new Date().toISOString().slice(0, 10),
        members: "Courseware Author",
        members_en: "Courseware Author",
        deck_version: "1.0"
      },
      content: {
        learning_outcomes: [`掌握 ${deckTitle} 核心内容`],
        key_messages: [deckTitle],
        evidence: [],
        sources: [{ title: basename(absPptx), ref: relative(process.cwd(), absPptx).replaceAll("\\", "/") || basename(absPptx) }]
      },
      interaction: null,
      style_overrides: [],
      slides
    }
  };
}
