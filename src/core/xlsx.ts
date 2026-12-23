// Storyboard → minimal .xlsx (OOXML) built by hand and zipped with fflate.
// Two sheets: 分镜表 (one row per shot, columns from the user's 列配置) and 场次汇总.
import { zipSync, strToU8 } from 'fflate';
import { DEFAULT_BLOCK_TYPES } from './defaults';
import { estimateSceneSeconds, locationName, refName, round1, shotsOf } from './selectors';
import { SHOT_STATUS_LABEL } from './types';
import type { BlockTypeDef, ColumnDef, Episode, Project, Shot } from './types';

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function colLetter(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

type CellValue = string | number;

function cellXml(value: CellValue, ref: string, header: boolean): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${ref}"><v>${value}</v></c>`;
  }
  const text = String(value ?? '');
  if (!text) return '';
  return `<c r="${ref}" t="inlineStr"${header ? ' s="1"' : ''}><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
}

function rowXml(row: number, values: CellValue[], header = false): string {
  const cells = values.map((v, i) => cellXml(v, `${colLetter(i)}${row}`, header)).filter(Boolean).join('');
  return `<row r="${row}">${cells}</row>`;
}

function sheetXml(rows: CellValue[][], widths: number[], freezeHeader: boolean): string {
  const cols = widths.length
    ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(4, Math.min(60, Math.round(w / 7.5)))}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const view = freezeHeader
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const body = rows.map((values, i) => rowXml(i + 1, values, i === 0 && freezeHeader)).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${NS}">${view}${cols}<sheetData>${body}</sheetData></worksheet>`;
}

function refNames(project: Project, ids: string[]): string {
  return ids
    .map((id) => refName(project, id))
    .filter(Boolean)
    .join('、');
}

function shotColumnValue(project: Project, shot: Shot, no: number, id: ColumnDef['id']): CellValue {
  switch (id) {
    case 'no': return no;
    case 'duration': return shot.duration;
    case 'size': return shot.size;
    case 'angle': return shot.angle;
    case 'movement': return shot.movement;
    case 'visual': return shot.visual;
    case 'dialogue': return shot.dialogue;
    case 'sfx': return shot.sfx;
    case 'music': return shot.music;
    case 'transition': return shot.transition;
    case 'refs': return refNames(project, shot.refs);
    case 'firstFrame': return shot.firstFrame ? refName(project, shot.firstFrame) : '';
    case 'prompt': return shot.prompt;
    case 'status': return SHOT_STATUS_LABEL[shot.status];
    case 'notes': return shot.notes;
    default: return '';
  }
}

/** The workbook as raw zip parts; exported for tests. */
export function buildStoryboardXlsxParts(project: Project, episodes: Episode[], columns: ColumnDef[], blockTypes: BlockTypeDef[] = DEFAULT_BLOCK_TYPES): Record<string, Uint8Array> {
  // 镜号 always leads the sheet, whatever the panel's column switches say
  const on = [...columns.filter((c) => c.id === 'no'), ...columns.filter((c) => c.on && c.id !== 'no')];
  const rows: CellValue[][] = [on.map((c) => c.label)];
  const widths = on.map((c) => c.width);
  episodes.forEach((episode) => {
    for (const sceneId of episode.scenes) {
      const scene = project.scenes[sceneId];
      if (!scene) continue;
      shotsOf(project, scene).forEach((shot, i) => {
        rows.push(on.map((c) => shotColumnValue(project, shot, i + 1, c.id)));
      });
    }
  });

  const summaryRows: CellValue[][] = [['集', '场', '标题', '内/外', '地点', '时间', '简介', '镜头数', '秒数']];
  episodes.forEach((episode, epIndex) => {
    let sceneNo = 0;
    for (const sceneId of episode.scenes) {
      const scene = project.scenes[sceneId];
      if (!scene) continue;
      sceneNo++;
      summaryRows.push([
        episode.title || `第 ${epIndex + 1} 集`,
        sceneNo,
        scene.title,
        scene.setting,
        locationName(project, scene),
        scene.time,
        scene.synopsis,
        scene.shots.length,
        round1(estimateSceneSeconds(project, scene, blockTypes)),
      ]);
    }
  });

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL_NS}">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="分镜表" sheetId="1" r:id="rId1"/><sheet name="场次汇总" sheetId="2" r:id="rId2"/></sheets>
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL_NS}">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="${NS}">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
</styleSheet>`;

  return {
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rootRels),
    'xl/workbook.xml': strToU8(workbook),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRels),
    'xl/styles.xml': strToU8(styles),
    'xl/worksheets/sheet1.xml': strToU8(sheetXml(rows, widths, true)),
    'xl/worksheets/sheet2.xml': strToU8(sheetXml(summaryRows, [10, 6, 14, 8, 14, 8, 30, 8, 8], true)),
  };
}

/** Storyboard workbook: 分镜表 + 场次汇总, frozen header, inline strings (no sharedStrings needed). */
export function toStoryboardXlsx(project: Project, episodes: Episode[], columns: ColumnDef[], blockTypes?: BlockTypeDef[]): Uint8Array {
  return zipSync(buildStoryboardXlsxParts(project, episodes, columns, blockTypes));
}
